// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { fakeHost, pickFromMenu, renderConnections } from './connections-page-test-harness'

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
})
