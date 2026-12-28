import * as bundledKiAgentCore from "@ki/ki-agent-core";
import * as bundledKiAiModels from "@ki/ki-ai/models";
import * as bundledKiTui from "@ki/ki-tui";
import * as bundledTypebox from "typebox";
import * as bundledTypeboxCompile from "typebox/compile";
import * as bundledTypeboxValue from "typebox/value";
// This import is safe because loader.ts exports are not re-exported from index.ts.
// Extensions can therefore import from @ki/ki-coding-agent.
import * as bundledKiCodingAgent from "../../index.ts";
import * as bundledKiAiExtensionView from "./ki-ai-extension-view.ts";

/** Modules available to extensions in source and compiled binary runtimes. */
export const VIRTUAL_MODULES: Record<string, unknown> = {
	typebox: bundledTypebox,
	"typebox/compile": bundledTypeboxCompile,
	"typebox/value": bundledTypeboxValue,
	"@sinclair/typebox": bundledTypebox,
	"@sinclair/typebox/compile": bundledTypeboxCompile,
	"@sinclair/typebox/value": bundledTypeboxValue,
	"@ki/ki-agent-core": bundledKiAgentCore,
	"@ki/ki-tui": bundledKiTui,
	// Extensions resolve the ki-ai root to the compat entrypoint (a strict
	// superset of the core entrypoint) plus TypeBox's Type, Static and TSchema:
	// existing extensions using the old global API and ki-ai's former TypeBox
	// re-exports keep working.
	"@ki/ki-ai": bundledKiAiExtensionView,
	"@ki/ki-ai/compat": bundledKiAiExtensionView,
	"@ki/ki-ai/models": bundledKiAiModels,
	"@ki/ki-coding-agent": bundledKiCodingAgent,
};
