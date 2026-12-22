const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { verifyOwner } = require("./ios-launch.cjs");

const reserved = new Set(["ios", "android", "node_modules", ".expo"]);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const hash = (value) => digest(JSON.stringify(value));
const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
const json = (file) => {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); }
    catch { return null; }
};

function atomic(file, data, mode = 0o600) {
    const temp = file + "." + randomUUID();
    fs.writeFileSync(temp, data, { flag: "wx", mode });
    fs.renameSync(temp, file);
}

function checkedPath(root, name) {
    if (name.split("/").some(part => !part || part === "." || part === ".." || /[\\:\0]/.test(part)) ||
        !path.resolve(root, name).startsWith(root + path.sep)) throw Error("Unsafe installation path: " + name);
    return path.join(root, name);
}

// Use Git objects, not working-tree timestamps, ignored build artifacts or a possibly
// changing checkout. One batch currently reads about 7 MB from the local object store.
function sources(git, commit, repo) {
    const files = new Map();
    const names = new Set();
    const entries = [];
    for (const line of git(["ls-tree", "-rz", commit]).toString().split("\0").filter(Boolean)) {
        const tab = line.indexOf("\t");
        const [mode, type, id] = line.slice(0, tab).split(" ");
        const name = line.slice(tab + 1);
        checkedPath(repo, name);
        const key = name.normalize("NFC").toLowerCase();
        if (reserved.has(key.split("/")[0]) || /(^|\/)\.env(?:\.|$)/.test(key) && ![".env", ".env.production"].includes(name)) continue;
        if (type !== "blob" || !/^100(644|755)$/.test(mode) || names.has(key) || key.split("/").includes(".git")) {
            throw Error("Unsupported Git entry or conflicting filename: " + name);
        }
        entries.push({ id, name: name.normalize("NFC"), executable: mode === "100755" });
        names.add(key);
    }
    const batch = git(["cat-file", "--batch"], entries.map(entry => entry.id + "\n").join(""));
    let offset = 0;
    for (const { id, name, executable } of entries) {
        const end = batch.indexOf(10, offset);
        const [actual, type, size] = batch.toString("ascii", offset, end).split(" ");
        offset = end + 1;
        if (actual !== id || type !== "blob" || !/^\d+$/.test(size) || batch[offset + Number(size)] !== 10) {
            throw Error("Could not read the verified source snapshot.");
        }
        files.set(name, { data: batch.subarray(offset, offset + Number(size)), executable });
        offset += Number(size) + 1;
    }
    if (!files.has("package.json") || !files.has("package-lock.json") || !files.has("app.config.js")) throw Error("Incomplete application snapshot.");
    // Explicit opt-in. Never copy .env.local, .env.r2.local or a user's ~/.npmrc.
    const env = path.join(repo, ".env.production.local");
    if (stat(env)) {
        if (!stat(env).isFile()) throw Error("Expected a regular production environment file.");
        files.set(".env.production.local", { data: fs.readFileSync(env) });
    }
    return files;
}

// Everything outside the reserved top-level directories belongs to the snapshot.
// Walk actual entries so an interrupted sync never depends on an old file list.
function mirror(project, files) {
    verifyOwner(path.dirname(project));
    if (path.basename(project) !== "project" || !stat(project)?.isDirectory()) throw Error("Invalid installation project directory.");
    if (stat(path.join(project, ".git"))) throw Error("Refusing to synchronise over a Git checkout.");
    for (const name of [".expo/prebuild", ".expo/prebuild/cached-packages.json", "ios/Pods", "ios/BubuDudu.xcodeproj",
        "ios/BubuDudu.xcworkspace", "ios/BubuDudu", "ios/BubuDuduCalendarWidget", "ios/Podfile", "ios/Podfile.lock"]) {
        if (stat(path.join(project, name))?.isSymbolicLink()) throw Error("Unsafe workspace link: " + name);
    }
    const folders = new Set();
    for (const name of files.keys()) {
        checkedPath(project, name);
        if (reserved.has(name.split("/")[0].toLowerCase())) throw Error("Reserved project directory.");
        for (let dir = path.posix.dirname(name); dir !== "."; dir = path.posix.dirname(dir)) folders.add(dir);
    }
    function prune(relative) {
        for (const item of fs.readdirSync(path.join(project, relative), { withFileTypes: true })) {
            const name = (relative + item.name).normalize("NFC");
            const file = checkedPath(project, name);
            if (!relative && reserved.has(name.toLowerCase())) {
                if (!item.isDirectory() || name !== name.toLowerCase()) throw Error("Unsafe generated directory: " + name);
                continue;
            }
            if (item.isDirectory()) {
                prune(name + "/");
                if (!folders.has(name)) fs.rmdirSync(file);
            } else if (!item.isFile()) {
                throw Error("Unexpected link or special file in installation project: " + name);
            } else if (!files.has(name)) fs.unlinkSync(file);
        }
    }
    prune("");
    for (const [name, { data, executable }] of files) {
        const file = checkedPath(project, name);
        const current = stat(file);
        if (current && fs.readFileSync(file).equals(data) && Boolean(current.mode & 0o100) === !!executable) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        atomic(file, data, executable ? 0o700 : 0o600);
    }
}

