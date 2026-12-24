import { execFile as execFileChildProcess } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { app, BrowserWindow, nativeImage, nativeTheme } from 'electron'
import orangeLight from './app-icons/orange-light.png?asset&asarUnpack'
import orangeDark from './app-icons/orange-dark.png?asset&asarUnpack'
import caramelLight from './app-icons/caramel-light.png?asset&asarUnpack'
import caramelDark from './app-icons/caramel-dark.png?asset&asarUnpack'
import coralLight from './app-icons/coral-light.png?asset&asarUnpack'
import coralDark from './app-icons/coral-dark.png?asset&asarUnpack'
import glacierLight from './app-icons/glacier-light.png?asset&asarUnpack'
import glacierDark from './app-icons/glacier-dark.png?asset&asarUnpack'
import milkLight from './app-icons/milk-light.png?asset&asarUnpack'
import milkDark from './app-icons/milk-dark.png?asset&asarUnpack'
import quietLight from './app-icons/quiet-light.png?asset&asarUnpack'
import quietDark from './app-icons/quiet-dark.png?asset&asarUnpack'
import { normalizeAppIconId, type AppIconId } from '../../../shared/app-lifecycle/identity/app-icon'
import {
  enqueueMacDockIconPersistence,
  runMacCustomIconCommand,
  type MacDockExecFile
} from './mac-dock-icon-persistence'
import { readPackagedPreviewMetadata } from '../../startup/profile-startup/packaged-preview-identity'

const icons = {
  orange: { light: orangeLight, dark: orangeDark },
  caramel: { light: caramelLight, dark: caramelDark },
  coral: { light: coralLight, dark: coralDark },
  glacier: { light: glacierLight, dark: glacierDark },
  milk: { light: milkLight, dark: milkDark },
  quiet: { light: quietLight, dark: quietDark }
} satisfies Record<AppIconId, { light: string; dark: string }>

type PersistMacDockIconOptions = {
  appBundlePath?: string
  execFile?: MacDockExecFile
  isDevApp?: boolean
  platform?: NodeJS.Platform
}

type AppliedAppIconState = {
  iconId: AppIconId
  isDark: boolean
}

const defaultMacDockExecFile: MacDockExecFile = (file, args, optionsOrCallback, callback) => {
  if (typeof optionsOrCallback === 'function') {
    return execFileChildProcess(file, args, optionsOrCallback)
  }
  return execFileChildProcess(file, args, optionsOrCallback, callback ?? (() => {}))
}

let macDockIconPersistenceGeneration = 0
let lastAppliedAppIconState: AppliedAppIconState | null = null

export function getAppIconPath(value: unknown, isDark = nativeTheme.shouldUseDarkColors): string {
  return icons[normalizeAppIconId(value)][isDark ? 'dark' : 'light']
}

export function createAppIconImage(
  value: unknown,
  isDark = nativeTheme.shouldUseDarkColors
): Electron.NativeImage {
  const image = nativeImage.createFromPath(getAppIconPath(value, isDark))
  // The bundled PNGs include the macOS Dock margin. Other platforms use the full tile.
  if (process.platform === 'darwin' || image.isEmpty()) {
    return image
  }
  const side = image.getSize().width
  const inset = Math.round((side * 100) / 1024)
  const size = side - inset * 2
  return image.crop({ x: inset, y: inset, width: size, height: size })
}

function getMacAppBundlePath(): string | undefined {
  const appBundlePath = resolve(dirname(app.getPath('exe')), '..', '..')
  return appBundlePath.endsWith('.app') ? appBundlePath : undefined
}

export function persistMacDockIcon(value: unknown, options: PersistMacDockIconOptions = {}): void {
  const platform = options.platform ?? process.platform
  const isDevApp = options.isDevApp ?? !app.isPackaged
  if (platform !== 'darwin' || isDevApp) {
    return
  }
  // Preview bundles must keep their signature intact. Only update the running Dock tile.
  const preview = readPackagedPreviewMetadata(app.getAppPath())
  if (preview.macFixedAcceptance || preview.userDataDirName) {
    return
  }
  const appBundlePath = options.appBundlePath ?? getMacAppBundlePath()
  if (!appBundlePath) {
    return
  }
  const execFile = options.execFile ?? defaultMacDockExecFile
  const iconPath = getAppIconPath(value)
  const generation = ++macDockIconPersistenceGeneration
  enqueueMacDockIconPersistence(async () => {
    if (generation === macDockIconPersistenceGeneration) {
      // Finder metadata supplies the stopped app's icon. Electron changes the live tile.
      await runMacCustomIconCommand(execFile, appBundlePath, iconPath)
    }
  })
}

export function applyAppIcon(value: unknown): void {
  const iconId = normalizeAppIconId(value)
  const isDark = nativeTheme.shouldUseDarkColors
  const image = createAppIconImage(iconId, isDark)
  if (image.isEmpty()) {
    return
  }
  lastAppliedAppIconState = { iconId, isDark }
  if (process.platform === 'darwin') {
    app.dock?.setIcon(image)
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.setIcon(image)
    }
  }
  persistMacDockIcon(iconId)
}

export function syncAppIconWithTheme(value: unknown): void {
  const iconId = normalizeAppIconId(value)
  if (
    lastAppliedAppIconState?.iconId !== iconId ||
    lastAppliedAppIconState.isDark !== nativeTheme.shouldUseDarkColors
  ) {
    applyAppIcon(iconId)
  }
}

export function registerAppIconThemeSync(getAppIcon: () => unknown): () => void {
  lastAppliedAppIconState = {
    iconId: normalizeAppIconId(getAppIcon()),
    isDark: nativeTheme.shouldUseDarkColors
  }
  const handleThemeUpdated = (): void => {
    syncAppIconWithTheme(getAppIcon())
  }
  nativeTheme.on('updated', handleThemeUpdated)
  const stop = (): void => {
    nativeTheme.removeListener('updated', handleThemeUpdated)
    app.removeListener?.('will-quit', stop)
  }
  app.once?.('will-quit', stop)
  return stop
}
