import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { ORCHESTRATION_CONTRACT_RUNTIME_CAPABILITY } from '../../../shared/orchestration/orchestration-runtime-capabilities'
import { getRuntimeMetadataPath } from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { RuntimeClientError, RuntimeRpcFailureError } from '../../runtime/connection/types'
import { reconcileWorkerStartTimeout } from './worker-start-timeout'
import { RuntimeClient } from '../../runtime/client'
import { ORCHESTRATION_WORKER_LAUNCH_HANDLER } from './worker-launch-handler'

test('a lost worker-start reply returns the original receipt without another start', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'knotport-worker-'))
  const windows = process.platform === 'win32'
  const endpoint = windows
    ? `\\\\.\\pipe\\knotport-worker-${randomUUID()}`
    : join(profile, 'runtime.sock')
  const runtimeId = 'worker-test-runtime'
  const receipt = { dispatchId: 'dispatch:original', taskId: 'task:original', state: 'ready' }
  const calls: {
    id: string
    method: string
    orchestrationRequestId?: string
    params?: { request?: string }
  }[] = []
  const server = createServer((socket) => {
    socket.setEncoding('utf8')
    let input = ''
    socket.on('data', (chunk: string) => {
      input += chunk
      if (!input.endsWith('\n')) {
        return
      }
      const request: (typeof calls)[number] = JSON.parse(input)
      calls.push(request)
      const reply = (result: unknown) => {
        const output = JSON.stringify({ id: request.id, ok: true, result, _meta: { runtimeId } })
        socket.end(`${output}\n`)
      }
      switch (request.method) {
        case 'status.get':
          reply({ capabilities: [ORCHESTRATION_CONTRACT_RUNTIME_CAPABILITY] })
          break
        case 'orchestration.workerStart':
          // The host accepted the start but the client never received its reply.
          vi.advanceTimersByTime(60_000)
          break
        case 'orchestration.requestShow':
          reply({
            requestId: calls.find((call) => call.method === 'orchestration.workerStart')
              ?.orchestrationRequestId,
            method: 'orchestration.workerStart',
            state: 'completed',
            receipt
          })
          break
        default:
          socket.destroy()
      }
    })
  })
  const output = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    server.listen(endpoint)
    await once(server, 'listening')
    await writeFile(
      getRuntimeMetadataPath(profile),
      JSON.stringify({
        runtimeId,
        pid: process.pid,
        authToken: 'fixture',
        startedAt: Date.now(),
        transports: [{ kind: windows ? 'named-pipe' : 'unix', endpoint }]
      }),
      { mode: 0o600 }
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const client = new RuntimeClient(profile, 1_000, null, null)
    const flags = new Map<string, string | boolean>([
      ['agent', 'codex'],
      ['task', receipt.taskId],
      ['from', 'term_fixture'],
      ['timeout-ms', '1'],
      ['full', true]
    ])
    await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
      flags,
      client,
      cwd: profile,
      json: true
    })

    expect(calls.map(({ method }) => method)).toEqual([
      'status.get',
      'orchestration.workerStart',
      'orchestration.requestShow'
    ])
    const requestId = calls[1]?.orchestrationRequestId
    expect(requestId).toEqual(expect.any(String))
    expect(calls[2]?.params).toEqual({ request: requestId })
    expect(calls[2]?.orchestrationRequestId).toBeUndefined()
    expect(JSON.parse(output.mock.calls[0]?.[0])).toMatchObject({ result: receipt })
  } finally {
    vi.useRealTimers()
    output.mockRestore()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(profile, { recursive: true })
  }
})

const requestId = randomUUID()
const method = 'orchestration.workerStart'
const receipt = { state: 'ready', dispatchId: 'dispatch:1', taskId: 'task:1' }
const completed = { requestId, method, state: 'completed', receipt }
function timeout(extra: Record<string, unknown> = {}) {
  return new RuntimeRpcFailureError({
    id: 'original',
    ok: false,
    _meta: { runtimeId: 'runtime' },
    error: {
      code: 'runtime_timeout',
      message: 'Timed out',
      data: {
        orchestrationRequestId: requestId,
        originalCommand: ['private brief'],
        recovery: { retryCommand: ['private brief'] },
        ...extra
      }
    }
  })
}
function lookup(result: unknown) {
  const client = new RuntimeClient('.', 1000, null, null)
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValue({ ok: true, id: 'lookup', result, _meta: { runtimeId: 'runtime' } })
  return { client, call }
}

