import { readBots } from '@/lib/bot-catalog'
import { launchBotTopicOrHomeChat } from '@/components/bots/use-worktree-bot'
import { resolveWorkspaceAgent } from '../../../../../shared/bots/workspace-agent-resolution'
import type { NewTabAgentMenuRow } from '../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import type { NewTabAgentMenuModel } from '../../agent/launch-menu/new-tab-agent-menu-model'

/** Enter in an empty + menu opens a new topic chat on a Bot workspace, or a Terminal on repo/worker checkouts. */
export function openNewTabFromMenu({
  worktreeId,
  openTerminal
}: {
  worktreeId: string
  groupId: string
  agentMenu: NewTabAgentMenuModel
  launchAgentRow: (row: NewTabAgentMenuRow) => unknown
  openTerminal: () => void
}): void {
  const botContext = resolveWorkspaceAgent(readBots(), worktreeId)
  if (botContext) {
    launchBotTopicOrHomeChat(botContext.agent, 'topic')
    return
  }
  openTerminal()
}
