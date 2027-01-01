// @vitest-environment happy-dom
// The bots page's count says how many bots there are only once every computer has listed its bots: while
// a paired computer's list is still out, the bots read so far show without a count, and its filters claim
// no bot fails to match.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { stubBots } from '@/component-fixtures/fixture-bots'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { SidebarBotsSection } from './SidebarBotsSection'

afterEach(cleanup)

it('counts its bots only once a paired computer has listed its own', async () => {
  Reflect.set(window, 'api', { ui: { set: async () => {} } })
  const bot = makeTestBot({ id: 'counted', name: 'Builder', folderWorkspaceId: 'counted' })
  stubBots([bot])
  useAppStore.setState({
    folderWorkspaces: [makeFolderWorkspace({ id: 'counted', name: bot.name })],
    sidebarOpen: true
  })
  setBotHostListing({
    hosts: [
      { hostId: 'local', state: 'live' },
      { hostId: 'runtime:env-1', state: 'live' }
    ],
    updateNeeded: []
  })
  render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <SidebarBotsSection onOpenBot={() => {}} />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
  await act(async () => {
    publishBots([bot], { threadReplies: false, webhooks: undefined })
  })
  expect(screen.getAllByText('Builder').length).toBeGreaterThan(0)
  expect(screen.queryByText('1 bot')).toBeNull()
  await act(async () => {
    publishBots([], { threadReplies: false, webhooks: undefined }, 'runtime:env-1')
  })
  expect(screen.getByText('1 bot')).toBeTruthy()
})

it('says no bot matches its filters only once a paired computer has listed its own', async () => {
  Reflect.set(window, 'api', { ui: { set: async () => {} } })
  const bot = makeTestBot({ id: 'filtered', name: 'Builder', folderWorkspaceId: 'filtered' })
  stubBots([bot])
  // Only the paired computer's bots are shown, and it hasn't listed them yet.
  useAppStore.setState({
    folderWorkspaces: [makeFolderWorkspace({ id: 'filtered', name: bot.name })],
    botsVisibleHostIds: ['runtime:env-2'],
    sidebarOpen: true
  })
  setBotHostListing({
    hosts: [
      { hostId: 'local', state: 'live' },
      { hostId: 'runtime:env-2', state: 'live' }
    ],
    updateNeeded: []
  })
  render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <SidebarBotsSection onOpenBot={() => {}} />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
  await act(async () => {
    publishBots([bot], { threadReplies: false, webhooks: undefined })
  })
  expect(screen.queryByText('No bots match these filters.')).toBeNull()
  expect(screen.getByRole('status', { name: 'Loading bots' })).toBeTruthy()
  await act(async () => {
    publishBots([], { threadReplies: false, webhooks: undefined }, 'runtime:env-2')
  })
  expect(screen.getByText('No bots match these filters.')).toBeTruthy()
  expect(screen.queryByRole('status', { name: 'Loading bots' })).toBeNull()
})
