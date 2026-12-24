import { describe, expect, it } from 'vitest'
import { parseDiscussionExchange } from './discussion-exchange-directive'

const REPLY = '<discussion_reply>Let us ship in May.</discussion_reply>'

describe('parseDiscussionExchange', () => {
  it('reads a turn with its questions, answers and draft, and drops what stands around them', () => {
    expect(
      parseDiscussionExchange(`I think:
${REPLY}
<discussion_summary>Proposes
  May</discussion_summary>
<discussion_question to="owner">Is May fine?</discussion_question>
<discussion_question>How many seats?</discussion_question>
<discussion_answer id="q1">Forty.</discussion_answer>
<discussion_escalate id="q2"></discussion_escalate>
<discussion_final_draft key_actions="money, schedule">1. Ship in May.

2. Pay   $4k.</discussion_final_draft>
Done.`)
    ).toEqual({
      body: 'Let us ship in May.',
      summary: 'Proposes May',
      ask: [
        { question: 'Is May fine?', to: 'owner' },
        { question: 'How many seats?', to: 'bot' }
      ],
      answer: [{ id: 'q1', answer: 'Forty.' }],
      escalate: ['q2'],
      // Word for word, its own spacing included.
      finalDraft: '1. Ship in May.\n\n2. Pay   $4k.',
      keyActions: ['money', 'schedule']
    })
  })

  it('counts a kind of key action it does not know as one, and "none" as none', () => {
    const kinds = (value: string) =>
      parseDiscussionExchange(
        `${REPLY}<discussion_final_draft key_actions="${value}">Text</discussion_final_draft>`
      )?.keyActions
    expect(kinds('teleport')).toEqual(['other'])
    expect(kinds('none')).toEqual([])
    expect(kinds('')).toEqual([])
  })

  it('says something readable for a turn that only answers', () => {
    expect(
      parseDiscussionExchange('<discussion_answer id="q1">Forty.</discussion_answer>')?.body
    ).toBe('Forty.')
  })

  it.each([
    ['plain text', 'Let us ship in May.'],
    ['two turns', REPLY + REPLY],
    ['an unclosed block', `${REPLY}<discussion_final_draft>Text`],
    [
      'a nested block',
      '<discussion_reply>a<discussion_summary>b</discussion_summary></discussion_reply>'
    ],
    ['a block it does not know', `${REPLY}<discussion_consult>x</discussion_consult>`],
    ['an unknown attribute', '<discussion_reply final="true">Hi</discussion_reply>'],
    ['an empty turn', '<discussion_reply> </discussion_reply>'],
    [
      'a question for someone else',
      `${REPLY}<discussion_question to="admin">x</discussion_question>`
    ],
    ['an answer to nothing', `${REPLY}<discussion_answer>x</discussion_answer>`],
    ['two drafts', `${REPLY}${'<discussion_final_draft>x</discussion_final_draft>'.repeat(2)}`],
    ['too many questions', REPLY + '<discussion_question>x</discussion_question>'.repeat(11)]
  ])('refuses %s', (_name, response) => {
    expect(parseDiscussionExchange(response)).toBeNull()
  })
})
