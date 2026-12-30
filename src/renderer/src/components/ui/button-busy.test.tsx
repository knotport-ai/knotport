// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RefreshCw } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from './button'

afterEach(cleanup)

const layer = (name: 'idle' | 'busy'): HTMLElement | null =>
  document.querySelector(`[data-button-layer="${name}"]`)

describe('Button busy', () => {
  it('leaves a button without the prop untouched', () => {
    render(<Button>Save</Button>)
    expect(screen.getByRole('button').innerHTML).toBe('Save')
    expect(screen.getByRole('button').hasAttribute('aria-busy')).toBe(false)
  })

  it('lays out both labels in both states and names the button after the one that shows', () => {
    const view = (busy: boolean) => (
      <Button busy={busy} busyLabel="Saving…">
        Save
      </Button>
    )
    const { rerender } = render(view(false))
    const idle = layer('idle')
    const busy = layer('busy')
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('aria-busy')).toBeNull()
    expect(busy?.className).toContain('invisible')

    rerender(view(true))
    // The same elements stay mounted in one grid cell, so the wider label sets the width in both states.
    expect(layer('idle')).toBe(idle)
    expect(layer('busy')).toBe(busy)
    expect(idle?.className).toContain('col-start-1 row-start-1')
    expect(busy?.className).toContain('col-start-1 row-start-1')
    expect(idle?.className).toContain('invisible')
    expect(busy?.className).not.toContain('invisible')
    expect(screen.getByRole('button', { name: 'Saving…' }).getAttribute('aria-busy')).toBe('true')
  })

  it('takes no press while busy, and stays disabled when the caller says so', async () => {
    const onClick = vi.fn()
    const { rerender } = render(
      <Button busy onClick={onClick}>
        Save
      </Button>
    )
    await userEvent.click(screen.getByRole('button'))
    expect(onClick).not.toHaveBeenCalled()
    rerender(
      <Button busy={false} disabled onClick={onClick}>
        Save
      </Button>
    )
    expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true)
    rerender(
      <Button busy={false} onClick={onClick}>
        Save
      </Button>
    )
    await userEvent.click(screen.getByRole('button'))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('turns a leading icon into the spinner in place, at the same size', () => {
    const view = (busy: boolean) => (
      <Button busy={busy} busyLabel="Refreshing…">
        <RefreshCw className="size-3" />
        Refresh
      </Button>
    )
    const { rerender } = render(view(false))
    const button = screen.getByRole('button')
    // A direct svg child keeps the button's icon padding.
    expect(button.firstElementChild?.tagName).toBe('svg')
    expect(button.querySelector('.loading-spinner')).toBeNull()
    rerender(view(true))
    expect(button.firstElementChild?.classList.contains('loading-spinner')).toBe(true)
    expect(button.firstElementChild?.classList.contains('size-3')).toBe(true)
    expect(button.querySelectorAll('.loading-spinner')).toHaveLength(1)
  })

  it('keeps its name when it has no busy label, with or without an icon', () => {
    const { rerender } = render(<Button busy>OK</Button>)
    expect(
      screen.getByRole('button', { name: 'OK' }).querySelector('.loading-spinner')
    ).toBeTruthy()
    rerender(
      <Button busy size="icon-sm" aria-label="Reload">
        <RefreshCw />
      </Button>
    )
    const iconButton = screen.getByRole('button', { name: 'Reload' })
    expect(iconButton.querySelector('.loading-spinner')).toBeTruthy()
    expect(iconButton.querySelector('.lucide-refresh-cw, [data-button-layer]')).toBeNull()
  })

  it('draws only the spinner where the longer words have no room, and still says them', () => {
    const view = (busy: boolean) => (
      <Button busy={busy} busyShows="spinner" busyLabel="Retrying…">
        Retry
      </Button>
    )
    const { rerender } = render(view(false))
    // The longer words take no room while idle.
    expect(screen.getByRole('button', { name: 'Retry' }).textContent).toBe('Retry')
    rerender(view(true))
    const button = screen.getByRole('button', { name: 'Retrying…' })
    expect(button.querySelector('.loading-spinner')).toBeTruthy()
    expect(button.querySelector('.sr-only')?.textContent).toBe('Retrying…')
    expect(layer('idle')?.className).toContain('opacity-0')
  })

  it('keeps the words beside a leading icon that turns into the spinner', () => {
    render(
      <Button busy busyShows="spinner" busyLabel="Retrying…">
        <RefreshCw />
        Retry
      </Button>
    )
    const button = screen.getByRole('button', { name: 'Retrying…' })
    expect(button.querySelectorAll('.loading-spinner')).toHaveLength(1)
    expect(layer('idle')?.className).not.toMatch(/opacity-0|invisible/)
    expect(layer('busy')).toBeNull()
  })

  it('reserves nothing for a link inside a sentence', () => {
    render(
      <Button size="inlineText" variant="link" busy={false} busyLabel="Signing in…">
        Sign in
      </Button>
    )
    expect(screen.getByRole('button').textContent).toBe('Sign in')
  })

  it('runs no animation while idle', () => {
    render(
      <Button busy={false} busyLabel="Saving…">
        Save
      </Button>
    )
    expect(document.querySelector('.loading-spinner, [class*="animate-"]')).toBeNull()
  })
})
