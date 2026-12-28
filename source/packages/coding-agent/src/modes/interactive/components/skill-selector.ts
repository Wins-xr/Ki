/**
 * Skill selector: one row per skill, aligned name column plus a single-line description.
 * Type to fuzzy-filter, Enter to invoke, Esc to cancel.
 */

import {
	Container,
	type Focusable,
	fuzzyFilter,
	getKeybindings,
	Input,
	type SelectItem,
	SelectList,
	type SelectListLayoutOptions,
	Spacer,
	Text,
} from "@ki/ki-tui";
import { getSelectListTheme, theme } from "../theme/theme.ts";
import { DynamicBorder } from "./dynamic-border.ts";
import { keyDisplayText } from "./keybinding-hints.ts";

const SKILL_SELECT_LIST_LAYOUT: SelectListLayoutOptions = {
	minPrimaryColumnWidth: 20,
	maxPrimaryColumnWidth: 28,
};

export interface SkillSelectorEntry {
	name: string;
	description: string;
}

export class SkillSelectorComponent extends Container implements Focusable {
	private searchInput: Input;
	private selectList: SelectList;
	private selectListChildIndex: number;
	private allItems: SelectItem[];
	private onSelect: (name: string) => void;
	private onCancel: () => void;
	private _focused = false;

	get focused(): boolean {
		return this._focused;
	}

	set focused(value: boolean) {
		this._focused = value;
		this.searchInput.focused = value;
	}

	constructor(skills: ReadonlyArray<SkillSelectorEntry>, onSelect: (name: string) => void, onCancel: () => void) {
		super();
		this.onSelect = onSelect;
		this.onCancel = onCancel;

		this.allItems = skills.map((skill) => ({
			value: skill.name,
			label: skill.name,
			description: skill.description,
		}));

		this.addChild(new DynamicBorder());
		this.addChild(new Spacer(1));
		this.addChild(new Text(theme.fg("accent", theme.bold("Select skill (/skill)")), 1, 0));
		this.addChild(new Spacer(1));

		this.searchInput = new Input();
		this.searchInput.onSubmit = () => this.selectList.handleInput("\r");
		this.addChild(this.searchInput);
		this.addChild(new Spacer(1));

		this.selectList = this.buildSelectList(this.allItems);
		this.selectListChildIndex = this.children.length;
		this.addChild(this.selectList);
		this.addChild(new Spacer(1));
		this.addChild(
			new Text(
				theme.fg(
					"dim",
					`  ${keyDisplayText("tui.select.confirm")} to invoke · ${keyDisplayText("tui.select.cancel")} to cancel`,
				),
				0,
				0,
			),
		);
		this.addChild(new Spacer(1));
		this.addChild(new DynamicBorder());
	}

	private buildSelectList(items: SelectItem[], preselect?: string): SelectList {
		const list = new SelectList(
			items,
			Math.min(12, Math.max(1, items.length)),
			getSelectListTheme(),
			SKILL_SELECT_LIST_LAYOUT,
		);
		if (preselect) {
			const index = items.findIndex((item) => item.value === preselect);
			if (index !== -1) list.setSelectedIndex(index);
		}
		list.onSelect = (item) => this.onSelect(item.value);
		list.onCancel = () => this.onCancel();
		return list;
	}

	private applyFilter(query: string): void {
		const filtered = query
			? fuzzyFilter(this.allItems, query, (item) => `${item.value} ${item.description ?? ""}`)
			: this.allItems;
		const selectedValue = this.selectList.getSelectedItem()?.value;
		const newList = this.buildSelectList(filtered, selectedValue);
		this.children[this.selectListChildIndex] = newList;
		this.selectList = newList;
	}

	handleInput(keyData: string): void {
		const kb = getKeybindings();
		const isNav =
			kb.matches(keyData, "tui.select.up") ||
			kb.matches(keyData, "tui.select.down") ||
			kb.matches(keyData, "tui.select.confirm") ||
			kb.matches(keyData, "tui.select.cancel");
		if (isNav) {
			this.selectList.handleInput(keyData);
			return;
		}

		const previousQuery = this.searchInput.getValue();
		this.searchInput.handleInput(keyData);
		const query = this.searchInput.getValue();
		if (query !== previousQuery) this.applyFilter(query);
	}

	getSelectList(): SelectList {
		return this.selectList;
	}
}
