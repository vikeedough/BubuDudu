const fs = require("node:fs");
const path = require("node:path");
const { identity } = require("./ios-native.cjs");
const { atomic, stat } = require("./ios-workspace.cjs");

// Only retry a narrow family of Xcode provisioning errors. A generic exit 65
// is also returned for source, entitlement, certificate and device failures.
function provisioningFailure(output) {
    if (output.includes("** BUILD SUCCEEDED **")) return false;
    if (/entitlement|doesn't support|does not support|certificate.*(expired|revoked)|no signing certificate|account.*(expired|login|sign in)|no accounts|network connection|not connected|device.*locked|no space left|SwiftCompile.*failed|SyntaxError/i.test(
        output.split("\n").filter(line => /error:|failed|not connected|no accounts/i.test(line)).join("\n")
    )) return false;
    return /error:.*(?:provisioning profile.*(?:expired|is missing|doesn't include the currently selected device)|no profiles for .* were found|requires a provisioning profile)/i.test(output);
}

function hostFromSettings(build, capture) {
    const settings = JSON.parse(capture("xcodebuild", [...build, "-showBuildSettings", "-json"]))
        .find(item => item.target === identity.host)?.buildSettings;
    if (settings?.PRODUCT_BUNDLE_IDENTIFIER !== identity.bundle || settings.DEVELOPMENT_TEAM !== identity.team ||
        settings.PLATFORM_NAME !== "iphoneos" || settings.CONFIGURATION !== "Release" ||
        settings.FULL_PRODUCT_NAME !== identity.host + ".app" || !path.isAbsolute(settings.TARGET_BUILD_DIR ?? "")) {
        throw Error("Unexpected Apple team or Release host product.");
    }
    return path.join(settings.TARGET_BUILD_DIR, settings.FULL_PRODUCT_NAME);
}

function hostFromBuild(output, sdk, build, capture) {
    // Keep incidental DerivedData paths (including the ".app" prefix of
    // ".appex") out of Expo's estimate if its export lookup fails.
    const productExports = output.match(/^[ \t]*export (?:CONFIGURATION_BUILD_DIR|UNLOCALIZED_RESOURCES_FOLDER_PATH)\\?=.*$/gm);
    if (productExports) {
        try {
            const app = sdk.cli("run/ios/XcodeBuild").getAppBinaryPath(productExports.join("\n"));
            if (path.isAbsolute(app) && path.basename(app) === identity.host + ".app" && stat(app)?.isDirectory()) return app;
        } catch {
            // Resolve the selected device's Release host from the workspace below.
        }
    }
    return hostFromSettings(build, capture);
}

function checkPackaging(app, capture) {
    const bundle = stat(path.join(app, "main.jsbundle"));
    if (!bundle?.isFile() || !bundle.size) throw Error("Could not verify the standalone Release bundle.");
    const products = [["Application", app, identity.host], ["Widget", path.join(app, "PlugIns", identity.widget + ".appex"), identity.widget]];
    for (const [name, dir, executable] of products) {
        const info = path.join(dir, "Info.plist");
        const expected = identity.bundle + (dir === app ? "" : ".calendarwidget");
        if (!stat(info)?.isFile() || capture("plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", info]) !== expected) {
            throw Error(name + " is missing or has the wrong bundle identifier.");
        }
        let declared;
        try {
            declared = capture("plutil", ["-extract", "CFBundleExecutable", "raw", "-o", "-", info]);
        } catch {
            throw Error(name + " Info.plist has a missing or unreadable CFBundleExecutable. Expected " + executable + ". Regenerate and rebuild iOS.");
        }
        if (declared !== executable) {
            throw Error(name + " Info.plist must declare CFBundleExecutable as " + executable + ". Regenerate and rebuild iOS.");
        }
        const file = path.join(dir, executable);
        const binary = stat(file);
        if (!binary?.isFile() || !binary.size) throw Error(name + " executable " + executable + " is missing or empty. Rebuild iOS.");
        try {
            fs.accessSync(file, fs.constants.X_OK);
        } catch {
            throw Error(name + " binary " + executable + " lacks execute permission. Rebuild iOS.");
        }
    }
    return products;
}

