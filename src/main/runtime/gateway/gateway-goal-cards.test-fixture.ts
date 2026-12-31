// Goal cards as a Superagent's chat keeps them, for what a phone reads of that chat.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionForkedFrom } from '../../../shared/agent-session/lifecycle/records/agent-session-forked-from'
import {
  goalPlanBody,
  goalRollupBody,
  type GoalPlanCard,
  type GoalRollupCard,
  type GoalRollupRef
} from '../../../shared/bots/bot-goal-rollup-cards'
import type { GatewayProbe, GatewayThreadRequest } from '../../../shared/gateway/gateway-network-v1'
import type { GatewayGoalCardScope } from './gateway-goal-cards'
import type { GatewayThread } from './gateway-thread-reader'
import type { GatewayThreadMessage } from './gateway-visible-thread'

/** The Superagent whose chat the cards are in. */
export const CHIEF = 'bot-chief'
/** What that chat may show, when it is no fork of another. */
export const CHIEF_CARDS: GatewayGoalCardScope = { botId: CHIEF, inherited: new Set() }

/** What a phone's own tests read too, so the file is kept as it is there. */
export const goalCardsThread: {
  probe: GatewayProbe
  request: GatewayThreadRequest
  response: GatewayThread
  tooBigToSendWhole: GatewayThreadMessage
  legacyRequest: GatewayThreadRequest
  legacyResponse: GatewayThread
  history: { items: AgentJournalRenderItem[] }
  /** Cards of the host's that are not sent, and what a phone is told of each. */
  onlyOnTheComputer: { items: AgentJournalRenderItem[]; messages: GatewayThreadMessage[] }
  /** A fork of that chat: its page, and what a phone gets of it. */
  forked: {
    conversationId: string
    childBoundary: AgentSessionForkedFrom['childBoundary']
    history: { items: AgentJournalRenderItem[] }
    messages: GatewayThreadMessage[]
  }
} = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'goal-cards-thread.json'), 'utf8'))

export const proposalRef = (id: string, title = `Proposal ${id}`): GoalRollupRef => ({
  botId: 'bot-docs',
  botName: 'Docs',
  id,
  title
})
export const rollupCard = (over: Partial<GoalRollupCard> = {}): GoalRollupCard => ({
  botId: CHIEF,
  rollupId: 'r1',
  briefing: 'morning',
  rows: [proposalRef('p1')],
  more: [],
  filtered: [],
  waiting: 0,
  handled: [],
  handledCount: 0,
  ...over
})
export const planCard = (over: Partial<GoalPlanCard> = {}): GoalPlanCard => ({
  botId: CHIEF,
  planId: 'p1',
  actions: [{ ...proposalRef('p1'), action: 'accept' }],
  ...over
})

/** A chat's entry under the id its host gave it. */
export const hostEntry = (
  clientMessageId: string,
  body: AgentJournalRenderItem['body'],
  observedAt = 10
): AgentJournalRenderItem => ({
  itemId: agentJournalItemKey({ provider: 'knotport', clientMessageId }),
  observedAt,
  sequence: observedAt,
  revision: 1,
  body
})
export const rollupEntry = (over: Partial<GoalRollupCard> = {}, at = 10) => {
  const card = rollupCard(over)
  return hostEntry(`goal-rollup:${card.rollupId}`, goalRollupBody(card), at)
}
export const planEntry = (over: Partial<GoalPlanCard> = {}, at = 10) => {
  const card = planCard(over)
  return hostEntry(`goal-plan:${card.planId}`, goalPlanBody(card), at)
}
