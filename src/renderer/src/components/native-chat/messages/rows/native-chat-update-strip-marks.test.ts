import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { AgentMessageSender } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import { RESUMABLE_TUI_AGENTS } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import {
  nativeChatStripMarkCandidates,
  nativeChatStripMarks
} from './native-chat-update-strip-marks'

const [KIND, OTHER_KIND, THIRD_KIND] = RESUMABLE_TUI_AGENTS

const row = (id: string, extra: Partial<NativeChatMessage>): NativeChatMessage => ({
  id,
  role: 'system',
  source: 'transcript',
  timestamp: 1,
  blocks: [],
  ...extra
})
const from = (
  id: string,
  sender: Partial<AgentMessageSender> & { address?: string } = {}
): NativeChatMessage => {
  const { address = `term_${id}`, ...rest } = sender
  return row(id, {
    role: 'user',
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address, terminalHandle: null, knotportSessionId: null },
          name: id,
          ...rest
        }
      ],
      orchestration: null
    }
  })
}
const item = (id: string): NativeChatMessage =>
  row(id, {
    botItemNote: {
      noteId: id,
      by: 'bot',
      entries: [{ uid: id, number: 1, title: 'Export', status: 'working', event: 'made' }]
    }
  })
const answered: NativeChatMessage = {
  ...item('answered'),
  answeredAsks: [{ uid: 'answered', question: 'Ship it?' }]
}

const marks = (
  updates: readonly NativeChatMessage[],
  agentTypes: Readonly<Record<string, string>> = {}
): string[] => {
  const candidates = nativeChatStripMarkCandidates(updates, [])
  return nativeChatStripMarks(candidates, (index) => agentTypes[candidates[index]!.message.id]).map(
    ({ message }) => message.id
  )
}

it('draws what the newest updates came from, each once, the newest last', () => {
  const updates = [
    answered,
    item('i1'),
    from('one', { agent: OTHER_KIND }),
    item('i2'),
    from('two', { agent: KIND }),
    from('three', { agent: KIND })
  ]
  expect(marks(updates)).toEqual(['one', 'i2', 'three'])
  // An answered ask is its item's news.
  expect(marks([...updates.slice(2, 3), answered])).toEqual(['one', 'answered'])
  expect(marks([item('i1'), answered])).toEqual(['answered'])
})

it('gives a bot a mark of its own, whatever agent it runs', () => {
  expect(
    marks([from('worker', { agent: KIND }), from('Harbor', { agent: KIND, bot: true })])
  ).toEqual(['worker', 'Harbor'])
})

it('tells senders of an unrecorded kind apart by what their chats run now', () => {
  const updates = [from('one'), from('two'), from('three', { agent: OTHER_KIND })]
  // Both unknown: one plain mark.
  expect(marks(updates)).toEqual(['two', 'three'])
  expect(marks(updates, { one: THIRD_KIND, two: OTHER_KIND })).toEqual(['one', 'three'])
  // A script that named itself draws a command mark, not an unknown agent's.
  expect(marks([from('one'), from('sync', { address: 'nightly-sync' })])).toEqual(['one', 'sync'])
})
