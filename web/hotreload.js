import { app } from "../../../scripts/app.js";

const NODE_ID = "WAI_MOSS_HotReloadPromptSelector";
const ROUTE_BASE = "/wai-moss-hot-char-select";
const ROUTES = {
	version: `${ROUTE_BASE}/get-version`,
	options: `${ROUTE_BASE}/get-options`,
	images: `${ROUTE_BASE}/get-char-image`,
};
const POLL_INTERVAL = 2000;
const MISSING_CHARACTER = "⚠ 原角色已不存在，请重新选择";
const MISSING_ACTION = "⚠ 原动作已不存在，请重新选择";
const RESERVED_SELECTIONS = new Set(["skip", "random"]);

const state = {
	nodes: new Set(),
	characters: [],
	actions: [],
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

function showWarningToast(characterMissing, actionMissing) {
	const details = [];
	if (characterMissing) details.push("原先选中的角色已不存在，请重新选择。");
	if (actionMissing) details.push("原先选中的动作已不存在，请重新选择。");
	if (!details.length) return;

	const toast = app.extensionManager?.toast;
	try {
		toast?.add?.({
			severity: "warn",
			summary: "MOSS 热加载：下拉选项已更新",
			detail: details.join(" "),
		});
	} catch {
		// Toast support differs between ComfyUI frontend versions. The node
		// still displays a visible warning option in the dropdown.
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
			state.actions = Array.isArray(options.actions)
				? options.actions
				: [];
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

		const originalOnNodeCreated = nodeType.prototype.onNodeCreated;
		nodeType.prototype.onNodeCreated = function () {
			const result = originalOnNodeCreated?.apply(this, arguments);
			const node = this;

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
					ctx.drawImage(img, x, y, drawWidth, drawHeight);
				},
				computeSize(width) {
					const img = this.image;
					if (!img || !img.naturalWidth) return [width, 0];
					const maxWidth = Math.max(32, width - 16);
					const scale = Math.min(1, maxWidth / img.naturalWidth);
					return [width, img.naturalHeight * scale + 12];
				},
			});
			this.imageWidget = imageWidget;

			const characterWidget = this.widgets.find((w) => w.name === "character");
			const actionWidget = this.widgets.find((w) => w.name === "action");
			if (!characterWidget || !actionWidget) return result;

			const cleanChoices = (values) =>
				Array.isArray(values)
					? values.filter(
							(value) =>
								typeof value === "string" &&
								value !== MISSING_CHARACTER &&
								value !== MISSING_ACTION
					  )
					: [];

			let characterChoices = state.optionsLoaded
				? [...state.characters]
				: cleanChoices(characterWidget.options?.values);
			let actionChoices = state.optionsLoaded
				? [...state.actions]
				: cleanChoices(actionWidget.options?.values);

			const updateSeedVisibility = () => {
				const seedWidget = node.widgets.find((w) => w.name === "seed");
				const controlWidget = node.widgets.find((w) => w.name === "control_after_generate");
				const showSeed =
					characterWidget.value === "random" || actionWidget.value === "random";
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
							`[WAI_MOSS_HOT] 原${kind === "character" ? "角色" : "动作"}「${current}」已不存在，要求重新选择。`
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
				"Character Index",
				characterWidget,
				() => characterChoices
			);
			const actSlider = createSlider(
				"moss_action_index",
				"Action Index",
				actionWidget,
				() => actionChoices
			);

			const positionSlider = (widgetName, slider) => {
				if (!slider) return;
				setTimeout(() => {
					const sourceIndex = node.widgets.findIndex((w) => w.name === widgetName);
					const sliderIndex = node.widgets.indexOf(slider);
					if (sourceIndex === -1 || sliderIndex === -1) return;
					if (sliderIndex !== sourceIndex + 1) {
						node.widgets.splice(sliderIndex, 1);
						node.widgets.splice(sourceIndex + 1, 0, slider);
						node.onResize?.(node.size);
					}
				}, 0);
			};
			positionSlider("character", charSlider);
			positionSlider("action", actSlider);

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
				updatePreview();
				updateSeedVisibility();
			};

			actionWidget.callback = () => {
				if (
					actionChoices.includes(actionWidget.value) ||
					RESERVED_SELECTIONS.has(actionWidget.value)
				) {
					restoreWidgetChoices(actionWidget, actionChoices);
				}
				syncDropdown(actionWidget.value, actSlider, actionChoices);
				updateSeedVisibility();
			};

			const applyOptions = () => {
				if (state.optionsLoaded) {
					characterChoices = [...state.characters];
					actionChoices = [...state.actions];
				}

				if (charSlider?.options) {
					charSlider.options.min = 0;
					charSlider.options.max = Math.max(0, characterChoices.length - 1);
				}
				if (actSlider?.options) {
					actSlider.options.min = 0;
					actSlider.options.max = Math.max(0, actionChoices.length - 1);
				}

				const missingFlags = { character: false, action: false };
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

				syncDropdown(characterWidget.value, charSlider, characterChoices);
				syncDropdown(actionWidget.value, actSlider, actionChoices);
				updatePreview();
				updateSeedVisibility();
				showWarningToast(missingFlags.character, missingFlags.action);
				node.setDirtyCanvas(true, true);
			};

			const runtime = {
				applyOptions,
				updatePreview,
			};
			node.__waiMossHotReload = runtime;

			const originalOnExecuted = node.onExecuted;
			node.onExecuted = function (message) {
				originalOnExecuted?.apply(this, arguments);
				if (message?.selected_character && characterWidget.value === "random") {
					characterWidget.value = message.selected_character[0];
					restoreWidgetChoices(characterWidget, characterChoices);
					syncDropdown(characterWidget.value, charSlider, characterChoices);
					updatePreview();
				}
				if (message?.selected_action && actionWidget.value === "random") {
					actionWidget.value = message.selected_action[0];
					restoreWidgetChoices(actionWidget, actionChoices);
					syncDropdown(actionWidget.value, actSlider, actionChoices);
				}
				updateSeedVisibility();
			};

			const originalOnConfigure = node.onConfigure;
			node.onConfigure = function (info) {
				const configured = originalOnConfigure?.apply(this, arguments);
				setTimeout(() => runtime.applyOptions(), 0);
				return configured;
			};

			const originalOnRemoved = node.onRemoved;
			node.onRemoved = function () {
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
