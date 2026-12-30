// What a goal learns from its owner's answers, what it lets go of, the ways one starts, and what
// older apps and files make of all this.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import { GatewayRecordSchema } from '../../../shared/gateway/gateway-v1'
import type { GoalView } from '../../../shared/bots/bot-goal-views'
import type { GoalSuggestion } from '../../../shared/bots/bot-goals'
import { readGatewayBotItems } from '../../runtime/gateway/gateway-bot-item-source'
import SyncDatabase from '../../sqlite/sync-database'
import { BotItemsStore } from '../bot-items-store'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  checkFailed,
  promptFindings,
  proposesEach,
  pullOpened,
  slackSays
} from './goal-journey-host.test-fixture'

const API = 'acme/api'
const WEB = 'acme/web'
const checksOf = (repo: string) => ({
  title: `Watch ${repo}`,
  intent: 'Say when its build breaks.',
  probes: [{ adapter: 'github_poll', target: { repo, what: 'checks' } }]
})

let journey: Journey
beforeEach(() => {
  journey = openJourney()
})
afterEach(() => journey.close())

describe('less like this', () => {
  it('weakens the story at once, and that goal’s next runs are told why', async () => {
    const api = await journey.goal(checksOf(API))
    const web = await journey.goal(checksOf(WEB))
    journey.answerWith(proposesEach())
    await journey.at(on(8, 9))
    checkFailed(API, 'flaky', 'a'.repeat(40))
    await journey.until(on(8, 13))
    const [proposal] = await journey.presented()
    const [before] = journey.findings(api)
    await journey.respond(proposal!.id, 'less_like_this')
    expect(journey.findings(api)[0]!.weight).toBe(before!.weight / 2)
    expect(journey.badge()).toBe(0)
    // Until the bot next tidies its memory, only the answer itself is kept.
    const learned = (run = journey.runs().at(-1)!) =>
      run.text.split('\n').flatMap((line) => {
        const goal = line.startsWith('{"goal":') ? JSON.parse(line) : null
        return goal?.learned ? [{ title: goal.title, learned: goal.learned }] : []
      })
    expect(learned()).toEqual([])

    await journey.dream()
    const { active } = await journey.runtime.bots.memory.ensureReady(
      'bot-1',
      join(journey.root, 'bots', 'reviewer')
    )
    const kept = active.filter(({ kind }) => kind === 'preference')
    expect(kept).toMatchObject([{ scope: `goal:${api.id}` }])
    expect(kept[0]!.text).toContain(proposal!.title)

    await journey.at(on(9, 9))
    checkFailed(API, 'flaky', 'b'.repeat(40))
    checkFailed(WEB, 'build', 'c'.repeat(40))
    await journey.until(on(9, 10))
    expect(promptFindings(journey.runs().at(-1)!.text)).toHaveLength(2)
    expect(learned()).toEqual([{ title: api.title, learned: [kept[0]!.text] }])
    expect(web.id).not.toBe(api.id)
    // Written once: another night adds nothing.
    await journey.dream()
    expect(journey.goals.owedFeedback('bot-1')).toEqual([])
  })
})

describe('findings nobody repeats', () => {
  it('leave after a week when weak and two otherwise, unless a proposal rests on them', async () => {
    const goal = await journey.goal({
      title: 'Follow the release',
      intent: 'Say what it still needs.',
      probes: [
        { adapter: 'slack_cursor', target: { channel: 'C1' } },
        { adapter: 'github_poll', target: { repo: API, what: 'pulls' } }
      ]
    })
    journey.answerWith((run) => {
      const cited = promptFindings(run.text).filter(({ text }) => text.includes('cited'))
      return JSON.stringify({
        proposals: cited.map(({ finding, goals, text }) => ({
          goal: goals[0],
          title: text,
          why: 'It is open.',
          ask: 'Answer it',
          evidence: [finding]
        }))
      })
    })
    // Friday, after the last digest of the week.
    await journey.at(on(9, 14))
    // ast-grep-ignore: test-no-wall-clock -- the journey runs on fake timers of its own.
    const at = Date.now()
    slackSays('C1', { ref: 'm1', text: 'cited, open', at, author: 'Sam' })
    slackSays('C1', { ref: 'm2', text: 'cited, taken up', at, author: 'Sam' })
    slackSays('C1', { ref: 'm3', text: 'in passing', at, author: 'Sam' })
    pullOpened(API, 5, 'an ordinary change')
    await journey.at(on(9, 14, 10))
    await journey.at(on(12, 7, 30))
    await journey.at(on(12, 8))
    const live = () =>
      journey
        .findings(goal)
        .map(({ summary }) => summary.replace(/^.*: /, ''))
        .toSorted()
    const presented = await journey.presented()
    expect(presented).toHaveLength(2)
    expect(live()).toHaveLength(4)
    const taken = presented.find(({ title }) => title.includes('taken up'))
    await journey.respond(taken!.id, 'accept')

    // Eight days on: the weak one nobody cited is gone.
    await journey.at(on(17, 15))
    expect(live()).toEqual(['an ordinary change', 'cited, open', 'cited, taken up'])
    // Fifteen days on: the ordinary one too, and the one whose proposal nobody answered.
    await journey.at(on(24, 15))
    expect(live()).toEqual(['cited, taken up'])
    // Archived, not lost: what is raw still shows them.
    expect(journey.findings(goal, true)).toHaveLength(4)
  })
})

