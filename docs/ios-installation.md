# Installing BubuDudu on the iPhone

## Weekly installation

1. Connect the iPhone to the MacBook, unlock it and stay online.
2. Double-click `installbubududu.command` in the installation checkout in Finder.
3. Choose the connected iPhone in Expo's device picker. Keep the phone connected until Terminal reports success.
4. Open BubuDudu and check the calendar widget. Press Enter to close Terminal.

The installed Release runs without a Metro server. Apple Personal Team profiles expire seven days **from issuance**. Installing early can reuse a still-valid profile. Check the two expiry dates if reported. Installation success alone does not confirm a renewed week. See [Apple's account overview](https://developer.apple.com/help/account/basics/about-your-developer-account/) and [App Groups](https://developer.apple.com/documentation/xcode/configuring-app-groups).

## Safe migration

The old launcher stashes tracked changes before it fetches. **Do not double-click the old launcher to obtain the new one.** Wait until the installer changes are on `origin/main`. A maintainer should do this once on the MacBook.

1. In Terminal, change to the existing checkout. Review `git status --short --untracked-files=all`, `git diff --stat`, `git diff --cached --stat` and `git stash list`. Previous installs may have modified tracked native files or left untracked widget files. Preserve those files, ignored files and existing stashes.
2. The safest migration is a fresh sibling checkout. This works with a dirty or divergent checkout and leaves the entire old directory in place. Run the following from the old checkout. Choose an unused destination if that folder already exists.

   ```bash
   git clone --branch main --single-branch "$(git remote get-url origin)" "$HOME/BubuDudu-iPhone"
   cd "$HOME/BubuDudu-iPhone"
   git status --short --branch
   git ls-files --stage '*.command'
   ls -l installbubududu.command rebuildbubududu.command scripts/install-ios.cjs
   open .
   ```

3. Verify both launchers have Git mode `100755`. Replace any Finder alias to the old installer. Leave the old checkout intact until local edits, native customisations and stashes have been reviewed. Never restore old native snapshots over the installer workspace.
4. This app currently needs no private local env file for iOS. If production configuration requires local inputs, create a dedicated regular `.env.production.local` in the new checkout **only** with approved app build values. The file is ignored by Git and copied to the private build folder. Never put backend credentials or migration keys there. No other untracked env file is imported. Tracked root `.env` and `.env.production` are supported. The process inherits the Finder Terminal environment.
5. Verify `node -v`, `npm -v`, `npx -v`, `git --version`, `pod --version`, `xcode-select -p` and `xcodebuild -version` work in Terminal. The launcher preserves the inherited PATH and appends the standard Apple Silicon and Intel Homebrew directories. For a version manager, ensure the tools are available in a new Finder-launched Terminal. Use a compatible Node version for Expo SDK 54 and the same Xcode account, trusted phone, Developer Mode and team as before. No dependency installation in the checkout is needed.
6. Run the normal launcher in the **new** folder. The first build can take as long as a full build. Do not delete the existing app, sign out, change team or clear phone storage.

The updater rejects tracked or untracked checkout changes, missing local main, failed fetches and divergent history. It fetches the explicit main ref, switches to main, fast-forwards only, then checks branch and commit equality again. Build helpers load after the update. If Git replaces the running launcher or bootstrap, it releases the lock and restarts once with the same rebuild option. It never auto-stashes, resets, cleans or force-checks out development files.

## Local build state

In Finder use Go → Go to Folder and enter `~/Library/Developer/BubuDuduInstaller/`.

The checkout can have spaces in its path. The build folder avoids spaces because the installed React Native codegen and Expo Constants scripts pass unquoted paths to shell commands. A Mac home directory with whitespace is unsupported. An earlier pre-release workspace under Application Support will be left untouched. The first run at the new location prepares a new project.

| Item | Purpose |
| --- | --- |
| `project/` | Installer-owned snapshot of verified Git blobs, including a separate persistent `node_modules/`, `ios/`, Pods and `.expo/` |
| `state.json` | Atomic last-success record with commit, timestamp, identity, hashes, tool versions and readable profile dates |
| `latest.log` | Latest stage decisions, timings and result, without command output or environment dumps |
| `project/.expo/xcodebuild*.log` | Expo's local build diagnostics. Treat as private and redact before sharing |
| `.installer-owner`, `running/`, `*.incomplete` | Workspace ownership, exclusive run lock and interrupted-stage markers |

This workspace is disposable build state. **Never keep personal files or edit source there.** Synchronisation compares file contents against the fetched commit and removes stale files, including renamed paths, outside the reserved top-level generated directories. It skips both native snapshots. Added source symlinks, submodules and case collisions are rejected. Ordinary unchanged files keep their modification times. The same path and workspace allow Xcode to reuse its own DerivedData. No global caches are removed.

Allow several GB of free space for the duplicate dependency tree, Pods and Xcode products. Actual consumption varies. Check with `du -sh "$HOME/Library/Developer/BubuDuduInstaller"` and check free space with `df -h "$HOME"`. Xcode manages additional DerivedData separately. If the folder is damaged or ownership is uncertain, quit all installer and Xcode builds, then move **only** this installer folder aside in Finder and rerun. Keep the old folder until the new one works. A missing marker in a nonempty directory blocks automatic reuse.

## Installation decisions

Every successful path includes source verification, current production JavaScript and assets, a Release build, Apple-managed signing and an in-place device installation.

| Condition | npm | Native generation | CocoaPods |
| --- | --- | --- | --- |
| New, missing or incompatible success record | Locked install | Fresh iOS | Install |
| Unchanged, JS/TS or ordinary runtime image/font/SVG update | Reuse | Reuse | Reuse |
| Missing or damaged dependency tree with unchanged inputs | Locked install | Validate | Reintegrate |
| Package manifest, lockfile, relevant npm settings, Node/npm or patches change | Locked install | Fresh iOS | Install |
| Expo config, native environment, plugin, local iOS module, widget Swift, palette, widget fonts, icon or splash change | Reuse if valid | Fresh iOS | Install |
| Missing or inconsistent generated native project | Reuse if valid | Fresh iOS | Install |
| Missing workspace, Pods, bridge or mismatched pod manifests | Reuse | Reuse if valid | Repair once |
| Only DerivedData missing | Reuse | Reuse | Reuse |
| Manual rebuild | Locked install | Fresh iOS | Install |

Dependency preparation uses `npm ci --include=dev`. The installer runs the workspace's own Expo CLI with `prebuild --clean --platform ios --no-install` only when needed. It runs `pod install` separately and refreshes Expo's pod-check cache after successful validation. It avoids the npm preios hooks. Expo's normal dependency checks remain enabled. Neither Android generation nor pod updates are requested.

npm can list optional packages in `node_modules/.package-lock.json` even when it omits them on this Mac. The installer skips an optional package only if its directory is absent. Every installed package must have a readable `package.json` and a version matching both lockfiles. Required packages and essential Expo and React Native files must be present. If validation fails, Terminal and `latest.log` identify the first failing package or file and the reason. After a failed dependency installation, the normal launcher retries `npm ci` on the next run.

The production installer sets `USE_HERMES=1` and clears any inherited `USE_THIRD_PARTY_JSC` for prebuild, CocoaPods, Release builds and signing recovery. ExpoModulesCore 3.0.29 interprets `USE_HERMES=true` as a request for `React-jsc`. If the first install stopped there, rerun the normal launcher after updating. Without a successful installation record it repeats dependency installation, iOS generation and Pods. No CocoaPods repository update is needed for this error.

The generated host and extension must have the expected identifiers, automatic signing, team `AX9XZY792A`, App Group `group.com.vikeedough.bubududu.calendar`, extension dependency, embed phase, resources and native bridge. The installer uses Expo's signing helper to fill missing automatic signing settings only in a newly generated project. SDK 54 reads `ios.appleTeamId` while the app supplies `ios.teamId`. Conflicting identities are rejected. The original app configuration and development projects are unchanged.

The normal build is equivalent to `APP_VARIANT=prod npx expo run:ios --device <selected-udid> --configuration Release --no-bundler`. The picker runs once before this command. The installer owns `project/ios/.xcode.env.local` and pins it to the current Node executable. The production export still runs. No JS bundle cache is maintained by the installer. Only after a successful install and product check does the installer record the validated post-build project hash. A failed update can require repeating preparation on the next run.

The normal Expo command builds and installs in one operation. After it returns, the installer checks the bundle identifiers, executable declarations, binaries and profiles of the app and embedded widget. It also checks packaging if Expo fails after Xcode reports a successful build. During provisioning recovery, checks run before Expo installs the refreshed binary. Both embedded profiles must be present for recovery. A known expired or wrong-team profile blocks success. When a date cannot be decoded, the tool reports it as unknown and relies on Xcode and iOS for signing enforcement.

Expo resolves the app from raw Xcode output. The installer uses the current build's product exports for inspection. If they do not resolve to an existing `BubuDudu.app`, it queries the selected device's Release build settings for the host target. The saved `.expo/xcodebuild.log` has environment exports removed for privacy. Replaying Expo's path lookup on that log can truncate `BubuDuduCalendarWidget.appex` to a nonexistent `.app` path.

## Troubleshooting

- **MissingBundleExecutable** — Run the normal installer with the corrected plugin to regenerate and rebuild iOS. In the built product, `CFBundleExecutable` must name `BubuDudu` in the host and `BubuDuduCalendarWidget` in the embedded extension. Each must have a nonempty executable file of that name beside its `Info.plist`. Never edit a signed product.
- **Locked, disconnected or untrusted phone** — Unlock, reconnect, trust the Mac and retry. Choose the physical phone. If an installation succeeded but launching failed, open the app and verify it. A failed command leaves the previous success record intact.
- **Signing** — For a recognised missing/expired profile diagnostic, the installer requests one incremental `xcodebuild build` with `-allowProvisioningUpdates -allowProvisioningDeviceRegistration` for the selected device. It checks the fresh Release product, then passes it to Expo's `--binary` installer for the same phone. No manual signing or application deletion. The original Expo diagnostic remains in Terminal. Other failures stop. For account, certificate or capability errors, check Xcode → Settings → Accounts, then open `project/ios/BubuDudu.xcworkspace` in the installer folder. Inspect Signing & Capabilities on **both** targets. Avoid changing teams or bundle identifiers.
- **Git or network** — Restore connectivity or Git authentication. Do not install stale sources. For local edits follow Safe migration.
- **Interrupted build** — Run the normal installer again. A dead PID lock can be reclaimed. If another installation is reported, check for an active process first. Unexpected lock contents are left alone.
- **Build errors or full disk** — Check the first failing command and free space. Fix source errors in development. No automatic clean rebuild for these failures.
- **Manual full rebuild** — Double-click `rebuildbubududu.command` in the same checkout only for troubleshooting. It uses the same workflow, forces npm, fresh iOS generation and Pods, then cleans only the selected Xcode workspace/scheme's Release products before building. It cannot repair missing Apple permissions.
- **After Expo upgrades** — Recheck the local Expo CLI adapters for device selection, signing, pod cache and binary path resolution. They use SDK 54 internals. The build fails if those APIs are unavailable. Add newly introduced native resource inputs to `scripts/ios-workspace.cjs` and the installer tests.

## Physical-device acceptance and benchmarking

1. Record Mac, Xcode, Node, CocoaPods, iOS, connection method, commit and current app state. Back up important data. Note a known existing session, locally cached record, pending change if available and a widget event. Use the reported 20 minutes as an approximate historical comparison unless a timed baseline already exists.
2. Run the normal installer. Verify fresh iOS generation, one pod installation, production bundle ID `com.vikeedough.bubududu`, extension `com.vikeedough.bubududu.calendarwidget` and the expected team on each target. Compare the printed SHA with `git rev-parse HEAD origin/main` and check `git status --short` is clean.
3. Disconnect, turn off networking and cold-launch the app. Check session, cached data and offline changes. Reconnect and check calendar refresh, small/medium/large widgets, taps, month navigation and existing data. Confirm the device still has a single production installation.
4. Repeat on the same commit at least three times. Save each `latest.log` outside the workspace before running again. Confirm reuse messages, no npm/prebuild/pod work and substantially fewer compilation tasks in Expo's Xcode logs. Time from double-click to success, excluding the final Enter wait. Record device selection delays separately. Report the median warm total and range. **Under five minutes is a target.** Build, signing, selection and device transfer are measured as one stage.
5. On later approved main updates, verify a visible JS-only change does not trigger generation. Verify a widget palette or Swift change does. Exercise the manual rebuild once. Test a disconnected phone and ensure `state.json` does not advance on failure.
6. Record both profile expiration dates. Let them expire naturally, then repeat on the same commit with the same device and a valid Xcode login. Check for one selection, no clean/native regeneration, and a successful launch after disconnecting. Compare **both** new expiration dates with the previous dates. Only later valid expirations confirm an extended window. If unavailable, inspect the host and embedded extension profiles in the built product with Xcode or `security cms -D -i <profile> | plutil -extract ExpirationDate raw -`. Never share complete profiles. Record this real renewal run separately from warm same-day builds.

Windows tests cover decision logic, mocked build/install outcomes and temporary files. Expo template/config checks do not establish Swift compilation, Apple signing, data retention or physical-device performance.
