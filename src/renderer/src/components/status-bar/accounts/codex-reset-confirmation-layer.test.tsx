// @vitest-environment happy-dom
// The reset prompt opens from the account usage dialog, which stays open beneath it; it used a
// fixed z-[80] to clear it and now stacks above it by the overlay layer rule.
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { CodexResetConfirmation } from './CodexResetCredits'

afterEach(cleanup)

function ResetPrompt(): React.JSX.Element {
  return (
    <CodexResetConfirmation
      open
      onOpenChange={vi.fn()}
      skipFutureResetConfirm={false}
      onSkipChange={vi.fn()}
      isRedeemingReset={false}
      onConfirm={vi.fn()}
      accountLabel="synthetic@example.test"
    />
  )
}

it('stacks the reset prompt above the usage dialog it opens from', () => {
  render(
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Usage</DialogTitle>
        <ResetPrompt />
      </DialogContent>
    </Dialog>
  )
  const [usage, reset] = document.querySelectorAll<HTMLElement>('[data-slot="dialog-content"]')
  const [, resetOverlay] = document.querySelectorAll<HTMLElement>('[data-slot="dialog-overlay"]')
  expect(usage.style.zIndex).toBe('')
  expect(reset.style.zIndex).toBe('51')
  expect(resetOverlay.style.zIndex).toBe('51')
  expect(reset.className).not.toContain('z-[80]')
})
