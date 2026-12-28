/**
 * Native thinking policy.
 *
 * Chat models in this workstation are reasoning-capable by default: a catalog entry that
 * does not declare reasoning still gets the full thinking ladder, with provider-specific
 * values expressed through the standard thinkingLevelMap.
 */

import type { Model } from "@ki/ki-ai";
import { clampThinkingLevel, type ModelThinkingLevel } from "@ki/ki-ai";

/** Default ladder for catalogs that omit reasoning metadata. */
const DEFAULT_THINKING_LEVEL_MAP = {
	off: "none",
	minimal: null,
	low: "low",
	medium: "medium",
	high: "high",
	xhigh: "xhigh",
	max: "max",
} as const;

/**
 * Give a chat model the full thinking ladder when its catalog entry omits reasoning.
 * Mutates the registry's model object in place so selectors, clamping, and requests
 * all see the same capabilities. Non-chat models are left untouched.
 */
export function ensureThinkingCapability(model: Model<any> | undefined): void {
	if (!model) return;
	if (model.type && model.type !== "chat") return;
	if (model.reasoning) return;
	model.reasoning = true;
	if (!model.thinkingLevelMap) {
		model.thinkingLevelMap = { ...DEFAULT_THINKING_LEVEL_MAP };
	}
}

/** Apply {@link ensureThinkingCapability} to every model, tolerating provider failures. */
export function ensureThinkingCapabilities(models: Iterable<Model<any>>): void {
	const seen = new Set<object>();
	for (const model of models) {
		if (seen.has(model)) continue;
		seen.add(model);
		ensureThinkingCapability(model);
	}
}

/**
 * Effective thinking level for a model plus the label to display. The display names the
 * provider-specific value when the map renames the level (e.g. high -> "xhigh").
 */
export function resolveEffectiveThinking(
	model: Model<any> | undefined,
	requested: ModelThinkingLevel,
): { level: ModelThinkingLevel; display: string } {
	if (!model) return { level: requested, display: requested };
	if (!model.reasoning) return { level: "off", display: "off" };
	const effective = clampThinkingLevel(model, requested);
	const mapped = model.thinkingLevelMap?.[effective];
	const display =
		effective !== "off" && typeof mapped === "string" && mapped.length > 0 && mapped !== effective
			? mapped
			: effective;
	return { level: effective, display };
}
