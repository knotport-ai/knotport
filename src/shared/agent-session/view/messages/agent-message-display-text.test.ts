import { expect, it } from 'vitest'
import { readAgentMessageSource } from '../../journal/agent-session-message-source'
import { projectQueuedMessageCards } from '../structured-agent-session-queued-cards'
import { nativeChatFindSource } from '../../../native-chat/find/native-chat-find-text'
import { agentMessageDisplayText, agentMessageTranscriptText } from './agent-message-display-text'

const task = 'Check #73 🧭\n=== TASK ===\nKeep this too.'
const prefix = `Changed protocol\n=== TASK ===\n${'x'.repeat(25000)}`
const text = prefix + task
const blocks = [{ type: 'text' as const, text }]
const legacy = { message: 'task' as const, runId: 'r', taskId: 't', dispatchId: 'd' }
const source = {
  kind: 'agent' as const,
  senders: [],
  orchestration: { ...legacy, protocolVersion: 1, taskRange: [prefix.length, text.length] as const }
}

it('projects the exact journal range for transcript, copy, find and queued cards after reopen', () => {
  const from = readAgentMessageSource(JSON.parse(JSON.stringify(source)))
  expect(from).toEqual(source)
  expect(agentMessageTranscriptText(blocks, from)).toBe(task)
  expect(agentMessageDisplayText(blocks, from)).toBe(task)
  expect(agentMessageDisplayText(blocks)).toBeUndefined()
  const changed = {
    ...source,
    orchestration: { ...source.orchestration, taskRange: [text.length - 4, text.length] as const }
  }
  expect(agentMessageDisplayText(blocks, changed)).toBe('too.')
  expect(agentMessageDisplayText(blocks, from)).toBe(task)
  expect(
    nativeChatFindSource({
      id: '1',
      role: 'user',
      timestamp: null,
      source: 'transcript',
      blocks,
      from
    })
  ).toBe(task)
  const body = { kind: 'message' as const, role: 'user' as const, blocks, from }
  const [card] = projectQueuedMessageCards(
    [{ messageId: '1', position: 1, body, state: 'waiting' }],
    [],
    {}
  )
  expect(card?.displayText).toBe(task)
  expect(card?.text).toBe(text)
  expect(
    agentMessageDisplayText(blocks, {
      ...source,
      orchestration: { ...source.orchestration, protocolVersion: 2 }
    })
  ).toBeUndefined()
  expect(agentMessageDisplayText([{ type: 'text', text: `${prefix}Check` }], from, true)).toBe(
    'Check'
  )
  expect(agentMessageDisplayText([{ type: 'text', text: 'edited' }], from)).toBeUndefined()
})

it('recognizes legacy tasks only from orchestration, never from user prose', () => {
  const original = `You are working inside Knotport, a multi-agent IDE.\n\n=== TASK ===\n${task}`
  const input = [{ type: 'text' as const, text: original }]
  expect(agentMessageDisplayText(input, { ...source, orchestration: legacy })).toBe(task)
  expect(agentMessageDisplayText(input)).toBeUndefined()
  expect(agentMessageTranscriptText(input)).toBe(original)
  expect(agentMessageDisplayText(input, { ...source, orchestration: null })).toBeUndefined()
})
