import type * as ChildProcess from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type FakeNativeImage = {
  sourcePath: string | null
  isEmpty: () => boolean
  getSize: () => { width: number; height: number }
  toBitmap: () => Buffer
}

type FakeWindow = {
  destroyed: boolean
  icons: (string | null)[]
  isDestroyed: () => boolean
  setIcon: (image: FakeNativeImage) => void
}

type FakeNativeTheme = {
  shouldUseDarkColors: boolean
  themeSource: 'system' | 'light' | 'dark'
  on: (event: string, listener: () => void) => void
  removeListener: (event: string, listener: () => void) => void
  removeAllListeners: () => void
  emitUpdated: () => void
}

const persistentCommands = vi.hoisted(() => [] as string[])

const electronState = vi.hoisted(
  (): {
    userDataDir: string
    isPackaged: boolean
    appPath: string
    exePath: string
    dockIcons: (string | null)[]
    onDockIconSet: (() => void) | null
    windows: FakeWindow[]
    createFakeNativeImage: (sourcePath: string | null) => FakeNativeImage
    nativeTheme: FakeNativeTheme
  } => {
    const updatedListeners = new Set<() => void>()
    const createFakeNativeImage = (sourcePath: string | null): FakeNativeImage => ({
      sourcePath,
      isEmpty: () => sourcePath === null,
      getSize: () => (sourcePath === null ? { width: 0, height: 0 } : { width: 64, height: 64 }),
      toBitmap: () => Buffer.alloc(64 * 64 * 4, 255)
    })
    return {
      userDataDir: '',
      isPackaged: true,
      appPath: '/fixture/ordinary.app/Contents/Resources/app.asar',
      exePath: '/Applications/Knotport.app/Contents/MacOS/Knotport',
      dockIcons: [],
      onDockIconSet: null,
      windows: [],
      createFakeNativeImage,
      nativeTheme: {
        shouldUseDarkColors: false,
        themeSource: 'system',
        on: (event: string, listener: () => void): void => {
          if (event === 'updated') {
            updatedListeners.add(listener)
          }
        },
        removeListener: (event: string, listener: () => void): void => {
          if (event === 'updated') {
            updatedListeners.delete(listener)
          }
        },
        removeAllListeners: (): void => {
          updatedListeners.clear()
        },
        emitUpdated: (): void => {
          for (const listener of updatedListeners) {
            listener()
          }
        }
      }
    }
  }
)

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof ChildProcess>()),
  execFile: (
    file: string,
    _args: string[],
    options: unknown,
    callback: (failure: Error | null) => void
  ) => {
    persistentCommands.push(file)
    if (typeof options === 'function') {
      options(null)
    } else {
      callback(null)
    }
  }
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged(): boolean {
      return electronState.isPackaged
    },
    getAppPath: () => electronState.appPath,
    getPath: (name: string): string => {
      if (name === 'exe') {
        return electronState.exePath
      }
      return electronState.userDataDir
    },
    dock: {
      setIcon: (image: FakeNativeImage): void => {
        const name = image.sourcePath?.split(/[\\/]/).pop() ?? null
        electronState.dockIcons.push(name)
        electronState.onDockIconSet?.()
      }
    }
  },
  BrowserWindow: {
    getAllWindows: () => electronState.windows
  },
  nativeImage: {
    createEmpty: () => electronState.createFakeNativeImage(null),
    createFromPath: (iconPath: string) => electronState.createFakeNativeImage(iconPath),
    createFromBitmap: () => electronState.createFakeNativeImage('shaped-custom.png')
  },
  nativeTheme: electronState.nativeTheme
}))

vi.mock('../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => electronState.userDataDir
}))

electronState.userDataDir = mkdtempSync(join(tmpdir(), 'knotport-app-icon-test-'))

