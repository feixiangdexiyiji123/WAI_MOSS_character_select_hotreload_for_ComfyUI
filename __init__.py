"""Optimized, hot-reload MOSS selector (independent from the original plugin)."""

from __future__ import annotations

import asyncio
import hashlib
import random
from typing import Any

from aiohttp import web
from server import PromptServer

from .data_store import LOG_PREFIX, PromptDataStore, PromptSnapshot

PROMPT_STORE = PromptDataStore()
ROUTE_PREFIX = "/wai-moss-hot-char-select"


def _json_no_store(payload: Any, status: int = 200) -> web.Response:
    response = web.json_response(payload, status=status)
    response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


def _error_payload(prefix: str, exc: Exception) -> dict[str, str]:
    print(f"{LOG_PREFIX} {prefix}: {exc}")
    return {"error": str(exc)}


@PromptServer.instance.routes.get(f"{ROUTE_PREFIX}/get-version")
async def get_version_handler(request):
    try:
        payload = await asyncio.to_thread(PROMPT_STORE.get_version)
        return _json_no_store(payload)
    except Exception as exc:
        return _json_no_store(_error_payload("读取版本失败", exc), status=500)


@PromptServer.instance.routes.get(f"{ROUTE_PREFIX}/get-options")
async def get_options_handler(request):
    try:
        payload = await asyncio.to_thread(PROMPT_STORE.get_options)
        return _json_no_store(payload)
    except Exception as exc:
        return _json_no_store(_error_payload("读取选项失败", exc), status=500)


@PromptServer.instance.routes.get(f"{ROUTE_PREFIX}/get-char-data")
async def get_char_data_handler(request):
    try:
        payload = await asyncio.to_thread(PROMPT_STORE.get_characters)
        return _json_no_store(payload)
    except Exception as exc:
        return _json_no_store(_error_payload("读取角色数据失败", exc), status=500)


@PromptServer.instance.routes.get(f"{ROUTE_PREFIX}/get-char-image")
async def get_char_image_handler(request):
    try:
        payload = await asyncio.to_thread(PROMPT_STORE.get_previews)
        return _json_no_store(payload)
    except Exception as exc:
        return _json_no_store(_error_payload("读取预览数据失败", exc), status=500)


def _resolve_prompt(
    snapshot: PromptSnapshot,
    seed: int,
    character: str,
    action: str,
    workflow_control: bool,
    add_nsfw: bool,
) -> tuple[str, str, str, str, bool]:
    rng = random.Random(seed)

    if character == "random":
        if not snapshot.character_names:
            raise ValueError(f"{LOG_PREFIX} 当前没有可用角色，无法执行随机选择。")
        selected_character = rng.choice(snapshot.character_names)
    else:
        selected_character = character

    if action == "random":
        if not snapshot.action_names:
            raise ValueError(f"{LOG_PREFIX} 当前没有可用动作，无法执行随机选择。")
        selected_action = rng.choice(snapshot.action_names)
    else:
        selected_action = action

    if selected_character not in snapshot.characters and selected_character != "skip":
        raise ValueError(f"{LOG_PREFIX} 未知角色: {selected_character}")
    if selected_action not in snapshot.actions and selected_action != "skip":
        raise ValueError(f"{LOG_PREFIX} 未知动作: {selected_action}")

    settings = snapshot.settings
    parts = [settings.get("pos_prompt", "")]
    if selected_character in snapshot.characters:
        parts.append(snapshot.characters[selected_character])
    if selected_action in snapshot.actions:
        parts.append(snapshot.actions[selected_action])
    if selected_character in snapshot.anchors:
        parts.append(snapshot.anchors[selected_character])
    if add_nsfw:
        parts.append(settings.get("nsfw", ""))
    parts.append(settings.get("pos_suffix", ""))

    separator = settings.get("separator", "\n\n")
    positive_prompt = separator.join(part.strip() for part in parts if part and part.strip())
    negative_prompt = settings.get("neg_prompt", "").strip()
    return (
        selected_character,
        selected_action,
        positive_prompt,
        negative_prompt,
        bool(workflow_control),
    )


