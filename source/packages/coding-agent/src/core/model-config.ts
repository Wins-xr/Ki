/** Immutable, credential-blind models.json snapshot. */

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import type { TLocalizedValidationError } from "typebox/error";
import { stripJsonComments } from "../utils/json.ts";
import { normalizePath } from "../utils/paths.ts";
import { stripBom } from "../utils/text.ts";
import {
	ModelCostSchema,
	ModelInputLimitsSchema,
	ModelInputModalitySchema,
	ModelPromptCacheSchema,
	PartialModelCostSchema,
	ProviderCompatSchema,
	ThinkingLevelMapSchema,
} from "./ki-ai-schemas.ts";

const SamplingParamsSchema = Type.Record(Type.String(), Type.Unknown());
const SamplingParamsByThinkingLevelSchema = Type.Object(
	{
		off: Type.Optional(SamplingParamsSchema),
		minimal: Type.Optional(SamplingParamsSchema),
		low: Type.Optional(SamplingParamsSchema),
		medium: Type.Optional(SamplingParamsSchema),
		high: Type.Optional(SamplingParamsSchema),
		xhigh: Type.Optional(SamplingParamsSchema),
		max: Type.Optional(SamplingParamsSchema),
	},
	{ description: "samplingParams per thinking level, merged over samplingParams." },
);

const SamplingParamsFieldSchema = Type.Record(Type.String(), Type.Unknown(), {
	description: "Fields merged into every request body. Applies only to OpenAI-compatible APIs.",
});
const HeadersSchema = Type.Record(Type.String(), Type.String(), {
	description: "Request headers. Values resolve like apiKey.",
});

/** Model fields shared by models entries and modelOverrides entries. Defaults apply only to models entries. */
const ModelFieldDescriptions = {
	name: "Display name, also matched by --model patterns.",
	reasoning: "Whether the model supports thinking.",
	contextWindow: "Context window in tokens.",
	maxTokens: "Maximum output tokens.",
} as const;

const ModelTypeSchema = Type.Union([Type.Literal("chat"), Type.Literal("image"), Type.Literal("video")], {
	description:
		'Model type. Omitted means "chat". Use "image" or "video" for generation models; their `api` names the protocol.',
});

const ModelOutputModalitySchema = Type.Union([Type.Literal("text"), Type.Literal("image")]);

const ModelDefinitionSchema = Type.Object({
	id: Type.String({ minLength: 1, description: "Model ID sent to the API." }),
	name: Type.Optional(Type.String({ minLength: 1, description: ModelFieldDescriptions.name })),
	type: Type.Optional(ModelTypeSchema),
	output: Type.Optional(
		Type.Array(ModelOutputModalitySchema, {
			description: 'Output modalities. Image models default to ["image"].',
		}),
	),
	api: Type.Optional(Type.String({ minLength: 1, description: "Overrides the provider api." })),
	baseUrl: Type.Optional(Type.String({ minLength: 1, description: "Overrides the provider baseUrl." })),
	reasoning: Type.Optional(Type.Boolean({ default: false, description: ModelFieldDescriptions.reasoning })),
	thinkingLevelMap: Type.Optional(ThinkingLevelMapSchema),
	input: Type.Optional(Type.Array(ModelInputModalitySchema, { default: ["text"] })),
	inputLimits: Type.Optional(ModelInputLimitsSchema),
	cost: Type.Optional(ModelCostSchema),
	promptCache: Type.Optional(ModelPromptCacheSchema),
	contextWindow: Type.Optional(
		Type.Number({ exclusiveMinimum: 0, default: 128000, description: ModelFieldDescriptions.contextWindow }),
	),
	maxTokens: Type.Optional(
		Type.Number({ exclusiveMinimum: 0, default: 16384, description: ModelFieldDescriptions.maxTokens }),
	),
	samplingParams: Type.Optional(SamplingParamsFieldSchema),
	samplingParamsByThinkingLevel: Type.Optional(SamplingParamsByThinkingLevelSchema),
	headers: Type.Optional(HeadersSchema),
	compat: Type.Optional(ProviderCompatSchema),
	/** Video models only: supported directions. Unset means both. */
	modes: Type.Optional(Type.Array(Type.Union([Type.Literal("t2v"), Type.Literal("i2v")]))),
	/** Video models only: pixel sizes the service accepts. */
	sizes: Type.Optional(Type.Array(Type.String())),
	/** Video models only: clip lengths in seconds the service accepts. */
	durations: Type.Optional(Type.Array(Type.Number())),
});

