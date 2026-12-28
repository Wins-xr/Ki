import { backgroundAnsi, foregroundAnsi, isAppleTerminalSession, rgbColor } from "@ki/ki-tui";
import { theme } from "../theme/theme.ts";

const CORAL = rgbColor(228, 138, 122);
const BLUE = rgbColor(79, 142, 179);
const YELLOW = rgbColor(234, 182, 93);
const RESET = "\x1b[0m";

/**
 * The ki logo: 5 cells wide and 2 lines tall. Each cell shows two square pixels with half blocks:
 *
 *   blue .     coral .     yellow
 *   blue coral .     .     .
 *   blue coral .     .     yellow
 *   blue .     coral .     yellow
 *
 * The brand colors stay fixed across themes; they follow the terminal's color mode.
 */
export function kiLogoLines(): [string, string] {
	const mode = theme.getColorMode();
	const fg = (color: typeof CORAL) => foregroundAnsi(color, mode);
	const pixels = ["b.c.y", "bc...", "bc..y", "b.c.y"];
	const colors = { b: BLUE, c: CORAL, y: YELLOW };
	const rowPair = (upper: number, lower: number) =>
		Array.from({ length: 5 }, (_, column) => {
			const top = colors[pixels[upper]![column]! as keyof typeof colors];
			const bottom = colors[pixels[lower]![column]! as keyof typeof colors];
			if (top && bottom) {
				if (top === bottom) return `${foregroundAnsi(top, mode)}█${RESET}`;
				return `${foregroundAnsi(top, mode)}${backgroundAnsi(bottom, mode)}▀${RESET}`;
			}
			if (top) return `${fg(top)}▀${RESET}`;
			if (bottom) return `${fg(bottom)}▄${RESET}`;
			return " ";
		}).join("");
	return [rowPair(0, 1), rowPair(2, 3)];
}

/**
 * Whether the terminal renders the half-block logo correctly. Apple Terminal draws gaps between rows and
 * misaligns the half blocks, so it gets the text wordmark instead.
 */
export function supportsKiLogo(): boolean {
	return !isAppleTerminalSession();
}

/** Text fallback for the logo: "Ki" with the logo's coral and yellow. */
export function kiWordmark(): string {
	const mode = theme.getColorMode();
	return `${foregroundAnsi(CORAL, mode)}K${RESET}${foregroundAnsi(YELLOW, mode)}i${RESET}`;
}