test.each(['ready', 'starting', 'failed', 'outcome_unknown'])(
  'recovers only a matching completed %s receipt',
  async (state) => {
    const original = { ...receipt, state }
    const { client, call } = lookup({ ...completed, receipt: original })
    const check = await reconcileWorkerStartTimeout(client, timeout(), new Map())
    expect(check).toMatchObject({ kind: 'recovered', response: { result: original } })
    expect(call).toHaveBeenCalledExactlyOnceWith(
      'orchestration.requestShow',
      { request: requestId },
      { timeoutMs: 5000 }
    )
  }
)
test.each([
  [{ requestId, state: 'absent' }, 'absent', undefined],
  [{ requestId, method, state: 'pending' }, 'pending', undefined],
  [{ ...completed, method: 'orchestration.send' }, 'unknown', 'mismatch'],
  [{ ...completed, requestId: 'wrong' }, 'unknown', 'mismatch'],
  [{ ...completed, state: 'not_found' }, 'unknown', 'invalid_receipt'],
  [{ ...completed, receipt: { ...receipt, dispatchId: ' ' } }, 'unknown', 'invalid_receipt'],
  [{ ...completed, receipt: { ...receipt, state: 'not_found' } }, 'unknown', 'invalid_receipt'],
  [{ ...completed, receipt: { ...receipt, effects: {} } }, 'unknown', 'invalid_receipt'],
  [{ ...completed, receipt: { ...receipt, nextCommands: [null] } }, 'unknown', 'invalid_receipt']
] as const)(
  'keeps the original failure and strips mutation guidance %#',
  async (result, receiptState, lookupCode) => {
    const { client, call } = lookup(result)
    const check = await reconcileWorkerStartTimeout(client, timeout(), new Map())
    if (check.kind !== 'unconfirmed') {
      throw new Error('Expected an unconfirmed launch')
    }
    expect(check.error).toMatchObject({
      code: 'runtime_timeout',
      response: { id: 'original', _meta: { runtimeId: 'runtime' } },
      data: {
        orchestrationRequestId: requestId,
        recovery: {
          receiptState,
          ...(lookupCode ? { lookupCode } : {}),
          workerDeathInferred: false
        }
      }
    })
    expect(JSON.stringify(check.error)).not.toContain('private brief')
    expect(check.error.data).not.toHaveProperty('recovery.retryCommand')
    expect(call).toHaveBeenCalledOnce()
  }
)
test.each([undefined, 'host'])(
  'keeps a pending dispatch on its original route %s',
  async (server) => {
    const { client, call } = lookup({
      requestId,
      method,
      state: 'pending',
      receipt: { accepted: { dispatchId: 'dispatch:1' } }
    })
    const flags = new Map<string, string>()
    if (server) {
      flags.set('on', server)
    }
    const check = await reconcileWorkerStartTimeout(client, timeout(), flags)
    expect(call).toHaveBeenCalledExactlyOnceWith(
      'orchestration.requestShow',
      { request: requestId, ...(server ? { on: server } : {}) },
      { timeoutMs: 5000 }
    )
    expect(check).toMatchObject({
      kind: 'unconfirmed',
      error: {
        data: {
          dispatchId: 'dispatch:1',
          recovery: {
            disposition: 'in_progress',
            queryCommand: expect.arrayContaining(
              server
                ? ['request-show', '--on', server]
                : ['worker-show', '--dispatch', 'dispatch:1']
            )
          }
        }
      }
    })
  }
)
test.each(['method_not_found', 'runtime_timeout', 'permission_denied'])(
  'keeps a lookup error diagnostic only: %s',
  async (code) => {
    const { client, call } = lookup(null)
    call.mockRejectedValueOnce(new RuntimeClientError(code, 'private detail'))
    const check = await reconcileWorkerStartTimeout(
      client,
      timeout(),
      new Map([['pairing-code', 'private pairing']])
    )
    expect(check).toMatchObject({
      kind: 'unconfirmed',
      error: {
        code: 'runtime_timeout',
        data: {
          recovery: { lookupCode: code === 'method_not_found' ? 'unsupported' : 'lookup_failed' }
        }
      }
    })
    expect(JSON.stringify(check)).not.toMatch(/private|queryCommand|retryCommand/)
  }
)
test.each([
  timeout({ requestSent: false }),
  timeout({ effectsApplied: false }),
  timeout({ orchestrationRequestId: 'bad' }),
  new RuntimeClientError('runtime_timeout', 'no id'),
  new Error('different')
])('skips an ineligible error %#', async (error) => {
  const { client, call } = lookup(null)
  expect(await reconcileWorkerStartTimeout(client, error, new Map())).toEqual({ kind: 'skip' })
  expect(call).not.toHaveBeenCalled()
})
test('never changes route or key to find a matching receipt', async () => {
  const { client, call } = lookup(completed)
  await expect(
    reconcileWorkerStartTimeout(client, timeout({ server: 'wrong' }), new Map([['on', 'host']]))
  ).resolves.toMatchObject({
    kind: 'unconfirmed',
    error: { data: { recovery: { lookupCode: 'unknown_route' } } }
  })
  await expect(
    reconcileWorkerStartTimeout(client, timeout(), new Map([['retry-request', randomUUID()]]))
  ).resolves.toMatchObject({
    kind: 'unconfirmed',
    error: { data: { recovery: { lookupCode: 'mismatch' } } }
  })
  expect(call).not.toHaveBeenCalled()
})
