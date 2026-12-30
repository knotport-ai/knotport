// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const TITLE_CLOSE_SPACE_CLASS = '[&>[data-slot=dialog-title]]:pr-8'

describe('DialogHeader close-button spacing', () => {
  it('reserves right padding for direct DialogTitle children when the close button is shown', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Claude Code and Codex history from deleted workspaces?</DialogTitle>
            <DialogDescription>Deleted chats cannot be recovered.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    )

    const title = screen.getByRole('heading', {
      name: 'Delete Claude Code and Codex history from deleted workspaces?'
    })
    const header = title.closest('[data-slot="dialog-header"]')
    const description = screen.getByText('Deleted chats cannot be recovered.')

    expect(header?.className).toContain(TITLE_CLOSE_SPACE_CLASS)
    expect(description.className).not.toContain('pr-8')
  })

  it('keeps full title width when showCloseButton is false', () => {
    render(
      <Dialog open>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>No close button</DialogTitle>
            <DialogDescription>Description</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    )

    const header = screen
      .getByRole('heading', { name: 'No close button' })
      .closest('[data-slot="dialog-header"]')
    expect(header?.className).not.toContain(TITLE_CLOSE_SPACE_CLASS)
  })

  it('keeps full title width on unified dialogs by default and reserves space when showCloseButton is true', () => {
    const { rerender } = render(
      <Dialog open>
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>Unified confirm</DialogTitle>
            <DialogDescription>Description</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    )

    const getHeader = () =>
      screen
        .getByRole('heading', { name: 'Unified confirm' })
        .closest('[data-slot="dialog-header"]')

    expect(getHeader()?.className).not.toContain(TITLE_CLOSE_SPACE_CLASS)

    rerender(
      <Dialog open>
        <DialogContent size="confirm" showCloseButton>
          <DialogHeader>
            <DialogTitle>Unified confirm</DialogTitle>
            <DialogDescription>Description</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    )

    expect(getHeader()?.className).toContain(TITLE_CLOSE_SPACE_CLASS)
  })

  it('keeps title padding stable while busy so the dialog never resizes while open', () => {
    render(
      <Dialog open>
        <DialogContent busy>
          <DialogHeader>
            <DialogTitle>Busy dialog</DialogTitle>
            <DialogDescription>Working...</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    )

    const header = screen
      .getByRole('heading', { name: 'Busy dialog' })
      .closest('[data-slot="dialog-header"]')
    expect(header?.className).toContain(TITLE_CLOSE_SPACE_CLASS)
  })
})

describe('DialogContent solid surface', () => {
  it('is opaque in the tone of the popover it opens over, without changing the default glass', () => {
    const surface = (solid: boolean): string => {
      render(
        <Dialog open>
          <DialogContent surface={solid ? 'solid' : undefined}>
            <DialogTitle>Gateways</DialogTitle>
            <DialogDescription>Description</DialogDescription>
          </DialogContent>
        </Dialog>
      )
      const { className } = screen.getByRole('dialog')
      cleanup()
      return className
    }
    for (const token of ['bg-floating-surface', 'dark:bg-surface-peek', 'backdrop-blur-none']) {
      expect(surface(true)).toContain(token)
      expect(surface(false)).not.toContain(token)
    }
  })
})

describe('DialogContent raised surface', () => {
  it.each(['raised', 'security-raised'] as const)(
    '%s is opaque in the control center tones',
    (surface) => {
      render(
        <Dialog open>
          <DialogContent surface={surface}>
            <DialogTitle>New bot</DialogTitle>
            <DialogDescription>Description</DialogDescription>
          </DialogContent>
        </Dialog>
      )
      const { classList } = screen.getByRole('dialog')
      for (const token of ['bg-popover', 'dark:bg-surface-raised', 'backdrop-blur-none']) {
        expect(classList.contains(token)).toBe(true)
      }
      expect(classList.contains('plugin-security-chrome')).toBe(surface === 'security-raised')
    }
  )
})

describe('DialogContent steady top', () => {
  it('measures where it opened, and centres again only when the window is resized', () => {
    let height = 200
    const observed: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed.push(callback)
        }
        observe(): void {}
        disconnect(): void {}
      }
    )
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    render(
      <Dialog open>
        <DialogContent steadyTop>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>Description</DialogDescription>
        </DialogContent>
      </Dialog>
    )
    const { style } = screen.getByRole('dialog')
    const heights = (): string[] => [
      style.getPropertyValue('--dialog-opened-height'),
      style.getPropertyValue('--dialog-height')
    ]
    const grow = (next: number): void => {
      height = next
      for (const deliver of observed) {
        deliver()
      }
    }
    expect(heights()).toEqual(['200px', '200px'])
    // Still opening: an answer that was at hand centres it.
    clock.mockReturnValue(1100)
    grow(240)
    expect(heights()).toEqual(['240px', '240px'])
    clock.mockReturnValue(1300)
    grow(320)
    expect(heights()).toEqual(['240px', '320px'])
    window.dispatchEvent(new Event('resize'))
    expect(heights()).toEqual(['320px', '320px'])
  })

  it('leaves other dialogs centred', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
          <DialogDescription>Description</DialogDescription>
        </DialogContent>
      </Dialog>
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog.style.getPropertyValue('--dialog-opened-height')).toBe('')
    expect(dialog.className).not.toContain('--dialog-opened-height')
  })
})
