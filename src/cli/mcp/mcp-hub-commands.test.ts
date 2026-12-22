import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HubAttachAnswer } from '../../shared/mcp-hub/hub-client-views'
import type { RuntimeClient } from '../runtime/client'
import { MCP_ATTACH_HANDLERS } from './mcp-attach'
import { MCP_CLIENTS_HANDLERS } from './mcp-clients'
import { MCP_DOCTOR_HANDLERS } from './mcp-doctor'

const PLAN: HubAttachAnswer = {
  status: 'planned',
  agent: 'claude',
  label: 'Claude Code',
  file: '/home/me/.claude.json',
  entryName: 'knotport',
  entry: { command: '/opt/knotport', env: { KNOTPORT_MCP_CLIENT_TOKEN: 'kp_mcp_v1.…' } },
  offered: ['gmail'],
  skipped: [{ group: 'github', to: { kind: 'local-mcp', name: 'github' } }]
}

const call = vi.fn()
const log = vi.spyOn(console, 'log')
const HANDLERS = { ...MCP_ATTACH_HANDLERS, ...MCP_CLIENTS_HANDLERS, ...MCP_DOCTOR_HANDLERS }
const run = (command: string, flags: Record<string, string | boolean>) =>
  HANDLERS[command]!({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers use only the client's call.
    client: { call } as unknown as RuntimeClient,
    flags: new Map(Object.entries(flags)),
    cwd: '/work/app',
    json: false
  })
const printed = (): string => log.mock.calls.flat().join('\n')

beforeEach(() => {
  log.mockReset().mockImplementation(() => undefined)
  call.mockReset()
})
afterEach(() => {
  process.exitCode = undefined
})

it('shows the plan and writes nothing without a yes', async () => {
  call.mockResolvedValue({ result: PLAN })
  await expect(run('mcp attach', { agent: 'claude' })).rejects.toThrow(
    /Skipped GitHub: Claude Code already has its own "github"[^]*Add --yes/
  )
  await run('mcp attach', { agent: 'claude', 'dry-run': true })
  expect(printed()).toContain('Nothing was changed.')
  expect(call.mock.calls.every(([, params]) => params.dryRun === true)).toBe(true)
})

it('attaches with --yes, in the project only when told to', async () => {
  call.mockImplementation(async (_method, { dryRun }) => ({
    result: dryRun ? PLAN : { ...PLAN, status: 'attached', clientId: 'ext_1' }
  }))
  await run('mcp attach', { agent: 'claude', yes: true, manage: 'github', scope: 'project' })
  expect(call).toHaveBeenLastCalledWith(
    'mcpHub.clients.attach',
    expect.objectContaining({ manage: ['github'], projectPath: '/work/app', dryRun: false })
  )
  expect(printed()).toContain('Attached Claude Code as ext_1')
})

it('asks before an agent may write without asking', async () => {
  await expect(
    run('mcp grant', { client: 'claude', group: 'github', access: 'auto', repo: 'owner/repo' })
  ).rejects.toThrow('Add --yes')
  await expect(
    run('mcp grant', { client: 'claude', group: 'apple-calendar', access: 'read' })
  ).rejects.toThrow('Add --yes')
  await expect(
    run('mcp grant', { client: 'claude', group: 'gmail', access: 'write' })
  ).rejects.toThrow('off, read, ask, auto')
  expect(call).not.toHaveBeenCalled()
  call.mockResolvedValue({ result: { label: 'Claude Code', groups: [], lastSeenAt: null } })
  await run('mcp grant', { client: 'claude', group: 'gmail', access: 'read' })
  expect(call).toHaveBeenCalledWith('mcpHub.clients.setGrant', {
    client: 'claude',
    group: 'gmail',
    mode: 'read'
  })
})

it('fails the doctor when something needs fixing', async () => {
  call.mockResolvedValue({ result: { checks: [{ ok: false, about: 'Gmail', detail: 'none' }] } })
  await run('mcp doctor', {})
  expect(printed()).toBe('fix\tGmail: none')
  expect(process.exitCode).toBe(1)
})