import {
  applyAppIcon,
  createAppIconImage,
  getAppIconPath,
  persistMacDockIcon,
  registerAppIconThemeSync,
  syncAppIconWithTheme
} from './app-icon'

const originalPlatform = process.platform

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', {
    configurable: true,
    value: platform
  })
}

function createFakeWindow(): FakeWindow {
  const icons: (string | null)[] = []
  return {
    destroyed: false,
    icons,
    isDestroyed() {
      return this.destroyed
    },
    setIcon(image: FakeNativeImage) {
      icons.push(image.sourcePath ? basename(image.sourcePath) : null)
    }
  }
}

function assetBasename(assetPath: string): string {
  return basename(assetPath.split('?')[0] ?? assetPath)
}

describe('app-icon theme switching', () => {
  beforeEach(() => {
    setPlatform('darwin')
    electronState.isPackaged = true
    electronState.exePath = '/Applications/Knotport.app/Contents/MacOS/Knotport'
    electronState.dockIcons.length = 0
    electronState.onDockIconSet = null
    electronState.windows.length = 0
    electronState.nativeTheme.shouldUseDarkColors = false
    electronState.nativeTheme.themeSource = 'system'
    electronState.nativeTheme.removeAllListeners()
    rmSync(join(electronState.userDataDir, 'app-icon'), { recursive: true, force: true })
  })

  afterEach(() => {
    setPlatform(originalPlatform)
  })

  afterAll(() => {
    rmSync(electronState.userDataDir, { recursive: true, force: true })
  })

  it('switches classic icon path and image between daytime and starry-night assets across platforms', () => {
    setPlatform('darwin')
    electronState.isPackaged = true
    electronState.nativeTheme.shouldUseDarkColors = false
    expect(assetBasename(getAppIconPath('classic'))).toBe('knotport-classic-day-mac.png')
    expect(createAppIconImage('classic').isEmpty()).toBe(false)

    electronState.nativeTheme.shouldUseDarkColors = true
    expect(assetBasename(getAppIconPath('classic'))).toBe('knotport-classic-night-mac.png')
    expect(createAppIconImage('classic').isEmpty()).toBe(false)

    electronState.isPackaged = false
    electronState.nativeTheme.shouldUseDarkColors = false
    expect(assetBasename(getAppIconPath('classic'))).toBe('icon-dev-mac.png')

    electronState.nativeTheme.shouldUseDarkColors = true
    expect(assetBasename(getAppIconPath('classic'))).toBe('icon-dev-mac-night.png')

    setPlatform('linux')
    electronState.isPackaged = true
    electronState.nativeTheme.shouldUseDarkColors = false
    expect(assetBasename(getAppIconPath('classic'))).toBe('icon.png')

    electronState.nativeTheme.shouldUseDarkColors = true
    expect(assetBasename(getAppIconPath('classic'))).toBe('icon-night.png')

    electronState.isPackaged = false
    electronState.nativeTheme.shouldUseDarkColors = false
    expect(assetBasename(getAppIconPath('classic'))).toBe('icon-dev.png')

    electronState.nativeTheme.shouldUseDarkColors = true
    expect(assetBasename(getAppIconPath('classic'))).toBe('icon-night.png')
  })

  it('updates Dock and windows on nativeTheme changes and deduplicates unchanged dark states', () => {
    electronState.isPackaged = false
    const mainWindow = createFakeWindow()
    electronState.windows.push(mainWindow)

    const currentIcon: unknown = 'classic'
    applyAppIcon(currentIcon)
    const stop = registerAppIconThemeSync(() => currentIcon)

    expect(electronState.dockIcons.map((name) => (name ? assetBasename(name) : null))).toEqual([
      'icon-dev-mac.png'
    ])
    expect(mainWindow.icons.map((name) => (name ? assetBasename(name) : null))).toEqual([
      'icon-dev-mac.png'
    ])

    // Duplicate updated event with unchanged shouldUseDarkColors must not reapply the Dock icon.
    electronState.nativeTheme.emitUpdated()
    expect(electronState.dockIcons).toHaveLength(1)

    electronState.nativeTheme.shouldUseDarkColors = true
    electronState.nativeTheme.emitUpdated()
    expect(electronState.dockIcons.map((name) => (name ? assetBasename(name) : null))).toEqual([
      'icon-dev-mac.png',
      'icon-dev-mac-night.png'
    ])
    expect(mainWindow.icons.map((name) => (name ? assetBasename(name) : null))).toEqual([
      'icon-dev-mac.png',
      'icon-dev-mac-night.png'
    ])

    // Another duplicate updated event while still dark stays a no-op.
    electronState.nativeTheme.emitUpdated()
    expect(electronState.dockIcons).toHaveLength(2)

    electronState.nativeTheme.shouldUseDarkColors = false
    electronState.nativeTheme.emitUpdated()
    expect(electronState.dockIcons.map((name) => (name ? assetBasename(name) : null))).toEqual([
      'icon-dev-mac.png',
      'icon-dev-mac-night.png',
      'icon-dev-mac.png'
    ])

    // Direct theme-source sync updates immediately and deduplicates the subsequent updated event.
    electronState.nativeTheme.shouldUseDarkColors = true
    syncAppIconWithTheme(currentIcon)
    electronState.nativeTheme.emitUpdated()
    expect(electronState.dockIcons.map((name) => (name ? assetBasename(name) : null))).toEqual([
      'icon-dev-mac.png',
      'icon-dev-mac-night.png',
      'icon-dev-mac.png',
      'icon-dev-mac-night.png'
    ])

    stop()
    electronState.nativeTheme.shouldUseDarkColors = false
    electronState.nativeTheme.emitUpdated()
    expect(electronState.dockIcons).toHaveLength(4)
  })

  it('persists classicNightMacDockIcon on packaged macOS in dark mode and clears back to bundle icns in light mode', async () => {
    const commands: {
      file: string
      args: string[]
      bundlePath: string | undefined
      iconPath: string | undefined
    }[] = []
    let onCommandComplete: (() => void) | null = null

    const waitForCommand = (): Promise<void> =>
      new Promise((resolve) => {
        onCommandComplete = () => {
          onCommandComplete = null
          resolve()
        }
      })

    const waitForDockIconReset = (): Promise<void> =>
      new Promise((resolve) => {
        electronState.onDockIconSet = () => {
          electronState.onDockIconSet = null
          resolve()
        }
      })

    const execFile = (
      file: string,
      args: string[],
      optionsOrCallback: { env?: NodeJS.ProcessEnv } | ((error: Error | null) => void),
      callback?: (error: Error | null) => void
    ): void => {
      const options = typeof optionsOrCallback === 'function' ? undefined : optionsOrCallback
      const done = typeof optionsOrCallback === 'function' ? optionsOrCallback : callback
      commands.push({
        file,
        args,
        bundlePath: options?.env?.KNOTPORT_APP_BUNDLE_PATH,
        iconPath: options?.env?.KNOTPORT_APP_ICON_PATH
      })
      done?.(null)
      onCommandComplete?.()
    }

    electronState.nativeTheme.shouldUseDarkColors = true
    const darkDone = waitForCommand()
    persistMacDockIcon('classic', {
      appBundlePath: '/Applications/Knotport.app',
      execFile,
      isDevApp: false,
      platform: 'darwin'
    })
    await darkDone
    expect(commands).toHaveLength(1)
    expect(commands[0]?.file).toBe('/usr/bin/osascript')
    expect(commands[0]?.bundlePath).toBe('/Applications/Knotport.app')
    expect(assetBasename(commands[0]?.iconPath ?? '')).toBe('knotport-classic-night-mac.png')
    expect(electronState.dockIcons).toEqual([])

    commands.length = 0
    electronState.nativeTheme.shouldUseDarkColors = false
    const lightDockReset = waitForDockIconReset()
    persistMacDockIcon('classic', {
      appBundlePath: '/Applications/Knotport.app',
      execFile,
      isDevApp: false,
      platform: 'darwin'
    })
    await lightDockReset
    expect(commands.map((command) => command.file)).toEqual([
      '/usr/bin/osascript',
      '/usr/bin/xattr',
      '/usr/bin/xattr'
    ])
    expect(commands[0]?.iconPath).toBeUndefined()
    expect(electronState.dockIcons).toEqual([null])
  })

  it.each(['original', 'preview', 'standalone'] as const)(
    'keeps the %s test bundle untouched while updating runtime icons',
    async (role) => {
      const bundle = join(electronState.userDataDir, `${role}.app`)
      const resources = join(bundle, 'Contents', 'Resources', 'app.asar')
      mkdirSync(resources, { recursive: true })
      writeFileSync(
        join(resources, 'package.json'),
        JSON.stringify(
          role === 'standalone'
            ? { knotportUserDataDirName: 'Knotport Preview' }
            : { knotportMacFixedEntry: true, knotportMacFixedAcceptance: role }
        )
      )
      const previousAppPath = electronState.appPath
      const previousExePath = electronState.exePath
      electronState.appPath = resources
      electronState.exePath = join(bundle, 'Contents', 'MacOS', 'Fixture')
      electronState.isPackaged = true
      persistentCommands.length = 0
      const window = createFakeWindow()
      electronState.windows.push(window)
      const drain = () => new Promise<void>((resolve) => setImmediate(resolve))
      try {
        // Apply the ready-time setting, then simulate a changed icon setting and a theme event.
        applyAppIcon('blue')
        await drain()
        applyAppIcon('classic')
        await drain()
        const stop = registerAppIconThemeSync(() => 'classic')
        try {
          electronState.nativeTheme.shouldUseDarkColors = true
          electronState.nativeTheme.emitUpdated()
          await drain()
        } finally {
          stop()
        }
        expect(persistentCommands).toEqual([])
        expect(electronState.dockIcons.map((name) => name && assetBasename(name))).toEqual([
          'knotport-blue.png',
          'knotport-classic-day-mac.png',
          'knotport-classic-night-mac.png'
        ])
        expect(window.icons.map((name) => name && assetBasename(name))).toEqual([
          'knotport-blue.png',
          'knotport-classic-day-mac.png',
          'knotport-classic-night-mac.png'
        ])
      } finally {
        electronState.appPath = previousAppPath
        electronState.exePath = previousExePath
      }
    }
  )

  it('leaves watercolor, blue, and custom icons unaffected by theme toggles', () => {
    electronState.isPackaged = false
    const customDir = join(electronState.userDataDir, 'app-icon')
    mkdirSync(customDir, { recursive: true })
    writeFileSync(join(customDir, 'custom.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    for (const [iconId, expectedFile] of [
      ['watercolor', 'knotport-watercolor-mac.png'],
      ['blue', 'knotport-blue.png'],
      ['custom', 'custom.png']
    ] as const) {
      electronState.dockIcons.length = 0
      electronState.nativeTheme.shouldUseDarkColors = false
      const stop = registerAppIconThemeSync(() => iconId)

      expect(assetBasename(getAppIconPath(iconId))).toBe(expectedFile)

      electronState.nativeTheme.shouldUseDarkColors = true
      electronState.nativeTheme.emitUpdated()
      expect(assetBasename(getAppIconPath(iconId))).toBe(expectedFile)
      expect(electronState.dockIcons).toEqual([])

      electronState.nativeTheme.shouldUseDarkColors = false
      electronState.nativeTheme.emitUpdated()
      expect(assetBasename(getAppIconPath(iconId))).toBe(expectedFile)
      expect(electronState.dockIcons).toEqual([])

      stop()
    }
  })
})
