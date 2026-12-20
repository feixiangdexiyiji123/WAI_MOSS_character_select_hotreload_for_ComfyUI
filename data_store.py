"""Thread-safe JSON data store with atomic, last-good snapshot hot reload."""

from __future__ import annotations

import hashlib
import json
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping

LOG_PREFIX = "[WAI_MOSS_HOT]"

PROMPT_FILES = {
    "settings": "settings.json",
    "characters": "character_prompts.json",
    "actions": "action_zh_CN.json",
    "anchors": "character_anchors.json",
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


@dataclass(frozen=True)
class PromptSnapshot:
    settings: Mapping[str, Any]
    characters: Mapping[str, str]
    actions: Mapping[str, str]
    anchors: Mapping[str, str]
    character_choices: tuple[str, ...]
    action_choices: tuple[str, ...]
    version: str

    @property
    def character_names(self) -> tuple[str, ...]:
        return tuple(
            name for name in self.characters if name not in RESERVED_SELECTIONS
        )

    @property
    def action_names(self) -> tuple[str, ...]:
        return tuple(name for name in self.actions if name not in RESERVED_SELECTIONS)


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


def _normalize_prompt_payload(name: str, filename: str, payload: Any) -> dict[str, Any]:
    if name == "settings":
        if not isinstance(payload, dict):
            raise ValueError(f"{filename}: 顶层必须是 JSON 对象")
        for key in DEFAULT_SETTINGS:
            if key in payload and not isinstance(payload[key], str):
                raise ValueError(f"{filename}: 字段 {key!r} 必须是字符串")
        return {**DEFAULT_SETTINGS, **payload}
    return _validate_text_map(payload, filename)


class PromptDataStore:
    """Owns the currently valid prompt data and preview snapshots.

    A file is parsed again only when its (mtime_ns, size) signature changes.
    A failed parse leaves the previous valid snapshot active. The next change
    to the file triggers another parse attempt.
    """

    def __init__(self, base_dir: str | Path | None = None):
        self.base_dir = Path(base_dir) if base_dir is not None else Path(__file__).resolve().parent

        self._prompt_lock = threading.RLock()
        self._preview_lock = threading.RLock()

        self._data: dict[str, Any] = {
            "settings": dict(DEFAULT_SETTINGS),
            "characters": {},
            "actions": {},
            "anchors": {},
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
        return PromptSnapshot(
            settings=self._data["settings"],
            characters=characters,
            actions=actions,
            anchors=self._data["anchors"],
            character_choices=(
                *RESERVED_SELECTIONS,
                *(name for name in characters if name not in RESERVED_SELECTIONS),
            ),
            action_choices=(
                *RESERVED_SELECTIONS,
                *(name for name in actions if name not in RESERVED_SELECTIONS),
            ),
            version=self._prompt_version,
        )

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
        """Reload changed prompt files and return a consistent snapshot."""
        with self._prompt_lock:
            new_data = dict(self._data)
            changed = False

            for name, filename in PROMPT_FILES.items():
                path = self.base_dir / filename
                signature = _stat_signature(path)
                if self._attempted_prompt_signatures.get(name, _UNSET) == signature:
                    continue

                # Record the attempted signature before parsing. If the file is
                # mid-write and invalid, do not retry every poll; wait for the
                # next file change and keep the last-good data meanwhile.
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
                self._data = new_data
                self._prompt_version = _version_from_signatures(
                    self._loaded_prompt_signatures
                )
                self._prompt_snapshot = self._make_prompt_snapshot()

            return self._prompt_snapshot

    def refresh_previews(self) -> tuple[str, Mapping[str, str]]:
        """Reload previews only when needed; keep last-good data on failure."""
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
            "actions": list(snapshot.action_choices),
        }

    def get_characters(self) -> Mapping[str, str]:
        return self.refresh_prompts().characters

    def get_previews(self) -> Mapping[str, str]:
        _, images = self.refresh_previews()
        return images
