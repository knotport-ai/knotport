// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AntigravityAgyAccountRows } from './AntigravityAgyAccountRows'
import { sayReadFailed } from './antigravity-accounts-read-failed'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('agy accounts that could not be read', () => {
  it('stands in plain words where the cards would be, with one Try again', () => {
    const run = vi.fn()
    render(
      <TooltipProvider>
        <AntigravityAgyAccountRows
          state={null}
          error={{ message: 'EACCES: permission denied, open /home/fixture/.agy', accountId: null }}
          busy={false}
          windowsHost={false}
          run={run}
        />
      </TooltipProvider>
    )

    expect(screen.getByText('Couldn’t load agy accounts')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/EACCES|\.agy/)
    const retries = screen.getAllByRole('button', { name: 'Try again' })
    expect(retries).toHaveLength(1)
    fireEvent.click(retries[0]!)
    expect(run).toHaveBeenCalledWith('List')
  })

  it('keeps cards on screen and says a failed read in a toast, logging why', () => {
    const shown = vi.spyOn(toast, 'error').mockImplementation(() => '')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const cause = new Error('agy exited with code 2')

    expect(sayReadFailed(cause, true)).toBe(true)
    expect(shown).toHaveBeenCalledWith('Couldn’t load agy accounts', {
      id: 'agy-accounts-read-failed'
    })
    expect(logged).toHaveBeenCalledWith('[accounts] agy accounts failed to load', cause)

    // With no cards the failed state speaks in their place instead.
    shown.mockClear()
    expect(sayReadFailed(cause, false)).toBe(false)
    expect(shown).not.toHaveBeenCalled()
  })
})
