// After an owner turn, any agent hears Knotport's one follow-up in the same chat when its reply left work
// only the owner would notice: once per reply, never for automation runs, follow-ups or queued turns.
import { describe, expect, it, vi } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { BOT_ITEM_MAIL_SENDER } from '../../shared/bots/bot-item-mail-sender'
import lifecycleCases from '../../shared/i18n/locales/bot-item-lifecycle-cases-zh.json'
import { claudeProviderResumedTurnTimingAnchor } from '../claude/structured/turns/claude-turn-lifecycle-item'
import type { BotNeedsYouItem } from './bot-active-work'
import { BotItemsStore } from './bot-items-store'
import type { BotItemRecord } from './bot-items-schema'
import { BOT_TURN_FOLLOW_UP_MAIL_PREFIX, selfCheckBotTurn } from './bot-turn-self-check-runtime'
import { botUnansweredQuestionNote } from './bot-unanswered-question-note'

const zh = lifecycleCases.botItemLifecycleCases
const AT = 1_800_000_000_000
const owner = { kind: 'bot', botId: 'scout', chatId: 'home' } as const

type Opener = Partial<Extract<AgentJournalItemBody, { kind: 'message' }>>

const queuedMessage: AgentJournalItemBody = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'Also the docs' }]
}

function journal(turnId: string, reply: string, opener: Opener = {}, queued = false) {
  const bodies: AgentJournalItemBody[] = [
    { kind: 'turn', state: 'completed', turnId, userItemId: `${turnId}-ask`, requestedAt: AT },
    {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'Fix the flaky upload' }],
      ...opener
    },
    { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: reply }] },
    ...(queued ? [queuedMessage] : [])
  ]
  const items: AgentJournalRenderItem[] = bodies.map((body, sequence) => ({
    itemId: sequence === 0 ? turnId : sequence === 1 ? `${turnId}-ask` : `${turnId}-${sequence}`,
    revision: 1,
    sequence,
    observedAt: AT + sequence,
    body
  }))
  return { items, openerIds: new Map<string, string>() }
}

/** A turn the provider resumed on its own: its row names itself as its opener, and no message opens it. */
function resumedJournal(
  sessionId: string,
  turnId: string,
  reply: string,
  before = journal('t0', '')
) {
  const rowId = claudeProviderResumedTurnTimingAnchor(sessionId, turnId)
  const base = before.items.length
  const bodies: AgentJournalItemBody[] = [
    { kind: 'turn', state: 'completed', turnId, userItemId: rowId, requestedAt: AT + base },
    { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: reply }] }
  ]
  const items: AgentJournalRenderItem[] = bodies.map((body, index) => ({
    itemId: index === 0 ? rowId : `${turnId}-${index}`,
    revision: 1,
    sequence: base + index,
    observedAt: AT + base + index,
    body
  }))
  return { items: [...before.items, ...items], openerIds: new Map<string, string>() }
}

/** The orchestration database as the check uses it: the mail it holds survives a restart. */
function mailbox() {
  const held = new Map<string, unknown>()
  const insertMessage = vi.fn((message: { id: string; body: string; from: string; to: string }) => {
    held.set(message.id, message)
  })
  return { insertMessage, getMessageById: (id: string) => held.get(id) ?? null }
}

function harness(agent: string, db = mailbox()) {
  const store = BotItemsStore.open(':memory:')
  // The store reads the check makes, async as a host's remote store is.
  const remote = {
    list: async (...args: Parameters<BotItemsStore['list']>) => store.list(...args),
    eventsBefore: async (...args: Parameters<BotItemsStore['eventsBefore']>) =>
      store.eventsBefore(...args)
  }
  const { insertMessage } = db
  const notifyMessageArrived = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only these runtime fields.
  const runtime = {
    bots: { enabled: () => true, list: () => [{ id: 'scout', name: 'Scout', agent }] },
    botItems: {
      openedStore: () => remote,
      chatRootOf: (sessionId: string) => sessionId,
      views: async (records: BotItemRecord[]) =>
        records.map((record) => ({ ...record, links: [], chat: { id: record.chatId } }))
    },
    getOrchestrationDb: () => db,
    notifyMessageArrived
  } as unknown as Parameters<typeof selfCheckBotTurn>[0]
  const check = (sessionId: string, turnId: string, rows: ReturnType<typeof journal>) =>
    selfCheckBotTurn(runtime, { sessionId, turnId, botId: 'scout', journal: rows })
  return { store, runtime, check, insertMessage, notifyMessageArrived }
}

