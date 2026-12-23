import { app } from "../../../scripts/app.js";

const NODE_ID = "WAI_MOSS_HotReloadPromptSelector";
const ROUTE_BASE = "/wai-moss-hot-char-select";
const ROUTES = {
	version: `${ROUTE_BASE}/get-version`,
	options: `${ROUTE_BASE}/get-options`,
	images: `${ROUTE_BASE}/get-char-image`,
	promptPreview: `${ROUTE_BASE}/preview-prompt`,
};
const POLL_INTERVAL = 2000;
const SPLIT_LAYOUT_MARKER = "moss_split_prompt_preview";
const PROMPT_PANEL_STYLE_ID = "wai-moss-hot-prompt-panel-style";
const PROMPT_PANEL_STYLE = `
.dom-widget:has(> .moss-prompt-host) { pointer-events: none !important; }
.moss-prompt-host {
	display: grid;
	grid-template-columns: 50% 50%;
	width: 100%;
	height: 100%;
	box-sizing: border-box;
	pointer-events: none;
}
.moss-prompt-panel {
	display: flex;
	flex-direction: column;
	gap: 5px;
	min-width: 0;
	min-height: 0;
	height: 100%;
	box-sizing: border-box;
	padding: 2px 5px 6px 15px;
	pointer-events: none;
	color: #d7e2ef;
	font-family: inherit;
}
.moss-prompt-head {
	display: flex;
	align-items: center;
	gap: 6px;
	min-height: 18px;
	font-size: 12px;
	font-weight: 600;
	line-height: 18px;
	color: #e8eef5;
}
.moss-prompt-badge {
	padding: 0 4px;
	border: 1px solid #516173;
	border-radius: 3px;
	color: #9fb4cc;
	font-size: 10px;
	font-weight: 400;
	line-height: 14px;
}
.moss-prompt-status {
	margin-left: auto;
	color: #8fa2b8;
	font-size: 10px;
	font-weight: 400;
	white-space: nowrap;
}
.moss-prompt-status[data-state="error"] { color: #ffb74d; }
.moss-prompt-resolved {
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
	max-height: 34px;
	color: #9fb4cc;
	font-size: 11px;
	line-height: 15px;
	white-space: normal;
	word-break: break-word;
}
.moss-prompt-error {
	display: none;
	overflow: auto;
	max-height: 64px;
	color: #ffb74d;
	font-size: 11px;
	line-height: 15px;
	white-space: normal;
	word-break: break-word;
	pointer-events: auto;
}
.moss-prompt-error.visible { display: block; }
.moss-prompt-textarea {
	flex: 1 1 auto;
	min-height: 0;
	width: 100%;
	box-sizing: border-box;
	padding: 8px 9px;
	border: 1px solid #3f4b59;
	border-radius: 5px;
	outline: none;
	background: #181c21;
	color: #dfe7f0;
	font-family: ui-monospace, "Microsoft YaHei", Consolas, monospace;
	font-size: 11px;
	line-height: 1.55;
	white-space: pre-wrap;
	word-break: break-word;
	resize: none;
	overflow-x: hidden;
	overflow-y: auto;
	pointer-events: auto !important;
	color-scheme: dark;
}
.moss-prompt-textarea:focus { border-color: #6b8fb5; }
.moss-prompt-textarea::placeholder { color: #7f91a5; }
.moss-prompt-textarea::-webkit-scrollbar { width: 8px; }
.moss-prompt-textarea::-webkit-scrollbar-thumb {
	border-radius: 4px;
	background: #4b5a6c;
}
`;

function ensurePromptPanelStyle() {
	if (document.getElementById(PROMPT_PANEL_STYLE_ID)) return;
	const style = document.createElement("style");
	style.id = PROMPT_PANEL_STYLE_ID;
	style.textContent = PROMPT_PANEL_STYLE;
	document.head.appendChild(style);
}
const NAME_COLLATOR = new Intl.Collator("zh-Hans-CN", {
	numeric: true,
	sensitivity: "base",
});
const MISSING_CHARACTER = "⚠ 原角色已不存在，请重新选择";
const MISSING_ACTION = "⚠ 原动作已不存在，请重新选择";
const MISSING_OUTFIT = "⚠ 原服装已不存在，请重新选择";
const MISSING_ACCESSORY = "⚠ 原装饰已不存在，请重新选择";
const KIND_LABELS = { character: "角色", action: "动作", outfit: "服装", accessory: "装饰" };
const RESERVED_SELECTIONS = new Set(["skip", "random"]);
const ACTION_GROUPS = ["有衣物", "无衣物", "SFW"];
const WIDGET_LABELS = {
	seed: "随机种子",
	character: "角色",
	action: "动作",
	workflow_control: "工作流控制",
	add_nsfw: "加入 NSFW 内容",
	outfit: "服装（可替换）",
	accessory: "装饰（可替换）",
};
const WIDGET_TOOLTIPS = {
	seed: "仅在角色、动作、服装或装饰选择 random 时显示；同一种子会得到相同结果。",
	character: "选择固定身份；选项先按作品分组（同作品连续，组标题显示作品名），组内按版本从高到低、同版本按名称排序；random 为按种子随机，skip 为不指定角色。",
	action: "动作分为“有衣物动作”“无衣物动作”和“SFW 动作”三个下拉框；按版本从高到低、同版本按名称排序。选定其中一个具体动作后，其余分类不生效且不可选择。random 为按种子随机，skip 为不指定动作。",
	workflow_control: "开启时继续执行工作流；关闭时只预览随机选择结果，并在控制门处停止。",
	add_nsfw: "开启后会在提示词中加入 settings.json 的 NSFW 片段。",
	outfit: "选择可替换服装；按版本分组，组标题显示版本号，组内按名称排序；skip 为不指定，random 为按同一种子随机。",
	accessory: "选择可替换装饰；按版本分组，组标题显示版本号，组内按名称排序；skip 为不指定，random 为按同一种子随机。",
};

const state = {
	nodes: new Set(),
	characters: [],
	characterVersions: {},
	actions: [],
	actionVersions: {},
	actionClothing: {},
	outfits: [],
	outfitVersions: {},
	accessories: [],
	accessoryVersions: {},
	images: {},
	promptVersion: "",
	previewVersion: "",
	optionsLoaded: false,
	previewsLoaded: false,
	refreshing: false,
	timerId: null,
	lastError: "",
};

async function fetchJson(url) {
	const response = await fetch(url, { cache: "no-store" });
	if (!response.ok) {
		throw new Error(`${response.status} ${response.statusText}`);
	}
	return await response.json();
}

function reportError(error) {
	const text = String(error?.message || error);
	if (state.lastError === text) return;
	state.lastError = text;
	console.warn(`[WAI_MOSS_HOT] 刷新插件数据失败（继续使用上一份有效数据）：`, error);
}

function clearError() {
	state.lastError = "";
}

function readVersionMap(value) {
	return value && typeof value === "object" && !Array.isArray(value)
		? value
		: {};
}

function versionOf(name, versions) {
	const version = Number(versions?.[name]);
	return Number.isInteger(version) && version > 0 ? version : 1;
}

function formatVersionedName(name, versions) {
	return `[v${versionOf(name, versions)}] ${name}`;
}

function actionNameSortKey(name) {
	const text = String(name);
	const match = text.match(/(?:->|→)\s*(.+)$/);
	return (match ? match[1] : text).trim();
}

