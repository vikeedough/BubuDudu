import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { install, processTools, readState } from "../../scripts/install-ios.cjs";
import { acquire, bootstrapVersion, synchronise, workspace } from "../../scripts/ios-launch.cjs";
import { validateConfig, identity, podsHealthy, IdentityError, runtime } from "../../scripts/ios-native.cjs";
import { release, provisioningFailure } from "../../scripts/ios-release.cjs";
import { dependenciesHealthy, mirror, hash } from "../../scripts/ios-workspace.cjs";

let home: string;
let root: string;
let repo: string;
let project: string;
let state: string;
const commit = "a".repeat(40);
const config = {
    name: identity.host, scheme: "bubududu", newArchEnabled: true,
    ios: { bundleIdentifier: identity.bundle, teamId: identity.team, buildConfiguration: "Release" },
    extra: { eas: { build: { experimental: { ios: { appExtensions: [{
        targetName: identity.widget, bundleIdentifier: identity.bundle + ".calendarwidget",
        entitlements: { "com.apple.security.application-groups": [identity.group] },
    }] } } } } },
};
function put(file: string, data = "test") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
}
beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "BubuDudu-installer-tests-"));
    repo = path.join(home, "My checkout");
    fs.mkdirSync(repo);
    root = workspace(home, repo);
    project = path.join(root, "project");
    state = path.join(root, "state.json");
});
afterEach(() => {
    if (path.dirname(home) !== os.tmpdir().replace(/[\\/]$/, "") || !path.basename(home).startsWith("BubuDudu-installer-tests-")) {
        throw Error("Unexpected temporary test path");
    }
    fs.rmSync(home, { recursive: true, force: true });
});

function fixture(installDependencies?: () => void) {
    const files: Record<string, string> = {
        "package.json": "{}", "package-lock.json": "{}", "app.config.js": "config",
        "app/home.tsx": "initial", "ios/stale": "old project", "android/stale": "old project",
    };
    const git = ([cmd]: string[], input?: string) => {
        const names = Object.keys(files);
        if (cmd === "ls-tree") return Buffer.from(names.map((name, i) => "100644 blob " + i + "\t" + name + "\0").join(""));
        if (cmd !== "cat-file") throw Error("Unexpected command");
        return Buffer.from(input!.trim().split("\n").map(id => {
            const body = files[names[Number(id)]];
            return id + " blob " + Buffer.byteLength(body) + "\n" + body + "\n";
        }).join(""));
    };
    const calls: string[] = [];
    const deps = path.join(project, "node_modules/ready");
    const native = path.join(project, "ios/project");
    const pods = path.join(project, "ios/Pods/ready");
    const io = {
        env: {} as Record<string, string>,
        versions: () => ({ node: "20", npm: "10" }),
        runtime: () => ({ versions: {}, cli: () => ({ hasPackageJsonDependencyListChangedAsync: jest.fn() }) }),
        capture: () => JSON.stringify(config),
        run: jest.fn((cmd: string, args: string[]) => {
            if (cmd === "npm") {
                expect(args).toEqual(["ci", "--include=dev"]);
                calls.push("npm");
                if (installDependencies) installDependencies();
                else put(deps);
            } else if (cmd === "pod") {
                expect(args).toEqual(["install"]);
                calls.push("pod");
                put(pods);
            } else {
                expect(args).toEqual(["node_modules/expo/bin/cli", "prebuild", "--clean", "--platform", "ios", "--no-install"]);
                calls.push("generate");
                put(native);
            }
        }),
        dependenciesHealthy: installDependencies ? dependenciesHealthy : () => fs.existsSync(deps),
        podsHealthy: () => fs.existsSync(pods),
        validateProject: jest.fn(() => hash(fs.readFileSync(native, "utf8"))),
        release: jest.fn(async () => { calls.push("release"); return {}; }),
    };
    const log = jest.fn();
    const run = async (full = false, sha = commit) => {
        calls.length = 0;
        await install({ git, root, repo, commit: sha, full, log, timed: (_: string, task: () => unknown) => task() }, io);
        return [...calls];
    };
    return { io, files, run, deps, pods, native, log };
}

const cold = ["npm", "generate", "pod", "release"];
const generate = ["generate", "pod", "release"];

test.each([undefined, "", "0", "false", "true", "1"])(
    "production tools force numeric Hermes with inherited USE_HERMES=%p", inherited => {
        const env: NodeJS.ProcessEnv = { ...process.env, USE_THIRD_PARTY_JSC: "1", RCT_NEW_ARCH_ENABLED: "0", APP_VARIANT: "dev" };
        if (inherited === undefined) delete env.USE_HERMES;
        else env.USE_HERMES = inherited;
        const shell = jest.replaceProperty(process, "env", env);
        try {
            const tools = processTools(project);
            expect(tools.env).toMatchObject({
                USE_HERMES: "1", RCT_NEW_ARCH_ENABLED: "1", APP_VARIANT: "prod", NODE_ENV: "production", BABEL_ENV: "production",
            });
            expect(tools.env).not.toHaveProperty("USE_THIRD_PARTY_JSC");
            expect(process.env.USE_HERMES).toBe(inherited);
        } finally {
            shell.restore();
        }
    });

