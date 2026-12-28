import type { CodemodeWasmModule } from "./wasm.ts";

export interface CodemodeToolContext {
	/**
	 * Aborted when the script finishes (including unawaited calls), the
	 * execution times out, the caller aborts, or the sandbox is closed.
	 */
	signal: AbortSignal;
}

/** A JSON Schema document. Only used to render declarations; values are not validated against it. */
export type CodemodeJsonSchema = { [key: string]: unknown } | boolean;

export interface CodemodeTool {
	/**
	 * The script calls tools as `tools.<id>(args)`, where `<id>` is the name with characters that
	 * are not valid in identifiers replaced by `_` (see `toCodemodeIdentifier`), and also as
	 * `tools["<name>"](args)`. Globals are called as `<name>(args)` and must be identifiers, or
	 * `<namespace>.<member>`, which groups them into a frozen namespace object.
	 */
	name: string;
	/** Shown as a doc comment in {@link renderDeclarations}, and listed in `ALL_TOOLS` for tools. */
	description?: string;
	/** Schema of the single argument. Rendered as the parameter type; `unknown` when omitted. */
	inputSchema?: CodemodeJsonSchema;
	/** Schema of the resolved value. Rendered as the promise type; `unknown` when omitted. */
	outputSchema?: CodemodeJsonSchema;
	/** Globals only: `execute` receives all call arguments as an array instead of the first one. */
	spread?: boolean;
	/**
	 * Globals only: TypeScript parameter list and return type for {@link renderDeclarations}, for
	 * example `(type: string, id?: string): Promise<Model[]>`. Replaces the rendering from the schemas.
	 */
	signature?: string;
	/**
	 * `args` is whatever the script passed, after a JSON round trip. The return
	 * value must be JSON-serializable; a thrown error surfaces in the script as
	 * an `Error` with the same message.
	 */
	execute(args: unknown, context: CodemodeToolContext): Promise<unknown> | unknown;
}

/**
 * One item of the script's output, in the order the script produced it: `text()` and `console.*`
 * produce text items, with `console: true` for `console.*`, and `image()` image items. `data` is base64.
 */
export type CodemodeOutputItem =
	| { type: "text"; text: string; console?: true }
	| { type: "image"; data: string; mimeType: string };

export type CodemodeCallStatus = "ok" | "error" | "cancelled";

export interface CodemodeCall {
	name: string;
	status: CodemodeCallStatus;
	durationMs: number;
}

export type CodemodeErrorKind =
	/** The script threw or failed to parse. `name` and `stack` come from the script's error. */
	| "script"
	/**
	 * The overall deadline expired, or a VM on the calling thread used up its interrupt budget.
	 * The execution ended and the VM was asked to stop; a worker or remote VM may still be computing.
	 */
	| "timeout"
	/** The caller's signal fired or the sandbox was closed. The execution ended and the VM was asked to stop. */
	| "aborted"
	/**
	 * The VM or its transport failed outside the script's control (for example a wasm trap, a missing
	 * worker file, or a remote sandbox that failed).
	 */
	| "sandbox";

export interface CodemodeError {
	kind: CodemodeErrorKind;
	name?: string;
	message: string;
	stack?: string;
}

/** Keys the script changed with `store()`. Only successful executions report writes. */
export interface CodemodeStoreWrites {
	set: Record<string, unknown>;
	/** Keys stored as `undefined`. */
	delete: string[];
}

/** `output` is kept for failed executions too, up to the failure. `exit()` completes with `value: undefined`. */
export type CodemodeResult =
	| {
			ok: true;
			value: unknown;
			output: CodemodeOutputItem[];
			calls: CodemodeCall[];
			storeWrites: CodemodeStoreWrites;
	  }
	| {
			ok: false;
			error: CodemodeError;
			output: CodemodeOutputItem[];
			calls: CodemodeCall[];
	  };

