import type * as ChildProcess from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type FakeNativeImage = {
  sourcePath: string | null
  isEmpty: () => boolean
  getSize: () => { width: number; height: number }
  crop: (rect: { width: number; height: number }) => FakeNativeImage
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
    windows: FakeWindow[]
    createFakeNativeImage: (sourcePath: string | null) => FakeNativeImage
    nativeTheme: FakeNativeTheme
  } => {
    const updatedListeners = new Set<() => void>()
    const createFakeNativeImage = (sourcePath: string | null): FakeNativeImage => ({
      sourcePath,
      isEmpty: () => sourcePath === null,
      getSize: () => (sourcePath === null ? { width: 0, height: 0 } : { width: 512, height: 512 }),
      crop: ({ width, height }) => ({
        ...createFakeNativeImage(sourcePath),
        getSize: () => ({ width, height })
      })
    })
    return {
      userDataDir: '',
      isPackaged: true,
      appPath: '/fixture/ordinary.app/Contents/Resources/app.asar',
      exePath: '/Applications/Knotport.app/Contents/MacOS/Knotport',
      dockIcons: [],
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
      }
    }
  },
  BrowserWindow: {
    getAllWindows: () => electronState.windows
  },
  nativeImage: {
    createFromPath: (iconPath: string) => electronState.createFakeNativeImage(iconPath)
  },
  nativeTheme: electronState.nativeTheme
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

  it.each(['orange', 'caramel', 'coral', 'glacier', 'milk', 'quiet'])(
    'uses both backgrounds for %s and ignores duplicate theme events',
    (id) => {
      electronState.isPackaged = false
      const window = createFakeWindow()
      const closed = createFakeWindow()
      closed.destroyed = true
      electronState.windows.push(window, closed)
      applyAppIcon(id)
      const stop = registerAppIconThemeSync(() => id)
      electronState.nativeTheme.emitUpdated()
      electronState.nativeTheme.shouldUseDarkColors = true
      electronState.nativeTheme.emitUpdated()
      electronState.nativeTheme.emitUpdated()
      electronState.nativeTheme.shouldUseDarkColors = false
      syncAppIconWithTheme(id)
      stop()
      electronState.nativeTheme.shouldUseDarkColors = true
      electronState.nativeTheme.emitUpdated()
      const expected = [`${id}-light.png`, `${id}-dark.png`, `${id}-light.png`]
      expect(electronState.dockIcons.map((name) => assetBasename(name ?? ''))).toEqual(expected)
      expect(window.icons.map((name) => assetBasename(name ?? ''))).toEqual(expected)
      expect(closed.icons).toEqual([])
    }
  )

  it('resolves only presets even with a legacy import on disk', () => {
    const dir = join(electronState.userDataDir, 'app-icon')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'custom.png')
    writeFileSync(file, 'legacy')
    for (const value of ['classic', 'watercolor', 'custom', file, '../other.png', null, {}]) {
      expect(assetBasename(getAppIconPath(value))).toBe('orange-light.png')
    }
    expect(assetBasename(getAppIconPath('blue'))).toBe('glacier-light.png')
    expect(readFileSync(file, 'utf8')).toBe('legacy')
  })

  it.each(['win32', 'linux'] as const)(
    'keeps the full tile and skips the Dock on %s',
    async (platform) => {
      setPlatform(platform)
      persistentCommands.length = 0
      applyAppIcon('milk')
      expect(createAppIconImage('milk').getSize()).toEqual({ width: 412, height: 412 })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(electronState.dockIcons).toEqual([])
      expect(persistentCommands).toEqual([])
    }
  )

  it('persists only the latest packaged Dock choice with its current background', async () => {
    const paths: string[] = []
    const persist = (value: string) =>
      persistMacDockIcon(value, {
        execFile: (_file, _args, options, done) => {
          if (typeof options !== 'function') {
            paths.push(assetBasename(options.env?.KNOTPORT_APP_ICON_PATH ?? ''))
          }
          done?.(null)
        }
      })
    persist('orange')
    persist('caramel')
    electronState.nativeTheme.shouldUseDarkColors = true
    persist('coral')
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(paths).toEqual(['coral-dark.png'])
    electronState.nativeTheme.shouldUseDarkColors = false
    persist('coral')
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(paths).toEqual(['coral-dark.png', 'coral-light.png'])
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
          'glacier-light.png',
          'orange-light.png',
          'orange-dark.png'
        ])
        expect(window.icons.map((name) => name && assetBasename(name))).toEqual([
          'glacier-light.png',
          'orange-light.png',
          'orange-dark.png'
        ])
      } finally {
        electronState.appPath = previousAppPath
        electronState.exePath = previousExePath
      }
    }
  )
})
