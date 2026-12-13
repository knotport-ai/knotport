#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { getLocalBuildIdentity } from './build-mac-local.mjs'
import runtime from '../runtime-verification/packaged-native-runtime.cjs'

const DEFAULT_VERSION_TAG = '001'
const DEFAULT_USER_DATA_NAME = 'Knotport Next Preview'
const DEFAULT_APP_ID = 'ai.knotport.next-preview'
const PRODUCT_NAME_PREFIX = 'Knotport Next Preview'

export function parseNextPreviewBuildArgs(argv = process.argv.slice(2)) {
  const options = {
    versionTag: DEFAULT_VERSION_TAG,
    installDir: join(homedir(), 'Applications'),
    userDataName: DEFAULT_USER_DATA_NAME,
    appId: DEFAULT_APP_ID,
    skipBuild: false,
    skipMigrate: false,
    migrateSource: join(homedir(), 'Library', 'Application Support', 'knotport-dev'),
    migrateSourceBots: join(homedir(), '.knotport', 'bots')
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--skip-build') {
      options.skipBuild = true
      continue
    }
    if (arg === '--skip-migrate') {
      options.skipMigrate = true
      continue
    }
    const readValue = (flag) => {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) {
        throw new Error(`Missing value for ${flag}`)
      }
      i += 1
      return value
    }
    if (arg === '--version-tag') {
      options.versionTag = readValue(arg)
    } else if (arg.startsWith('--version-tag=')) {
      options.versionTag = arg.slice('--version-tag='.length)
    } else if (arg === '--install-dir') {
      options.installDir = readValue(arg)
    } else if (arg.startsWith('--install-dir=')) {
      options.installDir = arg.slice('--install-dir='.length)
    } else if (arg === '--user-data-name') {
      options.userDataName = readValue(arg)
    } else if (arg.startsWith('--user-data-name=')) {
      options.userDataName = arg.slice('--user-data-name='.length)
    } else if (arg === '--app-id') {
      options.appId = readValue(arg)
    } else if (arg.startsWith('--app-id=')) {
      options.appId = arg.slice('--app-id='.length)
    } else if (arg === '--migrate-source') {
      options.migrateSource = readValue(arg)
    } else if (arg.startsWith('--migrate-source=')) {
      options.migrateSource = arg.slice('--migrate-source='.length)
    } else if (arg === '--migrate-source-bots') {
      options.migrateSourceBots = readValue(arg)
    } else if (arg.startsWith('--migrate-source-bots=')) {
      options.migrateSourceBots = arg.slice('--migrate-source-bots='.length)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  if (!/^[0-9A-Za-z._-]+$/.test(options.versionTag)) {
    throw new Error(`Invalid --version-tag: ${options.versionTag}`)
  }
  if (!options.userDataName.trim() || /[\\/\0]/.test(options.userDataName)) {
    throw new Error(`Invalid --user-data-name: ${options.userDataName}`)
  }

  return options
}