function sortNamesByVersion(names, versions, sortKey = (name) => name) {
	return [...names].sort((left, right) => {
		const versionDiff =
			versionOf(right, versions) - versionOf(left, versions);
		if (versionDiff !== 0) return versionDiff;
		const nameDiff = NAME_COLLATOR.compare(sortKey(left), sortKey(right));
		return nameDiff || NAME_COLLATOR.compare(left, right);
	});
}

function sortChoiceNames(names, versions, sortKey = (name) => name) {
	const unique = [...new Set(names)];
	const reserved = [...RESERVED_SELECTIONS].filter((name) =>
		unique.includes(name)
	);
	const regular = unique.filter((name) => !RESERVED_SELECTIONS.has(name));
	return [
		...reserved,
		...sortNamesByVersion(regular, versions, sortKey),
	];
}

const CHARACTER_WORK_ORDER = [
	"明日方舟",
	"碧蓝航线",
	"碧蓝档案",
	"Fate",
	"胜利女神：妮姬",
	"赛马娘",
	"终末地",
];
const CHARACTER_WORK_SET = new Set(CHARACTER_WORK_ORDER);

function normalizeCharacterWork(tag) {
	const text = String(tag).trim();
	const lower = text.toLowerCase();
	if (lower === "blue archive" || text === "蔚蓝档案") return "碧蓝档案";
	if (text.startsWith("胜利女神")) return "胜利女神：妮姬";
	if (
		lower === "fate" ||
		lower.startsWith("fate/") ||
		lower.startsWith("fate ")
	) {
		return "Fate";
	}
	if (text === "魔法少女伊莉雅") return "Fate";
	return CHARACTER_WORK_SET.has(text) ? text : "";
}

function characterWorkOf(name) {
	const text = String(name);
	const tags = [...text.matchAll(/[（(]\s*([^（）()]+?)\s*[）)]/g)];
	for (let index = tags.length - 1; index >= 0; index -= 1) {
		const work = normalizeCharacterWork(tags[index][1]);
		if (work) return work;
	}
	for (const work of CHARACTER_WORK_ORDER) {
		if (text.includes(work)) return work;
	}
	if (/fate/i.test(text)) return "Fate";
	if (/blue archive/i.test(text)) return "碧蓝档案";
	return "其他";
}

function characterNameSortKey(name) {
	return String(name)
		.replace(
			/[（(]\s*(?:Fate(?:\/[^（）()]*)?|Blue Archive|魔法少女伊莉雅|明日方舟|碧蓝航线|碧蓝档案|胜利女神：妮姬|赛马娘|终末地)\s*[）)]/gi,
			""
		)
		.replace(/\s+/g, " ")
		.trim();
}

function groupCharacterNamesByWork(names, versions) {
	const unique = [...new Set(names)];
	const reserved = [...RESERVED_SELECTIONS].filter((name) =>
		unique.includes(name)
	);
	const regular = unique.filter(
		(name) =>
			!RESERVED_SELECTIONS.has(name) && name !== MISSING_CHARACTER
	);
	const groupMap = new Map();
	const groups = [];
	for (const name of regular) {
		const work = characterWorkOf(name);
		if (!groupMap.has(work)) {
			const group = { work, names: [] };
			groupMap.set(work, group);
			groups.push(group);
		}
		groupMap.get(work).names.push(name);
	}
	for (const group of groups) {
		group.names = sortNamesByVersion(
			group.names,
			versions,
			characterNameSortKey
		);
	}
	return {
		reserved,
		groups,
		names: [...reserved, ...groups.flatMap((group) => group.names)],
	};
}

function sortCharacterChoiceNames(names, versions) {
	return groupCharacterNamesByWork(names, versions).names;
}

function notifyNodesOptionsChanged() {
	for (const node of state.nodes) {
		node.__waiMossHotReload?.applyOptions();
	}
}

function notifyNodesPreviewChanged() {
	for (const node of state.nodes) {
		node.__waiMossHotReload?.updatePreview();
	}
}

function showWarningToast(missingFlags) {
	const details = Object.entries(KIND_LABELS)
		.filter(([kind]) => missingFlags?.[kind])
		.map(([, label]) => `原先选中的${label}已不存在，请重新选择。`);
	if (!details.length) return;

	const toast = app.extensionManager?.toast;
	try {
		toast?.add?.({
			severity: "warn",
			summary: "MOSS 热加载：下拉选项已更新",
			detail: details.join(" "),
		});
	} catch {
		// 不同版本的 ComfyUI 前端对 Toast 的支持有差异；
		// 即使 Toast 不可用，节点下拉框里仍会显示醒目的缺失提示。
	}
}

async function syncCatalog(force = false) {
	if (state.refreshing) return;
	state.refreshing = true;
	try {
		const version = await fetchJson(ROUTES.version);
		const needOptions =
			force ||
			!state.optionsLoaded ||
			version.version !== state.promptVersion;
		const needPreviews =
			force ||
			!state.previewsLoaded ||
			version.preview_version !== state.previewVersion;

		if (!needOptions && !needPreviews) {
			clearError();
			return;
		}

		const jobs = [];
		let options = null;
		let images = null;

		if (needOptions) {
			jobs.push(
				fetchJson(ROUTES.options).then((data) => {
					options = data;
				})
			);
		}
		if (needPreviews) {
			jobs.push(
				fetchJson(ROUTES.images).then((data) => {
					images = data;
				})
			);
		}

		const results = await Promise.allSettled(jobs);
		const rejected = results.find((result) => result.status === "rejected");

		if (options) {
			state.characters = Array.isArray(options.characters)
				? options.characters
				: [];
			state.characterVersions = readVersionMap(options.character_versions);
			state.actions = Array.isArray(options.actions)
				? options.actions
				: [];
			state.actionVersions = readVersionMap(options.action_versions);
			state.actionClothing =
				options.action_clothing && typeof options.action_clothing === "object"
					? options.action_clothing
					: {};
			state.outfits = Array.isArray(options.outfits)
				? options.outfits
				: [];
			state.outfitVersions = readVersionMap(options.outfit_versions);
			state.accessories = Array.isArray(options.accessories)
				? options.accessories
				: [];
			state.accessoryVersions = readVersionMap(options.accessory_versions);
			state.optionsLoaded = true;
			state.promptVersion = options.version ?? version.version ?? "";
			notifyNodesOptionsChanged();
		}

		if (images !== null) {
			state.images = images && typeof images === "object" ? images : {};
			state.previewsLoaded = true;
			state.previewVersion = version.preview_version ?? "";
			notifyNodesPreviewChanged();
		}

		if (rejected) {
			reportError(rejected.reason);
		} else {
			clearError();
		}
	} catch (error) {
		reportError(error);
	} finally {
		state.refreshing = false;
	}
}

function ensurePolling() {
	if (state.timerId !== null) return;
	state.timerId = window.setInterval(() => {
		if (!document.hidden && state.nodes.size > 0) {
			void syncCatalog(false);
			for (const node of state.nodes) {
				node.__waiMossHotReload?.pollPromptPreview?.();
			}
		}
	}, POLL_INTERVAL);
}