function inspectProduct(app, sdk, capture, log, recovery = false) {
    const dates = {};
    for (const [name, dir] of checkPackaging(app, capture)) {
        const embedded = path.join(dir, "embedded.mobileprovision");
        if (recovery && !stat(embedded)?.isFile()) throw Error(name + " provisioning profile is missing.");
        let profile;
        try {
            profile = sdk.plist(capture("security", ["cms", "-D", "-i", embedded]));
            dates[name] = new Date(profile.ExpirationDate).toISOString();
        } catch {
            log(name + " profile expiration could not be read.");
            continue;
        }
        log(name + " profile expires " + dates[name]);
        if (Date.parse(dates[name]) <= Date.now()) throw Error(name + " profile is still expired.");
        if (Array.isArray(profile.TeamIdentifier) && !profile.TeamIdentifier.includes(identity.team))
            throw Error(name + " profile belongs to a different Apple team.");
    }
    log("Installation does not guarantee a new seven-day period.");
    return dates;
}

// Expo needs Xcode's exported environment to locate the product. Once that
// lookup is complete, don't retain environment dumps or obvious secrets.
function privateLogs(files) {
    for (const file of files) {
        if (!stat(file)?.isFile()) continue;
        const lines = fs.readFileSync(file, "utf8").split("\n");
        atomic(file, lines.filter(line => !/^\s*(export|setenv)\s/i.test(line) &&
            !/(authorization:|bearer\s|(?:token|password|secret|api[_-]?key)\s*\\?=|:\/\/[^/\s]+:[^/\s]+@)/i.test(line)).join("\n"));
    }
}

async function release({ sdk, project, run, capture, full, log }) {
    log("Select your connected, unlocked iPhone...");
    const { resolveDeviceAsync } = sdk.cli("run/ios/options/resolveDevice");
    const device = await resolveDeviceAsync(true, { osType: "iOS" });
    if (device?.deviceType !== "device" || device.osType !== "iOS" || !/^[a-f0-9-]{16,48}$/i.test(device.udid)) {
        throw Error("Please select the physical iPhone and try again.");
    }
    const build = ["-workspace", "ios/BubuDudu.xcworkspace", "-scheme", identity.host,
        "-configuration", "Release", "-destination", "id=" + device.udid];
    if (full) {
        log("Cleaning this workspace's Release build products...");
        run("xcodebuild", [...build, "clean"]);
    }
    const expo = ["node_modules/expo/bin/cli", "run:ios", "--device", device.udid, "--configuration", "Release", "--no-bundler"];
    const logs = ["xcodebuild.log", "xcodebuild-error.log"].map(name => path.join(project, ".expo", name));
    // Do not classify an old signing error if this run fails before invoking Xcode.
    for (const file of logs) atomic(file, "");
    log((full ? "Fresh" : "Incremental") + " Release build and iPhone installation...");
    try {
        return buildAndInstall({ run, capture, sdk, log, expo, build, logs });
    } finally {
        privateLogs(logs);
    }
}

function buildAndInstall({ run, capture, sdk, log, expo, build, logs }) {
    try {
        run(process.execPath, expo);
    } catch (original) {
        const stdout = fs.readFileSync(logs[0], "utf8");
        const output = stdout + "\n" + fs.readFileSync(logs[1], "utf8");
        // Expo prints device failures directly to Terminal. Even when its exit
        // error lacks the device message, inspect a completed build read-only.
        const built = output.includes("** BUILD SUCCEEDED **");
        if (built) {
            try {
                checkPackaging(hostFromBuild(stdout, sdk, build, capture), capture);
            } catch (error) {
                log("Release product check failed. " + error.message);
                throw Error(original.message + "\n" + error.message);
            }
        }
        if (/MissingBundleExecutable/i.test(original.message + "\n" + output)) {
            log("MissingBundleExecutable. Check CFBundleExecutable and the binaries in the host app and embedded widget. Rebuild from source.");
            throw original;
        }
        if (built) {
            log("The app and widget executable checks passed. Check that your iPhone is connected, unlocked and trusts this Mac.");
            throw original;
        }
        if (!provisioningFailure(output)) throw original;
        log("Apple provisioning needs attention. Asking Xcode to refresh it once...");
        // Leave Expo's initial diagnostics in place. Never edit a signed .app.
        try {
            run("xcodebuild", [...build, "-allowProvisioningUpdates", "-allowProvisioningDeviceRegistration", "-quiet", "build"]);
            const app = hostFromSettings(build, capture);
            const dates = inspectProduct(app, sdk, capture, log, true);
            log("Installing the refreshed application on the same iPhone...");
            run(process.execPath, [...expo, "--binary", app]);
            return dates;
        } catch (error) {
            throw Error(original.message + "\nProvisioning retry stopped. Check the Apple account and both targets in Xcode.\n" + error.message);
        }
    }
    const app = hostFromBuild(fs.readFileSync(logs[0], "utf8"), sdk, build, capture);
    return inspectProduct(app, sdk, capture, log);
}

module.exports = { provisioningFailure, release };
