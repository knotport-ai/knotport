import { expect, it } from 'vitest'
import { z } from 'zod'
import { structuredAgentSessionStatusBlock } from '../../../shared/agent-session/view/structured-agent-session-status-block'
import {
  goalConfirmBody,
  goalDigestBody,
  goalSuggestedBody,
  goalUrgentBody
} from '../../../shared/bots/bot-goal-cards'
import { nativeChatBotCardOf } from '../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { storedBotGoalNotes } from './journal-storage-bot-goal-schema'

const stored = z.strictObject({
  kind: z.literal('status'),
  text: z.string(),
  presentation: z.string(),
  ...storedBotGoalNotes
})

const proposal = { id: 'p', title: 'Fix the flaky test' }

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
  ['goalUrgent', goalUrgentBody({ botId: 'b', proposal })]
] as const)('stores a %s card whole and draws it from the stored line', (kind, body) => {
  const kept = stored.parse(JSON.parse(JSON.stringify(body)))
  expect(kept).toEqual(body)
  const block = structuredAgentSessionStatusBlock(body)
  // The line a client without the card shows.
  expect(block.text).toBe(body.text)
  expect(nativeChatBotCardOf(block)?.kind).toBe(kind)
})
