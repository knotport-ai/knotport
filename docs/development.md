# Knotport development environment

## Prerequisites

Use Node 24 and pnpm 12.18.0. Node 24.22.3 is the bundled runtime pin and the version to use when reproducing its checks. The root lockfile also pins Bun 1.4.4 for checks that use Bun.

Native dependencies need Python 3 and a C++ toolchain. Use Xcode or its Command Line Tools on macOS, Visual Studio Build Tools with the desktop C++ workload on Windows, or the equivalent compiler and Electron libraries on Linux. The macOS contributor build also uses the Swift toolchain and macOS SDK, Rust and Cargo, and the WebP tool `cwebp`.

## Install dependencies

Run the commands below from the repository root. The macOS contributor recipe requires a project-local dependency layout.

```bash
KNOTPORT_PNPM_GLOBAL_VIRTUAL_STORE=0 pnpm install --frozen-lockfile
```

In PowerShell, set `$env:KNOTPORT_PNPM_GLOBAL_VIRTUAL_STORE = '0'` before running `pnpm install --frozen-lockfile`. The root postinstall builds workspace packages and prepares native dependencies. The install's prepare step invokes Husky. See the [contributor guide](../.github/CONTRIBUTING.md#local-checks-and-ci) for the hook and CI scope.

Install the mobile workspace separately when working on mobile or building the mobile web bundle, including as part of a desktop build:

```bash
pnpm -C mobile install --frozen-lockfile
```

Mobile has its own lockfile and postinstall. An install with `--ignore-scripts` checks dependency resolution and linking only. Native modules and generated inputs still need their normal setup before a build or launch.

## Source and runtime requirements

Use a Git checkout with a valid `HEAD` for CLI and daemon builds. The builders record the full commit in the outputs. Source files and dependency locks alone are sufficient for read-only checks such as the contributor build plan.

The current source snapshot lacks some artwork imported by the desktop renderer and mobile web bundle. Those builds require the actual assets, including when the mobile web bundle is built for the desktop daemon. The daemon's runtime preflight also needs an isolated environment that can allocate a private PTY. Full packaging and launch remain unverified.

Generate and verify the bundled CLI guides before a desktop build or first launch:

```bash
pnpm run prepare:contributor
```

Once the runtime and assets are available, start with an empty, disposable desktop profile:

```bash
KNOTPORT_BACKGROUND_LAUNCH=1 pnpm dev:fresh
```

In PowerShell, set `$env:KNOTPORT_BACKGROUND_LAUNCH = '1'` before running `pnpm dev:fresh`. Omit profile seeding options and use synthetic data for verification and captures.

## Unsigned macOS contributor build

The provisional unpacked contributor recipe selects the architecture of the host Mac, Apple Silicon or Intel. Inspect the command sequence and required paths without building:

```bash
pnpm run build:contributor:mac --plan
```

For a build, start from a clean Git checkout with the required dependencies and assets, including the host architecture's Agent Browser dependency. The recipe generates icons from the checked-in day and night artwork. It rejects existing `out` and native build directories.

Keep the inventory in a separate JSON file and pass its absolute path. The top-level keys are `app` and `resources`. Each `app` row names one project-relative file. Each `resources` row supplies a project-relative source and the destination relative to the app's Resources directory. For example:

```json
{
  "app": [{ "file": "out/renderer/assets/example.js" }],
  "resources": [
    {
      "source": "node_modules/example/package.json",
      "file": "node_modules/example/package.json"
    }
  ]
}
```

Replace the examples with the exact files required by the build. List additional app chunks and runtime files, including bundled module files and the contents of the computer-use and menu-bar helper bundles. Use individual files without globs or duplicate entries. The recipe adds the core app entries, guard and other required native executables, and the selected daemon template files from its generated manifest. The staging and Builder checks verify file presence, checksums, and required executable modes.

The recipe disables signing identity discovery and configures Electron Builder without signing, notarization, or publishing. The computer-use helper takes its contributor build path, which skips the signing step and suppresses automatic ad-hoc linker signing for that helper executable. Other native tools can still carry metadata supplied by their normal linker defaults.

When the required inputs are ready, run:

