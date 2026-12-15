import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { InvalidArgumentError } from '../runtime/rpc/core'
import { runtimeBotGroups } from './bot-group-runtime'
import {
  isActivePeopleOwnerTurn,
  isKnownPeopleBotSession
} from './shared-groups/people-owner-turn-context'

const sharedGroupSessionChecks = new Set<(sessionId: string) => boolean>()

/** Registers a unified-group membership check for `group_bot_session_binding` sessions. */
export function registerSharedGroupSessionMembershipCheck(
  check: (sessionId: string) => boolean
): () => void {
  sharedGroupSessionChecks.add(check)
  return () => {
    sharedGroupSessionChecks.delete(check)
  }
}

/** True for every non-group session, and for a group member session while it is still a member. */
export function botGroupSessionMembershipCurrent(
  runtime: KnotportRuntimeService,
  sessionId: string
): boolean {
  if (!isBotGroupMemberSession(sessionId)) {
    return true
  }
  if (runtimeBotGroups(runtime).store.memberOf(sessionId) !== null) {
    return true
  }
  if (isKnownPeopleBotSession(sessionId) || isActivePeopleOwnerTurn(sessionId)) {
    return true
  }
  for (const check of sharedGroupSessionChecks) {
    if (check(sessionId)) {
      return true
    }
  }
  return false
}

/** Any caller, a person or an agent, may operate a group member session while it is still a member. */
export function assertBotGroupSessionAccess(
  runtime: KnotportRuntimeService,
  sessionId: string
): void {
  if (!botGroupSessionMembershipCurrent(runtime, sessionId)) {
    throw new Error('This bot is no longer a member of the group.')
  }
}

export const BOT_GROUP_ROOM_CARD_REFUSAL =
  "This card can't show in a group room, so none was shown. Ask your owner to request this in your Home chat."

/** A room draws only its members' turns, so a card written into a member's session would never show. */
export function refuseBotGroupRoomCard(sessionId: string): void {
  if (isBotGroupMemberSession(sessionId)) {
    throw new InvalidArgumentError(BOT_GROUP_ROOM_CARD_REFUSAL)
  }
}