describe('a goal starts', () => {
  const suggestions = async () =>
    (await journey.call<{ suggestions: GoalSuggestion[] }>('bots.goals.list', { botId: 'bot-1' }))
      .suggestions
  const confirm = async (id: string) =>
    (
      await journey.call<{ goal: GoalView }>('bots.goals.confirm', {
        botId: 'bot-1',
        suggestionId: id
      })
    ).goal
  const items = {
    title: 'Unstick my items',
    intent: 'Say when one waits.',
    probes: [{ adapter: 'items' }]
  }
  const fromChat = (method: string, goal: Record<string, unknown>) =>
    journey.call<{ suggestion: { id: string } }>(
      method,
      { callerSessionId: 'home-bot-1', goal, preview: 'A note when one waits.' },
      { kind: 'local-cli' }
    )
  const starts = async (id: string, path: string) => {
    expect(journey.goals.goals('bot-1').filter(({ kind }) => kind === 'custom')).toEqual([])
    expect(await confirm(id)).toMatchObject({
      autonomy: 'observe',
      status: 'active',
      origin: { path, ref: id },
      now: { effective: 'observe', calibrating: true }
    })
    expect(journey.badge()).toBe(0)
  }

  it('from the owner’s words in chat', async () => {
    await starts((await fromChat('bots.goals.propose', items)).suggestion.id, 'chat')
  })

  it('from the shelf the bot fills', async () => {
    journey.answerWith(() => JSON.stringify({ goals: [{ ...items, preview: 'One note a day.' }] }))
    expect(await journey.call('bots.goals.refreshSuggestions', { botId: 'bot-1' })).toEqual({
      started: true
    })
    await journey.settle()
    const [shelved] = await suggestions()
    expect(shelved).toMatchObject({ origin: 'shelf', preview: 'One note a day.' })
    expect(journey.cards()).toEqual([])
    await starts(shelved!.id, 'suggestion')
    // The Home Chat keeps the receipt.
    expect(journey.cards()).toMatchObject([
      { body: { goalConfirm: { suggestionId: shelved!.id } } }
    ])
  })

  it('from something the bot saw repeat, offered once and never again when passed on', async () => {
    const { suggestion } = await fromChat('bots.goals.suggest', items)
    expect(journey.cards()).toMatchObject([
      { body: { goalSuggested: { suggestionId: suggestion.id } } }
    ])
    await expect(
      fromChat('bots.goals.suggest', { ...items, title: 'Something else' })
    ).rejects.toThrow()
    await starts(suggestion.id, 'pattern')

    await journey.at(on(8, 9))
    const other = await fromChat('bots.goals.suggest', { ...items, title: 'Something else' })
    await journey.call('bots.goals.dismissSuggestion', {
      botId: 'bot-1',
      suggestionId: other.suggestion.id
    })
    await journey.at(on(16, 9))
    await expect(
      fromChat('bots.goals.suggest', { ...items, title: 'Something else' })
    ).rejects.toThrow()
  })

  it('from a finished item, asked for in the bot’s chat like any other', async () => {
    const actor = { kind: 'bot', botId: 'bot-1', chatId: 'home-bot-1' } as const
    journey.items.add(
      {
        uid: 'done-1',
        ownerBotId: 'bot-1',
        chatId: actor.chatId,
        source: { kind: 'home', title: null },
        title: 'Update the docs after 2.0',
        status: 'planned',
        links: []
      },
      actor
    )
    journey.items.set('done-1', { selfClosing: true }, actor)
    journey.items.close('done-1', 'done', 'Docs updated.', actor)
    const goal = { ...items, title: 'Update the docs after each release' }
    await starts((await fromChat('bots.goals.propose', goal)).suggestion.id, 'chat')
    // The item it came from stays as it was, and is no news to the goal.
    await journey.until(on(0, 12))
    expect(journey.items.get('done-1')?.status).toBe('done')
    expect(journey.goals.pendingFindings('bot-1')).toEqual([])
  })
})

