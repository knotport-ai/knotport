// What a bot's own words ask its owner, read from a reply or a delivery summary.
import { describe, expect, it } from 'vitest'
import lifecycleCases from '../i18n/locales/bot-item-lifecycle-cases-zh.json'
import { botOwnerAskOf, botOwnerAsksOf, botTextSaysPushed } from './bot-owner-ask-text'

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
    'Want me to delete your repository?'
  ])('reads a decision, a review or a gated offer as an ask, never a start: %s', (text) => {
    expect(botOwnerAskOf(text)).toMatchObject({ startPermission: false })
  })

  it.each([
    'The unrelated test on main fails too. Should I fix it?',
    zh.askFixUnrelated,
    zh.askReplyFix,
    'Want me to start on the refactor?',
    'Should I fix it locally and show you before pushing?'
  ])('reads leave to start reversible local work as start permission: %s', (text) => {
    expect(botOwnerAskOf(text)).toMatchObject({ startPermission: true })
  })

  it.each([
    'Want me to push the fix?',
    'Want me to merge it?',
    'Should I deploy it now?',
    'Want me to email the vendor?',
    'Want me to open a PR for it?',
    'Want me to reset --hard to main?',
    'Want me to take care of it?'
  ])('never offers a gated or unnamed step as reversible local work: %s', (text) => {
    expect(botOwnerAskOf(text)).toMatchObject({ startPermission: false })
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
    expect(asks[0]).toMatchObject({ startPermission: true, items: [], hashes: [] })
    expect(asks[0]!.quote).toContain(zh.terminalQuoteFragment)
    expect(asks[1]).toMatchObject({ startPermission: false, items: [42] })
    expect(asks[2]).toMatchObject({ startPermission: false, hashes: [77] })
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
    expect(asks.map((ask) => [ask.startPermission, ask.items, ask.hashes])).toEqual([
      [true, [], []],
      [false, [42], []],
      [false, [], [77]]
    ])
  })
})

describe('botTextSaysPushed', () => {
  it.each([
    'Fixed and pushed to fix/upload-retry.',
    'PR #79 is open.',
    zh.pushedTo,
    zh.prOpened,
    zh.mobileDelivery
  ])('reads a push: %s', (text) => {
    expect(botTextSaysPushed(text)).toBe(true)
  })

  it.each([
    'Plan written; nothing to push.',
    'Local changes only, not pushed.',
    'I have never pushed this branch.',
    "I haven't pushed it yet.",
    'The branch is unpushed.',
    'If pushed, CI runs the full suite.',
    'Once pushed, the preview updates.',
    'Run `git push` when you are ready.',
    zh.reviewLocal,
    zh.notPushedRemote,
    zh.notPushedShort,
    zh.reviewThenPush
  ])('reads no push in a denial, a plan or an example: %s', (text) => {
    expect(botTextSaysPushed(text)).toBe(false)
  })
})
