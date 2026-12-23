"""线程安全的 JSON 数据仓库：原子更新，并在热加载失败时保留上一份有效快照。"""

from __future__ import annotations

import hashlib
import json
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping

LOG_PREFIX = "[WAI_MOSS_HOT]"

PROMPT_FILES = {
    "settings": "settings.json",
    "characters": "character_prompts.json",
    "character_versions": "character_versions.json",
    "actions": "action_zh_CN.json",
    "action_versions": "action_versions.json",
    "action_clothing": "action_clothing.json",
    "anchors": "character_anchors.json",
    "outfits": "outfits.json",
    "outfit_versions": "outfit_versions.json",
    "accessories": "accessories.json",
    "accessory_versions": "accessory_versions.json",
}
PREVIEW_FILE = "character_previews.json"

RESERVED_SELECTIONS = ("skip", "random")
DEFAULT_SETTINGS = {
    "pos_prompt": "",
    "pos_suffix": "",
    "neg_prompt": "",
    "nsfw": "",
    "separator": "\n\n",
}

_UNSET = object()


def _named_choices(mapping: Mapping[str, str]) -> tuple[str, ...]:
    return (
        *RESERVED_SELECTIONS,
        *(name for name in mapping if name not in RESERVED_SELECTIONS),
    )


@dataclass(frozen=True)
class PromptSnapshot:
    settings: Mapping[str, Any]
    characters: Mapping[str, str]
    character_versions: Mapping[str, int]
    actions: Mapping[str, str]
    action_versions: Mapping[str, int]
    action_clothing: Mapping[str, str]
    anchors: Mapping[str, str]
    outfits: Mapping[str, str]
    outfit_versions: Mapping[str, int]
    accessories: Mapping[str, str]
    accessory_versions: Mapping[str, int]
    character_choices: tuple[str, ...]
    action_choices: tuple[str, ...]
    outfit_choices: tuple[str, ...]
    accessory_choices: tuple[str, ...]
    version: str

    @property
    def identities(self) -> Mapping[str, str]:
        """固定身份特征；为兼容旧代码仍通过 characters 字段提供。"""
        return self.characters

    @property
    def character_names(self) -> tuple[str, ...]:
        return tuple(
            name for name in self.characters if name not in RESERVED_SELECTIONS
        )

    @property
    def action_names(self) -> tuple[str, ...]:
        return tuple(name for name in self.actions if name not in RESERVED_SELECTIONS)

    @property
    def outfit_names(self) -> tuple[str, ...]:
        return tuple(name for name in self.outfits if name not in RESERVED_SELECTIONS)

    @property
    def accessory_names(self) -> tuple[str, ...]:
        return tuple(
            name for name in self.accessories if name not in RESERVED_SELECTIONS
        )


def _stat_signature(path: Path) -> dict[str, Any]:
    try:
        stat = path.stat()
    except FileNotFoundError:
        return {"exists": False}
    except OSError as exc:
        return {"exists": True, "error": str(exc)}
    return {"exists": True, "mtime_ns": stat.st_mtime_ns, "size": stat.st_size}


