import { type Model, modelsAreEqual } from "@ki/ki-ai";
import {
	Container,
	type Focusable,
	fuzzyFilter,
	getKeybindings,
	getSelectPageIndex,
	Input,
	Spacer,
	Text,
	type TUI,
} from "@ki/ki-tui";
import type { ModelRuntime } from "../../../core/model-runtime.ts";
import { refreshModelCatalogs } from "../model-catalog-refresh.ts";
import {
	acceptsImageInput,
	classifyModelCategory,
	countModelsByCategory,
	MODEL_CATEGORY_ORDER,
	type ModelCategory,
	nonEmptyCategories,
} from "../model-category.ts";
import { getDistinctModelName, getModelSearchPenalty, getModelSelectorSearchText } from "../model-search.ts";
import { theme } from "../theme/theme.ts";
import { DynamicBorder } from "./dynamic-border.ts";
import { keyDisplayText, keyHint } from "./keybinding-hints.ts";

interface ModelItem {
	provider: string;
	id: string;
	name: string;
	/** The catalog entry. Chat, image and video models are all registry members. */
	model?: Model<any>;
}

/** One selected media model: what the picker stores when Enter lands on an image or video row. */
export interface MediaModelReference {
	provider: string;
	id: string;
}

/**
 * Image and video selection. Image models are ordinary `type: "image"` catalog entries;
 * video models come from the checked-in video catalog because ki-ai has no video model type.
 */
export interface MediaPickerOptions {
	getImageModel(): MediaModelReference | undefined;
	getVideoModel(): MediaModelReference | undefined;
	onSelectImageModel(ref: MediaModelReference): void;
	onSelectVideoModel(ref: MediaModelReference): void;
	/**
	 * Recency rank of a model the user has picked before, keyed "provider/modelId": 0 is the most
	 * recent, larger is older, and an unused model is `Infinity`. The list puts used models first.
	 */
	getRecency(provider: string, modelId: string): number;
}

interface ScopedModelItem {
	model: Model<any>;
	thinkingLevel?: string;
}

interface DefaultModelReference {
	provider: string;
	id: string;
}

type ModelScope = "all" | "scoped";

const MAX_VISIBLE = 10;

/**
 * Component that renders a model selector with search
 */
export class ModelSelectorComponent extends Container implements Focusable {
	readonly capturesViewportInput: boolean = true;
	private searchInput: Input;

	// Focusable implementation - propagate to searchInput for IME cursor positioning
	private _focused = false;
	get focused(): boolean {
		return this._focused;
	}
	set focused(value: boolean) {
		this._focused = value;
		this.searchInput.focused = value;
	}
	private listContainer: Container;
	private allModels: ModelItem[] = [];
	/** Image and video models: they cannot chat, so they stay out of the session-model list. */
	private mediaItems: ModelItem[] = [];
	private scopedModelItems: ModelItem[] = [];
	private activeModels: ModelItem[] = [];
	private filteredModels: ModelItem[] = [];
	private selectedIndex: number = 0;
	private currentModel?: Model<any>;
	private modelRuntime: ModelRuntime;
	private onSelectCallback: (model: Model<any>) => void;
	private onSelectAsDefaultCallback?: (model: Model<any>) => void;
	private onCancelCallback: () => void;
	private errorMessage?: string;
	private refreshStatusMessage = "Refreshing model catalogs…";
	private refreshStatusSuccess = false;
	private tui: TUI;
	private scopedModels: ReadonlyArray<ScopedModelItem>;
	private defaultModel?: DefaultModelReference;
	private scope: ModelScope = "all";
	private scopeText?: Text;
	private scopeHintText?: Text;
	/**
	 * The picker is three levels: providers, then a category tab bar, then that
	 * category's models. The tab row only exists on the model stage.
	 */
	private stage: "provider" | "model" = "provider";
	private selectedProvider: string | undefined;
	private filteredProviders: string[] = [];
	private providerIndex = 0;
	private stageText?: Text;
	private selectedCategory: ModelCategory = MODEL_CATEGORY_ORDER[0];
	private categoryCounts = countModelsByCategory([]);
	private categoryBar?: Text;
	private media?: MediaPickerOptions;
	private readonly refreshAbortController = new AbortController();
	private refreshTimeout?: ReturnType<typeof setTimeout>;
	private closed = false;

