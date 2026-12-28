import { type ClientIdentity, KI_ATTRIBUTION } from "@ki/ki-ai";
import { VERSION } from "../config.ts";

/**
 * How Ki's requests identify it to providers: a detailed `User-Agent` with Ki's version and Ki attribution.
 */
export function getClientIdentity(): ClientIdentity {
	return {
		userAgent: "detailed",
		version: VERSION,
		attribution: KI_ATTRIBUTION,
	};
}
