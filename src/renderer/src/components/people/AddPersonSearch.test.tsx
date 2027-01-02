// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeInviteDialog, getInviteDialogRequest } from '../invites/invite-dialog-store'
import {
  GROUP_TOKEN,
  peopleSource,
  renderInvites,
  stubInvitesApi
} from '../invites/invite-test-fixtures'
import { AddPersonPanel } from './AddPersonPanel'
import { usePeople } from './use-people'

beforeEach(() => void stubInvitesApi())
afterEach(() => {
  cleanup()
  closeInviteDialog()
  vi.unstubAllGlobals()
})

function Panel(): React.JSX.Element {
  return <AddPersonPanel people={usePeople()} />
}

function search(text: string) {
  const people = peopleSource()
  renderInvites(<Panel />, people.source)
  const field = screen.getByLabelText('Knotport ID')
  fireEvent.change(field, { target: { value: text } })
  fireEvent.keyDown(field, { key: 'Enter' })
  return people
}

it.each([
  'h6b9-6bx4',
  'H6B9 6BX4',
  '23456789',
  '2345-6789',
  `https://knotport.com/invite/${GROUP_TOKEN}`
])('takes %s for an invite and passes it on as it was typed', (text) => {
  const { findPerson } = search(text)
  expect(getInviteDialogRequest()?.view).toMatchObject({ kind: 'join', invite: text })
  expect(findPerson).not.toHaveBeenCalled()
})

it.each(['234567892', '234-567-892'])('looks for the person with the number %s', async (text) => {
  const { findPerson } = search(text)
  await waitFor(() => expect(findPerson).toHaveBeenCalledWith('234567892'))
  expect(getInviteDialogRequest()).toBeNull()
})

it('looks for a person first when eight letters could be either', async () => {
  const { findPerson } = search('h6b96bx4')
  await waitFor(() => expect(findPerson).toHaveBeenCalledWith('h6b96bx4'))
  expect(getInviteDialogRequest()).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: 'Use it as an invite code' }))
  expect(getInviteDialogRequest()?.view).toMatchObject({ kind: 'join', invite: 'h6b96bx4' })
})

it('offers no code for a name that cannot be one', async () => {
  search('noalind')
  expect(await screen.findByText('No one has that Knotport ID.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Use it as an invite code' })).toBeNull()
})