const ModelOverrideSchema = Type.Object({
	name: Type.Optional(Type.String({ minLength: 1, description: ModelFieldDescriptions.name })),
	reasoning: Type.Optional(Type.Boolean({ description: ModelFieldDescriptions.reasoning })),
	thinkingLevelMap: Type.Optional(ThinkingLevelMapSchema),
	input: Type.Optional(Type.Array(ModelInputModalitySchema)),
	inputLimits: Type.Optional(ModelInputLimitsSchema),
	cost: Type.Optional(PartialModelCostSchema),
	promptCache: Type.Optional(ModelPromptCacheSchema),
	contextWindow: Type.Optional(
		Type.Number({ exclusiveMinimum: 0, description: ModelFieldDescriptions.contextWindow }),
	),
	maxTokens: Type.Optional(Type.Number({ exclusiveMinimum: 0, description: ModelFieldDescriptions.maxTokens })),
	samplingParams: Type.Optional(SamplingParamsFieldSchema),
	samplingParamsByThinkingLevel: Type.Optional(SamplingParamsByThinkingLevelSchema),
	headers: Type.Optional(HeadersSchema),
	compat: Type.Optional(ProviderCompatSchema),
});

const ProviderConfigSchema = Type.Object({
	name: Type.Optional(Type.String({ minLength: 1, description: "Display name." })),
	baseUrl: Type.Optional(
		Type.String({ minLength: 1, description: "API base URL. Also applies to the provider's built-in models." }),
	),
	apiKey: Type.Optional(
		Type.String({
			minLength: 1,
			description: 'Literal key, "$NAME" environment interpolation, or "!command" output.',
		}),
	),
	api: Type.Optional(
		Type.String({
			minLength: 1,
			description:
				'API for the provider\'s models, such as "openai-completions", "openai-responses", "anthropic-messages", or "google-generative-ai".',
		}),
	),
	headers: Type.Optional(HeadersSchema),
	compat: Type.Optional(ProviderCompatSchema),
	authHeader: Type.Optional(
		Type.Boolean({ default: false, description: "Whether to send the resolved API key as Authorization: Bearer." }),
	),
	models: Type.Optional(Type.Array(ModelDefinitionSchema)),
	/**
	 * Promote discovered chat models whose id matches `pattern` into image-generation models.
	 * `/models` cannot report output modality, and image models are usually listed there as chat
	 * entries; this keeps a new upstream image model usable without editing `models.json`.
	 */
	autoImageModels: Type.Optional(
		Type.Object({
			pattern: Type.String({ minLength: 1, description: "Case-insensitive regular expression on the model id." }),
			api: Type.Optional(Type.String({ minLength: 1, description: 'Image api, e.g. "dashscope-images".' })),
			baseUrl: Type.Optional(
				Type.String({ minLength: 1, description: "Media endpoint root; defaults to the model baseUrl." }),
			),
			output: Type.Optional(Type.Array(ModelOutputModalitySchema, { default: ["image"] })),
		}),
	),
	/**
	 * Promote discovered chat models whose id matches `pattern` into video-generation models.
	 * `/models` cannot report output modality, and a catalog may list video models as chat entries;
	 * this keeps a new upstream video model usable without editing `models.json`.
	 */
	autoVideoModels: Type.Optional(
		Type.Object({
			pattern: Type.String({ minLength: 1, description: "Case-insensitive regular expression on the model id." }),
			api: Type.Optional(Type.String({ minLength: 1, description: 'Video api, e.g. "dashscope-async".' })),
			baseUrl: Type.Optional(
				Type.String({ minLength: 1, description: "Media endpoint root; defaults to the model baseUrl." }),
			),
			modes: Type.Optional(Type.Array(Type.Union([Type.Literal("t2v"), Type.Literal("i2v")]))),
			sizes: Type.Optional(Type.Array(Type.String())),
			durations: Type.Optional(Type.Array(Type.Number())),
		}),
	),
	modelOverrides: Type.Optional(Type.Record(Type.String(), ModelOverrideSchema)),
});

