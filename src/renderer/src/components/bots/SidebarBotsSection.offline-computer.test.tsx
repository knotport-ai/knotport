// @vitest-environment happy-dom
// Try again on the Bots page reads the connected computers' lists again, so it shows only for a list one
// of them refused. A paired computer that is away refused nothing: the page stays blank, with no Try again.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { SidebarBotsSection } from './SidebarBotsSection'

type ListRead = {
  target: unknown
  resolve: (answer: unknown) => void
  reject: (error: Error) => void
}
const listReads: ListRead[] = []

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (target: unknown, method: string) =>
    method === 'bots.list'
      ? new Promise((resolve, reject) => listReads.push({ target, resolve, reject }))
      : Promise.resolve({ groups: [] })
}))

const FAILED = 'Couldn’t load bots'
const decline = async (): Promise<boolean> => false

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useAppStore.setState({ settings: getDefaultSettings('/fixture') })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderSection(): void {
  render(
    <ConfirmationDialogContext.Provider value={decline}>
      <TooltipProvider>
        <SidebarBotsSection onOpenBot={() => {}} />
      </TooltipProvider>
    </ConfirmationDialogContext.Provider>
  )
}

it('says a refused list once, and Try again reads that computer’s list again', async () => {
  renderSection()
  await act(async () => {})
  await act(async () => {
    while (listReads.length > 0) {
      listReads.shift()!.reject(new Error('host busy'))
    }
  })
  expect(screen.getAllByText(FAILED)).toHaveLength(1)

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await act(async () => {})
  expect(listReads.map((read) => read.target)).toEqual([{ kind: 'local' }])
  await act(async () => listReads.shift()!.resolve({ bots: [], threadReplies: true }))
  expect(screen.queryByText(FAILED)).toBeNull()
})

it('offers no Try again while the only computer still unread is away', async () => {
  // This computer has answered with no bot; the paired one is away and has never answered.
  act(() =>
    setBotHostListing({
      hosts: [
        { hostId: 'local', state: 'live' },
        { hostId: 'runtime:env-away', state: 'offline' }
      ],
      updateNeeded: []
    })
  )
  renderSection()
  await act(async () => {
    while (listReads.length > 0) {
      listReads.shift()!.resolve({ bots: [], threadReplies: true })
    }
  })
  expect(screen.queryByText(FAILED)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  expect(screen.queryByRole('status', { name: 'Loading bots' })).toBeNull()
})