test("changing the Hermes flag refreshes native inputs and Pods once without invalidating npm", async () => {
    const { io, run } = fixture();
    const production = processTools(project).env;
    io.env = { ...production, USE_HERMES: "true" };
    await run();
    const previous = readState(state);
    io.env = production;
    expect(await run()).toEqual(generate);
    expect(readState(state).nativeHash).not.toBe(previous.nativeHash);
    expect(readState(state).dependencyHash).toBe(previous.dependencyHash);
    expect(await run()).toEqual(["release"]);
});

test("a failed first pod install is retried with Hermes and only a successful run is cached", async () => {
    const { io, run } = fixture();
    const original = io.run.getMockImplementation()!;
    io.env.USE_HERMES = "true";
    io.run.mockImplementation((cmd, args) => {
        if (cmd === "pod") throw Error("Unable to find a specification for React-jsc");
        original(cmd, args);
    });
    await expect(run()).rejects.toThrow("React-jsc");
    const marker = path.join(root, "pods.incomplete");
    expect(fs.existsSync(marker)).toBe(true);
    expect(readState(state)).toBeNull();
    expect(io.release).not.toHaveBeenCalled();
    io.run.mockImplementation(original);
    io.env = processTools(project).env;
    expect(io.env.USE_HERMES).toBe("1");
    expect(await run()).toEqual(cold);
    expect(fs.existsSync(marker)).toBe(false);
    expect(await run()).toEqual(["release"]);
});

test("the installed Expo CLI exposes the installer APIs and accepts a primed pod cache", async () => {
    const sdk = runtime(path.resolve(__dirname, "../.."));
    expect(sdk.cli("run/ios/options/resolveDevice").resolveDeviceAsync).toEqual(expect.any(Function));
    expect(sdk.cli("run/ios/codeSigning/xcodeCodeSigning").setAutoCodeSigningInfoForPbxproj).toEqual(expect.any(Function));
    expect(sdk.cli("run/ios/XcodeBuild").getAppBinaryPath).toEqual(expect.any(Function));
    const pods = sdk.cli("utils/cocoapods");
    put(path.join(project, "package.json"), '{"name":"test","dependencies":{"expo":"54.0.30"}}');
    expect(await pods.hasPackageJsonDependencyListChangedAsync(project)).toBe(true);
    expect(await pods.hasPackageJsonDependencyListChangedAsync(project)).toBe(false);
});

test("first install, warm install without DerivedData, and forced rebuild", async () => {
    const { run } = fixture();
    expect(await run()).toEqual(cold);
    expect(readState(state)).toMatchObject({ commit, identity });
    expect(fs.existsSync(path.join(project, "ios/stale"))).toBe(false);
    expect(fs.existsSync(path.join(project, "android"))).toBe(false);
    expect(await run()).toEqual(["release"]);
    expect(await run(true)).toEqual(cold);
});
test("the native build root avoids whitespace even when the Finder checkout has spaces", () => {
    expect(repo).toContain("My checkout");
    expect(path.relative(fs.realpathSync(home), project)).toBe(path.join("Library", "Developer", "BubuDuduInstaller", "project"));
});
test("an installer update distinguishes the already running bootstrap from late-loaded helpers", () => {
    const launcher = path.join(repo, "installbubududu.command");
    const bootstrap = path.join(repo, "scripts/ios-launch.cjs");
    put(launcher);
    put(bootstrap);
    const before = bootstrapVersion(repo);
    put(path.join(repo, "scripts/install-ios.cjs"), "updated");
    expect(bootstrapVersion(repo)).toBe(before);
    put(bootstrap, "new bootstrap");
    expect(bootstrapVersion(repo)).not.toBe(before);
    put(bootstrap);
    put(launcher, "new launcher");
    expect(bootstrapVersion(repo)).not.toBe(before);
});
test("post-build metadata changes and a different Metro port don't regenerate a validated project", async () => {
    const { run, io, native } = fixture();
    io.release.mockImplementationOnce(async () => { put(native, "Xcode metadata changed"); return {}; });
    await run();
    io.env.RCT_METRO_PORT = "8082";
    expect(await run()).toEqual(["release"]);
});
test("repairs the persistent Xcode Node override without invalidating warm builds", async () => {
    const { run } = fixture();
    await run();
    const env = path.join(project, "ios/.xcode.env.local");
    put(env, "export NODE_BINARY=/gone/node\nexport SKIP_BUNDLING=1\n");
    expect(await run()).toEqual(["release"]);
    const override = fs.readFileSync(env, "utf8");
    expect(override).toContain(process.execPath);
    expect(override).not.toContain("SKIP_BUNDLING");
    fs.utimesSync(env, 123456, 123456);
    expect(await run()).toEqual(["release"]);
    expect(fs.statSync(env).mtimeMs).toBe(123456000);
});
test("repairs malformed Expo cache JSON before calling the SDK without reinstalling Pods", async () => {
    const { run, io } = fixture();
    await run();
    const cache = path.join(project, ".expo/prebuild/cached-packages.json");
    put(cache, '{"dependencies":');
    const refresh = jest.fn(() => {
        expect(JSON.parse(fs.readFileSync(cache, "utf8"))).toEqual({});
        put(cache, '{"dependencies":"a","devDependencies":"b"}');
    });
    io.runtime = () => ({ versions: {}, cli: () => ({ hasPackageJsonDependencyListChangedAsync: refresh }) });
    expect(await run()).toEqual(["release"]);
    expect(await run()).toEqual(["release"]);
    expect(refresh).toHaveBeenCalledTimes(1);
});
test.each(["app/ui.js", "app/home.tsx", "utils/store.ts", "assets/a.png", "assets/a.svg", "assets/fonts/Raleway-Medium.ttf"])(
    "%s refreshes the bundle without prebuild", async name => {
        const { run, files } = fixture();
        await run();
        files[name] = "changed";
        expect(await run(false, "b".repeat(40))).toEqual(["release"]);
        expect(fs.readFileSync(path.join(project, name), "utf8")).toBe("changed");
        expect(readState(state).commit).toBe("b".repeat(40));
    });
