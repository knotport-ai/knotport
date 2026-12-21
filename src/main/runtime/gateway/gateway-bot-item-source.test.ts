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
      (await readGatewayBotItems(path, 10)).flatMap((fact) =>
        fact.kind === 'attention' && fact.attention.kind === 'decision' ? [fact.attention] : []
      )
    const first = ask(['Which city?', 'Which day?'])
    const task = (await readGatewayBotItems(path, 10)).find((fact) => fact.kind === 'task')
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
