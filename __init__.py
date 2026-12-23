"""独立于旧插件的 MOSS 热加载提示词选择器。"""

from __future__ import annotations

import asyncio
import hashlib
from typing import Any

from aiohttp import web
from server import PromptServer

from .data_store import LOG_PREFIX, PromptDataStore
from .prompt_builder import resolve_prompt

PROMPT_STORE = PromptDataStore()
ROUTE_PREFIX = "/wai-moss-hot-char-select"


def _json_no_store(payload: Any, status: int = 200) -> web.Response:
    response = web.json_response(payload, status=status)
    response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


def _error_payload(prefix: str, exc: Exception) -> dict[str, str]:
    print(f"{LOG_PREFIX} {prefix}: {exc}")
    return {"error": str(exc)}


def _to_bool(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on"}
    return default


def _build_preview_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """用与正式出图完全相同的解析逻辑生成只读提示词预览。"""
    try:
        seed = int(payload.get("seed", 0))
    except (TypeError, ValueError) as exc:
        raise ValueError("预览种子格式错误。") from exc

    snapshot = PROMPT_STORE.snapshot()
    selection = resolve_prompt(
        snapshot,
        seed,
        str(payload.get("character", "random")),
        str(payload.get("action", "random")),
        str(payload.get("outfit", "skip")),
        str(payload.get("accessory", "skip")),
        _to_bool(payload.get("workflow_control"), True),
        _to_bool(payload.get("add_nsfw"), False),
    )
    return {
        "positive_prompt": selection.positive_prompt,
        "negative_prompt": selection.negative_prompt,
        "resolved": {
            "character": selection.character,
            "action": selection.action,
            "outfit": selection.outfit,
            "accessory": selection.accessory,
        },
        "gate_passthrough": selection.gate_passthrough,
        "version": snapshot.version,
    }


@PromptServer.instance.routes.post(f"{ROUTE_PREFIX}/preview-prompt")
async def preview_prompt_handler(request):
    try:
        payload = await request.json()
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是 JSON 对象。")
        result = await asyncio.to_thread(_build_preview_payload, payload)
        return _json_no_store(result)
    except ValueError as exc:
        return _json_no_store({"error": str(exc)}, status=400)
    except Exception as exc:
        return _json_no_store(_error_payload("生成提示词预览失败", exc), status=500)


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


class MossPromptSelector:
    """按“固定身份 + 可替换服装/装饰 + 动作”的结构生成 MOSS 长句提示词。"""

    DESCRIPTION = (
        "选择角色、动作、服装和装饰，生成适用于 MOSS 的长句正向与负向提示词；"
        "界面把动作拆成“有衣物 / 无衣物 / SFW”三个下拉框，选定其中一类具体动作后其余分类不生效且不可选；"
        "支持 JSON 热加载、随机选择和旧工作流兼容。"
    )

    @classmethod
    def INPUT_TYPES(cls):
        snapshot = PROMPT_STORE.snapshot()
        return {
            "required": {
                "seed": (
                    "INT",
                    {
                        "default": 0,
                        "min": 0,
                        "max": 0xFFFFFFFFFFFFFFFF,
                        "label": "随机种子",
                        "tooltip": "只在选择 random 时显示；同一种子会得到相同结果。",
                    },
                ),
                "character": (
                    list(snapshot.character_choices),
                    {
                        "default": "random",
                        "label": "角色",
                        "tooltip": "选择固定身份；random 为按种子随机，skip 为不指定角色。",
                    },
                ),
                "action": (
                    list(snapshot.action_choices),
                    {
                        "default": "random",
                        "label": "动作",
                        "tooltip": "动作分为有衣物、无衣物、SFW 三个下拉框；选定其中一个具体动作后其余分类不可选择；random 为按种子随机，skip 为不指定动作。",
                    },
                ),
                "workflow_control": (
                    "BOOLEAN",
                    {
                        "default": True,
                        "label": "工作流控制",
                        "tooltip": "开启时继续执行工作流；关闭时只预览随机选择结果，并在控制门处停止。",
                        "label_on": "使用当前配置生成（工作流继续运行）",
                        "label_off": "预览随机选项（交给控制门终止工作流）",
                    },
                ),
                "add_nsfw": (
                    "BOOLEAN",
                    {
                        "default": False,
                        "label": "加入 NSFW 内容",
                        "tooltip": "开启后会在提示词中加入 settings.json 的 NSFW 片段。",
                    },
                ),
            },
            "optional": {
                "outfit": (
                    list(snapshot.outfit_choices),
                    {
                        "default": "skip",
                        "label": "服装（可替换）",
                        "tooltip": "选择可替换服装；skip 为不指定，random 为按同一种子随机。",
                    },
                ),
                "accessory": (
                    list(snapshot.accessory_choices),
                    {
                        "default": "skip",
                        "label": "装饰（可替换）",
                        "tooltip": "选择可替换装饰；skip 为不指定，random 为按同一种子随机。",
                    },
                ),
            },
        }

    RETURN_TYPES = ("STRING", "STRING", "BOOLEAN")
    RETURN_NAMES = ("正向提示词", "负向提示词", "控制门信号")
    FUNCTION = "build_prompt"
    CATEGORY = "WAI MOSS 选择器/热加载"
    OUTPUT_NODE = True

    @classmethod
    def IS_CHANGED(
        cls,
        seed,
        character,
        action,
        workflow_control,
        add_nsfw,
        outfit="skip",
        accessory="skip",
        **kwargs,
    ):
        snapshot = PROMPT_STORE.snapshot()
        selection = resolve_prompt(
            snapshot,
            seed,
            character,
            action,
            outfit,
            accessory,
            workflow_control,
            add_nsfw,
        )

        # 把解析后的实际选项名也纳入指纹，避免两个条目的提示词文本
        # 恰好相同时，界面预览与随机缓存出现不一致。
        fingerprint = "\x1f".join(
            (
                selection.character,
                selection.action,
                selection.outfit,
                selection.accessory,
                selection.positive_prompt,
                selection.negative_prompt,
                "1" if selection.gate_passthrough else "0",
            )
        )
        return hashlib.sha1(fingerprint.encode("utf-8")).hexdigest()

    def build_prompt(
        self,
        seed,
        character,
        action,
        workflow_control,
        add_nsfw,
        outfit="skip",
        accessory="skip",
    ):
        snapshot = PROMPT_STORE.snapshot()
        selection = resolve_prompt(
            snapshot,
            seed,
            character,
            action,
            outfit,
            accessory,
            workflow_control,
            add_nsfw,
        )

        print(
            f"{LOG_PREFIX} 种子：{seed} | 角色：{selection.character} | "
            f"服装：{selection.outfit} | 装饰：{selection.accessory} | "
            f"动作：{selection.action} | 数据版本：{snapshot.version}"
        )

        ui_payload = {
            "text": [
                f"角色: {selection.character}\n"
                f"服装: {selection.outfit}\n"
                f"装饰: {selection.accessory}\n"
                f"动作: {selection.action}"
            ],
            "selected_character": [selection.character],
            "selected_action": [selection.action],
            "selected_outfit": [selection.outfit],
            "selected_accessory": [selection.accessory],
        }
        return {
            "ui": ui_payload,
            "result": (
                selection.positive_prompt,
                selection.negative_prompt,
                selection.gate_passthrough,
            ),
        }


class ConditionalGate:
    """仅预览随机选项时，在控制门处终止 MOSS 工作流。"""

    DESCRIPTION = "控制门开启时让工作流继续运行；关闭时终止工作流，用于只预览随机选择结果。"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "gate_input": ("BOOLEAN", {"forceInput": True, "label": "控制门输入"}),
                "signal": ("*", {"forceInput": True, "label": "传递信号"}),
            }
        }

    RETURN_TYPES = ("*",)
    RETURN_NAMES = ("控制门信号",)
    FUNCTION = "gate"
    CATEGORY = "WAI MOSS 选择器/热加载/工具"

    def gate(self, gate_input, signal):
        if not gate_input:
            print(f"{LOG_PREFIX} 控制门关闭：本次仅预览随机选择，工作流在门处停止。")
            raise Exception("工作流已由'(MOSS·热加载)工作流控制门'终止。")
        print(f"{LOG_PREFIX} 控制门打开，工作流继续执行。")
        return (signal,)


class TextConcatenate:
    """用指定分隔符连接两段文本，并忽略空白内容。"""

    DESCRIPTION = "按指定分隔符连接两段文本，自动忽略空内容。"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "text_a": ("STRING", {"multiline": True, "default": "", "label": "文本 A"}),
                "text_b": ("STRING", {"multiline": True, "default": "", "label": "文本 B"}),
            },
            "optional": {
                "separator": ("STRING", {"default": "\n\n", "label": "分隔符"}),
            },
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("拼接结果",)
    FUNCTION = "concatenate"
    CATEGORY = "WAI MOSS 选择器/热加载/工具"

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
    f"{LOG_PREFIX} 已加载 {len(_initial_snapshot.characters)} 个身份、"
    f"{len(_initial_snapshot.actions)} 个动作、"
    f"{len(_initial_snapshot.outfits)} 套服装、"
    f"{len(_initial_snapshot.accessories)} 种装饰；JSON 热加载已启用。"
)