test.each([
    ["Swift module", /PRODUCT_MODULE_NAME:\s*"BubuDuduCalendarWidgetExtension",/],
    ["executable declaration", /CFBundleExecutable:\s*"\$\(EXECUTABLE_NAME\)",/],
] as const)("the widget %s correction refreshes iOS and Pods once without reinstalling npm packages", async (_, setting) => {
    const { files, run } = fixture();
    const plugin = "plugins/with-calendar-widget.js";
    const current = fs.readFileSync(path.resolve(__dirname, "../..", plugin), "utf8");
    files[plugin] = current.replace(setting, "");
    expect(files[plugin]).not.toBe(current);
    expect(await run()).toEqual(cold);
    const previous = readState(state);
    files[plugin] = current;
    const updated = "b".repeat(40);
    expect(await run(false, updated)).toEqual(generate);
    const next = readState(state);
    expect(next.dependencyHash).toBe(previous.dependencyHash);
    expect(next.nativeHash).not.toBe(previous.nativeHash);
    expect(next.identity.widget).toBe("BubuDuduCalendarWidget");
    expect(await run(false, updated)).toEqual(["release"]);
});
test.each(["plugins/with-calendar-widget.js", "app.json", "app.config.js", "constants/colors.ts",
    "widgets/calendar/ios/CalendarWidget.swift", "assets/fonts/Raleway-Regular.ttf", "assets/fonts/Raleway-Bold.ttf",
    "assets/images/app-icon.png", "modules/calendar-widget/ios/CalendarWidgetModule.swift", "modules/calendar-widget/expo-module.config.json"])(
    "adding, changing or deleting %s requires fresh iOS generation", async name => {
        const { run, files } = fixture();
        await run();
        files[name] = "new";
        expect(await run()).toEqual(generate);
        files[name] = "newer";
        expect(await run()).toEqual(generate);
        if (name !== "app.config.js") {
            delete files[name];
            expect(await run()).toEqual(generate);
        }
    });
test.each(["package.json", "package-lock.json", ".npmrc", "modules/calendar-widget/package.json", "patches/fix.patch"])(
    "dependency input %s invalidates dependency and native preparation", async name => {
        const { run, files } = fixture();
        await run();
        files[name] = "updated";
        expect(await run()).toEqual(cold);
    });
