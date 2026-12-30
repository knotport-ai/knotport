// @vitest-environment happy-dom
// None listed is only said to be none added while the list on screen is the newest answer.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { ManagedServerCatalog } from '../managed-servers/use-managed-server-catalog'
import { RuntimeServerList } from './runtime-server-list'

const managedCatalog: ManagedServerCatalog = {
  api: undefined,
  targets: [],
  emptyTargets: [],
  pending: [],
  known: true,
  loadFailed: false,
  resumingId: null,
  reload: async () => {},
  reread: { busy: false, run: async () => {} },
  resume: async () => {}
}

afterEach(cleanup)

function list(listKnown: boolean): void {
  render(
    <RuntimeServerList
      environments={[]}
      listKnown={listKnown}
      detailsByEnvironmentId={{}}
      activeRuntimeEnvironmentId={null}
      remoteServerUpdates={new Map()}
      remoteServerUpdatesRunning={false}
      connectingId={null}
      switchingValue={null}
      disconnectingId={null}
      removingId={null}
      isBusy={false}
      managedCatalog={managedCatalog}
      onConnect={() => {}}
      onDisconnect={() => {}}
      onRemove={() => {}}
      onMakeDefault={() => {}}
      onCheckForUpdates={() => {}}
      onRecheck={() => {}}
      rechecking={false}
      onChanged={() => {}}
    />
  )
}

it('says no servers yet when the newest answer is the one on screen', () => {
  list(true)
  expect(screen.getByText('No servers yet')).toBeTruthy()
  expect(screen.getByText('No servers yet').closest('[aria-hidden]')).toBeNull()
})

it('holds the line unseen and unsaid while an older answer is on screen', () => {
  list(false)
  const line = screen.getByText('No servers yet').closest('[aria-hidden="true"]')
  expect(line?.className).toContain('invisible')
  expect(line?.hasAttribute('inert')).toBe(true)
  expect(screen.queryByRole('status')).toBeNull()
})
