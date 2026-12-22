const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { directory } = require("./ios-launch.cjs");
const { sources, mirror, dependencyInputs, nativeInputs, dependenciesHealthy, atomic, json, hash, stat } = require("./ios-workspace.cjs");
const { identity, IdentityError, validateConfig, validateProject, podsHealthy, runtime } = require("./ios-native.cjs");
const { release } = require("./ios-release.cjs");

const schema = 1;

function readState(file) {
    const state = json(file);
    if (state?.schema !== schema || !state.identity || !Number.isFinite(Date.parse(state.installedAt)) ||
        !/^[a-f0-9]{40,64}$/.test(state.commit) ||
        !["dependencyHash", "nativeHash", "projectHash"].every(name => /^[a-f0-9]{64}$/.test(state[name])) ||
        hash(state.identity) !== hash(identity)) return null;
    return state;
}

function processTools(project) {
    const env = { ...process.env, APP_VARIANT: "prod", NODE_ENV: "production", BABEL_ENV: "production" };
    // Never let a development shell disable Release embedding or change the engine.
    for (const key of ["SKIP_BUNDLING", "ENTRY_FILE", "BUNDLE_COMMAND", "CLI_PATH", "EXTRA_PACKAGER_ARGS",
        "EXPO_NO_DOTENV", "EXPO_NO_CLIENT_ENV_VARS", "CI", "EXPO_DEBUG", "XCODE_XCCONFIG_FILE", "PROJECT_ROOT",
        "USE_THIRD_PARTY_JSC"]) delete env[key];
    env.RCT_NEW_ARCH_ENABLED = "1";
    // ExpoModulesCore 3.0.29 selects React-jsc for "true". Its podspec expects "1".
    env.USE_HERMES = "1";
    const run = (cmd, args, cwd = project) => {
        const options = args.includes("prebuild") ? { ...env, EXPO_NO_GIT_STATUS: "1" } : env;
        execFileSync(cmd, args, { cwd, env: options, stdio: "inherit" });
    };
    const capture = (cmd, args) => {
        try {
            return execFileSync(cmd, args, { cwd: project, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
        } catch (error) {
            if (cmd !== "security" && error.stderr) console.error(error.stderr.toString());
            throw Error("Could not read " + cmd + " settings. Check that the required tools are available.");
        }
    };
    return {
        env, run, capture, runtime, dependenciesHealthy, validateProject, podsHealthy, release,
        versions: () => ({
            node: process.version, arch: process.arch, npm: capture("npm", ["--version"]),
            npmOptions: hash(capture("npm", ["config", "get", "legacy-peer-deps", "install-links", "install-strategy", "ignore-scripts"])),
            xcode: capture("xcodebuild", ["-version"]), pods: capture("pod", ["--version"]),
        }),
    };
}

// These sentinels are invalidation flags only. An interrupted writer leaves its
// stage dirty even if the next run returns to the last successfully installed SHA.
async function prepare(context, io) {
    const { root, project, files, full, log, timed, previous } = context;
    const marker = stage => path.join(root, stage + ".incomplete");
    async function change(stage, task) {
        atomic(marker(stage), "incomplete\n");
        await task();
        fs.unlinkSync(marker(stage));
    }
    const tools = await timed("Tool checks", () => io.versions());
    const dependencyHash = dependencyInputs(files, tools);
    const npm = await timed("Dependency preparation", async () => {
        if (!full && !stat(marker("dependencies")) && previous?.dependencyHash === dependencyHash && io.dependenciesHealthy(project, log)) {
            log("Dependencies are up to date.");
            return false;
        }
        log("Installing the locked dependencies...");
        await change("dependencies", () => {
            io.run("npm", ["ci", "--include=dev"]);
            if (!io.dependenciesHealthy(project, log)) throw Error("Dependency validation failed after npm ci. See the diagnostic above or in latest.log.");
        });
        return true;
    });

    const sdk = io.runtime(project);
    const result = await timed("Native preparation", async () => {
        const config = JSON.parse(io.capture(process.execPath, ["node_modules/expo/bin/cli", "config", "--json"]));
        delete config._internal;
        validateConfig(config);
        const nativeHash = nativeInputs(files, config, io.env, dependencyHash);
        let regenerate = full || !!stat(marker("native")) || previous?.nativeHash !== nativeHash;
        if (!regenerate) {
            try { regenerate = io.validateProject(project, sdk) !== previous.projectHash; }
            catch (error) {
                if (error instanceof IdentityError) throw error;
                regenerate = true;
            }
        }
        if (regenerate) {
            log("Preparing a fresh iOS project and calendar widget...");
            await change("native", () => {
                io.run(process.execPath, ["node_modules/expo/bin/cli", "prebuild", "--clean", "--platform", "ios", "--no-install"]);
                if (!fs.readFileSync(path.join(project, "package.json")).equals(files.get("package.json").data)) {
                    throw Error("Expo changed package.json during generation. Review the locked dependencies.");
                }
                io.validateProject(project, sdk, true);
            });
        } else log("iOS project and calendar widget are up to date.");
        // RN only writes this override when absent. An old absolute Node path
        // (or SKIP_BUNDLING inherited from a previous edit) survives pod install.
        const localEnv = path.join(project, "ios/.xcode.env.local");
        const nodeLine = "export NODE_BINARY='" + process.execPath.replaceAll("'", "'\\''") + "'\n";
        if (!stat(localEnv)?.isFile() || fs.readFileSync(localEnv, "utf8") !== nodeLine) atomic(localEnv, nodeLine);
        return { nativeHash, regenerate };
    });
    await timed("CocoaPods preparation", async () => {
        const ios = path.join(project, "ios");
        if (stat(path.join(ios, "Pods"))?.isSymbolicLink()) throw Error("Unsafe CocoaPods directory.");
        const repair = result.regenerate || npm || stat(marker("pods")) || !io.podsHealthy(project);
        if (repair) {
            log("Preparing iPhone dependencies with CocoaPods...");
            await change("pods", async () => {
                io.run("pod", ["install"], ios);
                if (!io.podsHealthy(project)) throw Error("CocoaPods did not integrate the calendar bridge and required modules.");
            });
        } else log("CocoaPods integration is up to date.");
        // SDK 54 reads this JSON before writing it, even after a clean prebuild.
        // Only seed it after independently verifying the native inputs and Pods.
        const cacheFile = path.join(project, ".expo/prebuild/cached-packages.json");
        const cache = json(cacheFile);
        if (repair || !cache?.dependencies || !cache?.devDependencies) {
            if (!cache && stat(cacheFile)) atomic(cacheFile, "{}");
            await sdk.cli("utils/cocoapods").hasPackageJsonDependencyListChangedAsync(project);
        }
        if (repair) io.validateProject(project, sdk);
    });
    return { sdk, metadata: { dependencyHash, nativeHash: result.nativeHash, tools: { ...tools, ...sdk.versions } } };
}

async function install(context, injected) {
    const { root, repo, git, commit, timed, log, full } = context;
    const project = path.join(root, "project");
    directory(project);
    const file = path.join(root, "state.json");
    const previous = readState(file);
    const files = await timed("Source synchronisation", () => {
        const snapshot = sources(git, commit, repo);
        mirror(project, snapshot);
        directory(path.join(project, ".expo"));
        return snapshot;
    });
    // Expo's interactive device picker may resolve paths relative to process.cwd().
    if (!injected) process.chdir(project);
    const io = injected ?? processTools(project);
    const { sdk, metadata } = await prepare({ ...context, previous, files, project }, io);
    const profiles = await timed("Release build and installation", () => io.release({ ...io, project, sdk, full, log }));
    // Record the validated post-build project, including any Xcode metadata changes.
    const projectHash = io.validateProject(project, sdk);
    atomic(file, JSON.stringify({ schema, commit, installedAt: new Date().toISOString(), identity, ...metadata, projectHash, profiles }, null, 2) + "\n");
}

module.exports = { install, prepare, readState, processTools };