const PollSpecSchema = Type.Object({
	url: Type.String({ minLength: 1, description: "Poll URL; may contain {{taskId}}." }),
	taskIdPath: Type.String({ minLength: 1, description: "Response path holding the task id." }),
	statusPath: Type.String({ minLength: 1, description: "Response path holding the task status." }),
	done: Type.Array(Type.String(), { description: "Status values that mean the clip is ready." }),
	failed: Type.Optional(Type.Array(Type.String())),
	videoPath: Type.String({ minLength: 1, description: "Response path holding the finished video URL." }),
	intervalMs: Type.Optional(Type.Number()),
	timeoutMs: Type.Optional(Type.Number()),
});

/** A protocol described in `protocols.json`; see `core/media/declarative-protocol.ts`. */
const ProtocolSpecSchema = Type.Object({
	kind: Type.Union([Type.Literal("image"), Type.Literal("video")]),
	url: Type.String({ minLength: 1, description: "Request URL; may contain {{apiKey}}, {{model}}, {{prompt}}, …" }),
	method: Type.Optional(Type.String()),
	headers: Type.Optional(Type.Record(Type.String(), Type.String())),
	body: Type.Optional(Type.Unknown()),
	imagePath: Type.Optional(
		Type.String({ description: 'Response path, e.g. "output.choices[].message.content[].image".' }),
	),
	videoPath: Type.Optional(Type.String({ description: "Response path holding the video URL." })),
	poll: Type.Optional(PollSpecSchema),
});

export const ModelsConfigSchema = Type.Object({
	$schema: Type.Optional(Type.String()),
	providers: Type.Record(Type.String(), ProviderConfigSchema),
});

/** Standalone `protocols.json` next to `models.json`: `{ "protocols": { id: spec } }`. */
export const ProtocolsConfigSchema = Type.Object({
	$schema: Type.Optional(Type.String()),
	protocols: Type.Record(Type.String(), ProtocolSpecSchema),
});

const validateModelsConfig = Compile(ModelsConfigSchema);
const validateProtocolsConfig = Compile(ProtocolsConfigSchema);

export type ModelsJsonModel = Static<typeof ModelDefinitionSchema>;
export type ProtocolSpec = Static<typeof ProtocolSpecSchema>;
export type ModelsJsonModelOverride = Static<typeof ModelOverrideSchema>;
export type ModelsJsonProvider = Static<typeof ProviderConfigSchema>;

