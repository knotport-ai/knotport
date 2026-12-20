// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { BusyButtonLabel } from './BusyButtonLabel'

it('keeps the localized label mounted as the width source while announcing progress', () => {
  const view = (busy: boolean) => (
    <button type="button">
      <BusyButtonLabel busy={busy} busyLabel="Saving…">
        Save changes
      </BusyButtonLabel>
    </button>
  )
  const { getByRole, getByText, rerender, unmount } = render(view(false))
  const label = getByText('Save changes')
  rerender(view(true))
  expect(getByText('Save changes')).toBe(label)
  expect(getByRole('button', { name: 'Saving…' })).toBeTruthy()
  expect(getByText('Saving…').parentElement?.classList.contains('absolute')).toBe(true)
  rerender(view(false))
  expect(getByRole('button', { name: 'Save changes' })).toBeTruthy()
  unmount()
})
