import { describe, expect, it } from 'vitest'
import { visibleBotText } from './bot-visible-text'

describe('visibleBotText', () => {
  it.each([
    ['box-drawing light', '\u2500'],
    ['box-drawing heavy', '\u2501'],
    ['em dash', '\u2014'],
    ['equals', '='],
    ['hyphen', '-']
  ])('hides mail flattened behind a %s rule', (_, rule) => {
    expect(visibleBotText(`${rule.repeat(3)} from: worker\nAll checks pass.`)).toBe('')
  })

  it('keeps a reply that only uses the same punctuation', () => {
    const reply = 'A note \u2014 from: the docs \u2500 stays visible.'
    expect(visibleBotText(reply)).toBe(reply)
  })
})
