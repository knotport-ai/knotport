// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { CLIENTS, PLAN } from './connections-pane.test-fixture'
import {
  dialog,
  fakeHost,
  openAccount,
  pickFromMenu,
  renderConnections
} from './connections-page-test-harness'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import { setupEntryText } from './SetupEntry'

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

const FULL_TOKEN = 'kp_mcp_v1.abcdefghijklmnopqrstuvwxyz'
const expectNoToken = (): void => expect(document.body.textContent).not.toMatch(/kp_mcp_v1\.[^…"]/)
const more = (name: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: `More actions for ${name}` })

describe('attaching an agent', () => {
  it('shows what would be written and seen, and writes only once agreed', async () => {
    host = fakeHost({
      'mcpHub.clients.attach': {
        ...PLAN,
        entry: { ...PLAN.entry, env: { KNOTPORT_MCP_TOKEN: FULL_TOKEN } }
      }
    })
    renderConnections()
    fireEvent.click(await screen.findByRole('button', { name: 'Attach an agent' }))
    const steps = await dialog()
    fireEvent.click(steps.getByRole('button', { name: 'Cursor' }))
    expect(await steps.findByText('~/.cursor/mcp.json')).toBeTruthy()
    expect(steps.getByText('Skipped: Cursor already has its own “linear”')).toBeTruthy()
    expect(steps.getAllByText('Ask on write')).toHaveLength(PLAN.offered.length)
    expectNoToken()
    expect(host.calls('mcpHub.clients.attach')).toEqual([{ agent: 'cursor', dryRun: true }])

    fireEvent.click(steps.getByRole('switch', { name: 'Linear: Serve through Knotport instead' }))
    fireEvent.click(steps.getByRole('button', { name: 'Add to Cursor' }))
    await waitFor(() =>
      expect(host.calls('mcpHub.clients.attach')[1]).toEqual({
        agent: 'cursor',
        manage: ['linear']
      })
    )
  })

  it('keeps raw attach-plan errors and secrets behind Details', async () => {
    const fakeSecret = 'sk-reviewfake0123456789abcdefXYZ'
    host = fakeHost({
      'mcpHub.clients.attach': () => {
        throw new Error(`hub refused attach plan: ${fakeSecret}`)
      }
    })
    renderConnections()
    fireEvent.click(await screen.findByRole('button', { name: 'Attach an agent' }))
    const steps = await dialog()
    fireEvent.click(steps.getByRole('button', { name: 'Cursor' }))
    expect(await steps.findByText('Couldn’t load the attach plan')).toBeTruthy()
    expect(steps.getByText('Nothing was lost; try again in a moment.')).toBeTruthy()
    expect(steps.queryByText(/hub refused attach plan/i)).toBeNull()
    expect(steps.queryByText(new RegExp(fakeSecret))).toBeNull()
    fireEvent.click(steps.getByRole('button', { name: 'Details' }))
    expect(steps.queryByText(new RegExp(fakeSecret))).toBeNull()
    expect(steps.getByText(/hub refused attach plan/i)).toBeTruthy()
    expect(steps.getByRole('button', { name: 'Add to Cursor' }).hasAttribute('disabled')).toBe(true)
  })

  it('shows HubAttachRefusal sentences directly and uses curated copy with redacted Details for other attach errors', async () => {
    const refusalText =
      "You changed Knotport's entry in ~/.cursor/mcp.json, so it was left as it is."
    let attachAttempt = 0
    host = fakeHost({
      'mcpHub.clients.attach': (params) => {
        if (params?.dryRun) {
          return PLAN
        }
        attachAttempt += 1
        if (attachAttempt === 1) {
          throw new RuntimeRpcCallError({
            id: 'req-attach-1',
            ok: false,
            error: { code: 'invalid_argument', message: refusalText }
          })
        }
        throw new Error('ENOSPC: disk full token=sk-reviewfake0123456789abcdefXYZ')
      }
    })
    renderConnections()
    fireEvent.click(await screen.findByRole('button', { name: 'Attach an agent' }))
    const steps = await dialog()
    fireEvent.click(steps.getByRole('button', { name: 'Cursor' }))
    expect(await steps.findByText('~/.cursor/mcp.json')).toBeTruthy()

    // First attempt: structured invalid_argument (HubAttachRefusal) keeps the hub's refusal sentence visible.
    fireEvent.click(steps.getByRole('button', { name: 'Add to Cursor' }))
    expect(await steps.findByText(refusalText)).toBeTruthy()
    expect(steps.queryByRole('button', { name: 'Details' })).toBeNull()

    // Second attempt: non-refusal error shows curated copy with redacted Details.
    fireEvent.click(steps.getByRole('button', { name: 'Add to Cursor' }))
    expect(await steps.findByText('Couldn’t add Knotport to Cursor.')).toBeTruthy()
    expect(steps.queryByText(/ENOSPC|sk-reviewfake/)).toBeNull()
    fireEvent.click(steps.getByRole('button', { name: 'Details' }))
    expect(steps.getByText(/ENOSPC: disk full/)).toBeTruthy()
    expect(steps.queryByText(/sk-reviewfake0123456789abcdefXYZ/)).toBeNull()
  })
})

describe('an attached agent', () => {
  it('serves a service it has its own server for only after the owner agrees', async () => {
    renderConnections()
    await openAccount('Claude Code')
    fireEvent.click(await screen.findByRole('button', { name: 'Serve through Knotport' }))
    const asked = await dialog()
    expect(asked.getByText(/will see two sets of GitHub tools/)).toBeTruthy()
    expect(host.calls('mcpHub.clients.setManaged')).toEqual([])
    fireEvent.click(asked.getByRole('button', { name: 'Serve through Knotport' }))
    await waitFor(() =>
      expect(host.calls('mcpHub.clients.setManaged')).toEqual([
        { client: 'ext_claude', group: 'github', managed: true }
      ])
    )
  })

  it('hides the key in its setup entry', async () => {
    host = fakeHost({
      'mcpHub.clients.entry': {
        file: '~/.claude.json',
        entryName: 'knotport',
        entry: { command: 'knotport', env: { KNOTPORT_MCP_TOKEN: FULL_TOKEN } }
      }
    })
    renderConnections()
    await pickFromMenu(await more('Claude Code'), 'Show setup entry')
    expect(await (await dialog()).findByText(/KNOTPORT_MCP_TOKEN/)).toBeTruthy()
    expectNoToken()
    expect(setupEntryText('knotport', { url: `http://x/?k=${FULL_TOKEN}` })).toContain(
      'kp_mcp_v1.…'
    )
  })

  it('is detached after the owner agrees', async () => {
    host = fakeHost({ 'mcpHub.clients.detach': { entry: 'removed' } })
    renderConnections()
    await pickFromMenu(await more('Codex'), 'Detach…')
    const asked = await dialog()
    expect(
      asked.getByText(
        'Removes Knotport’s entry from ~/.codex/config.toml and stops Codex from using your accounts. Nothing else in that file changes.'
      )
    ).toBeTruthy()
    fireEvent.click(asked.getByRole('button', { name: 'Detach' }))
    await waitFor(() =>
      expect(host.calls('mcpHub.clients.detach')).toEqual([{ client: 'ext_codex' }])
    )
  })

  it.each([
    ['Remove it anyway', [{ client: 'ext_codex' }, { client: 'ext_codex', force: true }]],
    ['Leave the file', [{ client: 'ext_codex' }]]
  ])('asks about an entry the owner changed: %s', async (choice, expected) => {
    host = fakeHost({ 'mcpHub.clients.detach': { entry: 'edited' } })
    renderConnections()
    await pickFromMenu(await more('Codex'), 'Detach…')
    fireEvent.click((await dialog()).getByRole('button', { name: 'Detach' }))
    fireEvent.click(await screen.findByRole('button', { name: choice }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(host.calls('mcpHub.clients.detach')).toEqual(expected)
  })
})

describe('the external agents list', () => {
  const NOTICE = 'Couldn’t refresh external agents. Showing the last read.'
  it.each([
    ['agents', CLIENTS, 'Claude Code'],
    ['none', [], 'No external agents yet']
  ])('keeps a list of %s through a refused refresh and says so once', async (_, clients, kept) => {
    let refuse = false
    host = fakeHost({
      'mcpHub.clients.list': () => {
        if (refuse) {
          throw new Error('list refused')
        }
        return { clients }
      }
    })
    renderConnections()
    const group = within(
      await waitFor(() => {
        const found = document.getElementById(INTEGRATION_SETTING_TARGET_IDS.externalAgents)
        if (!found) {
          throw new Error('No external agents group')
        }
        return found
      })
    )
    expect((await group.findAllByText(kept)).length).toBeGreaterThan(0)
    expect(group.queryByText(NOTICE)).toBeNull()
    const reads = host.calls('mcpHub.clients.list').length

    refuse = true
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    const notice = await group.findByText(NOTICE)
    expect(host.calls('mcpHub.clients.list')).toHaveLength(reads + 1)
    expect(notice.getAttribute('role')).toBe('status')
    expect(group.getAllByText(NOTICE)).toHaveLength(1)
    expect(group.getAllByText(kept).length).toBeGreaterThan(0)

    refuse = false
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => {
      const left = group.queryByText(NOTICE)
      expect(left === null || left.closest('[hidden], [inert]') !== null).toBe(true)
    })
  })
})