function runCommand(command, args, { cwd, env }) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(' ')}`)
  }
}

function verifyCodesign(appPath) {
  const result = spawnSync('codesign', ['--verify', '--deep', '--strict', appPath], {
    stdio: 'pipe',
    encoding: 'utf8'
  })
  return result.status === 0
}

function ensureAdHocSigned(appPath) {
  if (verifyCodesign(appPath)) {
    console.log(`[next-preview] Existing code signature verified: ${appPath}`)
    return
  }
  console.log(`[next-preview] Applying ad-hoc code signature to ${appPath}`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' })
}

function verifyBundledPreviewApp(appPath, expectedUserDataName) {
  const resourcesDir = join(appPath, 'Contents', 'Resources')
  runtime.verifyPackagedNativeRuntime(resourcesDir, 'darwin')
  const plistJson = execFileSync(
    '/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', join(appPath, 'Contents', 'Info.plist')],
    { encoding: 'utf8' }
  )
  const info = JSON.parse(plistJson)
  if (info.KnotportUserDataDirName !== expectedUserDataName) {
    throw new Error(
      `Info.plist KnotportUserDataDirName is ${JSON.stringify(info.KnotportUserDataDirName)}, expected ${JSON.stringify(expectedUserDataName)}`
    )
  }
  const bundleExecutable =
    typeof info.CFBundleExecutable === 'string' ? info.CFBundleExecutable : ''
  const mainExecutablePath = join(appPath, 'Contents', 'MacOS', bundleExecutable)
  if (!bundleExecutable || !existsSync(mainExecutablePath)) {
    throw new Error(`Missing main bundle executable declared by Info.plist: ${mainExecutablePath}`)
  }
}

export function buildAndInstallNextPreview(options = parseNextPreviewBuildArgs()) {
  if (process.platform !== 'darwin') {
    throw new Error('build-next-preview-local.mjs only supports macOS')
  }

  const repoRoot = resolve(import.meta.dirname, '../../../..')
  const arch = process.arch === 'x64' ? 'x64' : 'arm64'
  const productName = `${PRODUCT_NAME_PREFIX} ${options.versionTag}`
  const identity = getLocalBuildIdentity()
  const baseEnv = {
    ...process.env,
    KNOTPORT_PNPM_GLOBAL_VIRTUAL_STORE: '0'
  }

  console.log(
    `[next-preview] Packaging "${productName}" (${options.appId}) -> userData "${options.userDataName}"`
  )
  console.log(`[next-preview] Local build version ${identity.version} (commit ${identity.commit})`)

  if (!options.skipBuild) {
    if (!existsSync(join(repoRoot, 'mobile', 'node_modules'))) {
      console.log('[next-preview] Installing mobile/ dependencies for mobile-web bundle')
      runCommand('pnpm', ['-C', 'mobile', 'install', '--frozen-lockfile', '--prefer-offline'], {
        cwd: repoRoot,
        env: baseEnv
      })
    }
    runCommand('pnpm', ['run', 'build:desktop:assets'], { cwd: repoRoot, env: baseEnv })
    runCommand('pnpm', ['run', 'build:native'], { cwd: repoRoot, env: baseEnv })
  }
  runCommand('pnpm', ['run', 'ensure:electron-runtime'], { cwd: repoRoot, env: baseEnv })

  const builderEnv = {
    ...baseEnv,
    KNOTPORT_BUILD_COMMIT: identity.commit,
    KNOTPORT_LOCAL_BUILD_VERSION: identity.version,
    KNOTPORT_NEXT_PREVIEW_PACKAGER: '1',
    KNOTPORT_PREVIEW_PRODUCT_NAME: productName,
    KNOTPORT_PREVIEW_APP_ID: options.appId,
    KNOTPORT_PREVIEW_USER_DATA_NAME: options.userDataName,
    // Avoid macOS 26 ld-prime mis-aligned LINKEDIT string pool on host proc-macro dylibs (serde_derive).
    CARGO_PROFILE_RELEASE_STRIP: 'none',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    CSC_NAME: '-',
    KNOTPORT_COMPUTER_MACOS_SIGN_IDENTITY: '-'
  }

  runCommand(
    'pnpm',
    [
      'exec',
      'electron-builder',
      '--config',
      'config/electron-builder.config.cjs',
      '--mac',
      `--${arch}`,
      '--dir'
    ],
    { cwd: repoRoot, env: builderEnv }
  )

  const unpackedAppPath = join(repoRoot, 'dist', `mac-${arch}`, `${productName}.app`)
  if (!existsSync(unpackedAppPath)) {
    throw new Error(`Expected unpacked preview bundle at ${unpackedAppPath}`)
  }

  verifyBundledPreviewApp(unpackedAppPath, options.userDataName)
  ensureAdHocSigned(unpackedAppPath)

  const installDir = resolve(options.installDir)
  mkdirSync(installDir, { recursive: true })
  const installedAppPath = join(installDir, `${productName}.app`)
  if (existsSync(installedAppPath)) {
    console.log(`[next-preview] Removing existing install: ${installedAppPath}`)
    rmSync(installedAppPath, { recursive: true, force: true })
  }
  console.log(`[next-preview] Installing to ${installedAppPath}`)
  execFileSync('/usr/bin/ditto', ['--norsrc', unpackedAppPath, installedAppPath], {
    stdio: 'inherit'
  })
  spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', installedAppPath], {
    stdio: 'ignore'
  })
  spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.FinderInfo', installedAppPath], {
    stdio: 'ignore'
  })
  ensureAdHocSigned(installedAppPath)

  const targetUserDataDir = join(homedir(), 'Library', 'Application Support', options.userDataName)
  if (!options.skipMigrate) {
    const migrateScript = join(import.meta.dirname, 'migrate-profile-snapshot.mjs')
    if (existsSync(migrateScript) && existsSync(options.migrateSource)) {
      console.log(`[next-preview] Running idempotent read-only migration into ${targetUserDataDir}`)
      runCommand(
        process.execPath,
        [
          migrateScript,
          '--source',
          options.migrateSource,
          '--source-bots',
          options.migrateSourceBots,
          '--target',
          targetUserDataDir
        ],
        { cwd: repoRoot, env: baseEnv }
      )
    }
  }

  console.log(`[next-preview] Installed successfully: ${installedAppPath}`)
  return {
    productName,
    unpackedAppPath,
    installedAppPath,
    targetUserDataDir,
    version: identity.version,
    commit: identity.commit
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildAndInstallNextPreview()
}
