# Guide: setup (platform-aware)

You are configuring a mobile-QA workspace by **analyzing this project**. The mechanical part is already done: `glight setup` has scaffolded the `.mobile-automator/` tree (scenarios, screenshots, results) and written a starter `config.json`. **This guide completes the project analysis** — you inspect the codebase, infer each fact, confirm anything uncertain with the user, and PERSIST every finding with `glight config set <key> <value>`. Read each value back with `glight config get <key>` to confirm it landed.

You are doing LLM analysis work, not running a fixed script. Read real project files, reason about what you find, and only ask the user when a value genuinely cannot be inferred.

## How to persist a finding

Every analysis result is stored in the workspace config:

```
glight config set <key> <value>
```

For list-valued keys (e.g. `protected_directories`), pass a comma-separated value. Run `glight schema config` to see the declared type of any key. When a value is uncertain, confirm it with the user before persisting. When you truly cannot infer a value, ask the user directly and persist their answer.

## Prebuilt app only (no source)

If the project has only a built app artifact (an `.apk`, `.app` or `.ipa`) and no source, the file-reading steps below have nothing to read. Learn the app from the device instead:

1. Ask the user for the app identifier and persist it as section 3 describes: `android_package` for an Android build, `ios_bundle_id` for an iOS one.
2. Install and launch the app: `glight install <path>`, then `glight launch <appId>`.
3. Move through its main screens and read each with `glight elements` to infer the business domain, the business-critical paths and the loading indicators. Confirm each with the user before persisting it.
4. There is no source to protect, so persist an empty list: `glight config set protected_directories "[]"`.

Ask the user for anything nothing on the device proves (the platform, build system, build command, architecture), and leave a value unset when neither the app nor the user can supply it.

## 1. Detect the platform

Inspect the project files to determine the mobile platform. First honor any `.gitignore` patterns, then run these checks in order and stop at the first match:

- **Flutter** — `pubspec.yaml` at the root with `flutter` in `dependencies`/`environment`.
- **React Native** — `package.json` with `react-native` in `dependencies`/`devDependencies`.
- **Kotlin Multiplatform** — `build.gradle.kts`/`build.gradle` declaring the `kotlin("multiplatform")` plugin, or `shared/` / `composeApp/` source sets (`commonMain/`, `androidMain/`, `iosMain/`).
- **Compose Multiplatform** — the `org.jetbrains.compose` plugin or a `composeApp/` `commonMain/` with `@Composable` functions.
- **Android Native** — `build.gradle`/`build.gradle.kts` with the `com.android.application` plugin, or `AndroidManifest.xml`.
- **iOS Native** — `*.xcodeproj` / `*.xcworkspace`, `*.swift`/`*.m` sources, or `Info.plist`.

If none match, ask the user which platform this is. Confirm the detected platform with the user, then persist it:

```
glight config set platform <platform>
```

## 2. Discover build environments

Scan the project's build configuration for named environments, scoped to the detected platform:

- **Gradle-based projects** — read the app/module build file; extract `productFlavors` (names + any `applicationIdSuffix`) and `buildTypes` (e.g. `debug`, `release`, `staging`). Compile the cross-product (e.g. `stagingDebug`, `productionRelease`).
- **Xcode-based projects** — list build schemes (`*.xcscheme`) and per-configuration `*.xcconfig` files; treat each configuration as an environment.
- **Flutter** — look for `--dart-define` patterns, flavor configs, and env files (`.env.staging`, `lib/flavors/`, `flutter_dotenv` / `envied`).
- **React Native** — look for `.env*` files, env-specific `package.json` scripts, and `react-native-config` / `react-native-dotenv`.

Deduplicate the result. If none are found, default to `production, staging, development`. Confirm with the user, then persist:

```
glight config set environments <env1,env2,...>
```

The comma-separated value is stored as a JSON list.

## 3. Infer the app package

Read the application identifier from the build files, scoped to the platform:

- **Android module** — base `applicationId` from the app build file's `defaultConfig`, plus any flavor/buildType `applicationIdSuffix`. Persist with `glight config set android_package <id>`.
- **Apple target** — `PRODUCT_BUNDLE_IDENTIFIER` from the Xcode project (`project.pbxproj`/`*.xcconfig`) or `CFBundleIdentifier` in `Info.plist`. Persist with `glight config set ios_bundle_id <id>`.
- **Cross-platform projects** — persist both the Android `android_package` and the Apple `ios_bundle_id`.

If you cannot infer the identifier, ask the user for it (`e.g. com.example.myapp`), then persist. Confirm any inferred value with the user first.

## 4. Capture project knowledge

