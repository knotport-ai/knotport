// Appearance, power, screen and the Electron services knotportd has no counterpart for.
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { sendDesktopNative } from '../desktop-native-bridge'
import { inert, noop, withGetters } from './shim-properties'

// ── appearance and system ──
function systemUsesDarkColors(): boolean {
  if (process.platform !== 'darwin') {
    return false
  }
  try {
    return execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleInterfaceStyle'], {
      encoding: 'utf8',
      timeout: 1_000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).includes('Dark')
  } catch {
    return false
  }
}
const nativeThemeMembers = Object.assign(new EventEmitter(), {
  themeSource: 'system' as 'system' | 'light' | 'dark',
  shouldUseHighContrastColors: false,
  shouldUseInvertedColorScheme: false,
  prefersReducedTransparency: false
})
// Setting themeSource follows Electron: the window's appearance changes with it.
let themeSource: 'system' | 'light' | 'dark' = 'system'
Object.defineProperty(nativeThemeMembers, 'themeSource', {
  enumerable: true,
  get: () => themeSource,
  set: (next: 'system' | 'light' | 'dark') => {
    themeSource = next
    sendDesktopNative('window_set_appearance', { theme: next })
  }
})
export const nativeTheme = withGetters(nativeThemeMembers, {
  shouldUseDarkColors: () =>
    nativeThemeMembers.themeSource === 'system'
      ? systemUsesDarkColors()
      : nativeThemeMembers.themeSource === 'dark'
})

const emptyImage = inert<Record<string, unknown>>({
  isEmpty: () => true,
  toPNG: () => Buffer.alloc(0),
  toJPEG: () => Buffer.alloc(0),
  toDataURL: () => '',
  toBitmap: () => Buffer.alloc(0),
  getSize: () => ({ width: 0, height: 0 }),
  resize: () => emptyImage,
  crop: () => emptyImage,
  setTemplateImage: noop
})
export const nativeImage = {
  createEmpty: () => emptyImage,
  createFromPath: () => emptyImage,
  createFromBuffer: () => emptyImage,
  createFromDataURL: () => emptyImage,
  createFromNamedImage: () => emptyImage
}

export const powerMonitor = Object.assign(new EventEmitter(), {
  getSystemIdleTime: () => 0,
  getSystemIdleState: () => 'active',
  isOnBatteryPower: () => false,
  onBatteryPower: false
})
export const powerSaveBlocker = { start: () => 0, stop: noop, isStarted: () => false }
const display = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  workArea: { x: 0, y: 0, width: 1440, height: 900 },
  workAreaSize: { width: 1440, height: 900 },
  size: { width: 1440, height: 900 },
  scaleFactor: 2,
  rotation: 0,
  internal: true
}
export const screen = Object.assign(new EventEmitter(), {
  getPrimaryDisplay: () => display,
  getAllDisplays: () => [display],
  getDisplayNearestPoint: () => display,
  getDisplayMatching: () => display,
  getCursorScreenPoint: () => ({ x: 0, y: 0 })
})
export const systemPreferences = inert<Record<string, unknown>>({
  getMediaAccessStatus: () => 'not-determined',
  askForMediaAccess: async () => false,
  isTrustedAccessibilityClient: () => false,
  getUserDefault: () => undefined,
  canPromptTouchID: () => false,
  getAccentColor: () => '0a84ffff',
  getAnimationSettings: () => ({ shouldRenderRichAnimation: true, prefersReducedMotion: false }),
  on: noop,
  off: noop,
  subscribeNotification: () => 0,
  unsubscribeNotification: noop
})

// knotportd keeps secrets in its own sealed store; Electron's safeStorage is never available here.
export const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: () => {
    throw new Error('safe_storage_unavailable_in_knotportd')
  },
  decryptString: () => {
    throw new Error('safe_storage_unavailable_in_knotportd')
  },
  getSelectedStorageBackend: () => 'unknown'
}

export const net = {
  fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, init),
  isOnline: () => true,
  online: true,
  request: () => {
    throw new Error('electron_net_request_unavailable_in_knotportd')
  }
}
const inertSession = inert<Record<string, unknown>>({
  fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, init),
  cookies: inert({ get: async () => [] }),
  webRequest: inert(),
  protocol: inert(),
  getUserAgent: () => `Knotport/${getAppEnvironment().getVersion()}`
})
export const session = {
  defaultSession: inertSession,
  fromPartition: () => inertSession,
  fromPath: () => inertSession
}
export const protocol = inert<Record<string, unknown>>({
  handle: noop,
  unhandle: noop,
  isProtocolHandled: () => false,
  registerSchemesAsPrivileged: noop
})
export const crashReporter = {
  start: noop,
  addExtraParameter: noop,
  removeExtraParameter: noop,
  getParameters: () => ({}),
  getLastCrashReport: () => null,
  getUploadedReports: () => []
}
export const autoUpdater = Object.assign(new EventEmitter(), {
  setFeedURL: noop,
  checkForUpdates: noop,
  quitAndInstall: noop,
  getFeedURL: () => ''
})
export const utilityProcess = {
  fork: () => {
    throw new Error('electron_utility_process_unavailable_in_knotportd')
  }
}
export class MessageChannelMain {
  constructor() {
    throw new Error('electron_message_ports_unavailable_in_knotportd')
  }
}
export class WebContentsView {
  constructor() {
    throw new Error('electron_web_contents_view_unavailable_in_knotportd')
  }
}
export const globalShortcut = {
  register: () => false,
  unregister: noop,
  unregisterAll: noop,
  isRegistered: () => false
}
export const desktopCapturer = { getSources: async () => [] }
export const contentTracing = inert()
export const inAppPurchase = inert()
export const pushNotifications = inert()
export const TouchBar = class {}
export const ShareMenu = class {}
export const ClipboardItem = class {}
