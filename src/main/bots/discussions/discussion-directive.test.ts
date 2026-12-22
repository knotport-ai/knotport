import { describe, expect, it } from 'vitest'
import {
  discussionPlainText,
  parseDiscussionDirective,
  truncateAtSentence
} from './discussion-directive'

describe('parseDiscussionDirective', () => {
  it.each([
    [
      '<discussion_reply final="false">Hello</discussion_reply>',
      { kind: 'reply', text: 'Hello', final: false, needsApproval: false }
    ],
    [
      'Thinking out loud.\n<discussion_reply final="true">\nAgreed.\n</discussion_reply>\nDone.',
      { kind: 'reply', text: 'Agreed.', final: true, needsApproval: false }
    ],
    [
      '<discussion_reply final="true" approval="required">Pay by Friday.</discussion_reply>',
      { kind: 'reply', text: 'Pay by Friday.', final: true, needsApproval: true }
    ],
    [
      '<discussion_reply>Hi</discussion_reply>',
      { kind: 'reply', text: 'Hi', final: false, needsApproval: false }
    ],
    [
      '<discussion_consult to="Data Bot">What is the size?</discussion_consult>',
      { kind: 'consult', to: 'Data Bot', question: 'What is the size?' }
    ],
    [
      '<discussion_ask_owner>May I say Friday?</discussion_ask_owner>',
      { kind: 'ask_owner', question: 'May I say Friday?' }
    ],
    [
      '<discussion_reply final="false">Use a < b, and <b>bold</b>.</discussion_reply>',
      { kind: 'reply', text: 'Use a < b, and <b>bold</b>.', final: false, needsApproval: false }
    ]
  ])('reads %s', (response, expected) => {
    expect(parseDiscussionDirective(response)).toEqual(expected)
  })

  it.each([
    ['no block', 'Just text.'],
    ['empty input', ''],
    ['an empty block', '<discussion_reply final="false">  </discussion_reply>'],
    [
      'two blocks',
      '<discussion_reply>a</discussion_reply><discussion_consult to="B">b</discussion_consult>'
    ],
    ['a duplicated block', '<discussion_reply>a</discussion_reply>'.repeat(2)],
    [
      'a nested block',
      '<discussion_reply>a <discussion_consult to="B">q</discussion_consult></discussion_reply>'
    ],
    ['an unclosed block', '<discussion_reply final="false">a'],
    ['a mismatched close', '<discussion_reply>a</discussion_consult>'],
    ['an unknown directive', '<discussion_close>a</discussion_close>'],
    ['an unknown final', '<discussion_reply final="maybe">a</discussion_reply>'],
    ['an unknown attribute', '<discussion_reply final="true" to="x">a</discussion_reply>'],
    ['an unknown approval', '<discussion_reply final="true" approval="maybe">a</discussion_reply>'],
    [
      'approval of something not final',
      '<discussion_reply final="false" approval="required">a</discussion_reply>'
    ],
    [
      'an attribute beside approval',
      '<discussion_reply final="true" approval="required" to="x">a</discussion_reply>'
    ],
    ['a consult without a name', '<discussion_consult>q</discussion_consult>'],
    ['a repeated attribute', '<discussion_consult to="A" to="B">q</discussion_consult>'],
    ['an oversized question', `<discussion_ask_owner>${'x'.repeat(4_001)}</discussion_ask_owner>`],
    ['an oversized response', `<discussion_reply>${'x'.repeat(64_001)}</discussion_reply>`]
  ])('refuses %s', (_name, response) => {
    expect(parseDiscussionDirective(response)).toEqual({ kind: 'invalid' })
  })

  it('leaves only the words of a response whose block is broken', () => {
    expect(discussionPlainText('<discussion_reply final="false">Fine by me')).toBe('Fine by me')
  })
})

describe('truncateAtSentence', () => {
  it('keeps short text and ends long text at a whole sentence', () => {
    expect(truncateAtSentence(' Short. ', 100)).toBe('Short.')
    expect(truncateAtSentence('One two three. Four five six. Seven eight nine', 35)).toBe(
      'One two three. Four five six.'
    )
    expect(
      truncateAtSentence(
        '\u7b2c\u4e00\u53e5\u5f88\u957f\u3002\u7b2c\u4e8c\u53e5\u4e5f\u5f88\u957f\u3002\u7b2c\u4e09\u53e5\u66f4\u957f\u4e00\u4e9b',
        14
      )
    ).toBe('\u7b2c\u4e00\u53e5\u5f88\u957f\u3002\u7b2c\u4e8c\u53e5\u4e5f\u5f88\u957f\u3002')
  })

  it('falls back to a word when no sentence fits, never past the limit', () => {
    const cut = truncateAtSentence('alpha beta gamma delta epsilon', 20)
    expect(cut).toBe('alpha beta gamma…')
    expect(truncateAtSentence('x'.repeat(50), 20)).toHaveLength(20)
  })
})
