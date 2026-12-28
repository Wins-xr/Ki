/**
 * The shared `mcpServers` shape as a JSON Schema (ki-schema builders): the source of this package's
 * configuration types (`Static`), and the parts an application composes into a published schema for
 * its own config file, as ki does for `extensions/mcp/servers.json`.
 *
 * `validateMcpServerConfig` in `config.ts` stays the trust boundary: it keeps unknown fields for the
 * application and enforces the cross-field rules a schema cannot express (transport selection). The
 * assembled entry schemas are closed, which published schemas want so editors flag mistyped keys; an
 * application that adds fields of its own spreads the property maps into its own objects. Their
 * optional fields are ki-schema `opt()` values, which `obj()` recognizes by class, so the application
 * must use the same `@ki/ki-schema` copy as this package.
 */

import { arr, bool, lit, map, num, obj, opt, type Properties, type Static, str, union } from "@ki/ki-schema";
import { STATELESS_PROTOCOL_VERSION } from "./protocol/types.ts";

/** Fields every server entry may have. */
export const mcpServerBaseProperties = {
	description: opt(str({ description: "What the server offers, in a sentence." })),
	enabled: opt(bool({ description: "Set to false to keep the entry without connecting.", default: true })),
	timeout: opt(num({ exclusiveMinimum: 0, description: "Per-request timeout in seconds." })),
	protocol: opt(
		union(
			[
				lit("auto", {
					description: "initialize, and the stateless revision only for servers that reject it (default).",
				}),
				lit(STATELESS_PROTOCOL_VERSION, {
					description: "Only the stateless revision, also for servers that speak both.",
				}),
			],
			{ description: "MCP protocol revision to use.", default: "auto" },
		),
	),
} satisfies Properties;

/** Fields of a server started as a local program that speaks MCP over stdin and stdout. */
export const mcpStdioServerProperties = {
	type: opt(lit("stdio")),
	command: str({ description: "One executable, not a shell command string; its arguments go in args." }),
	args: opt(arr(str(), { description: "Arguments passed to command." })),
	env: opt(
		map(str(), {
			description:
				"Added to the environment. The application decides whether values may reference variables " + "(${NAME}).",
		}),
	),
	cwd: opt(str({ description: "The application decides what relative paths resolve against." })),
} satisfies Properties;

/** Fields of a server reached over Streamable HTTP. */
export const mcpHttpServerProperties = {
	type: opt(union([lit("http"), lit("streamable-http")])),
	url: str({
		pattern: "^https?://\\S",
		description: "Streamable HTTP endpoint. The legacy SSE transport is not supported.",
	}),
	headers: opt(
		map(str(), {
			description: "Sent with every request. The application decides whether values may reference variables.",
		}),
	),
} satisfies Properties;

export const McpStdioServerSchema = obj(
	{ ...mcpStdioServerProperties, ...mcpServerBaseProperties },
	{ description: "A server started as a local program that speaks MCP over stdin and stdout." },
);

export const McpHttpServerSchema = obj(
	{ ...mcpHttpServerProperties, ...mcpServerBaseProperties },
	{ description: "A server reached over Streamable HTTP." },
);

/** A server started as a local program that speaks MCP over stdin and stdout. */
export type McpStdioServerConfig = Static<typeof McpStdioServerSchema>;

/** A server reached over Streamable HTTP. */
export type McpHttpServerConfig = Static<typeof McpHttpServerSchema>;

/** One entry of the `mcpServers` shape: a stdio or a Streamable HTTP server. */
export type McpServerConfig = McpStdioServerConfig | McpHttpServerConfig;
