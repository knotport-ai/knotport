const { createHash } = require('node:crypto')
const { createReadStream, lstatSync, readFileSync, readdirSync } = require('node:fs')
const { basename, join, resolve } = require('node:path')
const {
  assertPackagedWebClient
} = require('./scripts/desktop-distribution/runtime-verification/verify-packaged-serve-payload.cjs')
const {
  verifyPackagedMacNodePtySpawnHelper
} = require('./scripts/desktop-distribution/runtime-verification/verify-packaged-macos-node-pty.cjs')
const emojibaseLicense = require('./scripts/desktop-distribution/macos/unsigned-emojibase-license.cjs')
const notificationTones = require('./scripts/desktop-distribution/macos/unsigned-notification-tones.cjs')
const {
  MACOS_PRIVACY_USAGE_DESCRIPTIONS,
  verifyMacPrivacyUsageDescriptions
} = require('./scripts/desktop-distribution/macos/macos-privacy-usage-descriptions.cjs')
const {
  MAC_APP_ICON_INPUT,
  macElectronLanguages,
  shareMobileWebBundle,
  verifyTrimmedMacPackage
} = require('./scripts/desktop-distribution/macos/macos-package-trimming.cjs')
const notificationToneHashes = new Set(Object.values(notificationTones))

const root = resolve(__dirname, '..')
const input = join(root, 'out', 'unsigned-package-inputs')
const output = join(root, 'out', 'unsigned-package')
for (const directory of [join(root, 'out'), input]) {
  if (!lstatSync(directory).isDirectory()) {
    throw new Error('Unsigned input root must be regular')
  }
}
const inputManifest = join(input, 'inputs.json')
const manifestStat = lstatSync(inputManifest)
if (!manifestStat.isFile() || manifestStat.size > 4 * 1024 * 1024) {
  throw new Error('Unsigned input manifest must be a regular file below 4 MiB')
}
const metadata = JSON.parse(readFileSync(inputManifest, 'utf8'))