```bash
pnpm run build:contributor:mac --inventory /absolute/path/to/inputs.json
```

The unpacked output goes to `out/unsigned-package`. It carries one copy of the phone page, which a server package gets back when it is assembled, Chromium's locales for Knotport's own UI languages only, and Swift helpers for the package's architecture alone. A local macOS package keeps its data in `~/Library/Application Support/knotport-local`, and `pnpm dev` or `pnpm start` keeps its own in a `knotport-dev` folder, so neither can change the installed app's sign-in or bot keys. Set `KNOTPORT_ALLOW_RELEASE_USER_DATA=1` only when you mean to share the installed app's data. Verify the guard, daemon, and runtime for the target Mac before using the bundle. Published builds are available through the channel described in the [README](../README.md) when released.

### Public macOS update artifacts

Use a clean Apple silicon checkout, the project-local dependency layout and the reviewed inventory above, including the runtime dependencies of `electron-updater`. Allow 20 GiB free. Set `APPLE_TEAM_ID` and `CSC_NAME` to the team and the exact Developer ID Application common name or 40-hex SHA-1 fingerprint in the signing keychain. Pin the fingerprint if names collide. The build compiles that team into the app, which updates itself only while its own signature names the same team. Use `APPLE_KEYCHAIN_PROFILE` for notarization or supply `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD` through the release environment.

```bash
VERSION=$(node -p "require('./package.json').version")
pnpm run release:mac preflight --version "$VERSION"
pnpm run release:mac build --version "$VERSION" --inventory /absolute/path/to/inputs.json
pnpm run release:mac verify --version "$VERSION" --previous-app /path/to/previous/Knotport.app
pnpm run release:mac publish --version "$VERSION" --previous-app /path/to/previous/Knotport.app
```

Append `--dry-run` to preview a stage without contacting services, building or signing. Preflight checks credentials, disk space and the previous public manifest. Build signs, notarizes and staples the app before creating the ZIP and DMG in `dist/public-mac-release`. It notarizes and staples the signed image and finalizes `latest-mac.yml`. Build and publish both run verification. The optional `--previous-app` adds the prior bundle's designated requirement to both built-in compatibility checks.

Verification requires the exact Darwin floor `22.6.0` and checks the feed, protocol, Gatekeeper, tickets, nested signatures, helper IDs, Finder layout and matching binaries in the mounted image and extracted ZIP. Before publishing, authenticate `gh` and confirm the reviewed remote tag `v$VERSION` points to HEAD. Publish uploads all three assets to a new draft, checks GitHub sizes and SHA-256 digests, and rechecks the exact remote tag and current Latest release immediately before promotion. A changed tag or competing release stops promotion. A failed upload or mismatch leaves the draft unpublished. Inspect it before retrying. After publication the command checks Latest and anonymously downloads each asset to verify HTTP 200, length and SHA-256. A failure at this point requires inspecting the live release.

Run `bun test ./config/scripts/release/publication/verify-public-mac-update.mjs` for the offline naming, release-selection, and restart fixtures.

Run the updater and draft checkpoint fixtures serially with Node 22. They use fake Electron and storage APIs.

```bash
node --experimental-transform-types --test --test-concurrency=1 config/scripts/release/publication/verify-public-mac-update-lifecycle.mjs
node --test config/scripts/release/publication/verify-public-mac-artifacts.mjs
```

## Linux packages

`build:linux` builds an x64 AppImage and an x64 `.deb`. Run it in the Ubuntu 20.04 container, which keeps every bundled binary on glibc 2.31. The host needs an x86_64 Docker daemon and about 20 GB of free disk:

```bash
config/docker/linux-desktop-build/build-in-container.sh
```

The packages go to `dist/Knotport-<version>-x64.AppImage` and `dist/Knotport-<version>-amd64.deb`. The build extracts both and checks every ELF file and `.node` addon against the glibc floor, refuses binaries for other platforms, and checks the desktop entry and the native helpers. To check packages again, pass them to `config/scripts/desktop-distribution/linux/verify-linux-packages.mjs`. After a full build, `pnpm run build:linux --skip-compile` repeats only the packaging.

