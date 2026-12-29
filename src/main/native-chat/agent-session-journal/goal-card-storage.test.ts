import { expect, it } from 'vitest'
import { z } from 'zod'
import { structuredAgentSessionStatusBlock } from '../../../shared/agent-session/view/structured-agent-session-status-block'
import {
  goalConfirmBody,
  goalDigestBody,
  goalSuggestedBody,
  goalUrgentBody
} from '../../../shared/bots/bot-goal-cards'
import { goalPlanBody, goalRollupBody } from '../../../shared/bots/bot-goal-rollup-cards'
import { nativeChatBotCardOf } from '../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { storageVerdict, strictStorage } from './durable-rows/journal-storage-strict'
import { storedBotGoalNotes } from './journal-storage-bot-goal-schema'

// Closed the way the journal closes what it saves, down to each row of a card.
const stored = strictStorage(
  z.object({
    kind: z.literal('status'),
    text: z.string(),
    presentation: z.string(),
    ...storedBotGoalNotes
  })
)

const proposal = { id: 'p', title: 'Fix the flaky test' }
const ref = { botId: 'docs', botName: 'Docs', id: 'p', title: 'Update the guide' }

it.each([
  ['goalConfirm', goalConfirmBody({ botId: 'b', suggestionId: 's', title: 'Watch CI' })],
  [
    'goalConfirm',
    goalConfirmBody({ botId: 'b', suggestionId: 's', title: 'Watch CI', change: true })
  ],
  [
    'goalSuggested',
    goalSuggestedBody({ botId: 'b', suggestionId: 's', title: 'Watch CI', preview: 'Red twice.' })
  ],
  [
    'goalDigest',
    goalDigestBody({
      botId: 'b',
      digestId: 'd',
      proposals: [proposal],
      handled: ['Reran the build'],
      handledCount: 1
    })
  ],
  ['goalUrgent', goalUrgentBody({ botId: 'b', proposal })],
  [
    'goalRollup',
    goalRollupBody({
      botId: 'b',
      rollupId: 'r',
      briefing: 'morning',
      summary: 'The guide came from two bots.',
      rows: [{ ...ref, also: [{ ...ref, botId: 'api', botName: 'API', id: 'q' }] }],
      more: [],
      filtered: [{ ...ref, id: 'f', reason: 'routine' }],
      waiting: 2,
      handled: ['Reran the build'],
      handledCount: 1
    })
  ],
  [
    'goalPlan',
    goalPlanBody({
      botId: 'b',
      planId: 'l',
      actions: [{ ...ref, action: 'snooze' }],
      snoozeUntil: 1_800_000_000_000
    })
  ]
] as const)('stores a %s card whole and draws it from the stored line', (kind, body) => {
  const kept = stored.parse(JSON.parse(JSON.stringify(body)))
  expect(kept).toEqual(body)
  expect(storageVerdict(stored, body)).toBe('stored')
  const block = structuredAgentSessionStatusBlock(body)
  // The line a client without the card shows.
  expect(block.text).toBe(body.text)
  expect(nativeChatBotCardOf(block)?.kind).toBe(kind)
})