def _version_from_signatures(signatures: Mapping[str, Any]) -> str:
    raw = json.dumps(
        signatures,
        sort_keys=True,
        ensure_ascii=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def _read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def _validate_text_map(payload: Any, filename: str) -> dict[str, str]:
    if not isinstance(payload, dict):
        raise ValueError(f"{filename}: 顶层必须是 JSON 对象")
    for key, value in payload.items():
        if not isinstance(key, str) or not isinstance(value, str):
            raise ValueError(f"{filename}: 键 {key!r} 的值必须是字符串")
    return payload


def _validate_version_map(payload: Any, filename: str) -> dict[str, int]:
    if not isinstance(payload, dict):
        raise ValueError(f"{filename}: 顶层必须是 JSON 对象")
    result: dict[str, int] = {}
    for key, value in payload.items():
        if not isinstance(key, str) or not key:
            raise ValueError(f"{filename}: 键必须是非空字符串")
        if key in RESERVED_SELECTIONS:
            raise ValueError(f"{filename}: 保留名称不能带版本号: {key!r}")
        if isinstance(value, bool) or not isinstance(value, int) or value < 1:
            raise ValueError(f"{filename}: 版本号必须是大于等于 1 的整数: {key!r}")
        result[key] = value
    return result


def _write_json_atomic(path: Path, payload: Any) -> None:
    tmp_path = path.with_name(f".{path.name}.tmp")
    try:
        tmp_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        os.replace(tmp_path, path)
    finally:
        try:
            tmp_path.unlink()
        except FileNotFoundError:
            pass


def _classify_actions(
    actions: Mapping[str, str], clothing: Mapping[str, list[str]]
) -> dict[str, str]:
    """把当前动作库映射为“有衣物/无衣物/SFW”三类；未列出的新动作默认归入无衣物。"""
    clothed = set(clothing.get("有衣物", ()))
    unclothed = set(clothing.get("无衣物", ()))
    sfw = set(clothing.get("SFW", ()))
    result: dict[str, str] = {}
    for name in actions:
        if name in RESERVED_SELECTIONS:
            continue
        if name in sfw:
            result[name] = "SFW"
        elif name in clothed:
            result[name] = "有衣物"
        elif name in unclothed:
            result[name] = "无衣物"
        else:
            result[name] = "无衣物"
    return result


def _normalize_prompt_payload(name: str, filename: str, payload: Any) -> dict[str, Any]:
    if name == "settings":
        if not isinstance(payload, dict):
            raise ValueError(f"{filename}: 顶层必须是 JSON 对象")
        for key in DEFAULT_SETTINGS:
            if key in payload and not isinstance(payload[key], str):
                raise ValueError(f"{filename}: 字段 {key!r} 必须是字符串")
        return {**DEFAULT_SETTINGS, **payload}

    if name in {
        "character_versions",
        "action_versions",
        "outfit_versions",
        "accessory_versions",
    }:
        return _validate_version_map(payload, filename)

    if name == "action_clothing":
        if not isinstance(payload, dict):
            raise ValueError(f"{filename}: 顶层必须是 JSON 对象")
        allowed_groups = ("有衣物", "无衣物", "SFW")
        unknown_groups = sorted(set(payload) - set(allowed_groups))
        if unknown_groups:
            raise ValueError(
                f"{filename}: 未知分类 {', '.join(repr(group) for group in unknown_groups)}"
            )

        result_groups: dict[str, list[str]] = {}
        seen: dict[str, str] = {}
        for group in allowed_groups:
            names = payload.get(group, [])
            if not isinstance(names, list) or any(
                not isinstance(name, str) or not name for name in names
            ):
                raise ValueError(f"{filename}: 分类 {group!r} 必须是动作名称列表")
            reserved = sorted(name for name in names if name in RESERVED_SELECTIONS)
            if reserved:
                raise ValueError(
                    f"{filename}: 保留名称不能作为动作分类: {', '.join(reserved)}"
                )
            for name in names:
                if name in seen:
                    raise ValueError(
                        f"{filename}: 动作 {name!r} 同时出现在 "
                        f"{seen[name]!r} 与 {group!r}"
                    )
                seen[name] = group
            result_groups[group] = list(names)
        return result_groups

    result = _validate_text_map(payload, filename)
    if name in {"outfits", "accessories"}:
        reserved = sorted(key for key in result if key in RESERVED_SELECTIONS)
        if reserved:
            raise ValueError(
                f"{filename}: 保留名称不能作为预设键: {', '.join(reserved)}"
            )
    return result


class PromptDataStore:
    """保存当前有效的提示词数据与预览快照。

    仅当文件的修改时间或大小发生变化时才重新解析。解析失败会继续使用上一份
    有效快照，等文件下一次变化后再重试。
    """

    def __init__(self, base_dir: str | Path | None = None):
        self.base_dir = Path(base_dir) if base_dir is not None else Path(__file__).resolve().parent

        self._prompt_lock = threading.RLock()
        self._preview_lock = threading.RLock()

        self._data: dict[str, Any] = {
            "settings": dict(DEFAULT_SETTINGS),
            "characters": {},
            "character_versions": {},
            "actions": {},
            "action_versions": {},
            "action_clothing": {"有衣物": [], "无衣物": [], "SFW": []},
            "anchors": {},
            "outfits": {},
            "outfit_versions": {},
            "accessories": {},
            "accessory_versions": {},
        }
        self._attempted_prompt_signatures: dict[str, dict[str, Any]] = {}
        self._loaded_prompt_signatures: dict[str, dict[str, Any]] = {}
        self._prompt_version = _version_from_signatures({})
        self._prompt_snapshot = self._make_prompt_snapshot()

        self._attempted_preview_signature: Any = _UNSET
        self._loaded_preview_signature: Any = _UNSET
        self._preview_version = ""
        self._preview_images: dict[str, str] = {}

        self._logged_errors: dict[str, tuple[Any, str, str]] = {}

        self.refresh_prompts()

    def _make_prompt_snapshot(self) -> PromptSnapshot:
        characters = self._data["characters"]
        actions = self._data["actions"]
        action_clothing = _classify_actions(actions, self._data["action_clothing"])
        outfits = self._data["outfits"]
        accessories = self._data["accessories"]
        return PromptSnapshot(
            settings=self._data["settings"],
            characters=characters,
            character_versions=self._data["character_versions"],
            actions=actions,
            action_versions=self._data["action_versions"],
            action_clothing=action_clothing,
            anchors=self._data["anchors"],
            outfits=outfits,
            outfit_versions=self._data["outfit_versions"],
            accessories=accessories,
            accessory_versions=self._data["accessory_versions"],
            character_choices=_named_choices(characters),
            action_choices=_named_choices(actions),
            outfit_choices=_named_choices(outfits),
            accessory_choices=_named_choices(accessories),
            version=self._prompt_version,
        )

    def _reconcile_versions(self, new_data: dict[str, Any]) -> None:
        """给新增条目分配下一版本号，并清理已删除条目的旧版本记录。"""
        pairs = (
            ("characters", "character_versions", "character_versions.json"),
            ("actions", "action_versions", "action_versions.json"),
            ("outfits", "outfit_versions", "outfit_versions.json"),
            ("accessories", "accessory_versions", "accessory_versions.json"),
        )
        for entries_key, versions_key, filename in pairs:
            entries = new_data.get(entries_key, {})
            names = [name for name in entries if name not in RESERVED_SELECTIONS]
            current = dict(new_data.get(versions_key, {}))
            cleaned = {name: current[name] for name in names if name in current}
            missing = [name for name in names if name not in current]
            dirty = len(cleaned) != len(current)
            if missing:
                next_version = max(cleaned.values(), default=0) + 1
                for name in missing:
                    cleaned[name] = next_version
                dirty = True
            if not dirty:
                continue

            path = self.base_dir / filename
            try:
                _write_json_atomic(path, cleaned)
            except OSError as exc:
                print(f"{LOG_PREFIX} 写入 {filename} 失败（本次仅在内存中使用新版本号）: {exc}")
            new_data[versions_key] = cleaned
            signature = _stat_signature(path)
            if signature.get("exists"):
                self._attempted_prompt_signatures[versions_key] = signature
                self._loaded_prompt_signatures[versions_key] = signature

    def _log_error_once(self, key: str, signature: Any, exc: Exception) -> None:
        marker = (
            signature,
            type(exc).__name__,
            str(exc),
        )
        if self._logged_errors.get(key) == marker:
            return
        self._logged_errors[key] = marker
        filename = PROMPT_FILES.get(key, PREVIEW_FILE)
        print(f"{LOG_PREFIX} 保留上一份有效 {filename}: {exc}")

    def refresh_prompts(self) -> PromptSnapshot:
        """重新加载发生变化的提示词文件，并返回一致的快照。"""
        with self._prompt_lock:
            new_data = dict(self._data)
            changed = False

            for name, filename in PROMPT_FILES.items():
                path = self.base_dir / filename
                signature = _stat_signature(path)
                if self._attempted_prompt_signatures.get(name, _UNSET) == signature:
                    continue

                # 先记录本次尝试的签名。若文件正好写到一半而解析失败，
                # 不必每次轮询都重试；等下一次文件变化即可，同时保留上一份有效数据。
                self._attempted_prompt_signatures[name] = signature
                try:
                    if not signature.get("exists"):
                        raise FileNotFoundError(f"{path} 不存在")
                    payload = _normalize_prompt_payload(
                        name, filename, _read_json(path)
                    )
                except Exception as exc:
                    self._log_error_once(name, signature, exc)
                    continue

                new_data[name] = payload
                self._loaded_prompt_signatures[name] = signature
                self._logged_errors.pop(name, None)
                changed = True

            if changed:
                self._reconcile_versions(new_data)
                self._data = new_data
                self._prompt_version = _version_from_signatures(
                    self._loaded_prompt_signatures
                )
                self._prompt_snapshot = self._make_prompt_snapshot()

            return self._prompt_snapshot

    def refresh_previews(self) -> tuple[str, Mapping[str, str]]:
        """按需重新加载预览图；失败时保留上一份有效数据。"""
        with self._preview_lock:
            path = self.base_dir / PREVIEW_FILE
            signature = _stat_signature(path)
            if (
                self._attempted_preview_signature is not _UNSET
                and self._attempted_preview_signature == signature
            ):
                return self._preview_version, self._preview_images

            self._attempted_preview_signature = signature
            try:
                if not signature.get("exists"):
                    raise FileNotFoundError(f"{path} 不存在")
                payload = _validate_text_map(_read_json(path), PREVIEW_FILE)
            except Exception as exc:
                self._log_error_once("previews", signature, exc)
            else:
                self._preview_images = payload
                self._loaded_preview_signature = signature
                self._preview_version = _version_from_signatures(
                    {"previews": signature}
                )
                self._logged_errors.pop("previews", None)

            return self._preview_version, self._preview_images

    def snapshot(self) -> PromptSnapshot:
        return self.refresh_prompts()

    def get_version(self) -> dict[str, str]:
        snapshot = self.refresh_prompts()
        preview_version, _ = self.refresh_previews()
        return {
            "version": snapshot.version,
            "preview_version": preview_version,
        }

    def get_options(self) -> dict[str, Any]:
        snapshot = self.refresh_prompts()
        preview_version, _ = self.refresh_previews()
        return {
            "version": snapshot.version,
            "preview_version": preview_version,
            "characters": list(snapshot.character_choices),
            "character_versions": dict(snapshot.character_versions),
            "actions": list(snapshot.action_choices),
            "action_versions": dict(snapshot.action_versions),
            "action_clothing": dict(snapshot.action_clothing),
            "outfits": list(snapshot.outfit_choices),
            "outfit_versions": dict(snapshot.outfit_versions),
            "accessories": list(snapshot.accessory_choices),
            "accessory_versions": dict(snapshot.accessory_versions),
        }

    def get_characters(self) -> Mapping[str, str]:
        return self.refresh_prompts().characters

    def get_previews(self) -> Mapping[str, str]:
        _, images = self.refresh_previews()
        return images
