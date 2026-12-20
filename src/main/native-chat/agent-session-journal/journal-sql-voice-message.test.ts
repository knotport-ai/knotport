import { expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { projectStructuredItemToNativeChat } from '../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { SendBody } from '../../../shared/rpc-contract/structured-agent-session/structured-agent-session-message-params'
import { messageFixture } from './journal-sql-message.test-fixture'

const expectedProviderVoicePrompt: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'original' }]
}

it('accepts a voice send and keeps its playable clip after the provider echoes the words', async () => {
  const journal = messageFixture()
  try {
    const voice: NonNullable<AgentJournalMessageItem['voice']> = {
      id: 'voice-note',
      kind: 'voice',
      mimeType: 'audio/webm',
      dataUrl: 'data:audio/webm;base64,YXVkaW8=',
      durationMs: 1200,
      waveform: [0.2, 0.6],
      transcript: 'original'
    }
    const body = SendBody.parse({ ...expectedProviderVoicePrompt, voice })
    journal.seedSend(body.voice)
    await journal.commit({
      kind: 'item',
      identity: { provider: 'codex', threadId: 'thread', turnId: 'turn', ordinal: 1 },
      body: expectedProviderVoicePrompt,
      options: { fence: 1, turnScope: { kind: 'thread' } }
    })
    const item = journal.item(agentJournalSubmissionKey('send'))
    expect(item?.revision).toBe(1)
    expect(item?.body).toMatchObject(body)
    expect(item && projectStructuredItemToNativeChat(item)).toMatchObject({ voice })
  } finally {
    journal.db.close()
  }
})
