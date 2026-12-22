// Use Expo's bundled template and config compiler without installing Pods or
// touching the checkout's native projects. This does not compile Swift.
/* global __dirname, __filename */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const plist = require("@expo/plist").default;
const xcode = require("xcode");
const { runtime, validateProject } = require("./ios-native.cjs");

const widget = "BubuDuduCalendarWidget";
const extensionModule = "BubuDuduCalendarWidgetExtension";
const unquote = value => String(value ?? "").replaceAll('"', "");

function configurations(project, target) {
    const refs = project.pbxXCConfigurationList()[target.buildConfigurationList].buildConfigurations;
    const configs = refs.map(ref => project.pbxXCBuildConfigurationSection()[ref.value]);
    assert.deepEqual(configs.map(config => config.name).sort(), ["Debug", "Release"]);
    return configs;
}

// Both product names are valid Swift identifiers, so Xcode's default module
// name is the product name unless the project or target overrides it.
function swiftModule(settings) {
    return unquote(settings.SWIFT_MODULE_NAME ?? settings.PRODUCT_MODULE_NAME ?? settings.PRODUCT_NAME);
}

async function validateVariant(root, templateDirectory, variant) {
    process.env.APP_VARIANT = variant;
    const sdk = runtime(root);
    const { exp } = sdk.local("@expo/config").getConfig(root);
    const platforms = ["ios"];
    const { templateChecksum } = await sdk.cli("prebuild/updateFromTemplate").cloneTemplateAndCopyToProjectAsync({
        projectRoot: root, platforms, exp, templateDirectory,
        template: { type: "file", uri: require.resolve("expo/template.tgz") },
    });
    const cli = require.resolve("expo-modules-autolinking/bin/expo-modules-autolinking.js");
    const resolved = JSON.parse(cp.execFileSync(process.execPath, [cli, "resolve", "--platform", "apple", "--json"],
        { cwd: root, encoding: "utf8" }));
    const bridges = resolved.modules.filter(mod => mod.packageName === "bubududu-calendar-widget");
    assert.equal(bridges.length, 1);
    const [bridge] = bridges;
    assert.deepEqual(bridge.swiftModuleNames, ["BubuDuduCalendarWidget"]);
    const hostName = variant === "prod" ? "BubuDudu" : "BubuDuduDev";
    const bundle = variant === "prod" ? "com.vikeedough.bubududu" : "com.vikeedough.bubududu.dev";
    assert.equal(exp.ios.bundleIdentifier, bundle);
    for (let pass = 1; pass <= 2; pass++) {
        await sdk.cli("prebuild/configureProjectAsync").configureProjectAsync(root, { platforms, exp, templateChecksum });
        const group = `group.${bundle}.calendar`;
        const project = xcode.project(path.join(root, "ios", hostName + ".xcodeproj/project.pbxproj"));
        project.parseSync();
        const sections = project.hash.project.objects;
        const host = project.getFirstTarget();
        assert.equal(unquote(host.firstTarget.name), hostName);
        for (const { buildSettings } of configurations(project, project.getFirstProject().firstProject)) {
            assert.equal(buildSettings.PRODUCT_MODULE_NAME, undefined, "Module override must be extension-only");
            assert.equal(buildSettings.SWIFT_MODULE_NAME, undefined, "Unexpected project-wide Swift module override");
        }
        for (const { buildSettings: settings } of configurations(project, host.firstTarget)) {
            assert.equal(unquote(settings.PRODUCT_BUNDLE_IDENTIFIER), bundle);
            assert.equal(unquote(settings.PRODUCT_NAME), hostName);
            assert.equal(swiftModule(settings), hostName);
        }
        const targets = Object.entries(project.pbxNativeTargetSection()).filter(([, target]) => unquote(target.name) === widget);
        assert.equal(targets.length, 1);
        const [targetId, target] = targets[0];
        assert.equal(unquote(target.productType), "com.apple.product-type.app-extension");
        assert.equal(unquote(sections.PBXFileReference[target.productReference].path), widget + ".appex");
        for (const { name, buildSettings: settings } of configurations(project, target)) {
            assert.equal(unquote(settings.PRODUCT_NAME), widget);
            const moduleName = swiftModule(settings);
            assert.ok(!bridge.swiftModuleNames.includes(moduleName), `${variant} ${name} pass ${pass}: Swift module collision with ${moduleName}`);
            assert.equal(unquote(settings.PRODUCT_MODULE_NAME), extensionModule);
            assert.equal(moduleName, extensionModule);
            assert.equal(unquote(settings.PRODUCT_BUNDLE_IDENTIFIER), `${bundle}.calendarwidget`);
            assert.equal(unquote(settings.DEVELOPMENT_TEAM), "AX9XZY792A");
            assert.equal(unquote(settings.CODE_SIGN_STYLE), "Automatic");
            assert.equal(settings.APPLICATION_EXTENSION_API_ONLY, "YES");
            assert.equal(String(settings.IPHONEOS_DEPLOYMENT_TARGET), "15.1");
        }
        for (const [type, expected] of [["PBXSourcesBuildPhase", 2], ["PBXResourcesBuildPhase", 2], ["PBXFrameworksBuildPhase", 2]]) {
            const phaseIds = target.buildPhases.filter((ref) => sections[type]?.[ref.value]);
            assert.equal(phaseIds.length, 1, type);
            const phase = sections[type][phaseIds[0].value];
            assert.equal(phase.files.length, expected, `${type} file count`);
            for (const file of phase.files) {
                const buildFile = sections.PBXBuildFile[file.value];
                assert.ok(buildFile, `${type} build reference`);
                assert.ok(sections.PBXFileReference[buildFile.fileRef], `${type} file reference`);
            }
        }
        assert.equal(host.firstTarget.dependencies.filter(ref => sections.PBXTargetDependency[ref.value]?.target === targetId).length, 1);
        const embedded = host.firstTarget.buildPhases.flatMap(ref => sections.PBXCopyFilesBuildPhase?.[ref.value]?.files ?? []);
        assert.equal(embedded.filter(ref => sections.PBXBuildFile[ref.value]?.fileRef === target.productReference).length, 1);
        const directory = path.join(root, "ios/BubuDuduCalendarWidget");
        const info = plist.parse(fs.readFileSync(path.join(directory, "BubuDuduCalendarWidget-Info.plist"), "utf8"));
        const entitlements = plist.parse(fs.readFileSync(path.join(directory, "BubuDuduCalendarWidget.entitlements"), "utf8"));
        assert.equal(info.CFBundleExecutable, "$(EXECUTABLE_NAME)", `${variant} pass ${pass}: widget Info.plist must declare CFBundleExecutable as $(EXECUTABLE_NAME)`);
        assert.equal(info.CFBundleName, "$(PRODUCT_NAME)");
        assert.equal(info.CFBundleIdentifier, "$(PRODUCT_BUNDLE_IDENTIFIER)");
        assert.equal(info.CFBundlePackageType, "XPC!");
        assert.equal(info.CFBundleShortVersionString, exp.version);
        assert.equal(info.CFBundleVersion, "$(CURRENT_PROJECT_VERSION)");
        assert.equal(info.NSExtension.NSExtensionPointIdentifier, "com.apple.widgetkit-extension");
        assert.equal(info.CalendarWidgetAppGroup, group);
        assert.equal(info.CalendarWidgetURL, `${exp.scheme}://calendar-widget`);
        const hostInfo = plist.parse(fs.readFileSync(path.join(root, "ios", hostName, "Info.plist"), "utf8"));
        const hostEntitlements = plist.parse(fs.readFileSync(path.join(root, "ios", hostName, hostName + ".entitlements"), "utf8"));
        assert.deepEqual(hostEntitlements["com.apple.security.application-groups"], [group]);
        assert.equal(hostInfo.CalendarWidgetURL, `${exp.scheme}://calendar-widget`);
        assert.deepEqual(entitlements["com.apple.security.application-groups"], [group]);
        for (const font of info.UIAppFonts) assert.ok(fs.existsSync(path.join(directory, font)));
        const swift = fs.readFileSync(path.join(directory, "CalendarWidget.swift"), "utf8");
        assert.ok(swift.includes(".supportedFamilies([.systemSmall, .systemMedium, .systemLarge])"));
        for (const snippet of ["@available(iOS 17.0, *)", "if #available(iOS 17.0, *)", "CalendarMonthIntent: AppIntent",
            "openAppWhenRun: Bool = false", "Button(intent: CalendarMonthIntent(previous ? -1 : 1))", "Button(intent: CalendarMonthIntent(0))",
            "CalendarStorage.pinned()", "calendar-month.json", "bounds.includes(target)", "CalendarStorage.load(), 35",
            "date == entry.day", "alignment: multi ? .center : .leading", ".allowsHitTesting(false)", "Link(destination: itemURL(date))",
            ".truncationMode(.tail)", "row >= 62 ? 3", "values.isExcludedFromBackup = true"]) assert.ok(swift.includes(snippet), snippet);
        assert.ok(swift.indexOf("try JSONEncoder().encode(target).write") < swift.indexOf("WidgetCenter.shared.reloadTimelines"));
        assert.doesNotMatch(swift, /Supabase|URLSession/);
    }
    // Exercise the installer's production checks on the disposable project only.
    if (variant === "prod") validateProject(root, sdk, true);
    console.log(`PASS ${variant} Debug and Release, fresh and repeated generation, distinct Swift modules and embedded widget`);
}

