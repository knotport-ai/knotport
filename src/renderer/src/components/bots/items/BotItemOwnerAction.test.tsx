// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { knotportItemBoardItem } from '../../task-page/board/task-board-items'
import { KnotportCardMeta } from '../../task-page/board/TaskBoardKnotportParts'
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
