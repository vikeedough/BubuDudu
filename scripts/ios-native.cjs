const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { hash, json, stat, digest } = require("./ios-workspace.cjs");

const host = "BubuDudu";
const widget = "BubuDuduCalendarWidget";
const bundle = "com.vikeedough.bubududu";
const team = "AX9XZY792A";
const group = "group." + bundle + ".calendar";
const groups = "com.apple.security.application-groups";
const fonts = ["Raleway-Regular.ttf", "Raleway-Bold.ttf"];
const identity = { host, widget, bundle, team, group, variant: "prod", configuration: "Release" };
const unquote = value => String(value ?? "").replaceAll('"', "");
const check = (condition, message) => { if (!condition) throw Error(message); };
class IdentityError extends Error {}
function requireIdentity(condition) {
    if (!condition) throw new IdentityError("The production app, widget, App Group or Apple signing team changed. Installation blocked.");
}

function validateConfig(config) {
    const ios = config.ios;
    const extension = config.extra?.eas?.build?.experimental?.ios?.appExtensions?.find(item => item.targetName === widget);
    requireIdentity(config.name === host && config.scheme === "bubududu" && ios?.bundleIdentifier === bundle &&
        (ios.appleTeamId ?? ios.teamId) === team && (!ios.teamId || ios.teamId === team) &&
        ios.buildConfiguration === "Release" && config.newArchEnabled === true &&
        (ios.jsEngine ?? config.jsEngine ?? "hermes") === "hermes" &&
        extension?.bundleIdentifier === bundle + ".calendarwidget" && extension.entitlements?.[groups]?.includes(group));
}

// Resolve against the isolated project, even on a fresh checkout with no node_modules.
// Keep the SDK 54 CLI adapters here so an SDK upgrade fails visibly if its API moves.
function runtime(project) {
    const local = createRequire(path.join(project, "package.json"));
    const expo = createRequire(local.resolve("expo/package.json"));
    const cliRoot = path.join(path.dirname(expo.resolve("@expo/cli/package.json")), "build/src");
    return {
        local, cli: name => local(path.join(cliRoot, name)),
        plist: text => local("@expo/plist").default.parse(text),
        versions: {
            expo: local("expo/package.json").version,
            cli: expo("@expo/cli/package.json").version,
            reactNative: local("react-native/package.json").version,
        },
    };
}

// Include the generated icons, storyboard and splash assets. An unsuccessful
// installation can leave different resources even if the target graph is identical.
function generatedHash(ios) {
    const files = ["Podfile", "Podfile.properties.json", ".xcode.env", host + ".xcodeproj/project.pbxproj"];
    function collect(dir) {
        for (const entry of fs.readdirSync(path.join(ios, dir), { withFileTypes: true })) {
            const name = dir + "/" + entry.name;
            if (entry.name === ".DS_Store") continue;
            if (entry.isDirectory()) collect(name);
            else if (entry.isFile()) files.push(name);
            else throw Error("Unexpected link in generated iOS sources.");
        }
    }
    collect(host);
    collect(widget);
    return hash(files.sort().map(name => [name, digest(fs.readFileSync(path.join(ios, name)))]));
}

