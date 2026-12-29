// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PtyManagementSession } from '../../../../../../preload/api/terminal/pty-management-api'
import { ManageSessionsSection, sessionLists } from './ManageSessionsSection'

vi.mock('../../developer-permissions/TerminalTccAttributionNotice', () => ({
  TerminalTccAttributionNotice: () => null
}))

type Listing = { sessions: PtyManagementSession[]; degraded: boolean }

function listing(...ids: string[]): Listing {
  return {
    sessions: ids.map((sessionId) => ({
      sessionId,
      state: 'running',
      shellState: 'ready',
      isAlive: true,
      pid: 1,
      cwd: `/home/fixture/${sessionId}`,
      cols: 80,
      rows: 24,
      createdAt: 0,
      protocolVersion: 1
    })),
    degraded: false
  }
}

const listSessions = vi.fn<() => Promise<Listing>>()

function heldListing() {
  const held = Promise.withResolvers<Listing>()
  listSessions.mockReturnValueOnce(held.promise)
  return held
}

async function open() {
  const view = render(
    <TooltipProvider>
      <ManageSessionsSection />
    </TooltipProvider>
  )
  await act(async () => {})
  return view
}

const listed = (id: string): boolean => screen.queryByTitle(id) !== null

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sessionLists.entries.clear()
  listSessions.mockReset()
  vi.stubGlobal('api', { pty: { management: { listSessions } } })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the newer list when a closed page\u2019s slow read answers last', async () => {
  listSessions.mockResolvedValueOnce(listing('one'))
  const first = await open()
  const slow = heldListing()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  first.unmount()

  const fast = heldListing()
  await open()
  await act(async () => fast.resolve(listing('one', 'two')))
  expect(listed('two')).toBe(true)
  await act(async () => slow.resolve(listing('gone')))
  expect([listed('one'), listed('two'), listed('gone')]).toEqual([true, true, false])
})

it('says in place that a read failed, and keeps the rows', async () => {
  listSessions.mockResolvedValueOnce(listing('one'))
  await open()
  listSessions.mockRejectedValueOnce(new Error('service busy'))
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await act(async () => {})
  // In the person's words; the read logs the service's own message.
  expect(screen.getByRole('alert').textContent).toBe('Couldn’t load sessions')
  expect(document.body.textContent).not.toContain('service busy')
  expect(listed('one')).toBe(true)
})

it('does not call the list empty when it was never read', async () => {
  listSessions.mockRejectedValueOnce(new Error('service busy'))
  await open()
  // The failed state stands where the rows would be, with another try; no notice repeats it above.
  expect(screen.getByRole('status').textContent).toBe('Couldn’t load sessions')
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  // One way to try again: the header's refresh keeps its place unseen.
  expect(screen.getByRole('button', { name: 'Refresh' }).closest('.invisible')).not.toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText('No sessions yet')).toBeNull()
  expect(screen.queryByText('Loading sessions')).toBeNull()
  expect(document.body.textContent).not.toContain('service busy')
})
