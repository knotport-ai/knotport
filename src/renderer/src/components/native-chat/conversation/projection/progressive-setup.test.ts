import { expect, it } from 'vitest'
import { createNativeChatConversationProjection } from './native-chat-conversation-projection'
import {
  GOOGLE_SETUP_CARD_KINDS,
  type GoogleSetupCardKind
} from '../../../../../../shared/google/google-setup-card'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'

function row(
  id: string,
  card: GoogleSetupCardKind,
  runId = 'first',
  botId = 'bot'
): NativeChatMessage {
  return {
    id,
    role: 'system',
    timestamp: 1,
    source: 'transcript',
    blocks: [{ type: 'text', text: 'Continue setup', googleSetup: { runId, botId, card } }]
  }
}
it('keeps one anchor per run within each host transcript across history loads and restart', () => {
  const steps = GOOGLE_SETUP_CARD_KINDS.map((kind) => row(kind, kind))
  const other = row('other', 'progress', 'first', 'second-bot')
  const next = row('restart', 'path', 'second')
  const text: NativeChatMessage = {
    ...other,
    id: 'old-client',
    blocks: [{ type: 'text', text: 'Continue setup' }]
  }
  const project = createNativeChatConversationProjection()
  expect(project(steps.slice(-1), true)).toEqual([steps.at(-1)])
  const transcript = [other, ...steps, text, next]
  expect(project(transcript, true)).toEqual([other, steps.at(-1), text, next])
  expect(createNativeChatConversationProjection()(transcript, true)).toEqual([
    other,
    steps.at(-1),
    text,
    next
  ])
  expect(transcript).toHaveLength(10)
})
