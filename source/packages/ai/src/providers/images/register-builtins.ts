import type { generateImages as generateImagesOpenAIFunction } from "../../api/openai-images.ts";
import { registerImagesApiProvider } from "../../images-api-registry.ts";
import type {
	AssistantImages,
	ImageApi,
	ImageModel,
	ImagesContext,
	ImagesFunction,
	ImagesOptions,
} from "../../types.ts";

interface OpenAIImagesProviderModule {
	generateImages: typeof generateImagesOpenAIFunction;
}

let openAIImagesProviderModulePromise: Promise<OpenAIImagesProviderModule> | undefined;

function createLazyLoadErrorImages(model: ImageModel<ImageApi>, error: unknown): AssistantImages {
	return {
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		stopReason: "error",
		errorMessage: error instanceof Error ? error.message : String(error),
		timestamp: Date.now(),
	};
}

function loadOpenAIImagesProviderModule(): Promise<OpenAIImagesProviderModule> {
	openAIImagesProviderModulePromise ||= import("../../api/openai-images.ts").then(
		(module) => module as OpenAIImagesProviderModule,
	);
	return openAIImagesProviderModulePromise;
}

export const generateImagesOpenAI: ImagesFunction<ImagesOptions> = async (
	model: ImageModel<ImageApi>,
	context: ImagesContext,
	options?: ImagesOptions,
) => {
	try {
		const module = await loadOpenAIImagesProviderModule();
		return await module.generateImages(model, context, options);
	} catch (error) {
		return createLazyLoadErrorImages(model, error);
	}
};

export function registerBuiltInImagesApiProviders(): void {
	registerImagesApiProvider({
		api: "openai-images",
		generateImages: generateImagesOpenAI,
	});
}

registerBuiltInImagesApiProviders();
