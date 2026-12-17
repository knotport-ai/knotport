import { expect, it } from 'vitest'
import { asyncQuestionPresentation } from './async-question-presentation'
import { parseCodexAsyncQuestionsInput } from './codex-async-question-input'
import { formatAskAnswer, quotedByQueuedAnswer } from './native-chat-ask-answer'
import { nativeChatAskDismissKey } from './native-chat-ask-dismiss-key'

const title = '要更新哪一项？'
const summary = '只修改选中的草稿。'
const intro = `${title}\n\n${summary}\n\n---\n\n`
const details = '**草稿 A**\n\n- 第一项  \n- 第二项\n\n---\n\n    indented text\n'

function promptFor(text: string) {
  return parseCodexAsyncQuestionsInput({
    questions: [{ title: text, options: ['A', 'B'] }]
  })!
}

it.each(['\n', '\r\n'])('preserves the complete Markdown body and %j line endings', (newline) => {
  const raw = (intro + details).replaceAll('\n', newline)
  expect(asyncQuestionPresentation(promptFor(raw).questions[0]!)).toEqual({
    title,
    summary,
    details: details.replaceAll('\n', newline)
  })
})

it.each([
  'A long question '.repeat(400),
  'Keep this?\n\nThere is more.\n\nDo not omit it.',
  `${title}\n${summary}\n\n---\n\n${details}`,
  `${intro}   \n`,
  `1. First\n\n2. Second\n\n---\n\n${details}`,
  `${title}\n\n- First option\n\n---\n\n${details}`,
  `${title}\n\n${summary}\nMore text.\n\n---\n\n${details}`,
  `~~~\n\n${summary}\n\n---\n\n${details}~~~`
])('keeps the entire source visible for unstructured input %#', (raw) => {
  expect(asyncQuestionPresentation(promptFor(raw).questions[0]!)).toEqual({ title: raw })
})

it('quotes the original question and selected option, and distinguishes edits below the divider', () => {
  const raw = intro + details
  const prompt = promptFor(raw)
  const edited = promptFor(`${raw}Another change`)
  const key = nativeChatAskDismissKey(prompt)
  const question = prompt.questions[0]!
  asyncQuestionPresentation(question)
  const reply = formatAskAnswer(prompt, [{ indices: [1] }])
  expect(reply).toBe(`> ${raw.replaceAll(/\n+/g, ' ')}\n\nB`)
  expect(quotedByQueuedAnswer(question, [reply])).toBe(true)
  expect(quotedByQueuedAnswer(edited.questions[0]!, [reply])).toBe(false)
  expect(nativeChatAskDismissKey(prompt)).toBe(key)
  expect(nativeChatAskDismissKey(edited)).not.toBe(key)
})

it('keeps separate questions and option order when their visible introductions match', () => {
  const prompt = parseCodexAsyncQuestionsInput({
    questions: [
      { title: `${intro}Draft one`, options: ['Keep', 'Revise'] },
      { title: `${intro}Draft two`, options: ['Revise', 'Keep'] }
    ]
  })!
  expect(prompt.questions.map((q) => asyncQuestionPresentation(q).details)).toEqual([
    'Draft one',
    'Draft two'
  ])
  const message = formatAskAnswer(prompt, [{ indices: [0] }, { indices: [0] }])
  expect(message).toContain('Draft one\n\nKeep\n\n')
  expect(message).toContain('Draft two\n\nRevise')
})
