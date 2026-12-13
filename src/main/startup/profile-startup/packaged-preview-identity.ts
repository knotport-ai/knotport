import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'

export type MacFixedAcceptanceRole = 'original' | 'preview'

export type PackagedPreviewMetadata = {
  userDataDirName: string | null
  productName: string | null
  appId: string | null
  macFixedEntry: boolean
  macSecondaryWindow: boolean
  macFixedAcceptance?: MacFixedAcceptanceRole
}

const EMPTY_PACKAGED_PREVIEW_METADATA: PackagedPreviewMetadata = {
  userDataDirName: null,
  productName: null,
  appId: null,
  macFixedEntry: false,
  macSecondaryWindow: false
}

const metadataCache = new Map<string, PackagedPreviewMetadata>()

function cleanMetadataString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function cleanUserDataDirName(value: unknown): string | null {
  const cleaned = cleanMetadataString(value)
  if (!cleaned) {
    return null
  }
  if (
    cleaned === '.' ||
    cleaned === '..' ||
    cleaned.includes('/') ||
    cleaned.includes('\\') ||
    cleaned.includes('\0')
  ) {
    return null
  }
  return cleaned
}

export function parsePackagedPreviewMetadata(raw: unknown): PackagedPreviewMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return EMPTY_PACKAGED_PREVIEW_METADATA
  }
  const acceptance = 'knotportMacFixedAcceptance' in raw ? raw.knotportMacFixedAcceptance : null
  return {
    ...(acceptance === 'original' || acceptance === 'preview'
      ? { macFixedAcceptance: acceptance }
      : {}),
    userDataDirName:
      'knotportUserDataDirName' in raw ? cleanUserDataDirName(raw.knotportUserDataDirName) : null,
    productName: 'knotportProductName' in raw ? cleanMetadataString(raw.knotportProductName) : null,
    appId: 'knotportAppId' in raw ? cleanMetadataString(raw.knotportAppId) : null,
    macFixedEntry: 'knotportMacFixedEntry' in raw && raw.knotportMacFixedEntry === true,
    macSecondaryWindow:
      'knotportMacSecondaryWindow' in raw && raw.knotportMacSecondaryWindow === true
  }
}

export function readPackagedPreviewMetadata(
  appPath: string | null | undefined
): PackagedPreviewMetadata {
  if (!appPath) {
    return EMPTY_PACKAGED_PREVIEW_METADATA
  }
  const cached = metadataCache.get(appPath)
  if (cached) {
    return cached
  }
  try {
    const manifestPath = join(appPath, 'package.json')
    const manifest: unknown = createRequire(manifestPath)(manifestPath)
    const parsed = parsePackagedPreviewMetadata(manifest)
    metadataCache.set(appPath, parsed)
    return parsed
  } catch {
    metadataCache.set(appPath, EMPTY_PACKAGED_PREVIEW_METADATA)
    return EMPTY_PACKAGED_PREVIEW_METADATA
  }
}

type PreviewElectronApp = {
  isPackaged: boolean
  getAppPath(): string
  getPath(name: 'appData'): string
  setName(name: string): void
  setPath(name: 'userData', value: string): void
}

export function applyPackagedPreviewUserDataPath(electronApp: PreviewElectronApp): void {
  const preview = readPackagedPreviewMetadata(electronApp.getAppPath())
  if (!preview.userDataDirName) {
    return
  }
  const explicitOverride = process.env.KNOTPORT_PREVIEW_USER_DATA_PATH?.trim()
  if (explicitOverride && isAbsolute(explicitOverride)) {
    electronApp.setPath('userData', explicitOverride)
    return
  }
  electronApp.setPath('userData', join(electronApp.getPath('appData'), preview.userDataDirName))
}

export function applyPackagedReadyAppName(
  electronApp: PreviewElectronApp,
  appName: string,
  canonicalUserDataPath: string
): void {
  electronApp.setName(appName)
  if (
    electronApp.isPackaged &&
    readPackagedPreviewMetadata(electronApp.getAppPath()).userDataDirName
  ) {
    // app.setName resets userData to appData/<appName>; keep the stable preview profile path pinned.
    electronApp.setPath('userData', canonicalUserDataPath)
  }
}
