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
import { AccountIdSchema } from '../../shared/conversations/people'
import { parseP2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { chatStoreDatabasePath } from './chat/chat-store-ops'
import { ChatStoreWorkerClient } from './chat/chat-store-worker-client'
import { chatSyncClient } from './chat/chat-sync-client'
import { readContactNotes, writeContactNote } from './contact-notes-store'
import { syncSelfProfileToSavedAccountsAsync } from './people-account-ops'
import { PeopleService } from './people-service'
import { peopleSyncClient } from './people-sync-client'
import { NearbyPeopleService } from './nearby/nearby-people-service'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import { connectP2pForAccount, disconnectP2pForAccount } from '../p2p/p2p-runtime'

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
  const chatClient = chatSyncClient(mainSessionFetch, {
    getSignerDeviceId: () => chat?.agentRuns.currentDeviceId() ?? null,
    prepareBotHostRecovery: (ids): (() => Promise<boolean>) | undefined =>
      directory.prepareBotHostRecovery(ids, () =>
        getDesktopOwnerCommandSigner().getOrCreateBotHostKeyId()
      )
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
    signer: async () => {
      const signer = getDesktopOwnerCommandSigner()
      await signer.ensurePersisted()
      return {
        publicKey: Buffer.from(signer.getOrCreateDeviceSigningPublicKey(), 'base64').toString(
          'base64url'
        ),
        sign: (payload) => signer.signNearbyProof(payload)
      }
    },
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
  let sharedBotRunner: DesktopSharedGroupBotRunnerHandle | null = null
  const people = new PeopleService({
    client: peopleClient,
    account: () => signIn.active?.profile.cloud?.userId ?? null,
    withAuth,
    withdrawAuth: withdraw,
    onChanged: (snapshot) => broadcastDesktopPeople(people, snapshot),
    contactNotes: {
      read: (accountId) => readContactNotes(accountId),
      write: (accountId, person, input) => writeContactNote(accountId, person, input)
    },
    onSelfProfileUpdated: (profile) => {
      void syncSelfProfileToSavedAccountsAsync(
        getProfileUserDataPath(),
        profile,
        broadcastKnotportProfileAuthStatusChanged
      ).catch(() => undefined)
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
                restrictOwnerToConversation: canonicalBotHost,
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
                isPeerAllowedBot: (peerEndpointId, botId) => {
                  const entityId = parseP2pEndpointId(peerEndpointId).entityId
                  const chatSnap = chat?.snapshot()
                  if (!chatSnap || chatSnap.status !== 'ready') {
                    return false
                  }
                  const peerAcc = AccountIdSchema.safeParse(entityId)
                  if (!peerAcc.success) {
                    return false
                  }
                  const dm = chatSnap.conversationsByPeer[peerAcc.data]
                  return Boolean(
                    dm?.botMembers?.some(
                      (bm) =>
                        bm.botId === botId &&
                        bm.membershipState === 'active' &&
                        bm.ownerAccountId === accountId &&
                        bm.mentionableBy === 'members'
                    )
                  )
                }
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
  const { directory, hostRegistration, listBots, onBotsWritten, preview } =
    createDesktopBotDirectory({
      client: chatClient,
      profileDirectory,
      listBots: listLocalBots,
      withAuth,
      getAccountId: people.currentAccount,
      canonicalBotHost,
      onRegisteredBotsChanged: () => chat?.notifyBotRegistrationChanged()
    })
  const collaboration = installDesktopCollaboration(
    people.currentAccount,
    withAuth,
    hostRegistration,
    getRuntime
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
    },
    onCollaborationChanged: collaboration.onSync,
    botDirectory: directory.snapshot,
    refreshBotDirectory: (manual) => directory.refresh(manual),
    onAccountDeleted: () => {
      void withAuth((auth) => peopleClient.me(auth)).catch(() => {})
    }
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
      readSharedOwnerAbout: (owner, recipient) => people.sharedAboutForContact(owner, recipient),
      resolveAccountName: (accountId) => {
        const snap = people.snapshot()
        return snap.status === 'ready'
          ? (snap.contacts.find((c) => c.person.id === accountId)?.person.name ?? null)
          : null
      },
      getRuntime,
      getSettings,
      isCurrentAccount: current,
      canonicalBotHost
    })
    return runner
  }
  privateCopilot = createDesktopPrivateCopilot({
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
    canonicalBotHost,
    accountService,
    privateCopilot
  )
  const stopBotWrites = getRuntime()?.onBotsWritten(onBotsWritten)
  const stopInvalidation = onKnotportCloudSessionInvalidated(() => {
    void refreshAccount()
  })
  await refreshAccount()
  return people
}
