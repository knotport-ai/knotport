import { AppleAccess } from '../../shared/bots/apple-events'
import type { AppleBroker } from '../apple-events/apple-broker'
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getDefaultSettings, getDefaultUIState } from '../../shared/knotport-profiles/constants'
import { getDefaultOnboardingState } from '../../shared/onboarding/onboarding-defaults'
import type { AttachedDesktopOwner } from '../core-desktop/desktop-owner-window'
import { attachedPeopleChannels } from '../core-desktop/attached-people-channels'
import { CHAT_CHANGED_CHANNEL } from '../../shared/conversations/chat-view'
import { PEOPLE_CHANGED_CHANNEL } from '../../shared/conversations/people'

const Call = lazyZodSchema(() =>
  z.object({
    method: z.enum(['bots.list', 'agentSession.history', 'bots.apple.access']),
    params: z.unknown().optional()
  })
)
const SubscriptionId = lazyZodSchema(() => z.string().regex(/^[a-zA-Z0-9:_-]{1,128}$/))
const Unsubscribe = lazyZodSchema(() => z.object({ subscriptionId: SubscriptionId }))
const Subscribe = lazyZodSchema(() =>
  z.object({
    subscriptionId: SubscriptionId,
    method: z.literal('runtime.clientEvents.subscribe')
  })
)

type WindowSession = {
  connection: AttachedDesktopOwner
  subscriptions: Map<string, IpcMainInvokeEvent['senderFrame']>
  document: number
}

