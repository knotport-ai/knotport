# Packaged worker first-command smoke

Use the completed unsigned macOS contributor bundle and a private, short directory created with `mktemp -d /tmp/kws.XXXXXX`. Copy the bundle into that directory for this run. The copy must have `LSUIElement=true` and a unique `CFBundleIdentifier` ending in `.smoke.<uuid>` before launch. Prepare those values in the disposable bundle before running it. Keep the normal archive, bundled CLI, `knotport-guard`, and `knotportd-rs` intact.

From the checkout, prepare the fixture with Node. Use the physical path to the scratch directory if its parent is a symlink.

```sh
node tests/tools/packaged-worker-smoke/run.mjs prepare "$scratch" "$test_app"
```

Start the app executable directly in serve mode with `--serve --serve-bind 127.0.0.1 --serve-port 0 --serve-no-pairing`, `--password-store=basic`, `--use-mock-keychain`, and `-ApplePersistenceIgnoreState YES`. Use an empty inherited environment and the following values.

```sh
HOME="$scratch/home"
CFFIXED_USER_HOME="$scratch/home"
TMPDIR="$scratch/tmp"
PATH="$scratch/provider:/usr/bin:/bin"
KNOTPORT_E2E_HOME_DIR="$scratch/home"
KNOTPORT_E2E_USER_DATA_DIR="$scratch/profile"
KNOTPORT_USER_DATA_PATH="$scratch/profile"
KNOTPORT_E2E_HEADLESS=1
KNOTPORT_BACKGROUND_LAUNCH=1
KNOTPORT_SKIP_MANAGED_AGENT_HOOKS=1
KNOTPORT_DIAGNOSTICS_DISABLED=1
KNOTPORT_TELEMETRY_DISABLED=1
KNOTPORT_CLI_INSTALL_PATH="$scratch/tmp/no-install/knotport"
GIT_CONFIG_NOSYSTEM=1
GIT_CONFIG_GLOBAL=/dev/null
GIT_TERMINAL_PROMPT=0
NODE_PATH=
```

Use a disposable runner with external networking blocked and with no real home, keychain, or source checkout mounted in the test environment. macOS can refuse the native guard’s Seatbelt setup if the desktop was started through another restrictive `sandbox-exec` profile. Keep networking isolation outside the app’s Seatbelt process tree and leave Knotport’s guard enabled. Create a regular file at `$scratch/tmp/no-install` before startup so automatic CLI registration cannot create a command there. The launcher must allow access to the scratch root and its synthetic probe under the protected bot directory. The inner Knotport guard must refuse the probe write.

Once the isolated runtime has published its local RPC socket, run the following command. The driver verifies the package and runtime identity, registers the throwaway Git repository, and asks the packaged CLI to start a supervised structured worker in a new workspace. The offline Codex fixture writes a marker only after receiving the dispatched token, confirming the bundled guard environment, and observing a permission denial on a sibling write.

```sh
node tests/tools/packaged-worker-smoke/run.mjs verify "$scratch" "$test_app"
```

The pass message requires exactly two Git worktrees, a branch preserving the Chinese worker name without its trailing symbol, an untouched original checkout, and the first-command marker in the new checkout. Stop the disposable desktop and its profile-owned daemon before removing the scratch directory. The desktop launcher owns that process cleanup.

## Offline resource checks

Run these fixtures from the checkout with Node. They create and remove their own temporary directories and require no package build or app launch.

```sh
node --test config/scripts/desktop-distribution/runtime-verification/verify-packaged-macos-node-pty.test.cjs
```

The macOS packaging hook checks the unpacked `node-pty` resource, selects the first structurally compatible Mach-O addon in loader order, and verifies its sibling `spawn-helper` has executable mode and the target Mach-O format. The fixtures use synthetic archive and binary headers. The packaged smoke above is required to establish addon loading, worker startup, and native guard enforcement.
