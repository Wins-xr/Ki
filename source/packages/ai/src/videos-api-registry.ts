import type { AssistantVideo, VideoApi, VideoModel, VideosContext, VideosFunction, VideosOptions } from "./types.ts";

export type VideosApiFunction = (
	model: VideoModel<VideoApi>,
	context: VideosContext,
	options?: VideosOptions,
) => Promise<AssistantVideo>;

export interface VideosApiProvider<TApi extends VideoApi = VideoApi, TOptions extends VideosOptions = VideosOptions> {
	api: TApi;
	generateVideo: VideosFunction<TOptions>;
}

interface VideosApiProviderInternal {
	api: VideoApi;
	generateVideo: VideosApiFunction;
}

type RegisteredVideosApiProvider = {
	provider: VideosApiProviderInternal;
	sourceId?: string;
};

const videosApiProviderRegistry = new Map<string, RegisteredVideosApiProvider>();

function wrapGenerateVideo<TOptions extends VideosOptions>(
	api: VideoApi,
	generateVideo: VideosFunction<TOptions>,
): VideosApiFunction {
	return (model, context, options) => {
		if (model.api !== api) {
			throw new Error(`Mismatched api: ${model.api} expected ${api}`);
		}
		return generateVideo(model, context, options as TOptions);
	};
}

export function registerVideosApiProvider<TApi extends VideoApi, TOptions extends VideosOptions>(
	provider: VideosApiProvider<TApi, TOptions>,
	sourceId?: string,
): void {
	videosApiProviderRegistry.set(provider.api, {
		provider: {
			api: provider.api,
			generateVideo: wrapGenerateVideo(provider.api, provider.generateVideo),
		},
		sourceId,
	});
}

export function getVideosApiProvider(api: VideoApi): VideosApiProviderInternal | undefined {
	return videosApiProviderRegistry.get(api)?.provider;
}
