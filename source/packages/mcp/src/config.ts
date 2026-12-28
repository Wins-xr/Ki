/**
 * The `mcpServers` configuration shape that MCP clients share, so configurations can be copied between
 * them: stdio servers (`command`, `args`, `env`, `cwd`), Streamable HTTP servers (`url`, `headers`),
 * and `enabled`, `description`, `timeout` and `protocol` for both.
 *
 * ```json
 * {
 *   "mcpServers": {
 *     "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] },
 *     "docs": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer ${DOCS_TOKEN}" } }
 *   }
 * }
 * ```
 *
 * Applications add fields of their own: {@link validateMcpServerConfig} keeps fields it does not know
 * for the caller to check afterwards.
 *
 * The shape itself lives in `config-schema.ts`: a JSON Schema the configuration types derive from,
 * whose parts applications compose into published schemas for their config files.
 */

import type { McpHttpServerConfig, McpStdioServerConfig } from "./config-schema.ts";
import { STATELESS_PROTOCOL_VERSION } from "./protocol/types.ts";

export type { McpHttpServerConfig, McpServerConfig, McpStdioServerConfig } from "./config-schema.ts";

/**
 * A validated server entry, tagged with its transport, or why it is invalid. The config is the entry
 * as given: fields the validator does not know are kept, unchecked, for the caller to check.
 */
export type McpServerConfigResult =
	| { kind: "stdio"; config: McpStdioServerConfig & Record<string, unknown> }
	| { kind: "http"; config: McpHttpServerConfig & Record<string, unknown> }
	| { kind: "invalid"; error: string };

const SERVER_NAME = /^[A-Za-z0-9_-]+$/;

/**
 * Validate one entry of the `mcpServers` shape (configuration files are a trust boundary). Server
 * names are letters, digits, `_` and `-`, which tool names and namespaces are built from.
 */
export function validateMcpServerConfig(name: string, raw: unknown): McpServerConfigResult {
	const invalid = (error: string): McpServerConfigResult => ({ kind: "invalid", error });
	if (!SERVER_NAME.test(name)) return invalid(`invalid server name "${name}" (use letters, digits, "_" and "-")`);
	if (!isRecord(raw)) return invalid(`server "${name}" must be an object`);
	const fieldsError = validateBaseFields(raw);
	if (fieldsError) return invalid(`server "${name}": ${fieldsError}`);
	const { type, url, command } = raw;
	if (type === "sse") {
		return invalid(`server "${name}": legacy SSE transport is not supported; use the streamable HTTP URL`);
	}
	// The casts below hold because the fields were checked one by one, which the types cannot express.
	if (typeof url === "string" && (type === undefined || type === "http" || type === "streamable-http")) {
		const error = validateHttpFields(raw, url);
		if (error) return invalid(`server "${name}": ${error}`);
		return { kind: "http", config: raw as McpHttpServerConfig & Record<string, unknown> };
	}
	if (typeof command === "string" && (type === undefined || type === "stdio")) {
		const error = validateStdioFields(raw);
		if (error) return invalid(`server "${name}": ${error}`);
		return { kind: "stdio", config: raw as McpStdioServerConfig & Record<string, unknown> };
	}
	return invalid(`server "${name}" needs either "command" (stdio) or "url" (streamable HTTP)`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateBaseFields(entry: Record<string, unknown>): string | undefined {
	const { enabled, timeout, description, protocol } = entry;
	if (enabled !== undefined && typeof enabled !== "boolean") return "enabled must be a boolean";
	if (protocol !== undefined && protocol !== "auto" && protocol !== STATELESS_PROTOCOL_VERSION) {
		return `protocol must be "auto" or "${STATELESS_PROTOCOL_VERSION}"`;
	}
	if (description !== undefined && typeof description !== "string") return "description must be a string";
	if (timeout !== undefined && (typeof timeout !== "number" || !(timeout > 0))) {
		return "timeout must be a positive number of seconds";
	}
	return undefined;
}

function validateHttpFields(entry: Record<string, unknown>, url: string): string | undefined {
	if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) return "url must be an http or https URL";
	if (entry.headers !== undefined && !isStringRecord(entry.headers)) return "headers must map names to strings";
	return undefined;
}

function validateStdioFields(entry: Record<string, unknown>): string | undefined {
	const { args, env, cwd } = entry;
	if (args !== undefined && !(Array.isArray(args) && args.every((arg) => typeof arg === "string"))) {
		return "args must be an array of strings";
	}
	if (env !== undefined && !isStringRecord(env)) return "env must map names to strings";
	if (cwd !== undefined && typeof cwd !== "string") return "cwd must be a string";
	return undefined;
}

function isStringRecord(value: unknown): value is Record<string, string> {
	return isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");
}

