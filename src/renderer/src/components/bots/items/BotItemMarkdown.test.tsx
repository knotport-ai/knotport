// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { BotItemCloseNote } from './BotItemCloseNote'
import { BotItemMarkdown } from './BotItemMarkdown'

afterEach(cleanup)

it('draws item text as chat does: code block header, literal ~ and unknown tags kept', () => {
  const text =
    'Takes ~5 min, then ~10. Returns Promise<void>.\n\n```powershell\nGet-Item a\nGet-Item b\n```'
  const { container } = render(<BotItemMarkdown text={text} />)
  expect(container.querySelector('[data-code-language="powershell"]')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Wrap lines' })).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Copy code' })).not.toBeNull()
  expect(container.querySelector('del')).toBeNull()
  expect(container.textContent).toContain('Takes ~5 min, then ~10. Returns Promise<void>.')
})

it('renders inline Markdown formatting in BotItemCloseNote without raw asterisks', () => {
  const item = makeTestBotItem(48, {
    status: 'done',
    closeNote: "Hi! I'm **Workspace cleanup** — ready to tidy up `stale` worktrees."
  })
  const { container } = render(<BotItemCloseNote item={item} />)
  expect(container.textContent).toContain('Done:')
  expect(container.textContent).toContain(
    "Hi! I'm Workspace cleanup — ready to tidy up stale worktrees."
  )
  expect(container.textContent).not.toContain('**Workspace cleanup**')
  expect(container.querySelector('strong')?.textContent).toBe('Workspace cleanup')
  expect(container.querySelector('code')?.textContent).toBe('stale')
})
