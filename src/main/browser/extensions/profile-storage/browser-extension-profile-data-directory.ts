import { app } from 'electron'
import { join } from 'node:path'

let knotportProfileDirectory: string | null = null

/** Browser profile ids repeat across Knotport profiles ("default"), so their extension data lives per Knotport profile. */
export function configureBrowserExtensionProfileDataDirectory(profileDirectory: string): void {
  knotportProfileDirectory = profileDirectory
}

/** Root of the per-browser-profile extension stores (sync storage, grants and state, DNR). */
export function getBrowserExtensionProfileDataDirectory(): string {
  return join(knotportProfileDirectory ?? app.getPath('userData'), 'browser-extensions')
}