function validateProject(project, sdk, fresh = false) {
    const ios = path.join(project, "ios");
    const file = path.join(ios, host + ".xcodeproj/project.pbxproj");
    const text = name => fs.readFileSync(path.join(ios, name), "utf8");
    const properties = json(path.join(ios, "Podfile.properties.json"));
    check(properties?.["expo.jsEngine"] === "hermes" && properties.newArchEnabled === "true", "Check Hermes and New Architecture.");
    check(text("Podfile").includes("use_expo_modules!") && text(host + "/AppDelegate.swift").includes('forResource: "main"'), "Incomplete Expo iOS project.");
    const xcode = sdk.local("xcode").project(file);
    xcode.parseSync();
    const sections = xcode.hash.project.objects;
    const targets = Object.entries(xcode.pbxNativeTargetSection()).filter(([, value]) => value.isa);
    const find = name => targets.find(([, target]) => unquote(target.name) === name);
    check(targets.length === 2 && find(host) && find(widget), "Missing or unexpected iOS targets.");
    const [, app] = find(host);
    const [widgetId, ext] = find(widget);
    let needsSigning = false;
    for (const [id, target] of targets) {
        const name = unquote(target.name);
        const infoPath = name + "/" + (id === widgetId ? widget + "-" : "") + "Info.plist";
        const attributes = xcode.getFirstProject().firstProject.attributes?.TargetAttributes?.[id];
        requireIdentity((!attributes?.DevelopmentTeam || unquote(attributes.DevelopmentTeam) === team) &&
            (!attributes?.ProvisioningStyle || unquote(attributes.ProvisioningStyle) === "Automatic"));
        check(unquote(target.productType) === "com.apple.product-type." + (id === widgetId ? "app-extension" : "application"),
            "Unexpected Xcode product type.");
        const configs = sections.XCConfigurationList[target.buildConfigurationList].buildConfigurations
            .map(ref => sections.XCBuildConfiguration[ref.value]);
        check(configs.some(item => item.name === "Release"), "Missing Release configuration.");
        for (const { buildSettings: settings } of configs) {
            requireIdentity(unquote(settings.PRODUCT_BUNDLE_IDENTIFIER) === (id === widgetId ? bundle + ".calendarwidget" : bundle));
            requireIdentity(unquote(settings.INFOPLIST_FILE) === infoPath);
            if (id === widgetId) {
                check(unquote(settings.PRODUCT_NAME) === widget &&
                    unquote(settings.PRODUCT_MODULE_NAME) === "BubuDuduCalendarWidgetExtension",
                    "Check the widget product name and its separate Swift module name.");
            }
            const assigned = unquote(settings.DEVELOPMENT_TEAM);
            const style = unquote(settings.CODE_SIGN_STYLE);
            requireIdentity((!assigned || assigned === team) && (!style || style === "Automatic") &&
                !unquote(settings.PROVISIONING_PROFILE_SPECIFIER) && !unquote(settings.PROVISIONING_PROFILE));
            if (!assigned || !style) needsSigning = true;
            check(unquote(settings.CODE_SIGN_ENTITLEMENTS) === name + "/" + name + ".entitlements", "Wrong entitlements path.");
        }
        const entitlements = sdk.plist(text(name + "/" + name + ".entitlements"));
        const info = sdk.plist(text(infoPath));
        check(info.CFBundleExecutable === "$(EXECUTABLE_NAME)",
            name + " Info.plist must set CFBundleExecutable to $(EXECUTABLE_NAME). Regenerate the iOS project.");
        requireIdentity(info.CFBundleIdentifier === "$(PRODUCT_BUNDLE_IDENTIFIER)" &&
            entitlements[groups]?.length === 1 && entitlements[groups][0] === group &&
            info.CalendarWidgetAppGroup === group && info.CalendarWidgetURL === "bubududu://calendar-widget");
        if (id === widgetId) check(info.NSExtension?.NSExtensionPointIdentifier === "com.apple.widgetkit-extension" &&
            fonts.every(font => info.UIAppFonts?.includes(font)), "Invalid widget Info.plist.");
    }
    if (needsSigning) {
        check(fresh, "Missing automatic signing configuration.");
        // Expo SDK 54 reads ios.appleTeamId, while this app supplies ios.teamId.
        // Only fill absent settings on our fresh copy, never replace a different team.
        sdk.cli("run/ios/codeSigning/xcodeCodeSigning").setAutoCodeSigningInfoForPbxproj(project, { appleTeamId: team });
        return validateProject(project, sdk);
    }
    const phases = (target, type) => target.buildPhases.map(ref => sections[type]?.[ref.value]).filter(Boolean);
    check(app.dependencies.some(ref => sections.PBXTargetDependency[ref.value]?.target === widgetId) &&
        phases(app, "PBXCopyFilesBuildPhase").some(phase => Number(phase.dstSubfolderSpec) === 13 &&
            phase.files.some(ref => sections.PBXBuildFile[ref.value]?.fileRef === ext.productReference)), "Widget is not embedded in the host.");
    check(phases(app, "PBXShellScriptBuildPhase").some(phase => Number(phase.alwaysOutOfDate) === 1 &&
        phase.shellScript.includes("export:embed")), "Missing Release JavaScript bundle phase.");
    for (const [type, names] of [["PBXSourcesBuildPhase", ["CalendarWidget.swift", "WidgetPalette.swift"]], ["PBXResourcesBuildPhase", fonts]]) {
        const refs = phases(ext, type).flatMap(phase => phase.files.map(ref =>
            unquote(sections.PBXFileReference[sections.PBXBuildFile[ref.value].fileRef].path)));
        check(names.every(name => refs.includes(widget + "/" + name)), "Missing widget source or font references.");
    }
    for (const name of [...fonts, "CalendarWidget.swift"]) {
        const source = path.join(project, name.endsWith(".swift") ? "widgets/calendar/ios" : "assets/fonts", name);
        check(fs.readFileSync(source).equals(fs.readFileSync(path.join(ios, widget, name))), "Outdated widget file: " + name);
    }
    check(text(widget + "/WidgetPalette.swift") === sdk.local("./plugins/with-calendar-widget.js").paletteSource(project),
        "Outdated generated widget palette.");
    return generatedHash(ios);
}

function podsHealthy(project) {
    const ios = path.join(project, "ios");
    const read = name => fs.readFileSync(path.join(ios, name), "utf8");
    try {
        const lock = read("Podfile.lock");
        const workspace = read("BubuDudu.xcworkspace/contents.xcworkspacedata");
        return stat(path.join(ios, "Pods"))?.isDirectory() && lock === read("Pods/Manifest.lock") &&
            workspace.includes("BubuDudu.xcodeproj") && workspace.includes("Pods/Pods.xcodeproj") &&
            [widget, "ExpoModulesCore", "ExpoSQLite", "hermes-engine"].every(pod => lock.includes("  - " + pod + " (")) &&
            read("Pods/Pods.xcodeproj/project.pbxproj").includes("CalendarWidgetModule.swift") &&
            read("Pods/Target Support Files/Pods-BubuDudu/expo-configure-project.sh").includes('"bubududu-calendar-widget"');
    } catch { return false; }
}

module.exports = { identity, IdentityError, validateConfig, validateProject, podsHealthy, runtime };
