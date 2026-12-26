// @vitest-environment happy-dom
// A prompt renders at the app root, so it captures the layer it was asked from to stack above it.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { ConfirmationDialogProvider } from './confirmation-dialog'
import { useConfirmationDialog } from './confirmation-dialog-context'

afterEach(cleanup)

function AskButton(): React.JSX.Element {
  const confirm = useConfirmationDialog()
  return (
    <button
      type="button"
      onClick={() => void confirm({ title: 'Discard the draft?', confirmLabel: 'Discard' })}
    >
      Ask
    </button>
  )
}

async function ask(): Promise<{ content: HTMLElement; overlay: HTMLElement }> {
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
  await screen.findByRole('dialog', { name: 'Discard the draft?' })
  return {
    content: document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!,
    overlay: document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!
  }
}

it('keeps a prompt asked from the app on the dialog tier', async () => {
  render(
    <ConfirmationDialogProvider>
      <AskButton />
    </ConfirmationDialogProvider>
  )
  const { content, overlay } = await ask()
  expect(content.className).toContain('z-50')
  expect(content.style.zIndex).toBe('')
  expect(overlay.style.zIndex).toBe('')
})

it('stacks a prompt asked from a popover above the popover', async () => {
  render(
    <ConfirmationDialogProvider>
      <Popover open>
        <PopoverAnchor asChild>
          <span>anchor</span>
        </PopoverAnchor>
        <PopoverContent aria-label="Usage">
          <AskButton />
        </PopoverContent>
      </Popover>
    </ConfirmationDialogProvider>
  )
  const { content, overlay } = await ask()
  expect(content.style.zIndex).toBe('61')
  expect(overlay.style.zIndex).toBe('61')
  expect(overlay.dataset.overlayLayer).toBe('61')
})

it('stacks a prompt asked from a menu above the menu', async () => {
  render(
    <ConfirmationDialogProvider>
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button">Menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <AskButton />
        </DropdownMenuContent>
      </DropdownMenu>
    </ConfirmationDialogProvider>
  )
  const { content } = await ask()
  expect(content.style.zIndex).toBe('71')
})

it('stacks a prompt asked from a dialog above the dialog, not beside it by DOM order', async () => {
  render(
    <ConfirmationDialogProvider>
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Group members</DialogTitle>
          <AskButton />
        </DialogContent>
      </Dialog>
    </ConfirmationDialogProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
  await screen.findByRole('dialog', { name: 'Discard the draft?' })
  const [members, prompt] = document.querySelectorAll<HTMLElement>('[data-slot="dialog-content"]')
  expect(members.style.zIndex).toBe('')
  expect(prompt.style.zIndex).toBe('51')
})
