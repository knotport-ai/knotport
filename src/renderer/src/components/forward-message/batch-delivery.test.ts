import { expect, it, vi } from 'vitest'
import { ConversationIdSchema, type ChatSnapshot } from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { fixtureContacts } from '@/component-fixtures/fixture-people'
import { createForwardDelivery, type Recipient } from './batch-delivery'

const { send, open, getSnapshot } = vi.hoisted(() => ({
  send: vi.fn(),
  open: vi.fn(),
  getSnapshot: vi.fn()
}))
vi.mock('@/components/people/chat-client-store', () => ({
  getChatClientStore: () => ({ api: { send, open }, getSnapshot })
}))

it('deduplicates chats, retries only unfinished units, and never forwards mentions', async () => {
  const snapshot: ChatSnapshot = {
    status: 'ready',
    accountId: AccountIdSchema.parse('acct_fixture_self'),
    revision: 1,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: {}
  }
  getSnapshot.mockReturnValue(snapshot)
  const targets: Recipient[] = fixtureContacts(2).map((person) => ({
    id: person.id,
    person,
    label: person.name,
    subtitle: '',
    kind: 'person'
  }))
  const id = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
  open
    .mockResolvedValueOnce({ ok: true, value: { id } })
    .mockResolvedValueOnce({ ok: true, value: { id: '0193a600-1122-7000-8abc-001122334498' } })
  send
    .mockResolvedValueOnce({ ok: true })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ok: true })
  const deliver = createForwardDelivery(
    [...targets, targets[1]],
    ['A', 'B'].map((text) => ({ text, metadata: {} })),
    snapshot
  )
  expect(await deliver()).toEqual([targets[0].label])
  expect(await deliver()).toEqual([])
  expect(await deliver()).toEqual([])
  expect(send.mock.calls.map(([m]) => m.text)).toEqual(['A', 'B', 'A', 'B', 'B'])
  expect(send.mock.calls[1][0].clientId).toBe(send.mock.calls[4][0].clientId)
  expect(send.mock.calls.every(([m]) => m.mentions.length === 0)).toBe(true)
})
