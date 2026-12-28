import { Container, type Focusable, getKeybindings, Spacer, Text } from "@ki/ki-tui";
import { theme } from "../theme/theme.ts";
import { DynamicBorder } from "./dynamic-border.ts";
import { keyDisplayText } from "./keybinding-hints.ts";

export interface PromptDoc {
	/** Stable key: "Default.md", "Generic/Generic.md", or "<vendor>/<file>.md". */
	display: string;
	/** Vendor directory; empty for the two top-level documents. */
	vendor: string;
	/** Label shown in the picker. */
	name: string;
	/** True for Default.md and Generic.md, which sit at the first level beside the vendors. */
	top: boolean;
}

/**
 * Two-level prompt document picker.
 *
 * First level: Default.md, Generic.md, then the vendor folders (Claude, DeepSeek, GLM, …).
 * Second level: that vendor's documents. The order is fixed — prompts are not reordered by
 * usage. Enter selects a document; the active one carries ★.
 */
export class PromptSelectorComponent extends Container implements Focusable {
	readonly capturesViewportInput = true;
	private _focused = false;
	get focused(): boolean {
		return this._focused;
	}
	set focused(value: boolean) {
		this._focused = value;
	}

	private readonly docs: PromptDoc[];
	/** The document currently in effect. */
	private readonly activeDisplay: string;
	private readonly onSelect: (display: string) => void;
	private readonly onCancel: () => void;

	private stage: "root" | "file" = "root";
	private readonly rootEntries: Array<{ kind: "doc"; doc: PromptDoc } | { kind: "vendor"; vendor: string }> = [];
	private readonly vendors: string[] = [];
	private rootIndex = 0;
	private selectedVendor: string | undefined;
	private fileIndex = 0;
	private listContainer: Container;
	private stageText: Text;

	constructor(docs: PromptDoc[], activeDisplay: string, onSelect: (display: string) => void, onCancel: () => void) {
		super();
		this.docs = docs;
		this.activeDisplay = activeDisplay;
		this.onSelect = onSelect;
		this.onCancel = onCancel;

		// Top-level documents keep the order given (Default.md, Generic.md); vendors are sorted.
		for (const doc of docs.filter((d) => d.top)) this.rootEntries.push({ kind: "doc", doc });
		this.vendors = [...new Set(docs.filter((d) => !d.top).map((d) => d.vendor))].sort((a, b) => a.localeCompare(b));
		for (const vendor of this.vendors) this.rootEntries.push({ kind: "vendor", vendor });

		this.stageText = new Text("", 1, 0);
		this.listContainer = new Container();

		this.addChild(new DynamicBorder());
		this.addChild(new Spacer(1));
		this.addChild(this.stageText);
		this.addChild(new Spacer(1));
		this.addChild(this.listContainer);
		this.addChild(new Spacer(1));
		this.addChild(
			new Text(
				theme.fg(
					"dim",
					`  ${keyDisplayText("tui.select.confirm")} 选择 · ${keyDisplayText("tui.select.cancel")} 返回 · ↑↓ 移动 · ←→ 切换供应商`,
				),
				0,
				0,
			),
		);
		this.addChild(new DynamicBorder());

		// Start on the entry that holds the active document.
		const docIndex = this.rootEntries.findIndex((e) => e.kind === "doc" && e.doc.display === activeDisplay);
		if (docIndex >= 0) {
			this.rootIndex = docIndex;
		} else {
			const vendor = docs.find((d) => d.display === activeDisplay)?.vendor;
			const vendorIndex = vendor ? this.vendors.indexOf(vendor) : -1;
			this.rootIndex = vendorIndex >= 0 ? docs.filter((d) => d.top).length + vendorIndex : 0;
		}
		this.updateList();
	}

	private docsOf(vendor: string | undefined): PromptDoc[] {
		return vendor ? this.docs.filter((d) => !d.top && d.vendor === vendor) : [];
	}

