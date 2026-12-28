import type { AssistantImages, ImageApi, ImageModel, ImagesContext, ImagesFunction, ImagesOptions } from "../types.ts";
import { formatProviderError, normalizeProviderError } from "../utils/error-body.ts";
import { sanitizeSurrogates } from "../utils/sanitize-unicode.ts";
import { failImage, inlineImage } from "./image-inline.ts";
import { isRecord, postJsonRequest } from "./json-request.ts";

/**
 * Image generation over the OpenAI-compatible `POST {baseUrl}/images/generations` endpoint.
 *
 * This is the widest-spread contract in practice: OpenAI itself, gateways (OneAPI, NewAPI), local
 * servers and most hosted proxies speak it, so one implementation covers many providers.
 *
 * Two provider habits are tolerated here:
 * - `response_format: "b64_json"` is honored by most servers but ignored by some, which answer with
 *   `url` instead. Both shapes are accepted.
 * - Pixel sizes are spelled `1024x1024` (with `x`); callers may pass DashScope's `1024*1024`.
 */
const GENERATION_PATH = "images/generations";

export const generateImages: ImagesFunction<ImagesOptions> = async (
	model: ImageModel<ImageApi>,
	context: ImagesContext,
	options?: ImagesOptions,
) => {
	const output: AssistantImages = {
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		stopReason: "stop",
		timestamp: Date.now(),
	};

	try {
		const url = new URL(GENERATION_PATH, `${model.baseUrl.replace(/\/+$/u, "")}/`);
		// Image generation is billed per completed image, so default to no automatic retries.
		const body = await postJsonRequest("OpenAI Image Generation", url, model, buildParams(model, context, options), {
			...options,
			maxRetries: options?.maxRetries ?? 0,
		});
		return await parseResponse(body, output, options);
	} catch (error) {
		output.stopReason = options?.signal?.aborted ? "aborted" : "error";
		output.errorMessage = formatProviderError(normalizeProviderError(error));
		return output;
	}
};

function buildParams(model: ImageModel<ImageApi>, context: ImagesContext, options?: ImagesOptions): unknown {
	const promptParts: string[] = [];
	for (const item of context.input) {
		if (item.type === "text") promptParts.push(sanitizeSurrogates(item.text));
	}
	const prompt = promptParts.join("\n\n").trim();
	if (!prompt) {
		throw new Error("Image generation request requires a text prompt");
	}
	return {
		model: model.id,
		prompt,
		n: 1,
		response_format: "b64_json",
		...(options?.size ? { size: normalizeSize(options.size) } : {}),
	};
}

/** `1328*1328` → `1328x1328`; anything else is passed through untouched. */
export function normalizeSize(size: string): string {
	return size.includes("*") ? size.replaceAll("*", "x") : size;
}

async function parseResponse(
	body: unknown,
	output: AssistantImages,
	options?: ImagesOptions,
): Promise<AssistantImages> {
	if (!isRecord(body)) return failImage(output, "Provider returned an unexpected response");

	const providerError = readError(body);
	if (providerError) return failImage(output, providerError);

	const usage = readUsage(body.usage);
	if (usage) output.usage = usage;

	const data = Array.isArray(body.data) ? body.data : [];
	const images: AssistantImages["output"] = [];
	for (const item of data) {
		if (!isRecord(item)) continue;
		const value =
			typeof item.b64_json === "string" && item.b64_json.length > 0
				? item.b64_json
				: typeof item.url === "string" && item.url.length > 0
					? item.url
					: undefined;
		if (!value) continue;
		const inline = await inlineImage(value, options);
		if (!inline) continue;
		// A declared media type wins over sniffing when the server sends a data URL.
		const declared = typeof item.media_type === "string" ? item.media_type.trim() : "";
		images.push(declared ? { ...inline, mimeType: declared } : inline);
	}

	if (images.length === 0) {
		return failImage(output, `Provider returned no images: ${JSON.stringify(body).slice(0, 500)}`);
	}
	output.output = images;
	return output;
}

function readError(body: Record<string, unknown>): string | undefined {
	if (isRecord(body.error)) {
		const code = typeof body.error.code === "string" ? body.error.code : "";
		const message = typeof body.error.message === "string" ? body.error.message : "";
		if (code || message) return [code, message].filter(Boolean).join(": ");
	}
	const code = typeof body.code === "string" ? body.code.trim() : "";
	const message = typeof body.message === "string" ? body.message.trim() : "";
	// Some servers put a plain message at the top level for a failed generation.
	if (!code && !message) return undefined;
	return [code, message].filter(Boolean).join(": ");
}

function readUsage(value: unknown): AssistantImages["usage"] | undefined {
	if (!isRecord(value)) return undefined;
	const num = (candidate: unknown) => (typeof candidate === "number" && Number.isFinite(candidate) ? candidate : 0);
	const input = num(value.input_tokens) || num(value.prompt_tokens);
	const output = num(value.output_tokens) || num(value.completion_tokens);
	const imageCount =
		num(
			value.output_tokens_details && isRecord(value.output_tokens_details)
				? value.output_tokens_details.image_tokens
				: 0,
		) || 0;
	if (input === 0 && output === 0) return undefined;
	return {
		input,
		output,
		cacheRead: 0,
		cacheWrite: 0,
		...(imageCount > 0 ? { imageOutput: imageCount } : {}),
		totalTokens: input + output,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}
