// @vitest-environment happy-dom
// A window attached to another computer has no way to the invite service, so it shows no way in.
import { act, cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { AddPersonPanel } from '../people/AddPersonPanel'
import { PeopleEmptyCard } from '../people/PeopleEmptyCard'
import { renderPeopleLinks } from '../people/people-message-links'
import { usePeople } from '../people/use-people'
import { InviteDialogHost } from './InviteDialogHost'
import { closeInviteDialog, getInviteDialogRequest, openJoinInvite } from './invite-dialog-store'
import { GROUP_TOKEN, renderInvites, SIGNED_IN, stubInvitesApi } from './invite-test-fixtures'

const URL = `https://knotport.com/invite/${GROUP_TOKEN}`
const openUrl = vi.fn(async () => {})
function start(attachedDesktop: boolean): ReturnType<typeof stubInvitesApi>['invites'] {
  const { invites } = stubInvitesApi()
  vi.stubGlobal('api', { ...window.api, app: { attachedDesktop }, shell: { openUrl } })
  return invites
}
beforeEach(() => useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN }))
afterEach(() => {
  cleanup()
  act(() => closeInviteDialog())
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function Places(): React.JSX.Element {
  const people = usePeople()
  return (
    <>
      <AddPersonPanel people={people} />
      <PeopleEmptyCard onAdd={() => {}} />
      <p>{renderPeopleLinks(URL)}</p>
    </>
  )
}

it.each([
  [true, 0],
  [false, 1]
])('offers invites only where they work (attached: %s)', (attached, count) => {
  start(attached)
  renderInvites(<Places />)
  for (const name of ['Have an invite link or code?', 'Join with an invite']) {
    expect(screen.queryAllByRole('button', { name })).toHaveLength(count)
  }
  act(() => screen.getByRole('link').click())
  expect(openUrl.mock.calls).toEqual(attached ? [[URL]] : [])
  expect(getInviteDialogRequest() === null).toBe(attached)
})

it('asks for no saved invite there and opens no invite window', async () => {
  const invites = start(true)
  renderInvites(<InviteDialogHost held={false} />)
  await act(async () => openJoinInvite())
  expect(invites.peekPending).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})
