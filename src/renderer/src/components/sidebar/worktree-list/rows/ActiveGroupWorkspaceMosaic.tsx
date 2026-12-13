import { BotGroupMosaic } from '@/components/bots/BotGroupMosaic'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botGroupMemberBots } from '../../../../../../shared/bots/bot-sidebar-entries'
import type { ActiveGroupWorkspace } from '../../../../../../shared/sidebar-list/sections/active-group-workspaces'

export function ActiveGroupWorkspaceMosaic({ lane }: { lane: ActiveGroupWorkspace }) {
  const groups = useBotGroups()
  const bots = useBots()
  const group = groups.find((entry) => entry.id === lane.groupId && entry.hostId === lane.hostId)
  const members = group
    ? botGroupMemberBots(
        group,
        bots.filter((bot) => bot.hostId === lane.hostId)
      )
    : []
  return <BotGroupMosaic members={members} className="size-4 p-px" />
}
