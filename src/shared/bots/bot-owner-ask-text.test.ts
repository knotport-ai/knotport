// What a bot's own words ask its owner, read from a reply or a delivery summary.
import { describe, expect, it } from 'vitest'
import lifecycleCases from '../i18n/locales/bot-item-lifecycle-cases-zh.json'
import { botOwnerAskOf, botOwnerAsksOf } from './bot-owner-ask-text'

const zh = lifecycleCases.botItemLifecycleCases

describe('botOwnerAskOf', () => {
  it.each([
    'I drafted three plans. Which one do you want: A, B or C?',
    zh.askChoice,
    'Preview is running at localhost:5173. Does it look right?',
    zh.askLook,
    'Local changes are done and not pushed. Please review the preview.',
    'Ready for your review.',
    'Waiting for your review before I push.',
    zh.reviewLocal,
    zh.reviewPreview,
    zh.reviewThenMerge,
    zh.reviewThenPush,
    zh.acceptance,
    zh.choiceAB,
    zh.askIssue,
    zh.askFixUnrelated,
    zh.askProductionConfig,
    zh.askReplyFix,
    'Say the word and I will send it.',
    'The unrelated test on main fails too. Should I fix it?',
    'Want me to start on the refactor?',
    'Want me to push the fix?',
    'Want me to delete your repository?',
    'Want me to update the production DNS records?',
    'Should I fix it by restarting the prod server?',
    'Want me to rewrite the git history on main?',
    'Do you want me to test the payment flow with the live card?'
  ])('reads an ask, and says nothing of whether the work is safe to start: %s', (text) => {
    expect(botOwnerAskOf(text)).toEqual({ quote: expect.any(String), items: [], hashes: [] })
  })

  it.each([
    ['statements', 'Fixed the flaky test and pushed nothing. All checks pass.'],
    ['fenced code', 'Ran it:\n```\nwhy does this fail?\n```\nIt passes now.'],
    ['inline code', 'The guard reads `shouldRetry ? wait() : fail()` and passes now.'],
    ['quoted lines', '> Should I fix it?\nYou asked that earlier; fixed it.'],
    ['a link target', 'The report is at [the docs](https://example.com/search?q=retry) now.'],
    ['a bare URL', 'Opened https://example.com/page?id=4 to check it.'],
    ['a research question', 'Research question: which method works best across data regimes?'],
    ['a rhetorical question', 'Why did it fail? The cache key skipped the platform.'],
    ['a polite closing', 'Done. Let me know if you have any questions.'],
    ['a Chinese research question', zh.researchQuestion],
    ['a Chinese polite closing', zh.politeClosing],
    ['nothing', null]
  ])('asks nothing in %s', (_case, text) => {
    expect(botOwnerAskOf(text)).toBeNull()
  })

  it('quotes the last asking sentence, one line', () => {
    expect(
      botOwnerAskOf('Two options here.\n\nShould I go with the smaller one? Either works.')?.quote
    ).toBe('Should I go with the smaller one?')
  })
})

describe('botOwnerAsksOf', () => {
  it('reads each choice of a decision list as an ask of its own, with the items it names', () => {
    const asks = botOwnerAsksOf(zh.replyDecisionList)
    expect(asks).toHaveLength(3)
    expect(asks[0]).toMatchObject({ items: [], hashes: [] })
    expect(asks[0]!.quote).toContain(zh.terminalQuoteFragment)
    expect(asks[1]).toMatchObject({ items: [42] })
    expect(asks[2]).toMatchObject({ hashes: [77] })
  })

  it('reads separate decision sentences apart', () => {
    const asks = botOwnerAsksOf(zh.replyAfterOneItem)
    expect(asks.map((ask) => ask.hashes)).toEqual([[42], [], [77]])
    expect(asks[1]!.quote).toContain(zh.terminalQuoteFragment)
  })

  it('reads an English list the same way', () => {
    const asks = botOwnerAsksOf(
      'All four runs failed on one test. Your call on these:\n\n1. Fix the terminal test first. Should I start?\n2. Push [the phone details](item:42)?\n3. Merge #77 now?'
    )
    expect(asks.map((ask) => [ask.items, ask.hashes])).toEqual([
      [[], []],
      [[42], []],
      [[], [77]]
    ])
  })
})
