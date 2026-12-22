// @protected-copy scope=file
import {
  app,
  BrowserWindow,
  dialog,
  shell,
  type IpcMainInvokeEvent,
  type WebContents
} from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { release } from 'node:os'
import { z } from 'zod'
import {
  AppleAccess,
  type AppleJob,
  type AppleStatus,
  unsupportedApple
} from '../../shared/bots/apple-events'
import { translateMain as t } from '../i18n/main-i18n'
import { AppleBroker, authorization, supportsEventKit, type AppleNative } from './apple-broker'
import { appleGrantTable } from './apple-grant-table'
import { shareAppleWithEveryBot } from '../context-adapters/connector-policy-store'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import { SelectedFolders } from './selected-folders'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { eligibleAppleBot, installAppleRoute } from './apple-route'
import { isTrustedUIRenderer, isTrustedUIRendererMainFrame } from '../ipc/ui'

const requireNative = createRequire(import.meta.url)
type AddonRead = (input: unknown) => Promise<unknown>
function loadAddon(name: string): AddonRead | undefined {
  try {
    const addon: unknown = requireNative(join(process.resourcesPath, name))
    if (
      !addon ||
      typeof addon !== 'object' ||
      !('perform' in addon) ||
      typeof addon.perform !== 'function'
    ) {
      return
    }
    const invoke = addon.perform
    return async (input) => {
      const raw: unknown = JSON.parse(z.string().parse(await invoke(JSON.stringify(input))))
      return raw && typeof raw === 'object' && 'value' in raw ? raw.value : undefined
    }
  } catch {
    return undefined
  }
}

function nativeApi(eventKit: AddonRead | undefined, localRead: AddonRead | undefined): AppleNative {
  const bridge = (entity: string) => (entity === 'contacts' ? localRead : eventKit)
  return {
    getAuthorizationStatus: async (entity) =>
      authorization(await bridge(entity)?.({ kind: 'status', entity })),
    requestFullAccess: async (entity) =>
      authorization(await bridge(entity)?.({ kind: 'request', entity })),
    perform: async (entity, operation, approved) => {
      const value = await bridge(entity)?.({ kind: 'operation', entity, operation, approved })
      if (value === undefined) {
        throw new Error('The Mac could not complete this operation.')
      }
      return value
    }
  }
}

function safeLine(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 512)
}
function reviewText(job: AppleJob, preview: unknown) {
  const target = z
    .object({
      destination: z.string(),
      account: z.string(),
      current: z
        .object({
          title: z.string(),
          start: z.string().optional(),
          end: z.string().optional(),
          due: z.string().optional()
        })
        .nullable()
    })
    .parse(preview)
  const op = job.operation
  if (!op || !('scope' in op)) {
    throw new Error('Expected a change.')
  }
  const action = {
    createEvent: t('apple.createEvent', 'Create event'),
    updateEvent: t('apple.updateEvent', 'Update event'),
    createReminder: t('apple.createReminder', 'Create reminder'),
    updateReminder: t('apple.updateReminder', 'Update reminder'),
    completeReminder: t('apple.completeReminder', 'Complete reminder')
  }[op.action]
  const current = target.current
  const when = (value: string) =>
    new Date(value).toLocaleString(undefined, { timeZone: op.timeZone, timeZoneName: 'short' })
  const previous = current
    ? [
        safeLine(current.title),
        current.start && when(current.start),
        current.end && when(current.end),
        current.due && when(current.due)
      ]
        .filter(Boolean)
        .join(' · ')
    : null
  const next = [
    'title' in op ? op.title : null,
    'start' in op ? when(op.start) : null,
    'end' in op ? when(op.end) : null,
    'due' in op && op.due ? when(op.due) : null
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    message: action,
    detail: [
      safeLine(job.botName),
      [safeLine(target.account), safeLine(target.destination)].join(' · '),
      previous,
      next && previous ? '↓' : null,
      next,
      op.timeZone
    ]
      .filter(Boolean)
      .join('\n')
  }
}

export function desktopAppleBroker(attached?: WebContents): AppleBroker | undefined {
  if (!supportsEventKit(process.platform, release()) || !app.isPackaged) {
    return
  }
  const eventKit = loadAddon('knotport_eventkit.node')
  const localRead = loadAddon('knotport_local_read.node')
  if (!eventKit && !localRead) {
    return
  }
  const settingsPane = {
    calendar: 'Privacy_Calendars',
    reminders: 'Privacy_Reminders',
    contacts: 'Privacy_Contacts'
  } as const
  const focusedOwnerWindow = () => {
    const window = BrowserWindow.getFocusedWindow()
    return window?.isVisible() &&
      (attached ? window.webContents === attached : isTrustedUIRenderer(window.webContents))
      ? window
      : undefined
  }
  // An attached window's bots live on another computer: their grants on this Mac end with the window.
  const grants = attached
    ? undefined
    : appleGrantTable(() => getContextAdapterRuntime().indexDb.grants, shareAppleWithEveryBot)
  return new AppleBroker({
    ...(grants && { grants }),
    native: nativeApi(eventKit, localRead),
    receipts: join(app.getPath('userData'), 'apple-write-receipts'),
    ...(localRead && {
      folders: new SelectedFolders(
        app.getPath('home'),
        (request) => localRead({ entity: 'folders', ...request }),
        grants
      ),
      pickFolder: async () => {
        const window = focusedOwnerWindow()
        if (!window) {
          return
        }
        const picked = await dialog.showOpenDialog(window, {
          title: t('apple.selectFolder', 'Select a folder for read-only access'),
          properties: ['openDirectory', 'dontAddToRecent']
        })
        return picked.canceled || window.isDestroyed() ? undefined : picked.filePaths[0]
      }
    }),
    settings: (entity) =>
      shell.openExternal(
        `x-apple.systempreferences:com.apple.preference.security?${settingsPane[entity]}`
      ),
    review: async (job, preview) => {
      const window = focusedOwnerWindow()
      if (!window) {
        return false
      }
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        ...reviewText(job, preview),
        buttons: [t('common.cancel', 'Cancel'), t('apple.approve', 'Approve change')],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      })
      return response === 1 && !window.isDestroyed()
    }
  })
}

export async function appleAccess(
  broker: AppleBroker | undefined,
  raw: unknown,
  sender: WebContents,
  current: () => boolean
): Promise<AppleStatus> {
  if (!broker || !current()) {
    return unsupportedApple
  }
  const request = AppleAccess.parse(raw)
  const foreground = () =>
    current() &&
    !sender.isDestroyed() &&
    sender.isFocused() &&
    BrowserWindow.getFocusedWindow()?.webContents === sender
  return broker.access(request, foreground, current)
}

export function installDesktopAppleAccess(runtime: KnotportRuntimeService) {
  const apple = desktopAppleBroker()
  if (apple) {
    installAppleRoute(runtime, (job, validate) => apple.run(job, validate))
  }
  return async (event: IpcMainInvokeEvent, params: unknown) => {
    const request = AppleAccess.parse(params)
    const current = () => isTrustedUIRendererMainFrame(event) && eligibleAppleBot(runtime, request)
    const result = await appleAccess(apple, request, event.sender, current)
    return {
      ok: true as const,
      id: 'desktop-ipc',
      result,
      _meta: { runtimeId: runtime.getStatus().runtimeId }
    }
  }
}
