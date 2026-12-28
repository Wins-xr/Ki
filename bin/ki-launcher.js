const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const hostEnv = process.env;

const agentDir = path.dirname(__dirname);
const packageCandidates = [
	path.join(agentDir, "packages", "coding-agent"),
	path.join(agentDir, "source", "packages", "coding-agent"),
];

function findKiPackage() {
	for (const packageDir of packageCandidates) {
		const packagePath = path.join(packageDir, "package.json");
		if (!fs.existsSync(packagePath)) continue;
		const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
		if (pkg.name !== "@ki/ki-coding-agent") continue;
		const binPath = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.ki;
		if (!binPath) throw new Error("Ki core package does not declare its ki executable");
		const cliPath = path.resolve(packageDir, binPath);
		const relative = path.relative(packageDir, cliPath);
		if (relative.startsWith("..") || path.isAbsolute(relative) || !fs.existsSync(cliPath)) {
			throw new Error(`Ki executable is missing or invalid: ${cliPath}`);
		}
		return { packageDir, cliPath };
	}
	throw new Error("Ki core is not built. Run `npm run build` from the Ki project directory.");
}

const { cliPath } = findKiPackage();
const args = process.argv.slice(2);
const binDir = path.join(agentDir, "bin");
const nodeCompileCacheDir = path.join(agentDir, "cache", "node-compile-cache");
fs.mkdirSync(nodeCompileCacheDir, { recursive: true });

const hostValue = (name, fallback) => hostEnv[`KI_HOST_${name}`] || fallback || "";
const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") || "PATH";
// Keep the Windows/user environment for installers, MCP servers, and tools.
// Ki's own profile is selected independently by KI_CODING_AGENT_DIR.
const launchEnv = {
	...hostEnv,
	[pathKey]: `${binDir}${path.delimiter}${process.env[pathKey] || ""}`,
	PYTHONUTF8: process.env.PYTHONUTF8 || "1",
	PYTHONIOENCODING: process.env.PYTHONIOENCODING || "utf-8",
	NODE_COMPILE_CACHE: nodeCompileCacheDir,
	KI_CODING_AGENT_DIR: agentDir,
	KI_MANAGED_INSTALL_ROOT: path.join(agentDir, "install"),
};

for (const [name, fallback] of [
	["HOME", process.env.HOME],
	["USERPROFILE", process.env.USERPROFILE],
	["LOCALAPPDATA", process.env.LOCALAPPDATA],
	["APPDATA", process.env.APPDATA],
	["HOMEDRIVE", process.env.HOMEDRIVE],
	["HOMEPATH", process.env.HOMEPATH],
	["TEMP", process.env.TEMP],
	["TMP", process.env.TMP],
	["XDG_CONFIG_HOME", process.env.XDG_CONFIG_HOME],
	["XDG_CACHE_HOME", process.env.XDG_CACHE_HOME],
	["XDG_DATA_HOME", process.env.XDG_DATA_HOME],
	["XDG_STATE_HOME", process.env.XDG_STATE_HOME],
]) {
	const value = hostValue(name, fallback);
	launchEnv[`KI_HOST_${name}`] = value;
}

const result = spawnSync(process.execPath, [cliPath, ...args], { stdio: "inherit", env: launchEnv });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
