// An ask in chat is covered only by a Needs you item about the same thing, never by any recent one.
import { describe, expect, it } from 'vitest'
import lifecycleCases from '../i18n/locales/bot-item-lifecycle-cases-zh.json'
import { botOwnerAsksUncovered, type BotAskCoverItem } from './bot-owner-ask-coverage'
import { botOwnerAsksOf } from './bot-owner-ask-text'

const zh = lifecycleCases.botItemLifecycleCases
const phone: BotAskCoverItem = {
  number: 42,
  prNumbers: [],
  text: `${zh.mobileTitle} ${zh.mobileQuestion}`
}

describe('botOwnerAsksUncovered', () => {
  it('reports every choice of a decision list no Needs you item asks', () => {
    const uncovered = botOwnerAsksUncovered(botOwnerAsksOf(zh.replyDecisionList), [phone])
    expect(uncovered).toHaveLength(2)
    expect(uncovered[0]!.quote).toContain(zh.terminalQuoteFragment)
    expect(uncovered[1]!.quote).toContain(zh.mergeQuoteFragment)
  })

  it('reports the other asks when the turn put one of them on an item', () => {
    const uncovered = botOwnerAsksUncovered(botOwnerAsksOf(zh.replyAfterOneItem), [phone])
    expect(uncovered.map((ask) => ask.hashes)).toEqual([[], [77]])
    expect(uncovered[0]!.quote).toContain(zh.terminalQuoteFragment)
  })

  it('covers an ask by the pull request the item links or by its words', () => {
    const [merge] = botOwnerAsksOf('Merge #77 now?')
    expect(botOwnerAsksUncovered([merge!], [{ number: 7, prNumbers: [77], text: '' }])).toEqual([])
    const [terminal] = botOwnerAsksOf(zh.replyDecisionList)
    expect(
      botOwnerAsksUncovered([terminal!], [{ number: 8, prNumbers: [], text: zh.terminalTitle }])
    ).toEqual([])
    const [english] = botOwnerAsksOf('Should I fix the terminal render test on main?')
    expect(
      botOwnerAsksUncovered(
        [english!],
        [{ number: 9, prNumbers: [], text: 'Fix the terminal render test' }]
      )
    ).toEqual([])
  })

  it('covers an ask by the same term written across scripts, and never by one half of it', () => {
    const [ask] = botOwnerAsksOf(zh.ciConfigAsk)
    const ciConfig = {
      number: 43,
      prNumbers: [],
      text: `${zh.ciConfigTitle} ${zh.ciConfigQuestion}`
    }
    expect(botOwnerAsksUncovered([ask!], [ciConfig])).toEqual([])
    expect(botOwnerAsksUncovered([ask!], [phone])).toEqual([ask])
    expect(
      botOwnerAsksUncovered([ask!], [{ number: 44, prNumbers: [], text: zh.ciFailureTitle }])
    ).toEqual([ask])
    // Open beside the unrelated phone item, the CI item still covers it.
    expect(botOwnerAsksUncovered([ask!], [phone, ciConfig])).toEqual([])
  })

  it('never lets an unrelated item cover an ask', () => {
    const asks = botOwnerAsksOf('Should I fix the terminal render test on main?')
    expect(
      botOwnerAsksUncovered(asks, [{ number: 5, prNumbers: [], text: 'Pick a release date' }])
    ).toHaveLength(1)
  })
})