const unpackedRuntime = [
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

const appEntries = [
  'package.json',
  'out/package.json',
  'LICENSE',
  'NOTICE',
  emojibaseLicense.file,
  'resources/licenses/kubai-icons/LICENSE',
  'out/main/index.js',
  'out/main/daemon-entry.js',
  'out/preload/index.js',
  'out/renderer/index.html',
  'out/renderer/.knotport-web-client-files.json',
  'out/cli/index.js',
  MAC_APP_ICON_INPUT,
  ...Object.keys(notificationTones)
]
const nativeEntries = [
  'bin/journal-file-lock',
  'bin/knotport',
  'bin/knotport-guard',
  'bin/knotport-sidecar',
  'bin/knotport-terminal-host',
  'bin/knotportd-rs'
]
const fontNotices = [
  'licenses/fonts/Geist-OFL.txt',
  'licenses/fonts/SymbolsNerdFontMono-OFL.txt',
  'licenses/fonts/slop-sans/OFL.txt',
  'licenses/fonts/slop-sans/EcoGPT-LICENSE.txt',
  'licenses/fonts/slop-sans/ThirdPartyNotices.txt',
  'licenses/fonts/inter/OFL.txt'
]
const helpers = [
  'knotport-notification-status',
  'knotport-keyboard-layout',
  'knotport-process-footprint',
  'knotport-socket-owner',
  'knotport-speech-recognition',
  'knotport-provider-exec'
]
const applicationTree =
  /^(?:out\/(?:main|preload|renderer|cli|shared|mobile-web|wsl-guest)\/|resources\/(?:build|plugins\/declarative)\/)/
const resourceTree =
  /^(?:relay\/|knotportd-template\/|ripgrep\/darwin-(?:arm64|x64)\/|node_modules\/|plugins\/(?:launch|declarative|types)\/|skills\/|skill-data\/|onboarding\/feature-wall\/|native-chat-visuals\/|computer-use-macos\/|Knotport (?:Computer Use|Menu Bar)\.app\/Contents\/)/
const reserved =
  /(?:^|\/)(?:live-preview|preview|dev-instance(?:\.json)?|logs?|internal|controller|audit|design|docs)(?:\/|$)|(?:merge[-_ ]log|(?:\.log|\.har|\.jsonl|\.map|\.p12|\.mobileprovision|\.pem|\.key|\.pfx|\.p8|\.asar|\.zip|\.dmg|\.deb|\.rpm|\.AppImage)$)/i
const normalPath = /^[A-Za-z0-9_@+ .-]+(?:\/[A-Za-z0-9_@+ .-]+)*$/

const nativeChatVisualsPluginDirectories = [
  'native-chat-visuals/.claude-plugin',
  'knotportd-template/native-chat-visuals/.claude-plugin'
]
const nativeChatVisualsPluginFiles = nativeChatVisualsPluginDirectories.map(
  (directory) => `${directory}/plugin.json`
)

function validPath(path) {
  if (typeof path !== 'string' || !normalPath.test(path) || reserved.test(path)) {
    return false
  }
  if (
    path === 'out/renderer/.knotport-web-client-files.json' ||
    path === 'relay/wsl/.browser-network-version' ||
    nativeChatVisualsPluginFiles.includes(path)
  ) {
    return true
  }
  if (
    /^knotportd-template\/targets\/darwin-(?:arm64|x64)\/\.(?:server-target|runtime-node)$/.test(
      path
    )
  ) {
    return true
  }
  return path
    .split('/')
    .every((part) => !part.startsWith('.') && !part.endsWith('.') && part.trim() === part)
}

function isAppFile(path) {
  return appEntries.includes(path) || applicationTree.test(path)
}

function isResourceFile(path) {
  if (path.startsWith(templateTargetsDirectory)) {
    if (!path.startsWith(`${templateTarget}/`)) {
      return false
    }
    if (path === templateTargetNodeModules || path.startsWith(`${templateTargetNodeModules}/`)) {
      return templateTargetNodeModuleFiles.has(path)
    }
  }
  return (
    nativeEntries.includes(path) ||
    fontNotices.includes(path) ||
    resourceTree.test(path) ||
    /^agent-browser-darwin-(?:arm64|x64)$/.test(path)
  )
}

function filesFor(key, isAllowed, required) {
  const rows = metadata[key]
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`Missing unsigned packaging input group: ${key}`)
  }
  const found = new Map()
  const folded = new Set()
  for (const { file, sha256 } of rows) {
    if (
      !validPath(file) ||
      !isAllowed(file) ||
      !/^[0-9a-f]{64}$/.test(sha256) ||
      folded.has(file.toLowerCase())
    ) {
      throw new Error(`Invalid or duplicate unsigned packaging input in ${key}`)
    }
    if (
      file.includes('.app/') &&
      !/^Knotport (?:Computer Use|Menu Bar)\.app\/Contents\//.test(file)
    ) {
      throw new Error('Unexpected app bundle in unsigned packaging inputs')
    }
    const toneHash = key === 'app' ? notificationTones[file] : undefined
    if (toneHash ? sha256 !== toneHash : notificationToneHashes.has(sha256)) {
      throw new Error(`Invalid unsigned notification tone checksum or placement: ${file}`)
    }
    found.set(file, sha256)
    folded.add(file.toLowerCase())
  }
  for (const path of required) {
    if (!found.has(path)) {
      throw new Error(`Missing required unsigned packaging input: ${path}`)
    }
  }
  return found
}

if (metadata.platform !== 'darwin' || !['x64', 'arm64'].includes(metadata.arch)) {
  throw new Error('Unsigned packaging requires a staged macOS x64 or arm64 slice')
}
const app = filesFor('app', isAppFile, appEntries)
const templateTargetsDirectory = 'knotportd-template/targets/'
const templateTarget = `${templateTargetsDirectory}darwin-${metadata.arch}`
const templateTargetNodeModules = `${templateTarget}/node_modules`
const ptyRelease = `${templateTargetNodeModules}/node-pty/build/Release`
const templatePtyExecutables = [`${ptyRelease}/journal-file-lock`, `${ptyRelease}/spawn-helper`]
const templateTargetNodeModuleFiles = new Set([
  ...templatePtyExecutables,
  `${ptyRelease}/pty.node`,
  `${templateTargetNodeModules}/@parcel/watcher/watcher.node`
])
const resources = filesFor('resources', isResourceFile, [
  ...nativeEntries,
  ...fontNotices,
  'relay/wsl/wsl-browser-network-relay.js',
  'relay/wsl/.browser-network-version',
  'knotportd-template/knotportd-template.json',
  `${templateTarget}/.server-target`,
  `${templateTarget}/.runtime-node`,
  'knotportd-template/knotportd-server.js',
  `agent-browser-darwin-${metadata.arch}`
])
const extraFiles = filesFor('macos', (path) => helpers.includes(path), helpers)