export function registerAttachedDesktopRuntimeIpc(ipc: Pick<IpcMain, 'handle' | 'on'>) {
  const apple = new WeakMap<WebContents, AppleBroker>()
  const windows = new Map<WebContents, WindowSession>()
  const boundConnections = new WeakSet<AttachedDesktopOwner>()
  const windowFor = ({ sender, senderFrame }: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) =>
    senderFrame && !sender.isDestroyed() && senderFrame === sender.mainFrame
      ? windows.get(sender)
      : undefined

  const readWindow = async <T>(
    event: IpcMainInvokeEvent,
    read: (connection: AttachedDesktopOwner) => T | Promise<T>
  ): Promise<T> => {
    const window = windowFor(event)
    if (!window) {
      throw new Error('The runtime request came from an unauthorized window.')
    }
    const { document, connection } = window
    const assertCurrentDocument = () => {
      if (windowFor(event) !== window || window.document !== document) {
        throw new Error('The desktop window changed during the runtime request.')
      }
      try {
        connection.requireCurrent()
      } catch (error) {
        event.sender.send(PEOPLE_CHANGED_CHANNEL, { status: 'off' })
        event.sender.send(CHAT_CHANGED_CHANNEL, {
          snapshot: { status: 'off' },
          touchedConversationIds: []
        })
        throw error
      }
    }
    assertCurrentDocument()
    let response: T
    try {
      response = await read(connection)
    } catch (error) {
      assertCurrentDocument()
      throw error
    }
    assertCurrentDocument()
    return response
  }

  ipc.handle('runtime:call', (event, raw: unknown) =>
    readWindow(event, async (connection) => {
      const { method, params } = Call.parse(raw)
      if (method === 'bots.apple.access') {
        const { appleAccess } = await import('../apple-events/apple-desktop')
        const request = AppleAccess.parse(params)
        const allowed = await connection.call('apple.eligible', request)
        const current = () => {
          connection.requireCurrent()
          return (
            allowed.ok && allowed.result === true && windowFor(event)?.connection === connection
          )
        }
        return connection.response(
          'desktop-ipc',
          await appleAccess(apple.get(event.sender), request, event.sender, current)
        )
      }
      return connection.call(method, params)
    })
  )
  for (const channel of attachedPeopleChannels) {
    ipc.handle(channel, (event, input: unknown) =>
      readWindow(event, async (connection) => {
        const response = await connection.call('people.invoke', { channel, input })
        if (!response.ok) {
          throw new Error('The attached People request was refused.')
        }
        return response.result
      })
    )
  }
  ipc.handle('settings:get', (event) =>
    readWindow(event, async (connection) => {
      const { botsEnabled } = await connection.readStartupPreferences()
      return { ...getDefaultSettings('~'), botsEnabled }
    })
  )
  ipc.handle('ui:get', (event) => readWindow(event, getDefaultUIState))
  ipc.handle('onboarding:get', (event) =>
    readWindow(event, async (connection) => {
      const {
        onboarding: { closed, outcome }
      } = await connection.readStartupPreferences()
      return {
        ...getDefaultOnboardingState(),
        closedAt: closed ? 0 : null,
        outcome: closed ? outcome : null
      }
    })
  )
  ipc.handle('runtime:getStatus', (event) =>
    readWindow(event, (connection) => connection.readRuntimeStatus())
  )
  ipc.handle('repos:list', (event) => readWindow(event, () => []))
  ipc.handle('projectGroups:list', (event) =>
    readWindow(event, async (connection) => (await connection.readWorkspaceCatalog()).projectGroups)
  )
  ipc.handle('folderWorkspaces:list', (event) =>
    readWindow(
      event,
      async (connection) => (await connection.readWorkspaceCatalog()).folderWorkspaces
    )
  )
  ipc.handle('session:get', (event, host: unknown) =>
    readWindow(event, (connection) => {
      if (host != null && host !== 'local') {
        throw new Error('This workspace session is unavailable in the attached desktop window.')
      }
      return connection.readHomeSession()
    })
  )

  ipc.handle('runtime:subscribe', (event, raw: unknown) => {
    const window = windowFor(event)
    if (!window) {
      throw new Error('The runtime subscription came from an unauthorized window.')
    }
    const { subscriptionId } = Subscribe.parse(raw)
    const ready = window.connection.response(subscriptionId, { type: 'ready', subscriptionId })
    window.subscriptions.set(subscriptionId, event.senderFrame)
    event.sender.send(`runtime:subscription:${subscriptionId}`, ready)
    return { subscribed: true }
  })

  ipc.on('runtime:unsubscribe', (event, raw: unknown) => {
    const window = windowFor(event)
    const parsed = Unsubscribe.safeParse(raw)
    if (window && parsed.success) {
      const { subscriptionId } = parsed.data
      window.subscriptions.delete(subscriptionId)
    }
  })

  return {
    bindWindow(window: WebContents, connection: AttachedDesktopOwner): void {
      connection.requireCurrent()
      if (window.isDestroyed() || windows.has(window) || boundConnections.has(connection)) {
        throw new Error('The desktop window is unavailable for attachment.')
      }
      const session: WindowSession = { connection, subscriptions: new Map(), document: 0 }
      const stopEvents = connection.subscribe((message) => {
        if (windows.get(window) !== session || window.isDestroyed()) {
          return
        }
        try {
          connection.requireCurrent()
        } catch {
          return
        }
        if (message.type === 'appleOperation') {
          const broker = apple.get(window)
          const { job, id } = message
          const reply = (fields: object) => connection.call('apple.answer', { id, ...fields })
          if (broker) {
            void broker
              .run(job, async () => {
                connection.requireCurrent()
                if (!(await reply({ check: true })).ok) {
                  throw new Error('Apple request expired.')
                }
              })
              .then(
                (value) => reply({ value }),
                () => reply({})
              )
              .catch(() => {})
          }
          return
        }
        if (message.type === 'botsChanged') {
          window.send('bots:changed', { kinds: message.kinds })
        }
        if (message.type === 'peopleChanged' || message.type === 'chatChanged') {
          if (message.type === 'peopleChanged') {
            window.send(PEOPLE_CHANGED_CHANNEL, message.snapshot)
          } else {
            window.send(CHAT_CHANGED_CHANNEL, message.event)
          }
          return
        }
        for (const [id, frame] of session.subscriptions) {
          if (frame && frame === window.mainFrame) {
            window.send(`runtime:subscription:${id}`, connection.response(id, message))
          }
        }
      })
      const retireDocument = () => {
        session.document++
        session.subscriptions.clear()
      }
      boundConnections.add(connection)
      windows.set(window, session)
      if (process.platform === 'darwin') {
        void import('../apple-events/apple-desktop')
          .then(async ({ desktopAppleBroker }) => {
            const broker = desktopAppleBroker(window)
            if (
              broker &&
              (await connection.call('apple.attach', {})).ok &&
              windows.get(window) === session
            ) {
              apple.set(window, broker)
            }
          })
          .catch(() => {})
      }
      window.on('did-navigate', retireDocument)
      window.on('render-process-gone', retireDocument)
      window.once('destroyed', () => {
        windows.delete(window)
        retireDocument()
        stopEvents()
        connection.close?.()
      })
    }
  }
}
