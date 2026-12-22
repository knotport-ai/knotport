import { describe, expect, it } from 'vitest'
import type { BotItem, BotItemEvent } from '../../shared/bots/bot-items'
import { formatBotItemShow, formatBotItemWrite } from './bot-items-format'

const item: BotItem = {
  uid: 'i-1',
  number: 7,
  owner: { botId: 'b1', name: 'Helper' },
  title: 'Header polish',
  description: null,
  doneMeans: null,
  status: 'working',
  chat: { id: 'c1', kind: 'home', title: null },
  madeBy: null,
  question: null,
  closeNote: null,
  wait: null,
  links: [],
  version: 2,
  lastEventId: 'e3',
  othersLastEventId: 'e3',
  snoozedUntil: null,
  lastActivityAt: 1_000,
  createdAt: 1_000,
  updatedAt: 1_000,
  closedAt: null
}

describe('formatBotItemShow', () => {
  it('uses host attribution and never guesses a sender from the body', () => {
    const message: BotItemEvent = {
      id: 'e1',
      at: 1,
      kind: 'commented',
      actor: { kind: 'knotport', why: 'bot-handoff' },
      data: { botMailId: 'mail', text: 'Handoff from example' }
    }
    const events = [
      message,
      { ...message, id: 'e2', sender: { botId: 'bot', name: 'Reviewer', fromWorker: true } }
    ]
    const output = formatBotItemShow({ item, events })
    expect(output).toContain('e1  Another agent: Handoff from example')
    expect(output).toContain('e2  Reviewer · Worker: Handoff from example')
  })
  it('skips unreadable wait_ended events while printing readable ones', () => {
    const events: BotItemEvent[] = [
      {
        id: 'e1',
        kind: 'made',
        actor: { kind: 'bot', botId: 'b1', chatId: 'c1' },
        data: { title: 'Header polish' },
        at: 1_000
      },
      {
        id: 'e2',
        kind: 'wait_ended',
        actor: { kind: 'knotport', why: 'wait' },
        data: { id: 'a1', name: 'Future wait', ending: { kind: 'future_kind', at: 2_000 } },
        at: 2_000
      },
      {
        id: 'e3',
        kind: 'wait_ended',
        actor: { kind: 'knotport', why: 'wait' },
        data: {
          id: 'a2',
          name: 'PR knotport-ai/knotport#48061',
          on: [{ source: 'github', event: 'ci_finished', subject: 'knotport-ai/knotport#48061' }],
          ending: {
            kind: 'event',
            at: 3_000,
            event: { source: 'github', event: 'ci_finished' }
          },
          chatId: 'item-chat'
        },
        at: 3_000
      }
    ]

    const rendered = formatBotItemShow({ item, events }, 4_000)

    expect(rendered).not.toContain('e2')
    expect(rendered).not.toContain('a wait ended')
    expect(rendered).toContain('e1  made "Header polish"')
    expect(rendered).toContain(
      'e3  Knotport: Wait on PR #48061 woke when CI finished · chat item-chat'
    )
  })

  it('counts one link past the shown 50 in the singular', () => {
    const links = (count: number): BotItem['links'] =>
      Array.from({ length: count }, (_, index) => ({ kind: 'file', ref: `notes/${index}.md` }))

    expect(formatBotItemShow({ item: { ...item, links: links(51) }, events: [] }, 4_000)).toContain(
      '  1 earlier link; --json lists them all'
    )
    expect(formatBotItemShow({ item: { ...item, links: links(52) }, events: [] }, 4_000)).toContain(
      '  2 earlier links; --json lists them all'
    )
  })
})

describe('the delivery ledger', () => {
  it('names the revision a delivery recorded, with how far its work got', () => {
    const output = formatBotItemWrite({
      item: { ...item, status: 'needs_you' },
      eventId: 'e4',
      delivery: {
        deliveryId: 'e4',
        rev: 2,
        maturity: 'local-only',
        branch: 'fix/flaky',
        commit: 'abc1234'
      }
    })
    expect(output.split('\n')[1]).toBe(
      "Delivered v2 (e4) · local-only · fix/flaky @ abc1234 · your owner's Accept closes the item"
    )
    expect(
      formatBotItemWrite({
        item: { ...item, status: 'needs_you' },
        eventId: 'e5',
        delivery: { deliveryId: 'e5', rev: 1 }
      })
    ).toContain("Delivered v1 (e5) · your owner's Accept closes the item")
    expect(formatBotItemWrite({ item, eventId: 'e6' })).not.toContain('Delivered')
  })

  it('prints each revision and what the owner made of it on show, and nothing for an item without', () => {
    const output = formatBotItemShow({
      item: {
        ...item,
        deliveries: [
          {
            rev: 1,
            deliveryId: 'e4',
            deliveredAt: 1_000,
            maturity: 'pr-open',
            outcome: 'changes-requested',
            decision: 'request_changes',
            decidedAt: 2_000,
            decidedBy: { kind: 'owner' }
          },
          {
            rev: 2,
            deliveryId: 'e7',
            deliveredAt: 3_000,
            outcome: 'superseded',
            decision: 'accept',
            decidedAt: 4_000,
            decidedBy: { kind: 'owner' },
            supersededAt: 5_000
          },
          { rev: 3, deliveryId: 'e9', deliveredAt: 6_000, branch: 'fix/flaky', outcome: 'pending' }
        ]
      },
      events: []
    })
    expect(output).toContain(
      [
        'Deliveries:',
        '  v1 e4 · pr-open · changes requested',
        '  v2 e7 · accepted, then superseded by newer work',
        '  v3 e9 · fix/flaky · waiting on your owner'
      ].join('\n')
    )
    expect(formatBotItemShow({ item, events: [] })).not.toContain('Deliveries:')
  })
})

describe('superseded items', () => {
  const event = (id: string, kind: BotItemEvent['kind'], data: Record<string, unknown>) => ({
    id,
    at: 1_000,
    kind,
    actor: { kind: 'bot' as const, botId: 'b1', chatId: 'c1' },
    data
  })

  it('names the other item on each side', () => {
    const replacement = formatBotItemShow({
      item,
      events: [
        event('e1', 'made', { title: 'Header polish', supersedes: [{ uid: 'i-5', number: 5 }] }),
        event('e2', 'commented', { text: 'Ready.', supersedes: [{ uid: 'i-6', number: 6 }] })
      ]
    })
    expect(replacement).toContain('made "Header polish" (replaces #5)')
    expect(replacement).toContain('Ready. (replaces #6)')
    const replaced = formatBotItemShow({
      item: { ...item, status: 'canceled' },
      events: [
        event('e3', 'status', {
          from: 'needs_you',
          to: 'canceled',
          cause: 'superseded',
          by: { uid: 'i-9', number: 9 }
        })
      ]
    })
    expect(replaced).toMatch(/→ Canceled: superseded by #9/)
  })

  it('lists what a write closed', () => {
    expect(formatBotItemWrite({ item, eventId: 'e1', superseded: [5, 6] })).toContain(
      'Closed as superseded: #5, #6'
    )
  })
})
