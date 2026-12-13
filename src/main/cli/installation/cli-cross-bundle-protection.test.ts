import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CliInstaller } from '../cli-installer'
import {
  buildUnixCliLauncher,
  extractManagedUnixLauncherTarget
} from '../launchers/cli-dev-launcher'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const BUNDLED_MAC_LAUNCHER = readFileSync(
  join(REPO_ROOT, 'resources', 'darwin', 'bin', 'knotport'),
  'utf8'
)

describe('macOS CLI registration cross-bundle protection', () => {
  it('never replaces a sibling .app bundle launcher or profile cli/bin launcher found on PATH', async () => {
    const root = mkdtempSync(join(tmpdir(), 'knotport-cli-cross-bundle-'))
    try {
      const homePath = join(root, 'home')
      const previewAppBin = join(
        homePath,
        'Applications',
        'Knotport Next Preview 001.app',
        'Contents',
        'Resources',
        'bin'
      )
      const releaseAppResources = join(
        root,
        'Applications',
        'Knotport.app',
        'Contents',
        'Resources'
      )
      const releaseAppBin = join(releaseAppResources, 'bin')
      const devProfileCliBin = join(
        homePath,
        'Library',
        'Application Support',
        'knotport-dev',
        'cli',
        'bin'
      )
      const globalBinDir = join(root, 'usr-local-bin')

      mkdirSync(previewAppBin, { recursive: true })
      mkdirSync(releaseAppBin, { recursive: true })
      mkdirSync(devProfileCliBin, { recursive: true })
      mkdirSync(globalBinDir, { recursive: true })

      const previewLauncher = join(previewAppBin, 'knotport')
      const releaseLauncher = join(releaseAppBin, 'knotport')
      const devLauncher = join(devProfileCliBin, 'knotport')
      const defaultMacCommandPath = join(globalBinDir, 'knotport')

      writeFileSync(previewLauncher, BUNDLED_MAC_LAUNCHER, 'utf8')
      chmodSync(previewLauncher, 0o755)
      writeFileSync(releaseLauncher, BUNDLED_MAC_LAUNCHER, 'utf8')
      chmodSync(releaseLauncher, 0o755)
      const devScript = buildUnixCliLauncher(
        '/tmp/Electron',
        '/tmp/knotport/out/cli/index.js',
        join(homePath, 'Library', 'Application Support', 'knotport-dev')
      )
      writeFileSync(devLauncher, devScript, 'utf8')
      chmodSync(devLauncher, 0o755)

      const installer = new CliInstaller({
        platform: 'darwin',
        isPackaged: true,
        resourcesPath: releaseAppResources,
        userDataPath: join(homePath, 'Library', 'Application Support', 'Knotport'),
        execPath: join(root, 'Applications', 'Knotport.app', 'Contents', 'MacOS', 'Knotport'),
        appPath: join(releaseAppResources, 'app.asar'),
        homePath,
        defaultMacCommandPath,
        processPathEnv: [previewAppBin, devProfileCliBin, globalBinDir].join(':')
      })

      const before = await installer.getStatus()
      expect(before.state).toBe('not_installed')
      expect(before.commandPath).toBe(defaultMacCommandPath)

      const after = await installer.install()
      expect(after.state).toBe('installed')
      expect(after.commandPath).toBe(defaultMacCommandPath)
      expect(readlinkSync(defaultMacCommandPath)).toBe(releaseLauncher)

      // Sibling .app bundle launcher and private profile launcher must remain intact regular files.
      expect(lstatSync(previewLauncher).isSymbolicLink()).toBe(false)
      expect(readFileSync(previewLauncher, 'utf8')).toBe(BUNDLED_MAC_LAUNCHER)
      expect(lstatSync(devLauncher).isSymbolicLink()).toBe(false)
      expect(readFileSync(devLauncher, 'utf8')).toBe(devScript)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('refuses install and remove when commandPathOverride targets a path inside a macOS .app bundle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'knotport-cli-bundle-guard-'))
    try {
      const previewLauncher = join(
        root,
        'Knotport Next Preview 001.app',
        'Contents',
        'Resources',
        'bin',
        'knotport'
      )
      const releaseAppResources = join(root, 'Knotport.app', 'Contents', 'Resources')
      const releaseLauncher = join(releaseAppResources, 'bin', 'knotport')
      mkdirSync(join(root, 'Knotport Next Preview 001.app', 'Contents', 'Resources', 'bin'), {
        recursive: true
      })
      mkdirSync(join(releaseAppResources, 'bin'), { recursive: true })
      writeFileSync(previewLauncher, BUNDLED_MAC_LAUNCHER, 'utf8')
      chmodSync(previewLauncher, 0o755)
      writeFileSync(releaseLauncher, BUNDLED_MAC_LAUNCHER, 'utf8')
      chmodSync(releaseLauncher, 0o755)

      const installer = new CliInstaller({
        platform: 'darwin',
        isPackaged: true,
        resourcesPath: releaseAppResources,
        userDataPath: join(root, 'userData'),
        execPath: join(root, 'Knotport.app', 'Contents', 'MacOS', 'Knotport'),
        appPath: join(releaseAppResources, 'app.asar'),
        homePath: root,
        commandPathOverride: previewLauncher
      })

      expect((await installer.getStatus()).state).toBe('conflict')
      await expect(installer.install()).rejects.toThrow(/non-Knotport|app bundle/)
      await expect(installer.remove()).rejects.toThrow(/non-Knotport|app bundle/)
      expect(lstatSync(previewLauncher).isSymbolicLink()).toBe(false)
      expect(readFileSync(previewLauncher, 'utf8')).toBe(BUNDLED_MAC_LAUNCHER)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('does not treat the bundled macOS launcher template as a managed dev wrapper', () => {
    expect(extractManagedUnixLauncherTarget(BUNDLED_MAC_LAUNCHER)).toBeNull()
    const generated = buildUnixCliLauncher(
      '/Applications/Knotport.app/Contents/MacOS/Knotport',
      '/Users/example/knotport/out/cli/index.js',
      '/Users/example/Library/Application Support/knotport-dev'
    )
    expect(extractManagedUnixLauncherTarget(generated)).toBe(
      '/Users/example/knotport/out/cli/index.js'
    )
  })
})
