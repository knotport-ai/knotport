import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { BotItemsStore } from '../../bots/bot-items-store'
import { readGatewayBotItems } from './gateway-bot-item-source'

it('keeps unanswered lines open after a partial reply and retires a replaced ask', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gateway-lines-'))
  const path = join(root, 'items.sqlite')
  const items = BotItemsStore.open(path)
  const agent = { kind: 'bot', botId: 'agent', chatId: 'home' } as const
  try {
    const { uid } = items.add(
      {
        ownerBotId: agent.botId,
        chatId: agent.chatId,
        source: { kind: 'home', title: null },
        title: 'Plan',
        status: 'working',
        links: []
      },
      agent,
      1
    )
    const ask = (questions: string[]) => {
      items.set(
        uid,
        {
          status: 'needs_you',
          ask: { questions: questions.map((prompt) => ({ prompt, options: [] })) }
        },
        agent,
        2
      )
      return items.get(uid)!.questionEvent!
    }
    const read = async () =>
      (await readGatewayBotItems(path, 10, join(root, 'goals.sqlite'))).flatMap((fact) =>
        fact.kind === 'attention' && fact.attention.kind === 'decision' ? [fact.attention] : []
      )
    const first = ask(['Which city?', 'Which day?'])
    const task = (await readGatewayBotItems(path, 10, join(root, 'goals.sqlite'))).find(
      (fact) => fact.kind === 'task'
    )
    expect(task?.task).toMatchObject({
      id: `bot-item:${uid}`,
      botId: agent.botId,
      itemStatus: 'needs_you',
      itemVersion: items.get(uid)!.version,
      number: items.get(uid)!.number,
      createdAt: 1
    })
    const lines = await read()
    expect(lines).toMatchObject([
      { summary: 'Which city?', target: { questionLine: 0 } },
      { summary: 'Which day?', target: { questionLine: 1 } }
    ])
    expect(lines[0]!.id).not.toBe(lines[1]!.id)
    items.ownerComment(uid, 'Friday', { kind: 'owner' }, [], 3, undefined, first, false, [], [], 1)
    expect(items.get(uid)).toMatchObject({ status: 'needs_you', questionEvent: first })
    expect(await read()).toEqual([lines[0]])
    const next = ask(['Which city?'])
    const replacement = await read()
    expect(replacement).toHaveLength(1)
    expect(replacement[0]!.id).not.toBe(lines[0]!.id)
    expect(() =>
      items.ownerComment(
        uid,
        'London',
        { kind: 'owner' },
        [],
        4,
        undefined,
        first,
        false,
        [],
        [],
        0
      )
    ).toThrow()
    items.ownerComment(uid, 'Boston', { kind: 'owner' }, [], 5, undefined, next, false, [], [], 0)
    expect(await read()).toEqual([])
  } finally {
    items.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('says a quiet delivery finished, as information rather than a decision', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gateway-delivered-'))
  const path = join(root, 'items.sqlite')
  const items = BotItemsStore.open(path)
  const agent = { kind: 'bot', botId: 'agent', chatId: 'home' } as const
  try {
    const { uid } = items.add(
      {
        ownerBotId: agent.botId,
        chatId: agent.chatId,
        source: { kind: 'home', title: null },
        title: 'Plan',
        status: 'working',
        links: []
      },
      agent,
      1
    )
    const attention = async () =>
      (await readGatewayBotItems(path, 10, join(root, 'goals.sqlite'))).flatMap((fact) =>
        fact.kind === 'attention' ? [fact.attention] : []
      )
    const deliver = (summary: string, at: number) =>
      items.deliverQuietly(
        uid,
        { summary, revision: { maturity: 'none' }, deliveriesClose: true, checkedLinks: [] },
        agent,
        at
      ).delivery!.deliveryId
    const first = deliver('Booked the venue.\nDetails are in the doc.', 5)
    expect(await attention()).toEqual([
      {
        kind: 'information',
        id: `bot-item-delivery:${uid}:${first.slice(1)}`,
        taskId: `bot-item:${uid}`,
        outcome: 'completed',
        summary: 'Booked the venue. Details are in the doc.',
        occurredAt: 5
      }
    ])
    // Sent back, there is nothing finished to say; the next revision says it again, under its own id.
    items.ownerStatus({ uids: [uid], to: 'working' }, { kind: 'owner' }, 6)
    expect(await attention()).toEqual([])
    const second = deliver('Moved it to Friday.', 7)
    expect(await attention()).toMatchObject([
      { id: `bot-item-delivery:${uid}:${second.slice(1)}`, summary: 'Moved it to Friday.' }
    ])
    // Closed by the owner themselves, it is no news to them.
    items.ownerStatus({ uids: [uid], to: 'working' }, { kind: 'owner' }, 8)
    items.ownerStatus({ uids: [uid], to: 'done' }, { kind: 'owner' }, 9)
    expect(await attention()).toEqual([])
  } finally {
    items.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
