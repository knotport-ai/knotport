// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { LinkActionPopover } from './LinkActionPopover'
import type { LinkActionKind, LinkActionRequest } from './link-action-request'

const stored = '/Users/demo/agent-session-attachments/30000000-0000-4000-9000-000000000000'
const writeClipboardText = vi.fn(async (_text: string) => {})

beforeEach(() => {
  Object.assign(window, { api: { ui: { writeClipboardText } } })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function request(kind: LinkActionKind, destination: string): LinkActionRequest {
  return {
    anchorX: 40,
    anchorY: 40,
    destination,
    kind,
    primary: { label: 'System Browser', external: true, run: vi.fn() },
    alternate: { label: 'Knotport Browser', external: false, run: vi.fn() },
    restoreFocus: vi.fn()
  }
}

function open(shown: LinkActionRequest) {
  render(
    <TooltipProvider>
      <LinkActionPopover request={shown} onClose={vi.fn()} />
    </TooltipProvider>
  )
  const popover = document.querySelector<HTMLElement>('[data-link-action-popover]')!
  const header = popover.querySelector<HTMLElement>('[data-terminal-link-destination]')!
  return { popover, header }
}

it('names a file by its name and keeps its full path for Copy file path', async () => {
  const file = `${stored}/preview.html`
  const { popover, header } = open(request('file', file))

  expect(header.textContent).toBe('preview.html')
  expect(header.title).toBe('preview.html')
  expect(popover.textContent).not.toContain('agent-session-attachments')
  expect(popover.textContent).not.toContain('/Users/demo')
  expect(screen.getByRole('button', { name: /Knotport Browser/ })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Copy file path' }))
  await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith(file))
})

it('copies the resolved path when the link text differs from it', async () => {
  const resolved = `${stored}/review.md`
  const { header } = open({ ...request('file', 'review.md:12:3'), copyValue: resolved })

  expect(header.textContent).toBe('review.md:12:3')
  fireEvent.click(screen.getByRole('button', { name: 'Copy file path' }))
  await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith(resolved))
})

it('names a folder link by the folder', () => {
  const { header, popover } = open(request('workspace', '/Users/demo/code/knotport/'))

  expect(header.textContent).toBe('knotport')
  expect(popover.textContent).not.toContain('/Users/demo')
})

it('still shows a web link in full', async () => {
  const url = 'https://example.com/docs/guide?tab=links#copy'
  const { header } = open(request('url', url))

  expect(header.textContent).toBe(url)
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))
  await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith(url))
})
