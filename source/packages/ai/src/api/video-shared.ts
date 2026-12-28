import type { AssistantVideo, VideoApi, VideoModel, VideosContext, VideosOptions } from "../types.ts";
import { sanitizeSurrogates } from "../utils/sanitize-unicode.ts";

/** Shared helpers for the video protocols. */

export function createVideoResult(model: VideoModel<VideoApi>): AssistantVideo {
	return {
		api: model.api,
		provider: model.provider,
		model: model.id,
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

export function failVideo(output: AssistantVideo, message: string): AssistantVideo {
	output.stopReason = "error";
	output.errorMessage = message;
	return output;
}

/** The prompt text, with every image input ignored. Services take the source image separately. */
export function readPrompt(context: VideosContext): string {
	const parts: string[] = [];
	for (const item of context.input) {
		if (item.type === "text") parts.push(sanitizeSurrogates(item.text));
	}
	return parts.join("\n\n").trim();
}

/** The first image input as a data URL, for image-to-video requests. */
export function readInputImage(context: VideosContext): string | undefined {
	for (const item of context.input) {
		if (item.type === "image") return `data:${item.mimeType};base64,${item.data}`;
	}
	return undefined;
}

/** A service that picks the model itself must not receive a model field. */
export function wantsAutoModel(model: VideoModel<VideoApi>, options?: VideosOptions): boolean {
	return options?.autoModel === true || model.id === "auto";
}

export function parseJson(text: string): unknown {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
}

export function readString(value: unknown, path: string[]): string | undefined {
	let current: unknown = value;
	for (const key of path) {
		if (typeof current !== "object" || current === null) return undefined;
		current = (current as Record<string, unknown>)[key];
	}
	return typeof current === "string" && current.length > 0 ? current : undefined;
}

export function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) throw new Error("aborted");
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(new Error("aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export const DEFAULT_POLL_INTERVAL_MS = 5_000;
export const DEFAULT_TIMEOUT_MS = 15 * 60_000;
