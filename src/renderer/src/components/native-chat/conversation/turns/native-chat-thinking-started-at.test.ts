import { expect, it } from 'vitest'
import type { AgentSessionLatestTurn } from '../../../../../../shared/agent-session/agent-session-wire'
import { nativeChatThinkingStartedAt } from './native-chat-thinking-started-at'

const turn = (extra: Partial<AgentSessionLatestTurn['turn']> = {}): AgentSessionLatestTurn => ({
  itemId: 'turn',
  observedAt: 5_000,
  turn: { turnId: 't', state: 'running', startedAt: 5_000, ...extra }
})

it("puts the host's time for a thought on this client's clock by the turn's start, known on both", () => {
  // The host's clock is far behind this one's.
  expect(nativeChatThinkingStartedAt(12_000, turn(), 900_000)).toBe(907_000)
  // A thought is never older than its turn.
  expect(nativeChatThinkingStartedAt(4_000, turn(), 900_000)).toBe(900_000)
})

it('leaves the count to begin at first sight where the two clocks share no moment', () => {
  expect(nativeChatThinkingStartedAt(12_000, turn(), null)).toBeNull()
  expect(nativeChatThinkingStartedAt(12_000, turn({ startedAt: undefined }), 900_000)).toBeNull()
  expect(nativeChatThinkingStartedAt(12_000, turn({ state: 'completed' }), 900_000)).toBeNull()
  expect(nativeChatThinkingStartedAt(12_000, null, 900_000)).toBeNull()
  expect(nativeChatThinkingStartedAt(null, turn(), 900_000)).toBeNull()
})