/** Options every sandbox accepts, wherever its VM runs. */
export interface CodemodeSandboxBaseOptions {
	tools?: CodemodeTool[];
	/**
	 * Functions exposed as top-level identifiers instead of on `tools`, for host helpers such as
	 * attaching an image to the result. They behave like tools (JSON round trip, promise result)
	 * but are not recorded in `result.calls`. Names must be identifiers and may not shadow the
	 * built-in globals (`tools`, `ALL_TOOLS`, `console`, `text`, `image`, `exit`, `store`, `load`).
	 */
	globals?: CodemodeTool[];
	/**
	 * Overall deadline per execution, including time spent in tools. `Infinity` disables the
	 * deadline; the execution then only ends when the script settles or is aborted.
	 * Default: 300000.
	 */
	timeoutMs?: number;
	/**
	 * Maximum memory the QuickJS VM may allocate. Allocations beyond it fail inside the script as
	 * `InternalError: out of memory`. Default: no limit beyond wasm32's 4 GiB address space.
	 */
	memoryLimitBytes?: number;
}

/** Options of `CodemodeSandbox`, which runs each VM in a Node or Bun worker thread. */
export interface CodemodeSandboxOptions extends CodemodeSandboxBaseOptions {
	/**
	 * Compiled `quickjs-wasi/quickjs.wasm`, usually from {@link loadQuickJSWasm}. Default:
	 * `loadQuickJSWasm()`, the file in the installed `quickjs-wasi` package. Pass it when that file
	 * is not on disk, for example in a Bun compiled executable.
	 */
	wasm?: CodemodeWasmModule | Promise<CodemodeWasmModule>;
	/**
	 * Worker entry that imports `@ki/ki-codemode/worker`. Default: this package's own
	 * worker file. Pass it when this package is bundled, since the default is resolved relative to
	 * the module that creates the sandbox. Bun compiled executables require the relative string
	 * specifier of an embedded build entrypoint; other hosts usually use a URL.
	 */
	workerUrl?: string | URL;
	/**
	 * Synchronously reserves capacity immediately before creating each worker, after loading wasm.
	 * Throw to deny admission without starting a worker. Return a release callback, called once if
	 * worker construction fails or when the worker actually exits, not when the result settles.
	 * The release callback must not throw. Reservations can be shared across sandbox instances.
	 */
	acquireWorker?(): () => void;
	/**
	 * Called once for each worker started by execute(). `exited` resolves when that worker
	 * actually exits, which may be after the result and close() settle. Use it to keep the
	 * worker counted against host concurrency limits until it exits. A thrown callback error
	 * fails the execution and requests worker termination.
	 */
	onWorkerStarted?(exited: Promise<void>): void;
}

/** A tool declaration passed to the sandbox prelude. */
export interface CodemodeDeclaredTool {
	name: string;
	jsName?: string;
	description?: string;
}

export interface CodemodeExecuteOptions {
	signal?: AbortSignal;
	/**
	 * Namespaces whose tools may arrive while the script runs, such as those of an MCP server that is still connecting.
	 * A member under one that the script's tools lack (`tools.mcp__docs__search`, `tools.mcp__docs.search`,
	 * `tools.mcp.docs.search` or `tools.MCP.Docs.Search` for `mcp__docs`; the namespace's segments compared as
	 * {@link comparableName}s) calls `executePending` with the namespace's name and the rest as written
	 * (`mcp__docs__search`, `mcp__docs__Search`) instead of throwing that it does not exist. Under nested pending
	 * namespaces the longest wins ({@link pendingNamespaceOf}).
	 */
	pendingNamespaces?: readonly string[];
	/**
	 * Runs a call to a pending namespace's tool: the host waits for the namespace's tools if need be, then runs the tool
	 * the name names among them ({@link findToolNamed}), or fails the call. Without it, such calls fail as unknown tools.
	 */
	executePending?(name: string, args: unknown, context: CodemodeToolContext): Promise<unknown>;
	/** Overrides the sandbox default for this execution. */
	timeoutMs?: number;
	/**
	 * Values the script reads with `load(key)`. Must be JSON-serializable. The script's own
	 * `store()` calls come back as `result.storeWrites`; persisting them is up to the caller.
	 */
	store?: Readonly<Record<string, unknown>>;
}