describe('the follow-up turn', () => {
  it.each(['antigravity', 'codex', 'claude'])(
    'tells a %s bot what it asked in chat alone, never to start it, once per reply',
    async (agent) => {
      const { store, check, insertMessage, notifyMessageArrived } = harness(agent)
      try {
        const chat = `home-${agent}`
        const rows = journal('t1', zh.runtimeOffer)
        expect(await check(chat, 't1', rows)).toBe(true)
        expect(insertMessage).toHaveBeenCalledTimes(1)
        const mail = insertMessage.mock.calls[0]![0]
        expect(mail).toMatchObject({
          from: BOT_ITEM_MAIL_SENDER,
          to: `knotport_session_id:${chat}`
        })
        expect(mail.id.startsWith(BOT_TURN_FOLLOW_UP_MAIL_PREFIX)).toBe(true)
        expect(mail.body).toContain('in chat only: no Needs you item asks it')
        expect(mail.body).not.toMatch(/start it now|reversible local work/i)
        expect(notifyMessageArrived).toHaveBeenCalledWith(`knotport_session_id:${chat}`, 'status')
        // The same reply read again is not followed up twice.
        expect(await check(chat, 't1', rows)).toBe(false)
        // Knotport can't tell leave to start from a decision, so the owner's next turn hears of it too.
        expect(botUnansweredQuestionNote(chat, [])?.text).toContain('no item asks it')
      } finally {
        store.dispose()
      }
    }
  )

  it('leaves alone the follow-up turn itself, automation runs and a turn with another queued', async () => {
    const { store, check, insertMessage } = harness('antigravity')
    try {
      const reply = 'Want me to start on the fix?'
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only the mail notice's message ids.
      const followUp = {
        from: {
          orchestration: {
            message: 'mail-notice',
            messages: [{ messageId: `${BOT_TURN_FOLLOW_UP_MAIL_PREFIX}abc` }]
          }
        }
      } as unknown as Opener
      expect(await check('a', 'f1', journal('f1', reply, followUp))).toBe(false)
      expect(await check('b', 'r1', journal('r1', reply, { origin: 'automation-run' }))).toBe(false)
      expect(await check('c', 'q1', journal('q1', reply, {}, true))).toBe(false)
      expect(insertMessage).not.toHaveBeenCalled()
    } finally {
      store.dispose()
    }
  })

  it('keeps a decision asked in chat alone for the next owner turn until an item asks it', async () => {
    const { store, check, insertMessage } = harness('claude')
    try {
      expect(await check('plan', 'p1', journal('p1', zh.runtimeDecision))).toBe(true)
      expect(insertMessage.mock.calls[0]![0].body).toContain('--status needs-you --intent decision')
      expect(botUnansweredQuestionNote('plan', [])?.text).toContain(zh.decisionQuote)
      const needsYou = (title: string): BotNeedsYouItem[] => {
        const { uid } = store.add(
          {
            ownerBotId: 'scout',
            chatId: 'plan',
            source: { kind: 'home', title: null },
            title,
            status: 'working',
            links: []
          },
          owner,
          AT
        )
        const { number } = store.get(uid)!
        return [{ number, key: uid, chatId: 'plan', line: `#${number} "${title}"` }]
      }
      // An unrelated Needs you item, however new, asks nothing of it.
      expect(botUnansweredQuestionNote('plan', needsYou(zh.runtimeUnrelatedItem))?.text).toContain(
        zh.decisionQuote
      )
      // An item asking the same question does, and the note is dropped.
      expect(botUnansweredQuestionNote('plan', needsYou(zh.runtimeDecisionItem))).toBeNull()
      expect(botUnansweredQuestionNote('plan', [])).toBeNull()
    } finally {
      store.dispose()
    }
  })

  it('stays quiet when the reply asks nothing and no item is left unattended', async () => {
    const { store, check, insertMessage } = harness('antigravity')
    try {
      expect(
        await check(
          'done',
          'd1',
          journal('d1', 'Fixed and verified; the upload retries now back off.')
        )
      ).toBe(false)
      expect(insertMessage).not.toHaveBeenCalled()
    } finally {
      store.dispose()
    }
  })

  it('checks a turn the provider resumed on its own in an owner chat, once', async () => {
    const { store, check, insertMessage } = harness('claude')
    try {
      const rows = resumedJournal(
        'bg',
        'bg1',
        'The background build finished. Should I fix the lint errors it found?'
      )
      expect(await check('bg', 'bg1', rows)).toBe(true)
      expect(insertMessage).toHaveBeenCalledTimes(1)
      expect(insertMessage.mock.calls[0]![0].body).toContain(
        '"Should I fix the lint errors it found?" in chat only'
      )
      expect(await check('bg', 'bg1', rows)).toBe(false)
      expect(insertMessage).toHaveBeenCalledTimes(1)
    } finally {
      store.dispose()
    }
  })

  it('leaves alone a resumed turn that continues an automation run', async () => {
    const { store, check, insertMessage } = harness('claude')
    try {
      const run = journal('r1', 'Run started.', { origin: 'automation-run' })
      expect(await check('auto', 'r1', run)).toBe(false)
      const rows = resumedJournal('auto', 'bg2', 'Want me to start on the fix?', run)
      expect(await check('auto', 'bg2', rows)).toBe(false)
      expect(insertMessage).not.toHaveBeenCalled()
    } finally {
      store.dispose()
    }
  })

  it('sends one follow-up for one reply read twice at once, and none after a restart', async () => {
    const db = mailbox()
    const { store, runtime, check, insertMessage } = harness('codex', db)
    try {
      const rows = journal('c1', 'Want me to start on the fix?')
      expect(await Promise.all([check('twice', 'c1', rows), check('twice', 'c1', rows)])).toEqual([
        true,
        false
      ])
      expect(insertMessage).toHaveBeenCalledTimes(1)
      // A fresh module, as after a restart: the sent mail is found by its id.
      vi.resetModules()
      const fresh = await import('./bot-turn-self-check-runtime')
      expect(
        await fresh.selfCheckBotTurn(runtime, {
          sessionId: 'twice',
          turnId: 'c1',
          botId: 'scout',
          journal: rows
        })
      ).toBe(false)
      expect(insertMessage).toHaveBeenCalledTimes(1)
    } finally {
      store.dispose()
    }
  })

  it('lets a failed send be tried again', async () => {
    const db = mailbox()
    const { store, check, insertMessage } = harness('codex', db)
    try {
      insertMessage.mockImplementationOnce(() => {
        throw new Error('database is locked')
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const rows = journal('e1', 'Want me to start on the fix?')
      expect(await check('retry', 'e1', rows)).toBe(false)
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
      expect(await check('retry', 'e1', rows)).toBe(true)
      expect(insertMessage).toHaveBeenCalledTimes(2)
    } finally {
      store.dispose()
    }
  })
})
