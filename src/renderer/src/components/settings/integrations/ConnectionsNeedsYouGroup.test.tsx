// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSharedTaskRequests } from '@/components/bots/items/shared-task-requests-store'
import { APPROVALS } from './connections-pane.test-fixture'
import { fakeHost, renderConnections } from './connections-page-test-harness'

let host = fakeHost()
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (target: unknown, method: string, params?: Record<string, unknown>) =>
    host.call(target, method, params)
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

beforeEach(() => {
  host = fakeHost()
})
afterEach(cleanup)

const row = async (): Promise<HTMLElement> => {
  await screen.findByText(/Claude Code wants to/)
  const found = document.querySelector<HTMLElement>('[data-connection-approval="ask-1"]')
  if (!found) {
    throw new Error('No approval row')
  }
  return found
}

function ChatPill(): React.JSX.Element {
  return <output>{`in chat: ${useSharedTaskRequests().approvals.length}`}</output>
}

describe('writes waiting for the owner', () => {
  it('names who asks and shows the whole message before the buttons', async () => {
    renderConnections()
    const asked = await row()
    expect(
      within(asked).getByText('Claude Code wants to send “Agenda for Thursday” to sam@example.com')
    ).toBeTruthy()
    expect(asked.textContent).not.toContain('ext_claude')
    const details = within(asked).getByRole('button', { name: 'What it will send' })
    expect(details.getAttribute('aria-expanded')).toBe('true')
    expect(within(asked).getByText(/release status, open reviews/)).toBeTruthy()
    for (const name of ['Decline', 'Approve once']) {
      expect(within(asked).getByRole('button', { name }).className).not.toMatch(
        /(?:^|\s)bg-(?:primary|secondary|destructive)/
      )
    }
  })

  it.each([
    ['Approve once', 'contextAdapters.approveWriteRequest', 'approved'],
    ['Decline', 'contextAdapters.rejectWriteRequest', 'rejected']
  ])('%s answers everywhere the request shows', async (button, method, status) => {
    const [first, second] = APPROVALS
    host = fakeHost({
      [method]: () => {
        host.answers['bots.items.owner.sharedRequests'] = { tasks: [], approvals: [second] }
        return { request: { ...first, status } }
      }
    })
    renderConnections()
    render(<ChatPill />)
    fireEvent.click(within(await row()).getByRole('button', { name: button }))
    await waitFor(() => expect(screen.getByText('in chat: 1')).toBeTruthy())
    expect(screen.queryByText(/Claude Code wants to/)).toBeNull()
    expect(host.calls(method)).toEqual([expect.objectContaining({ version: first!.createdAt })])
  })
})
