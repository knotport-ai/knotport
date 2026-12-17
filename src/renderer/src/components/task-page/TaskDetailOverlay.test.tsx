// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetailOverlay } from './TaskDetailOverlay'

afterEach(cleanup)

describe('Task details in Tasks', () => {
  it('keeps the same panel while switching selection and dismisses with Escape or Close', () => {
    const onClose = vi.fn()
    const detail = (name: string) => (
      <TaskDetailOverlay itemKey={name} onClose={onClose}>
        {name}
      </TaskDetailOverlay>
    )
    const { rerender } = render(detail('Issue'))
    const panel = screen.getByRole('dialog')
    rerender(detail('Pull request'))
    expect(screen.getByRole('dialog')).toBe(panel)
    expect(panel.textContent).toContain('Pull request')
    expect(screen.queryByText('Issue')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('leaves item pointer presses to their click or drag handler and dismisses elsewhere', async () => {
    const onClose = vi.fn()
    render(
      <>
        <button data-task-board-card="">Card</button>
        <button data-task-detail-trigger="">Row</button>
        <button data-task-node="">Node</button>
        <TaskDetailOverlay itemKey="selected" onClose={onClose}>
          <button>Action</button>
        </TaskDetailOverlay>
      </>
    )
    // The dismiss layer waits one tick to ignore the press that opened it.
    await new Promise((resolve) => setTimeout(resolve, 0))
    for (const name of ['Card', 'Row', 'Node', 'Action']) {
      fireEvent.pointerDown(screen.getByRole('button', { name }), { pointerType: 'mouse' })
    }
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(document.body, { pointerType: 'mouse' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