	constructor(
		tui: TUI,
		currentModel: Model<any> | undefined,
		modelRuntime: ModelRuntime,
		scopedModels: ReadonlyArray<ScopedModelItem>,
		onSelect: (model: Model<any>) => void,
		onCancel: () => void,
		initialSearchInput?: string,
		onSelectAsDefault?: (model: Model<any>) => void,
		defaultModel?: DefaultModelReference,
		mediaOptions?: MediaPickerOptions,
	) {
		super();

		this.tui = tui;
		this.currentModel = currentModel;
		this.modelRuntime = modelRuntime;
		this.scopedModels = scopedModels;
		this.defaultModel = defaultModel;
		this.media = mediaOptions;
		this.scope = scopedModels.length > 0 ? "scoped" : "all";
		this.onSelectCallback = onSelect;
		this.onSelectAsDefaultCallback = onSelectAsDefault;
		this.onCancelCallback = onCancel;

		// Add top border
		this.addChild(new DynamicBorder());
		this.addChild(new Spacer(1));

		// Add hint about model filtering
		if (scopedModels.length > 0) {
			this.scopeText = new Text(this.getScopeText(), 0, 0);
			this.addChild(this.scopeText);
			this.scopeHintText = new Text(this.getScopeHintText(), 0, 0);
			this.addChild(this.scopeHintText);
		} else {
			this.stageText = new Text(this.getStageText(), 0, 0);
			this.addChild(this.stageText);
		}
		this.addChild(new Spacer(1));

		// Create search input
		this.searchInput = new Input();
		if (initialSearchInput) {
			this.searchInput.setValue(initialSearchInput);
		}
		this.searchInput.onSubmit = () => {
			// Enter on the search input activates the highlighted row of the current stage.
			if (this.stage === "provider") {
				const provider = this.filteredProviders[this.providerIndex];
				if (provider) this.enterModelStage(provider);
				return;
			}
			const item = this.filteredModels[this.selectedIndex];
			if (item) this.activateItem(item);
		};
		this.addChild(this.searchInput);

		this.addChild(new Spacer(1));

		// Create list container
		this.listContainer = new Container();
		this.addChild(this.listContainer);

		this.addChild(new Spacer(1));

		// Hint
		const categoryHint = `${keyDisplayText("app.model.categoryPrev")}/${keyDisplayText("app.model.categoryNext")} switch category`;
		if (this.onSelectAsDefaultCallback) {
			this.addChild(
				new Text(
					theme.fg(
						"dim",
						`  ${keyDisplayText("tui.select.confirm")} to select · ${keyDisplayText("app.models.save")} to set as default · ${keyDisplayText("tui.select.cancel")} to go back · ${categoryHint}`,
					),
					0,
					0,
				),
			);
		} else {
			this.addChild(new Text(theme.fg("dim", `  ${categoryHint}`), 0, 0));
		}

		// Add bottom border
		this.addChild(new DynamicBorder());

		// Render the current snapshot immediately, then refresh in the background.
		this.loadModelsFromSnapshot();
		if (initialSearchInput) {
			// `/model <query>` searches every provider's models, so start on the model stage.
			this.stage = "model";
			this.selectedProvider = undefined;
			this.filterModels(initialSearchInput);
		} else {
			this.filterProviders("");
		}
		this.tui.requestRender();
		void this.refreshModels();
	}

