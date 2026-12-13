// clipboard and menus inside knotportd: the Mac pasteboard directly, menus as the shell's popup.
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { requestDesktopNative } from '../desktop-native-bridge'
import { desktopWindow } from './shim-ipc-window'
import { inert, noop } from './shim-properties'
import { nativeImage } from './shim-system'

// ── clipboard (knotportd runs on this Mac, so the system pasteboard is the window's) ──
function pasteboard(command: 'pbcopy' | 'pbpaste', input?: string): string {
  if (process.platform !== 'darwin') {
    return ''
  }
  try {
    return execFileSync(`/usr/bin/${command}`, [], {
      input,
      encoding: 'utf8',
      timeout: 2_000,
      env: { ...process.env, LANG: process.env.LANG || 'en_US.UTF-8' }
    })
  } catch {
    return ''
  }
}
export const clipboard = inert<Record<string, unknown>>({
  readText: () => pasteboard('pbpaste'),
  writeText: (text: string) => {
    pasteboard('pbcopy', text)
  },
  availableFormats: () => ['text/plain'],
  has: () => false,
  read: () => '',
  readHTML: () => '',
  readImage: () => nativeImage.createEmpty(),
  clear: () => {
    pasteboard('pbcopy', '')
  }
})

// ── menus ──
type MenuTemplateItem = {
  id?: string
  label?: string
  type?: string
  enabled?: boolean
  checked?: boolean
  submenu?: MenuTemplateItem[]
  click?: (...args: unknown[]) => void
}
function toNativeItems(items: MenuTemplateItem[], prefix = ''): unknown[] {
  return items.map((item, index) => {
    const id = item.id ?? `${prefix}${index}`
    return item.type === 'separator'
      ? { id, label: '', separator: true }
      : {
          id,
          label: item.label ?? '',
          enabled: item.enabled !== false,
          ...(item.checked !== undefined ? { checked: item.checked } : {}),
          ...(item.submenu ? { submenu: toNativeItems(item.submenu, `${id}.`) } : {})
        }
  })
}
function findItem(items: MenuTemplateItem[], id: string, prefix = ''): MenuTemplateItem | null {
  for (const [index, item] of items.entries()) {
    const itemId = item.id ?? `${prefix}${index}`
    if (itemId === id) {
      return item
    }
    const nested = item.submenu ? findItem(item.submenu, id, `${itemId}.`) : null
    if (nested) {
      return nested
    }
  }
  return null
}
export class Menu {
  static buildFromTemplate(template: MenuTemplateItem[]): Menu {
    return new Menu(template)
  }
  static setApplicationMenu = noop
  static getApplicationMenu = (): null => null
  constructor(readonly items: MenuTemplateItem[] = []) {}
  append(item: MenuTemplateItem): void {
    this.items.push(item)
  }
  popup(options: { x?: number; y?: number; callback?: () => void } = {}): void {
    void requestDesktopNative<string | null>('menu_popup', {
      items: toNativeItems(this.items),
      x: options.x ?? 0,
      y: options.y ?? 0
    })
      .then((chosen) => {
        if (chosen) {
          findItem(this.items, chosen)?.click?.(undefined, desktopWindow, undefined)
        }
      })
      .catch(() => undefined)
      .finally(() => options.callback?.())
  }
  closePopup = noop
}
export class MenuItem {
  constructor(options: MenuTemplateItem) {
    Object.assign(this, options)
  }
}
export class Tray extends EventEmitter {
  setToolTip = noop
  setContextMenu = noop
  setImage = noop
  setTitle = noop
  destroy = noop
  isDestroyed = () => true
}
