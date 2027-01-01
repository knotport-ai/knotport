// The one alert a briefing may send: a banner here and a phone push that open the Superagent's chat. It
// answers false when it could neither go out nor be put away, and is to be tried again.
import { chatPaneKey } from '../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../shared/bot-types'
import {
  goalRollupRefs,
  type GoalRollupCard,
  type GoalRollupRow
} from '../../../shared/bots/bot-goal-rollup-cards'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { soonestOf, type BriefedProposal } from '../../attention/attention-alert'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { runtimeBotOwnerNotice } from '../bot-could-not-finish'
import { briefingWords } from './goal-briefing-words'
import type { GoalBriefingUrgency } from './goal-rollup-delivery'

export async function alertGoalBriefing(
  runtime: KnotportRuntimeService,
  superagent: Bot,
  card: GoalRollupCard,
  urgency: GoalBriefingUrgency
): Promise<boolean> {
  const [first] = [...card.rows, ...card.more]
  if (!first || superagent.paused || !superagent.notifications.needsPermission) {
    return true
  }
  const news = (row: GoalRollupRow, aside?: true): BriefedProposal[] =>
    goalRollupRefs({ rows: [row], more: [], filtered: [] }).map(({ id, title, botName }) => ({
      id,
      title,
      botName,
      ...urgency.deadlines.get(id),
      aside
    }))
  const proposals = [
    ...[...card.rows, ...card.more].flatMap((row) => news(row)),
    ...card.filtered.flatMap((row) => news(row, true))
  ]
  const id = `goal-briefing:${card.rollupId}`
  const fate = await runtimeBotOwnerNotice(runtime).notify({
    id,
    tryOf: id,
    ...briefingWords({ briefing: card.briefing, proposals }),
    worktreeId: folderWorkspaceKey(superagent.folderWorkspaceId),
    ...(superagent.chatSessionId ? { paneKey: chatPaneKey(superagent.chatSessionId) } : {}),
    attention: {
      category: 'briefings',
      botId: superagent.id,
      ...soonestOf(proposals),
      ownerAsked: urgency.ownerAsked,
      briefing: { rollupId: card.rollupId, briefing: card.briefing, proposals }
    }
  })
  return fate !== 'failed'
}
