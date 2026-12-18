import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { BotItemsStore } from './bot-items-store'
import { botIdleItemsNote } from './bot-active-work'
import { pendingItemReview } from './bot-item-review'

const actor = { kind: 'bot', botId: 'reviewer', chatId: 'home' } as const

it('retains only the current review across duplicate reports, incomplete turns and reopen', () => {
  const root = mkdtempSync(join(tmpdir(), 'item-review-'))
  const path = join(root, 'items.sqlite')
  let store = BotItemsStore.open(path)
  try {
    const { uid } = store.add(
      {
        ownerBotId: actor.botId,
        chatId: actor.chatId,
        source: { kind: 'home', title: null },
        title: 'Review changes',
        status: 'working',
        links: [{ kind: 'dispatch', ref: 'first' }]
      },
      actor,
      1
    )
    const current = () => store.viewRows([uid]).reviews?.[uid]
    const report = { uid, ref: 'first', dispatch: 'first', at: 2 }
    store.recordWorkerReviews([report, report])
    expect(current()).toBe('worker:first:2')
    store.comment(uid, 'Checking the result', actor, [], 3)
    store.dispose()
    store = BotItemsStore.open(path)
    const review = pendingItemReview(current(), [])
    expect(review?.kind).toBe('worker')
    expect(
      pendingItemReview(current(), [{ kind: 'automation', ref: 'wait', active: true, name: null }])
    ).toBeUndefined()
    const memo = new Map()
    const read = () =>
      botIdleItemsNote(
        memo,
        'home',
        [{ number: 1, key: 'first', chatId: 'home', review }],
        (id) => id
      )
    expect(read()?.text).toContain('worker finished')
    read()?.given()
    expect(read()?.text).toContain('worker finished')
    store.set(
      uid,
      {
        status: 'needs_you',
        ask: {
          context: 'Review changes',
          questions: [
            {
              prompt: 'Continue?',
              options: [{ label: 'Yes' }, { label: 'No' }]
            }
          ]
        }
      },
      actor,
      4
    )
    expect(current()).toBeUndefined()
    store.answerSharedQuestion(
      uid,
      { expectedBotId: actor.botId, event: store.get(uid)!.questionEvent!, line: 0, option: 0 },
      { kind: 'owner' },
      5
    )
    expect(current()).toMatch(/^answer:/)
    store.recordWorkerReviews([report])
    expect(current()).toMatch(/^answer:/)
    store.linkStartedWorker(uid, 'follow-up', actor, 6)
    expect(current()).toBeUndefined()
    expect(
      store.viewRows([uid]).links[uid]?.find((link) => link.ref === 'follow-up')?.starterBotId
    ).toBe(actor.botId)
    store.recordWorkerReviews([{ uid, ref: 'follow-up', dispatch: 'follow-up', at: 7 }])
    store.routeRequest(
      {
        ownerBotId: actor.botId,
        chatId: actor.chatId,
        source: { kind: 'home', title: null },
        explicit: uid,
        messageId: 'peer',
        sender: 'Sender',
        senderBotId: 'sender',
        fromWorker: true,
        purpose: 'question',
        subject: 'Which files?',
        body: '',
        receivedAt: new Date(7).toISOString()
      },
      7
    )
    expect(current()).toBe('worker:follow-up:7')
    store.set(uid, { status: 'waiting', note: 'Waiting for checks' }, actor, 8)
    expect(current()).toBeUndefined()
    store.set(uid, { status: 'working' }, actor, 9)
    store.recordWorkerReviews([report])
    expect(current()).toBeUndefined()
    store.recordWorkerReviews([{ ...report, dispatch: 'next', at: 10 }])
    expect(current()).toBe('worker:next:10')
    store.link(uid, [{ kind: 'automation', ref: 'wait' }], actor, {}, 11)
    expect(current()).toBeUndefined()
    store.recordWorkerReviews([{ ...report, dispatch: 'next', at: 10 }])
    expect(current()).toBeUndefined()
    store.recordWorkerReviews([{ ...report, dispatch: 'last', at: 12 }])
    expect(current()).toBe('worker:last:12')
    store.ownerAutoClose(uid, true, { kind: 'owner' }, 12)
    store.close(uid, 'done', 'Checks passed', actor, undefined, 13)
    expect(current()).toBeUndefined()
  } finally {
    store.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
