// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DISCOVERED } from './connections-pane.test-fixture'
import { fakeHost, pickFromMenu, renderConnections } from './connections-page-test-harness'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'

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

const share = (name: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: `Share ${name}` })
const shared = () => host.calls('mcpHub.discovered.share')

describe('discovered MCP servers', () => {
  it.each([
    ['Codex', { kind: 'client', id: 'ext_codex' }],
    ['Planner', { kind: 'bot', id: 'planner' }]
  ])('shares one with %s', async (name, target) => {
    renderConnections()
    await pickFromMenu(await share('weather'), name)
    await waitFor(() => expect(shared()).toEqual([{ key: 'both:weather', target, on: true }]))
  })

  it('says who it is shared with and stops sharing it', async () => {
    renderConnections()
    expect(await screen.findByText('Shared with Codex and Inbox Bot')).toBeTruthy()
    await pickFromMenu(await share('docs'), 'Codex')
    await waitFor(() =>
      expect(shared()).toEqual([
        { key: 'claude:docs', target: { kind: 'client', id: 'ext_codex' }, on: false }
      ])
    )
  })

  it('cannot be shared with an agent that has the server, or outside its project', async () => {
    renderConnections()
    fireEvent.pointerDown(await share('schema'), { button: 0 })
    const own = await screen.findByRole('menuitemcheckbox', { name: /Codex.*Already has its own/ })
    const folder = screen.getByRole('menuitemcheckbox', {
      name: /Claude Code.*Only works in its project/
    })
    for (const item of [own, folder]) {
      expect(item.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(item)
    }
    expect(shared()).toEqual([])
  })

  it('marks Claude’s own connectors and offers no sharing for them', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    renderConnections()
    expect(await screen.findAllByText('Claude-only')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Share Gmail' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Share Notion' })).toBeNull()
    // Gmail has an account on this computer; Notion does not.
    const links = screen.getAllByRole('button', { name: 'Use the shared account' })
    expect(links).toHaveLength(1)
    fireEvent.click(links[0]!)
    expect(scrolled.mock.contexts[0]).toHaveProperty('id', 'integrations-google')
    scrolled.mockRestore()
  })

  it('names the agents whose settings could not be read', async () => {
    host = fakeHost({
      'mcpHub.discovered.list': { servers: [], claudeCloud: [], unreadable: ['cursor'] }
    })
    renderConnections()
    expect(await screen.findByText(/couldn’t read the MCP settings of Cursor/)).toBeTruthy()
  })

  it('says only that some agents could not be read when a scan finds none, with one Rescan', async () => {
    host = fakeHost({
      'mcpHub.discovered.list': { servers: [], claudeCloud: [], unreadable: ['cursor'] }
    })
    renderConnections()
    const group = within(await discoveredGroup())
    expect(await group.findByText(/couldn’t read the MCP settings of Cursor/)).toBeTruthy()
    expect(group.queryByText('No MCP servers found yet')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Rescan' })).toHaveLength(1)
  })

  it.each([
    ['servers', DISCOVERED, 'weather'],
    ['none', { servers: [], claudeCloud: [], unreadable: [] }, 'No MCP servers found yet']
  ])('keeps a scan of %s through a refused Rescan and says so once', async (_, answer, kept) => {
    let refuse = false
    host = fakeHost({
      'mcpHub.discovered.list': () => {
        if (refuse) {
          throw new Error('scan refused')
        }
        return answer
      }
    })
    renderConnections()
    const group = within(await discoveredGroup())
    expect((await group.findAllByText(kept)).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Rescan' })).toHaveLength(1)
    const scans = host.calls('mcpHub.discovered.list').length

    refuse = true
    fireEvent.click(screen.getByRole('button', { name: 'Rescan' }))
    const notice = await group.findByText('Couldn’t refresh MCP servers. Showing the last read.')
    expect(host.calls('mcpHub.discovered.list')).toHaveLength(scans + 1)
    expect(notice.getAttribute('role')).toBe('status')
    expect(group.getAllByText('Couldn’t refresh MCP servers. Showing the last read.')).toHaveLength(
      1
    )
    expect(group.getAllByText(kept).length).toBeGreaterThan(0)

    refuse = false
    fireEvent.click(screen.getByRole('button', { name: 'Rescan' }))
    await waitFor(() => expect(host.calls('mcpHub.discovered.list')).toHaveLength(scans + 2))
    await waitFor(() =>
      expect(
        shownText(group.queryByText('Couldn’t refresh MCP servers. Showing the last read.'))
      ).toBe(false)
    )
  })
})

const discoveredGroup = (): Promise<HTMLElement> =>
  waitFor(() => {
    const group = document.getElementById(INTEGRATION_SETTING_TARGET_IDS.discoveredMcp)
    if (!group) {
      throw new Error('No discovered MCP group')
    }
    return group
  })

/** Whether the text is on screen: there, and not in a closed notice slot. */
const shownText = (element: HTMLElement | null): boolean =>
  element !== null && element.closest('[hidden], [inert]') === null
