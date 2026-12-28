import type { AuthInteraction, AuthPrompt, Provider } from "@ki/ki-ai";
import { replaceControlCharacters } from "@ki/ki-tui";
import { APP_NAME, getAuthPath } from "../config.ts";
import { CredentialSynchronizationError, type ModelRuntime } from "../core/model-runtime.ts";
import { findMatchingProviders } from "../core/provider-matching.ts";

import type { LoginTerminal } from "./auth-terminal.ts";

/** Dependencies of `runAuthLogin`, injected so tests can script the terminal. */
export interface AuthLoginOptions {
	modelRuntime: ModelRuntime;
	terminal: LoginTerminal;
	/** Aborts the login, e.g. on Ctrl+C. */
	signal: AbortSignal;
}

const AUTH_LOGIN_USAGE = `${APP_NAME} auth login <provider>`;

/** Run `ki auth login <provider>` in the terminal and return the process exit code. */
export async function runAuthLogin(args: string[], options: AuthLoginOptions): Promise<number> {
	const { modelRuntime, terminal, signal } = options;
	const [providerRef, ...extra] = args;
	if (!providerRef || extra.length > 0 || providerRef.startsWith("-")) {
		terminal.error(`Usage: ${AUTH_LOGIN_USAGE}`);
		return 1;
	}

	const provider = findMatchingProviders(modelRuntime.getProviders(), providerRef)[0];
	if (!provider) {
		const loginProviders = modelRuntime
			.getProviders()
			.filter((candidate) => candidate.auth.apiKey?.login)
			.map((candidate) => candidate.id)
			.sort();
		terminal.error(`Unknown provider "${replaceControlCharacters(providerRef)}".`);
		terminal.error(`Providers: ${loginProviders.join(", ")}`);
		return 1;
	}
	if (!terminal.interactive) {
		terminal.error(`"${AUTH_LOGIN_USAGE}" requires an interactive terminal`);
		return 1;
	}
	if (provider.auth.apiKey?.login === undefined) {
		const method = provider.auth.apiKey?.name ?? "ambient credentials";
		terminal.error(`${provider.name} is configured outside ${APP_NAME} (${method}).`);
		return 1;
	}

	try {
		await modelRuntime.login(provider.id, "api_key", createLoginInteraction(terminal, signal));
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		if (error instanceof CredentialSynchronizationError) {
			terminal.error(`Saved API key for ${provider.name}, but local model state could not be synchronized: ${message}`);
		} else if (signal.aborted || message === "Login cancelled") {
			terminal.error("Login cancelled.");
		} else {
			terminal.error(`Failed to log in to ${provider.name}: ${message}`);
		}
		return 1;
	}

	terminal.write(`Saved API key for ${provider.name}. Credentials saved to ${getAuthPath()}`);
	await refreshProviderCatalog(provider, modelRuntime, terminal, signal);
	return 0;
}

/** Adapt provider prompts and events to the terminal. */
function createLoginInteraction(terminal: LoginTerminal, signal: AbortSignal): AuthInteraction {
	return {
		signal,
		prompt(prompt) {
			const promptSignal = prompt.signal ? AbortSignal.any([signal, prompt.signal]) : signal;
			if (prompt.type === "select") return selectInTerminal(prompt.message, prompt.options, terminal, promptSignal);
			const placeholder = prompt.placeholder ? ` (${prompt.placeholder})` : "";
			const message = `${prompt.message}${placeholder}: `;
			return prompt.type === "secret"
				? terminal.secret(message, promptSignal)
				: terminal.question(message, promptSignal);
		},
		notify(event) {
			if (event.type === "info") {
				terminal.write(event.message);
				for (const link of event.links ?? []) {
					terminal.write(`  ${link.label ? `${link.label}: ` : ""}${replaceControlCharacters(link.url)}`);
				}
			} else if (event.type === "progress") {
				terminal.write(event.message);
			}
		},
	};
}

async function selectInTerminal(
	message: string,
	options: readonly { id: string; label: string; description?: string }[],
	terminal: LoginTerminal,
	signal: AbortSignal,
): Promise<string> {
	terminal.write(message);
	options.forEach((option, index) => {
		terminal.write(`  ${index + 1}. ${option.label}${option.description ? ` - ${option.description}` : ""}`);
	});
	while (true) {
		const answer = (await terminal.question(`Select 1-${options.length}: `, signal)).trim();
		const option = /^\d+$/u.test(answer) ? options[Number(answer) - 1] : undefined;
		if (option) return option.id;
		terminal.write(`Enter a number from 1 to ${options.length}.`);
	}
}

/** Fetch the provider's model catalog now, since dynamic catalogs stay empty until the first authenticated refresh. */
async function refreshProviderCatalog(
	provider: Provider,
	modelRuntime: ModelRuntime,
	terminal: LoginTerminal,
	signal: AbortSignal,
) {
	// The login is saved by now, so Ctrl+C only skips the refresh.
	const cancelled = () => {
		terminal.write(`Skipped the ${provider.name} model catalog refresh; ${APP_NAME} refreshes it on next start.`);
	};
	try {
		const result = await modelRuntime.refresh({
			providers: [provider.id],
			signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
		});
		if (signal.aborted) {
			cancelled();
		} else if (result.aborted) {
			terminal.write(
				`The ${provider.name} model catalog refresh timed out; ${APP_NAME} refreshes it on next start.`,
			);
		} else if (result.errors.size > 0) {
			terminal.write(
				`The ${provider.name} model catalog could not be refreshed; ${APP_NAME} retries on next start.`,
			);
		}
	} catch (error: unknown) {
		if (signal.aborted) {
			cancelled();
			return;
		}
		terminal.write(
			`The ${provider.name} model catalog could not be refreshed: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}
