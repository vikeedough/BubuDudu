// This bootstrap has no npm dependencies. Load installation code only after Git finishes.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function directory(dir) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) fs.mkdirSync(dir, { mode: 0o700 });
    else if (!stat.isDirectory()) throw Error("Expected a real directory, not a link: " + dir);
}

function verifyOwner(root) {
    const marker = path.join(root, ".installer-owner");
    if (path.basename(root) !== "BubuDuduInstaller" || fs.realpathSync(root) !== root ||
        !fs.lstatSync(marker, { throwIfNoEntry: false })?.isFile() ||
        fs.readFileSync(marker, "utf8") !== "BubuDuduInstaller-v1") {
        throw Error("Unrecognised installation folder. Preserve it and see docs/ios-installation.md.");
    }
}

function workspace(home, repo) {
    let root = fs.realpathSync(home);
    // RN 0.81 codegen and EXConstants pass unquoted project paths to sh -c.
    const parts = ["Library", "Developer", "BubuDuduInstaller"];
    const destination = path.join(root, ...parts);
    if (process.platform === "darwin" && /\s/.test(destination)) {
        throw Error("The installed React Native build scripts require a Mac home directory without spaces.");
    }
    if ((repo + path.sep).startsWith(destination + path.sep) || (destination + path.sep).startsWith(repo + path.sep)) {
        throw Error("The installer workspace must be separate from the checkout.");
    }
    for (const name of parts) {
        root = path.join(root, name);
        directory(root);
    }
    const marker = path.join(root, ".installer-owner");
    if (!fs.readdirSync(root).length) fs.writeFileSync(marker, "BubuDuduInstaller-v1", { flag: "wx" });
    verifyOwner(root);
    return root;
}

// Publish a nonempty directory atomically. Reclaim only a dead owner's exact PID
// entry. A competing process cannot remove a newly acquired nonempty directory.
function acquire(root) {
    const lock = path.join(root, "running");
    const pid = String(process.pid);
    const pending = fs.mkdtempSync(path.join(root, "starting-"));
    fs.mkdirSync(path.join(pending, pid));
    const busy = Error("Another installation is running. Wait for it to finish.");
    try {
        const stat = fs.lstatSync(lock, { throwIfNoEntry: false });
        if (stat) {
            if (!stat.isDirectory()) throw busy;
            const entries = fs.readdirSync(lock);
            if (entries.length !== 1 || !/^[1-9]\d{0,8}$/.test(entries[0])) throw busy;
            try { process.kill(Number(entries[0]), 0); throw busy; }
            catch (error) { if (error.code !== "ESRCH") throw busy; }
            fs.rmdirSync(path.join(lock, entries[0]));
            fs.rmdirSync(lock);
        }
        fs.renameSync(pending, lock);
    } catch {
        fs.rmdirSync(path.join(pending, pid));
        fs.rmdirSync(pending);
        throw busy;
    }
    return () => {
        fs.rmdirSync(path.join(lock, pid));
        fs.rmdirSync(lock);
    };
}

function gitAt(repo) {
    return (args, input) => execFileSync("git", args, {
        cwd: repo, input, stdio: [input ? "pipe" : "inherit", "pipe", "inherit"],
        maxBuffer: 128 * 1024 * 1024,
    });
}

function synchronise(git, repo) {
    const read = (...args) => git(args).toString().trim();
    if (fs.realpathSync(read("rev-parse", "--show-toplevel")) !== repo) throw Error("Open the installer in its Git checkout.");
    if (!read("remote", "get-url", "origin")) throw Error("Git remote origin is missing.");
    const clean = () => {
        if (read("status", "--porcelain", "--untracked-files=all")) {
            throw Error("This checkout has local changes, possibly from the previous installer. Nothing was stashed. See Safe migration in docs/ios-installation.md.");
        }
    };
    clean();
    try { read("fetch", "origin", "refs/heads/main:refs/remotes/origin/main"); }
    catch { throw Error("Unable to check for updates. Check the internet connection and Git access, then try again."); }
    const commit = read("rev-parse", "refs/remotes/origin/main");
    read("show-ref", "--verify", "refs/heads/main");
    read("switch", "--no-overwrite-ignore", "main");
    read("merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", commit);
    clean();
    if (read("branch", "--show-current") !== "main" || read("rev-parse", "HEAD") !== commit ||
        read("rev-parse", "refs/remotes/origin/main") !== commit) {
        throw Error("Local main differs from the fetched commit. Local commits have been preserved.");
    }
    console.log("Installing main " + commit + "\n" + read("log", "-1", "--format=%s"));
    return commit;
}

function bootstrapVersion(repo) {
    return ["installbubududu.command", "scripts/ios-launch.cjs"].map(name =>
        fs.readFileSync(path.join(repo, name), "utf8")).join("\0");
}

async function launch() {
    if (process.platform !== "darwin") throw Error("Run this installer on the MacBook.");
    const repo = fs.realpathSync(process.cwd());
    const root = workspace(os.homedir(), repo);
    const release = acquire(root);
    const start = Date.now();
    const logfile = path.join(root, "latest.log");
    const log = (message) => {
        console.log(message);
        fs.appendFileSync(logfile, message + "\n", { flag: fs.constants.O_APPEND | fs.constants.O_NOFOLLOW | fs.constants.O_WRONLY });
    };
    let stage = "startup";
    async function timed(label, task) {
        stage = label;
        const begin = Date.now();
        try { return await task(); }
        finally { log(label + " took " + ((Date.now() - begin) / 1000).toFixed(1) + "s"); }
    }
    try {
        // Replace the directory entry rather than truncating a possible hard link.
        const freshLog = path.join(root, "latest-" + process.pid + ".tmp");
        fs.writeFileSync(freshLog, new Date().toISOString() + "\n", { flag: "wx", mode: 0o600 });
        fs.renameSync(freshLog, logfile);
        log("Checking for updates...");
        const git = gitAt(repo);
        const before = bootstrapVersion(repo);
        const commit = await timed("Git synchronisation", () => synchronise(git, repo));
        log("Verified main " + commit);
        if (before !== bootstrapVersion(repo)) {
            log("The installer was updated. Restarting with the new version...");
            process.exitCode = 75;
            return;
        }
        // Load the remaining helpers only after the fast-forward.
        const { install } = require("./install-ios.cjs");
        await install({ root, repo, git, commit, timed, log, full: process.argv[2] === "--full" });
        log("BubuDudu was successfully installed.");
    } catch (error) {
        log("Stopped during " + stage + ". See the original Terminal diagnostic.");
        throw error;
    } finally {
        try { log("Total elapsed time " + ((Date.now() - start) / 1000).toFixed(1) + "s"); }
        finally { release(); }
    }
}

if (require.main === module) launch().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { workspace, verifyOwner, acquire, gitAt, synchronise, directory, bootstrapVersion };
