/**
 * Ki statusline: the configurable single-line footer.
 *
 * Items and enablement live in settings (`statusline`), edited with /statusline.
 * Token and context statistics reuse the native footer's session accounting.
 */

import { hostname } from "node:os";
import { basename } from "node:path";
import { type Component, truncateToWidth } from "@ki/ki-tui";
import type { AgentSession } from "../../../core/agent-session.ts";
import type { ReadonlyFooterDataProvider } from "../../../core/footer-data-provider.ts";
import { resolveEffectiveThinking } from "../../../core/model-capabilities.ts";
import type { SettingsManager } from "../../../core/settings-manager.ts";
import { theme } from "../theme/theme.ts";
import { FooterComponent, formatTokens, type SessionStats } from "./footer.ts";

export const STATUSLINE_ITEMS = [
	"model-with-reasoning",
	"project-name",
	"git-branch",
	"hostname",
	"run-state",
	"permissions",
	"context-used",
	"used-tokens",
] as const;

export type StatuslineItem = (typeof STATUSLINE_ITEMS)[number];

export const STATUSLINE_ITEM_LABELS: Record<StatuslineItem, string> = {
	"model-with-reasoning": "Model & thinking level",
	"project-name": "Project directory name",
	"git-branch": "Git branch",
	hostname: "Hostname",
	"run-state": "Run state",
	permissions: "Project trust status",
	"context-used": "Context usage",
	"used-tokens": "Token usage",
};

export const STATUSLINE_PRESET_FULL: StatuslineItem[] = [...STATUSLINE_ITEMS];
export const STATUSLINE_PRESET_MINIMAL: StatuslineItem[] = ["model-with-reasoning", "project-name", "context-used"];

/** Keep only known items, in canonical order, without duplicates. */
export function normalizeStatuslineItems(raw: unknown): StatuslineItem[] {
	if (!Array.isArray(raw)) return [...STATUSLINE_PRESET_FULL];
	const valid = new Set<string>(STATUSLINE_ITEMS);
	const picked = new Set(raw.filter((item): item is StatuslineItem => typeof item === "string" && valid.has(item)));
	return STATUSLINE_ITEMS.filter((item) => picked.has(item));
}

type RunState = "idle" | "running" | "tool";

/** Statistics source shared with the native footer (whole-session usage accounting). */
class StatuslineStats extends FooterComponent {
	getStats(): SessionStats {
		return this.getSessionStats();
	}

	render(): string[] {
		return [];
	}
}

export class StatuslineComponent implements Component {
	private session: AgentSession;
	private footerData: ReadonlyFooterDataProvider;
	private settingsManager: SettingsManager;
	private stats: StatuslineStats;
	private runState: RunState = "idle";
	private activeTool = "";
	private unsubscribeBranch: (() => void) | undefined;
	private requestRender: (() => void) | undefined;
	private hostName = hostname();

	constructor(
		session: AgentSession,
		footerData: ReadonlyFooterDataProvider,
		settingsManager: SettingsManager,
		requestRender?: () => void,
	) {
		this.session = session;
		this.footerData = footerData;
		this.settingsManager = settingsManager;
		this.requestRender = requestRender;
		this.stats = new StatuslineStats(session, footerData);
		this.unsubscribeBranch = footerData.onBranchChange(() => this.requestRender?.());
	}

	setSession(session: AgentSession): void {
		this.session = session;
		this.stats.setSession(session);
	}

	setRequestRender(requestRender: () => void): void {
		this.requestRender = requestRender;
	}

	handleRunState(state: RunState, toolName?: string): void {
		this.runState = state;
		this.activeTool = state === "tool" ? toolName || "tool" : "";
		this.requestRender?.();
	}

	invalidate(): void {
		this.stats.invalidate();
	}

	dispose(): void {
		this.unsubscribeBranch?.();
		this.unsubscribeBranch = undefined;
	}

	render(width: number): string[] {
		if (width <= 0) return [];
		const settings = this.settingsManager.getStatuslineSettings();
		const items = normalizeStatuslineItems(settings.items);
		const model = this.session.model;
		const parts: string[] = [];

		for (const item of items) {
			switch (item) {
				case "model-with-reasoning": {
					const modelId = model?.id || "no-model";
					const { display } = resolveEffectiveThinking(model, this.session.thinkingLevel);
					parts.push(theme.fg("accent", `${modelId} [${display}]`));
					break;
				}
				case "project-name": {
					const cwd = this.session.sessionManager.getCwd();
					parts.push(theme.fg("text", basename(cwd) || cwd));
					break;
				}
				case "git-branch": {
					const branch = this.footerData.getGitBranch();
					if (branch) parts.push(theme.fg("success", `(${branch})`));
					break;
				}
				case "hostname": {
					parts.push(theme.fg("muted", this.hostName));
					break;
				}
				case "run-state": {
					if (this.runState === "running") {
						parts.push(theme.fg("accent", "● running"));
					} else if (this.runState === "tool") {
						parts.push(theme.fg("warning", `⚙ ${this.activeTool}`));
					} else {
						parts.push(theme.fg("success", "✓ idle"));
					}
					break;
				}
				case "permissions": {
					parts.push(
						this.settingsManager.isProjectTrusted()
							? theme.fg("muted", "trusted")
							: theme.fg("warning", "untrusted"),
					);
					break;
				}
				case "context-used": {
					const usage = this.session.getContextUsage();
					if (usage && usage.contextWindow > 0) {
						if (usage.percent !== null) {
							const pct = Math.round(usage.percent);
							const color = pct >= 90 ? "error" : pct >= 75 ? "warning" : "muted";
							parts.push(theme.fg(color, `ctx ${pct}%`));
						} else {
							parts.push(theme.fg("dim", "ctx ?"));
						}
					}
					break;
				}
				case "used-tokens": {
					const { usageTotals } = this.stats.getStats();
					parts.push(theme.fg("dim", `↑${formatTokens(usageTotals.input)} ↓${formatTokens(usageTotals.output)}`));
					break;
				}
			}
		}

		const separator = theme.fg("dim", " · ");
		const line = parts.length > 0 ? parts.join(separator) : theme.fg("dim", "statusline (empty)");
		const lines = [truncateToWidth(line, width)];

		const extensionStatuses = Array.from(this.footerData.getExtensionStatuses().entries())
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([, text]) => text.trim())
			.filter((text) => text.length > 0);
		if (extensionStatuses.length > 0) {
			lines.push(truncateToWidth(extensionStatuses.join("  "), width));
		}
		return lines;
	}
}