The packages carry the daemon for `linux-x64-glibc` remote hosts only. They have no update feed: Settings and the Help menu link to the downloads page instead.

- **`.deb`** installs to `/opt/Knotport`, registers `knotport://` links, and adds the `knotport-ide` command. Install it with `sudo apt install ./Knotport-<version>-amd64.deb`, so that apt also installs the recommended `bubblewrap`.
- **AppImage** includes the pinned Node for its background daemon. Without FUSE, start it with `--appimage-extract-and-run`. It does not register a desktop entry or `knotport://` links by itself. Where user namespaces are restricted, its launcher turns off Chromium's own sandbox; the `.deb` keeps it on.

### Agent sandbox on Linux

Agents that run in the workspace sandbox need Bubblewrap 0.8 or newer and unprivileged user namespaces. When one is missing, the refused chat names the problem under Details, and `knotport-ide vm env doctor` reports it. Ubuntu 24.04 blocks user namespaces for programs without an AppArmor profile. Turn on the one Ubuntu ships for Bubblewrap:

```bash
sudo apt install bubblewrap apparmor-profiles
sudo ln -s /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
```

Computer Use can read windows and use their labeled controls on Wayland, but typing and pointer input need an X11 session.

## Verify a change

For documentation, check tracked local guide links:

```bash
pnpm run check:readme-local-links
```

With dependencies installed, use `pnpm exec oxfmt --check` followed by the Markdown files you changed. For code changes, select the relevant unit test and type checker. For example:

```bash
pnpm test src/shared/agent-status/presentation/internal-turn-xml.test.ts --maxWorkers=2
pnpm tc:node
```

The standard test command prepares workspace packages and the Node native runtime. Use `pnpm tc:web` for renderer code and `pnpm tc:cli` for CLI code. Record the intended behavior and its acceptance checks in the [development issue template](development/issue-template.md). See the [contributor guide](../.github/CONTRIBUTING.md) for pull request expectations.

### Manual cross-version wire tests

List the files selected by the dedicated runner without executing either test.

```bash
pnpm exec vitest list --filesOnly --config config/vitest.cross-version-wire.config.mjs
```

The runner covers the worktree identity downgrade and paired E2EE handshake suites. The ordinary unit runner leaves these out. In checkouts without the dedicated CI workflows, the test-runner check reports their manual mapping.

For a full run, install the root dependencies, build workspace packages with `pnpm run build:packages`, and use a disposable Git checkout with complete, trusted local release snapshots. The downgrade suite needs the `v1.4.199` tag. The handshake suite uses the newest stable desktop tag by default, or a local ref set with `KNOTPORT_CROSS_VERSION_BASELINE_REF`. A snapshot without those refs cannot verify compatibility. The tests create temporary release checkouts and can fetch missing objects or prepare missing dependencies. Leave them at file listing when working offline without those inputs.

Run the full suite explicitly with `pnpm run test:cross-version-wire` after preparing that environment.

### Manual network CLI tests

The network CLI is a standalone npm package under `packages/knotport-network-cli`. It uses Node 20 or newer, npm, and the package-local development dependencies declared in its manifest. Provision TypeScript 5.7 or a later 5.x release and Node 22 type declarations in the package before running the tests. The root pnpm workspace does not provision these dependencies.

From that package directory, run:

```bash
npm test
```

This builds the CLI, marks the generated entry executable, and runs the Node tests matching `tests/*.test.mjs`. Use an isolated environment with an empty home and synthetic data. The integration suite runs an HTTP mock on `127.0.0.1` and needs permission to bind and connect to that local mock.

If the environment cannot allocate the loopback mock, run the configuration tests separately from the package directory:

```bash
npm run build
node --test tests/config.test.mjs
```

### Workflow contract tests

The hosted contract suites cover the main-push workflow and PR test-line-count bootstrap and publication behavior. They require the matching reviewed workflow files and entry scripts. In a checkout that supplies those inputs, run `pnpm run test:hosted-workflow-contracts` explicitly. The current source snapshot lacks those inputs. The ordinary unit suite covers portable response parsing, retry budgets, and lint reporting with synthetic data.
