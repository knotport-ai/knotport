// The post-turn self-check across the kinds of work a bot does, PR or not: a plan or research turn that
// asks for a choice, a local preview awaiting a look, an open PR delivery, and waits on the outside world.
import { describe, expect, it } from 'vitest'
import { BOT_QUIET_MARKER } from '../../shared/bot-quiet-result'
import type { BotItemLinkView } from '../../shared/bots/bot-items'
import lifecycleCases from '../../shared/i18n/locales/bot-item-lifecycle-cases-zh.json'
import {
  botTurnSelfCheckNote,
  botTurnUncoveredAsks,
  type BotTurnSelfCheckItem
} from './bot-turn-self-check'

const zh = lifecycleCases.botItemLifecycleCases
const STARTED = 1_000_000
const CHAT = 'home'

function item(
  number: number,
  status: BotTurnSelfCheckItem['status'],
  extra: Partial<BotTurnSelfCheckItem> = {}
): BotTurnSelfCheckItem {
  return {
    number,
    status,
    links: [],
    lastActivityAt: STARTED - 60_000,
    closedAt: null,
    chatId: CHAT,
    ...extra
  }
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only kind, state and active.
const worker = (state: string) => ({ kind: 'dispatch', ref: 'ctx_1', state }) as BotItemLinkView
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only kind and active.
const wake = (active: boolean) => ({ kind: 'automation', ref: 'a1', active }) as BotItemLinkView

const check = (reply: string | null, items: BotTurnSelfCheckItem[] = []) =>
  botTurnSelfCheckNote({ chatId: CHAT, turnStartedAt: STARTED, reply, items })

describe('plan or research, no PR', () => {
  it('sends a choice asked in chat alone to an item as Needs you', () => {
    const note = check(zh.selfCheckDecision, [item(4, 'working', { links: [worker('working')] })])
    expect(note).toContain(zh.decisionQuote)
    expect(note).toContain('--status needs-you --intent decision')
    expect(note).toContain(BOT_QUIET_MARKER)
  })

  it('stays quiet once the turn put the question on an item about it', () => {
    const asked = item(4, 'needs_you', {
      lastActivityAt: STARTED + 1,
      title: 'Pick the storage plan',
      question: 'Which storage plan: A, B or C?'
    })
    expect(check('Which storage plan do you want: A, B or C?', [asked])).toBeNull()
    // An older Needs you named in the reply covers it too.
    expect(check('Item 7 still needs your pick: A or B?', [item(7, 'needs_you')])).toBeNull()
  })

  it('never counts an unrelated Needs you item touched this turn as asking it', () => {
    const other = item(4, 'needs_you', { lastActivityAt: STARTED + 1, title: 'Release date' })
    expect(check('Which storage plan do you want: A, B or C?', [other])).toContain(
      'Which storage plan do you want: A, B or C?'
    )
  })
})

describe('a reply asking several things at once', () => {
  const phone = item(42, 'needs_you', {
    lastActivityAt: STARTED + 1,
    title: zh.mobileTitle,
    question: zh.mobileQuestion
  })

  it('names every choice of a decision list no item asks', () => {
    const asks = botTurnUncoveredAsks({
      chatId: CHAT,
      turnStartedAt: STARTED,
      reply: zh.replyDecisionList,
      items: [phone]
    })
    expect(asks.map((ask) => ask.hashes)).toEqual([[], [77]])
    expect(asks[0]!.quote).toContain(zh.terminalQuoteFragment)
    const note = check(zh.replyDecisionList, [phone])
    expect(note).toContain(zh.terminalQuoteFragment)
    expect(note).toContain(zh.mergeQuoteFragment)
  })

  it('names the asks left after the turn put one of them on an item', () => {
    const asks = botTurnUncoveredAsks({
      chatId: CHAT,
      turnStartedAt: STARTED,
      reply: zh.replyAfterOneItem,
      items: [phone]
    })
    expect(asks).toHaveLength(2)
    expect(asks[0]!.quote).toContain(zh.terminalQuoteFragment)
    expect(asks[1]!.hashes).toEqual([77])
    expect(check(zh.replyAfterOneItem, [phone])).toContain(zh.mergeQuoteFragment)
  })
})

describe('local preview awaiting review, no PR', () => {
  it('asks to put the look on an item and flags an In progress item nothing runs for', () => {
    const note = check('The preview runs at localhost:5173. Does the spacing look right?', [
      item(5, 'working')
    ])
    expect(note).toContain('"Does the spacing look right?" in chat only')
    expect(note).toContain('Item 5 is In progress with nothing running')
  })
})

describe('open PR delivery', () => {
  it('flags a close this turn whose summary names a PR the item does not link', () => {
    const closed = item(6, 'done', {
      closedAt: STARTED + 10,
      closingText: 'Opened https://github.com/acme/app/pull/12 for review.'
    })
    expect(check('Done.', [closed])).toContain('names acme/app#12, which it doesn')
    // Linked, the close stands.
    const linked = {
      ...closed,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only kind and ref.
      links: [{ kind: 'pr', ref: 'acme/app#12' } as BotItemLinkView]
    }
    expect(check('Done.', [linked])).toBeNull()
  })

  it('flags a close this turn whose summary still asks the owner', () => {
    const closed = item(8, 'done', {
      closedAt: STARTED + 10,
      closingText: 'PR is green. Should I merge it?'
    })
    expect(check('Done.', [closed])).toContain('reopen it as Needs you with that question')
  })
})

describe('waits on the outside world', () => {
  it('flags a Waiting item nothing will wake, and not one a wait or worker will', () => {
    expect(check(null, [item(9, 'waiting')])).toContain(
      'Item 9 is Waiting with nothing set to wake you'
    )
    expect(check(null, [item(9, 'waiting', { links: [wake(true)] })])).toBeNull()
    expect(check(null, [item(9, 'waiting', { links: [worker('working')] })])).toBeNull()
    expect(check(null, [item(9, 'waiting', { links: [wake(false)] })])).not.toBeNull()
  })

  it("leaves another chat's items alone unless this turn touched them", () => {
    expect(check(null, [item(10, 'waiting', { chatId: 'other' })])).toBeNull()
    expect(
      check(null, [item(10, 'waiting', { chatId: 'other', lastActivityAt: STARTED + 5 })])
    ).toContain('Item 10')
  })
})

/** Words that would have a bot start work the host never saw its owner allow. */
const START_NOW =
  /start (?:it|them|the work|this|working) now|start now|reversible local work|ask only before pushing/i

describe('an item in progress with nothing running', () => {
  const idle = item(5, 'working')

  it('says only that nothing runs, and that work without approval waits in Needs you', () => {
    const note = check('The new load balancer is up.', [idle])
    expect(note).toContain(
      'Item 5 is In progress with nothing running. Judge the next step by your'
    )
    expect(note).toContain('leave the work alone, put it in Needs you with that question and wait')
    expect(note).not.toMatch(START_NOW)
  })

  it('never says to start it beside the question about the same production change', () => {
    const note = check('Want me to update the production DNS records?', [idle])
    expect(note).toContain('You asked your owner "Want me to update the production DNS records?"')
    expect(note).toContain('is not yours to start')
    expect(note).toContain('Item 5 is In progress with nothing running.')
    expect(note).not.toMatch(START_NOW)
  })

  it('says the same of several items at once', () => {
    const note = check('Both are planned.', [idle, item(6, 'working')])
    expect(note).toContain('Items 5, 6 are In progress with nothing running.')
    expect(note).not.toMatch(START_NOW)
  })
})

describe('an offer to do work, asked in chat alone', () => {
  it.each([
    'Want me to update the production DNS records?',
    'Should I fix it by restarting the prod server?',
    'Want me to rewrite the git history on main?',
    'Do you want me to test the payment flow with the live card?',
    'Want me to delete your repository?',
    'An unrelated test on main fails too. Should I fix it?',
    'Say the word and I will send it.',
    zh.askProductionConfig,
    zh.askReplyFix,
    zh.askFixUnrelated,
    zh.askIssue
  ])('states the ask and leaves the judgement to the bot, never telling it to start: %s', (ask) => {
    const note = check(ask)
    expect(note).toContain('in chat only: no Needs you item asks it. Judge it by your own rules')
    expect(note).toContain('is not yours to start')
    expect(note).toContain('--status needs-you --intent decision')
    expect(note).not.toMatch(START_NOW)
  })

  it('leaves each of several asks to the bot the same way', () => {
    const note = check('Want me to update the production DNS records? Should I fix the flaky test?')
    expect(note).toContain('You asked your owner 2 things in chat that no Needs you item asks')
    expect(note).toContain('Judge each on its own, by your own rules')
    expect(note).not.toMatch(START_NOW)
  })

  it('says nothing after a turn that left nothing behind', () => {
    expect(check('Fixed the unrelated test on main too; both pass now.')).toBeNull()
  })
})
