/**
 * codemode extension — registers the `codemode` tool: run JavaScript in a sandbox, calling other
 * tools as `await tools.<name>(args)`.
 *
 * Lives in `extensions/` so that directory is the single place that decides which extensions exist.
 */
import { createCodemodeExtension } from "@ki/ki-coding-agent";

export default createCodemodeExtension();
