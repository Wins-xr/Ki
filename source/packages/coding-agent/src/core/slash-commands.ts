import { APP_NAME } from "../config.ts";
import type { SourceInfo } from "./source-info.ts";

export type SlashCommandSource = "extension" | "prompt" | "skill";

export interface SlashCommandInfo {
	name: string;
	description?: string;
	source: SlashCommandSource;
	sourceInfo: SourceInfo;
}

export interface BuiltinSlashCommand {
	name: string;
	description: string;
	argumentHint?: string;
}

export const BUILTIN_SLASH_COMMANDS: ReadonlyArray<BuiltinSlashCommand> = [
	{ name: "settings", description: "Open settings menu" },
	{ name: "model", description: "Select model (opens selector UI)", argumentHint: "<provider/model>" },
	{ name: "tree", description: "Navigate session tree (switch branches)" },
	{
		name: "tools",
		description: "Enable or disable tools (opens a toggle list with no args)",
		argumentHint: "[list|on <name…>|off <name…>|only <name…>|reset|save]",
	},
	{
		name: "extensions",
		description: "Enable or disable extensions (opens a toggle list with no args)",
		argumentHint: "[list|on <name…>|off <name…>]",
	},
	{ name: "thinking", description: "Set thinking level", argumentHint: "<level>" },
	{ name: "skill", description: "Invoke a skill (select from the list)", argumentHint: "<name> [args]" },
	{
		name: "statusline",
		description: "Configure the footer statusline",
		argumentHint: "[on|off|full|minimal|reset|list|toggle <item>]",
	},
	{
		name: "prompt",
		description: "Show the active system prompt, or reload/edit the contract prompt",
		argumentHint: "[show|contract|status|path|dir|reload|edit]",
	},
	{ name: "export", description: "Export session as JSONL (optionally specify a path)" },
	{ name: "import", description: "Import a JSONL session, preserving its ID and working directory" },
	{ name: "copy", description: "Copy last agent message to clipboard" },
	{ name: "name", description: "Set session display name" },
	{ name: "session", description: "Show session info and stats" },
	{ name: "hotkeys", description: "Show all keyboard shortcuts" },
	{ name: "fork", description: "Create a new fork from a previous user message" },
	{ name: "clone", description: "Duplicate the current session at the current position" },
	{ name: "trust", description: "Save project trust decision for future sessions" },
	{ name: "new", description: "Start a new session" },
	{
		name: "clear",
		description: "Clear the model context of this session (keeps the session)",
		argumentHint: "[--new]",
	},
	{ name: "compact", description: "Manually compact the session context" },
	{ name: "resume", description: "Resume another session" },
	{ name: "reload", description: "Reload keybindings, extensions, skills, prompts, themes, and context files" },
	{ name: "quit", description: `Quit ${APP_NAME}` },
];