class MossPromptSelector:
    """Build MOSS-ready natural-language prompts without encoding or loading LoRA."""

    @classmethod
    def INPUT_TYPES(cls):
        snapshot = PROMPT_STORE.snapshot()
        return {
            "required": {
                "seed": ("INT", {"default": 0, "min": 0, "max": 0xFFFFFFFFFFFFFFFF}),
                "character": (list(snapshot.character_choices), {"default": "random"}),
                "action": (list(snapshot.action_choices), {"default": "random"}),
                "workflow_control": (
                    "BOOLEAN",
                    {
                        "default": True,
                        "label_on": "使用当前配置生成（工作流继续运行）",
                        "label_off": "预览随机选项（交给控制门终止工作流）",
                    },
                ),
                "add_nsfw": ("BOOLEAN", {"default": False}),
            }
        }

    RETURN_TYPES = ("STRING", "STRING", "BOOLEAN")
    RETURN_NAMES = ("positive_prompt", "negative_prompt", "gate_passthrough")
    FUNCTION = "build_prompt"
    CATEGORY = "WAI MOSS Selector/热加载"
    OUTPUT_NODE = True

    @classmethod
    def IS_CHANGED(cls, seed, character, action, workflow_control, add_nsfw, **kwargs):
        snapshot = PROMPT_STORE.snapshot()
        (
            selected_character,
            selected_action,
            positive_prompt,
            negative_prompt,
            gate_passthrough,
        ) = _resolve_prompt(snapshot, seed, character, action, workflow_control, add_nsfw)

        # Include the resolved names so the UI preview and random cache entries
        # stay consistent even if two entries happen to have identical text.
        fingerprint = "\x1f".join(
            (
                selected_character,
                selected_action,
                positive_prompt,
                negative_prompt,
                "1" if gate_passthrough else "0",
            )
        )
        return hashlib.sha1(fingerprint.encode("utf-8")).hexdigest()

    def build_prompt(self, seed, character, action, workflow_control, add_nsfw):
        snapshot = PROMPT_STORE.snapshot()
        (
            selected_character,
            selected_action,
            positive_prompt,
            negative_prompt,
            gate_passthrough,
        ) = _resolve_prompt(snapshot, seed, character, action, workflow_control, add_nsfw)

        print(
            f"{LOG_PREFIX} Seed: {seed} | Character: {selected_character} | "
            f"Action: {selected_action} | Data: {snapshot.version}"
        )

        ui_payload = {
            "text": [f"角色: {selected_character}\n动作: {selected_action}"],
            "selected_character": [selected_character],
            "selected_action": [selected_action],
        }
        return {
            "ui": ui_payload,
            "result": (positive_prompt, negative_prompt, gate_passthrough),
        }


class ConditionalGate:
    """Stop a MOSS workflow while previewing random choices."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "gate_input": ("BOOLEAN", {"forceInput": True}),
                "signal": ("*", {"forceInput": True}),
            }
        }

    RETURN_TYPES = ("*",)
    RETURN_NAMES = ("signal",)
    FUNCTION = "gate"
    CATEGORY = "WAI MOSS Selector/热加载/工具"

    def gate(self, gate_input, signal):
        if not gate_input:
            print(f"{LOG_PREFIX} 控制门关闭：本次仅预览随机选择，工作流在门处停止。")
            raise Exception("工作流已由'(MOSS·热加载)工作流控制门'终止。")
        print(f"{LOG_PREFIX} 控制门打开，工作流继续执行。")
        return (signal,)


class TextConcatenate:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "text_a": ("STRING", {"multiline": True, "default": ""}),
                "text_b": ("STRING", {"multiline": True, "default": ""}),
            },
            "optional": {
                "separator": ("STRING", {"default": "\n\n"}),
            },
        }

    RETURN_TYPES = ("STRING",)
    FUNCTION = "concatenate"
    CATEGORY = "WAI MOSS Selector/热加载/工具"

    def concatenate(self, text_a, text_b, separator="\n\n"):
        parts = [text.strip() for text in (text_a, text_b) if text and text.strip()]
        return (separator.join(parts),)


NODE_CLASS_MAPPINGS = {
    "WAI_MOSS_HotReloadPromptSelector": MossPromptSelector,
    "WAI_MOSS_HotReloadConditionalGate": ConditionalGate,
    "WAI_MOSS_HotReloadTextConcatenate": TextConcatenate,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "WAI_MOSS_HotReloadPromptSelector": "(MOSS·热加载)角色动作提示词生成器",
    "WAI_MOSS_HotReloadConditionalGate": "(MOSS·热加载)工作流控制门",
    "WAI_MOSS_HotReloadTextConcatenate": "(MOSS·热加载)文本连接器",
}
WEB_DIRECTORY = "./web"
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]

_initial_snapshot = PROMPT_STORE.snapshot()
print(
    f"{LOG_PREFIX} 已加载 {len(_initial_snapshot.characters)} 个角色、"
    f"{len(_initial_snapshot.actions)} 个动作；JSON 热加载已启用。"
)