async function verifyInputTree(directory, entries, prefix = '') {
  if (!lstatSync(directory).isDirectory()) {
    throw new Error('Unsigned input directory must be regular')
  }
  for (const file of readdirSync(directory, { withFileTypes: true })) {
    const path = prefix + file.name
    const absolute = join(directory, file.name)
    const validDirectory = nativeChatVisualsPluginDirectories.includes(path)
      ? entries.has(`${path}/plugin.json`)
      : !nativeChatVisualsPluginFiles.includes(path) && validPath(path)
    if (file.isDirectory() && validDirectory) {
      await verifyInputTree(absolute, entries, `${path}/`)
      continue
    }
    if (!file.isFile() || !entries.has(path)) {
      throw new Error(`Unlisted or non-regular unsigned packaging input: ${path}`)
    }
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(absolute)) {
      hash.update(bytes)
    }
    if (hash.digest('hex') !== entries.get(path)) {
      throw new Error(`Unsigned input checksum mismatch: ${path}`)
    }
    entries.delete(path)
  }
}

function resourceFileSets() {
  // Builder skips nested node_modules unless its files have a dedicated root.
  const nested = [
    'node_modules/bcrypt-pbkdf/node_modules',
    'node_modules',
    'knotportd-template/node_modules',
    templateTargetNodeModules
  ]
  const files = [...resources.keys()]
  return [
    {
      from: join(input, 'resources'),
      to: '.',
      filter: files.filter((file) => !nested.some((parent) => file.startsWith(`${parent}/`)))
    },
    ...nested.flatMap((parent) => {
      const selected = files.filter(
        (file) => nested.find((dir) => file.startsWith(`${dir}/`)) === parent
      )
      return selected.length === 0
        ? []
        : [
            {
              from: join(input, 'resources', parent),
              to: parent,
              filter: selected.map((file) => file.slice(parent.length + 1))
            }
          ]
    })
  ]
}

// The server package the app installs on a cloud server over SSH. It is built separately, with
// `pnpm install:cloud-gateway -- --build-only`; a build without it offers link codes only.
function cloudGatewayFileSets() {
  const script =
    'config/scripts/knotportd-distribution/cloud-gateway/cloud-gateway-remote-install.sh'
  const files = [
    'out/cloud-gateway/knotport-server-linux-x64.tar.gz',
    'out/cloud-gateway/knotport-guard-linux-x64',
    script
  ].map((path) => join(__dirname, '..', path))
  const missing = files.filter((path) => !lstatSync(path, { throwIfNoEntry: false })?.isFile())
  if (missing.length > 0) {
    console.warn(
      `Packaging without the cloud gateway installer; missing ${missing.map((file) => basename(file)).join(', ')}`
    )
    return []
  }
  return files.map((from) => ({ from, to: `cloud-gateway/${basename(from)}` }))
}