async function validate(variant) {
    if (!variant) {
        // Expo image-utils caches absolute paths by image hash for the life
        // of the process. Each fresh project needs its own cache.
        for (const name of ["prod", "dev"]) {
            cp.execFileSync(process.execPath, [__filename, name], { stdio: "inherit" });
        }
        console.log("Xcode compilation and device rendering still require macOS.");
        return;
    }
    assert.ok(["prod", "dev"].includes(variant));
    const projectRoot = path.resolve(__dirname, "..");
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "BubuDudu-widget-"));
    const root = path.join(temp, "project");
    const modules = path.join(root, "node_modules");
    try {
        fs.mkdirSync(root);
        for (const entry of ["app.config.js", "app.json", "package.json", "eas.json", "constants", "plugins", "widgets", "assets", "modules"]) {
            fs.cpSync(path.join(projectRoot, entry), path.join(root, entry), {
                recursive: true, filter: source => !["build", "node_modules", ".gradle"].includes(path.basename(source)),
            });
        }
        fs.symlinkSync(path.join(projectRoot, "node_modules"), modules, process.platform === "win32" ? "junction" : "dir");
        await validateVariant(root, path.join(temp, "template"), variant);
    } finally {
        if (fs.lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(modules);
        fs.rmSync(temp, { recursive: true, force: true });
    }
}
validate(process.argv[2]).catch((error) => { console.error(error); process.exitCode = 1; });
