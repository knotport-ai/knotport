const { existsSync } = require('node:fs')
const { join, resolve } = require('node:path')

const projectDir = resolve(__dirname, '../../../..')
/** Everything the Linux build stages for electron-builder; recreated by every build. */
const LINUX_PACKAGE_INPUTS_DIR = join(projectDir, 'out', 'linux-package-inputs')
const LINUX_DESKTOP_NAME = 'knotport-ide'

const LINUX_LICENSES = {
  'src/renderer/src/assets/fonts/Geist-OFL.txt': 'licenses/fonts/Geist-OFL.txt',
  'src/renderer/src/assets/fonts/SymbolsNerdFontMono-OFL.txt':
    'licenses/fonts/SymbolsNerdFontMono-OFL.txt',
  'src/renderer/src/assets/fonts/slop-sans/OFL.txt': 'licenses/fonts/slop-sans/OFL.txt',
  'src/renderer/src/assets/fonts/slop-sans/EcoGPT-LICENSE.txt':
    'licenses/fonts/slop-sans/EcoGPT-LICENSE.txt',
  'src/renderer/src/assets/fonts/slop-sans/ThirdPartyNotices.txt':
    'licenses/fonts/slop-sans/ThirdPartyNotices.txt',
  'src/renderer/src/assets/fonts/inter/OFL.txt': 'licenses/fonts/inter/OFL.txt'
}

// The same list as unpackedRuntime in config/electron-builder.unsigned.config.cjs, which cannot be
// required without its staged macOS inputs; linux-package-layout.test.mjs keeps the two equal.
const LINUX_ASAR_UNPACK = [
  'out/package.json',
  'out/cli/**',
  'out/shared/**',
  'out/main/worker-threads/{worker-thread-entry-path,worker-thread-spawn,worker-send-ledger}.js',
  'out/main/listening-runtime/**',
  'out/main/agent-hooks/**',
  'out/main/antigravity/**',
  'out/main/claude/**',
  'out/main/codex/**',
  'out/main/daemon/endpoint/publication/daemon-{socket-endpoint-path,private-file-modes}.js',
  'out/main/copilot/**',
  'out/main/cursor/**',
  'out/main/droid/**',
  'out/main/gemini/**',
  'out/main/gitlab/projects/project-ref-parser.js',
  'out/main/grok/**',
  'out/main/hermes/**',
  'out/main/filesystem/asar-transparent-fs.js',
  'out/main/filesystem/macos-tree-clone.js',
  'out/main/knotport-profiles/profile-index-store.js',
  'out/main/persistence/profile-state/**',
  'out/main/plugins/artifacts/plugin-artifact-validation.js',
  'out/main/plugins/artifacts/plugin-content-hash.js',
  'out/main/plugins/artifacts/plugin-host-call-validation.js',
  'out/main/plugins/catalog/plugin-catalog-release-entry.js',
  'out/main/environment-doctor/environment-doctor.js',
  'out/main/environment-doctor/environment-doctor-host.js',
  'resources/plugins/declarative/*.mjs',
  'out/main/skills/bundled-skill-install/bundled-skill-local-host.js',
  'out/main/skills/bundled-skill-install/bundled-skill-installation.js',
  'out/main/startup/network-compatibility/http1-compatibility-marker.js',
  'out/main/backend/node-service-environment.js',
  'out/main/mcp-servers/agent-files/mcp-connect-bridge.js',
  'out/main/mcp-hub/hub-stdio-server.js',
  'out/main/bots/repo-context/{claude-project-memory,local-checkout-state}.js',
  'out/main/daemon-entry.js',
  'out/main/daemon-relay-entry.js',
  'out/main/session-scanner-service-entry.js',
  'out/main/wsl-transcript-fs-process-entry.js',
  'out/main/foreign-sqlite-reader-entry.js',
  'out/main/agent-identity-worker-entry.js',
  'out/main/bots-db-worker-entry.js',
  'out/main/orchestration-reader-entry.js',
  'out/main/scheduler-entry.js',
  'out/main/session-search-worker-entry.js',
  'out/main/journal-sql-worker-entry.js',
  'out/main/journal-sql-reader-entry.js',
  'out/main/plugin-host-entry.js',
  'out/main/browser-extension-native-host-supervisor-entry.js',
  'out/main/computer-sidecar.js',
  'out/main/parcel-watcher-process-entry.js',
  'out/main/knotportd/knotportd-local-serve-selection-entry.js',
  'out/main/knotportd/instance-lock/knotportd-stale-lock-reclaim.js',
  'out/main/knotportd/profile-state/knotportd-host-identity-reset.js',
  'out/main/managed-server/knotportd-serve-update-runtime.js',
  'out/main/chunks/node-*.js',
  'out/main/chunks/!(*.js)',
  'out/renderer/**',
  'out/mobile-web/**',
  'resources/**'
]

const NATIVE_HELPERS = [
  { name: 'knotport-provider-exec', from: 'native/provider-exec/.build/linux-${arch}' },
  { name: 'knotport-wayland-clipboard', from: 'native/wayland-clipboard/.build/${arch}' }
]

/** Resources copied as they are; config/electron-builder.linux.config.cjs adds the npm runtime. */
const LINUX_STATIC_RESOURCES = [
  ...NATIVE_HELPERS.map(({ name, from }) => ({ from, to: 'bin', filter: [name] })),
  { from: 'resources/linux/bin', to: 'bin', filter: ['knotport-ide'] },
  {
    from: 'native/computer-use-linux',
    to: 'computer-use-linux',
    filter: ['runtime.py']
  },
  {
    from: 'node_modules/@vscode/ripgrep-universal/bin',
    to: 'ripgrep',
    filter: ['linux-${arch}/**']
  },
  { from: 'resources/licenses/ripgrep', to: 'ripgrep/licenses' },
  ...Object.entries(LINUX_LICENSES).map(([from, to]) => ({ from, to })),
  { from: 'resources/native-chat-visuals', to: 'native-chat-visuals' },
  { from: 'resources/onboarding/feature-wall', to: 'onboarding/feature-wall' },
  { from: 'resources/plugins', to: 'plugins' },
  { from: 'resources/skills', to: 'skills' }
]

// electron-builder only warns about a missing source, which would ship a package without it.
function assertLinuxResourceSourcesExist(resources, arch) {
  const missing = resources
    .map(({ from }) => from.replaceAll('${arch}', arch))
    .filter((from) => !existsSync(resolve(projectDir, from)))
  if (missing.length > 0) {
    throw new Error(`Missing Linux package inputs: ${missing.join(', ')}. Run pnpm run build:linux`)
  }
}

module.exports = {
  LINUX_ASAR_UNPACK,
  LINUX_DESKTOP_NAME,
  LINUX_PACKAGE_INPUTS_DIR,
  LINUX_STATIC_RESOURCES,
  assertLinuxResourceSourcesExist
}
