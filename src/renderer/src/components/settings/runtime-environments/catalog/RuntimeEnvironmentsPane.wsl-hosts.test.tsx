// @vitest-environment happy-dom
// The store takes every server list in the order it lands, so a Settings page closed while its read was
// out can still empty it after the page opened since has answered. That empty list says nothing of no WSL
// hosts: only this page's newest answer can.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { RuntimeServersPageProvider } from '../runtime-servers-page-context'
import { RuntimeEnvironmentsPane } from './RuntimeEnvironmentsPane'

const initial = useAppStore.getState()
const EMPTY = 'No WSL hosts yet'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(initial, true)
})

function ServersPage(): React.JSX.Element {
  return (
    <TooltipProvider>
      <RuntimeServersPageProvider>
        <RuntimeEnvironmentsPane
          settings={getDefaultSettings('/tmp')}
          setActiveRuntimeEnvironmentPreference={async () => true}
        />
      </RuntimeServersPageProvider>
    </TooltipProvider>
  )
}

it('says nothing of no WSL hosts when a closed page’s older empty answer lands after this page’s', async () => {
  const replies: ((rows: PublicKnownRuntimeEnvironment[]) => void)[] = []
  vi.stubGlobal('api', {
    runtimeEnvironments: {
      wslHosts: {},
      managedKnotportd: { listPendingMigrations: async () => [] },
      list: () => new Promise<PublicKnownRuntimeEnvironment[]>((resolve) => replies.push(resolve)),
      getStatus: () => new Promise(() => {})
    },
    ssh: { listTargets: async () => [] },
    mobile: {
      onDevicesChanged: () => () => {},
      listRuntimeAccessGrants: async () => ({ grants: [] })
    }
  })
  // Only the page's own reads answer here; the server updates read the list on their own.
  useAppStore.setState({
    readRuntimeHostStatusSnapshots: async () => {},
    refreshRemoteServerUpdates: async () => {}
  })
  render(<ServersPage />).unmount()
  render(<ServersPage />)
  expect(replies).toHaveLength(2)
  const ubuntu = publicRuntimeEnvironment({
    id: 'wsl-ubuntu',
    name: 'Ubuntu',
    knotportdDeployment: { kind: 'wsl', distro: 'Ubuntu', localPort: 7001, remotePort: 7002 }
  })
  await act(async () => replies[1]([ubuntu]))
  expect(screen.queryByText(EMPTY)).toBeNull()

  await act(async () => replies[0]([]))
  expect(useAppStore.getState().runtimeEnvironments).toEqual([])
  const held = screen.getByText(EMPTY).closest('[aria-hidden="true"]')
  expect(held).not.toBeNull()
  expect(held?.className).toContain('invisible')
  expect(
    screen.queryAllByRole('status').filter((node) => node.textContent?.includes(EMPTY))
  ).toHaveLength(0)
})
