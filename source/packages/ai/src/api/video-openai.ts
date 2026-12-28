import type { AssistantVideo, VideoApi, VideoModel, VideosContext, VideosFunction, VideosOptions } from "../types.ts";
import { formatProviderError, normalizeProviderError } from "../utils/error-body.ts";
import {
	createVideoResult,
	DEFAULT_POLL_INTERVAL_MS,
	DEFAULT_TIMEOUT_MS,
	errorMessage,
	failVideo,
	parseJson,
	readInputImage,
	readPrompt,
	readString,
	sleep,
	wantsAutoModel,
	withTimeout,
} from "./video-shared.ts";

/**
 * The OpenAI-shaped video API: `POST {baseUrl}/videos` starts a job, `GET {baseUrl}/videos/{id}`
 * reports progress, and the clip comes either as a URL on the job or from
 * `GET {baseUrl}/videos/{id}/content`. Field names are read defensively.
 */
const VIDEOS_PATH = "videos";

export const generateVideo: VideosFunction<VideosOptions> = async (
	model: VideoModel<VideoApi>,
	context: VideosContext,
	options?: VideosOptions,
) => {
	const output = createVideoResult(model);
	try {
		const base = model.baseUrl.replace(/\/+$/u, "");
		if (!base) return failVideo(output, "Video model has no baseUrl");
		const run = options?.fetch ?? globalThis.fetch;
		const pollIntervalMs =
			typeof options?.metadata?.pollIntervalMs === "number"
				? options.metadata.pollIntervalMs
				: DEFAULT_POLL_INTERVAL_MS;
		const timeoutMs =
			typeof options?.metadata?.timeoutMs === "number" ? options.metadata.timeoutMs : DEFAULT_TIMEOUT_MS;

		const prompt = readPrompt(context);
		if (!prompt) return failVideo(output, "Video generation request requires a text prompt");
		const imageUrl = readInputImage(context);

		const submitBody: Record<string, unknown> = {
			...(wantsAutoModel(model, options) ? {} : { model: model.id }),
			prompt,
			...(options?.size ? { size: options.size } : {}),
			...(options?.durationSeconds ? { seconds: String(options.durationSeconds) } : {}),
			...(imageUrl ? { input_reference: imageUrl } : {}),
		};

		let response: Response;
		try {
			response = await run(`${base}/${VIDEOS_PATH}`, {
				method: "POST",
				headers: { authorization: `Bearer ${options?.apiKey ?? ""}`, "content-type": "application/json" },
				body: JSON.stringify(submitBody),
				signal: withTimeout(options?.signal, 120_000),
			});
		} catch (error) {
			return failVideo(output, `Video submit failed: ${errorMessage(error)}`);
		}

		const submitText = await response.text();
		if (!response.ok) {
			return failVideo(output, `Video submit returned ${response.status}: ${submitText.slice(0, 500)}`);
		}
		const jobId = readString(parseJson(submitText), ["id"]);
		if (!jobId) return failVideo(output, `Video submit returned no job id: ${submitText.slice(0, 500)}`);
		output.responseId = jobId;

		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			await sleep(pollIntervalMs, options?.signal);
			let poll: Response;
			try {
				poll = await run(`${base}/${VIDEOS_PATH}/${encodeURIComponent(jobId)}`, {
					headers: { authorization: `Bearer ${options?.apiKey ?? ""}` },
					signal: withTimeout(options?.signal, 60_000),
				});
			} catch (error) {
				return failVideo(output, `Video poll failed: ${errorMessage(error)}`);
			}
			const pollText = await poll.text();
			if (!poll.ok) return failVideo(output, `Video poll returned ${poll.status}: ${pollText.slice(0, 500)}`);
			const job = parseJson(pollText);
			const status = readString(job, ["status"]) ?? "unknown";
			if (status === "completed" || status === "succeeded") {
				// Prefer an inline URL when the service provides one; otherwise pull the content endpoint.
				const url = readString(job, ["url"]) ?? readString(job, ["output", "url"]);
				if (url) {
					output.videoUrl = url;
					return output;
				}
				return await downloadContent(output, base, jobId, options, run);
			}
			if (status === "failed" || status === "canceled" || status === "cancelled") {
				const detail = readString(job, ["error", "message"]) ?? readString(job, ["error"]) ?? status;
				return failVideo(output, `Video job ${jobId} ended as ${status}: ${detail}`);
			}
		}
		return failVideo(output, `Video job ${jobId} did not finish within ${Math.round(timeoutMs / 1000)}s`);
	} catch (error) {
		output.stopReason = options?.signal?.aborted ? "aborted" : "error";
		output.errorMessage = formatProviderError(normalizeProviderError(error));
		return output;
	}
};

async function downloadContent(
	output: AssistantVideo,
	base: string,
	jobId: string,
	options: VideosOptions | undefined,
	run: typeof globalThis.fetch,
): Promise<AssistantVideo> {
	let response: Response;
	try {
		response = await run(`${base}/${VIDEOS_PATH}/${encodeURIComponent(jobId)}/content`, {
			headers: { authorization: `Bearer ${options?.apiKey ?? ""}` },
			signal: withTimeout(options?.signal, 300_000),
		});
	} catch (error) {
		return failVideo(output, `Video download failed: ${errorMessage(error)}`);
	}
	if (!response.ok) return failVideo(output, `Video download returned ${response.status}`);
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (bytes.length === 0) return failVideo(output, "Video download returned no data");
	output.video = { data: Buffer.from(bytes).toString("base64"), mimeType: "video/mp4" };
	return output;
}
