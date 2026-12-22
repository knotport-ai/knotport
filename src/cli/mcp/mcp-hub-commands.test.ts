import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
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
const warn = vi.spyOn(console, 'error')
const HANDLERS = { ...MCP_ATTACH_HANDLERS, ...MCP_CLIENTS_HANDLERS, ...MCP_DOCTOR_HANDLERS }
const run = (command: string, flags: Record<string, string | boolean>) =>
  HANDLERS[command]!({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers use only the client's call.
    client: { call } as unknown as RuntimeClient,
    flags: new Map(Object.entries(flags)),
    cwd: '/work/app',
    json: false
  })
const terminal = (is: boolean): void => {
  for (const stream of [process.stdin, process.stdout]) {
    Object.defineProperty(stream, 'isTTY', { value: is, configurable: true })
  }
}
const printed = (): string => log.mock.calls.flat().join('\n')

beforeEach(() => {
  log.mockReset().mockImplementation(() => undefined)
  warn.mockReset().mockImplementation(() => undefined)
  call.mockReset()
  terminal(false)
})
const streams = [process.stdin, process.stdout].map(
  (stream) => [stream, Object.getOwnPropertyDescriptor(stream, 'isTTY')] as const
)
afterAll(() => {
  for (const [stream, own] of streams) {
    Reflect.deleteProperty(stream, 'isTTY')
    if (own) {
      Object.defineProperty(stream, 'isTTY', own)
    }
  }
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
  expect(warn.mock.calls.flat().join()).toContain('holds a client token')
})

it('narrows, or sets what needs no yes, without a terminal', async () => {
  await expect(
    run('mcp grant', { client: 'claude', group: 'gmail', access: 'write' })
  ).rejects.toThrow('off, read, ask, auto')
  expect(call).not.toHaveBeenCalled()
  call.mockResolvedValue({ result: { label: 'Claude Code', groups: [], lastSeenAt: null } })
  await run('mcp grant', { client: 'claude', group: 'apple-calendar', access: 'off' })
  await run('mcp grant', { client: 'claude', group: 'gmail', access: 'ask' })
  await run('mcp grant', { client: 'claude', group: 'gmail', access: 'read' })
  expect(call).toHaveBeenCalledWith('mcpHub.clients.setGrant', {
    client: 'claude',
    group: 'gmail',
    mode: 'read'
  })
})

it.each([
  ['mcp grant', { client: 'claude', group: 'gmail', access: 'auto' }],
  ['mcp grant', { client: 'claude', group: 'github', access: 'auto', repo: 'owner/repo' }],
  ['mcp grant', { client: 'claude', group: 'apple-calendar', access: 'read' }],
  ['mcp grant', { client: 'claude', group: 'apple-contacts', access: 'ask' }]
] as const)('%s %o is refused without a terminal, --yes or not', async (command, flags) => {
  call.mockResolvedValue({ result: { label: 'Claude Code', groups: [], lastSeenAt: null } })
  for (const more of [{ yes: false }, { yes: true }]) {
    await expect(run(command, { ...flags, ...more })).rejects.toThrow(
      /interactive terminal, even with --yes[^]*Settings → Connections/
    )
  }
  // A terminal on one side only is a pipe, not a person.
  Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true })
  await expect(run(command, { ...flags, yes: true })).rejects.toThrow('interactive terminal')
  expect(call).not.toHaveBeenCalled()

  terminal(true)
  await run(command, { ...flags, yes: true })
  expect(call).toHaveBeenCalledTimes(1)
})

it('attaches an agent again with the Apple access kept for it only at a terminal', async () => {
  const kept: HubAttachAnswer = { ...PLAN, offered: ['gmail', 'apple-calendar'] }
  call.mockResolvedValue({ result: kept })
  await expect(run('mcp attach', { agent: 'claude', yes: true })).rejects.toThrow(
    'interactive terminal'
  )
  expect(call.mock.calls.every(([, params]) => params.dryRun === true)).toBe(true)
  terminal(true)
  await run('mcp attach', { agent: 'claude', yes: true })
  expect(call.mock.lastCall?.[1]).toMatchObject({ dryRun: false })

  // A new token for an agent attached now gives it nothing more.
  terminal(false)
  call.mockResolvedValue({ result: { ...kept, clientId: 'ext_1' } })
  await run('mcp attach', { agent: 'claude', yes: true, rotate: true })
  expect(call.mock.lastCall?.[1]).toMatchObject({ dryRun: false })
})

it('says that an Apple group served from now on starts off', async () => {
  const own = { to: { kind: 'local-mcp', name: 'apple-mcp' }, managed: true }
  const groups = [{ group: 'apple-calendar', mode: 'off', isDefault: true, own }]
  call.mockResolvedValue({ result: { id: 'ext_1', label: 'Claude Code', groups } })
  await run('mcp manage', { client: 'claude', group: 'apple-calendar' })
  expect(printed()).toContain('starts off. Run knotport mcp grant ext_1 apple-calendar read')
})

it('fails the doctor when something needs fixing', async () => {
  call.mockResolvedValue({ result: { checks: [{ ok: false, about: 'Gmail', detail: 'none' }] } })
  await run('mcp doctor', {})
  expect(printed()).toBe('fix\tGmail: none')
  expect(process.exitCode).toBe(1)
})
