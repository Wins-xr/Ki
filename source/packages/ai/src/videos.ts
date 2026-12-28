import "./providers/videos/register-builtins.ts";

import type { AssistantVideo, ProviderVideosOptions, VideoApi, VideoModel, VideosContext } from "./types.ts";
import { getVideosApiProvider } from "./videos-api-registry.ts";

function resolveVideosApiProvider(api: VideoApi) {
	const provider = getVideosApiProvider(api);
	if (!provider) {
		throw new Error(`No API provider registered for video api: ${api}`);
	}
	return provider;
}

/**
 * Global video generation dispatched on `model.api` through the videos api registry. Auth must be
 * passed explicitly via `options.apiKey`; prefer `Models.generateVideo()`, which resolves provider
 * auth.
 */
export async function generateVideo(
	model: VideoModel<VideoApi>,
	context: VideosContext,
	options?: ProviderVideosOptions,
): Promise<AssistantVideo> {
	const provider = resolveVideosApiProvider(model.api);
	return provider.generateVideo(model, context, options);
}
