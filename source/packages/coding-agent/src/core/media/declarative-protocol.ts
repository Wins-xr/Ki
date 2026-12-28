/**
 * Declarative media protocols.
 *
 * Protocols are declared in `protocols.json` instead of requiring an implementation in source:
 * the URL, the request body template and where the answer lives in the response. One declaration
 * registers an image or video api under its own id, so a new service needs only configuration.
 *
 * Templates: any string in `body` / `headers` may contain `{{name}}`, where name is one of
 * `apiKey`, `model`, `prompt`, `size`, `duration`, `imageUrl`, `taskId`.
 *
 * Response paths: dot-separated keys; a segment ending in `[]` iterates an array, for example
 * `output.choices[].message.content[].image` collects every `image` field.
 */

import type {
	AssistantImages,
	AssistantVideo,
	ImageApi,
	ImageModel,
	ImagesContext,
	ImagesOptions,
	VideoApi,
	VideoModel,
	VideosContext,
	VideosOptions,
} from "@ki/ki-ai";
import { registerImagesApiProvider, registerVideosApiProvider } from "@ki/ki-ai/compat";
import { detectSupportedImageMimeType } from "../../utils/mime.ts";
import { sleep } from "../../utils/sleep.ts";
import type { ProtocolSpec } from "../model-config.ts";

type TemplateVars = Record<string, string | number | undefined>;

/** Replace `{{name}}` in every string of a JSON value. */
const WHOLE_PLACEHOLDER = /^\{\{\s*(\w+)\s*\}\}$/u;

/** True when the value is a single `{{name}}` whose variable has no value. */
function isUnresolvedPlaceholder(value: unknown, vars: TemplateVars): boolean {
	if (typeof value !== "string") return false;
	const match = WHOLE_PLACEHOLDER.exec(value);
	return match !== null && vars[match[1] ?? ""] === undefined;
}

/**
 * Replace `{{name}}` in every string of a JSON value. A field whose whole value is a placeholder
 * for an absent variable (such as `{{imageUrl}}` on a text-to-video request) is dropped, so the
 * service never receives the literal placeholder.
 */
export function renderTemplate(value: unknown, vars: TemplateVars): unknown {
	if (typeof value === "string") {
		return value.replace(/\{\{\s*(\w+)\s*\}\}/gu, (match, name: string) => {
			const replacement = vars[name];
			return replacement === undefined ? match : String(replacement);
		});
	}
	if (Array.isArray(value)) {
		return value.filter((item) => !isUnresolvedPlaceholder(item, vars)).map((item) => renderTemplate(item, vars));
	}
	if (value !== null && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
			if (isUnresolvedPlaceholder(item, vars)) continue;
			out[key] = renderTemplate(item, vars);
		}
		return out;
	}
	return value;
}

/** Every value a response path points at. `a.b[].c` yields each `c` inside `b`'s array. */
export function readPath(root: unknown, path: string): unknown[] {
	const segments = path
		.split(".")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
	let current: unknown[] = [root];
	for (const segment of segments) {
		const isArray = segment.endsWith("[]");
		const key = isArray ? segment.slice(0, -2) : segment;
		const next: unknown[] = [];
		for (const node of current) {
			if (node === null || typeof node !== "object") continue;
			const value = (node as Record<string, unknown>)[key];
			if (isArray) {
				if (Array.isArray(value)) next.push(...value);
			} else if (value !== undefined) {
				next.push(value);
			}
		}
		current = next;
	}
	return current;
}

function readString(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readError(json: unknown, fallback: string): string {
	if (json !== null && typeof json === "object") {
		const record = json as Record<string, unknown>;
		const error = record.error;
		if (error !== null && typeof error === "object") {
			const message = readString((error as Record<string, unknown>).message);
			if (message) return message;
		}
		const message = readString(record.message);
		if (message) return message;
	}
	return fallback;
}

async function toInlineImage(
	value: string,
	run: typeof fetch,
	signal?: AbortSignal,
): Promise<AssistantImages["output"][number] | undefined> {
	const dataUrl = /^data:([^;,]+);base64,(.+)$/u.exec(value);
	if (dataUrl?.[1] && dataUrl[2]) return { type: "image", mimeType: dataUrl[1], data: dataUrl[2] };
	if (/^https?:\/\//iu.test(value)) {
		const response = await run(value, { signal: signal ?? AbortSignal.timeout(120_000) });
		if (!response.ok) throw new Error(`Downloading the generated image failed: ${response.status}`);
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.length === 0) return undefined;
		return {
			type: "image",
			mimeType: detectSupportedImageMimeType(bytes) ?? "image/png",
			data: Buffer.from(bytes).toString("base64"),
		};
	}
	return { type: "image", mimeType: "image/png", data: value };
}

function promptOf(context: {
	input: readonly ({ type: string; text?: string } | { type: "image"; data: string; mimeType: string })[];
}): string {
	const parts: string[] = [];
	for (const item of context.input) {
		if (item.type === "text" && typeof item.text === "string") parts.push(item.text);
	}
	return parts.join("\n\n").trim();
}

function imageOf(context: ImagesContext | VideosContext): string | undefined {
	for (const item of context.input) {
		if (item.type === "image") return `data:${item.mimeType};base64,${item.data}`;
	}
	return undefined;
}

function requestHeaders(
	spec: ProtocolSpec,
	vars: TemplateVars,
	defaultHeaders: Record<string, string>,
): Record<string, string> {
	const headers: Record<string, string> = { ...defaultHeaders };
	for (const [key, value] of Object.entries(spec.headers ?? {})) {
		const rendered = renderTemplate(value, vars);
		headers[key] = String(rendered);
	}
	return headers;
}

