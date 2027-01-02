import { nearbyDeviceSigner } from './nearby-device-signer'
// The desktop's people and direct-chat services: signed in as the profile's Knotport account, whose
// account API serves `/v1/cloud/*` and `/v2/chat/*`. A build with no account API configured, or in
// development sign-in, requests nothing.
import { mainSessionFetch } from '../network/main-session-fetch'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { onKnotportCloudSessionInvalidated } from '../knotport-profiles/cloud-session/profile-cloud-session-invalidation'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { installDesktopCollaboration } from './desktop-collaboration'
import type { DesktopPeoplePorts } from './desktop-people-ports'
import { scopePeopleAuth } from './desktop-social-session-fence'
import { desktopPeopleSignIn, desktopPeopleAuth } from './desktop-people-sign-in'
import { broadcastJoinRequestsChanged } from '../ipc/chat-group-invites'
import { broadcastNearbyChanged } from '../ipc/nearby-people'
import { sharedBotPendingApprovals } from '../bots/shared-groups/shared-bot-pending-approvals'
import {
  broadcastDesktopChat,
  broadcastDesktopPeople,
  broadcastDesktopPrivateCopilot,
  registerDesktopPeopleIpc
} from './desktop-people-ipc'
import { createDesktopPrivateCopilot } from './private-copilot/desktop-private-copilot'
import type { GroupPrivateCopilotService } from './private-copilot/private-copilot-service'
import { broadcastKnotportProfileAuthStatusChanged } from '../ipc/profiles/knotport-profile-auth-status-broadcast'
import { ChatService } from './chat/chat-service'
import {
  installActiveBotDirectory,
  installActiveChatService,
  installActivePeopleService
} from './chat/chat-service-slot'
import { createDesktopBotDirectory } from '../bots/shared-groups/desktop-bot-directory'
import {
  createDesktopSharedGroupBotRunner,
  type DesktopSharedGroupBotRunnerHandle
} from '../bots/shared-groups/desktop-shared-group-bot-runner'
import type { BotId } from '../../shared/conversations/chat-view'
import { parseP2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { chatStoreDatabasePath } from './chat/chat-store-ops'
import { ChatStoreWorkerClient } from './chat/chat-store-worker-client'
import { chatSyncClient } from './chat/chat-sync-client'
import { readContactNotes, updateContactNotes } from './contact-notes-store'
import { syncActiveSelfProfile } from './people-account-ops'
import { PeopleService } from './people-service'
import { peopleSyncClient } from './people-sync-client'
import { desktopInvites } from './invites/desktop-invites'
import { NearbyPeopleService } from './nearby/nearby-people-service'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import { connectP2pForAccount, disconnectP2pForAccount } from '../p2p/p2p-runtime'
import { privateModeDirectChatHooks } from './desktop-private-mode-chat-hooks'

export { desktopPeopleRuntimePorts } from './desktop-people-ports'

function syncServiceConfig() {
  const config = getKnotportCloudAuthConfig()
  return config.configured && !isKnotportCloudDevAuthEnabled() ? config.config : null
}

export async function installDesktopPeople({
  listBots: listLocalBots = () => [],
  getRuntime = () => null,
  getSettings,
  profileDirectory,
  canonicalBotHost = false,
  accountService
}: DesktopPeoplePorts = {}): Promise<PeopleService> {
  const signIn = desktopPeopleSignIn()
  let chat: ChatService | null = null
  let privateCopilot: GroupPrivateCopilotService | null = null
  let stopPeopleIpc: (() => void) | undefined
  const peopleClient = peopleSyncClient(mainSessionFetch)
  const prepareBotHostRecovery = (ids: readonly BotId[]): (() => Promise<boolean>) | undefined =>
    directory.prepareBotHostRecovery(ids, () =>
      getDesktopOwnerCommandSigner().getOrCreateBotHostKeyId()
    )
  const chatClient = chatSyncClient(mainSessionFetch, {
    getSignerDeviceId: () => chat?.agentRuns.currentDeviceId() ?? null,
    prepareBotHostRecovery
  })
  const { withAuth, withdraw } = desktopPeopleAuth(
    signIn,
    syncServiceConfig,
    getProfileUserDataPath
  )
  const chatStoreWorker = new ChatStoreWorkerClient()
  const nearby = new NearbyPeopleService({
    account: () => people.currentAccount(),
    withAuth,
    cloud: peopleClient.nearby,
    signer: nearbyDeviceSigner,
    isContact: (accountId) => {
      const snapshot = people.snapshot()
      return (
        snapshot.status === 'ready' &&
        snapshot.contacts.some(({ person }) => person.id === accountId)
      )
    },
    onChanged: broadcastNearbyChanged,
    onAccepted: () => {
      void people.refresh().catch(() => {})
    }
  })
  const invites = desktopInvites(peopleClient.invites, withAuth, () => ({ people, chat }))
  let sharedBotRunner: DesktopSharedGroupBotRunnerHandle | null = null
  const people = new PeopleService({
    client: peopleClient,
    account: () => signIn.active?.profile.cloud?.userId ?? null,
    withAuth,
    withdrawAuth: withdraw,
    onChanged: (snapshot) => broadcastDesktopPeople(people, snapshot),
    contactNotes: {
      read: (accountId) => readContactNotes(accountId),
      update: (accountId, change) => updateContactNotes(accountId, change)
    },
    onSelfProfileUpdated: (profile) => {
      try {
        syncActiveSelfProfile(
          getProfileUserDataPath(),
          profile,
          broadcastKnotportProfileAuthStatusChanged
        )
      } catch {
        /* The next People refresh retries display metadata. */
      }
    },
    onAccountStateChanged: (state) => {
      sharedBotRunner?.dispose()
      sharedBotRunner = null
      sharedBotPendingApprovals.clearAll()
      collaboration.accountChanged()
      collaboration.transport.bind(null)
      nearby.accountChanged()
      if (state === 'closed') {
        stopPeopleIpc?.()
        stopBotWrites?.()
        stopInvalidation()
        recovery.dispose()
        installActiveBotDirectory(null)
        installActiveChatService(null)
        installActivePeopleService(null)
        privateCopilot?.close()
        chat?.close()
        chatStoreWorker.dispose()
        directory.dispose()
        disconnectP2pForAccount()
      } else {
        directory.onSignedOut()
        chat?.accountChanged()
        privateCopilot?.accountChanged()
        const accountId = people.currentAccount()
        const config = syncServiceConfig()
        if (accountId && config && chat) {
          const runner = startSharedBotRunner(chat, accountId)
          sharedBotRunner = runner
          void directory
            .onSignedIn()
            .then(() => runner.onSignedIn())
            .catch(() => {})
          // Let the chat store worker hydrate before P2P touches synchronous safeStorage (which can prompt macOS Keychain).
          void (chat?.snapshotAsync() ?? Promise.resolve()).finally(() => {
            if (people.currentAccount() !== accountId) {
              return
            }
            void connectP2pForAccount({
              accountId,
              cloudApiBaseUrl: config.apiBaseUrl,
              userDataPath: getProfileUserDataPath(),
              fetchImpl: mainSessionFetch,
              getAuthToken: async () => {
                const authResult = await withAuth(async (auth) => auth.accessToken)
                return authResult.status === 'ok' ? authResult.value : null
              },
              botRuntime: {
                listBots,
                getRuntime,
                getSettings,
                getPeerDisplayName: (peerEndpointId) => {
                  const entityId = parseP2pEndpointId(peerEndpointId).entityId
                  const snap = people.snapshot()
                  if (snap.status !== 'ready') {
                    return null
                  }
                  const contact = snap.contacts.find((c) => c.person.id === entityId)
                  return contact?.person.name ?? null
                },
                ...privateModeDirectChatHooks({
                  accountId,
                  readChat: () => chat?.snapshot(),
                  getRuntime
                })
              }
            })
              .then((service) => {
                if (people.currentAccount() === accountId) {
                  collaboration.transport.bind(service)
                }
              })
              .catch(() => {})
          })
        } else {
          disconnectP2pForAccount()
        }
      }
    }
  })
  const { directory, hostRegistration, listBots, onBotsWritten, preview, recovery } =
    createDesktopBotDirectory({
      client: chatClient,
      profileDirectory,
      listBots: listLocalBots,
      pictureBots: () => getRuntime()?.bots,
      withAuth,
      getAccountId: people.currentAccount,
      canonicalBotHost,
      onRegisteredBotsChanged: () => chat?.notifyBotRegistrationChanged()
    })
  const collaboration = installDesktopCollaboration(
    people.currentAccount,
    withAuth,
    hostRegistration,
    getRuntime,
    listLocalBots
  )
  chat = new ChatService({
    client: chatClient,
    account: () => people.currentAccount(),
    withAuth,
    openStore: (accountId) =>
      chatStoreWorker.open(accountId, chatStoreDatabasePath(getProfileUserDataPath(), accountId)),
    onChanged: (event) => {
      privateCopilot?.handleChatEvent(event)
      broadcastDesktopChat(people, event)
      recovery.observeChat(event.snapshot)
    },
    onCollaborationChanged: collaboration.onSync,
    onJoinRequestsChanged: broadcastJoinRequestsChanged,
    onContactRemarkUpdated: (accountId) => void people.refreshFor(accountId).catch(() => {}),
    botDirectory: directory.snapshot,
    refreshBotDirectory: (manual) => directory.refresh(manual),
    rebindBots: (replaceUnreadableKey) => directory.rebind(replaceUnreadableKey),
    onAccountDeleted: () => void withAuth((auth) => peopleClient.me(auth)).catch(() => {})
  })
  installActiveChatService(
    chat,
    canonicalBotHost
      ? (accountId) => {
          if (people.currentAccount() === accountId) {
            void sharedBotRunner?.onSignedIn().catch(() => {})
          }
        }
      : undefined
  )
  const refreshAccount = () =>
    signIn.refresh(syncServiceConfig() ? getProfileUserDataPath() : null, () =>
      people.accountChanged()
    )
  installActivePeopleService(people, { refresh: refreshAccount, withdraw })
  installActiveBotDirectory(directory, preview)
  const startSharedBotRunner = (activeChat: ChatService, accountId: string) => {
    const current = () => sharedBotRunner === runner && people.currentAccount() === accountId
    const runner = createDesktopSharedGroupBotRunner({
      chat: activeChat,
      chatClient,
      withAuth: scopePeopleAuth(withAuth, current),
      listBots,
      renewBotHost: async (botId) => (await prepareBotHostRecovery([botId])?.()) ?? false,
      readSharedOwnerProfile: people.readProfileForContact,
      resolveAccountName: (accountId) => {
        const snap = people.snapshot()
        return snap.status === 'ready'
          ? ([snap.me, ...snap.contacts.map((c) => c.person)].find((p) => p.id === accountId)
              ?.name ?? null)
          : null
      },
      getRuntime,
      getSettings,
      isCurrentAccount: current
    })
    return runner
  }
  privateCopilot = createDesktopPrivateCopilot({
    prepareStore: (account, path) => chatStoreWorker.preparePrivateCopilot(account, path),
    people,
    getChat: () => chat,
    listBots,
    getRuntime,
    onChanged: (event) => broadcastDesktopPrivateCopilot(people, event)
  })
  stopPeopleIpc = registerDesktopPeopleIpc(
    people,
    chat,
    nearby,
    invites,
    canonicalBotHost,
    accountService,
    privateCopilot,
    getRuntime
  )
  const stopBotWrites = getRuntime()?.onBotsWritten(onBotsWritten)
  const stopInvalidation = onKnotportCloudSessionInvalidated(() => {
    void refreshAccount()
  })
  await refreshAccount()
  return people
}