test("only explicit local production environment participates, including deletion", async () => {
    const { run, io } = fixture();
    put(path.join(repo, ".env.r2.local"), "unrelated");
    put(path.join(repo, ".env.local"), "unrelated");
    await run();
    expect(fs.readdirSync(project)).not.toContain(".env.local");
    expect(fs.readdirSync(project)).not.toContain(".env.r2.local");
    const env = path.join(repo, ".env.production.local");
    put(env, "EXPO_PUBLIC_TEST=not-in-metadata");
    expect(await run()).toEqual(generate);
    expect(fs.readFileSync(state, "utf8")).not.toContain("not-in-metadata");
    fs.unlinkSync(env);
    expect(await run()).toEqual(generate);
    expect(fs.existsSync(path.join(project, ".env.production.local"))).toBe(false);
    io.env.USE_FRAMEWORKS = "static";
    expect(await run()).toEqual(generate);
});
test("only failed or missing stages are repaired, including generated project drift", async () => {
    const { run, deps, native, pods } = fixture();
    await run();
    fs.unlinkSync(deps);
    expect(await run()).toEqual(["npm", "pod", "release"]);
    fs.unlinkSync(pods);
    expect(await run()).toEqual(["pod", "release"]);
    fs.rmSync(path.dirname(native), { recursive: true });
    expect(await run()).toEqual(generate);
    put(native, "tampered");
    expect(await run()).toEqual(generate);
});
test("missing, corrupt and incompatible state use safe initialisation", async () => {
    const { run } = fixture();
    await run();
    fs.unlinkSync(state);
    expect(await run()).toEqual(cold);
    for (const bad of ["{broken", '{"schema":99}', '{"schema":1}']) {
        put(state, bad);
        expect(await run()).toEqual(cold);
    }
});
test("failed npm ci leaves a repair marker even after reverting to the last successful commit", async () => {
    const { run, io, files } = fixture();
    await run();
    files["package-lock.json"] = "new";
    io.run.mockImplementationOnce(() => { throw Error("npm failed"); });
    await expect(run(false, "b".repeat(40))).rejects.toThrow("npm failed");
    expect(readState(state).commit).toBe(commit);
    files["package-lock.json"] = "{}";
    expect(await run()).toEqual(["npm", "pod", "release"]);
});
test("interrupted generation cannot leave a trusted project", async () => {
    const { run, io, files } = fixture();
    await run();
    files["plugins/change.js"] = "changed";
    io.run.mockImplementationOnce(() => { throw Error("interrupted"); });
    await expect(run()).rejects.toThrow("interrupted");
    delete files["plugins/change.js"];
    expect(await run()).toEqual(generate);
});
test.each(["build failed", "device installation failed"])("%s does not advance success or cause a rebuild", async reason => {
    const { run, io } = fixture();
    await run();
    const old = fs.readFileSync(state);
    io.release.mockRejectedValueOnce(Error(reason));
    await expect(run(false, "c".repeat(40))).rejects.toThrow(reason);
    expect(fs.readFileSync(state)).toEqual(old);
    expect(await run()).toEqual(["release"]);
});
test("a changed Apple team blocks the build", async () => {
    const { run, io } = fixture();
    await run();
    io.validateProject.mockImplementationOnce(() => { throw new IdentityError("wrong team"); });
    await expect(run()).rejects.toThrow("wrong team");
    expect(io.release).toHaveBeenCalledTimes(1);
});
test("production identifiers, team, engine, architecture and extension are mandatory", () => {
    validateConfig(config);
    for (const override of [{ name: "Dev" }, { scheme: "dev" }, { newArchEnabled: false }, { jsEngine: "jsc" },
        { extra: {} }, { ios: { ...config.ios, teamId: "wrong" } }, { ios: { ...config.ios, bundleIdentifier: "wrong" } }]) {
        expect(() => validateConfig({ ...config, ...override })).toThrow(IdentityError);
    }
});
test("add, rename and prune stale files with spaces without touching generated files or unchanged mtimes", async () => {
    const { run, files } = fixture();
    await run();
    const kept = ["ios/Pods/keep", "node_modules/keep", ".expo/keep", "app/home.tsx"];
    for (const name of kept) {
        if (name !== "app/home.tsx") put(path.join(project, name));
        fs.utimesSync(path.join(project, name), 123456, 123456);
    }
    put(path.join(project, "app/orphan.js"));
    files["app/a folder/old name.ts"] = "hello";
    await run();
    delete files["app/a folder/old name.ts"];
    files["app/new name.ts"] = "hello";
    await run();
    expect(fs.existsSync(path.join(project, "app/new name.ts"))).toBe(true);
    expect(fs.existsSync(path.join(project, "app/a folder"))).toBe(false);
    expect(fs.existsSync(path.join(project, "app/orphan.js"))).toBe(false);
    for (const name of kept) expect(fs.statSync(path.join(project, name)).mtimeMs).toBe(123456000);
});
test("refuses traversal, foreign workspaces and linked directories", () => {
    fs.mkdirSync(project);
    expect(() => mirror(repo, new Map())).toThrow("Unrecognised");
    for (const name of ["../outside", "/outside", "ios/bad", "node_modules/bad"]) {
        expect(() => mirror(project, new Map([[name, { data: Buffer.from("") }]]))).toThrow();
    }
    put(path.join(repo, "untouched"));
    fs.symlinkSync(repo, path.join(project, "ios"), process.platform === "win32" ? "junction" : "dir");
    expect(() => mirror(project, new Map())).toThrow();
    expect(fs.existsSync(path.join(repo, "untouched"))).toBe(true);
    fs.unlinkSync(path.join(root, ".installer-owner"));
    expect(() => workspace(home, repo)).toThrow("Unrecognised");
});
test("a checkout placed inside the installer project is never pruned", async () => {
    const { run } = fixture();
    put(path.join(project, ".git/HEAD"));
    put(path.join(project, "unrelated.txt"));
    await expect(run()).rejects.toThrow("Git checkout");
    expect(fs.readFileSync(path.join(project, "unrelated.txt"), "utf8")).toBe("test");
});
test("uses only the verified Git snapshot and keeps the extra workspaces intact", async () => {
    const { files, run } = fixture();
    put(path.join(repo, "app/home.tsx"), "untracked working tree content");
    files["assets/日本語.txt"] = "💚";
    await run();
    expect(fs.readFileSync(path.join(project, "app/home.tsx"), "utf8")).toBe("initial");
    expect(fs.readFileSync(path.join(project, "assets/日本語.txt"), "utf8")).toBe("💚");
    expect(fs.readFileSync(path.join(repo, "app/home.tsx"), "utf8")).toBe("untracked working tree content");
});
test("lock rejects a concurrent run and reclaims a dead PID", () => {
    const unlock = acquire(root);
    expect(() => acquire(root)).toThrow("running");
    unlock();
    fs.mkdirSync(path.join(root, "running/99999999"), { recursive: true });
    const kill = jest.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(Error(), { code: "ESRCH" }); });
    try { acquire(root)(); } finally { kill.mockRestore(); }
});
function essentialFiles() {
    for (const file of ["expo/bin/cli", "expo/node_modules/@expo/cli/build/src/run/ios/runIosAsync.js",
        "react-native/scripts/react-native-xcode.sh", "expo-modules-autolinking/bin/expo-modules-autolinking.js", ".bin/expo"]) {
        put(path.join(project, "node_modules", file));
    }
}

function packageFixture(optional: boolean, hiddenVersion: string | null = "1") {
    const name = "node_modules/example";
    put(path.join(project, "package-lock.json"), JSON.stringify({ packages: { [name]: { version: "1", optional } } }));
    put(path.join(project, "node_modules/.package-lock.json"), JSON.stringify({
        packages: hiddenVersion === null ? {} : { [name]: { version: hiddenVersion } },
    }));
    essentialFiles();
    return path.join(project, name, "package.json");
}

