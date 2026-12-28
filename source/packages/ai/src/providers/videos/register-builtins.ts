import type { generateVideo as generateVideoOpenAIFunction } from "../../api/video-openai.ts";
import type {
	AssistantVideo,
	VideoApi,
	VideoModel,
	VideosContext,
	VideosFunction,
	VideosOptions,
} from "../../types.ts";
import { registerVideosApiProvider } from "../../videos-api-registry.ts";

interface OpenAIVideoProviderModule {
	generateVideo: typeof generateVideoOpenAIFunction;
}

let openAIVideoModulePromise: Promise<OpenAIVideoProviderModule> | undefined;

function createLazyLoadErrorVideo(model: VideoModel<VideoApi>, error: unknown): AssistantVideo {
	return {
		api: model.api,
		provider: model.provider,
		model: model.id,
		stopReason: "error",
		errorMessage: error instanceof Error ? error.message : String(error),
		timestamp: Date.now(),
	};
}

function loadOpenAIVideoModule(): Promise<OpenAIVideoProviderModule> {
	openAIVideoModulePromise ||= import("../../api/video-openai.ts").then(
		(module) => module as OpenAIVideoProviderModule,
	);
	return openAIVideoModulePromise;
}

export const generateVideoOpenAI: VideosFunction<VideosOptions> = async (
	model: VideoModel<VideoApi>,
	context: VideosContext,
	options?: VideosOptions,
) => {
	try {
		const module = await loadOpenAIVideoModule();
		return await module.generateVideo(model, context, options);
	} catch (error) {
		return createLazyLoadErrorVideo(model, error);
	}
};

export function registerBuiltInVideosApiProviders(): void {
	registerVideosApiProvider({
		api: "openai-videos",
		generateVideo: generateVideoOpenAI,
	});
}

registerBuiltInVideosApiProviders();
