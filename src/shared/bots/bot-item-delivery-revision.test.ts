import { describe, expect, it } from 'vitest'
import {
  botItemDeliveryRevisionMarkOf,
  botItemRevisionRefusalWords,
  inferBotItemDeliveryMaturity,
  isBotItemDeliveryBranch,
  latestBotItemDeliveryRevision,
  parseBotItemDeliveryMaturity,
  type BotItemDeliveryRevision
} from './bot-item-delivery-revision'
import {
  botItemDeliveryDecisionWords,
  botItemDeliveryMarkText,
  botItemDeliveryOutcomeName
} from './bot-item-delivery-words'

// What a delivery's revision records and how it reads: the stored mark, maturity read from PRs, branch
// names a delivery may carry, the refusal line the gate gives the bot, and the words people see.

/** English fallbacks with values filled in, as the i18n layer does. */
const t = (_key: string, fallback: string, values?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))

const revision = (fields: Partial<BotItemDeliveryRevision>): BotItemDeliveryRevision => ({
  rev: 1,
  deliveryId: 'e4',
  deliveredAt: 1_000,
  outcome: 'pending',
  ...fields
})

describe('the stored revision', () => {
  it('reads a delivery’s mark, keeping only what it can trust', () => {
    expect(
      botItemDeliveryRevisionMarkOf({
        revision: { rev: 2, maturity: 'pushed', commit: 'ABCDEF1', branch: 'fix/flaky' }
      })
    ).toEqual({ rev: 2, maturity: 'pushed', commit: 'ABCDEF1', branch: 'fix/flaky' })
    expect(
      botItemDeliveryRevisionMarkOf({
        revision: { rev: 3, maturity: 'shipped', commit: 'nope', branch: '-x' }
      })
    ).toEqual({ rev: 3 })
    // Deliveries from before revisions, and marks without a usable number.
    expect(botItemDeliveryRevisionMarkOf({ ask: { delivery: true } })).toBeNull()
    expect(botItemDeliveryRevisionMarkOf({ revision: { rev: 0 } })).toBeNull()
    expect(botItemDeliveryRevisionMarkOf({ revision: { rev: 1.5 } })).toBeNull()
    expect(botItemDeliveryRevisionMarkOf({ revision: [1] })).toBeNull()
  })

  it('takes the five maturities and branch names git would take', () => {
    expect(parseBotItemDeliveryMaturity('pr-open')).toBe('pr-open')
    expect(parseBotItemDeliveryMaturity('PR-OPEN')).toBeNull()
    for (const name of ['main', 'fix/flaky-test', 'release/2026.12', 'user@feature']) {
      expect(isBotItemDeliveryBranch(name)).toBe(true)
    }
    for (const name of [
      '',
      'has space',
      '-flag',
      'a..b',
      'a~1',
      'a^',
      'a:b',
      'a?',
      'a*',
      'a[',
      'a\\b',
      'tab\there',
      'x'.repeat(201)
    ]) {
      expect(isBotItemDeliveryBranch(name)).toBe(false)
    }
  })

  it('reads maturity from linked PRs: any open one is pr-open, else merged ones are merged', () => {
    expect(inferBotItemDeliveryMaturity(['merged', 'draft'])).toBe('pr-open')
    expect(inferBotItemDeliveryMaturity(['closed', 'merged'])).toBe('merged')
    expect(inferBotItemDeliveryMaturity(['closed'])).toBeNull()
    expect(inferBotItemDeliveryMaturity([])).toBeNull()
  })
})

describe('the refusal line', () => {
  it('names the newest revision and what the bot does next', () => {
    expect(botItemRevisionRefusalWords([])).toBeNull()
    expect(botItemRevisionRefusalWords([revision({})])).toBe(
      'Delivery v1 (e4) waits on their acceptance; their Accept closes the item.'
    )
    expect(
      botItemRevisionRefusalWords([
        revision({ outcome: 'changes-requested', decision: 'request_changes' })
      ])
    ).toBe('They sent delivery v1 (e4) back: make the changes, then deliver v2.')
    expect(
      botItemRevisionRefusalWords([
        revision({ outcome: 'superseded', decision: 'accept', supersededAt: 3_000 })
      ])
    ).toBe(
      'They accepted delivery v1 (e4), but new work came after it, so that acceptance no longer closes the item: deliver v2 for a fresh one.'
    )
    expect(
      botItemRevisionRefusalWords([revision({ outcome: 'superseded', supersededAt: 3_000 })])
    ).toBe('Delivery v1 (e4) was overtaken before they decided: deliver v2.')
    const ledger = [revision({ outcome: 'superseded' }), revision({ rev: 2, deliveryId: 'e9' })]
    expect(latestBotItemDeliveryRevision(ledger)).toMatchObject({ rev: 2 })
    expect(latestBotItemDeliveryRevision(undefined)).toBeNull()
  })
})

describe('the words people see', () => {
  it('marks a delivery quietly: maturity, then revision', () => {
    expect(botItemDeliveryMarkText({ rev: 2, maturity: 'local-only' }, t)).toBe('Local only · v2')
    expect(botItemDeliveryMarkText({ rev: 3, maturity: 'pr-open' }, t)).toBe('PR open · v3')
    expect(botItemDeliveryMarkText({ rev: 1, maturity: 'none' }, t)).toBe('v1')
    expect(botItemDeliveryMarkText({ rev: 1 }, t)).toBe('v1')
  })

  it('names where a revision stands, and an own-words answer as answered', () => {
    expect(botItemDeliveryOutcomeName({ outcome: 'pending' }, t)).toBe('Waiting for you')
    expect(
      botItemDeliveryOutcomeName({ outcome: 'changes-requested', decision: 'request_changes' }, t)
    ).toBe('Changes requested')
    expect(
      botItemDeliveryOutcomeName({ outcome: 'changes-requested', decision: 'answer' }, t)
    ).toBe('Answered')
    expect(botItemDeliveryOutcomeName({ outcome: 'superseded', decision: 'accept' }, t)).toBe(
      'Superseded'
    )
  })

  it('words the owner’s move on a revision, and on a delivery from before revisions', () => {
    expect(botItemDeliveryDecisionWords({ to: 'done', cause: 'accept', rev: 2 }, t)).toBe(
      'accepted v2 and marked it done'
    )
    expect(botItemDeliveryDecisionWords({ to: 'done', cause: 'accept' }, t)).toBe(
      'accepted this and marked it done'
    )
    expect(
      botItemDeliveryDecisionWords({ to: 'working', effect: 'request_changes', rev: 1 }, t)
    ).toBe('requested changes on v1')
    expect(botItemDeliveryDecisionWords({ to: 'working', effect: 'request_changes' }, t)).toBe(
      'requested changes'
    )
    expect(botItemDeliveryDecisionWords({ to: 'done', rev: 'two' }, t)).toBeNull()
  })

  it('words a dismissal apart from an acceptance, for a delivery and for a question', () => {
    expect(botItemDeliveryOutcomeName({ outcome: 'dismissed' }, t)).toBe('Dismissed')
    expect(botItemDeliveryDecisionWords({ to: 'done', cause: 'dismissed', rev: 2 }, t)).toBe(
      'dismissed v2 and closed it'
    )
    expect(botItemDeliveryDecisionWords({ to: 'done', cause: 'dismissed' }, t)).toBe(
      'dismissed this and closed it'
    )
    expect(
      botItemDeliveryDecisionWords({ to: 'working', cause: 'dismissed', question: 'e1' }, t)
    ).toBe('dismissed the question')
  })
})
