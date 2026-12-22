import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const root = path.resolve(__dirname, "../..");
const packageName = "bubududu-calendar-widget";
const bridge = "BubuDuduCalendarWidget";
const ios = path.join(root, "modules/calendar-widget/ios");
const cli = require.resolve("expo-modules-autolinking/bin/expo-modules-autolinking.js");

function autolink(command: string, ...args: string[]) {
    return execFileSync(process.execPath, [cli, command, "--platform", "apple", ...args], {
        cwd: root, encoding: "utf8",
    });
}

interface AppleModule {
    packageName: string;
    modules: string[];
    swiftModuleNames: string[];
}

let resolved: AppleModule[];
beforeAll(() => {
    resolved = JSON.parse(autolink("resolve", "--json")).modules;
});

test("Expo discovers one calendar bridge for both Debug and Release", () => {
    const packages = JSON.parse(autolink("search", "--json"));
    expect(packages[packageName].duplicates).toEqual([]);
    const matches = resolved.filter(mod => mod.packageName === packageName ||
        mod.modules.includes("CalendarWidgetModule") || mod.swiftModuleNames.includes(bridge));
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
        packageName,
        pods: [{ podName: bridge, podspecDir: ios }],
        swiftModuleNames: [bridge],
        modules: ["CalendarWidgetModule"],
        debugOnly: false,
    });
});

test("the podspec includes the public Swift type registered with Expo", () => {
    const specs = fs.readdirSync(ios).filter(name => name.endsWith(".podspec"));
    expect(specs).toEqual([bridge + ".podspec"]);
    const spec = fs.readFileSync(path.join(ios, specs[0]), "utf8");
    const podName = spec.match(/^\s*s\.name\s*=\s*['"]([^'"]+)['"]/m)?.[1];
    const moduleName = spec.match(/^\s*s\.module_name\s*=\s*['"]([^'"]+)['"]/m)?.[1] ?? podName;
    expect(podName).toBe(bridge);
    expect(resolved.find(mod => mod.packageName === packageName)?.swiftModuleNames).toEqual([moduleName]);
    expect(spec).toMatch(/^\s*s\.dependency\s+['"]ExpoModulesCore['"]/m);
    const pattern = spec.match(/^\s*s\.source_files\s*=\s*['"]([^'"]+)['"]/m)?.[1];
    expect(pattern).toBeDefined();
    expect(path.matchesGlob("CalendarWidgetModule.swift", pattern!)).toBe(true);
    const source = fs.readFileSync(path.join(ios, "CalendarWidgetModule.swift"), "utf8");
    const declaration = source.match(/\bpublic\s+class\s+(\w+)\s*:\s*Module\b/);
    expect(resolved.find(mod => mod.packageName === packageName)?.modules).toEqual([declaration?.[1]]);
    expect(source).toContain('Name("BubuDuduCalendarWidget")');
});

test("the SDK-generated provider imports the bridge and registers it in both configurations", () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "BubuDudu-provider-"));
    try {
        const target = path.join(temp, "ExpoModulesProvider.swift");
        autolink("generate-modules-provider", "--target", target, "--app-root", root,
            "--packages", ...resolved.map(mod => mod.packageName));
        const swift = fs.readFileSync(target, "utf8");
        const imports = /^\s*import\s+BubuDuduCalendarWidget\s*$/gm;
        expect(swift.match(imports)).toHaveLength(1);
        expect(swift).not.toMatch(/\bimport\s+BubuDuduCalendarWidgetExtension\b/);
        // Evaluate the SDK's configuration guards without depending on other modules or their order.
        for (const debug of [true, false]) {
            const active = swift.replace(/#if EXPO_CONFIGURATION_DEBUG\b([\s\S]*?)#endif/g, (_, body: string) => {
                const [debugOnly, release = ""] = body.split("#else");
                return debug ? debugOnly : release;
            });
            expect(active.match(imports)).toHaveLength(1);
            const classes = active.match(/func getModuleClasses\(\)[^{]*\{([^}]*)\}/)?.[1];
            expect(classes?.match(/\bCalendarWidgetModule\.self\b/g)).toHaveLength(1);
        }
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
});

test.each(["prod", "dev"])("fresh and repeated %s projects declare the widget executable and keep Swift modules separate", variant => {
    const output = execFileSync(process.execPath, ["scripts/validate-ios-calendar-widget.cjs", variant], {
        cwd: root, encoding: "utf8", stdio: "pipe",
    });
    expect(output).toContain("PASS " + variant);
}, 60000);