	private loadModelsFromSnapshot(): void {
		const models = this.modelRuntime
			.getAvailableSnapshot()
			// The session model must be able to chat; image models are picked on the Image tab.
			.filter((model: Model<any>) => {
				const type = (model as { type?: string }).type;
				if (type !== undefined && type !== "chat") return false;
				// A catalog can list image models as chat entries (DashScope's compatible-mode
				// `/models` does). They cannot chat and have no image implementation here, so
				// leave them out instead of offering a row that fails either way.
				return classifyModelCategory(model) !== "Image";
			})
			.map((model: Model<any>) => ({
				provider: model.provider,
				id: model.id,
				name: model.name ?? model.id,
				model,
			}));
		this.allModels = this.sortModels(models);
		// Generation models are real catalog entries but cannot answer a prompt; they are offered on
		// the Image and Video tabs instead of the session-model list. The availability snapshot only
		// holds chat models, so they come from the full catalog, restricted to configured providers.
		this.mediaItems = this.modelRuntime
			.getAllModels()
			.filter(
				(model) =>
					(model as { type?: string }).type !== undefined &&
					(model as { type?: string }).type !== "chat" &&
					this.modelRuntime.hasConfiguredAuth(model.provider),
			)
			.map((model) => ({
				provider: model.provider,
				id: model.id,
				name: model.name ?? model.id,
				model: model as Model<any>,
			}))
			.sort((a, b) => {
				// Never-used entries (Infinity) must sort after every used one; subtracting
				// infinities yields NaN and would skip the provider/id tie-break below.
				const aRank = this.recencyOf(a);
				const bRank = this.recencyOf(b);
				if (aRank !== bRank) {
					if (aRank === Number.POSITIVE_INFINITY) return 1;
					if (bRank === Number.POSITIVE_INFINITY) return -1;
					return aRank - bRank;
				}
				return a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id);
			});
		this.scopedModels = this.scopedModels.map((scoped) => {
			const refreshed = this.modelRuntime.getModel(scoped.model.provider, scoped.model.id);
			return refreshed ? { ...scoped, model: refreshed } : scoped;
		});
		this.scopedModelItems = this.scopedModels.map((scoped) => ({
			provider: scoped.model.provider,
			id: scoped.model.id,
			name: scoped.model.name ?? scoped.model.id,
			model: scoped.model,
		}));
		this.activeModels = this.scope === "scoped" ? this.scopedModelItems : this.allModels;
		this.filteredModels = this.activeModels;
		const currentIndex = this.filteredModels.findIndex((item) => modelsAreEqual(this.currentModel, item.model));
		this.selectedIndex =
			currentIndex >= 0 ? currentIndex : Math.min(this.selectedIndex, Math.max(0, this.filteredModels.length - 1));
	}

	private async refreshModels(): Promise<void> {
		const timeoutMs = 15_000;
		let timedOut = false;
		this.refreshTimeout = setTimeout(() => {
			timedOut = true;
			this.refreshAbortController.abort();
		}, timeoutMs);
		try {
			const result = await refreshModelCatalogs(this.modelRuntime, this.refreshAbortController.signal);
			if (this.closed) return;
			this.refreshStatusMessage = "";
			if (result.aborted && timedOut) {
				this.errorMessage = "Model refresh timed out; showing cached models.";
			} else if (result.errors.size === 1) {
				this.errorMessage = `Could not refresh ${result.errors.keys().next().value}; showing cached models.`;
			} else if (result.errors.size > 1) {
				this.errorMessage = `Could not refresh ${result.errors.size} model catalogs (${[...result.errors.keys()].join(", ")}); showing cached models.`;
			} else {
				this.errorMessage = this.modelRuntime.getError();
				if (!this.errorMessage) {
					this.refreshStatusMessage = "Model catalogs refreshed.";
					this.refreshStatusSuccess = true;
				}
			}
			const selectedModel = this.filteredModels[this.selectedIndex]?.model;
			this.loadModelsFromSnapshot();
			// The user may have moved while the refresh was in flight, and the refresh can shift rows.
			// Re-apply the active stage so a newly known provider appears without leaving it.
			if (this.stage === "provider") this.filterProviders(this.searchInput.getValue());
			else this.filterModels(this.searchInput.getValue(), selectedModel);
			this.tui.requestRender();
		} catch (error) {
			if (this.closed) return;
			this.refreshStatusMessage = "";
			this.errorMessage = timedOut
				? "Model refresh timed out; showing cached models."
				: `Could not refresh model catalogs: ${error instanceof Error ? error.message : String(error)}`;
			this.updateList();
			this.tui.requestRender();
		} finally {
			if (this.refreshTimeout) clearTimeout(this.refreshTimeout);
		}
	}

	dispose(): void {
		if (this.closed) return;
		this.closed = true;
		if (this.refreshTimeout) clearTimeout(this.refreshTimeout);
		this.refreshAbortController.abort();
	}

	private getStageText(): string {
		if (this.scopedModels.length > 0) return this.getScopeText();
		if (this.stage === "provider") {
			return (
				theme.fg("muted", "Provider: ") +
				theme.fg("dim", "choose one, then a model") +
				theme.fg("muted", ` (${this.filteredProviders.length})`)
			);
		}
		const searching = this.searchInput.getValue().trim().length > 0;
		return (
			theme.fg("muted", "Provider: ") +
			theme.fg("accent", this.selectedProvider ? this.providerLabel(this.selectedProvider) : "all") +
			theme.fg("muted", " → ") +
			theme.fg("accent", searching ? "all categories" : this.selectedCategory) +
			theme.fg("muted", ` (${this.filteredModels.length} models)`)
		);
	}

	/** Models of the provider picked on the provider stage. */
	private providerModels(): ModelItem[] {
		const provider = this.selectedProvider;
		return provider ? this.activeModels.filter((item) => item.provider === provider) : this.activeModels;
	}

	/** The category a provider's model stage should open on: the current model's category, else the first one it has. */
	private initialCategoryFor(provider: string): ModelCategory {
		const chatModels = this.activeModels
			.filter((item) => item.provider === provider && item.model !== undefined)
			.map((item) => item.model as Model<any>);
		const generationModels = this.mediaItems
			.filter((item) => item.provider === provider && item.model !== undefined)
			.map((item) => item.model as Model<any>);
		const counts = countModelsByCategory([...chatModels, ...generationModels]);
		const available = nonEmptyCategories(counts);
		if (this.currentModel && this.currentModel.provider === provider) {
			const currentCategory = classifyModelCategory(this.currentModel);
			if (available.includes(currentCategory)) return currentCategory;
		}
		return available[0] ?? MODEL_CATEGORY_ORDER[0];
	}

	/** Move to the previous or next non-empty category tab, wrapping around. */
	private moveCategory(direction: 1 | -1): void {
		const available = nonEmptyCategories(this.categoryCounts);
		if (available.length === 0) return;
		const index = available.indexOf(this.selectedCategory);
		const next = available[(index + direction + available.length) % available.length];
		if (!next || next === this.selectedCategory) return;
		this.selectedCategory = next;
		// A query searches across every category, so switching tabs clears it to show the tab's own list.
		if (this.searchInput.getValue().length > 0) this.searchInput.setValue("");
		this.filterModels("");
	}

	private categoryBarText(): string {
		const searching = this.searchInput.getValue().trim().length > 0;
		const parts: string[] = [];
		for (const category of MODEL_CATEGORY_ORDER) {
			const count = this.categoryCounts.get(category) ?? 0;
			const label = `${category} ${count}`;
			if (count === 0) {
				parts.push(theme.fg("dim", ` ${label} `));
			} else if (!searching && category === this.selectedCategory) {
				parts.push(theme.fg("accent", theme.bold(` ${label} `)));
			} else {
				parts.push(theme.fg("muted", ` ${label} `));
			}
		}
		const row = `  ${parts.join(theme.fg("dim", "│"))}`;
		return searching ? `${row} ${theme.fg("dim", "(searching all categories)")}` : row;
	}

	/** Show the tab row on the model stage only, keeping it above the list. */
	private syncCategoryBar(): void {
		const visible = this.stage === "model";
		const attached = this.categoryBar ? this.children.includes(this.categoryBar) : false;
		if (visible && !attached) {
			const bar = this.categoryBar ?? new Text("", 0, 0);
			this.categoryBar = bar;
			const index = this.children.indexOf(this.listContainer);
			this.children.splice(index >= 0 ? index : this.children.length, 0, bar);
		} else if (!visible && attached && this.categoryBar) {
			this.removeChild(this.categoryBar);
		}
		if (visible && this.categoryBar) this.categoryBar.setText(this.categoryBarText());
	}

	/** Providers in the picker, with the current and default provider ranked first. */
	private providerNames(): string[] {
		// Video providers expose no registry models, so they are added from the video catalog.
		const names = [
			...new Set([
				...this.activeModels.map((item) => item.provider),
				...this.mediaItems.map((item) => item.provider),
			]),
		];
		const currentProvider = this.currentModel?.provider;
		const defaultProvider = this.defaultModel?.provider;
		const rank = (provider: string) => (provider === currentProvider ? 0 : provider === defaultProvider ? 1 : 2);
		return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
	}

	/** Provider's configured display name, first letter capitalized; falls back to the id. */
	private providerLabel(providerId: string): string {
		const name = this.modelRuntime.getProvider?.(providerId)?.name?.trim();
		const label = name && name.length > 0 ? name : providerId;
		return label.charAt(0).toUpperCase() + label.slice(1);
	}

	private providerCount(provider: string): number {
		const chatCount = this.activeModels.reduce((count, item) => (item.provider === provider ? count + 1 : count), 0);
		const mediaCount = this.media
			? this.mediaItems.reduce((count, item) => (item.provider === provider ? count + 1 : count), 0)
			: 0;
		return chatCount + mediaCount;
	}

	private filterProviders(query: string): void {
		const all = this.providerNames();
		const normalized = query.trim().toLowerCase();
		this.filteredProviders = normalized
			? all.filter(
					(provider) =>
						provider.toLowerCase().includes(normalized) ||
						this.providerLabel(provider).toLowerCase().includes(normalized),
				)
			: all;
		const previous = this.selectedProvider;
		const previousIndex = previous ? this.filteredProviders.indexOf(previous) : -1;
		this.providerIndex = previousIndex >= 0 ? previousIndex : 0;
		this.updateList();
	}

	/** Back to the provider list. Keeps the last provider highlighted. */
	private enterProviderStage(): void {
		this.stage = "provider";
		this.searchInput.setValue("");
		this.filterProviders("");
	}

	/** Show one provider's models, starting on the category that holds the current model. */
	private enterModelStage(provider: string): void {
		this.stage = "model";
		this.selectedProvider = provider;
		this.selectedCategory = this.initialCategoryFor(provider);
		this.searchInput.setValue("");
		this.filterModels("");
		const currentIndex = this.filteredModels.findIndex((item) => modelsAreEqual(this.currentModel, item.model));
		if (currentIndex >= 0) {
			this.selectedIndex = currentIndex;
			this.updateList();
		}
	}

	private sortModels(models: ModelItem[]): ModelItem[] {
		const sorted = [...models];
		// Sort: current model first, default model second, then most recently used, then provider order.
		sorted.sort((a, b) => {
			const aIsCurrent = a.model !== undefined && modelsAreEqual(this.currentModel, a.model);
			const bIsCurrent = b.model !== undefined && modelsAreEqual(this.currentModel, b.model);
			if (aIsCurrent && !bIsCurrent) return -1;
			if (!aIsCurrent && bIsCurrent) return 1;
			const aIsDefault = this.isDefaultItem(a);
			const bIsDefault = this.isDefaultItem(b);
			if (aIsDefault && !bIsDefault) return -1;
			if (!aIsDefault && bIsDefault) return 1;
			// Ranks are small integers; never-used models (Infinity) sort last by provider and
			// name. Subtracting infinities would yield NaN and skip the name tie-break.
			const aRank = this.recencyOf(a);
			const bRank = this.recencyOf(b);
			if (aRank !== bRank) {
				if (aRank === Number.POSITIVE_INFINITY) return 1;
				if (bRank === Number.POSITIVE_INFINITY) return -1;
				return aRank - bRank;
			}
			return a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id);
		});
		return sorted;
	}

	private getScopeText(): string {
		const allText = this.scope === "all" ? theme.fg("accent", "all") : theme.fg("muted", "all");
		const scopedText = this.scope === "scoped" ? theme.fg("accent", "scoped") : theme.fg("muted", "scoped");
		return `${theme.fg("muted", "Scope: ")}${allText}${theme.fg("muted", " | ")}${scopedText}`;
	}

	private getScopeHintText(): string {
		return keyHint("tui.input.tab", "scope") + theme.fg("muted", " (all/scoped)");
	}

	private isDefaultModel(model: Model<any>): boolean {
		return this.defaultModel?.provider === model.provider && this.defaultModel.id === model.id;
	}

	private isDefaultSearch(query: string): boolean {
		const normalized = query.trim().toLowerCase();
		return normalized.length > 0 && "default".startsWith(normalized);
	}

	private setScope(scope: ModelScope): void {
		if (this.scope === scope) return;
		this.scope = scope;
		this.activeModels = this.scope === "scoped" ? this.scopedModelItems : this.allModels;
		const currentIndex = this.activeModels.findIndex((item) => modelsAreEqual(this.currentModel, item.model));
		this.selectedIndex = currentIndex >= 0 ? currentIndex : 0;
		if (this.stage === "provider") this.filterProviders(this.searchInput.getValue());
		else this.filterModels(this.searchInput.getValue());
		if (this.scopeText) {
			this.scopeText.setText(this.getScopeText());
		}
	}

	private filterModels(query: string, preferredModel?: Model<any>): void {
		// On the model stage only the chosen provider is reachable, and only the selected category
		// is listed. A query searches the whole provider so a model stays findable without
		// switching tabs first; the tab row shows that it is searching across categories.
		const onModelStage = this.stage === "model";
		const provider = onModelStage ? this.selectedProvider : undefined;
		const chatPool = onModelStage ? this.providerModels() : this.activeModels;
		const mediaPool = provider ? this.mediaItems.filter((item) => item.provider === provider) : this.mediaItems;
		const imagePool = mediaPool.filter((item) => item.model && classifyModelCategory(item.model) === "Image");
		const videoPool = mediaPool.filter((item) => item.model && classifyModelCategory(item.model) === "Video");
		const everyItem = [...chatPool, ...mediaPool];

		const counts = countModelsByCategory(
			everyItem.filter((item) => item.model).map((item) => item.model as Model<any>),
		);
		if (videoPool.length > 0) counts.set("Video", videoPool.length);
		this.categoryCounts = counts;

		let pool: ModelItem[];
		if (query || !onModelStage) pool = everyItem;
		else if (this.selectedCategory === "Video") pool = videoPool;
		else
			pool = everyItem.filter(
				(item) => item.model !== undefined && classifyModelCategory(item.model) === this.selectedCategory,
			);

		if (query) {
			const filtered = fuzzyFilter(
				pool,
				query,
				(item) => {
					const defaultText = this.isDefaultItem(item) ? " default" : "";
					return `${this.itemSearchText(item)}${defaultText}`;
				},
				(item) => (item.model ? getModelSearchPenalty(item.model) : 0),
			);
			if (this.isDefaultSearch(query)) {
				const defaultItems = pool.filter((item) => this.isDefaultItem(item));
				const defaultKeys = new Set(defaultItems.map((item) => `${item.provider}\0${item.id}`));
				this.filteredModels = [
					...defaultItems,
					...filtered.filter((item) => !defaultKeys.has(`${item.provider}\0${item.id}`)),
				];
			} else {
				this.filteredModels = filtered;
			}
		} else {
			this.filteredModels = pool;
		}
		// Keep the preferred model selected if it is still listed. Otherwise, when filtering
		// by a query, move the selector to the top row so the best match is highlighted.
		// When the query is cleared, keep the current position clamped to the (restored) list length.
		const preferredIndex =
			preferredModel === undefined
				? -1
				: this.filteredModels.findIndex(
						(item) => item.model !== undefined && modelsAreEqual(preferredModel, item.model),
					);
		if (preferredIndex >= 0) this.selectedIndex = preferredIndex;
		else this.selectedIndex = query ? 0 : Math.min(this.selectedIndex, Math.max(0, this.filteredModels.length - 1));
		this.updateList();
	}

	private itemSearchText(item: ModelItem): string {
		if (item.model) return getModelSelectorSearchText(item.model);
		return `${item.provider} ${item.provider}/${item.id} ${item.name}`;
	}

	/** How recently the user picked this entry; `Infinity` when they never have. */
	private recencyOf(item: ModelItem): number {
		return this.media?.getRecency(item.provider, item.id) ?? Number.POSITIVE_INFINITY;
	}

	private isDefaultItem(item: ModelItem): boolean {
		return item.model ? this.isDefaultModel(item.model) : false;
	}

	/**
	 * Whether this row is the model currently in effect for its category. Chat rows compare
	 * against the session model; Image and Video rows compare against the media selection.
	 */
	private isActiveItem(item: ModelItem): boolean {
		if (item.model === undefined) return false;
		const category = classifyModelCategory(item.model);
		if (category === "Image") return this.mediaMatches(item, this.media?.getImageModel());
		if (category === "Video") return this.mediaMatches(item, this.media?.getVideoModel());
		return modelsAreEqual(this.currentModel, item.model);
	}

	private mediaMatches(item: ModelItem, ref: { provider: string; id: string } | undefined): boolean {
		return ref?.provider === item.provider && ref.id === item.id;
	}

	private updateList(): void {
		this.listContainer.clear();
		if (this.stageText) this.stageText.setText(this.getStageText());
		this.syncCategoryBar();
		if (this.stage === "provider") {
			this.renderProviderList();
			return;
		}

		const searching = this.searchInput.getValue().trim().length > 0;

		const startIndex = Math.max(
			0,
			Math.min(this.selectedIndex - Math.floor(MAX_VISIBLE / 2), this.filteredModels.length - MAX_VISIBLE),
		);
		const endIndex = Math.min(startIndex + MAX_VISIBLE, this.filteredModels.length);

		// Show visible slice of filtered models
		for (let i = startIndex; i < endIndex; i++) {
			const item = this.filteredModels[i];
			if (!item) continue;

			const isSelected = i === this.selectedIndex;
			const isDefault = this.isDefaultItem(item);
			const defaultBadge = isDefault ? theme.fg("muted", " · default") : "";
			// ★ marks the model that is currently in effect for this row's category: the session
			// model on chat tabs, the generation model on the Image and Video tabs.
			const activeBadge = this.isActiveItem(item) ? theme.fg("accent", " ★") : "";

			const cursor = isSelected ? theme.fg("accent", "→ ") : "  ";
			const modelText = isSelected ? theme.fg("accent", item.id) : item.id;
			const name = item.model ? getDistinctModelName({ id: item.id, name: item.model.name }) : undefined;
			const nameText = name && name !== item.name ? theme.fg("muted", ` (${name})`) : "";
			const labelText = item.model?.label ? theme.fg("muted", ` · ${item.model.label}`) : "";
			const providerBadge = theme.fg("muted", `[${this.providerLabel(item.provider)}]`);
			const category = item.model ? classifyModelCategory(item.model) : undefined;
			// A query lists matches from every category, so name the category on each row.
			const categoryBadge = searching && category ? theme.fg("dim", ` · ${category}`) : "";
			// A text model that also accepts images stays in Text; mark the capability on the row.
			const visionBadge =
				category === "Text" && item.model && acceptsImageInput(item.model) ? theme.fg("dim", " ·image") : "";
			const line = `${cursor}${modelText}${nameText}${labelText}${categoryBadge}${visionBadge}${activeBadge} ${providerBadge}${defaultBadge}`;

			this.listContainer.addChild(new Text(line, 0, 0));
		}

		// Add scroll indicator if needed
		if (startIndex > 0 || endIndex < this.filteredModels.length) {
			const scrollInfo = theme.fg("muted", `  (${this.selectedIndex + 1}/${this.filteredModels.length})`);
			this.listContainer.addChild(new Text(scrollInfo, 0, 0));
		}

		// Show error message or "no results" if empty
		if (this.errorMessage) {
			// Show error in red
			const errorLines = this.errorMessage.split("\n");
			for (const line of errorLines) {
				this.listContainer.addChild(new Text(theme.fg("error", line), 0, 0));
			}
		} else if (this.filteredModels.length === 0) {
			this.listContainer.addChild(new Text(theme.fg("muted", "  No matching models"), 0, 0));
		} else {
			const selected = this.filteredModels[this.selectedIndex];
			this.listContainer.addChild(new Spacer(1));
			this.listContainer.addChild(new Text(theme.fg("muted", `  Model Name: ${selected?.name ?? ""}`), 0, 0));
		}
		if (this.refreshStatusMessage) {
			this.listContainer.addChild(new Spacer(1));
			this.listContainer.addChild(
				new Text(theme.fg(this.refreshStatusSuccess ? "success" : "muted", `  ${this.refreshStatusMessage}`), 0, 0),
			);
		}
	}

	private renderProviderList(): void {
		const startIndex = Math.max(
			0,
			Math.min(this.providerIndex - Math.floor(MAX_VISIBLE / 2), this.filteredProviders.length - MAX_VISIBLE),
		);
		const endIndex = Math.min(startIndex + MAX_VISIBLE, this.filteredProviders.length);

		for (let i = startIndex; i < endIndex; i++) {
			const provider = this.filteredProviders[i];
			if (!provider) continue;
			const isSelected = i === this.providerIndex;
			const isCurrent = provider === this.currentModel?.provider;
			const cursor = isSelected ? theme.fg("accent", "→ ") : "  ";
			const currentMarker = isCurrent ? theme.fg("accent", "✓ ") : "  ";
			const label = this.providerLabel(provider);
			const nameText = isSelected ? theme.fg("accent", label) : label;
			const countText = theme.fg("muted", ` (${this.providerCount(provider)})`);
			this.listContainer.addChild(new Text(`${cursor}${currentMarker}${nameText}${countText}`, 0, 0));
		}

		if (startIndex > 0 || endIndex < this.filteredProviders.length) {
			this.listContainer.addChild(
				new Text(theme.fg("muted", `  (${this.providerIndex + 1}/${this.filteredProviders.length})`), 0, 0),
			);
		}
		if (this.filteredProviders.length === 0) {
			this.listContainer.addChild(new Text(theme.fg("muted", "  No matching providers"), 0, 0));
		}
		if (this.errorMessage) {
			for (const line of this.errorMessage.split("\n")) {
				this.listContainer.addChild(new Text(theme.fg("error", line), 0, 0));
			}
		}
		if (this.refreshStatusMessage) {
			this.listContainer.addChild(new Spacer(1));
			this.listContainer.addChild(
				new Text(theme.fg(this.refreshStatusSuccess ? "success" : "muted", `  ${this.refreshStatusMessage}`), 0, 0),
			);
		}
	}

	private handleProviderInput(keyData: string, kb: ReturnType<typeof getKeybindings>): void {
		const pageIndex = getSelectPageIndex(kb, keyData, this.providerIndex, this.filteredProviders.length, MAX_VISIBLE);
		if (kb.matches(keyData, "tui.select.up")) {
			if (this.filteredProviders.length === 0) return;
			this.providerIndex = this.providerIndex === 0 ? this.filteredProviders.length - 1 : this.providerIndex - 1;
			this.updateList();
		} else if (kb.matches(keyData, "tui.select.down")) {
			if (this.filteredProviders.length === 0) return;
			this.providerIndex = this.providerIndex === this.filteredProviders.length - 1 ? 0 : this.providerIndex + 1;
			this.updateList();
		} else if (pageIndex !== undefined) {
			if (this.filteredProviders.length === 0) return;
			this.providerIndex = pageIndex;
			this.updateList();
		} else if (kb.matches(keyData, "tui.select.confirm")) {
			const provider = this.filteredProviders[this.providerIndex];
			if (provider) this.enterModelStage(provider);
		} else if (kb.matches(keyData, "tui.select.cancel")) {
			this.dispose();
			this.onCancelCallback();
		} else {
			const previousQuery = this.searchInput.getValue();
			this.searchInput.handleInput(keyData);
			const query = this.searchInput.getValue();
			if (query !== previousQuery) this.filterProviders(query);
		}
	}

	handleInput(keyData: string): void {
		const kb = getKeybindings();
		if (this.stage === "provider") {
			this.handleProviderInput(keyData, kb);
			return;
		}
		// Left/right switch category tabs. With a query present those keys move the caret, and a
		// query already lists matches from every category.
		if (this.searchInput.getValue().length === 0) {
			if (kb.matches(keyData, "app.model.categoryPrev")) {
				this.moveCategory(-1);
				return;
			}
			if (kb.matches(keyData, "app.model.categoryNext")) {
				this.moveCategory(1);
				return;
			}
		}
		const pageIndex = getSelectPageIndex(kb, keyData, this.selectedIndex, this.filteredModels.length, MAX_VISIBLE);
		if (kb.matches(keyData, "tui.input.tab")) {
			if (this.scopedModelItems.length > 0) {
				const nextScope: ModelScope = this.scope === "all" ? "scoped" : "all";
				this.setScope(nextScope);
				if (this.scopeHintText) {
					this.scopeHintText.setText(this.getScopeHintText());
				}
			}
			return;
		}
		// Up arrow - wrap to bottom when at top
		if (kb.matches(keyData, "tui.select.up")) {
			if (this.filteredModels.length === 0) return;
			this.selectedIndex = this.selectedIndex === 0 ? this.filteredModels.length - 1 : this.selectedIndex - 1;
			this.updateList();
		}
		// Down arrow - wrap to top when at bottom
		else if (kb.matches(keyData, "tui.select.down")) {
			if (this.filteredModels.length === 0) return;
			this.selectedIndex = this.selectedIndex === this.filteredModels.length - 1 ? 0 : this.selectedIndex + 1;
			this.updateList();
		}
		// Page up/down
		else if (pageIndex !== undefined) {
			if (this.filteredModels.length === 0) return;
			this.selectedIndex = pageIndex;
			this.updateList();
		}
		// Enter
		else if (kb.matches(keyData, "tui.select.confirm")) {
			const item = this.filteredModels[this.selectedIndex];
			if (item) this.activateItem(item);
		}
		// Escape or Ctrl+C — back to the provider list, then close on the second press.
		else if (kb.matches(keyData, "tui.select.cancel")) {
			this.enterProviderStage();
		}
		// Select and save as default
		else if (kb.matches(keyData, "app.models.save") && this.onSelectAsDefaultCallback) {
			const item = this.filteredModels[this.selectedIndex];
			if (item?.model) {
				this.dispose();
				this.onSelectAsDefaultCallback(item.model);
			}
		}
		// Pass everything else to search input. Cursor keys leave the query as it is and must not move the selection.
		else {
			const previousQuery = this.searchInput.getValue();
			this.searchInput.handleInput(keyData);
			const query = this.searchInput.getValue();
			if (query !== previousQuery) this.filterModels(query);
		}
	}

	/**
	 * Enter on a row. Chat models become the session model; an Image or Video row only records the
	 * media selection and keeps the picker open, because those models cannot answer a prompt.
	 */
	private activateItem(item: ModelItem): void {
		if (item.model && classifyModelCategory(item.model) === "Video") {
			if (!this.media) return;
			this.media.onSelectVideoModel({ provider: item.provider, id: item.id });
			this.updateList();
			return;
		}
		// The category decides, not the entry's `type`: a provider may list generation models as
		// chat-shaped entries, and those are hidden from the session list anyway.
		if (item.model && classifyModelCategory(item.model) === "Image") {
			if (!this.media) {
				this.errorMessage = "Image models cannot be the session model; select one on the Image tab.";
				this.updateList();
				return;
			}
			this.media.onSelectImageModel({ provider: item.provider, id: item.id });
			this.updateList();
			return;
		}
		if (item.model) this.handleSelect(item.model);
	}

	private handleSelect(model: Model<any>): void {
		this.dispose();
		this.onSelectCallback(model);
	}

	getSearchInput(): Input {
		return this.searchInput;
	}
}
