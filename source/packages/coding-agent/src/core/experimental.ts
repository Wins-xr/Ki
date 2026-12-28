export function areExperimentalFeaturesEnabled(): boolean {
	return process.env.KI_EXPERIMENTAL === "1";
}
