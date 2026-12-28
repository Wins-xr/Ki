/**
 * The `tool_search` tool as an extension. The CLI loads it from `extensions/tool-search/`; SDK
 * users add `createToolSearchExtension()` to their extension factories.
 *
 * `tool_search` is registered inactive. Activate it with `--tools`, the `defaultTools` setting, or
 * `setActiveTools()`.
 */

import type { ExtensionFactory } from "../../core/extensions/types.ts";
import { createToolSearchToolDefinition } from "./tool.ts";

export function createToolSearchExtension(): ExtensionFactory {
	return (ki) => {
		ki.registerTool({ ...createToolSearchToolDefinition({ tools: ki }), defaultActive: false });
	};
}

export default createToolSearchExtension();
