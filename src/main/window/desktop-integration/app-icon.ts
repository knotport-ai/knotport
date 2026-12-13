import { execFile as execFileChildProcess } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { app, BrowserWindow, nativeImage, nativeTheme } from 'electron'
import classicIcon from '../../../../resources/icon.png?asset'
import classicNightIcon from '../../../../resources/icon-night.png?asset'
import classicDevIcon from '../../../../resources/icon-dev.png?asset'
import classicDevMacIcon from '../../../../resources/icon-dev-mac.png?asset'
import classicDevMacNightIcon from '../../../../resources/icon-dev-mac-night.png?asset'
import classicDayMacIcon from '../../../../resources/app-icons/knotport-classic-day-mac.png?asset'
import classicNightMacIcon from '../../../../resources/app-icons/knotport-classic-night-mac.png?asset'
import classicNightMacDockIcon from '../../../../resources/app-icons/knotport-classic-night-mac.png?asset&asarUnpack'
import watercolorIcon from '../../../../resources/app-icons/knotport-watercolor.png?asset'
import watercolorMacIcon from '../../../../resources/app-icons/knotport-watercolor-mac.png?asset'
import watercolorMacDockIcon from '../../../../resources/app-icons/knotport-watercolor-mac.png?asset&asarUnpack'
import blueIcon from '../../../../resources/app-icons/knotport-blue.png?asset'
import blueMacDockIcon from '../../../../resources/app-icons/knotport-blue.png?asset&asarUnpack'
import {
  CUSTOM_APP_ICON_ID,
  normalizeAppIconId,
  type AppIconId,
  type BuiltInAppIconId
} from '../../../shared/app-lifecycle/identity/app-icon'
import { getCustomAppIconPath, getCustomAppIconRevision, hasCustomAppIcon } from './custom-app-icon'
import {
  clearMacCustomIconMetadata,
  enqueueMacDockIconPersistence,
  runMacCustomIconCommand,
  type MacDockExecFile
} from './mac-dock-icon-persistence'
import { fitAppIconToPlatformShape } from './platform-app-icon-shape'
import { readPackagedPreviewMetadata } from '../../startup/profile-startup/packaged-preview-identity'

const MAC_DOCK_ICON_PATHS = {
  watercolor: watercolorMacDockIcon,
  blue: blueMacDockIcon
} satisfies Record<Exclude<BuiltInAppIconId, 'classic'>, string>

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
let customAppIconImageCache: { revision: number; image: Electron.NativeImage } | null = null

function shouldUseDarkClassicIcon(): boolean {
  return nativeTheme?.shouldUseDarkColors === true
}

// The -mac variants sit in Apple's 824/1024 icon tile; Windows and Linux keep their larger tiles (#5357).
function getClassicAppIconPath(isDark = shouldUseDarkClassicIcon()): string {
  if (process.platform === 'darwin') {
    if (app.isPackaged) {
      return isDark ? classicNightMacIcon : classicDayMacIcon
    }
    return isDark ? classicDevMacNightIcon : classicDevMacIcon
  }
  if (isDark) {
    return classicNightIcon
  }
  return app.isPackaged ? classicIcon : classicDevIcon
}

export function getAppIconPath(value: unknown): string {
  const iconId = normalizeAppIconId(value)
  if (iconId === CUSTOM_APP_ICON_ID) {
    // A missing import (removed file, copied settings) falls back instead of showing a blank tile.
    return hasCustomAppIcon() ? getCustomAppIconPath() : getClassicAppIconPath()
  }
  if (iconId === 'classic') {
    return getClassicAppIconPath()
  }
  if (iconId === 'watercolor') {
    return process.platform === 'darwin' ? watercolorMacIcon : watercolorIcon
  }
  return blueIcon
}

export function createAppIconImage(value: unknown): Electron.NativeImage {
  const iconPath = getAppIconPath(value)
  // Built-in assets already follow each platform's icon shape; only imported art needs fitting.
  if (iconPath !== getCustomAppIconPath()) {
    return nativeImage.createFromPath(iconPath)
  }
  const revision = getCustomAppIconRevision()
  if (customAppIconImageCache?.revision !== revision) {
    // Shaping is a full-size pixel pass, so run it once per imported file.
    const image = fitAppIconToPlatformShape(nativeImage.createFromPath(iconPath))
    customAppIconImageCache = { revision, image }
  }
  return customAppIconImageCache.image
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
  const iconId = normalizeAppIconId(value)
  const isDark = shouldUseDarkClassicIcon()
  const generation = ++macDockIconPersistenceGeneration
  enqueueMacDockIconPersistence(async () => {
    if (generation !== macDockIconPersistenceGeneration) {
      return
    }
    if (iconId === 'classic') {
      if (isDark) {
        await runMacCustomIconCommand(execFile, appBundlePath, classicNightMacDockIcon)
        return
      }
      const cleared = await clearMacCustomIconMetadata(execFile, appBundlePath)
      // Empty image reaches AppKit as nil, so the Dock draws the sharp bundle icns once no custom icon remains.
      if (cleared && generation === macDockIconPersistenceGeneration) {
        app.dock?.setIcon(nativeImage.createEmpty())
      }
      return
    }
    if (iconId === CUSTOM_APP_ICON_ID) {
      // Imported icons never touch the signed bundle; only clear what an earlier built-in choice wrote.
      await clearMacCustomIconMetadata(execFile, appBundlePath)
      return
    }
    // Finder metadata supplies the stopped app’s Dock icon; Electron only changes the live tile.
    await runMacCustomIconCommand(execFile, appBundlePath, MAC_DOCK_ICON_PATHS[iconId])
  })
}

function applyResolvedAppIconImage(
  iconId: AppIconId,
  isDark: boolean,
  image: Electron.NativeImage
): void {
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

export function applyAppIcon(value: unknown): void {
  const iconId = normalizeAppIconId(value)
  const isDark = shouldUseDarkClassicIcon()
  applyResolvedAppIconImage(iconId, isDark, createAppIconImage(value))
}

export function syncAppIconWithTheme(value: unknown): void {
  const iconId = normalizeAppIconId(value)
  const isDark = shouldUseDarkClassicIcon()
  if (
    iconId === 'classic' &&
    (lastAppliedAppIconState?.iconId !== 'classic' || lastAppliedAppIconState.isDark !== isDark)
  ) {
    applyResolvedAppIconImage(
      'classic',
      isDark,
      nativeImage.createFromPath(getClassicAppIconPath(isDark))
    )
    return
  }
  lastAppliedAppIconState = { iconId, isDark }
}

export function registerAppIconThemeSync(getAppIcon: () => unknown): () => void {
  lastAppliedAppIconState = {
    iconId: normalizeAppIconId(getAppIcon()),
    isDark: shouldUseDarkClassicIcon()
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
