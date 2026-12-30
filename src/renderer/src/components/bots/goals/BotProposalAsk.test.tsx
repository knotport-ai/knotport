// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotProposalAsk } from './BotProposalAsk'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const title = 'Fix the retry loop'

it('says nothing more when the title says it all', () => {
  const { container, rerender } = render(
    <BotProposalAsk proposal={{ title, ask: ` ${title}\n` }} />
  )
  expect(container.textContent).toBe('')
  rerender(<BotProposalAsk proposal={{ title, ask: '' }} />)
  expect(container.textContent).toBe('')
})

it('never hides the end of a long one without a way to read it', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(72)
  const ask = `${'Stop after three tries. '.repeat(40)}Then delete the old queue.`
  render(<BotProposalAsk proposal={{ title, ask }} />)
  const body = screen.getByText(/^Will do: Stop after three tries/)
  expect(body.textContent).toMatch(/Then delete the old queue\.$/)
  expect(body.className).toContain('line-clamp-4')
  const more = screen.getByRole('button', { name: 'Show more' })
  expect(more.getAttribute('aria-controls')).toBe(body.id)
  fireEvent.click(more)
  expect(body.className).not.toContain('line-clamp')
  expect(screen.getByRole('button', { name: 'Show less' })).toBe(more)
})