function makeImageHandler(spec: ProtocolSpec) {
	return async (
		model: ImageModel<ImageApi>,
		context: ImagesContext,
		options?: ImagesOptions,
	): Promise<AssistantImages> => {
		const output: AssistantImages = {
			api: model.api,
			provider: model.provider,
			model: model.id,
			output: [],
			stopReason: "stop",
			timestamp: Date.now(),
		};
		try {
			const run = options?.fetch ?? globalThis.fetch;
			const prompt = promptOf(context);
			if (!prompt) throw new Error("Image generation request requires a text prompt");
			const vars: TemplateVars = {
				apiKey: options?.apiKey,
				model: model.id,
				prompt,
				size: options?.size,
				imageUrl: imageOf(context),
			};
			const url = String(renderTemplate(spec.url, vars));
			const body = renderTemplate(spec.body ?? { model: "{{model}}", prompt: "{{prompt}}" }, vars);
			const response = await run(url, {
				method: spec.method ?? "POST",
				headers: requestHeaders(spec, vars, { "content-type": "application/json" }),
				body: JSON.stringify(body),
				signal: options?.signal,
			});
			const text = await response.text();
			if (!response.ok) throw new Error(`${response.status}: ${readError(safeJson(text), text.slice(0, 300))}`);
			const json = safeJson(text);
			const values = readPath(json, spec.imagePath ?? "data[].b64_json");
			const images: AssistantImages["output"] = [];
			for (const value of values) {
				const raw = readString(value);
				if (!raw) continue;
				const inline = await toInlineImage(raw, run, options?.signal);
				if (inline) images.push(inline);
			}
			if (images.length === 0)
				throw new Error(`No images at "${spec.imagePath ?? "data[].b64_json"}" in the response`);
			output.output = images;
			return output;
		} catch (error) {
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = error instanceof Error ? error.message : String(error);
			return output;
		}
	};
}

function makeVideoHandler(spec: ProtocolSpec) {
	return async (
		model: VideoModel<VideoApi>,
		context: VideosContext,
		options?: VideosOptions,
	): Promise<AssistantVideo> => {
		const output: AssistantVideo = {
			api: model.api,
			provider: model.provider,
			model: model.id,
			stopReason: "stop",
			timestamp: Date.now(),
		};
		try {
			const run = options?.fetch ?? globalThis.fetch;
			const prompt = promptOf(context);
			if (!prompt) throw new Error("Video generation request requires a text prompt");
			const vars: TemplateVars = {
				apiKey: options?.apiKey,
				model: model.id,
				prompt,
				size: options?.size,
				duration: options?.durationSeconds,
				imageUrl: imageOf(context),
			};
			const url = String(renderTemplate(spec.url, vars));
			const body = renderTemplate(spec.body ?? { model: "{{model}}", prompt: "{{prompt}}" }, vars);
			const response = await run(url, {
				method: spec.method ?? "POST",
				headers: requestHeaders(spec, vars, { "content-type": "application/json" }),
				body: JSON.stringify(body),
				signal: options?.signal,
			});
			const text = await response.text();
			if (!response.ok) throw new Error(`${response.status}: ${readError(safeJson(text), text.slice(0, 300))}`);
			const submitted = safeJson(text);

			if (!spec.poll) {
				const videoUrl = readString(readPath(submitted, spec.videoPath ?? "video_url")[0]);
				if (!videoUrl) throw new Error(`No video at "${spec.videoPath ?? "video_url"}" in the response`);
				output.videoUrl = videoUrl;
				return output;
			}

			const poll = spec.poll;
			const taskId = readString(readPath(submitted, poll.taskIdPath)[0]);
			if (!taskId) throw new Error(`No task id at "${poll.taskIdPath}" in the response`);

			const intervalMs = poll.intervalMs ?? 5_000;
			const deadline = Date.now() + (poll.timeoutMs ?? 15 * 60_000);
			while (Date.now() < deadline) {
				await sleep(intervalMs, options?.signal);
				const pollUrl = String(renderTemplate(poll.url, { ...vars, taskId }));
				const pollResponse = await run(pollUrl, {
					headers: requestHeaders(spec, { ...vars, taskId }, {}),
					signal: options?.signal,
				});
				const pollText = await pollResponse.text();
				if (!pollResponse.ok) throw new Error(`poll ${pollResponse.status}: ${pollText.slice(0, 300)}`);
				const polled = safeJson(pollText);
				const status = readString(readPath(polled, poll.statusPath)[0]) ?? "unknown";
				if (poll.done.includes(status)) {
					const videoUrl = readString(readPath(polled, poll.videoPath)[0]);
					if (!videoUrl) throw new Error(`No video at "${poll.videoPath}" after status ${status}`);
					output.videoUrl = videoUrl;
					return output;
				}
				if (poll.failed?.includes(status)) {
					throw new Error(`task ${taskId} ended as ${status}: ${readError(polled, status)}`);
				}
			}
			throw new Error(`task ${taskId} did not finish within ${Math.round((poll.timeoutMs ?? 15 * 60_000) / 1000)}s`);
		} catch (error) {
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = error instanceof Error ? error.message : String(error);
			return output;
		}
	};
}

function safeJson(text: string): unknown {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
}

/**
 * Register every declarative protocol declared in `protocols.json`. Registering the same id twice
 * replaces the handler, so a reload picks up edits.
 */
export function registerDeclarativeProtocols(specs: Readonly<Record<string, ProtocolSpec>>): void {
	for (const [api, spec] of Object.entries(specs)) {
		if (spec.kind === "image") {
			registerImagesApiProvider({ api, generateImages: makeImageHandler(spec) });
		} else {
			registerVideosApiProvider({ api, generateVideo: makeVideoHandler(spec) });
		}
	}
}