Infer each of the following from the codebase, confirm uncertain values with the user, and persist each one.

- **Project name** — from `settings.gradle*` `rootProject.name`, `pubspec.yaml` `name`, `package.json` `name`, the `*.xcodeproj` name, or the root directory name. Persist: `glight config set project_name <name>`.
- **Platform details** — versions like `minSdk`/`targetSdk`/`compileSdk` (Gradle) or the deployment target (Xcode); format as e.g. `"Android (minSdk 24, targetSdk 34)"` or `"iOS (deployment target 16)"`. Persist: `glight config set platform_details "<details>"`.
- **Build system** — `"Gradle (AGP)"`, `"Xcode"`, `"Flutter CLI + Gradle + Xcode"`, or `"Metro + Gradle + Xcode"`. Persist: `glight config set build_system "<system>"`.
- **Build command** — the default debug/development build command (e.g. `./gradlew assembleDemoDebug`, `flutter build apk --flavor demo`, `npx react-native run-android`, or `xcodebuild -scheme <scheme>`). Persist: `glight config set build_command "<command>"`.
- **Architecture** — infer from directory and class naming (`viewmodel/` → MVVM; `repository/`+`usecase/`+`domain/`+`data/` → Clean Architecture; `bloc/`/`cubit/` → BLoC; `reducer/`/`store/` → Redux/MVI; `presenter/`/`interactor/` → MVP/VIPER). Combine findings (e.g. `"MVVM with Clean Architecture"`). If unclear, ask the user. Persist: `glight config set architecture "<pattern>"`.
- **Business domain** — read `README.md`, app-store metadata, `pubspec.yaml`/`package.json` description, or the app display name to infer a one-sentence domain description. If you cannot tell, ask the user. Persist: `glight config set business_domain "<one sentence>"`.
- **Business-critical paths** — analyze navigation graphs, route/deep-link definitions, screen/Activity/Fragment/ViewController/page definitions, and feature modules to find the most important user flows (login, signup, onboarding, checkout, payment, search, profile, …). Confirm the list with the user. Persist a comma-separated value (stored as a list): `glight config set business_critical_paths "<onboarding, login, checkout>"`.
- **Loading indicators** — grep for loading widgets/components (progress indicators, spinners, shimmer/skeleton placeholders) and any `*Loading*`/`*Spinner*`/`*Shimmer*`/`*Skeleton*` classes. Persist the found names, or a description like `"progress bars, spinners, shimmer effects"` if none found. Persist: `glight config set loading_indicators "<list>"`.
- **Protected directories** — list the source directories the QA tooling must NEVER modify (e.g. `app/src/`, `lib/`, `src/`, `shared/`, `composeApp/`, `iosApp/`). Confirm with the user. Persist a comma-separated value (stored as a list): `glight config set protected_directories "<app/src/, lib/, core/>"`.

## 5. Device engine (check once a device is connected)

Check this on Android only. On iOS keep the default: the symptoms below are confirmed on Android, and iOS simulators use `mobilecli` whatever `engine` says.

Leave `engine` at its default unless the element list is wrong. With a device connected and the app on a screen that has a text field or tabs, run `glight elements`. If it misses the label of a text field you can see, or lists content from a tab that is not showing — common with apps that draw their own UI — switch engines:

```
glight config set engine legacy
```

Follow the `hint` the command prints, then run `glight elements` again. If nothing improved, switch back with `glight config set engine mobilecli` and tell the user what is still wrong. Flutter on Android is the confirmed case; the framework alone is not a reason to switch. The legacy engine hides inactive-tab content on every Android version tested, but recovers text-field labels only from Android 16 / API 36 (not on API 35 or older; measured on API 33, 34 and 35); if the tab content is fixed but a label stays missing on an older Android version, keep `legacy` and tell the user the label gap is the Android version. Switching either way clears any pinned device, because the engines name Android devices differently; re-select it with `glight devices` and `glight devices use <id>`.

## 6. Confirm the config

Read the persisted values back with `glight config get <key>` for each finding, and present a concise summary to the user. The workspace is now analyzed and configured: `glight guide generate` and `glight guide execute` will read these values to drive scenario authoring and execution.

## Operational Boundaries

### DO

- Inspect real project files before inferring any value.
- Persist every finding with `glight config set <key> <value>` and verify with `glight config get`.
- Ask the user directly for any value that cannot be inferred, and confirm uncertain inferences.

### DON'T

- Modify app source code — this guide only reads it and writes the workspace config.
- Re-scaffold the workspace — `glight setup` already created the directory tree and starter config.
- Invent a value you cannot find evidence for — ask the user instead.
