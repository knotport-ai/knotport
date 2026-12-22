import { defineFixture } from '../../../component-fixtures/component-fixture'
import { stubBots } from '../../../component-fixtures/fixture-bots'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { resetSharedTaskRequestsStore } from '@/components/bots/items/shared-task-requests-store'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { ConnectContextAdapterDialog } from './ConnectContextAdapterDialog'
import { ConnectionsOverview } from './ConnectionsOverview'
import { connectionsAnswers, TEST_BOTS } from './connections-pane.test-fixture'

const WIDTH = 768

function Page(): React.JSX.Element {
  return (
    <ConfirmationDialogProvider>
      <div className="space-y-7 bg-background p-8">
        <ConnectionsOverview hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
      </div>
    </ConfirmationDialogProvider>
  )
}

/** `answers` replaces what the made-up host says; undefined takes a method away, as an older host. */
const host =
  (answers: Record<string, unknown> = {}) =>
  (): void => {
    resetSharedTaskRequestsStore()
    stubBots(TEST_BOTS, undefined, { results: { ...connectionsAnswers(), ...answers } })
  }

async function button(name: string | RegExp, index = 0): Promise<HTMLElement> {
  for (let tries = 0; tries < 100; tries++) {
    const found = [
      ...document.querySelectorAll<HTMLElement>('button, [role="menuitem"], [role="radio"]')
    ].filter((element) => {
      const label = element.getAttribute('aria-label') ?? element.textContent ?? ''
      return typeof name === 'string' ? label.trim() === name : name.test(label)
    })
    const match = found[index]
    if (match) {
      return match
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`No button ${String(name)}`)
}
const click = async (name: string | RegExp, index?: number): Promise<void> =>
  (await button(name, index)).click()

/** Menus open on pointer down. */
const press = async (name: string | RegExp, index?: number): Promise<void> => {
  const target = await button(name, index)
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
}

const withoutWaiting = { 'bots.items.owner.sharedRequests': { tasks: [], approvals: [] } }

export const populated = defineFixture({ width: WIDTH, setup: host(), render: () => <Page /> })

export const accountsOpen = defineFixture({
  width: WIDTH,
  setup: host(withoutWaiting),
  render: () => <Page />,
  interact: async () => {
    await click('Who can use Google')
    await click('Who can use GitHub')
  }
})

export const accountsOpenNarrow = defineFixture({
  width: 420,
  setup: host(withoutWaiting),
  render: () => <Page />,
  interact: async () => {
    await click('Who can use Google')
    await click('Who can use GitHub')
  }
})

export const empty = defineFixture({
  width: WIDTH,
  setup: host({
    'contextAdapters.listConnections': { connections: [] },
    'contextAdapters.listAccountUsage': { accounts: [] },
    'bots.items.owner.sharedRequests': { tasks: [], approvals: [] },
    'bots.identities.list': { bots: [] },
    'mcpHub.clients.list': { clients: [] },
    'mcpHub.discovered.list': { servers: [], claudeCloud: [], unreadable: [] }
  }),
  render: () => <Page />
})

export const revokeGitHub = defineFixture({
  width: WIDTH,
  setup: host(withoutWaiting),
  render: () => <Page />,
  interact: async () => {
    await press('More actions for GitHub')
    await click('Revoke…')
    document.querySelector<HTMLElement>('[role="radio"][value="this_computer"]')?.click()
  }
})

export const attachPlan = defineFixture({
  width: WIDTH,
  setup: host(withoutWaiting),
  render: () => <Page />,
  interact: async () => {
    await click('Attach an agent')
    await click('Cursor')
    await button('Add to Cursor')
  }
})

export const agentsOpen = defineFixture({
  width: WIDTH,
  setup: host(withoutWaiting),
  render: () => <Page />,
  interact: () => click('Who can use Claude Code')
})

export const connectAdapterDialog = defineFixture({
  width: 720,
  render: () => (
    <div className="min-h-[460px] bg-background p-6">
      <ConnectContextAdapterDialog
        open
        connectorId="gmail"
        displayName="Google"
        oauthAvailable
        onOpenChange={() => {}}
        onSubmit={() => {}}
        onStartOAuth={() => {}}
      />
    </div>
  )
})