test.each(["1", null])("an absent optional package is valid with hidden lockfile version %s", hidden => {
    packageFixture(true, hidden);
    expect(dependenciesHealthy(project)).toBe(true);
});
test.each([true, false])("installed packages must match the locked version (optional %s)", optional => {
    const manifest = packageFixture(optional);
    put(manifest, '{"version":"1"}');
    expect(dependenciesHealthy(project)).toBe(true);
    put(manifest, '{"version":"2"}');
    expect(dependenciesHealthy(project)).toBe(false);
});
test.each([null, "2"])("a present optional package requires matching hidden metadata (%s)", hidden => {
    put(packageFixture(true, hidden), '{"version":"1"}');
    const report = jest.fn();
    expect(dependenciesHealthy(project, report)).toBe(false);
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/node_modules\/example.*node_modules\/\.package-lock\.json/));
});
test("an existing optional directory needs a readable, valid package.json", () => {
    const manifest = packageFixture(true);
    const report = jest.fn();
    fs.mkdirSync(path.dirname(manifest));
    expect(dependenciesHealthy(project, report)).toBe(false);
    expect(report).toHaveBeenLastCalledWith(expect.stringContaining("Missing node_modules/example/package.json"));
    put(manifest, "{broken");
    expect(dependenciesHealthy(project, report)).toBe(false);
    expect(report).toHaveBeenLastCalledWith(expect.stringContaining("node_modules/example/package.json is unreadable"));
});
test("a missing required package fails even when both lockfiles agree", () => {
    packageFixture(false);
    expect(dependenciesHealthy(project)).toBe(false);
});
test("optional lockfile entries cannot bypass path validation", () => {
    put(path.join(project, "package-lock.json"), JSON.stringify({ packages: {
        "node_modules/../outside": { version: "1", optional: true },
    } }));
    put(path.join(project, "node_modules/.package-lock.json"), '{"packages":{}}');
    expect(() => dependenciesHealthy(project)).toThrow("Unsafe installation path");
});
test.each(["expo/bin/cli", "react-native/scripts/react-native-xcode.sh"])("reports a missing essential file %s", file => {
    put(packageFixture(false), '{"version":"1"}');
    fs.unlinkSync(path.join(project, "node_modules", file));
    const report = jest.fn();
    expect(dependenciesHealthy(project, report)).toBe(false);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("Missing node_modules/" + file));
});
test("failed validation after npm ci logs the package and versions and leaves the repair marker", async () => {
    const lock = JSON.stringify({ packages: { "node_modules/example": { version: "1" } } });
    const { files, run, log } = fixture(() => {
        put(path.join(project, "node_modules/.package-lock.json"), lock);
        put(path.join(project, "node_modules/example/package.json"), '{"version":"2"}');
    });
    files["package-lock.json"] = lock;
    await expect(run()).rejects.toThrow("Dependency validation failed after npm ci");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("node_modules/example has version 2, expected 1"));
    expect(fs.existsSync(path.join(root, "dependencies.incomplete"))).toBe(true);
    expect(readState(state)).toBeNull();
});
test("Apple Silicon npm ci accepts omitted optional binaries and the next installation reuses dependencies", async () => {
    const packages = {
        "node_modules/lightningcss": { version: "1.30.2" },
        "node_modules/lightningcss-darwin-arm64": { version: "1.30.2", optional: true, os: ["darwin"], cpu: ["arm64"] },
        "node_modules/lightningcss-linux-x64-gnu": { version: "1.30.2", optional: true, os: ["linux"], cpu: ["x64"] },
        "node_modules/@supabase/cli-darwin-arm64": { version: "2.119.0", optional: true, os: ["darwin"], cpu: ["arm64"] },
        "node_modules/@supabase/cli-darwin-x64": { version: "2.119.0", optional: true, os: ["darwin"], cpu: ["x64"] },
        "node_modules/@emnapi/core": { version: "1.7.1", optional: true },
    };
    const lock = JSON.stringify({ lockfileVersion: 3, packages });
    const { files, run } = fixture(() => {
        put(path.join(project, "node_modules/.package-lock.json"), lock);
        essentialFiles();
        for (const name of ["lightningcss", "lightningcss-darwin-arm64", "@supabase/cli-darwin-arm64"] as const) {
            const entry = packages[`node_modules/${name}` as const];
            put(path.join(project, "node_modules", name, "package.json"), JSON.stringify({ name, version: entry.version }));
        }
    });
    files["package-lock.json"] = lock;
    expect(await run()).toEqual(cold);
    expect(await run()).toEqual(["release"]);
});
test("Pods require matching manifests, workspace and native bridge", () => {
    const ios = path.join(project, "ios");
    const lock = ["BubuDuduCalendarWidget", "ExpoModulesCore", "ExpoSQLite", "hermes-engine"].map(p => "  - " + p + " (1)").join("\n");
    put(path.join(ios, "Podfile.lock"), lock);
    put(path.join(ios, "BubuDudu.xcworkspace/contents.xcworkspacedata"), "BubuDudu.xcodeproj Pods/Pods.xcodeproj");
    put(path.join(ios, "Pods/Pods.xcodeproj/project.pbxproj"), "CalendarWidgetModule.swift");
    const script = path.join(ios, "Pods/Target Support Files/Pods-BubuDudu/expo-configure-project.sh");
    put(script, '"bubududu-calendar-widget"');
    expect(podsHealthy(project)).toBe(false);
    put(path.join(ios, "Pods/Manifest.lock"), "different");
    expect(podsHealthy(project)).toBe(false);
    put(path.join(ios, "Pods/Manifest.lock"), lock);
    expect(podsHealthy(project)).toBe(true);
    const wrongPod = lock.replace("BubuDuduCalendarWidget", "BubuDuduCalendarWidgetExtension");
    for (const file of ["Podfile.lock", "Pods/Manifest.lock"]) put(path.join(ios, file), wrongPod);
    expect(podsHealthy(project)).toBe(false);
    for (const file of ["Podfile.lock", "Pods/Manifest.lock"]) put(path.join(ios, file), lock);
    put(script, "missing");
    expect(podsHealthy(project)).toBe(false);
});
test.each(["dirty", "fetch", "ahead"])("Git %s stops without stashing or discarding edits", failure => {
    const git = jest.fn(([cmd, arg]: string[]) => {
        if (arg === "--show-toplevel") return repo;
        if (cmd === "status") return failure === "dirty" ? " M ios/Podfile" : "";
        if (cmd === "fetch" && failure === "fetch") throw Error("authentication");
        if (cmd === "branch") return "main";
        if (arg === "HEAD") return "other";
        return commit;
    });
    expect(() => synchronise(git, fs.realpathSync(repo))).toThrow();
    const commands = git.mock.calls.map(([args]) => args[0]);
    for (const cmd of ["stash", "reset", "clean", "restore"]) expect(commands).not.toContain(cmd);
    if (failure === "dirty") expect(commands).not.toContain("fetch");
    if (failure === "fetch") expect(commands).not.toContain("merge");
});
test("fetches the exact main ref and fast-forwards only to its verified SHA", () => {
    const git = jest.fn(([cmd, arg]: string[]) => {
        if (arg === "--show-toplevel") return repo;
        if (cmd === "status") return "";
        if (cmd === "branch") return "main";
        return commit;
    });
    expect(synchronise(git, fs.realpathSync(repo))).toBe(commit);
    expect(git).toHaveBeenCalledWith(["fetch", "origin", "refs/heads/main:refs/remotes/origin/main"]);
    expect(git).toHaveBeenCalledWith(["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", commit]);
});
function product(app: string) {
    put(path.join(app, "main.jsbundle"));
    for (const dir of [app, path.join(app, "PlugIns/BubuDuduCalendarWidget.appex")]) {
        const executable = dir === app ? identity.host : identity.widget;
        put(path.join(dir, "Info.plist"), JSON.stringify({
            CFBundleIdentifier: identity.bundle + (dir === app ? "" : ".calendarwidget"),
            CFBundleExecutable: executable,
        }));
        put(path.join(dir, executable));
        fs.chmodSync(path.join(dir, executable), 0o700);
        put(path.join(dir, "embedded.mobileprovision"));
    }
}
function inspect(cmd: string, args: string[]) {
    if (cmd === "plutil") {
        const value = JSON.parse(fs.readFileSync(args[args.length - 1], "utf8"))[args[1]];
        if (!value) throw Error("Missing plist key");
        return value;
    }
    return "";
}
function buildLog(app: string) {
    return [
        "ProcessInfoPlistFile /Users/test/Library/Developer/Xcode/DerivedData/BubuDudu-abc/Build/Products/Release-iphoneos/BubuDuduCalendarWidget.appex/Info.plist input",
        "    export CONFIGURATION_BUILD_DIR\\=" + path.dirname(app),
        "    export UNLOCALIZED_RESOURCES_FOLDER_PATH\\=BubuDudu.app",
        "** BUILD SUCCEEDED **",
    ].join("\n");
}
function buildSettings(app: string) {
    return JSON.stringify([
        { target: identity.widget, buildSettings: { FULL_PRODUCT_NAME: identity.widget + ".appex" } },
        { target: identity.host, buildSettings: {
            PRODUCT_BUNDLE_IDENTIFIER: identity.bundle, DEVELOPMENT_TEAM: identity.team, PLATFORM_NAME: "iphoneos",
            CONFIGURATION: "Release", TARGET_BUILD_DIR: path.dirname(app), FULL_PRODUCT_NAME: path.basename(app),
        } },
    ]);
}
test.each([true, false])("installs a complete Release without a second prompt (forced %s)", async full => {
    const udid = "01234567-0123456789ABCDEF";
    const app = path.join(project, "Release products/BubuDudu.app");
    product(app);
    fs.mkdirSync(path.join(project, ".expo"));
    const run = jest.fn(() => put(path.join(project, ".expo/xcodebuild.log"), buildLog(app)));
    const pick = jest.fn(async () => ({ udid, deviceType: "device", osType: "iOS" }));
    const sdk = { cli: () => ({ resolveDeviceAsync: pick, getAppBinaryPath: () => app }) };
    await release({ sdk, project, full, run, capture: inspect, log: jest.fn() });
    expect(run).toHaveBeenCalledTimes(full ? 2 : 1);
    if (full) expect(run).toHaveBeenCalledWith("xcodebuild", expect.arrayContaining(["clean", "ios/BubuDudu.xcworkspace"]));
    expect(run).toHaveBeenLastCalledWith(process.execPath, [
        "node_modules/expo/bin/cli", "run:ios", "--device", udid, "--configuration", "Release", "--no-bundler",
    ]);
    expect(pick).toHaveBeenCalledTimes(1);
});
function releaseFixture() {
    const app = path.join(project, "Release products/BubuDudu.app");
    const widget = path.join(app, "PlugIns", identity.widget + ".appex");
    const file = path.join(project, ".expo/xcodebuild.log");
    product(app);
    fs.mkdirSync(path.dirname(file));
    const run = jest.fn(() => put(file, buildLog(app)));
    const pick = async () => ({ udid: "01234567-0123456789ABCDEF", deviceType: "device", osType: "iOS" });
    const xcode = runtime(path.resolve(__dirname, "../..")).cli("run/ios/XcodeBuild");
    const getAppBinaryPath = jest.fn((output: string) => xcode.getAppBinaryPath(output));
    const sdk = { cli: () => ({ resolveDeviceAsync: pick, getAppBinaryPath }) };
    const capture = jest.fn((cmd: string, args: string[]) => cmd === "xcodebuild" ? buildSettings(app) : inspect(cmd, args));
    const log = jest.fn();
    const attempt = () => release({ sdk, project, full: false, run, capture, log });
    return { app, widget, file, run, log, capture, getAppBinaryPath, attempt };
}

