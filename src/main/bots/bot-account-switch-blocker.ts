import type { AccountBoundLinks } from '../knotport-profiles/knotport-account-service'
import type { BotController } from './bot-controller'
import { botShareUsable } from '../../shared/bots/bot-team-shares'
import { teamSharingOn } from './team-share/team-sharing-switch'

/** Blocks switching only when a bot has an active cloud-hosted share owned by a different account;
 * local bots never block switching between human People accounts. */
export function botAccountSwitchBlocker(args: {
  bots: () => Pick<BotController, 'list'> | null
  /** The profile whose bots `bots` lists. */
  profileId: () => string | null
}): AccountBoundLinks {
  const activelySharedBots = () =>
    teamSharingOn()
      ? (args.bots()?.list() ?? []).filter((bot) =>
          (bot.shares ?? []).some((share) => share.kind === 'invite' || botShareUsable(share))
        )
      : []

  return {
    profileId: args.profileId,
    refusal: (nextUserId, profileUserId) => {
      if (!profileUserId || profileUserId === nextUserId) {
        return null
      }
      const blocked = activelySharedBots()
      if (blocked.length === 0) {
        return null
      }
      const names = blocked.map((bot) => bot.name).join(', ')
      return `Stop sharing these bots before switching accounts: ${names}.`
    },
    holders: (profileUserId) => {
      if (!profileUserId) {
        return { ownerUserIds: [], botNames: [] }
      }
      const shared = activelySharedBots()
      if (shared.length === 0) {
        return { ownerUserIds: [], botNames: [] }
      }
      return {
        ownerUserIds: [profileUserId],
        botNames: shared.map((bot) => bot.name)
      }
    }
  }
}
