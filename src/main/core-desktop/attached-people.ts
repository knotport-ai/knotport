import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import type {
  BotDirectoryFailure,
  BotDirectorySyncState
} from '../../shared/conversations/bot-host-wire'
import {
  blockForFailure,
  directoryFailure,
  traceDirectorySync
} from '../bots/shared-groups/bot-directory-status'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  BotIdSchema,
  CHAT_IPC_CHANNELS as chatChannels,
  ConversationIdSchema,
  type BotId,
  type ChatChangedEvent
} from '../../shared/conversations/chat-view'
import type { PeopleSnapshot } from '../../shared/conversations/people'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import {
  createDesktopSharedGroupBotRunner,
  type DesktopBotRuntimeAdapter
} from '../bots/shared-groups/desktop-shared-group-bot-runner'
import { registerChatHandlers } from '../ipc/chat'
import { DesktopIpcHost } from '../knotportd/desktop-host/desktop-ipc-host'
import { mainSessionFetch } from '../network/main-session-fetch'
import { ChatService } from '../people/chat/chat-service'
import { wakeActivePrimaryBotRuns } from '../people/chat/chat-service-slot'
import type { ChatSessionRunnerPorts } from '../people/chat/chat-session-runner'
import { chatStoreDatabasePath } from '../people/chat/chat-store-ops'
import { ChatStoreWorkerClient } from '../people/chat/chat-store-worker-client'
import { chatSyncClient } from '../people/chat/chat-sync-client'
import { scopePeopleAuth } from '../people/desktop-social-session-fence'
import { PeopleService, type WithSyncAuth } from '../people/people-service'
import { peopleSyncClient } from '../people/people-sync-client'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import {
  attachedBotHostRecovery,
  attachedPeopleChat,
  attachedPeopleFetch,
  membershipRequired
} from './attached-people-chat'
import { AttachedPeopleRequest } from './attached-people-channels'
import type { ConfirmedDesktopWindowAccess } from './desktop-window-authority'

export type AttachedPeopleEvent =
  | { type: 'peopleChanged'; snapshot: PeopleSnapshot }
  | { type: 'chatChanged'; event: ChatChangedEvent }

type EnrolledRoute = { botId: BotId; enrollmentId: string }
const windowsByRuntime = new WeakMap<KnotportRuntimeService, Set<string>>()
const ConversationArg = lazyZodSchema(() => z.object({ conversationId: ConversationIdSchema }))
const unavailable = () => new Error('The attached People window authorization is unavailable.')

