import { describe, expect, it } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema
} from '../../../../shared/conversations/chat-view'
import {
  AccountIdSchema,
  type PeopleSnapshot as ClientSnapshot,
  type Person
} from '../../../../shared/conversations/people'
import { peopleViewOf } from './people-from-client'

const person = (id: string, name: string, avatar: Person['avatar']): Person => ({
  kind: 'person',
  id: AccountIdSchema.parse(id),
  knotportId: `${id}_handle`,
  name,
  avatar
})

const ANA = person('acct_ana', 'Ana', { source: 'generated', seed: 'seed-ana' })
const BEN = person('acct_ben', 'Ben', { source: 'generated', seed: 'seed-ben' })
const CAL = person('acct_cal', 'Ana', { source: 'uploaded', uploadedAsset: 'asset_1' })

function ready(overrides: Partial<Extract<ClientSnapshot, { status: 'ready' }>>): ClientSnapshot {
  return {
    status: 'ready',
    reachable: true,
    me: ANA,
    contacts: [BEN, CAL].map((each) => ({ person: each, since: '2026-12-07T09:00:00Z' })),
    requests: [],
    presence: {
      [BEN.id]: { status: 'online' },
      [CAL.id]: { status: 'offline', lastSeenAt: '2026-12-07T08:00:00Z' }
    },
    agentAccess: { [CAL.id]: false },
    ...overrides
  }
}

describe('peopleViewOf', () => {
  it('claims presence only from a fresh answer of a reachable service', () => {
    const view = peopleViewOf(ready({}))
    expect(view.kind === 'ready' && view.contacts.map((c) => c.presence)).toEqual([
      { kind: 'online' },
      { kind: 'offline', lastSeenAt: Date.parse('2026-12-07T08:00:00Z') }
    ])
    for (const unknown of [ready({ reachable: false }), ready({ presence: null })]) {
      const shown = peopleViewOf(unknown)
      expect(shown.kind === 'ready' && shown.contacts.map((c) => c.presence.kind)).toEqual([
        'unknown',
        'unknown'
      ])
    }
    expect(peopleViewOf({ status: 'loading', reachable: false })).toEqual({
      kind: 'loading',
      connection: 'disconnected'
    })
    expect(peopleViewOf({ status: 'off' })).toEqual({ kind: 'off' })
  })

  it("draws a face from the account's stored seed, never its name, and defaults Use my agents on", () => {
    const view = peopleViewOf(ready({}))
    expect(
      view.kind === 'ready' &&
        view.contacts.map(({ name, face, agentsAllowed }) => ({ name, face, agentsAllowed }))
    ).toEqual([
      { name: 'Ben', face: { kind: 'generated', seed: 'seed-ben' }, agentsAllowed: true },
      // An upload the service cannot serve yet falls back to the account, not to the name "Ana".
      { name: 'Ana', face: { kind: 'generated', seed: 'acct_cal' }, agentsAllowed: false }
    ])
  })

  it('merges unread counts and last-message previews from a matching account chat snapshot', () => {
    const view = peopleViewOf(ready({}), {
      status: 'ready',
      accountId: ANA.id,
      reachable: true,
      realtimeConnected: true,
      revision: 1,
      conversationsByPeer: {
        [BEN.id]: {
          id: ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566'),
          peerAccountId: BEN.id,
          peerActive: true,
          latestSequence: 3,
          deliveredSequence: 3,
          readSequence: 1,
          peerDeliveredSequence: 3,
          peerReadSequence: 1,
          readOutboxSequence: 1,
          unreadCount: 2,
          lastMessage: {
            clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440000'),
            senderId: BEN.id,
            body: 'Ready to ship?',
            createdAt: '2026-12-07T09:30:00Z',
            serverSeq: 3,
            state: 'delivered'
          },
          updatedAt: '2026-12-07T09:30:00Z'
        }
      }
    })
    expect(view.kind === 'ready' && view.contacts[0]?.conversation?.unreadCount).toBe(2)
    expect(view.kind === 'ready' && view.contacts[0]?.lastMessage).toEqual({
      sender: 'peer',
      text: 'Ready to ship?',
      createdAt: Date.parse('2026-12-07T09:30:00Z'),
      state: 'delivered'
    })
  })

  it.each([
    ['a photo', '', [{ kind: 'image' }], 'Photo'],
    ['several photos', '', [{ kind: 'image' }, { kind: 'image' }], '2 Photos'],
    ['a voice message', '', [{ kind: 'voice' }], 'Voice message'],
    ['a named file', '', [{ kind: 'file', name: 'Plan.pdf' }], 'Plan.pdf'],
    ['a caption over its photo', 'Look at **this**', [{ kind: 'image' }], 'Look at this']
  ])('previews %s', (_, body, attachments, text) => {
    const view = peopleViewOf(ready({}), {
      status: 'ready',
      accountId: ANA.id,
      reachable: true,
      realtimeConnected: true,
      revision: 1,
      conversationsByPeer: {
        [BEN.id]: {
          id: ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566'),
          peerAccountId: BEN.id,
          peerActive: true,
          latestSequence: 1,
          deliveredSequence: 1,
          readSequence: 1,
          peerDeliveredSequence: 1,
          peerReadSequence: 1,
          readOutboxSequence: 1,
          unreadCount: 0,
          lastMessage: {
            clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440000'),
            senderId: BEN.id,
            body,
            metadata: { attachments },
            createdAt: '2026-12-07T09:30:00Z',
            serverSeq: 1,
            state: 'delivered'
          },
          updatedAt: '2026-12-07T09:30:00Z'
        }
      }
    })
    const last = view.kind === 'ready' ? view.contacts[0]?.lastMessage : null
    expect(last?.text).toBe(text)
    expect(last?.attachments).toEqual(body ? undefined : attachments)
  })

  it('propagates friendship date and bio summary onto ContactView', () => {
    const view = peopleViewOf(
      ready({
        contacts: [
          {
            person: { ...BEN, about: 'Distributed systems & agent tooling.' },
            since: '2026-12-01T15:30:00Z'
          }
        ]
      })
    )
    expect(view.kind === 'ready' && view.contacts[0]?.connectedAt).toBe(
      Date.parse('2026-12-01T15:30:00Z')
    )
    expect(view.kind === 'ready' && view.contacts[0]?.description).toBe(
      'Distributed systems & agent tooling.'
    )
  })

  it('propagates local remark, private note, and cardAccess onto ContactView', () => {
    const view = peopleViewOf(
      ready({
        cardAccess: { [CAL.id]: false },
        contactNotes: {
          [BEN.id]: {
            remark: 'Ben (Infra)',
            note: 'Prefers concise PR summaries',
            updatedAt: 1_700_000_000_000
          }
        }
      })
    )
    expect(view.kind === 'ready' && view.contacts[0]?.remark).toBe('Ben (Infra)')
    expect(view.kind === 'ready' && view.contacts[0]?.note).toBe('Prefers concise PR summaries')
    expect(view.kind === 'ready' && view.contacts[0]?.cardAllowed).toBe(true)
    expect(view.kind === 'ready' && view.contacts[1]?.cardAllowed).toBe(false)
  })
})
