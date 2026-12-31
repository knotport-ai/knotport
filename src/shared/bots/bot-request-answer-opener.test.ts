import { expect, it } from 'vitest'
import { botRequestAnswerOpener } from './bot-request-answer-opener'

const WAITING = { answer: null, mailIds: [] }
const reply = (answerId: string | undefined, answer: string, mailIds = ['mail']) => ({
  answer,
  answerId,
  mailIds
})

it('opens on an answer this window waited for, and not on one it first read answered', () => {
  const opens = botRequestAnswerOpener()
  expect(opens('waited', WAITING)).toBe(false)
  expect(opens('waited', reply('a', 'Done.'))).toBe(true)
  expect(opens('old', reply('b', 'Done.'))).toBe(false)
  expect(opens('old', reply('b', 'Done.'))).toBe(false)
})

it.each([
  { host: 'names its mail', accepted: 'a', result: 'b', words: 'On it.' },
  { host: 'does not', accepted: undefined, result: undefined, words: 'Done.' }
])('opens on the result of an acceptance read first, from a host that $host', (told) => {
  const opens = botRequestAnswerOpener()
  expect(opens('ask', reply(told.accepted, 'On it.'))).toBe(false)
  // A result can say the same words as its acceptance.
  expect(opens('ask', reply(told.result, told.words))).toBe(true)
})

it('stays folded where the chat draws the reply mail itself', () => {
  const opens = botRequestAnswerOpener()
  opens('ask', WAITING)
  expect(opens('ask', reply('a', 'On it.', []))).toBe(false)
  expect(opens('ask', reply('b', 'Done.', []))).toBe(false)
})