function formatValidationPath(error: TLocalizedValidationError): string {
	if (error.keyword === "required") {
		const requiredProperties = (error.params as { requiredProperties?: string[] }).requiredProperties;
		const requiredProperty = requiredProperties?.[0];
		if (requiredProperty) {
			const basePath = error.instancePath.replace(/^\//, "").replace(/\//g, ".");
			return basePath ? `${basePath}.${requiredProperty}` : requiredProperty;
		}
	}
	const path = error.instancePath.replace(/^\//, "").replace(/\//g, ".");
	return path || "root";
}

function deepFreeze<T>(value: T): T {
	if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
	for (const child of Object.values(value)) deepFreeze(child);
	return Object.freeze(value);
}

/** One immutable load of models.json (+ the sibling protocols.json). */
export class ModelConfig {
	private readonly providers: ReadonlyMap<string, ModelsJsonProvider>;
	private readonly protocols: Readonly<Record<string, ProtocolSpec>>;
	private readonly error: string | undefined;

	private constructor(
		providers: ReadonlyMap<string, ModelsJsonProvider>,
		protocols: Readonly<Record<string, ProtocolSpec>> = {},
		error?: string,
	) {
		this.providers = providers;
		this.protocols = protocols;
		this.error = error;
	}

	static async load(modelsJsonPath: string | undefined): Promise<ModelConfig> {
		if (!modelsJsonPath) return new ModelConfig(new Map());
		const path = normalizePath(modelsJsonPath);
		const protocolsPath = normalizePath(join(dirname(path), "protocols.json"));

		const protocolsFile = await loadProtocolsFile(protocolsPath);
		const providers = new Map<string, ModelsJsonProvider>();
		let modelsError: string | undefined;

		const modelsContent = await readTextFile(path);
		if (modelsContent.error !== undefined) {
			modelsError = modelsContent.error;
		} else if (modelsContent.content !== undefined) {
			const parsed = parseJsonFile(modelsContent.content, path, "models.json");
			if (typeof parsed === "string") {
				modelsError = parsed;
			} else if (!validateModelsConfig.Check(parsed)) {
				modelsError = invalidSchemaError(validateModelsConfig.Errors(parsed), path, "models.json");
			} else {
				const config = parsed as { providers: Record<string, ModelsJsonProvider> };
				for (const [providerId, provider] of Object.entries(config.providers)) {
					providers.set(providerId, deepFreeze(structuredClone(provider)));
				}
			}
		}

		const errors = [modelsError, protocolsFile.error].filter((value): value is string => value !== undefined);
		return new ModelConfig(
			providers,
			deepFreeze({ ...protocolsFile.protocols }),
			errors.length > 0 ? errors.join("\n\n") : undefined,
		);
	}

	getProvider(providerId: string): ModelsJsonProvider | undefined {
		return this.providers.get(providerId);
	}

	getProviderIds(): readonly string[] {
		return [...this.providers.keys()];
	}

	getProtocols(): Readonly<Record<string, ProtocolSpec>> {
		return this.protocols;
	}

	getError(): string | undefined {
		return this.error;
	}
}

type TextFileResult = { content: string; error?: undefined } | { content?: undefined; error?: string };

async function readTextFile(path: string, label = "models.json"): Promise<TextFileResult> {
	try {
		return { content: await readFile(path, "utf-8") };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		return { error: `Failed to load ${label}: ${error instanceof Error ? error.message : error}\n\nFile: ${path}` };
	}
}

/** Returns the parsed JSON, or an error message string. */
function parseJsonFile(content: string, path: string, label: string): unknown | string {
	try {
		return JSON.parse(stripJsonComments(stripBom(content)));
	} catch (error) {
		return `Failed to parse ${label}: ${error instanceof Error ? error.message : error}\n\nFile: ${path}`;
	}
}

function invalidSchemaError(errors: TLocalizedValidationError[], path: string, label: string): string {
	const details =
		errors.map((error) => `  - ${formatValidationPath(error)}: ${error.message}`).join("\n") ||
		"Unknown schema error";
	return `Invalid ${label} schema:\n${details}\n\nFile: ${path}`;
}

async function loadProtocolsFile(path: string): Promise<{ protocols: Record<string, ProtocolSpec>; error?: string }> {
	const file = await readTextFile(path, "protocols.json");
	if (file.error !== undefined) return { protocols: {}, error: file.error };
	if (file.content === undefined) return { protocols: {} };
	const parsed = parseJsonFile(file.content, path, "protocols.json");
	if (typeof parsed === "string") return { protocols: {}, error: parsed };
	if (!validateProtocolsConfig.Check(parsed)) {
		return {
			protocols: {},
			error: invalidSchemaError(validateProtocolsConfig.Errors(parsed), path, "protocols.json"),
		};
	}
	const config = parsed as { protocols: Record<string, ProtocolSpec> };
	return { protocols: config.protocols };
}