describe('what came before goals', () => {
  /** A decision as an app from before goals reads it: it knows no `proposal`. */
  const EarlierDecision = z.object({
    id: z.string(),
    summary: z.string(),
    occurredAt: z.number(),
    kind: z.literal('decision'),
    decisionType: z.enum(['approval', 'question', 'needsYou']),
    status: z.enum(['open', 'snoozed', 'resolved', 'expired', 'unavailable']),
    sourceRevision: z.string(),
    questions: z
      .array(z.object({ id: z.string(), summary: z.string(), choices: z.array(z.unknown()) }))
      .optional(),
    target: z.object({ kind: z.literal('botItem'), itemUid: z.string(), questionId: z.string() })
  })

  async function presentedOne() {
    await journey.goal(checksOf(API))
    journey.answerWith(proposesEach())
    await journey.at(on(8, 9))
    checkFailed(API, 'build', 'a'.repeat(40))
    await journey.until(on(8, 13))
    const [proposal] = await journey.presented()
    return proposal!
  }

  it('an earlier app shows the question without the proposal, and its answer counts', async () => {
    const proposal = await presentedOne()
    const { decisions, records } = await journey.phone()
    const earlier = EarlierDecision.parse(JSON.parse(JSON.stringify(decisions[0])))
    expect(earlier).not.toHaveProperty('proposal')
    expect(earlier).toMatchObject({ decisionType: 'needsYou', status: 'open' })
    // The other way round: a host from before goals sends none, and that still reads.
    const [record] = records
    if (record?.kind !== 'attention' || record.attention.kind !== 'decision') {
      throw new Error('no decision')
    }
    const { proposal: _proposal, ...attention } = record.attention
    expect(GatewayRecordSchema.parse({ ...record, attention })).toEqual({ ...record, attention })

    // It answers on the item, as it always has.
    const { itemUid: item, questionId } = earlier.target
    const answer = { botId: 'bot-1', item, questionId, text: 'Not now' }
    await journey.call('bots.items.owner.comment', answer)
    await journey.settle()
    expect(journey.goals.proposal(proposal.id)?.state).toBe('declined')
    expect(journey.badge()).toBe(0)
  })

  it('words of the owner’s own reach the bot from a phone and start nothing', async () => {
    const proposal = await presentedOne()
    const reply = async (text: string) => {
      const [open] = (await journey.phone()).decisions
      const { target } = EarlierDecision.parse(open)
      await journey.call(
        'bots.items.owner.comment',
        { botId: 'bot-1', item: target.itemUid, questionId: target.questionId, text },
        { kind: 'paired-device', deviceId: 'phone' },
        { pairedDeviceId: 'phone' }
      )
      await journey.settle()
    }
    await reply('No, leave the parser alone.')
    expect(journey.goals.proposal(proposal.id)?.state).toBe('presented')
    expect(journey.goals.owedFeedback('bot-1')).toEqual([])
    expect(journey.items.get(proposal.itemUid!)?.status).toBe('working')
    expect(journey.badge()).toBe(0)
    expect(
      journey.mail.flatMap(({ changes }) => changes.map(({ event }) => event.data.text))
    ).toContain('No, leave the parser alone.')
  })

  it('an existing items file keeps its shape, its rows and its readers', async () => {
    const actor = { kind: 'bot', botId: 'bot-1', chatId: 'home-bot-1' } as const
    journey.items.add(
      {
        uid: 'older-1',
        ownerBotId: 'bot-1',
        chatId: actor.chatId,
        source: { kind: 'home', title: null },
        title: 'An older item',
        status: 'planned',
        links: []
      },
      actor
    )
    const shape = () => {
      const db = new SyncDatabase(journey.paths.items)
      try {
        return {
          version: db.pragma('user_version', { simple: true }),
          meta: db.prepare('SELECT * FROM schema_meta ORDER BY key').all(),
          schema: db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all()
        }
      } finally {
        db.close()
      }
    }
    const before = { shape: shape(), item: journey.items.get('older-1') }
    const { itemUid } = await presentedOne()
    expect(shape()).toEqual(before.shape)
    expect(JSON.stringify(shape().schema)).not.toMatch(/goal|proposal/)
    expect(journey.items.get('older-1')).toEqual(before.item)

    // Without the goals file, the same item is an ordinary question.
    const nowhere = join(journey.root, 'no-goals.sqlite')
    // ast-grep-ignore: test-no-wall-clock -- the journey runs on fake timers of its own.
    const facts = await readGatewayBotItems(journey.paths.items, Date.now(), nowhere)
    expect(JSON.stringify(facts)).toContain(itemUid)
    expect(JSON.stringify(facts)).not.toContain('"proposal"')
    expect(existsSync(nowhere)).toBe(false)
    const reopened = BotItemsStore.open(journey.paths.items)
    expect(reopened.get(itemUid!)?.status).toBe('needs_you')
    reopened.dispose()
  })
})
