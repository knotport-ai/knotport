import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ChatStore, chatStoreDatabasePath } from './chat-store'
import { AVA, BEN, CONV_ID, makeConversation, makeServerMessage } from './chat-store-test-fixtures'

const PHOTO = {
  id: 'photo-1',
  kind: 'image',
  name: 'capture.png',
  mimeType: 'image/png',
  dataUrl: `data:image/png;base64,${'A'.repeat(4096)}`
}
const REPORT = {
  kind: 'document',
  fileId: '0193a5e0-7c4b-4000-8a10-000000000001',
  revisionId: '0193a5e0-7c4b-4000-8a10-000000000002',
  name: 'Quarterly-Report.pdf'
}

describe('last message attachment previews', () => {
  const dirs: string[] = []
  let store: ChatStore | null = null

  afterEach(() => {
    store?.close()
    store = null
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  async function lastMessageOf(
    body: string,
    metadata: Record<string, unknown>,
    kind: 'direct' | 'group' = 'direct'
  ) {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-chat-preview-'))
    dirs.push(dir)
    store = await ChatStore.open(AVA, chatStoreDatabasePath(dir, AVA))
    store.applyBootstrap({
      protocol_version: 2,
      conversations: [{ ...makeConversation({ latestSeq: 1 }), kind }],
      latest_messages: [{ ...makeServerMessage(1, BEN, body), metadata }],
      next_cursor: 'v2.cursor.1',
      last_stream_seq: 1,
      server_time: '2026-12-07T22:01:00.000000Z'
    })
    return kind === 'group'
      ? store.listGroups().find((group) => group.id === CONV_ID)?.lastMessage
      : store.getConversationView(CONV_ID)?.lastMessage
  }

  it.each(['direct', 'group'] as const)(
    'forwards compact attachments of a captionless %s message without the inline payload',
    async (kind) => {
      const last = await lastMessageOf('', { attachments: [PHOTO, REPORT] }, kind)
      expect(last?.body).toBe('')
      expect(last?.metadata).toEqual({
        attachments: [{ kind: 'image' }, { kind: 'file', name: 'Quarterly-Report.pdf' }]
      })
    }
  )

  it('keeps thread fields beside the attachments and still omits unrelated metadata', async () => {
    const thread = { version: 1, id: 'thread-1', title: 'Launch' }
    const threaded = await lastMessageOf('', { thread, attachments: [PHOTO] })
    expect(threaded?.metadata).toEqual({ thread, attachments: [{ kind: 'image' }] })
    store?.close()
    const plain = await lastMessageOf('Hello', { quote: { message_id: 'm', snippet: 'x' } })
    expect(plain?.body).toBe('Hello')
    expect(plain).not.toHaveProperty('metadata')
  })
})
