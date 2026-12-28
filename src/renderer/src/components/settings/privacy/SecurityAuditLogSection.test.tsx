// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ContextAuditRecord } from '../../../../../shared/context-adapters/types'
import { SecurityAuditLogSection, securityAuditLogs } from './SecurityAuditLogSection'

const callRuntimeRpcMock = vi.fn()

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  }
}))

const SAMPLE_LOGS: ContextAuditRecord[] = [
  {
    id: 'audit-1',
    timestamp: Date.UTC(2026, 11, 9, 18, 30, 0),
    botId: 'release-bot',
    connectorId: 'github',
    operation: 'write',
    decision: 'requires_approval',
    reason: 'requires_write_approval',
    callerIsOwner: true,
    purpose: 'Comment on release checklist PR'
  },
  {
    id: 'audit-2',
    timestamp: Date.UTC(2026, 11, 9, 18, 45, 0),
    botId: 'triage-bot',
    connectorId: 'gmail',
    operation: 'read',
    decision: 'deny',
    reason: 'non_owner_denied',
    callerIsOwner: false,
    purpose: 'Read inbox threads'
  },
  {
    id: 'audit-3',
    timestamp: Date.UTC(2026, 11, 9, 19, 0, 0),
    botId: 'ops-bot',
    connectorId: 'linear',
    operation: 'read',
    decision: 'allow',
    reason: 'allowed',
    callerIsOwner: true,
    purpose: 'Fetch open sprint issues'
  }
]

beforeEach(() => {
  securityAuditLogs.entries.clear()
  callRuntimeRpcMock.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('SecurityAuditLogSection', () => {
  it('loads audit logs via contextAdapters.listAuditLogs and renders verdicts, actors, and timestamps', async () => {
    callRuntimeRpcMock.mockResolvedValue({ logs: SAMPLE_LOGS })

    const { container } = render(<SecurityAuditLogSection />)

    expect(await screen.findByText('Linear · Read · Fetch open sprint issues')).toBeTruthy()
    expect(screen.getByText('Gmail · Read · Read inbox threads')).toBeTruthy()
    expect(screen.getByText('GitHub · Write · Comment on release checklist PR')).toBeTruthy()

    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'contextAdapters.listAuditLogs',
      { limit: 200 }
    )

    expect(screen.getAllByText('Owner')).toHaveLength(2)
    expect(screen.getByText('Non-owner')).toBeTruthy()
    expect(container.querySelectorAll('time')).toHaveLength(3)
    expect(container.querySelector('.uppercase')).toBeNull()
  })

  it('filters entries by verdict and by bot/connector search query', async () => {
    callRuntimeRpcMock.mockResolvedValue({ logs: SAMPLE_LOGS })

    render(<SecurityAuditLogSection />)
    await screen.findByText('Linear · Read · Fetch open sprint issues')

    fireEvent.click(screen.getByRole('radio', { name: 'Denied' }))
    expect(screen.getByText('Gmail · Read · Read inbox threads')).toBeTruthy()
    expect(screen.queryByText('Linear · Read · Fetch open sprint issues')).toBeNull()
    expect(screen.queryByText('GitHub · Write · Comment on release checklist PR')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'Asked' }))
    expect(screen.getByText('GitHub · Write · Comment on release checklist PR')).toBeTruthy()
    expect(screen.queryByText('Gmail · Read · Read inbox threads')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    const searchInput = screen.getByLabelText('Filter by bot or connector')
    fireEvent.change(searchInput, { target: { value: 'release-bot' } })
    expect(screen.getByText('GitHub · Write · Comment on release checklist PR')).toBeTruthy()
    expect(screen.queryByText('Linear · Read · Fetch open sprint issues')).toBeNull()

    fireEvent.change(searchInput, { target: { value: 'does-not-exist' } })
    expect(screen.getByText('No audit events match your current filters.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByText('Linear · Read · Fetch open sprint issues')).toBeTruthy()
  })

  it('exports the currently filtered audit log entries as JSON', async () => {
    callRuntimeRpcMock.mockResolvedValue({ logs: SAMPLE_LOGS })
    const onExportJson = vi.fn()

    render(<SecurityAuditLogSection onExportJson={onExportJson} />)
    await screen.findByText('Linear · Read · Fetch open sprint issues')

    fireEvent.click(screen.getByRole('radio', { name: 'Allowed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }))

    expect(onExportJson).toHaveBeenCalledTimes(1)
    const exported = onExportJson.mock.calls[0]?.[0] as ContextAuditRecord[]
    expect(exported).toHaveLength(1)
    expect(exported[0]?.id).toBe('audit-3')
  })

  it('renders a calm empty state when no audit logs exist', async () => {
    callRuntimeRpcMock.mockResolvedValue({ logs: [] })

    render(<SecurityAuditLogSection />)

    expect(await screen.findByText('No security audit events recorded yet.')).toBeTruthy()
    const exportButton = screen.getByRole('button', { name: 'Export JSON' }) as HTMLButtonElement
    expect(exportButton.disabled).toBe(true)
  })

  it('renders a user-friendly error state without exposing raw RPC method names and supports retry', async () => {
    callRuntimeRpcMock
      .mockRejectedValueOnce(new Error('RPC contextAdapters.listAuditLogs failed: ECONNREFUSED'))
      .mockResolvedValueOnce({ logs: SAMPLE_LOGS })

    render(<SecurityAuditLogSection />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load security audit history right now.')
    expect(alert.textContent).not.toContain('contextAdapters.listAuditLogs')
    expect(alert.textContent).not.toContain('ECONNREFUSED')

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(screen.getByText('Linear · Read · Fetch open sprint issues')).toBeTruthy()
    })
  })

  it('shows and exports nothing once its server is removed, whatever still arrives', async () => {
    const target = { kind: 'environment', environmentId: 'removed-server' } as const
    const late = Promise.withResolvers<{ logs: ContextAuditRecord[] }>()
    callRuntimeRpcMock.mockResolvedValueOnce({ logs: [SAMPLE_LOGS[0]] })
    const onExportJson = vi.fn()
    const section = (available: boolean) => (
      <SecurityAuditLogSection hostScope={{ target, available }} onExportJson={onExportJson} />
    )
    const { rerender, unmount } = render(section(true))
    await screen.findByText('GitHub · Write · Comment on release checklist PR')
    callRuntimeRpcMock.mockReturnValueOnce(late.promise)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    const showsNothing = (): void => {
      expect(screen.queryByText(/release checklist|Read inbox threads/)).toBeNull()
      expect(screen.getByRole('alert').textContent).toContain('Audit history is unavailable')
      const exportButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Export JSON' })
      expect(exportButton.disabled).toBe(true)
      fireEvent.click(exportButton)
      expect(onExportJson).not.toHaveBeenCalled()
    }
    rerender(section(false))
    showsNothing()
    await act(async () => late.resolve({ logs: SAMPLE_LOGS }))
    showsNothing()
    const cached = [...securityAuditLogs.entries.values()].flatMap(
      ({ snapshot }) => snapshot.data ?? []
    )
    expect(cached.map(({ id }) => id)).toEqual(['audit-1'])

    unmount()
    render(section(false))
    showsNothing()
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(2)
  })
})
