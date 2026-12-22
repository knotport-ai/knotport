import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { resetSharedTaskRequestsStore } from '@/components/bots/items/shared-task-requests-store'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { ConnectionsOverview } from './ConnectionsOverview'
import { connectionsAnswers, TEST_BOTS } from './connections-pane.test-fixture'

type Params = Record<string, unknown>

/**
 * The made-up host behind one page: `answers` replaces what it says, and a function answers from
 * the call's own params (throwing refuses it). `calls` lists every change the page asked for.
 */
export function fakeHost(answers: Record<string, unknown> = {}) {
  resetSharedTaskRequestsStore()
  publishBots(TEST_BOTS)
  const all: Record<string, unknown> = { ...connectionsAnswers(), ...answers }
  const log: { method: string; params: Params }[] = []
  return {
    answers: all,
    call: async (_target: unknown, method: string, params: Params = {}): Promise<unknown> => {
      log.push({ method, params })
      const answer = all[method]
      return typeof answer === 'function' ? answer(params) : (answer ?? {})
    },
    calls: (method: string): Params[] =>
      log.filter((entry) => entry.method === method).map(({ params }) => params)
  }
}

export function renderConnections() {
  return render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <ConnectionsOverview hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
}

/** Opens a Radix menu, which listens for the pointer, and picks one of its items. */
export async function pickFromMenu(trigger: HTMLElement, item: string | RegExp): Promise<void> {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  const found = await waitFor(() => {
    const [match] = ['menuitem', 'menuitemradio', 'menuitemcheckbox'].flatMap((role) =>
      screen.queryAllByRole(role, { name: item })
    )
    if (!match) {
      throw new Error(`No menu item ${String(item)}`)
    }
    return match
  })
  fireEvent.click(found)
}

export async function openAccount(name: string, index = 0): Promise<void> {
  // Until the host answers, every service still offers Connect.
  await screen.findAllByRole('button', { name: /^More actions for/ })
  const buttons = await screen.findAllByRole('button', { name: `Who can use ${name}` })
  const button = buttons[index]
  if (!button) {
    throw new Error(`No row ${index} for ${name}`)
  }
  fireEvent.click(button)
}

export const dialog = async () => within(await screen.findByRole('dialog'))
