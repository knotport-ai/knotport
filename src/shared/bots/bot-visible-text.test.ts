import { describe, expect, it } from 'vitest'
import { isInternalJournalMessage, visibleBotReplyText, visibleBotText } from './bot-visible-text'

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

describe('visibleBotReplyText', () => {
  it.each([
    'Worker finished and sent worker_done (status); tests pass.',
    'The (escalation) carried a verdictPath from structworker_12.',
    'item-mail rows keep `knotport:items` and a [Payload: {}] line.',
    'A bot answers NO_REPLY to stay silent.',
    '--- from: the docs, quoted\nThe rest of the answer.'
  ])('keeps the prose of %j', (reply) => {
    expect(visibleBotReplyText(reply)).toBe(reply)
    expect(isInternalJournalMessage({ role: 'assistant' }, reply)).toBe(false)
  })

  it.each([
    [
      'a closed banner',
      '\u2500\u2500\u2500\u2500 From: A (a) (status) \u2500\u2500\u2500\u2500\nDone'
    ],
    ['a banner and payload', '---- From: worker\n[Payload: {}]'],
    ['a batch', '[Knotport: 2 messages, oldest first.]\n\n---- From: worker\nSubject: Done'],
    ['a quiet marker', '**NO_REPLY**'],
    ['repeated quiet markers', 'NO_REPLY\n\nNO_REPLY']
  ])('hides %s', (_, reply) => {
    expect(visibleBotReplyText(reply)).toBe('')
    expect(isInternalJournalMessage({ role: 'assistant' }, reply)).toBe(true)
  })

  it('removes a trailing quiet marker and still matches user rows by their words', () => {
    expect(visibleBotReplyText('Report ready.\nNO_REPLY')).toBe('Report ready.')
    expect(isInternalJournalMessage({ role: 'user' }, 'Rejected worker_done')).toBe(true)
  })
})