function dependencyInputs(files, tools) {
    const deps = [...files.keys()].sort()
        .filter(name => /(^|\/)(package(-lock)?\.json|\.npmrc)$/.test(name) || name.startsWith("patches/"))
        .map(name => [name, digest(files.get(name).data)]);
    return hash([deps, tools.node, tools.npm, tools.arch, tools.npmOptions]);
}

function nativeInputs(files, config, env, dependencyHash) {
    const native = [];
    const resources = new Set();
    function collect(value) {
        if (typeof value === "string") resources.add(value.replace(/^\.\//, ""));
        else if (value && typeof value === "object") Object.values(value).forEach(collect);
    }
    collect(config);
    for (const name of [...files.keys()].sort()) {
        if (/^(app\.json$|app\.config\.|react-native\.config\.|plugins\/|modules\/.*\/(ios\/|expo-module\.config\.json$)|widgets\/calendar\/ios\/|constants\/colors\.ts$|assets\/fonts\/Raleway-(Regular|Bold)\.ttf$|assets\/images\/app-icon.png$|\.env($|\.))/.test(name) ||
            resources.has(name)) native.push([name, digest(files.get(name).data)]);
    }
    const options = Object.keys(env).filter(key =>
        key !== "RCT_METRO_PORT" && /^(APP_VARIANT|NODE_ENV|BABEL_ENV|RCT_.*|USE_FRAMEWORKS|USE_HERMES|EXPO_USE_.*|EXPO_NO_.*|USE_CCACHE)$/.test(key)
    ).sort().map(key => [key, env[key]]);
    return hash([dependencyHash, native, config, options]);
}

function dependenciesHealthy(project, report) {
    const invalid = reason => {
        report?.("Dependency check failed: " + reason);
        return false;
    };
    const lock = json(path.join(project, "package-lock.json"));
    const installed = json(path.join(project, "node_modules/.package-lock.json"));
    if (!lock?.packages) return invalid("Missing or invalid package-lock.json.");
    if (!installed?.packages) return invalid("Missing or invalid node_modules/.package-lock.json.");
    for (const [name, pkg] of Object.entries(lock.packages)) {
        if (!name.startsWith("node_modules/")) continue;
        const directory = checkedPath(project, name);
        // npm's hidden lockfile can list optional binaries it omitted on this machine.
        if (pkg.optional === true && !stat(directory)) continue;
        const manifest = path.join(directory, "package.json");
        const actual = json(manifest);
        if (typeof actual?.version !== "string") {
            if (!stat(manifest)) return invalid(`Missing ${name}/package.json.`);
            return invalid(`${name}/package.json is unreadable or has no valid version.`);
        }
        if (actual.version !== pkg.version) return invalid(`${name} has version ${actual.version}, expected ${pkg.version}.`);
        const recorded = installed.packages[name]?.version;
        if (!recorded) return invalid(`${name} has no version entry in node_modules/.package-lock.json.`);
        if (recorded !== pkg.version) return invalid(`${name} has version ${recorded} in node_modules/.package-lock.json, expected ${pkg.version}.`);
    }
    const essential = ["expo/bin/cli", "expo/node_modules/@expo/cli/build/src/run/ios/runIosAsync.js",
        "react-native/scripts/react-native-xcode.sh", "expo-modules-autolinking/bin/expo-modules-autolinking.js",
        ".bin/expo"];
    for (const name of essential) {
        if (!fs.existsSync(path.join(project, "node_modules", name))) return invalid("Missing node_modules/" + name);
    }
    return true;
}

module.exports = { sources, mirror, dependencyInputs, nativeInputs, dependenciesHealthy, atomic, json, hash, digest, stat };