module.exports = {
  appId: 'ai.knotport.app',
  productName: 'Knotport',
  directories: { app: join(input, 'app'), output },
  publish: null,
  asar: true,
  asarUnpack: unpackedRuntime,
  electronLanguages: macElectronLanguages,
  // Keep automatic project dependencies from shadowing the staged Resources tree.
  files: [
    ...[...app.keys()].filter((file) => file !== MAC_APP_ICON_INPUT),
    '!**/node_modules/**/*'
  ],
  extraResources: [...resourceFileSets(), ...cloudGatewayFileSets()],
  extraFiles: [{ from: join(input, 'macos'), to: 'MacOS', filter: [...extraFiles.keys()] }],
  npmRebuild: false,
  forceCodeSigning: false,
  mac: {
    identity: null,
    extendInfo: { ...MACOS_PRIVACY_USAGE_DESCRIPTIONS },
    notarize: false,
    hardenedRuntime: false,
    icon: join(input, 'app', MAC_APP_ICON_INPUT),
    target: ['dir']
  },
  async beforePack(context) {
    const expectedArch = metadata.arch === 'arm64' ? 3 : 1
    if (context.electronPlatformName !== 'darwin' || context.arch !== expectedArch) {
      throw new Error('Unsigned packaging target does not match the staged macOS slice')
    }
    for (const [name, manifest] of [
      ['app', app],
      ['resources', resources],
      ['macos', extraFiles]
    ]) {
      const outstanding = new Map(manifest)
      await verifyInputTree(join(input, name), outstanding)
      if (outstanding.size > 0) {
        throw new Error(`Missing staged unsigned packaging files in ${String(name)}`)
      }
    }
    emojibaseLicense.verify(join(input, 'app'))
    const manifest = JSON.parse(readFileSync(join(input, 'app', 'package.json'), 'utf8'))
    if (manifest.main !== './out/main/index.js') {
      throw new Error('Staged app package must use the reviewed desktop entry')
    }
    const declaredTarget = readFileSync(
      join(input, 'resources', templateTarget, '.server-target'),
      'utf8'
    )
    if (declaredTarget.trim() !== `darwin-${metadata.arch}`) {
      throw new Error('Staged daemon template target does not match the requested architecture')
    }
    for (const [group, executables] of [
      [
        'resources',
        [...nativeEntries, ...templatePtyExecutables.filter((file) => resources.has(file))]
      ],
      ['macos', helpers]
    ]) {
      for (const path of executables) {
        if (!(lstatSync(join(input, group, path)).mode & 0o111)) {
          throw new Error(`Required unsigned native helper is not executable: ${path}`)
        }
      }
    }
  },
  afterPack(context) {
    verifyMacPrivacyUsageDescriptions(join(context.appOutDir, 'Knotport.app'))
    const resourcesDir = join(context.appOutDir, 'Knotport.app', 'Contents', 'Resources')
    const {
      buildEventKitAddon,
      buildLocalReadAddon
    } = require('./scripts/desktop-distribution/macos/eventkit-addon.cjs')
    buildEventKitAddon(resourcesDir, context.arch)
    buildLocalReadAddon(resourcesDir, context.arch)
    emojibaseLicense.verify(join(resourcesDir, 'app.asar.unpacked'))
    const packagedDaemon = join(resourcesDir, 'app.asar.unpacked', 'out', 'main', 'daemon-entry.js')
    if (!lstatSync(packagedDaemon, { throwIfNoEntry: false })?.isFile()) {
      throw new Error('Missing unpacked unsigned desktop daemon')
    }
    for (const path of nativeEntries) {
      const entry = lstatSync(join(resourcesDir, path), { throwIfNoEntry: false })
      if (!entry?.isFile() || !(entry.mode & 0o111)) {
        throw new Error(`Missing or non-executable unsigned runtime file: ${path}`)
      }
    }
    for (const [file, expectedHash] of Object.entries(notificationTones)) {
      const unpackedTone = join(resourcesDir, 'app.asar.unpacked', file)
      if (
        !lstatSync(unpackedTone, { throwIfNoEntry: false })?.isFile() ||
        createHash('sha256').update(readFileSync(unpackedTone)).digest('hex') !== expectedHash
      ) {
        throw new Error(`Missing or altered unpacked unsigned notification tone: ${file}`)
      }
    }
    const remoteDaemon = join(resourcesDir, 'knotportd-template', 'knotportd-server.js')
    if (!lstatSync(remoteDaemon, { throwIfNoEntry: false })?.isFile()) {
      throw new Error('Missing packaged unsigned daemon template')
    }
    shareMobileWebBundle(resourcesDir, `darwin-${metadata.arch}`)
    verifyTrimmedMacPackage(join(context.appOutDir, 'Knotport.app'), {
      arch: metadata.arch,
      helpers
    })
    assertPackagedWebClient(resourcesDir)
    verifyPackagedMacNodePtySpawnHelper(resourcesDir, metadata.arch)
  }
}
