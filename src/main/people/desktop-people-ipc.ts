import type { ChatChangedEvent } from '../../shared/conversations/chat-view'
import type { PeopleSnapshot } from '../../shared/conversations/people'
import type { PrivateCopilotChangedEvent } from '../../shared/conversations/private-copilot'
import { collabServiceOf } from '../collab/collab-runtime'
import { broadcastChatChanged, registerChatHandlers } from '../ipc/chat'
import { registerCollabHandlers } from '../ipc/collab'
import {
  broadcastPrivateCopilotChanged,
  registerPrivateCopilotHandlers
} from '../ipc/private-copilot'
import { broadcastPeopleChanged, registerPeopleHandlers } from '../ipc/people'
import { registerInviteHandlers } from '../ipc/invites'
import { registerNearbyPeopleHandlers } from '../ipc/nearby-people'
import { desktopSocialWindowIpc } from '../ipc/desktop-social-window-ipc'
import { registerSharedBotApprovalHandlers } from '../ipc/shared-bot-approvals'
import { canAccessSharedBotApproval } from '../bots/shared-groups/shared-bot-approval-access'
import { sharedBotPendingApprovals } from '../bots/shared-groups/shared-bot-approval-registry'
import {
  closeCanonicalDesktopHost,
  createCanonicalDesktopHost,
  invalidateCanonicalDesktopHost
} from '../core-desktop/canonical-desktop-host'
import type { KnotportAccountService } from '../knotport-profiles/knotport-account-service'
import { registerDesktopKnotportProfileChannels } from '../knotportd/desktop-host/knotportd-desktop-profiles'
import { activePrivateBotApprovalAllowed } from '../p2p/p2p-runtime'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { ChatService } from './chat/chat-service'
import type { PeopleService } from './people-service'
import type { InviteLinkService } from './invites/invite-link-service'
import type { NearbyPeopleService } from './nearby/nearby-people-service'
import type { GroupPrivateCopilotService } from './private-copilot/private-copilot-service'

export function registerDesktopPeopleIpc(
  people: PeopleService,
  chat: ChatService,
  nearby: NearbyPeopleService,
  invites: InviteLinkService,
  canonicalBotHost: boolean,
  accountService?: KnotportAccountService | null,
  privateCopilot?: GroupPrivateCopilotService | null,
  getRuntime: () => KnotportRuntimeService | null = () => null
): () => void {
  const windowIpc = desktopSocialWindowIpc(people.currentDesktopSocialSession)
  registerPeopleHandlers(people, windowIpc)
  registerChatHandlers(chat, windowIpc)
  registerNearbyPeopleHandlers(nearby, windowIpc)
  registerInviteHandlers(invites, windowIpc)
  if (privateCopilot) {
    registerPrivateCopilotHandlers(privateCopilot, windowIpc)
  }
  const stopCollab = registerCollabHandlers(() => {
    const runtime = getRuntime()
    return runtime ? collabServiceOf(runtime) : null
  }, windowIpc)
  const canonicalIpc = canonicalBotHost ? createCanonicalDesktopHost(people) : undefined
  if (canonicalIpc) {
    registerPeopleHandlers(people, canonicalIpc)
    registerChatHandlers(chat, canonicalIpc)
    if (privateCopilot) {
      registerPrivateCopilotHandlers(privateCopilot, canonicalIpc)
    }
  }
  const stopCanonicalProfiles =
    canonicalIpc && accountService
      ? registerDesktopKnotportProfileChannels(canonicalIpc, accountService)
      : undefined
  const stopApprovals = registerSharedBotApprovalHandlers({
    windowIpc,
    ...(canonicalIpc ? { additionalIpc: canonicalIpc } : {}),
    canAccess: (entry) => {
      const accountId = people.currentAccount()
      return canAccessSharedBotApproval(
        chat.snapshot(),
        accountId,
        entry,
        ({ conversationId, botId, ownerRequest, sessionId }) =>
          accountId !== null &&
          sessionId.startsWith('private-bot-') &&
          activePrivateBotApprovalAllowed(accountId, conversationId, botId, ownerRequest === true)
      )
    }
  })
  return () => {
    closeCanonicalDesktopHost(people)
    stopCanonicalProfiles?.()
    stopApprovals()
    stopCollab()
  }
}

export function broadcastDesktopPeople(people: PeopleService, snapshot: PeopleSnapshot): void {
  if (snapshot.status === 'ready' && snapshot.me.id !== people.currentAccount()) {
    return
  }
  broadcastPeopleChanged(snapshot)
  invalidateCanonicalDesktopHost(people)
}

export function broadcastDesktopChat(people: PeopleService, event: ChatChangedEvent): void {
  if (event.snapshot.status === 'ready' && event.snapshot.accountId !== people.currentAccount()) {
    return
  }
  broadcastChatChanged(event)
  invalidateCanonicalDesktopHost(people)
  sharedBotPendingApprovals.refreshVisibility()
}

export function broadcastDesktopPrivateCopilot(
  people: PeopleService,
  event: PrivateCopilotChangedEvent
): void {
  if (event.snapshot.status === 'ready' && event.snapshot.accountId !== people.currentAccount()) {
    return
  }
  broadcastPrivateCopilotChanged(event)
}