export function openAttachedPeopleWindow(options: {
  runtime: KnotportRuntimeService
  profileDirectory: string
  currentAccess: () => ConfirmedDesktopWindowAccess | null
  enrolledRoutes: () => Promise<readonly EnrolledRoute[]>
  registration: Pick<BotHostRegistration, 'renewWindowRoute'>
  fetch?: typeof fetch
  openStore?: ChatSessionRunnerPorts['openStore']
  socketFactory?: ChatSessionRunnerPorts['socketFactory']
  runtimeAdapter?: DesktopBotRuntimeAdapter
  primaryJoin?: boolean
  wakePrimaryBotRuns?: (accountId: string) => void
}) {
  const { runtime, currentAccess, enrolledRoutes } = options
  const wakePrimary = options.wakePrimaryBotRuns ?? wakeActivePrimaryBotRuns
  const initial = currentAccess()
  if (!initial) {
    throw unavailable()
  }
  const { accountId, appSignInId, binding, deviceId, epoch, hostKeyId } = initial
  const windowKey = options.primaryJoin ? `primary:${accountId}` : accountId
  const windows = windowsByRuntime.get(runtime) ?? new Set<string>()
  if (windows.has(windowKey)) {
    throw unavailable()
  }
  windowsByRuntime.set(runtime, windows)

  let closed = false
  const stopped = new AbortController()
  const listeners = new Set<(event: AttachedPeopleEvent) => void>()
  let registered = new Set<BotId>()
  let rosterRefresh: Promise<void> | undefined
  let rosterCheckedAt = 0
  let rosterState: BotDirectorySyncState = 'idle'
  let rosterFailure: BotDirectoryFailure | null = null

  const current = () => {
    const access = closed ? null : currentAccess()
    return access?.binding === binding &&
      access.accountId === accountId &&
      access.deviceId === deviceId &&
      access.appSignInId === appSignInId &&
      access.hostKeyId === hostKeyId &&
      access.epoch === epoch
      ? access
      : null
  }
  const assertCurrent = () => {
    const access = current()
    if (!access) {
      close()
      throw unavailable()
    }
    return access
  }
  const withAuth: WithSyncAuth = scopePeopleAuth(
    async (call) => {
      const access = assertCurrent()
      return { status: 'ok', value: await call(access.auth) }
    },
    () => Boolean(current())
  )
  const emit = (event: AttachedPeopleEvent) => {
    if (current()) {
      for (const listener of listeners) {
        listener(event)
      }
    }
  }

  const scopedFetch = attachedPeopleFetch(
    assertCurrent,
    stopped.signal,
    options.fetch ?? mainSessionFetch
  )
  const signer = getDesktopOwnerCommandSigner()
  const botList = () =>
    runtime.bots.enabled()
      ? runtime.bots.list().filter((bot) => !bot.paused && (!bot.hostId || bot.hostId === 'local'))
      : []
  const registeredBots = () => botList().filter((bot) => registered.has(BotIdSchema.parse(bot.id)))
  const renew = async (route: EnrolledRoute) => {
    const access = assertCurrent()
    if (!botList().some((bot) => bot.id === route.botId)) {
      throw membershipRequired()
    }
    await options.registration.renewWindowRoute(
      access.auth,
      access,
      route,
      () => current()?.auth.accessToken === access.auth.accessToken
    )
    assertCurrent()
  }
  const requireBot = async (botId: BotId) => {
    const route = (await enrolledRoutes()).find((entry) => entry.botId === botId)
    if (!route || !registered.has(botId)) {
      throw membershipRequired()
    }
    await renew(route)
  }
  const isRegistered = (id: BotId) => registered.has(id)
  const cloud = chatSyncClient(scopedFetch, {
    ownerCommandSigner: {
      signOwnerCommand(input) {
        assertCurrent()
        if (signer.canonicalBotHostKeyId() !== hostKeyId) {
          throw unavailable()
        }
        return signer.signOwnerCommand(input, 'original')
      }
    },
    getAccountId: () => accountId,
    getSignerDeviceId: () => deviceId,
    requireSignatureForBot: isRegistered,
    prepareBotHostRecovery: attachedBotHostRecovery(isRegistered, requireBot, assertCurrent)
  })
  const { client, requireMember } = attachedPeopleChat({
    cloud,
    accountId,
    assertCurrent,
    isRegistered,
    requireBot,
    onOwnTrigger: () => {
      if (options.primaryJoin) {
        wakePrimary(accountId)
      } else {
        void runner?.onSignedIn()
      }
    }
  })
  const lineage = createHash('sha256')
    .update(JSON.stringify([accountId, appSignInId]))
    .digest('hex')
  const databaseRoot = join(options.profileDirectory, 'attached-people', lineage)
  const worker = options.openStore ? undefined : new ChatStoreWorkerClient()
  const people = new PeopleService({
    client: peopleSyncClient(scopedFetch),
    account: () => current()?.accountId ?? null,
    withAuth,
    onChanged: (snapshot) => emit({ type: 'peopleChanged', snapshot })
  })
  const chat = new ChatService({
    client,
    account: () => current()?.accountId ?? null,
    withAuth,
    openStore:
      options.openStore ??
      ((account) => worker!.open(account, chatStoreDatabasePath(databaseRoot, account))),
    socketFactory: options.socketFactory,
    refreshBotDirectory: refreshRoster,
    botDirectory: () => ({
      syncState: rosterState,
      failure: rosterFailure,
      registeredLocalIds: registeredBots().map((bot) => BotIdSchema.parse(bot.id)),
      off: false,
      blockedBy: blockForFailure(rosterFailure)
    }),
    onChanged: (event) => emit({ type: 'chatChanged', event }),
    onAccountDeleted: close
  })
  const runner = options.primaryJoin
    ? undefined
    : createDesktopSharedGroupBotRunner({
        chat,
        chatClient: client,
        withAuth,
        getDeviceId: () => current()?.deviceId ?? null,
        listBots: registeredBots,
        getRuntime: () => runtime,
        getSettings: () => runtime.requireStore().getSettings(),
        runtimeAdapter: options.runtimeAdapter,
        isCurrentAccount: () => Boolean(current()),
        canonicalBotHost: true
      })
  const handlers = new DesktopIpcHost()
  registerChatHandlers(chat, handlers)
  handlers.handle('people:snapshot', () => people.snapshot())
  handlers.handle('people:refresh', () => people.refresh())

  function close(): void {
    if (closed) {
      return
    }
    closed = true
    stopped.abort()
    listeners.clear()
    windows.delete(windowKey)
    runner?.dispose()
    chat.close()
    void people.close().catch(() => {})
    worker?.dispose()
  }

  function publishRoster(
    state: BotDirectorySyncState,
    failure: BotDirectoryFailure | null,
    error?: unknown
  ) {
    rosterState = state
    rosterFailure = failure
    traceDirectorySync(
      state,
      failure,
      botList().length,
      registeredBots().length,
      Boolean(current()),
      error
    )
    chat.notifyBotRegistrationChanged()
  }

  function refreshRoster(manual = false): Promise<void> {
    if (rosterRefresh) {
      return rosterRefresh
    }
    if (Date.now() - rosterCheckedAt < (manual ? 1_000 : 5_000)) {
      return Promise.resolve()
    }
    rosterRefresh = (async () => {
      assertCurrent()
      publishRoster('syncing', null)
      let routeError: unknown
      const routes = await enrolledRoutes()
      const ids = new Set(botList().map((bot) => bot.id))
      const results = await Promise.all(
        routes
          .filter((route) => ids.has(route.botId))
          .map(async (route) => {
            try {
              await renew(route)
              return route.botId
            } catch (error) {
              routeError = error
              return null
            }
          })
      )
      assertCurrent()
      registered = new Set(results.filter((id) => id !== null))
      rosterCheckedAt = Date.now()
      if (results.includes(null)) {
        publishRoster('failed', directoryFailure(routeError), routeError)
      } else {
        publishRoster('ready', null)
      }
    })()
      .catch((error) => {
        if (!current()) {
          return
        }
        rosterCheckedAt = Date.now()
        registered.clear()
        publishRoster('failed', directoryFailure(error), error)
      })
      .then(() => (current() ? runner?.onSignedIn() : undefined))
      .finally(() => {
        rosterRefresh = undefined
      })
    return rosterRefresh
  }

  windows.add(windowKey)
  try {
    chat.accountChanged()
    people.accountChanged()
    void refreshRoster().catch(() => {})
  } catch (error) {
    close()
    throw error
  }

  return {
    close,
    wakeBotRuns: () => runner?.onSignedIn(),
    async invoke(raw: unknown): Promise<unknown> {
      assertCurrent()
      const { channel, input } = AttachedPeopleRequest.parse(raw)
      if (channel === chatChannels.snapshot) {
        await refreshRoster()
      }
      if (
        channel === chatChannels.history ||
        channel === chatChannels.groupHistory ||
        channel === chatChannels.markRead ||
        channel === chatChannels.send
      ) {
        const access = assertCurrent()
        await requireMember(access.auth, ConversationArg.parse(input).conversationId)
      }
      assertCurrent()
      const result = await handlers.invoke(channel, [input])
      assertCurrent()
      return result
    },
    subscribe(listener: (event: AttachedPeopleEvent) => void) {
      assertCurrent()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

export type AttachedPeopleWindow = ReturnType<typeof openAttachedPeopleWindow>
