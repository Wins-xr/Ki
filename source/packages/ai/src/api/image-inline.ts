import type { AssistantImages, ImagesOptions } from "../types.ts";

/** One generated image, inlined for the caller. */
export type InlineImage = { type: "image"; mimeType: string; data: string };

/**
 * Turn whatever an image API handed back — a data URL, a remote URL or a bare base64 payload —
 * into an inline image block.
 *
 * Generation endpoints commonly return short-lived object-storage URLs, so downloading here keeps
 * callers from depending on the provider's retention window.
 */
export async function inlineImage(value: string, options?: ImagesOptions): Promise<InlineImage | undefined> {
	const dataUrl = /^data:([^;,]+);base64,(.+)$/u.exec(value);
	if (dataUrl?.[1] && dataUrl[2]) {
		return { type: "image", mimeType: dataUrl[1], data: dataUrl[2] };
	}
	if (/^https?:\/\//iu.test(value)) {
		return downloadImage(value, options);
	}
	// Bare base64 payload: fall back to PNG rather than dropping the result.
	return { type: "image", mimeType: "image/png", data: value };
}

async function downloadImage(url: string, options?: ImagesOptions): Promise<InlineImage | undefined> {
	const requestFetch = options?.fetch ?? globalThis.fetch;
	const timeoutMs = options?.timeoutMs ?? 120_000;
	const response = await requestFetch(url, {
		signal: options?.signal
			? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
			: AbortSignal.timeout(timeoutMs),
	});
	if (!response.ok) {
		throw new Error(`Downloading the generated image failed: ${response.status}`);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (bytes.length === 0) return undefined;
	return { type: "image", mimeType: sniffImageMimeType(bytes), data: toBase64(bytes) };
}

export function toBase64(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString("base64");
}

export function sniffImageMimeType(bytes: Uint8Array): string {
	if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
		return "image/png";
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
	if (
		bytes.length >= 12 &&
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	) {
		return "image/webp";
	}
	if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
		return "image/gif";
	}
	return "image/png";
}

/** Mark a result as failed with a message the caller can surface. */
export function failImage(output: AssistantImages, message: string): AssistantImages {
	output.stopReason = "error";
	output.errorMessage = message;
	return output;
}
