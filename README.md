# WAI MOSS 角色动作提示词生成器（热加载优化版）

这是 `WAI_MOSS_character_select_for_ComfyUI` 的独立热加载优化版，也是从 SDXL 版 WAI 角色选择器迁移而来的 MOSS 自然语言提示词插件。本版把提示词拆成**固定身份、可替换服装、可替换装饰、动作**四层，并为节点增加独立的服装和装饰下拉框。两个 MOSS 插件可以同时存在，节点 ID、显示名、接口路由和目录互不冲突；旧插件及其工作流不会被自动修改。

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
- **分层提示词**：身份特征仍由角色文件提供；服装和装饰各自有独立 JSON 和下拉框，可以单独更换，不会把旧服装写死或覆盖角色特征。
- **向后兼容**：`outfit`、`accessory` 是可选输入，默认 `skip`；旧工作流即使没有这两个控件，也会按原来的方式生成提示词。
- **选择保护**：若当前选中的角色、动作、服装或装饰被删除，节点会显示对应的“⚠ 原内容已不存在，请重新选择”提示，等待重新选择；不会静默改成其他内容。
- **容错加载**：JSON 写坏时保留上一份有效数据，并在控制台打印 `[WAI_MOSS_HOT]` 前缀的警告；修好文件后会自动重新加载。
- **缓存更准确**：随机选项会根据实际抽中的角色、动作、服装、装饰生成缓存指纹；配置数据改变后也会让对应缓存失效。
- **独立部署**：全部代码和数据都在这个新目录中，不修改原插件。

## 身份、服装与装饰分层

- **固定身份层**：`character_prompts.json` + `character_anchors.json`。主要保存发型、发色、瞳色、兽耳、角、翅、尾巴、光环、体型等身份特征。角色专属的常见服装不再由角色名或身份描述强制指定。
- **服装层**：`outfits.json`。节点新增下拉框 `outfit`，选择后插入到身份描述之后；支持 `random` 和 `skip`。
- **装饰层**：`accessories.json`。节点新增下拉框 `accessory`，选择后插入到服装之后、动作之前；支持 `random` 和 `skip`。
- 当服装抽到 `random` 时，使用同一 `seed` 与角色、动作一起确定结果；因此同一 seed 重跑的结果可复现。
- 想要“只要角色特征、不指定服装或装饰”时，将对应下拉框选为 `skip`。服装/装饰与动作的分隔符沿用 `settings.json` 的 `separator`。

## 两个插件的关系

- 旧插件：`D:\comfyui\ComfyUI\core\custom_nodes\WAI_MOSS_character_select_for_ComfyUI`
- 新插件：`D:\comfyui\ComfyUI\core\custom_nodes\WAI_MOSS_character_select_hotreload_for_ComfyUI`

旧插件保持原样。旧工作流里的节点仍然调用旧插件；要使用新功能时，在节点菜单中查找带“热加载”前缀的新节点并替换。

## 首次启用

1. 完整退出并重新启动 ComfyUI（需要重新加载 Python 模块；只刷新网页不够）。
2. 在浏览器中强制刷新 ComfyUI 页面（`Ctrl+F5`）。
3. 右键节点菜单 → `WAI MOSS 选择器/热加载`。

新节点：

| 节点显示名 | 节点 ID | 用途 |
| --- | --- | --- |
| `(MOSS·热加载)角色动作提示词生成器` | `WAI_MOSS_HotReloadPromptSelector` | 选择角色/动作、预览、生成正负向提示词 |
| `(MOSS·热加载)工作流控制门` | `WAI_MOSS_HotReloadConditionalGate` | 控制是否继续执行工作流 |
| `(MOSS·热加载)文本连接器` | `WAI_MOSS_HotReloadTextConcatenate` | 连接文本 |

## 界面中文说明

节点标题、节点分类、输出接口名和参数显示标签均采用中文。内部参数名与 JSON 字段名保持不变，避免破坏已有工作流和接口兼容性。

| 内部参数名 | 界面显示 | 说明 |
| --- | --- | --- |
| `seed` | 随机种子 | 只在选项为 `random` 时显示 |
| `character` | 角色 | 固定身份层 |
| `action` | 动作 | 动作长句层 |
| `workflow_control` | 工作流控制 | 开启时继续执行，关闭时只预览 |
| `add_nsfw` | 加入 NSFW 内容 | 是否追加 `settings.json` 中的 NSFW 片段 |
| `outfit` | 服装（可替换） | 可选服装层 |
| `accessory` | 装饰（可替换） | 可选装饰层 |

`random` 表示按当前种子随机选择，`skip` 表示不指定该层内容；这两个保留值沿用插件原有的接口约定。鼠标悬停在参数上可查看中文用途说明。

## 在工作流中替换节点

将旧节点按下面一一对应替换，输入端和输出端的连接方式保持不变：

