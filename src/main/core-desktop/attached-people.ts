import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  CHAT_IPC_CHANNELS as chatChannels,
  ConversationIdSchema,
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
  attachedPeopleFetch
} from './attached-people-chat'
import { AttachedPeopleRequest } from './attached-people-channels'
import type { ConfirmedDesktopWindowAccess } from './desktop-window-authority'
import { type EnrolledRoute, attachedPeopleRoster } from './attached-people-roster'

export type AttachedPeopleEvent =
  | { type: 'peopleChanged'; snapshot: PeopleSnapshot }
  | { type: 'chatChanged'; event: ChatChangedEvent }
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
  const roster = attachedPeopleRoster({
    runtime,
    current,
    assertCurrent,
    enrolledRoutes,
    registration: options.registration,
    notify: () => chat.notifyBotRegistrationChanged(),
    onSignedIn: () => runner?.onSignedIn()
  })
  const { refreshRoster, registeredBots, requireBot, isRegistered, botDirectory } = roster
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
    botDirectory,
    onChanged: (event) => {
      roster.observeChat(event.snapshot)
      emit({ type: 'chatChanged', event })
    },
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
    roster.dispose()
    runner?.dispose()
    chat.close()
    void people.close().catch(() => {})
    worker?.dispose()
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