app.registerExtension({
	name: "Comfy.WAI_MOSS_CharSelect.HotReload",

	setup() {
		const refreshIfActive = () => {
			if (!document.hidden && state.nodes.size > 0) {
				void syncCatalog(false);
			}
		};
		document.addEventListener("visibilitychange", () => {
			if (!document.hidden) refreshIfActive();
		});
		window.addEventListener("focus", refreshIfActive);
	},

	async beforeRegisterNodeDef(nodeType, nodeData) {
		if (nodeData.name !== NODE_ID) return;
		ensurePromptPanelStyle();

		const originalOnNodeCreated = nodeType.prototype.onNodeCreated;
		nodeType.prototype.onNodeCreated = function () {
			const result = originalOnNodeCreated?.apply(this, arguments);
			const node = this;

			const previewTopPadding = 12;
			const imageWidget = this.addCustomWidget({
				name: "moss_character_preview",
				type: "custom_image",
				image: null,
				serialize: false,
				draw(ctx, widgetNode, width, y) {
					const img = this.image;
					if (!img || !img.complete || !img.naturalWidth) return;
					const maxWidth = Math.max(32, width - 16);
					const scale = Math.min(1, maxWidth / img.naturalWidth);
					const drawWidth = img.naturalWidth * scale;
					const drawHeight = img.naturalHeight * scale;
					const x = (width - drawWidth) / 2;
					ctx.drawImage(img, x, y + previewTopPadding, drawWidth, drawHeight);
				},
				computeSize(width) {
					const img = this.image;
					const widgetWidth = this.width || Math.max(32, width / 2);
					if (!img || !img.naturalWidth) return [widgetWidth, 0];
					const maxWidth = Math.max(32, widgetWidth - 16);
					const scale = Math.min(1, maxWidth / img.naturalWidth);
					return [widgetWidth, img.naturalHeight * scale + previewTopPadding + 12];
				},
			});
			this.imageWidget = imageWidget;

			// 用中文显示节点参数名和说明，同时保留内部参数名不变，
			// 这样已有工作流的参数映射不会受影响。
			for (const widget of this.widgets ?? []) {
				if (WIDGET_LABELS[widget.name]) widget.label = WIDGET_LABELS[widget.name];
				if (WIDGET_TOOLTIPS[widget.name]) {
					widget.tooltip = WIDGET_TOOLTIPS[widget.name];
					widget.options = widget.options || {};
					widget.options.tooltip = WIDGET_TOOLTIPS[widget.name];
				}
			}

			const characterWidget = this.widgets.find((w) => w.name === "character");
			const actionWidget = this.widgets.find((w) => w.name === "action");
			const outfitWidget = this.widgets.find((w) => w.name === "outfit");
			const accessoryWidget = this.widgets.find((w) => w.name === "accessory");
			if (!characterWidget || !actionWidget) return result;

			const cleanChoices = (values) =>
				Array.isArray(values)
					? values.filter(
							(value) =>
								typeof value === "string" &&
								value !== MISSING_CHARACTER &&
								value !== MISSING_ACTION &&
								value !== MISSING_OUTFIT &&
								value !== MISSING_ACCESSORY
					  )
					: [];

			let characterChoices = sortCharacterChoiceNames(
				state.optionsLoaded
					? state.characters
					: cleanChoices(characterWidget.options?.values),
				state.characterVersions
			);
			let actionChoices = sortChoiceNames(
				state.optionsLoaded
					? state.actions
					: cleanChoices(actionWidget.options?.values),
				state.actionVersions,
				actionNameSortKey
			);
			let outfitChoices = sortChoiceNames(
				state.optionsLoaded
					? state.outfits
					: cleanChoices(outfitWidget?.options?.values),
				state.outfitVersions
			);
			let accessoryChoices = sortChoiceNames(
				state.optionsLoaded
					? state.accessories
					: cleanChoices(accessoryWidget?.options?.values),
				state.accessoryVersions
			);

			const actionCategoryOf = (value) => {
				if (!value || RESERVED_SELECTIONS.has(value) || value === MISSING_ACTION) {
					return null;
				}
				const category = state.actionClothing?.[value];
				return ACTION_GROUPS.includes(category) ? category : ACTION_GROUPS[1];
			};
			const actionNamesInGroup = (group) =>
				sortNamesByVersion(
					actionChoices.filter(
						(name) =>
							!RESERVED_SELECTIONS.has(name) &&
							name !== MISSING_ACTION &&
							actionCategoryOf(name) === group
					),
					state.actionVersions,
					actionNameSortKey
				);
			const actionSliderChoices = () => {
				const category = actionCategoryOf(actionWidget.value);
				if (!category) return actionChoices;
				return actionNamesInGroup(category);
			};

			// 用三个独立下拉框分别展示“有衣物 / 无衣物 / SFW”动作；
			// 真正选中的值仍写回隐藏的原生 action 控件，确保旧工作流和序列化格式不变。
			// 前端分为上下两个区块：上方“NSFW”（有衣物 / 无衣物），下方“SFW”。
			const createActionSection = () => {
				const section = document.createElement("div");
				section.style.cssText =
					"display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box;padding:2px 6px;font-family:inherit;";
				return section;
			};
			const createActionSectionTitle = (text, color) => {
				const title = document.createElement("div");
				title.textContent = text;
				title.style.cssText =
					`font-size:11px;font-weight:700;line-height:1.2;letter-spacing:0.08em;` +
					`color:${color};margin:0;user-select:none;`;
				return title;
			};
			// 角色下拉框显示版本并排序，但仍用隐藏的原生 character 控件保存值，
			// 这样旧工作流和序列化格式保持不变。
			const characterUiContainer = createActionSection();
			const createCharacterSelectRow = () => {
				const row = document.createElement("div");
				row.style.cssText =
					"display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;";
				const label = document.createElement("span");
				label.textContent = WIDGET_LABELS.character;
				label.style.cssText =
					"flex:0 0 76px;font-size:12px;color:#ddd;white-space:nowrap;";
				const select = document.createElement("select");
				select.style.cssText =
					"flex:1 1 auto;min-width:0;width:100%;height:28px;box-sizing:border-box;" +
					"background:#1f1f1f;color:#eee;border:1px solid #5a5a5a;border-radius:4px;" +
					"padding:0 4px;font-size:12px;color-scheme:dark;";
				select.title = WIDGET_TOOLTIPS.character;
				select.setAttribute("aria-label", "角色");
				select.addEventListener("change", () => {
					const selectedOption = select.selectedOptions[0];
					if (select.disabled || selectedOption?.disabled) {
						updateCharacterSelectUI();
						return;
					}
					const nextValue = select.value;
					if (characterWidget.value === nextValue) {
						updateCharacterSelectUI();
						return;
					}
					characterWidget.value = nextValue;
					characterWidget.callback?.(nextValue, null, node, null, null);
				});

				const buttonStyle =
					"flex:0 0 26px;height:28px;box-sizing:border-box;padding:0;" +
					"background:#1f1f1f;color:#eee;border:1px solid #5a5a5a;border-radius:4px;" +
					"font-size:12px;line-height:1;cursor:pointer;";
				const stepCharacter = (delta) => {
					if (select.disabled) return;
					const options = [...select.options];
					if (!options.length) return;
					let index = options.findIndex(
						(option) => option.value === select.value
					);
					if (index === -1) index = 0;
					for (let offset = 1; offset <= options.length; offset += 1) {
						const next =
							(index + delta * offset + options.length * 2) %
							options.length;
						if (options[next].disabled) continue;
						select.value = options[next].value;
						select.dispatchEvent(new Event("change", { bubbles: true }));
						return;
					}
				};
				const createStepButton = (delta, symbol, title) => {
					const button = document.createElement("button");
					button.type = "button";
					button.textContent = symbol;
					button.title = title;
					button.setAttribute("aria-label", title);
					button.style.cssText = buttonStyle;
					button.addEventListener("click", (event) => {
						event.preventDefault();
						stepCharacter(delta);
					});
					return button;
				};
				const prevButton = createStepButton(-1, "◀", "向左切换角色");
				const nextButton = createStepButton(1, "▶", "向右切换角色");
				row.append(label, prevButton, select, nextButton);
				return { row, label, select, prevButton, nextButton };
			};
			const characterSelectRow = createCharacterSelectRow();
			characterUiContainer.append(characterSelectRow.row);
			const updateCharacterSelectUI = () => {
				const { select, prevButton, nextButton } = characterSelectRow;
				select.replaceChildren();
				const addOption = (value, text, disabled = false) => {
					const option = document.createElement("option");
					option.value = value;
					option.textContent = text;
					option.disabled = disabled;
					select.append(option);
				};
				addOption("skip", "不指定（skip）");
				addOption("random", "随机全部（random）");
				const { groups } = groupCharacterNamesByWork(
					characterChoices,
					state.characterVersions
				);
				for (const group of groups) {
					const optgroup = document.createElement("optgroup");
					optgroup.label = `${group.work}（${group.names.length}）`;
					for (const name of group.names) {
						const option = document.createElement("option");
						option.value = name;
						option.textContent = formatVersionedName(
							name,
							state.characterVersions
						);
						optgroup.append(option);
					}
					select.append(optgroup);
				}
				const value = characterWidget.value ?? "skip";
				if (![...select.options].some((option) => option.value === value)) {
					addOption(
						value,
						value === MISSING_CHARACTER
							? MISSING_CHARACTER
							: value || "（未选择角色）",
						true
					);
				}
				select.value = value;
				const hasEnabledOption = [...select.options].some(
					(option) => !option.disabled
				);
				prevButton.disabled = !hasEnabledOption;
				nextButton.disabled = !hasEnabledOption;
				prevButton.style.opacity = hasEnabledOption ? "1" : "0.35";
				nextButton.style.opacity = hasEnabledOption ? "1" : "0.35";
				prevButton.style.cursor = hasEnabledOption ? "pointer" : "not-allowed";
				nextButton.style.cursor = hasEnabledOption ? "pointer" : "not-allowed";
			};
			updateCharacterSelectUI();

			characterWidget.hidden = true;
			const nativeCharacterIndex = node.widgets.indexOf(characterWidget);
			const characterUiWidget = this.addDOMWidget(
				"moss_character_ui",
				"MOSS_CHARACTER_VERSION",
				characterUiContainer,
				{
					serialize: false,
					hideOnZoom: false,
					getMinHeight: () => 40,
					getMaxHeight: () => 40,
					getValue: () => characterWidget.value,
					setValue: (value) => {
						characterWidget.value = value;
					},
				}
			);
			characterUiWidget.serialize = false;
			if (characterUiWidget.options) characterUiWidget.options.serialize = false;
			const characterUiIndex = node.widgets.indexOf(characterUiWidget);
			if (nativeCharacterIndex !== -1 && characterUiIndex !== -1) {
				node.widgets.splice(characterUiIndex, 1);
				node.widgets.splice(nativeCharacterIndex + 1, 0, characterUiWidget);
			}

			const nsfwActionUiContainer = createActionSection();
			const sfwActionUiContainer = createActionSection();
			const createActionSelectRow = (group) => {
				const row = document.createElement("div");
				row.style.cssText =
					"display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;";
				const label = document.createElement("span");
				label.style.cssText =
					"flex:0 0 76px;font-size:12px;color:#ddd;white-space:nowrap;";
				const select = document.createElement("select");
				select.style.cssText =
					"flex:1 1 auto;min-width:0;width:100%;height:28px;box-sizing:border-box;" +
					"background:#1f1f1f;color:#eee;border:1px solid #5a5a5a;border-radius:4px;" +
					"padding:0 4px;font-size:12px;color-scheme:dark;";
				select.title = WIDGET_TOOLTIPS.action;
				select.setAttribute("aria-label", `${group}动作`);
				select.addEventListener("change", () => {
					const selectedOption = select.selectedOptions[0];
					if (select.disabled || selectedOption?.disabled) {
						updateActionGroupsUI();
						return;
					}
					const nextValue = select.value;
					if (actionWidget.value === nextValue) {
						updateActionGroupsUI();
						return;
					}
					actionWidget.value = nextValue;
					actionWidget.callback?.(nextValue, null, node, null, null);
				});

				// 恢复旧版原生下拉框的左右箭头切换：当前组内循环切换，跳过的选项
				// （例如被锁定的另一组）不会被选中。
				const buttonStyle =
					"flex:0 0 26px;height:28px;box-sizing:border-box;padding:0;" +
					"background:#1f1f1f;color:#eee;border:1px solid #5a5a5a;border-radius:4px;" +
					"font-size:12px;line-height:1;cursor:pointer;";
				const stepAction = (delta) => {
					if (select.disabled) return;
					const options = [...select.options];
					if (!options.length) return;
					let index = options.findIndex(
						(option) => option.value === select.value
					);
					if (index === -1) index = 0;
					for (let offset = 1; offset <= options.length; offset += 1) {
						const next =
							(index + delta * offset + options.length * 2) %
							options.length;
						if (options[next].disabled) continue;
						select.value = options[next].value;
						select.dispatchEvent(new Event("change", { bubbles: true }));
						return;
					}
				};
				const createStepButton = (delta, symbol, title) => {
					const button = document.createElement("button");
					button.type = "button";
					button.textContent = symbol;
					button.title = title;
					button.setAttribute("aria-label", title);
					button.style.cssText = buttonStyle;
					button.addEventListener("click", (event) => {
						event.preventDefault();
						stepAction(delta);
					});
					return button;
				};
				const prevButton = createStepButton(
					-1,
					"◀",
					`向左切换${group}动作`
				);
				const nextButton = createStepButton(
					1,
					"▶",
					`向右切换${group}动作`
				);

				row.append(label, prevButton, select, nextButton);
				return { row, label, select, prevButton, nextButton };
			};
			const actionSelectRows = Object.fromEntries(
				ACTION_GROUPS.map((group) => [group, createActionSelectRow(group)])
			);
			const actionHint = document.createElement("div");
			actionHint.style.cssText =
				"min-height:30px;font-size:11px;line-height:1.35;color:#9fb4cc;" +
				"white-space:normal;word-break:break-word;";
			const nsfwGroups = ACTION_GROUPS.filter((group) => group !== "SFW");
			const nsfwTitle = createActionSectionTitle("NSFW", "#f0a35e");
			nsfwTitle.title = "NSFW 动作：有衣物 / 无衣物";
			nsfwActionUiContainer.append(
				nsfwTitle,
				...nsfwGroups.map((group) => actionSelectRows[group].row),
				actionHint
			);
			const sfwTitle = createActionSectionTitle("SFW", "#8bd3a6");
			sfwTitle.title = "SFW 动作";
			sfwActionUiContainer.append(sfwTitle, actionSelectRows.SFW.row);

			actionWidget.hidden = true;
			const nativeActionIndex = node.widgets.indexOf(actionWidget);
			const actionUiWidget = this.addDOMWidget(
				"moss_action_group_ui",
				"MOSS_ACTION_GROUP",
				nsfwActionUiContainer,
				{
					serialize: false,
					hideOnZoom: false,
					getMinHeight: () => 140,
					getMaxHeight: () => 140,
					getValue: () => actionWidget.value,
					setValue: (value) => {
						actionWidget.value = value;
					},
				}
			);
			actionUiWidget.serialize = false;
			if (actionUiWidget.options) actionUiWidget.options.serialize = false;
			const actionUiIndex = node.widgets.indexOf(actionUiWidget);
			if (nativeActionIndex !== -1 && actionUiIndex !== -1) {
				node.widgets.splice(actionUiIndex, 1);
				node.widgets.splice(nativeActionIndex + 1, 0, actionUiWidget);
			}

			// SFW 区块紧跟在 NSFW 区块（含提示）下方，仍然读写同一个隐藏的 action 控件。
			const sfwUiWidget = this.addDOMWidget(
				"moss_sfw_action_ui",
				"MOSS_SFW_ACTION",
				sfwActionUiContainer,
				{
					serialize: false,
					hideOnZoom: false,
					getMinHeight: () => 68,
					getMaxHeight: () => 68,
					getValue: () => actionWidget.value,
					setValue: (value) => {
						actionWidget.value = value;
					},
				}
			);
			sfwUiWidget.serialize = false;
			if (sfwUiWidget.options) sfwUiWidget.options.serialize = false;
			const sfwUiIndex = node.widgets.indexOf(sfwUiWidget);
			if (sfwUiIndex !== -1) {
				node.widgets.splice(sfwUiIndex, 1);
				const anchorIndex = node.widgets.indexOf(actionUiWidget);
				if (anchorIndex !== -1) node.widgets.splice(anchorIndex + 1, 0, sfwUiWidget);
				else node.widgets.push(sfwUiWidget);
			}

			// 服装与装饰：按版本号分组显示，组标题写版本，条目名本身不再加 [vN] 前缀。
			// 仍然读写隐藏的原生控件，保证已有工作流的序列化格式不变。
			const createVersionedCombo = ({
				kind,
				widget,
				labelText,
				ariaLabel,
				tooltip,
				missingLabel,
				getChoices,
				getVersions,
			}) => {
				if (!widget) {
					return { domWidget: null, update: () => {} };
				}

				const container = createActionSection();
				const row = document.createElement("div");
				row.style.cssText =
					"display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;";
				const label = document.createElement("span");
				label.textContent = labelText;
				label.style.cssText =
					"flex:0 0 86px;font-size:12px;color:#ddd;white-space:nowrap;";
				const select = document.createElement("select");
				select.style.cssText =
					"flex:1 1 auto;min-width:0;width:100%;height:28px;box-sizing:border-box;" +
					"background:#1f1f1f;color:#eee;border:1px solid #5a5a5a;border-radius:4px;" +
					"padding:0 4px;font-size:12px;color-scheme:dark;";
				select.title = tooltip;
				select.setAttribute("aria-label", ariaLabel);
				select.addEventListener("change", () => {
					const selectedOption = select.selectedOptions[0];
					if (select.disabled || selectedOption?.disabled) {
						update();
						return;
					}
					const nextValue = select.value;
					if (widget.value === nextValue) {
						update();
						return;
					}
					widget.value = nextValue;
					widget.callback?.(nextValue, null, node, null, null);
				});

				const buttonStyle =
					"flex:0 0 26px;height:28px;box-sizing:border-box;padding:0;" +
					"background:#1f1f1f;color:#eee;border:1px solid #5a5a5a;border-radius:4px;" +
					"font-size:12px;line-height:1;cursor:pointer;";
				const step = (delta) => {
					if (select.disabled) return;
					const options = [...select.options];
					if (!options.length) return;
					let index = options.findIndex(
						(option) => option.value === select.value
					);
					if (index === -1) index = 0;
					for (let offset = 1; offset <= options.length; offset += 1) {
						const next =
							(index + delta * offset + options.length * 2) %
							options.length;
						if (options[next].disabled) continue;
						select.value = options[next].value;
						select.dispatchEvent(new Event("change", { bubbles: true }));
						return;
					}
				};
				const createStepButton = (delta, symbol, title) => {
					const button = document.createElement("button");
					button.type = "button";
					button.textContent = symbol;
					button.title = title;
					button.setAttribute("aria-label", title);
					button.style.cssText = buttonStyle;
					button.addEventListener("click", (event) => {
						event.preventDefault();
						step(delta);
					});
					return button;
				};
				const prevButton = createStepButton(-1, "◀", `向左切换${kind}`);
				const nextButton = createStepButton(1, "▶", `向右切换${kind}`);
				row.append(label, prevButton, select, nextButton);
				container.append(row);

				const update = () => {
					select.replaceChildren();
					const addOption = (value, text, disabled = false) => {
						const option = document.createElement("option");
						option.value = value;
						option.textContent = text;
						option.disabled = disabled;
						select.append(option);
					};
					addOption("skip", "不指定（skip）");
					addOption("random", "随机全部（random）");

					const versions = getVersions();
					const groups = new Map();
					for (const name of getChoices()) {
						if (RESERVED_SELECTIONS.has(name) || name === missingLabel) continue;
						const version = versionOf(name, versions);
						if (!groups.has(version)) groups.set(version, []);
						groups.get(version).push(name);
					}
					for (const [version, names] of [...groups.entries()].sort(
						(left, right) => right[0] - left[0]
					)) {
						names.sort((left, right) => NAME_COLLATOR.compare(left, right));
						const optgroup = document.createElement("optgroup");
						optgroup.label = `v${version}（${names.length}）`;
						for (const name of names) {
							const option = document.createElement("option");
							option.value = name;
							option.textContent = name;
							optgroup.append(option);
						}
						select.append(optgroup);
					}

					const value = widget.value ?? "skip";
					if (![...select.options].some((option) => option.value === value)) {
						addOption(
							value,
							value === missingLabel
								? missingLabel
								: value || `（未选择${kind}）`,
							true
						);
					}
					select.value = value;
				};

				widget.hidden = true;
				const nativeIndex = node.widgets.indexOf(widget);
				const domWidget = node.addDOMWidget(
					`moss_${kind === "服装" ? "outfit" : "accessory"}_version_ui`,
					kind === "服装" ? "MOSS_OUTFIT_VERSION" : "MOSS_ACCESSORY_VERSION",
					container,
					{
						serialize: false,
						hideOnZoom: false,
						getMinHeight: () => 40,
						getMaxHeight: () => 40,
						getValue: () => widget.value,
						setValue: (value) => {
							widget.value = value;
						},
					}
				);
				domWidget.serialize = false;
				if (domWidget.options) domWidget.options.serialize = false;
				const domIndex = node.widgets.indexOf(domWidget);
				if (nativeIndex !== -1 && domIndex !== -1) {
					node.widgets.splice(domIndex, 1);
					node.widgets.splice(nativeIndex + 1, 0, domWidget);
				}
				update();
				return { domWidget, update };
			};

			const outfitSelector = createVersionedCombo({
				kind: "服装",
				widget: outfitWidget,
				labelText: WIDGET_LABELS.outfit,
				ariaLabel: "服装",
				tooltip: WIDGET_TOOLTIPS.outfit,
				missingLabel: MISSING_OUTFIT,
				getChoices: () => outfitChoices,
				getVersions: () => state.outfitVersions,
			});
			const accessorySelector = createVersionedCombo({
				kind: "装饰",
				widget: accessoryWidget,
				labelText: WIDGET_LABELS.accessory,
				ariaLabel: "装饰",
				tooltip: WIDGET_TOOLTIPS.accessory,
				missingLabel: MISSING_ACCESSORY,
				getChoices: () => accessoryChoices,
				getVersions: () => state.accessoryVersions,
			});
			const updateOutfitSelectUI = () => outfitSelector.update();
			const updateAccessorySelectUI = () => accessorySelector.update();

			const updateSeedVisibility = () => {
				const seedWidget = node.widgets.find((w) => w.name === "seed");
				const controlWidget = node.widgets.find((w) => w.name === "control_after_generate");
				const showSeed = [characterWidget, actionWidget, outfitWidget, accessoryWidget].some(
					(widget) => widget?.value === "random"
				);
				if (seedWidget) seedWidget.hidden = !showSeed;
				if (controlWidget) controlWidget.hidden = !showSeed;
				node.setDirtyCanvas(true, true);
			};

			const updatePreview = () => {
				const value = characterWidget.value;
				if (
					!value ||
					value === "skip" ||
					value === "random" ||
					value === MISSING_CHARACTER
				) {
					imageWidget.image = null;
					node.setDirtyCanvas(true, true);
					return;
				}
				const base64Data = state.images?.[value];
				if (!base64Data || typeof base64Data !== "string") {
					imageWidget.image = null;
					node.setDirtyCanvas(true, true);
					return;
				}
				const img = new Image();
				img.onload = () => {
					if (characterWidget.value !== value) return;
					imageWidget.image = img;
					node.setDirtyCanvas(true, true);
				};
				img.onerror = () => {
					imageWidget.image = null;
					node.setDirtyCanvas(true, true);
				};
				img.src = base64Data;
			};

			const syncDropdown = (value, slider, items) => {
				if (!slider) return;
				const index = items.indexOf(value);
				if (index !== -1) slider.value = index;
			};

			const applyChoices = (
				widget,
				choices,
				missingLabel,
				kind,
				missingFlags
			) => {
				let values = choices;
				const current = widget.value;
				if (
					typeof current === "string" &&
					current !== "" &&
					!RESERVED_SELECTIONS.has(current) &&
					!choices.includes(current)
				) {
					values = [...choices, missingLabel];
					if (current !== missingLabel) {
						widget.value = missingLabel;
						missingFlags[kind] = true;
						console.warn(
							`[WAI_MOSS_HOT] 原${KIND_LABELS[kind] ?? kind}「${current}」已不存在，要求重新选择。`
						);
					}
				}
				widget.options = widget.options || {};
				widget.options.values = values;
			};

			const createSlider = (internalName, label, dropdownWidget, getChoices) => {
				const items = getChoices();
				let initialIndex = items.indexOf(dropdownWidget.value);
				if (initialIndex < 0) initialIndex = 0;

				const slider = this.addWidget(
					"slider",
					label,
					initialIndex,
					(value, canvas, widgetNode, pos, event) => {
						const currentItems = getChoices();
						const index = Math.round(value);
						if (index < 0 || index >= currentItems.length) return;
						const itemName = currentItems[index];
						if (dropdownWidget.value !== itemName) {
							dropdownWidget.value = itemName;
							dropdownWidget.callback?.(itemName, canvas, widgetNode, pos, event);
						}
					},
					{ min: 0, max: Math.max(0, items.length - 1), step: 1, precision: 0 }
				);
				slider.widgetName = internalName;
				slider.serialize = false;
				if (slider.options) slider.options.serialize = false;
				return slider;
			};

			const charSlider = createSlider(
				"moss_character_index",
				"角色序号",
				characterWidget,
				() => characterChoices
			);
			const actSlider = createSlider(
				"moss_action_index",
				"动作序号",
				actionWidget,
				() => actionSliderChoices()
			);

			const positionSlider = (widgetName, slider, anchorWidget = null) => {
				if (!slider) return;
				setTimeout(() => {
					const sourceIndex = anchorWidget
						? node.widgets.indexOf(anchorWidget)
						: node.widgets.findIndex((w) => w.name === widgetName);
					const sliderIndex = node.widgets.indexOf(slider);
					if (sourceIndex === -1 || sliderIndex === -1) return;
					if (sliderIndex !== sourceIndex + 1) {
						node.widgets.splice(sliderIndex, 1);
						node.widgets.splice(sourceIndex + 1, 0, slider);
						node.onResize?.(node.size);
					}
				}, 0);
			};
			positionSlider("character", charSlider, characterUiWidget);
			positionSlider("action", actSlider, sfwUiWidget);

			const syncActionSlider = () => {
				if (!actSlider) return;
				const items = actionSliderChoices();
				if (actSlider.options) {
					actSlider.options.min = 0;
					actSlider.options.max = Math.max(0, items.length - 1);
				}
				const index = items.indexOf(actionWidget.value);
				actSlider.value = index === -1 ? 0 : index;
			};

			const updateActionGroupsUI = () => {
				const current = actionWidget.value;
				const category = actionCategoryOf(current);
				const blockedGroups = category
					? ACTION_GROUPS.filter((group) => group !== category)
					: [];

				for (const group of ACTION_GROUPS) {
					const { label, select, prevButton, nextButton } =
						actionSelectRows[group];
					const isBlocked = blockedGroups.includes(group);
					const names = actionNamesInGroup(group);
					select.replaceChildren();
					label.textContent = `${group}（${names.length}）`;
					label.style.color = isBlocked ? "#888" : "#ddd";

					const addOption = (value, text) => {
						const option = document.createElement("option");
						option.value = value;
						option.textContent = text;
						option.disabled = isBlocked;
						select.append(option);
					};
					addOption("skip", "不指定（skip）");
					addOption("random", "随机全部（random）");
					for (const name of names) {
						addOption(
							name,
							formatVersionedName(name, state.actionVersions)
						);
					}

					const value =
						category && group !== category ? "skip" : current ?? "skip";
					const hasValue = [...select.options].some(
						(option) => option.value === value
					);
					if (!hasValue) {
						const option = document.createElement("option");
						option.value = value;
						option.textContent =
							value === MISSING_ACTION
								? MISSING_ACTION
								: value || "（未选择动作）";
						select.append(option);
					}
					select.disabled = isBlocked;
					prevButton.disabled = isBlocked;
					nextButton.disabled = isBlocked;
					prevButton.style.opacity = isBlocked ? "0.35" : "1";
					nextButton.style.opacity = isBlocked ? "0.35" : "1";
					prevButton.style.cursor = isBlocked ? "not-allowed" : "pointer";
					nextButton.style.cursor = isBlocked ? "not-allowed" : "pointer";
					select.value = value;
					select.title = isBlocked
						? `已选「${category}」动作，${group}动作当前不可选择`
						: WIDGET_TOOLTIPS.action;
				}

				if (current === MISSING_ACTION) {
					actionHint.textContent = "⚠ 原动作已不存在，请重新选择。";
					actionHint.style.color = "#ffb74d";
				} else if (category) {
					const blockedText = blockedGroups
						.map((group) => `「${group}」`)
						.join("、");
					actionHint.textContent =
						`已选「${category}」动作：${blockedText}动作不生效且不可选择；` +
						`把「${category}」改回 skip 或 random 可解除。`;
					actionHint.style.color = "#ffb74d";
				} else if (current === "random") {
					actionHint.textContent =
						"随机模式（全部动作）：三个下拉框都可选；执行后会锁定实际抽中的类型。";
					actionHint.style.color = "#9fb4cc";
				} else {
					actionHint.textContent =
						"请从「有衣物动作」「无衣物动作」或「SFW 动作」中选择一个；选定后其余下拉框会锁定。";
					actionHint.style.color = "#9fb4cc";
				}
				syncActionSlider();
			};

			const restoreWidgetChoices = (widget, choices) => {
				widget.options = widget.options || {};
				widget.options.values = choices;
			};

			characterWidget.callback = () => {
				if (
					characterChoices.includes(characterWidget.value) ||
					RESERVED_SELECTIONS.has(characterWidget.value)
				) {
					restoreWidgetChoices(characterWidget, characterChoices);
				}
				syncDropdown(characterWidget.value, charSlider, characterChoices);
				updateCharacterSelectUI();
				updatePreview();
				updateSeedVisibility();
				schedulePromptRefresh();
			};

			actionWidget.callback = () => {
				if (
					actionChoices.includes(actionWidget.value) ||
					RESERVED_SELECTIONS.has(actionWidget.value)
				) {
					restoreWidgetChoices(actionWidget, actionChoices);
				}
				updateActionGroupsUI();
				updateSeedVisibility();
				schedulePromptRefresh();
			};

			if (outfitWidget) {
				outfitWidget.callback = () => {
					if (
						outfitChoices.includes(outfitWidget.value) ||
						RESERVED_SELECTIONS.has(outfitWidget.value)
					) {
						restoreWidgetChoices(outfitWidget, outfitChoices);
					}
					updateOutfitSelectUI();
					updateSeedVisibility();
					schedulePromptRefresh();
				};
			}
			if (accessoryWidget) {
				accessoryWidget.callback = () => {
					if (
						accessoryChoices.includes(accessoryWidget.value) ||
						RESERVED_SELECTIONS.has(accessoryWidget.value)
					) {
						restoreWidgetChoices(accessoryWidget, accessoryChoices);
					}
					updateAccessorySelectUI();
					updateSeedVisibility();
					schedulePromptRefresh();
				};
			}

			const applyOptions = () => {
				if (state.optionsLoaded) {
					characterChoices = sortCharacterChoiceNames(
						state.characters,
						state.characterVersions
					);
					actionChoices = sortChoiceNames(
						state.actions,
						state.actionVersions,
						actionNameSortKey
					);
					outfitChoices = sortChoiceNames(
						state.outfits,
						state.outfitVersions
					);
					accessoryChoices = sortChoiceNames(
						state.accessories,
						state.accessoryVersions
					);
				}

				if (charSlider?.options) {
					charSlider.options.min = 0;
					charSlider.options.max = Math.max(0, characterChoices.length - 1);
				}
				const missingFlags = {
					character: false,
					action: false,
					outfit: false,
					accessory: false,
				};
				applyChoices(
					characterWidget,
					characterChoices,
					MISSING_CHARACTER,
					"character",
					missingFlags
				);
				applyChoices(
					actionWidget,
					actionChoices,
					MISSING_ACTION,
					"action",
					missingFlags
				);
				if (outfitWidget) {
					applyChoices(
						outfitWidget,
						outfitChoices,
						MISSING_OUTFIT,
						"outfit",
						missingFlags
					);
				}
				if (accessoryWidget) {
					applyChoices(
						accessoryWidget,
						accessoryChoices,
						MISSING_ACCESSORY,
						"accessory",
						missingFlags
					);
				}

				syncDropdown(characterWidget.value, charSlider, characterChoices);
				updateCharacterSelectUI();
				updateActionGroupsUI();
				updateOutfitSelectUI();
				updateAccessorySelectUI();
				updatePreview();
				updateSeedVisibility();
				showWarningToast(missingFlags);
				schedulePromptRefresh(0, true);
				node.setDirtyCanvas(true, true);
			};

			// ——— 右侧只读提示词预览 ———
			const promptHost = document.createElement("div");
			promptHost.className = "moss-prompt-host";
			const promptSpacer = document.createElement("div");
			promptSpacer.setAttribute("aria-hidden", "true");
			const promptPanel = document.createElement("div");
			promptPanel.className = "moss-prompt-panel";
			const promptHeader = document.createElement("div");
			promptHeader.className = "moss-prompt-head";
			const promptTitle = document.createElement("span");
			promptTitle.textContent = "当前组合提示词";
			const promptBadge = document.createElement("span");
			promptBadge.className = "moss-prompt-badge";
			promptBadge.textContent = "只读";
			const promptStatus = document.createElement("span");
			promptStatus.className = "moss-prompt-status";
			promptStatus.textContent = "等待加载";
			const promptResolved = document.createElement("div");
			promptResolved.className = "moss-prompt-resolved";
			promptResolved.textContent = "正在解析实际组合…";
			const promptError = document.createElement("div");
			promptError.className = "moss-prompt-error";
			const promptText = document.createElement("textarea");
			promptText.className = "moss-prompt-textarea";
			promptText.readOnly = true;
			promptText.spellcheck = false;
			promptText.setAttribute("aria-readonly", "true");
			promptText.setAttribute("aria-label", "当前组合提示词（只读）");
			promptText.placeholder = "正在生成实际提示词…";
			promptHeader.append(promptTitle, promptBadge, promptStatus);
			promptPanel.append(promptHeader, promptResolved, promptError, promptText);
			promptHost.append(promptSpacer, promptPanel);

			const promptWidget = this.addDOMWidget(
				"moss_prompt_preview",
				"MOSS_PROMPT_PREVIEW",
				promptHost,
				{
					serialize: false,
					hideOnZoom: false,
					getMinHeight: () => 0,
					getMaxHeight: () => 0,
					getValue: () => promptText.value,
					setValue: () => {},
				}
			);
			promptWidget.serialize = false;
			if (promptWidget.options) promptWidget.options.serialize = false;
			promptWidget.computeSize = () => [node.size[0], 0];

			const seedWidget = node.widgets.find((w) => w.name === "seed");
			const workflowWidget = node.widgets.find((w) => w.name === "workflow_control");
			const nsfwWidget = node.widgets.find((w) => w.name === "add_nsfw");
			const promptState = {
				timer: null,
				requestId: 0,
				controller: null,
				lastSignature: "",
				ready: false,
			};
			const getPromptParams = () => {
				const seedNumber = Number(seedWidget?.value ?? 0);
				return {
					seed: Number.isFinite(seedNumber) ? Math.trunc(seedNumber) : 0,
					character: String(characterWidget.value ?? "random"),
					action: String(actionWidget.value ?? "random"),
					outfit: String(outfitWidget?.value ?? "skip"),
					accessory: String(accessoryWidget?.value ?? "skip"),
					workflow_control: workflowWidget ? Boolean(workflowWidget.value) : true,
					add_nsfw: nsfwWidget ? Boolean(nsfwWidget.value) : false,
				};
			};
			const getPromptSignature = () =>
				`${state.promptVersion}\u001f${JSON.stringify(getPromptParams())}`;
			const setPreviewStatus = (text, isError = false) => {
				promptStatus.textContent = text;
				if (isError) promptStatus.dataset.state = "error";
				else delete promptStatus.dataset.state;
			};
			const formatResolvedSelection = (resolved) =>
				[
					`角色：${resolved?.character ?? "skip"}`,
					`服装：${resolved?.outfit ?? "skip"}`,
					`装饰：${resolved?.accessory ?? "skip"}`,
					`动作：${resolved?.action ?? "skip"}`,
				].join(" ｜ ");
			const requestPromptPreview = async () => {
				promptState.timer = null;
				const params = getPromptParams();
				const signature = `${state.promptVersion}\u001f${JSON.stringify(params)}`;
				if (signature === promptState.lastSignature) return;
				promptState.lastSignature = signature;
				const requestId = ++promptState.requestId;
				promptState.controller?.abort();
				const controller = new AbortController();
				promptState.controller = controller;
				setPreviewStatus("生成中…");
				promptError.classList.remove("visible");
				try {
					const response = await fetch(ROUTES.promptPreview, {
						method: "POST",
						cache: "no-store",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify(params),
						signal: controller.signal,
					});
					let data = null;
					try {
						data = await response.json();
					} catch {
						// 非 JSON 响应时保留空数据，下面按 HTTP 状态给出错误。
					}
					if (requestId !== promptState.requestId) return;
					if (!response.ok || data?.error) {
						throw new Error(data?.error || `预览请求失败（${response.status}）`);
					}
					promptText.value =
						typeof data.positive_prompt === "string" ? data.positive_prompt : "";
					promptText.placeholder = "当前组合没有正向提示词。";
					const resolvedText = formatResolvedSelection(data.resolved);
					promptResolved.textContent = resolvedText;
					promptResolved.title = resolvedText;
					promptError.classList.remove("visible");
					promptState.ready = true;
					setPreviewStatus("已同步");
					node.setDirtyCanvas(true, true);
				} catch (error) {
					if (error?.name === "AbortError") return;
					if (requestId !== promptState.requestId) return;
					promptState.ready = false;
					promptText.value = "";
					promptText.placeholder = "当前选择无法生成提示词预览。";
					promptResolved.textContent = "未能解析当前组合";
					promptResolved.removeAttribute("title");
					promptError.textContent = `提示词预览不可用：${error?.message || error}`;
					promptError.classList.add("visible");
					setPreviewStatus("加载失败", true);
					node.setDirtyCanvas(true, true);
				}
			};
			function schedulePromptRefresh(delay = 120, force = false) {
				if (force) promptState.lastSignature = "";
				if (promptState.timer !== null) window.clearTimeout(promptState.timer);
				promptState.timer = window.setTimeout(() => {
					void requestPromptPreview();
				}, delay);
			}
			const pollPromptPreview = () => {
				if (getPromptSignature() !== promptState.lastSignature) {
					schedulePromptRefresh(80);
				}
			};
			const chainPromptRefresh = (widget) => {
				if (!widget) return;
				const original = widget.callback;
				widget.callback = function (...args) {
					const result = original?.apply(this, args);
					schedulePromptRefresh();
					return result;
				};
			};
			chainPromptRefresh(seedWidget);
			chainPromptRefresh(workflowWidget);
			chainPromptRefresh(nsfwWidget);

			// ——— 加宽节点：左半保留原控件，右半显示同尺寸只读提示词 ———
			const promptMargin = () =>
				Number.isFinite(promptWidget.margin) ? promptWidget.margin : 10;
			const originalGetLayoutWidgets = node.getLayoutWidgets;
			node.getLayoutWidgets = function () {
				const widgets =
					originalGetLayoutWidgets?.apply(this, arguments) ?? this.widgets ?? [];
				return widgets.filter((widget) => widget !== promptWidget);
			};
			const applySplitLayout = () => {
				const width = Math.max(2, Math.floor(node.size[0]));
				const half = width / 2;
				for (const widget of node.widgets ?? []) {
					if (widget !== promptWidget) widget.width = half;
				}
				promptWidget.width = width;

				const rows = (originalGetLayoutWidgets?.apply(node) ?? [])
					.filter(
						(widget) =>
							widget !== promptWidget &&
							!widget.hidden &&
							Number.isFinite(widget.y) &&
							Number.isFinite(widget.computedHeight) &&
							widget.computedHeight > 0
					);
				if (!rows.length) return;
				const top = Math.min(...rows.map((widget) => widget.y));
				const bottom = Math.max(
					...rows.map((widget) => widget.y + widget.computedHeight)
				);
				const margin = promptMargin();
				promptWidget.y = top - margin;
				promptWidget.computedHeight = Math.max(24, bottom - top) + margin * 2;
			};
			const originalArrange = node.arrange;
			node.arrange = function () {
				const width = Math.max(2, Math.floor(this.size[0]));
				const half = width / 2;
				for (const widget of this.widgets ?? []) {
					if (widget !== promptWidget) widget.width = half;
				}
				promptWidget.width = width;
				const result = originalArrange?.apply(this, arguments);
				applySplitLayout();
				return result;
			};
			const ensureWideLayout = (doubleWidth, baseWidth = node.size[0]) => {
				node.properties = node.properties || {};
				if (doubleWidth) {
					const base = Math.max(1, Number(baseWidth) || node.size[0]);
					node.setSize([Math.round(base * 2), node.size[1]]);
				}
				node.properties[SPLIT_LAYOUT_MARKER] = true;
				applySplitLayout();
			};
			ensureWideLayout(true);

			const runtime = {
				applyOptions,
				updatePreview,
				pollPromptPreview,
				refreshPromptPreview: () => schedulePromptRefresh(0, true),
			};
			node.__waiMossHotReload = runtime;

			const originalOnExecuted = node.onExecuted;
			node.onExecuted = function (message) {
				originalOnExecuted?.apply(this, arguments);
				if (message?.selected_character && characterWidget.value === "random") {
					characterWidget.value = message.selected_character[0];
					restoreWidgetChoices(characterWidget, characterChoices);
					syncDropdown(characterWidget.value, charSlider, characterChoices);
					updateCharacterSelectUI();
					updatePreview();
				}
				if (message?.selected_action && actionWidget.value === "random") {
					actionWidget.value = message.selected_action[0];
					restoreWidgetChoices(actionWidget, actionChoices);
					updateActionGroupsUI();
				}
				if (message?.selected_outfit && outfitWidget?.value === "random") {
					outfitWidget.value = message.selected_outfit[0];
					restoreWidgetChoices(outfitWidget, outfitChoices);
					updateOutfitSelectUI();
				}
				if (message?.selected_accessory && accessoryWidget?.value === "random") {
					accessoryWidget.value = message.selected_accessory[0];
					restoreWidgetChoices(accessoryWidget, accessoryChoices);
					updateAccessorySelectUI();
				}
				updateSeedVisibility();
				schedulePromptRefresh();
			};

			const originalOnConfigure = node.onConfigure;
			node.onConfigure = function (info) {
				const hadSplitLayout = Boolean(info?.properties?.[SPLIT_LAYOUT_MARKER]);
				const configured = originalOnConfigure?.apply(this, arguments);
				const savedWidth = Number(info?.size?.[0]);
				if (
					!hadSplitLayout &&
					Number.isFinite(savedWidth) &&
					savedWidth > 0
				) {
					ensureWideLayout(true, savedWidth);
				} else {
					ensureWideLayout(false);
				}
				setTimeout(() => runtime.applyOptions(), 0);
				return configured;
			};

			const originalOnRemoved = node.onRemoved;
			node.onRemoved = function () {
				if (promptState.timer !== null) window.clearTimeout(promptState.timer);
				promptState.controller?.abort();
				state.nodes.delete(node);
				return originalOnRemoved?.apply(this, arguments);
			};

			state.nodes.add(node);
			setTimeout(() => runtime.applyOptions(), 120);
			ensurePolling();
			void syncCatalog(false);

			return result;
		};
	},
});
