// Linux x64 packages (AppImage and deb). `pnpm run build:linux` stages the inputs and runs this
// twice: once for the unpacked app, then per format with --prepackaged. The macOS configs share
// nothing with it.
const { join, relative } = require('node:path')
const {
  createPackagedRuntimeNodeModuleResources,
  assertPackagedNativeVariantsInstalled,
  assertProcessHostOutputBuilt
} = require('./packaged-runtime-node-modules.cjs')
const { assertNotDarkBuild } = require('./dark-build-switches.cjs')
const {
  nativeRuntimeResources
} = require('./scripts/desktop-distribution/runtime-verification/packaged-native-runtime.cjs')
const {
  appImageNodeRuntimeFpmArgs
} = require('./scripts/desktop-distribution/linux/appimage-node-runtime.cjs')
const {
  LINUX_ASAR_UNPACK,
  LINUX_DESKTOP_NAME,
  LINUX_PACKAGE_INPUTS_DIR,
  LINUX_STATIC_RESOURCES,
  assertLinuxResourceSourcesExist
} = require('./scripts/desktop-distribution/linux/linux-package-layout.cjs')

const root = join(__dirname, '..')
const extraResources = [...nativeRuntimeResources('linux'), ...LINUX_STATIC_RESOURCES]

module.exports = {
  appId: 'ai.knotport.app',
  productName: 'Knotport',
  directories: { app: join(LINUX_PACKAGE_INPUTS_DIR, 'app'), output: 'dist' },
  // Linux updates are manual, so no update feed is written into or beside the packages.
  publish: null,
  protocols: [{ name: 'Knotport', schemes: ['knotport'] }],
  asar: true,
  asarUnpack: LINUX_ASAR_UNPACK,
  files: ['**/*', '!**/node_modules/**/*'],
  extraResources: [...extraResources, ...createPackagedRuntimeNodeModuleResources('linux')],
  npmRebuild: false,
  toolsets: { appimage: '1.0.3' },
  linux: {
    target: ['AppImage', 'deb'],
    executableName: LINUX_DESKTOP_NAME,
    syncDesktopName: true,
    category: 'Development',
    icon: relative(root, join(LINUX_PACKAGE_INPUTS_DIR, 'icons')),
    synopsis: 'IDE for parallel agentic development',
    maintainer: 'Knotport <hi@knotport.com>'
  },
  appImage: { artifactName: 'Knotport-${version}-x64.${ext}' },
  deb: {
    artifactName: 'Knotport-${version}-amd64.${ext}',
    packageName: LINUX_DESKTOP_NAME,
    packageCategory: 'devel',
    // The workspace sandbox needs bwrap; the app itself starts without it.
    recommends: ['bubblewrap', 'libappindicator3-1'],
    afterInstall: 'resources/linux/packaging/after-install.sh',
    afterRemove: 'resources/linux/packaging/after-remove.sh',
    fpm: appImageNodeRuntimeFpmArgs
  },
  beforePack(context) {
    if (context.electronPlatformName !== 'linux' || context.arch !== 1) {
      throw new Error('The Linux packages support x64 only')
    }
    const out = join(LINUX_PACKAGE_INPUTS_DIR, 'app', 'out')
    assertNotDarkBuild([join(out, 'main'), join(out, 'renderer'), join(out, 'mobile-web')])
    assertLinuxResourceSourcesExist(extraResources, 'x64')
    assertPackagedNativeVariantsInstalled('linux', 'x64')
    assertProcessHostOutputBuilt()
  },
  async afterPack(context) {
    // Loaded here so that packaging a prepared directory does not need the verifiers' inputs.
    const {
      finalizeLinuxPackageDirectory
    } = require('./scripts/desktop-distribution/linux/finalize-linux-package-directory.cjs')
    await finalizeLinuxPackageDirectory(context.appOutDir)
  }
}