	private updateList(): void {
		this.listContainer.clear();
		if (this.stage === "root") {
			this.stageText.setText(theme.fg("muted", `Prompt: 选择文档或供应商 (${this.rootEntries.length})`));
			this.rootEntries.forEach((entry, i) => {
				const selected = i === this.rootIndex;
				const label = entry.kind === "doc" ? entry.doc.name : entry.vendor;
				const isActive = entry.kind === "doc" && entry.doc.display === this.activeDisplay;
				const cursor = selected ? theme.fg("accent", "→ ") : "  ";
				const text = selected ? theme.fg("accent", label) : label;
				const star = isActive ? theme.fg("accent", " ★") : "";
				this.listContainer.addChild(new Text(`${cursor}${text}${star}`, 1, 0));
			});
			return;
		}
		this.stageText.setText(
			theme.fg("muted", "Prompt: ") +
				theme.fg("accent", this.selectedVendor ?? "") +
				theme.fg("muted", ` (${this.docsOf(this.selectedVendor).length})`),
		);
		const files = this.docsOf(this.selectedVendor);
		if (files.length === 0) {
			this.listContainer.addChild(new Text(theme.fg("muted", "  (空)"), 1, 0));
			return;
		}
		this.fileIndex = Math.max(0, Math.min(this.fileIndex, files.length - 1));
		files.forEach((doc, i) => {
			const selected = i === this.fileIndex;
			const cursor = selected ? theme.fg("accent", "→ ") : "  ";
			const text = selected ? theme.fg("accent", doc.name) : doc.name;
			const star = doc.display === this.activeDisplay ? theme.fg("accent", " ★") : "";
			this.listContainer.addChild(new Text(`${cursor}${text}${star}`, 1, 0));
		});
	}

	handleInput(keyData: string): void {
		const kb = getKeybindings();
		if (this.stage === "root") {
			const count = this.rootEntries.length;
			if (kb.matches(keyData, "tui.select.up")) {
				if (count > 0) this.rootIndex = (this.rootIndex - 1 + count) % count;
				this.updateList();
			} else if (kb.matches(keyData, "tui.select.down")) {
				if (count > 0) this.rootIndex = (this.rootIndex + 1) % count;
				this.updateList();
			} else if (kb.matches(keyData, "tui.select.confirm")) {
				const entry = this.rootEntries[this.rootIndex];
				if (!entry) return;
				if (entry.kind === "doc") {
					this.onSelect(entry.doc.display);
					return;
				}
				this.selectedVendor = entry.vendor;
				this.stage = "file";
				const activeIndex = this.docsOf(entry.vendor).findIndex((doc) => doc.display === this.activeDisplay);
				this.fileIndex = activeIndex >= 0 ? activeIndex : 0;
				this.updateList();
			} else if (kb.matches(keyData, "tui.select.cancel")) {
				this.onCancel();
			}
			return;
		}

		// File stage: documents of the selected vendor.
		const files = this.docsOf(this.selectedVendor);
		if (kb.matches(keyData, "tui.select.up")) {
			if (files.length > 0) this.fileIndex = (this.fileIndex - 1 + files.length) % files.length;
			this.updateList();
		} else if (kb.matches(keyData, "tui.select.down")) {
			if (files.length > 0) this.fileIndex = (this.fileIndex + 1) % files.length;
			this.updateList();
		} else if (kb.matches(keyData, "app.model.categoryPrev") || kb.matches(keyData, "app.model.categoryNext")) {
			const vendors = this.vendors;
			if (vendors.length === 0) return;
			const current = this.selectedVendor ? vendors.indexOf(this.selectedVendor) : -1;
			const dir = kb.matches(keyData, "app.model.categoryNext") ? 1 : -1;
			const next = vendors[(current + dir + vendors.length) % vendors.length];
			if (next) {
				this.selectedVendor = next;
				const activeIndex = this.docsOf(next).findIndex((doc) => doc.display === this.activeDisplay);
				this.fileIndex = activeIndex >= 0 ? activeIndex : 0;
				this.updateList();
			}
		} else if (kb.matches(keyData, "tui.select.confirm")) {
			const doc = files[this.fileIndex];
			if (doc) this.onSelect(doc.display);
		} else if (kb.matches(keyData, "tui.select.cancel")) {
			this.stage = "root";
			this.updateList();
		}
	}
}
