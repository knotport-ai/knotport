import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MACOS_DEPLOYMENT_TARGET } from '../posix/build-provider-exec.mjs'

const repoRoot = path.resolve(import.meta.dirname, '../../../..')
const packagePath = path.join(repoRoot, 'native', 'computer-use-macos')
const binaryPath = path.join(packagePath, '.build', 'release', 'knotport-computer-use-macos')
const appPath = path.join(packagePath, '.build', 'release', 'Knotport Computer Use.app')
const appExecutablePath = path.join(appPath, 'Contents', 'MacOS', 'knotport-computer-use-macos')
const appIconPath = path.join(appPath, 'Contents', 'Resources', 'AppIcon.icns')
const entitlementsPath = path.join(
  repoRoot,
  'resources',
  'build',
  'entitlements.computer-use.mac.plist'
)
const bundleId = process.env.KNOTPORT_COMPUTER_MACOS_BUNDLE_ID ?? 'ai.knotport.app.computer-use'
const displayName = 'Knotport Computer Use'
const unsignedContributor = process.argv.includes('--unsigned-contributor')
if (unsignedContributor && process.env.KNOTPORT_MAC_RELEASE === '1') {
  throw new Error('The unsigned computer helper build is for contributor use only.')
}
const signingIdentity = unsignedContributor ? null : resolveSigningIdentity()
const universalTriples = ['arm64-apple-macosx', 'x86_64-apple-macosx']

if (process.platform !== 'darwin') {
  process.exit(0)
}

assertPackageMatchesDeploymentTarget()
if (unsignedContributor) {
  buildUnsignedContributorBinary()
} else {
  buildUniversalBinary()
}
chmodSync(binaryPath, 0o755)
createHelperApp()
if (!unsignedContributor) {
  signHelperApp()
}

// Why: the binary's minos comes from Package.swift and the plist floor from
// MACOS_DEPLOYMENT_TARGET; if they drift, Launch Services rejects the helper (#20418).
function assertPackageMatchesDeploymentTarget() {
  const manifest = readFileSync(path.join(packagePath, 'Package.swift'), 'utf8')
  const packageTarget = manifest.match(/\.macOS\("([^"]+)"\)/)?.[1]
  if (packageTarget !== MACOS_DEPLOYMENT_TARGET) {
    console.error(
      `Package.swift platform .macOS(${packageTarget ?? '<unparsed>'}) must equal MACOS_DEPLOYMENT_TARGET (${MACOS_DEPLOYMENT_TARGET}).`
    )
    process.exit(1)
  }
}

function buildUniversalBinary() {
  const builtBinaries = universalTriples.map((triple) => {
    // SwiftPM 6.4+ swiftbuild default skips the .build/<triple>/release layout lipo reads (#21145)
    run('swift', [
      'build',
      '-c',
      'release',
      '--package-path',
      packagePath,
      '--triple',
      triple,
      '--build-system',
      'native'
    ])
    return path.join(packagePath, '.build', triple, 'release', 'knotport-computer-use-macos')
  })
  // Replace SwiftPM's .build/release symlink with a real directory so CI caches archive the universal outputs.
  rmSync(path.dirname(binaryPath), { recursive: true, force: true })
  mkdirSync(path.dirname(binaryPath), { recursive: true })
  run('lipo', ['-create', ...builtBinaries, '-output', binaryPath])
  run('strip', ['-x', binaryPath])
}

