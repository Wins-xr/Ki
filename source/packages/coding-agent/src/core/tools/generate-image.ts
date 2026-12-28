import type { AssistantImages, ImageApi, ImageContent, ImageModel, ImagesContext, ImagesOptions } from "@ki/ki-ai";
import { mkdir, writeFile } from "fs/promises";
import { join, relative, resolve } from "path";
import { type Static, Type } from "typebox";
import type { ToolDefinition } from "../extensions/types.ts";
import type { MediaModelRef } from "../settings-schema.ts";

const generateImageSchema = Type.Object({
	prompt: Type.String({ description: "What to draw. Be specific about subject, style, lighting and composition." }),
	size: Type.Optional(
		Type.String({
			description: 'Pixel size as "width*height", e.g. "1328*1328", "1664*928" (landscape), "928*1664" (portrait).',
		}),
	),
	filename: Type.Optional(Type.String({ description: "Optional base name for the saved file, without extension." })),
});

export type GenerateImageInput = Static<typeof generateImageSchema>;

export interface GenerateImageDetails {
	path?: string;
	model?: string;
	provider?: string;
	error?: string;
}

/** The slice of the model runtime the media tools need. */
export interface MediaModelRuntime {
	getModelOfType(type: "image", provider: string, id: string): ImageModel<ImageApi> | undefined;
	generateImages(
		model: ImageModel<ImageApi>,
		context: ImagesContext,
		options?: ImagesOptions,
	): Promise<AssistantImages>;
}

export interface GenerateImageDeps {
	/** Model chosen in the picker (`/model` → Image tab), if any. */
	getSelectedModel(): MediaModelRef | undefined;
	modelRuntime: MediaModelRuntime;
	/** Session directory that receives generated files. Created on demand. */
	outputDir(): string;
	/** "provider/id" of every image model the catalog currently offers, for the empty-selection hint. */
	availableModels(): string[];
}

export const generateImageToolSystemPromptContribution = {
	snippet: "Generate an image and save it to the session",
	guidelines: [
		"Use generate_image whenever the user asks for a picture, illustration, icon, diagram or any visual output.",
		"Never answer an image request with a text description; call generate_image instead.",
		"If generate_image reports that no image model is selected, tell the user to pick one in /model under the Image tab.",
	],
} as const;

export function createGenerateImageToolDefinition(
	cwd: string,
	deps: GenerateImageDeps,
): ToolDefinition<typeof generateImageSchema, GenerateImageDetails> {
	return {
		name: "generate_image",
		label: "generate_image",
		promptSnippet: generateImageToolSystemPromptContribution.snippet,
		promptGuidelines: [...generateImageToolSystemPromptContribution.guidelines],
		description:
			"Generate an image from a text prompt with the user's selected image model and save it into the session directory. Returns the saved path and the image itself.",
		parameters: generateImageSchema,
		async execute(_toolCallId, params, signal) {
			const selected = deps.getSelectedModel();
			if (!selected) {
				const available = deps.availableModels();
				const hint =
					available.length > 0
						? `Available image models: ${available.slice(0, 20).join(", ")}${available.length > 20 ? ", …" : ""}.`
						: "No image model is registered at all: configure an image provider first.";
				return {
					content: [
						{
							type: "text",
							text: `No image model is selected. Open /model, switch to the Image tab and pick one. ${hint}`,
						},
					],
					details: { error: "no_image_model" },
				};
			}

			const model = deps.modelRuntime.getModelOfType("image", selected.provider, selected.id);
			if (!model) {
				return {
					content: [
						{
							type: "text",
							text: `Image model ${selected.provider}/${selected.id} is not available. Pick another one in /model (Image tab).`,
						},
					],
					details: { error: "image_model_unavailable", provider: selected.provider, model: selected.id },
				};
			}

			const prompt = params.prompt.trim();
			if (!prompt) {
				return {
					content: [{ type: "text", text: "generate_image needs a non-empty prompt." }],
					details: { error: "empty_prompt" },
				};
			}

			const result = await deps.modelRuntime.generateImages(
				model,
				{ input: [{ type: "text", text: prompt }] },
				{ signal, ...(params.size ? { size: params.size } : {}) },
			);

			if (result.stopReason === "error" || result.output.length === 0) {
				return {
					content: [
						{
							type: "text",
							text: `Image generation failed with ${selected.provider}/${selected.id}: ${result.errorMessage ?? "provider returned no images"}`,
						},
					],
					details: { error: "generation_failed", provider: selected.provider, model: selected.id },
				};
			}

			const directory = resolve(deps.outputDir());
			await mkdir(directory, { recursive: true });

			const content: (ImageContent | { type: "text"; text: string })[] = [];
			const saved: string[] = [];
			let index = 0;
			for (const block of result.output) {
				if (block.type !== "image") {
					if (block.type === "text" && block.text.trim()) content.push({ type: "text", text: block.text });
					continue;
				}
				const extension = extensionForMimeType(block.mimeType);
				const base = sanitizeBaseName(params.filename ?? slugFromPrompt(prompt));
				const suffix = result.output.filter((item) => item.type === "image").length > 1 ? `-${++index}` : "";
				const filePath = join(directory, `${base}${suffix}.${extension}`);
				await writeFile(filePath, Buffer.from(block.data, "base64"));
				saved.push(filePath);
				content.push(block);
			}

			if (saved.length === 0) {
				return {
					content: [{ type: "text", text: "Image generation returned no usable image data." }],
					details: { error: "no_image_data" },
				};
			}

			const shown = saved.map((file) => {
				const rel = relative(cwd, file);
				return rel.startsWith("..") ? file : rel;
			});
			return {
				content: [
					{
						type: "text",
						text: `Generated with ${selected.provider}/${selected.id} → ${shown.join(", ")}`,
					},
					...content,
				],
				details: { path: shown[0], model: selected.id, provider: selected.provider },
			};
		},
	};
}

function extensionForMimeType(mimeType: string): string {
	switch (mimeType.toLowerCase()) {
		case "image/jpeg":
			return "jpg";
		case "image/webp":
			return "webp";
		case "image/gif":
			return "gif";
		default:
			return "png";
	}
}

function slugFromPrompt(prompt: string): string {
	const slug = prompt
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/gu, "")
		.slice(0, 40);
	return slug || "image";
}

function sanitizeBaseName(name: string): string {
	const cleaned = name
		.replace(/[^\p{L}\p{N}._-]+/gu, "-")
		.replace(/^[-.]+|[-.]+$/gu, "")
		.slice(0, 60);
	return cleaned || "image";
}
