const { chmodSync, cpSync, existsSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { copyPackagedTranscribeCpp } = require('../../../packaged-transcribe-cpp.cjs')
const {
  prunePackagedRuntimeNodeModules,
  prunePackagedUnusedSharedFiles,
  readPackage,
  verifyPackagedMainRuntimeDeps
} = require('../../../packaged-runtime-node-modules.cjs')
const {
  assertNoWindowsExecutablesInRuntimeNodeModules
} = require('../../../packaged-windows-only-runtime-files.cjs')
const { finalizePackagedProviderExec } = require('../../../provider-exec-resources.cjs')
const { finalizePackagedWaylandClipboard } = require('../../../wayland-clipboard-resources.cjs')
const {
  agentBrowserDependencyBinaryPath,
  knotportdAgentBrowserNativeName
} = require('../../../../src/shared/remote-runtime/knotportd-distribution/knotportd-agent-browser-name.ts')
const {
  finalizePackagedKnotportdTemplate
} = require('../../knotportd-distribution/template/packaged-knotportd-template.cjs')
const { verifyLinuxGlibcFloor } = require('../../native-build/linux/verify-linux-glibc-floor.cjs')
const {
  verifyPackagedNativeRuntime
} = require('../runtime-verification/packaged-native-runtime.cjs')
const {
  assertPackagedDaemonEntryExists
} = require('../runtime-verification/verify-packaged-daemon-entry.cjs')
const {
  verifyPackagedMainChunks
} = require('../runtime-verification/verify-packaged-main-chunks.cjs')
const {
  verifyPackagedPluginResources,
  verifyPackagedPluginTypings
} = require('../runtime-verification/verify-packaged-plugin-resources.cjs')
const {
  assertPackagedServeSelectionEntry,
  assertPackagedWebClient
} = require('../runtime-verification/verify-packaged-serve-payload.cjs')
const {
  placeAppImageNodeRuntime,
  verifyAppImageNodeRuntimeServesPty
} = require('./appimage-node-runtime.cjs')
const { assertOnlyLinuxX64Binaries } = require('./linux-package-binaries.cjs')

const projectDir = resolve(__dirname, '../../../..')

function copyAgentBrowser(resourcesDir) {
  const source = join(projectDir, ...agentBrowserDependencyBinaryPath('linux', 'x64'))
  if (!existsSync(source)) {
    throw new Error(`Missing the Agent Browser dependency for Linux x64: ${source}`)
  }
  const target = join(resourcesDir, knotportdAgentBrowserNativeName('linux', 'x64'))
  cpSync(source, target, { dereference: true })
  chmodSync(target, 0o755)
}

/**
 * Completes and checks the unpacked app that both formats are packaged from. The pinned Node it
 * adds is for the AppImage; the deb leaves it out through fpm.
 */
async function finalizeLinuxPackageDirectory(appOutDir) {
  const resourcesDir = join(appOutDir, 'resources')
  copyPackagedTranscribeCpp(readPackage, resourcesDir, 'linux', 'x64')
  copyAgentBrowser(resourcesDir)
  // Copied here because electron-builder drops the template's nested node_modules.
  cpSync(join(projectDir, 'out/knotportd-template'), join(resourcesDir, 'knotportd-template'), {
    recursive: true,
    dereference: true
  })
  prunePackagedRuntimeNodeModules(resourcesDir, 'linux', 'x64')
  prunePackagedUnusedSharedFiles(resourcesDir)
  finalizePackagedProviderExec(resourcesDir, 'linux')
  finalizePackagedWaylandClipboard(resourcesDir)
  chmodSync(join(resourcesDir, 'ripgrep', 'linux-x64', 'rg'), 0o755)
  await finalizePackagedKnotportdTemplate(resourcesDir, {
    platform: 'linux',
    env: { ...process.env, KNOTPORT_REQUIRE_KNOTPORTD_TEMPLATE: '1' },
    targets: ['linux-x64-glibc']
  })
  const node = await placeAppImageNodeRuntime(resourcesDir, 'x64')

  assertNoWindowsExecutablesInRuntimeNodeModules(resourcesDir, 'linux')
  const binaries = assertOnlyLinuxX64Binaries(appOutDir)
  verifyPackagedNativeRuntime(resourcesDir, 'linux')
  verifyPackagedMainRuntimeDeps(resourcesDir)
  verifyPackagedMainChunks(resourcesDir)
  verifyPackagedPluginResources(resourcesDir)
  verifyPackagedPluginTypings(resourcesDir)
  assertPackagedDaemonEntryExists(resourcesDir)
  assertPackagedWebClient(resourcesDir)
  assertPackagedServeSelectionEntry(resourcesDir)
  verifyLinuxGlibcFloor(appOutDir, { targetArch: 'x64', binaries })
  await verifyAppImageNodeRuntimeServesPty(resourcesDir, node)
  // The updater reads this to tell how the app was installed; each format rewrites its own copy.
  writeFileSync(join(resourcesDir, 'package-type'), 'AppImage')
}

module.exports = { finalizeLinuxPackageDirectory }
