// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { BotSoulEditor } from './BotSoulEditor'

const write = vi.fn(async (_next: string, _base: string) => 'saved' as const)

const editor = (disk: string): React.JSX.Element => (
  <ConfirmationDialogProvider>
    <BotSoulEditor
      file={{ disk, readError: null, refresh: async () => {}, write }}
      label="Soul text"
    />
  </ConfirmationDialogProvider>
)
const tab = (name: string): HTMLElement => screen.getByRole('tab', { name })
const selected = (): (string | null)[] =>
  screen.getAllByRole('tab').map((each) => each.getAttribute('aria-selected'))

beforeEach(() => write.mockClear())
afterEach(cleanup)

it('opens on Read, and Edit puts the caret in the text', async () => {
  render(editor('Be brief.'))
  expect(screen.getByRole('tablist', { name: 'Soul view' })).toBeTruthy()
  expect(selected()).toEqual(['true', 'false'])
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(tab('Edit'))
  expect(selected()).toEqual(['false', 'true'])
  const text = screen.getByRole('textbox', { name: 'Soul text' })
  await waitFor(() => expect(document.activeElement).toBe(text))
  // Pressed again while on, Edit gives the caret back.
  text.blur()
  fireEvent.click(tab('Edit'))
  await waitFor(() => expect(document.activeElement).toBe(text))
})

it('saves once on the way back to Read', async () => {
  render(editor('Be brief.'))
  fireEvent.click(tab('Edit'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Be kind.' } })
  fireEvent.blur(screen.getByRole('textbox'))
  fireEvent.click(tab('Read'))
  expect(selected()).toEqual(['true', 'false'])
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy())
  expect(write.mock.calls).toEqual([['Be kind.', 'Be brief.']])
})

it('moves between the two with arrows and switches only when one is pressed', async () => {
  render(editor('Be brief.'))
  tab('Read').focus()
  fireEvent.keyDown(tab('Read'), { key: 'ArrowRight' })
  await waitFor(() => expect(document.activeElement).toBe(tab('Edit')))
  expect(selected()).toEqual(['true', 'false'])
})

it('turns Read off while the file changed under an unsaved edit', () => {
  const { rerender } = render(editor('Be brief.'))
  fireEvent.click(tab('Edit'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Be kind.' } })
  rerender(editor('Be formal.'))
  expect(tab('Read').hasAttribute('disabled')).toBe(true)
  expect(selected()).toEqual(['false', 'true'])
})

it('reserves the same width for each label whichever is on', () => {
  render(editor('Be brief.'))
  for (const name of ['Read', 'Edit']) {
    expect(tab(name).querySelector('[data-slot="weight-stable-label"]')).not.toBeNull()
  }
})
