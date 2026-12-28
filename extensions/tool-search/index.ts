/**
 * tool-search extension — registers the `tool_search` tool: BM25 search over deferred/codemode
 * tools, loading the matches into the model's tool declarations for the next call.
 *
 * Lives in `extensions/` so that directory is the single place that decides which extensions exist.
 */
import { createToolSearchExtension } from "@ki/ki-coding-agent";

export default createToolSearchExtension();
