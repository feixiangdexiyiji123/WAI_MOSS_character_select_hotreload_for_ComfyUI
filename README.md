# WAI MOSS 角色动作提示词生成器（热加载优化版）

这是 `WAI_MOSS_character_select_for_ComfyUI` 的独立热加载优化版，也是从 SDXL 版 WAI 角色选择器迁移而来的 MOSS 自然语言提示词插件。两个 MOSS 插件可以同时存在，节点 ID、显示名、接口路由和目录互不冲突；旧插件及其工作流不会被自动修改。

- 仓库地址：<https://github.com/feixiangdexiyiji123/WAI_MOSS_character_select_hotreload_for_ComfyUI>
- 作者 / 维护者：[@feixiangdexiyiji123](https://github.com/feixiangdexiyiji123)

> 内容提示：本仓库包含成人向角色预览图和提示词数据，仅限成年人使用。

## 来源与上游

本插件的来源和修改关系如下：

1. 角色/动作提示词与预览图的原始数据来自 [@lanner0403 的 WAI-NSFW-illustrious-character-select](https://github.com/lanner0403/WAI-NSFW-illustrious-character-select)。
2. SDXL ComfyUI 节点版本来自 [zch9241/WAI_NSFW_illustrious_character_select_for_ComfyUI](https://github.com/zch9241/WAI_NSFW_illustrious_character_select_for_ComfyUI)，本插件参考的本地版本对应提交 `7244bf03be8c70f451a657c24ba5c6478bd88e90`（2026-02-27）。
3. 在本地 MOSS 版本 `WAI_MOSS_character_select_for_ComfyUI` 的基础上，本仓库完成了独立目录拆分、JSON 热加载、前端原地刷新、选择缺失保护和缓存指纹优化。

**相比上游 SDXL 版的改动：**

- 保留六大作品共 406 个角色：明日方舟、赛马娘、碧蓝航线、碧蓝档案、Fate、胜利女神。
- 保留全部 639 个动作，并把标签式动作提示词改写成适合 MOSS 的长句自然语言。
- 删除 `MODEL`/`CLIP` 输入输出、CLIP 编码、LoRA 开关与动态 `<lora:...>` 解析，以及 SDXL 专用画质增强选项。
- 新增独立的 MOSS 节点、JSON 热加载和角色预览热更新。

上游仓库未附明确的开源许可证。角色/动作数据、提示词和预览图的版权归原作者及各素材作者所有；本仓库仅记录适配和代码修改，不代表上游作者对本版本的认可或担保。

## 安装

把本仓库放到 ComfyUI 的自定义节点目录，例如：

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/feixiangdexiyiji123/WAI_MOSS_character_select_hotreload_for_ComfyUI.git
```

重启 ComfyUI 并刷新页面即可，无需安装额外依赖。

## 优化内容

- **数据热加载**：编辑本目录下的 JSON 后，ComfyUI 页面在前台时每 2 秒检查一次版本；版本变化时只请求变化的部分。
- **前端原地刷新**：节点上的角色、动作下拉框和角色预览图会在原节点内更新，不会把节点删掉重建。
- **选择保护**：若当前选中的角色或动作被删除，节点会显示“⚠ 原角色已不存在，请重新选择”或“⚠ 原动作已不存在，请重新选择”，等待重新选择；不会静默改成其他角色。
- **容错加载**：JSON 写坏时保留上一份有效数据，并在控制台打印 `[WAI_MOSS_HOT]` 前缀的警告；修好文件后会自动重新加载。
- **缓存更准确**：随机选项会根据实际抽中的角色/动作生成缓存指纹；配置数据改变后也会让对应缓存失效。
- **独立部署**：全部代码和数据都在这个新目录中，不修改原插件。

## 两个插件的关系

- 旧插件：`D:\comfyui\ComfyUI\core\custom_nodes\WAI_MOSS_character_select_for_ComfyUI`
- 新插件：`D:\comfyui\ComfyUI\core\custom_nodes\WAI_MOSS_character_select_hotreload_for_ComfyUI`

旧插件保持原样。旧工作流里的节点仍然调用旧插件；要使用新功能时，在节点菜单中查找带“热加载”前缀的新节点并替换。

## 首次启用

1. 完整退出并重新启动 ComfyUI（需要重新加载 Python 模块；只刷新网页不够）。
2. 在浏览器中强制刷新 ComfyUI 页面（`Ctrl+F5`）。
3. 右键节点菜单 → `WAI MOSS Selector/热加载`。

新节点：

| 节点显示名 | 节点 ID | 用途 |
| --- | --- | --- |
| `(MOSS·热加载)角色动作提示词生成器` | `WAI_MOSS_HotReloadPromptSelector` | 选择角色/动作、预览、生成正负向提示词 |
| `(MOSS·热加载)工作流控制门` | `WAI_MOSS_HotReloadConditionalGate` | 控制是否继续执行工作流 |
| `(MOSS·热加载)文本连接器` | `WAI_MOSS_HotReloadTextConcatenate` | 连接文本 |

## 在工作流中替换节点

将旧节点按下面一一对应替换，输入端和输出端的连接方式保持不变：

- `(MOSS)角色动作提示词生成器` → `(MOSS·热加载)角色动作提示词生成器`
- `(MOSS)工作流控制门` → `(MOSS·热加载)工作流控制门`
- `(MOSS)文本连接器` → `(MOSS·热加载)文本连接器`

生成器仍然是相同的五个输入（`seed`、`character`、`action`、`workflow_control`、`add_nsfw`）和三个输出（正向提示词、负向提示词、工作流控制门信号）。原有角色/动作数据已复制到新插件目录。

## 热加载哪些内容

在 ComfyUI 页面打开时，修改以下文件不需要重启后端，也不需要刷新页面：

| 文件 | 内容 |
| --- | --- |
| `character_prompts.json` | 角色长句提示词，键为角色名，值为提示词 |
| `character_anchors.json` | 角色外观锚点；会追加在角色/动作提示词之后 |
| `action_zh_CN.json` | 动作提示词的中文长句映射 |
| `settings.json` | 全局前缀、后缀、负向提示词、NSFW 片段、分隔符 |
| `character_previews.json` | 角色预览图数据 |

保存文件后，最多等待约 2 秒（页面切到前台时会立即检查）。JSON 必须可以正常解析。加载失败时，当前正在使用的有效快照保持不变；控制台会打印原因，修复文件后继续自动加载。

修改 Python（`__init__.py`、`data_store.py`）或前端（`web/hotreload.js`）后仍需：重启 ComfyUI 后端，并强制刷新浏览器。

修改提示词数据时，“字符内容”发生变化会触发提示词版本更新；修改预览图数据只会刷新角色预览，不会让整批提示词缓存失效。

## 提示词拼接顺序

生成器按照以下顺序拼接非空内容，使用 `settings.json` 的 `separator`（默认两个换行）连接：

1. `pos_prompt`
2. 角色提示词（`character_prompts.json`）
3. 动作提示词（`action_zh_CN.json`）
4. 角色外观锚点（`character_anchors.json`）
5. `add_nsfw` 开启时的 `nsfw`
6. `pos_suffix`

负向提示词来自 `settings.json` 的 `neg_prompt`。选择 `random` 时使用 `seed` 作为随机种子；选择 `skip` 时跳过对应角色或动作内容。

## 数据文件说明

- `settings.json` 的字段都应为字符串：`pos_prompt`、`pos_suffix`、`neg_prompt`、`nsfw`、`separator`。
- `character_prompts.json`、`character_anchors.json`、`action_zh_CN.json` 必须是“字符串键 → 字符串值”的 JSON 对象。
- `character_previews.json` 必须是“角色名 → data URL 字符串”的 JSON 对象。
- 角色没有预览图时仍可正常选择，只是不显示头像。
- 删除当前选中的角色或动作后，该节点会显示缺失标记并要求重新选择；不会自动替换成其他条目。

## 验证记录

- 节点数据：406 个角色、639 个动作；动态下拉列表包含 `skip`、`random`。
- 已通过 Python 编译检查、提示词拼接检查、缓存指纹检查、随机选择检查。
- 已用临时数据验证：正常热更新、损坏 JSON 保留旧快照、修复后重新加载、预览图损坏时保留旧预览、接口返回正常。
- 已通过 Node 语法检查确认 `web/hotreload.js` 可以按 ES 模块解析。
