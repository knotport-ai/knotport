import { execFileSync } from 'node:child_process'
import { copyFileSync, rmSync } from 'node:fs'
import path from 'node:path'

export const DEV_BUNDLE_ICON_FILE = 'electron.icns'

/** Notification Center and System Settings read the bundle on disk, so the runtime Dock icon is not enough. */
export function installDevBundleIcon({ appPath, iconSourcePath, execFile = execFileSync }) {
  const resourcesDir = path.join(appPath, 'Contents', 'Resources')
  const iconPath = path.join(resourcesDir, DEV_BUNDLE_ICON_FILE)
  // Stock Electron resources are read-only, so overwrite by replacing the file.
  rmSync(iconPath, { force: true })
  copyFileSync(iconSourcePath, iconPath)
  // A compiled asset catalog named by CFBundleIconName outranks CFBundleIconFile.
  rmSync(path.join(resourcesDir, 'Assets.car'), { force: true })
  try {
    execFile('/usr/bin/plutil', [
      '-remove',
      'CFBundleIconName',
      path.join(appPath, 'Contents', 'Info.plist')
    ])
  } catch {
    // Stock Electron has no CFBundleIconName; plutil fails when the key is absent.
  }
}
