// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentCliUpdateFailedChip } from './AgentCliUpdateFailedChip'

afterEach(() => {
  cleanup()
})

describe('AgentCliUpdateFailedChip', () => {
  it('renders an accessible destructive chip button with details affordance and calls onOpen on click', () => {
    const onOpen = vi.fn()
    const onParentClick = vi.fn()

    render(
      <TooltipProvider>
        <div onClick={onParentClick}>
          <AgentCliUpdateFailedChip onOpen={onOpen} />
        </div>
      </TooltipProvider>
    )

    const button = screen.getByRole('button', { name: 'Update failed: view error' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('data-variant')).toBe('destructive-chip')
    expect(button.getAttribute('data-size')).toBe('xs-compact')
    expect(button.textContent).toBe('Failed · Details')

    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onParentClick).not.toHaveBeenCalled()
  })

  it('supports a caller-provided accessible label for repeated list rows', () => {
    const onOpen = vi.fn()

    render(
      <TooltipProvider>
        <AgentCliUpdateFailedChip onOpen={onOpen} ariaLabel="Failed · Details, OMP" />
      </TooltipProvider>
    )

    const button = screen.getByRole('button', { name: 'Failed · Details, OMP' })
    expect(button.textContent).toBe('Failed · Details')

    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
