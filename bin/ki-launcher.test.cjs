const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { transformSync } = require("../source/node_modules/esbuild");

const source = fs.readFileSync(path.join(__dirname, "ki-launcher.js"), "utf8");
const agentDir = path.resolve(__dirname, "..");
const packageDir = path.join(agentDir, "source", "packages", "coding-agent");
const packagePath = path.join(packageDir, "package.json");
const cliPath = path.join(packageDir, "dist", "bundle", "cli.js");

function runLauncher(env) {
	const directories = [];
	let child;
	let exitCode;
	vm.runInNewContext(source, {
		__dirname,
		require(name) {
			if (name === "node:path") return path;
			if (name === "node:fs") {
				return {
					existsSync: (file) => file === packagePath || file === cliPath,
					readFileSync(file) {
						assert.equal(file, packagePath);
						return JSON.stringify({ name: "@ki/ki-coding-agent", bin: { ki: "dist/bundle/cli.js" } });
					},
					mkdirSync: (directory) => directories.push(directory),
				};
			}
			assert.equal(name, "node:child_process");
			return {
				spawnSync(executable, args, options) {
					child = { executable, args: Array.from(args), ...options };
					return { status: 7 };
				},
			};
		},
		process: {
			env,
			execPath: process.execPath,
			argv: [process.execPath, path.join(__dirname, "ki-launcher.js"), "--help", "argument with spaces"],
			exit: (status) => { exitCode = status; },
		},
	});
	return { child, directories, exitCode };
}

test("inherits user and application directories while keeping Ki configuration local", () => {
	const env = {
		Path: "C:\\Windows;D:\\Tools",
		HOME: "C:\\Users\\Test User",
		USERPROFILE: "C:\\Users\\Test User",
		HOMEDRIVE: "C:",
		HOMEPATH: "\\Users\\Test User",
		APPDATA: "C:\\Users\\Test User\\AppData\\Roaming",
		LOCALAPPDATA: "C:\\Users\\Test User\\AppData\\Local",
		TEMP: "C:\\Users\\Test User\\AppData\\Local\\Temp",
		TMP: "C:\\Users\\Test User\\AppData\\Local\\Temp",
		XDG_CONFIG_HOME: "D:\\User Config",
		XDG_CACHE_HOME: "D:\\User Cache",
		XDG_DATA_HOME: "D:\\User Data",
		XDG_STATE_HOME: "D:\\User State",
		npm_config_cache: "D:\\Tools\\npm-cache",
	};
	const original = { ...env };
	const { child, directories, exitCode } = runLauncher(env);
	for (const [name, value] of Object.entries(env)) {
		assert.equal(child.env[name], name === "Path" ? `${path.join(agentDir, "bin")}${path.delimiter}${value}` : value, name);
	}
	assert.equal(child.env.KI_CODING_AGENT_DIR, agentDir);
	assert.equal(child.env.KI_MANAGED_INSTALL_ROOT, path.join(agentDir, "install"));
	assert.equal(child.env.NODE_COMPILE_CACHE, path.join(agentDir, "cache", "node-compile-cache"));
	assert.deepEqual(directories, [child.env.NODE_COMPILE_CACHE]);
	assert.deepEqual(env, original);
	assert.equal(child.executable, process.execPath);
	assert.deepEqual(child.args, [cliPath, "--help", "argument with spaces"]);
	assert.equal(child.stdio, "inherit");
	assert.equal(exitCode, 7);
});

test("does not invent user, XDG, npm, or temporary directory settings", () => {
	const { child, directories } = runLauncher({ PATH: "/usr/bin" });
	for (const name of ["HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "npm_config_cache"]) {
		assert.equal(Object.hasOwn(child.env, name), false, name);
	}
	assert.deepEqual(directories, [path.join(agentDir, "cache", "node-compile-cache")]);
});

test("preserves Ki prompt overrides and host user profile", () => {
	const { child } = runLauncher({
		PATH: "D:\\Tools",
		KI_PROMPT_DIR: "D:\\Prompts",
		KI_HOST_USERPROFILE: "C:\\Users\\Tools User",
		USERPROFILE: "C:\\Users\\Current User",
	});
	assert.equal(child.env.KI_PROMPT_DIR, "D:\\Prompts");
	assert.equal(child.env.USERPROFILE, "C:\\Users\\Current User");
	assert.equal(child.env.KI_HOST_USERPROFILE, "C:\\Users\\Tools User");
});

test("resolves default contract prompt unless an explicit override is passed", async () => {
	const { child } = runLauncher({ USERPROFILE: "C:\\Users\\Test User", PATH: "C:\\Windows" });
	// The contract resolver is native core code now; load the module and inject its config dependency.
	const coreDir = path.join(packageDir, "src", "core");
	const module = { exports: {} };
	const source = fs.readFileSync(path.join(coreDir, "contract-prompt.ts"), "utf8");
	const code = transformSync(source, { loader: "ts", format: "cjs" }).code.replace(
		/require\("\.\.\/config\.ts"\)/g,
		"requireConfig()",
	);
	vm.runInNewContext(code, {
		module,
		exports: module.exports,
		require(name) {
			if (name === "node:fs") return fs;
			if (name === "node:path") return path;
			return require(name);
		},
		requireConfig: () => ({ getAgentDir: () => child.env.KI_CODING_AGENT_DIR }),
		process: { env: child.env },
	});
	const { getContractPrompt, resolveContractPrompt } = module.exports;
	const promptRoot = path.join(agentDir, "prompt");
	const defaultFile = path.join(promptRoot, "Default.md");
	const genericFile = path.join(promptRoot, "Generic", "Generic.md");
	const prompts = fs.readdirSync(promptRoot, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && entry.name !== "Generic")
		.flatMap((entry) => fs.readdirSync(path.join(promptRoot, entry.name))
			.filter((file) => file.endsWith(".md"))
			.map((file) => ({
				file: path.join(promptRoot, entry.name, file),
				key: `${entry.name}/${file}`,
			})));
	assert.ok(prompts.length >= 2);
	const defaultResolved = resolveContractPrompt("provider/any-model");
	assert.equal(defaultResolved.level, "default");
	assert.equal(path.resolve(defaultResolved.file), path.resolve(defaultFile));
	for (const { file, key } of prompts) {
		const resolved = resolveContractPrompt("provider/any-model", key);
		assert.equal(resolved.level, "model", key);
		assert.equal(path.resolve(resolved.file), path.resolve(file), key);
		const contract = getContractPrompt("provider/any-model", key);
		assert.equal(contract.text, fs.readFileSync(file, "utf8").trim(), key);
	}
	const generic = getContractPrompt("unknown-test-model", "Generic/Generic.md");
	assert.equal(generic.level, "generic");
	assert.equal(generic.text, fs.readFileSync(genericFile, "utf8").trim());
});
