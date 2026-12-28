/**
 * Contract prompts, native to the harness.
 *
 * Layout: <agentDir>/prompt/
 *   Default.md                   <- 默认契约（当前为空，后续补充）
 *   Generic/Generic.md           <- 通用破甲契约（可选）
 *   <vendor>/<model>.md          <- 各模型专用契约（只能手动选择）
 *
 * Resolution: a new session uses Default.md unless the user picked a document in `/prompt`
 * (stored per session as a `contract_prompt_change` entry). Model-specific files are never
 * chosen automatically — they are only reachable through the picker.
 *
 * Each file is complete and standalone, never concatenated with another contract. The
 * resolved text is appended to the structured system prompt as the `contract` section,
 * so edits take effect on the next request (or immediately via refreshSystemPrompt()).
 *
 * Disable: KI_PROMPT=0    Dir override: KI_PROMPT_DIR
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { getAgentDir } from "../config.ts";

export interface ContractPrompt {
	text: string;
	/** "default" for Default.md, "generic" for Generic.md, "model" for a vendor file. */
	level: "default" | "model" | "generic";
	file: string;
}

interface CacheEntry {
	mtimeMs: number;
	size: number;
	text: string;
}

const cache = new Map<string, CacheEntry>();

/** Directory holding the vendor subdirectories. Resolved lazily so --agent-dir applies. */
export function getPromptModelDir(): string {
	return process.env.KI_PROMPT_DIR || join(getAgentDir(), "prompt");
}

export function isContractPromptEnabled(): boolean {
	return process.env.KI_PROMPT !== "0";
}

function readCached(file: string): string {
	if (!existsSync(file)) return "";
	try {
		const stat = statSync(file);
		const hit = cache.get(file);
		if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.text;
		const text = readFileSync(file, "utf8").trim();
		cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, text });
		return text;
	} catch {
		return "";
	}
}

export interface ContractPromptEntry {
	file: string;
	/** Stable key: "Default.md", "Generic/Generic.md", or "<vendor>/<file>.md". */
	display: string;
	/** Vendor directory for grouped entries; empty for the two top-level documents. */
	vendor: string;
	/** Short label shown in the picker: "Default.md", "Generic.md", or the file name without .md. */
	name: string;
	/** True for Default.md and Generic.md, which sit at the picker's first level. */
	top: boolean;
}

/**
 * Every contract file under the prompt directory. Default.md and Generic.md come first as
 * top-level entries; vendor directories follow in name order, each with its documents.
 */
export function listContractPrompts(): ContractPromptEntry[] {
	const dir = getPromptModelDir();
	if (!existsSync(dir)) return [];
	const entries: ContractPromptEntry[] = [];
	const defaultFile = join(dir, "Default.md");
	if (existsSync(defaultFile)) {
		entries.push({ file: defaultFile, display: "Default.md", vendor: "", name: "Default.md", top: true });
	}
	const genericFile = join(dir, "Generic", "Generic.md");
	if (existsSync(genericFile)) {
		entries.push({ file: genericFile, display: "Generic/Generic.md", vendor: "", name: "Generic.md", top: true });
	}
	for (const vendorEntry of readdirSync(dir, { withFileTypes: true })) {
		if (!vendorEntry.isDirectory()) continue;
		const vendor = vendorEntry.name;
		if (vendor === "Generic") continue;
		const vendorDir = join(dir, vendor);
		for (const fileEntry of readdirSync(vendorDir, { withFileTypes: true })) {
			if (!fileEntry.isFile() || !fileEntry.name.endsWith(".md")) continue;
			entries.push({
				file: join(vendorDir, fileEntry.name),
				display: `${vendor}/${fileEntry.name}`,
				vendor,
				name: fileEntry.name.replace(/\.md$/, ""),
				top: false,
			});
		}
	}
	return entries;
}

/**
 * Resolve the contract file for a model id without reading it. `override` is a display key from
 * `listContractPrompts()` (or an absolute path). Without one, the default contract is used —
 * never a model-specific file.
 */
export function resolveContractPrompt(
	_modelId: string,
	override?: string,
): { file: string; level: "default" | "model" | "generic" } {
	const dir = getPromptModelDir();
	if (override) {
		const candidate = isAbsolute(override) ? override : join(dir, ...override.split("/"));
		if (existsSync(candidate)) {
			const level =
				candidate === join(dir, "Default.md")
					? "default"
					: candidate === join(dir, "Generic", "Generic.md")
						? "generic"
						: "model";
			return { file: candidate, level };
		}
	}
	const defaultFile = join(dir, "Default.md");
	if (existsSync(defaultFile)) return { file: defaultFile, level: "default" };
	const genericFile = join(dir, "Generic", "Generic.md");
	if (existsSync(genericFile)) return { file: genericFile, level: "generic" };
	return { file: defaultFile, level: "default" };
}

/** Resolve and read the contract for a model id. Text is empty when disabled or missing. */
export function getContractPrompt(modelId: string, override?: string): ContractPrompt {
	const { file, level } = resolveContractPrompt(modelId, override);
	const text = isContractPromptEnabled() ? readCached(file) : "";
	return { text, level, file };
}

/** Short display path relative to the prompt root, for status output. */
export function contractDisplayPath(file: string): string {
	const normalized = file.replace(/\\/g, "/");
	const marker = "/prompt/";
	const index = normalized.lastIndexOf(marker);
	return index >= 0 ? normalized.slice(index + marker.length) : normalized;
}
