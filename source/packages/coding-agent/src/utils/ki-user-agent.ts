import { formatUserAgent } from "@ki/ki-ai";

/** ki's `User-Agent` for its own network requests; the same detailed form ki-ai sends to providers. */
export function getKiUserAgent(version: string): string {
	return formatUserAgent({ userAgent: "detailed", version });
}
