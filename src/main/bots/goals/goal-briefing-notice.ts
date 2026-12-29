// The one alert a briefing may send: a banner here and a phone push that open the Superagent's chat.
import { chatPaneKey } from '../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../shared/bot-types'
import { goalRollupCounts, type GoalRollupCard } from '../../../shared/bots/bot-goal-rollup-cards'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { runtimeBotOwnerNotice } from '../bot-could-not-finish'
import { botOwnerNoticeText } from '../bot-owner-notice-copy'

const TITLES = { morning: 'briefingMorning', afternoon: 'briefingAfternoon' } as const

export function alertGoalBriefing(
  runtime: KnotportRuntimeService,
  superagent: Bot,
  card: GoalRollupCard
): void {
  const [first] = [...card.rows, ...card.more]
  if (!first || superagent.paused || !superagent.notifications.needsPermission) {
    return
  }
  const others = goalRollupCounts(card).proposals - 1
  runtimeBotOwnerNotice(runtime).notify({
    id: `goal-briefing:${card.rollupId}`,
    title:
      card.briefing === 'urgent'
        ? botOwnerNoticeText('briefingUrgent', { bot: first.botName })
        : botOwnerNoticeText(TITLES[card.briefing], {}),
    body:
      others > 0
        ? botOwnerNoticeText('briefingMore', { title: first.title, count: others })
        : first.title,
    worktreeId: folderWorkspaceKey(superagent.folderWorkspaceId),
    ...(superagent.chatSessionId ? { paneKey: chatPaneKey(superagent.chatSessionId) } : {})
  })
}
