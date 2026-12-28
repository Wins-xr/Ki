import type { AssistantVideo, VideoApi, VideoModel, VideosContext, VideosOptions } from "@ki/ki-ai";
import { mkdir, writeFile } from "fs/promises";
import { join, relative, resolve } from "path";
import { type Static, Type } from "typebox";
import type { ToolDefinition } from "../extensions/types.ts";
import type { MediaModelRef } from "../settings-schema.ts";

const generateVideoSchema = Type.Object({
	prompt: Type.String({ description: "What happens in the video. Describe motion, subject and camera." }),
	image_path: Type.Optional(
		Type.String({
			description: "Local image path for image-to-video models; converted to a data URL before upload.",
		}),
	),
	size: Type.Optional(Type.String({ description: 'Pixel size as "width*height", e.g. "1280*720".' })),
	duration: Type.Optional(Type.Number({ description: "Clip length in seconds." })),
	filename: Type.Optional(Type.String({ description: "Optional base name for the saved file, without extension." })),
});

export type GenerateVideoInput = Static<typeof generateVideoSchema>;

export interface GenerateVideoDetails {
	path?: string;
	model?: string;
	provider?: string;
	error?: string;
}

export interface GenerateVideoDeps {
	getSelectedModel(): MediaModelRef | undefined;
	/** Resolve a video model from the catalog, so its api and limits come from the declaration. */
	getModel(provider: string, id: string): VideoModel<VideoApi> | undefined;
	/** Run the model's protocol through the model runtime, which resolves provider auth. */
	generateVideo(model: VideoModel<VideoApi>, context: VideosContext, options?: VideosOptions): Promise<AssistantVideo>;
	outputDir(): string;
	/** Read a local file as a data URL; used for image-to-video input. */
	readFileAsDataUrl(path: string): Promise<string | undefined>;
}

export const generateVideoToolSystemPromptContribution = {
	snippet: "Generate a video and save it to the session",
	guidelines: [
		"Use generate_video when the user asks for a video, animation or moving clip.",
		"Video generation takes minutes; report that it is running instead of implying instant output.",
		"If generate_video reports that no video model is selected, tell the user to pick one in /model under the Video tab.",
	],
} as const;

export function createGenerateVideoToolDefinition(
	cwd: string,
	deps: GenerateVideoDeps,
): ToolDefinition<typeof generateVideoSchema, GenerateVideoDetails> {
	return {
		name: "generate_video",
		label: "generate_video",
		promptSnippet: generateVideoToolSystemPromptContribution.snippet,
		promptGuidelines: [...generateVideoToolSystemPromptContribution.guidelines],
		description:
			"Generate a short video from a text prompt (or one source image) with the user's selected video model. Submits an async task, waits for it, saves the mp4 into the session directory and returns its path.",
		parameters: generateVideoSchema,
		async execute(_toolCallId, params, signal) {
			const selected = deps.getSelectedModel();
			if (!selected) {
				return {
					content: [
						{
							type: "text",
							text: "No video model is selected. Open /model, switch to the Video tab and pick one.",
						},
					],
					details: { error: "no_video_model" },
				};
			}

			const model = deps.getModel(selected.provider, selected.id);
			if (!model) {
				return {
					content: [
						{
							type: "text",
							text: `Video model ${selected.provider}/${selected.id} is not in the catalog any more. Pick another one in /model (Video tab).`,
						},
					],
					details: { error: "video_model_unavailable", provider: selected.provider, model: selected.id },
				};
			}

			const mode = params.image_path ? "i2v" : "t2v";
			const modes = model.modes ?? ["t2v", "i2v"];
			if (!modes.includes(mode)) {
				return {
					content: [
						{
							type: "text",
							text: `${model.provider}/${model.id} supports ${modes.join("/")} only, but ${mode} was requested.`,
						},
					],
					details: { error: "unsupported_mode", model: model.id, provider: model.provider },
				};
			}

			const prompt = params.prompt.trim();
			if (!prompt) {
				return {
					content: [{ type: "text", text: "generate_video needs a non-empty prompt." }],
					details: { error: "empty_prompt" },
				};
			}

			const input: VideosContext["input"] = [{ type: "text", text: prompt }];
			if (params.image_path) {
				const dataUrl = await deps.readFileAsDataUrl(params.image_path);
				if (!dataUrl) {
					return {
						content: [{ type: "text", text: `Could not read ${params.image_path} as an image.` }],
						details: { error: "unreadable_image", path: params.image_path },
					};
				}
				const match = /^data:([^;,]+);base64,(.+)$/u.exec(dataUrl);
				if (match?.[1] && match[2]) input.push({ type: "image", mimeType: match[1], data: match[2] });
			}

			const result = await deps.generateVideo(
				model,
				{ input },
				{
					...(signal ? { signal } : {}),
					...(params.size ? { size: params.size } : {}),
					...(params.duration ? { durationSeconds: params.duration } : {}),
				},
			);

			if (result.stopReason === "error") {
				return {
					content: [
						{
							type: "text",
							text: `Video generation failed with ${model.provider}/${model.id}: ${result.errorMessage ?? "unknown error"}`,
						},
					],
					details: { error: "generation_failed", model: model.id, provider: model.provider },
				};
			}

			let bytes: Uint8Array | undefined;
			if (result.video) {
				bytes = Buffer.from(result.video.data, "base64");
			} else if (result.videoUrl) {
				try {
					const response = await fetch(result.videoUrl, { signal: signal ?? AbortSignal.timeout(300_000) });
					if (!response.ok) throw new Error(`${response.status}`);
					bytes = new Uint8Array(await response.arrayBuffer());
				} catch (error) {
					return {
						content: [
							{
								type: "text",
								text: `Video finished but downloading it failed (${error instanceof Error ? error.message : String(error)}). Temporary URL: ${result.videoUrl}`,
							},
						],
						details: { error: "download_failed" },
					};
				}
			}
			if (!bytes || bytes.length === 0) {
				return {
					content: [{ type: "text", text: "Video generation returned no data." }],
					details: { error: "no_video_data" },
				};
			}

			const directory = resolve(deps.outputDir());
			await mkdir(directory, { recursive: true });
			const base = sanitizeBaseName(params.filename ?? `video-${Date.now()}`);
			const filePath = join(directory, `${base}.mp4`);
			await writeFile(filePath, bytes);

			const rel = relative(cwd, filePath);
			const shown = rel.startsWith("..") ? filePath : rel;
			return {
				content: [
					{
						type: "text",
						text: `Generated with ${model.provider}/${model.id} → ${shown} (${Math.round(bytes.length / 1024)} KB)`,
					},
				],
				details: { path: shown, model: model.id, provider: model.provider },
			};
		},
	};
}

function sanitizeBaseName(name: string): string {
	const cleaned = name
		.replace(/[^\p{L}\p{N}._-]+/gu, "-")
		.replace(/^[-.]+|[-.]+$/gu, "")
		.slice(0, 60);
	return cleaned || "video";
}