test("Expo resolves the host before sanitisation, while its estimate on the saved log truncates .appex", async () => {
    const { app, file, getAppBinaryPath, attempt, capture } = releaseFixture();
    expect(getAppBinaryPath(buildLog(app))).toBe(app);
    getAppBinaryPath.mockClear();
    await attempt();
    expect(getAppBinaryPath).toHaveReturnedWith(app);
    expect(capture.mock.calls.some(([cmd]) => cmd === "xcodebuild")).toBe(false);
    const saved = fs.readFileSync(file, "utf8");
    expect(saved).not.toContain("export ");
    expect(getAppBinaryPath(saved)).toMatch(/\/BubuDuduCalendarWidget\.app$/);
});

test.each(["missing exports", "widget estimate", "extension path"])("uses only the selected Release host settings for %s", async scenario => {
    const { app, file, widget, run, getAppBinaryPath, capture, attempt } = releaseFixture();
    if (scenario === "missing exports") run.mockImplementation(() => put(file, "** BUILD SUCCEEDED **"));
    else getAppBinaryPath.mockReturnValue(scenario === "extension path" ? widget : path.join(path.dirname(app), identity.widget + ".app"));
    await attempt();
    expect(capture).toHaveBeenCalledWith("xcodebuild", expect.arrayContaining([
        "-scheme", identity.host, "-configuration", "Release", "id=01234567-0123456789ABCDEF", "-showBuildSettings", "-json",
    ]));
    expect(run).toHaveBeenCalledTimes(1);
});

