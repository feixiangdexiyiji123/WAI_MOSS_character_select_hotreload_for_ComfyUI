"""身份、服装与装饰三层的纯提示词组装逻辑。

固定身份始终保留；服装和装饰是相互独立的可替换选项。身份锚点会在动作之后
再次追加，确保更换服装时不会无意中丢掉角色的核心识别特征。
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any, Mapping

RESERVED_SELECTIONS = ("skip", "random")


@dataclass(frozen=True)
class PromptSelection:
    character: str
    action: str
    outfit: str
    accessory: str
    positive_prompt: str
    negative_prompt: str
    gate_passthrough: bool


def _selectable_names(mapping: Mapping[str, str]) -> list[str]:
    return [name for name in mapping if name not in RESERVED_SELECTIONS]


def _choose(
    rng: random.Random,
    selection: str,
    mapping: Mapping[str, str],
    label: str,
) -> str:
    if selection == "random":
        names = _selectable_names(mapping)
        if not names:
            raise ValueError(f"当前没有可用{label}，无法执行随机选择。")
        return rng.choice(names)

    if selection != "skip" and selection not in mapping:
        raise ValueError(f"未知{label}: {selection}")
    return selection


def resolve_prompt(
    snapshot: Any,
    seed: int,
    character: str,
    action: str,
    outfit: str,
    accessory: str,
    workflow_control: bool,
    add_nsfw: bool,
) -> PromptSelection:
    """解析随机选项并组装最终的 MOSS 提示词。

    随机抽取顺序保持为角色、动作、服装、装饰，保证旧种子抽到的角色和动作不变。
    """
    rng = random.Random(seed)

    selected_character = _choose(rng, character, snapshot.characters, "角色")
    selected_action = _choose(rng, action, snapshot.actions, "动作")
    selected_outfit = _choose(rng, outfit, snapshot.outfits, "服装")
    selected_accessory = _choose(rng, accessory, snapshot.accessories, "装饰")

    settings = snapshot.settings
    parts = [
        settings.get("pos_prompt", ""),
        snapshot.characters.get(selected_character, ""),
        snapshot.outfits.get(selected_outfit, ""),
        snapshot.accessories.get(selected_accessory, ""),
        snapshot.actions.get(selected_action, ""),
        snapshot.anchors.get(selected_character, ""),
        settings.get("nsfw", "") if add_nsfw else "",
        settings.get("pos_suffix", ""),
    ]

    separator = settings.get("separator", "\n\n")
    positive_prompt = separator.join(
        part.strip() for part in parts if part and part.strip()
    )
    negative_prompt = settings.get("neg_prompt", "").strip()

    return PromptSelection(
        character=selected_character,
        action=selected_action,
        outfit=selected_outfit,
        accessory=selected_accessory,
        positive_prompt=positive_prompt,
        negative_prompt=negative_prompt,
        gate_passthrough=bool(workflow_control),
    )
