/**
 * Source of the `extensions/mcp/servers.json` schema (urn:ki:schemas:mcp.schema.json).
 *
 * The shared `mcpServers` fields come from ki-mcp's `config-schema`, the owner of that shape. This
 * file re-annotates some of them with ki's behavior (`${NAME}` and `!cmd` values, the session working
 * directory) while keeping ki-mcp's validation keywords, adds ki's fields
 * (`exposure`, `toolExposure`, `auth`, `autoEnableCodemode`), and assembles the
 * published document. ki's configuration types (`mcp-servers.ts`) derive from it. Runtime validation
 * stays in `mcp-servers.ts` and ki-mcp, which keep unknown fields for forward compatibility; the
 * published schema rejects them so editors flag mistyped keys. Known, intentional differences:
 *
 * - Cross-field rules stay prose in descriptions: `auth` requiring https except on loopback hosts.
 * - URL patterns approximate the runtime's WHATWG URL parser: they accept canonical spellings only
 *   (lowercase scheme, `//`, no whitespace), so `HTTPS://` or `http:host` are flagged though they
 *   load, and they do not catch every malformed URL (such as an out-of-range port) that the runtime
 *   rejects.
 * - An entry with both `url` and `command` is flagged, although the runtime connects it over HTTP
 *   and keeps `command` as an unknown field.
 * - Server names that differ only in `-` and `_` collide at load time, which a schema cannot see.
 */

import { mcpHttpServerProperties, mcpServerBaseProperties, mcpStdioServerProperties } from "@ki/ki-mcp/config-schema";
import {
	type Annotations,
	bool,
	lit,
	map,
	obj,
	opt,
	type Schema,
	type Static,
	str,
	union,
	unsafe,
} from "@ki/ki-schema";
import { MCP_EXPOSURES, type McpExposure } from "./mcp-servers.ts";

// A record over McpExposure, so a new exposure does not compile without its description.
const EXPOSURE_DESCRIPTIONS: Readonly<Record<McpExposure, string>> = {
	codemode: "Callable from codemode scripts, but not declared to the model (default).",
	deferred: "Not declared to the model until tool_search loads it; then called directly.",
	direct: "Declared to the model like a built-in tool.",
	hidden: "Registered but unreachable.",
};

function mcpExposure(options: Annotations<McpExposure>) {
	return union(
		MCP_EXPOSURES.map((exposure) => lit(exposure, { description: EXPOSURE_DESCRIPTIONS[exposure] })),
		options,
	);
}

const mcpExposureJson = mcpExposure({ description: "How tools reach the model." });

function toolExposureField() {
	return opt(
		map(mcpExposureJson, {
			description:
				"Exposure of single tools, overriding `exposure`. Keys are tool names as the server offers them, " +
				"or patterns where `*` matches any characters. An exact name wins over patterns; among patterns, " +
				'the first match wins. hidden removes tools, so "exposure": "hidden" with overrides for a few ' +
				"tools exposes only those.",
		}),
	);
}

/** A shared field of ki-mcp with ki's annotations; its validation keywords stay ki-mcp's. */
function annotated<T>(schema: Schema<T>, annotations: Annotations<T>): Schema<T> {
	return { ...schema, ...annotations };
}

function sharedServerFields() {
	return {
		...mcpServerBaseProperties,
		description: opt(
			annotated(mcpServerBaseProperties.description.schema, {
				description:
					"What the server offers, in a sentence. Lists the server in the system prompt, ranks its tools " +
					"in tool search, and is returned by codemode's describeNamespace().",
			}),
		),
		timeout: opt(
			annotated(mcpServerBaseProperties.timeout.schema, {
				default: 60,
				description: "Per-request timeout in seconds. Progress notifications from the server reset it.",
			}),
		),
		exposure: opt(mcpExposure({ description: "How the server's tools reach the model.", default: "codemode" })),
		toolExposure: toolExposureField(),
	};
}

const mcpStdioServerJson = obj(
	{
		...mcpStdioServerProperties,
		command: annotated(mcpStdioServerProperties.command, {
			description:
				"One executable, not a shell command string; its arguments go in args. A leading ~/ names the " +
				"home directory.",
		}),
		env: opt(
			annotated(mcpStdioServerProperties.env.schema, {
				description:
					"Added to the server's environment. Values may reference environment variables (${NAME}) or " +
					"run a command (!cmd).",
			}),
		),
		cwd: opt(
			annotated(mcpStdioServerProperties.cwd.schema, {
				description: "Relative paths resolve against the session working directory.",
			}),
		),
		...sharedServerFields(),
	},
	{ description: "A server started as a local program that speaks MCP over stdin and stdout." },
);

const mcpHttpServerJson = obj(
	{
		...mcpHttpServerProperties,
		headers: opt(
			annotated(mcpHttpServerProperties.headers.schema, {
				description:
					"Sent with every request. Values may reference environment variables (${NAME}) or run a " +
					"command (!cmd).",
			}),
		),
		auth: opt(
			obj(
				{ provider: str({ minLength: 1, description: "A provider name, as used with /login." }) },
				{
					description:
						"Send the credential of a ki provider. Requires an https url except on loopback hosts, " +
						"since the credential is sent to url.",
				},
			),
		),
		...sharedServerFields(),
	},
	{ description: "A server reached over streamable HTTP." },
);

const mcpServerEntryJson = union([mcpStdioServerJson, mcpHttpServerJson]);

// ki-schema has no builder for pattern-keyed records; the shape is asserted and pinned by the tests.
const mcpServersJson = unsafe<Record<string, Static<typeof mcpServerEntryJson>>>({
	type: "object",
	patternProperties: { "^[A-Za-z0-9_-]+$": mcpServerEntryJson },
	additionalProperties: false,
	description:
		"Servers by name. Names may contain only letters, digits, _, and -; names that differ only in - and _ " +
		"count as the same server.",
});

const mcpConfigJson = obj(
	{
		$schema: opt(str()),
		mcpServers: opt(mcpServersJson),
		autoEnableCodemode: opt(
			bool({
				default: true,
				description:
					"Activate the codemode tool when a server with codemode exposure connects.",
			}),
		),
	},
	{
		title: "Ki MCP Servers",
		description: "MCP server configuration for the ki coding agent (extensions/mcp/servers.json).",
	},
);

/** The schema's type of a stdio server entry; `mcp-servers.ts` narrows its exposures to validated values. */
export type McpStdioServerEntry = Static<typeof mcpStdioServerJson>;

/** The schema's type of an HTTP server entry; `mcp-servers.ts` narrows its exposures to validated values. */
export type McpHttpServerEntry = Static<typeof mcpHttpServerJson>;