test("an extension reported as the host product is rejected even with a valid app nearby", async () => {
    const { widget, getAppBinaryPath, capture, attempt } = releaseFixture();
    getAppBinaryPath.mockReturnValue(widget);
    capture.mockReturnValueOnce(buildSettings(widget));
    await expect(attempt()).rejects.toThrow(/Release host product/);
});

test("a stale app mentioned in a log with incomplete exports cannot supply the host path", async () => {
    const { app, file, run, capture, attempt } = releaseFixture();
    const incomplete = buildLog(app).replace("BubuDuduCalendarWidget.appex", "BubuDudu.app")
        .split("\n").filter(line => !line.includes("UNLOCALIZED_RESOURCES_FOLDER_PATH")).join("\n");
    run.mockImplementation(() => put(file, incomplete));
    await attempt();
    expect(capture).toHaveBeenCalledWith("xcodebuild", expect.arrayContaining(["-showBuildSettings"]));
});

test.each(["Application", "Widget"])("%s must declare its executable and contain a real binary", async name => {
    const { app, widget, attempt } = releaseFixture();
    const dir = name === "Widget" ? widget : app;
    const info = path.join(dir, "Info.plist");
    const original = fs.readFileSync(info, "utf8");
    const { CFBundleIdentifier, CFBundleExecutable } = JSON.parse(original);
    put(info, JSON.stringify({ CFBundleIdentifier }));
    await expect(attempt()).rejects.toThrow(new RegExp(name + ".*CFBundleExecutable"));
    put(info, JSON.stringify({ CFBundleIdentifier, CFBundleExecutable: "BubuDuduCalendarWidgetExtension" }));
    await expect(attempt()).rejects.toThrow(new RegExp(name + ".*CFBundleExecutable"));
    put(info, original);
    const binary = path.join(dir, CFBundleExecutable);
    fs.unlinkSync(binary);
    await expect(attempt()).rejects.toThrow(new RegExp(name + " executable.*missing"));
    put(binary, "");
    await expect(attempt()).rejects.toThrow(new RegExp(name + " executable.*empty"));
});

