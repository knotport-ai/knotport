// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { knotportItemBoardItem } from '../../task-page/board/task-board-items'
import { KnotportCardMeta } from '../../task-page/board/TaskBoardKnotportParts'
import verifyBoilerplate from '../../../../../shared/i18n/locales/bot-item-verify-boilerplate.json'
import { botItemOwnerActionRow } from '../../../../../shared/bots/bot-item-owner-action-row'
import { botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { BotItemQuestionCard, BotItemOwnerActionLine } from './BotItemOwnerAction'

afterEach(cleanup)

it.each([0, 1])('shows only the open line at its original position %i', (line) => {
  const prompts = ['Which day?', 'Which time?']
  const question = botItemQuestionView(
    'e15',
    { ask: { intent: 'verify', questions: prompts.map((prompt) => ({ prompt, options: [] })) } },
    [line]
  )
  const item = makeTestBotItem(2, { status: 'needs_you', question })
  const { container } = render(<BotItemOwnerActionLine question={question} />)
  expect(container.textContent).toBe(`${line + 1}. ${prompts[line]}`)
  expect(container.querySelector('[data-bot-item-owner-action="verify"]')).toBeTruthy()
  render(<BotItemQuestionCard title={item.title} question={question} />)
  render(
    <KnotportCardMeta
      card={{
        item: knotportItemBoardItem(fixtureCos, item),
        column: 'needs-you',
        workspace: null,
        agent: null,
        viewerReviewRequested: false,
        linkedPr: null
      }}
    />
  )
  expect(screen.getAllByText('Ready for verification')).toHaveLength(2)
  expect(screen.getAllByText(`${line + 1}. ${prompts[line]}`)).toHaveLength(3)
  expect(document.body.textContent).not.toContain(prompts[1 - line])
})

it.each(Object.entries(verifyBoilerplate))(
  'omits the known generic verify lines in %s and preserves specific context',
  (_locale, lines) => {
    for (const text of lines) {
      expect(botItemOwnerActionRow({ eventId: 'e10', intent: 'verify', text }).detail).toBe('')
    }
    const distinctDetail = 'Check the export on an account with archived rows.'
    const question = {
      eventId: 'e11',
      intent: 'verify' as const,
      text: 'Does it pass?',
      gist: distinctDetail,
      decisions: [{ question: 'Does it pass?', replies: [] }]
    }
    expect(botItemOwnerActionRow(question).detail).toBe(distinctDetail)
  }
)

it('keeps a decision prompt and a specific verification after a generic check', () => {
  const question = {
    eventId: 'e12',
    text: 'Ready for review?',
    decisions: [
      { line: 1, question: 'Ready for review?', replies: [] },
      { line: 2, question: 'Does the API return an empty list?', replies: [] }
    ]
  }
  expect(botItemOwnerActionRow({ ...question, intent: 'decision' })).toMatchObject({
    detail: 'Ready for review?',
    line: 1
  })
  expect(botItemOwnerActionRow({ ...question, intent: 'verify' })).toMatchObject({
    detail: 'Does the API return an empty list?',
    line: 2
  })
})