- `(MOSS)角色动作提示词生成器` → `(MOSS·热加载)角色动作提示词生成器`
- `(MOSS)工作流控制门` → `(MOSS·热加载)工作流控制门`
- `(MOSS)文本连接器` → `(MOSS·热加载)文本连接器`

生成器保留五个必需输入（`seed`、`character`、`action`、`workflow_control`、`add_nsfw`），新增两个可选输入（`outfit`、`accessory`，默认均为 `skip`）；三个输出仍然是正向提示词、负向提示词和工作流控制门信号。原有角色/动作数据已复制到新插件目录。

重启后端并强制刷新后，已有工作流中的生成器会自动出现“服装/装饰”下拉框。若当前打开的工作流仍是旧页面状态，请重新载入工作流或重新从磁盘打开保存的文件。

## 热加载哪些内容

在 ComfyUI 页面打开时，修改以下文件不需要重启后端，也不需要刷新页面：

| 文件 | 内容 |
| --- | --- |
| `character_prompts.json` | 固定身份长句提示词，键为角色名，值为提示词 |
| `character_anchors.json` | 固定身份锚点；会追加在动作提示词之后，进一步稳住角色身份 |
| `action_zh_CN.json` | 动作提示词的中文长句映射 |
| `outfits.json` | 可替换服装长句提示词，键为服装显示名 |
| `accessories.json` | 可替换装饰长句提示词，键为装饰显示名 |
| `settings.json` | 全局前缀、后缀、负向提示词、NSFW 片段、分隔符 |
| `character_previews.json` | 角色预览图数据 |

保存文件后，最多等待约 2 秒（页面切到前台时会立即检查）。角色、动作、服装、装饰和配置数据都支持热加载，JSON 必须可以正常解析。加载失败时，当前正在使用的有效快照保持不变；控制台会打印原因，修复文件后继续自动加载。服装或装饰文件使用保留名 `skip`、`random` 时会拒绝该次加载并保留上一份有效快照。

修改 Python（`__init__.py`、`data_store.py`、`prompt_builder.py`）或前端（`web/hotreload.js`）后仍需：重启 ComfyUI 后端，并强制刷新浏览器。

修改角色、动作、服装、装饰或配置内容时，“字符内容”发生变化会触发提示词版本更新；修改预览图数据只会刷新角色预览，不会让整批提示词缓存失效。

## 提示词拼接顺序

生成器按照以下顺序拼接非空内容，使用 `settings.json` 的 `separator`（默认两个换行）连接：

1. `pos_prompt`
2. 固定身份提示词（`character_prompts.json`）
3. 服装提示词（`outfits.json`）
4. 装饰提示词（`accessories.json`）
5. 动作提示词（`action_zh_CN.json`）
6. 固定身份锚点（`character_anchors.json`）
7. `add_nsfw` 开启时的 `nsfw`
8. `pos_suffix`

负向提示词来自 `settings.json` 的 `neg_prompt`。选择 `random` 时使用 `seed` 作为随机种子；选择 `skip` 时跳过对应角色、动作、服装或装饰内容。身份锚点放在动作之后，是为了在长提示词末尾再次强调固定身份；它不会携带可替换服装或装饰。

## 数据文件说明

- `settings.json` 的字段都应为字符串：`pos_prompt`、`pos_suffix`、`neg_prompt`、`nsfw`、`separator`。
- `character_prompts.json`、`character_anchors.json`、`action_zh_CN.json`、`outfits.json`、`accessories.json` 必须是“字符串键 → 字符串值”的 JSON 对象。
- `character_previews.json` 必须是“角色名 → data URL 字符串”的 JSON 对象。
- 角色没有预览图时仍可正常选择，只是不显示头像。
- 服装和装饰新增条目只需在对应 JSON 中加一行“中文显示名: 英文长句提示词”；重启后首次生成会读取新条目，保存后最多约 2 秒会在页面热更新下拉项。删除当前选中的角色、动作、服装或装饰后，该节点会显示缺失标记并要求重新选择；不会自动替换成其他条目。

## 验证记录

- 节点数据：406 个固定身份、639 个动作、49 套服装、36 种装饰；角色/动作/服装/装饰下拉列表均包含 `skip`、`random`。装饰层当前保持单选，适合在服装之外叠加一件配件。
- 已通过 Python 编译检查、身份/服装/装饰/动作分层顺序检查、缓存指纹检查、随机选择检查、未知选项校验。
- 已用临时数据验证：正常热更新、损坏 JSON 保留旧快照、修复后重新加载、服装/装饰保留名拒绝、预览图损坏时保留旧预览、接口返回正常。
- 已通过 Node 语法检查确认 `web/hotreload.js` 可以按 ES 模块解析。
- 本版本没有改动旧插件目录；主工作流中的热加载节点使用新参数时，`outfit`/`accessory` 默认值都为 `skip`，所以旧工作流可以继续按旧方式出图。