test("a failed device install after a successful build diagnoses missing widget metadata without editing the product", async () => {
    const { app, widget, file, run, log, attempt } = releaseFixture();
    const info = path.join(widget, "Info.plist");
    const broken = JSON.stringify({ CFBundleIdentifier: identity.bundle + ".calendarwidget" });
    put(info, broken);
    run.mockImplementation(() => {
        put(file, buildLog(app));
        // Expo writes the device error to the terminal, outside the Xcode log.
        throw Error("Command failed: expo run:ios");
    });
    await expect(attempt()).rejects.toThrow(/Command failed.*\nWidget.*CFBundleExecutable.*BubuDuduCalendarWidget/);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Widget Info.plist"));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining("connected, unlocked and trusts"));
    expect(run).toHaveBeenCalledTimes(1);
    expect(fs.readFileSync(info, "utf8")).toBe(broken);
    expect(fs.readFileSync(file, "utf8")).not.toContain("export ");
});

test("an explicit MissingBundleExecutable error gives packaging guidance even without a completed build log", async () => {
    const { run, log, attempt, capture } = releaseFixture();
    run.mockImplementation(() => { throw Error("CommandError: MissingBundleExecutable"); });
    await expect(attempt()).rejects.toThrow("MissingBundleExecutable");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("CFBundleExecutable"));
    expect(run).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
});

test("a device error still gives connection guidance if both executable checks pass", async () => {
    const { app, file, run, log, attempt } = releaseFixture();
    run.mockImplementation(() => {
        put(file, buildLog(app));
        throw Error("Command failed: expo run:ios");
    });
    await expect(attempt()).rejects.toThrow("Command failed");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("connected, unlocked and trusts"));
    expect(run).toHaveBeenCalledTimes(1);
});

test("a previous signing log cannot cause a retry after an unrelated failure", async () => {
    put(path.join(project, ".expo/xcodebuild.log"), "error: Provisioning profile expired");
    const sdk = { cli: () => ({ resolveDeviceAsync: async () => ({
        udid: "01234567-0123456789ABCDEF", deviceType: "device", osType: "iOS",
    }) }) };
    const run = jest.fn(() => { throw Error("device disconnected"); });
    await expect(release({ sdk, project, full: false, run, capture: jest.fn(), log: jest.fn() })).rejects.toThrow("device disconnected");
    expect(run).toHaveBeenCalledTimes(1);
});
test.each(["error: Provisioning profile X has expired.", "error: No profiles for 'com.example' were found"])(
    "recognises %s", message => expect(provisioningFailure(message)).toBe(true));
test.each(["device locked", "disconnected", "SwiftCompile failed", "Metro SyntaxError", "No space left", "exit code 65",
    "warning: pass -allowProvisioningUpdates", "error: No accounts. Pass -allowProvisioningUpdates", "error: Provisioning profile lacks entitlement"])(
    "does not rebuild for %s", message => expect(provisioningFailure(message)).toBe(false));

test.each(["valid", "expired host", "expired widget", "missing profile", "wrong widget", "wrong team", "missing widget binary"])(
    "provisioning recovery reuses the selected phone and checks both targets (%s)", async scenario => {
    const udid = "01234567-0123456789ABCDEF";
    const pick = jest.fn(async () => ({ udid, deviceType: "device", osType: "iOS" }));
    const sdk = { cli: () => ({ resolveDeviceAsync: pick }), plist: (file: string) => ({
        TeamIdentifier: [scenario === "wrong team" ? "other" : identity.team],
        ExpirationDate: scenario === (file.includes(".appex") ? "expired widget" : "expired host") ? "2001-01-01" : "2099-01-01",
    }) };
    const app = path.join(project, "Release products/BubuDudu.app");
    product(app);
    const widget = path.join(app, "PlugIns/BubuDuduCalendarWidget.appex");
    if (scenario === "wrong widget") put(path.join(widget, "Info.plist"), '{"CFBundleIdentifier":"other"}');
    if (scenario === "missing widget binary") fs.unlinkSync(path.join(widget, identity.widget));
    if (scenario === "missing profile") fs.unlinkSync(path.join(widget, "embedded.mobileprovision"));
    fs.mkdirSync(path.join(project, ".expo"));
    const run = jest.fn((_cmd: string, _args: string[]) => {});
    run.mockImplementationOnce(() => {
        put(path.join(project, ".expo/xcodebuild-error.log"), "    export PRIVATE_VALUE=hidden\nerror: Provisioning profile expired");
        throw Error("original");
    });
    const capture = jest.fn((cmd: string, args: string[]) => {
        if (cmd === "security") return args[args.length - 1];
        if (cmd !== "xcodebuild") return inspect(cmd, args);
        return buildSettings(app);
    });
    const attempt = release({ sdk, project, run, capture, full: false, log: jest.fn() });
    if (scenario !== "valid") {
        await expect(attempt).rejects.toThrow(/original[\s\S]*(expired|missing|different Apple team)/);
        expect(run).toHaveBeenCalledTimes(2);
        expect(pick).toHaveBeenCalledTimes(1);
        return;
    }
    const dates = await attempt;
    expect(pick).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[0][1]).toContain("--no-bundler");
    expect(run.mock.calls[1][1]).toEqual(expect.arrayContaining(["-allowProvisioningUpdates", "id=" + udid]));
    expect(run.mock.calls[1][1]).not.toContain("clean");
    expect(run.mock.calls[2][1]).toEqual(expect.arrayContaining(["--binary", app, udid]));
    expect(Object.keys(dates)).toEqual(["Application", "Widget"]);
    expect(fs.readFileSync(path.join(project, ".expo/xcodebuild-error.log"), "utf8")).toBe("error: Provisioning profile expired");
});