function buildUnsignedContributorBinary() {
  const coreModule = 'KnotportComputerUseMacOSCore'
  const appModule = 'KnotportComputerUseMacOS'
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
  const work = mkdtempSync(path.join(tmpdir(), 'knotport-unsigned-computer-'))
  const compilerArgs = [
    '-O',
    '-whole-module-optimization',
    '-j',
    '2',
    '-swift-version',
    '6',
    '-target',
    `${arch}-apple-macosx${MACOS_DEPLOYMENT_TARGET}`,
    '-module-cache-path',
    path.join(work, 'module-cache')
  ]
  const sources = (module) =>
    readdirSync(path.join(packagePath, 'Sources', module), {
      recursive: true,
      withFileTypes: true
    })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.swift'))
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort()
  const library = path.join(work, `lib${coreModule}.a`)
  const executable = path.join(work, 'knotport-computer-use-macos')
  const compile = (...args) =>
    execFileSync('swiftc', [...compilerArgs, ...args], { stdio: 'inherit' })
  try {
    // SwiftPM runs a compiled host manifest. Compile the two product targets directly for this lane.
    compile(
      '-module-name',
      coreModule,
      '-parse-as-library',
      '-emit-library',
      '-static',
      '-emit-module',
      '-emit-module-path',
      path.join(work, `${coreModule}.swiftmodule`),
      ...sources(coreModule),
      '-o',
      library
    )
    compile(
      '-module-name',
      appModule,
      '-I',
      work,
      ...sources(appModule),
      library,
      '-Xlinker',
      '-no_adhoc_codesign',
      '-o',
      executable
    )
    mkdirSync(path.dirname(binaryPath), { recursive: true })
    copyFileSync(executable, binaryPath)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function createHelperApp() {
  rmSync(appPath, { recursive: true, force: true })
  mkdirSync(path.dirname(appExecutablePath), { recursive: true })
  mkdirSync(path.join(appPath, 'Contents', 'Resources'), { recursive: true })
  copyFileSync(binaryPath, appExecutablePath)
  copyFileSync(path.join(repoRoot, 'resources', 'build', 'icon.icns'), appIconPath)
  chmodSync(appExecutablePath, 0o755)
  writeFileSync(path.join(appPath, 'Contents', 'Info.plist'), infoPlist(), 'utf8')
}

function signHelperApp() {
  const signer = spawnSync('codesign', codesignArgs(signingIdentity, appPath), { stdio: 'inherit' })
  if (signer.signal) {
    process.kill(process.pid, signer.signal)
  }
  if (signer.status !== 0) {
    process.exit(signer.status ?? 1)
  }
}

function codesignArgs(identity, targetPath) {
  const args = ['--force', '--deep', '--sign', identity]
  if (process.env.KNOTPORT_MAC_RELEASE === '1' && identity !== '-') {
    args.push('--options', 'runtime', '--timestamp', '--entitlements', entitlementsPath)
  }
  args.push(targetPath)
  return args
}

function resolveSigningIdentity() {
  const explicitIdentity = process.env.KNOTPORT_COMPUTER_MACOS_SIGN_IDENTITY ?? process.env.CSC_NAME
  if (explicitIdentity) {
    return explicitIdentity
  }
  const identities = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8'
  })
  if (identities.status !== 0 || !identities.stdout) {
    return '-'
  }
  const developmentMatch = identities.stdout.match(/"([^"]*Apple Development:[^"]+)"/)
  if (process.env.KNOTPORT_MAC_RELEASE !== '1' && developmentMatch) {
    return developmentMatch[1]
  }
  const releaseMatch =
    identities.stdout.match(/"([^"]*Developer ID Application:[^"]+)"/) ??
    identities.stdout.match(/"([^"]*Apple Distribution:[^"]+)"/)
  return releaseMatch?.[1] ?? developmentMatch?.[1] ?? '-'
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.signal) {
    process.kill(process.pid, result.signal)
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

function infoPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>knotport-computer-use-macos</string>
  <key>CFBundleIdentifier</key>
  <string>${escapePlist(bundleId)}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleName</key>
  <string>${escapePlist(displayName)}</string>
  <key>CFBundleDisplayName</key>
  <string>${escapePlist(displayName)}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>${MACOS_DEPLOYMENT_TARGET}</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSAccessibilityUsageDescription</key>
  <string>Knotport Computer Use needs Accessibility permission to read and interact with app interfaces when you ask Knotport to use apps.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>Knotport Computer Use needs Screen Recording permission to capture app windows when you ask Knotport to inspect your screen.</string>
</dict>
</plist>
`
}

function escapePlist(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}
