import type { AnyModel } from "@ki/ki-ai";

/**
 * Category tabs shown on the model stage of the /model picker, in display order.
 * "Text" comes first because it holds the vast majority of every catalog.
 */
export const MODEL_CATEGORY_ORDER = ["Text", "Image", "Video", "Multimodal", "Audio", "Embedding"] as const;

export type ModelCategory = (typeof MODEL_CATEGORY_ORDER)[number];

// Catalog entries only declare "text" and "image" input modalities, so every non-text
// output modality has to come from the model id. These patterns are deliberately narrow:
// a false positive moves a model behind a tab the user does not expect.
const VIDEO_PATTERN = /(^|[-_/])(t2v|i2v|video)([-_./]|$)|veo-|sora|kling|seedance|pixverse|hailuo|vace|runway/i;
const OMNI_PATTERN = /(^|[-_/])omni([-_./]|$)/i;
const VISION_PATTERN = /-vl-|(^|[-_/])vl([-_./]|$)|(^|[-_/])ocr([-_./]|$)|-ocr(-|$)|(^|[-_/])vision([-_./]|$)/i;
const IMAGE_GEN_PATTERN =
	/image-\d|([-_/\d])image([-_./]|$)|(^|[-_/])imagen([-_./]|$)|dall-?e|flux|stable-diffusion|sdxl|sd3|seedream|recraft|kolors|ideogram|midjourney/i;
const AUDIO_PATTERN =
	/(^|[-_/])(asr|tts|stt|s2s|speech|audio|voice|whisper|transcribe|music|sound)([-_./]|$)|speech-\d|realtime/i;
const EMBEDDING_PATTERN =
	/embedding|(^|[-_/])embed([-_./]|$)|(^|[-_/])rerank([-_./]|$)|colbert|(^|[-_/])bge-|(^|[-_/])gte-/i;

/**
 * Category for one catalog entry.
 *
 * `type` wins when the provider declared it, because an image-generation model is an
 * image model even when its id looks like a chat model.
 *
 * `input` is deliberately NOT used here. A chat model that accepts images is still a
 * text model: proxy catalogs often list `["text","image"]` for their whole roster,
 * so the field separates nothing. Image input is reported as a row badge by
 * {@link acceptsImageInput} instead.
 */
export function classifyModelCategory(model: AnyModel): ModelCategory {
	const id = model.id.toLowerCase();
	if (model.type === "image") return "Image";
	if (model.type === "classifier") return "Embedding";
	if (EMBEDDING_PATTERN.test(id)) return "Embedding";
	if (VIDEO_PATTERN.test(id)) return "Video";
	if (OMNI_PATTERN.test(id) || VISION_PATTERN.test(id)) return "Multimodal";
	if (IMAGE_GEN_PATTERN.test(id)) return "Image";
	if (AUDIO_PATTERN.test(id)) return "Audio";
	return "Text";
}

/** Whether a catalog entry declares image input. A capability badge, not a category. */
export function acceptsImageInput(model: AnyModel): boolean {
	return model.input.includes("image");
}

/** Per-category counts for a list of models, always containing every category. */
export function countModelsByCategory(models: Iterable<AnyModel>): Map<ModelCategory, number> {
	const counts = new Map<ModelCategory, number>();
	for (const category of MODEL_CATEGORY_ORDER) counts.set(category, 0);
	for (const model of models) {
		const category = classifyModelCategory(model);
		counts.set(category, (counts.get(category) ?? 0) + 1);
	}
	return counts;
}

/** Categories that hold at least one model, in display order. */
export function nonEmptyCategories(counts: ReadonlyMap<ModelCategory, number>): ModelCategory[] {
	return MODEL_CATEGORY_ORDER.filter((category) => (counts.get(category) ?? 0) > 0);
}
