// The owner's own phone reads which session a shared run is in, through the host's real socket handler,
// device registry and dispatcher; every other paired, shared or unpaired caller is refused.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { CLI_AGENT_CALLER_CLIENT_CAPABILITY } from '../../../../shared/remote-runtime/cli-agent-caller-capability'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  recordSharedBotRunSession,
  resetSharedBotRunSessionsForTest
} from '../../../bots/shared-groups/shared-bot-run-sessions'
import { KnotportRuntimeService } from '../../knotport-runtime'
import type { RpcDispatchStreamingOptions } from '../dispatch/dispatcher-stream-options'
import { RpcDispatcher } from '../dispatcher'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import type { DeviceEntry } from '../server/pairing/device-entry'
import { devicePrincipalOf } from '../server/pairing/device-principal'
import { KnotportRuntimeRpcServer } from '../server/runtime-rpc'
import { BOT_ITEMS_OWNER_SHARED_SESSION } from './bots-items-owner-shared-session'
import { SHARED_TASK_APPROVAL_METHODS } from './shared-task-approvals'

const getRecord = vi.hoisted(() => vi.fn())
vi.mock('../../orchestration/addressing/session-lineage/structured-session-lineage', () => ({
  readAgentSessionRecordStore: () => ({ getRecord })
}))

const METHOD = 'bots.items.owner.sharedSession'
const SESSION = 'bot-group-member-fixture-confined-0123456789ab'
const RUN = { botId: 'mine', runId: 'run-1' }
const FOUND = { ok: true, result: { session: { sessionId: SESSION, agent: 'claude' } } }
const NONE = { ok: true, result: { session: null } }
// The phone stops asking on this code and keeps the progress labels.
const REFUSED = { ok: false, error: { code: 'invalid_argument' } }
const UNAUTHORIZED = { ok: false, error: { code: 'unauthorized' } }

const methods = [BOT_ITEMS_OWNER_SHARED_SESSION, ...SHARED_TASK_APPROVAL_METHODS]
let userDataPath: string
let runtime: KnotportRuntimeService
let server: KnotportRuntimeRpcServer

beforeEach(() => {
  userDataPath = mkdtempSync(join(tmpdir(), 'shared-session-phone-'))
  runtime = new KnotportRuntimeService()
  vi.spyOn(runtime.bots, 'list').mockReturnValue([
    makeTestBot({ id: 'mine', folderWorkspaceId: 'home-mine' }),
    makeTestBot({ id: 'other', folderWorkspaceId: 'home-other' }),
    makeTestBot({
      id: 'shared',
      folderWorkspaceId: 'home-mine',
      shareViewer: { accountId: 'acct', ownerName: 'Someone', teammates: [] }
    })
  ])
  server = new KnotportRuntimeRpcServer({ runtime, methods, userDataPath })
  server['loadPairingIdentity']()
  getRecord.mockReturnValue({
    provider: 'claude',
    location: { workspaceId: folderWorkspaceKey('home-mine') }
  })
  recordSharedBotRunSession('run-1', 'mine', SESSION)
})
afterEach(() => {
  resetSharedBotRunSessionsForTest()
  vi.restoreAllMocks()
  getRecord.mockReset()
  rmSync(userDataPath, { recursive: true, force: true })
})

/** One call over a signed-in socket of `row`, as the transport hands it to the host. */
async function callFrom(
  row: DeviceEntry,
  params: object = RUN,
  method = METHOD,
  clientCapabilities: readonly string[] = []
): Promise<unknown> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these fields of a signed-in socket.
  const socket = {
    connectionId: `socket-${row.deviceId}`,
    device: { ...devicePrincipalOf(row), deviceToken: row.token },
    transcriptHashB64: null,
    clientCapabilities,
    transport: { transport: 'direct' }
  } as unknown as AuthenticatedMobileSocket
  return send(method, params, null, socket)
}

async function send(
  method: string,
  params: object,
  token: string | null,
  socket?: AuthenticatedMobileSocket
): Promise<unknown> {
  const replies: unknown[] = []
  await server['handleWebSocketMessage'](
    JSON.stringify({ id: 'read', method, params }),
    (reply: string) => void replies.push(JSON.parse(reply)),
    () => true,
    undefined,
    undefined,
    token,
    socket
  )
  return replies.at(-1)
}

const pair = (scope: 'mobile' | 'runtime') =>
  server['deviceRegistry']!.addDevice('Fixture device', scope)

it("gives the owner's paired phone the session a run is in, as View run reads it", async () => {
  expect(await callFrom(pair('mobile'))).toMatchObject(FOUND)
})

it('gives the phone nothing for an unknown run, another bot or a bot someone else shared', async () => {
  const phone = pair('mobile')
  expect(await callFrom(phone, { botId: 'mine', runId: 'run-2' })).toMatchObject(NONE)
  expect(await callFrom(phone, { botId: 'other', runId: 'run-1' })).toMatchObject(NONE)
  expect(await callFrom(phone, { botId: 'other', sessionId: SESSION })).toMatchObject(NONE)
  expect(await callFrom(phone, { botId: 'shared', sessionId: SESSION })).toMatchObject(NONE)
  expect(await callFrom(phone, { botId: 'mine', sessionId: 'ordinary-chat' })).toMatchObject(NONE)
})

it('refuses an unpaired device, a missing token and a phone whose pairing was removed', async () => {
  const phone = pair('mobile')
  expect(server['deviceRegistry']!.removeDevice(phone.deviceId)).toBeTruthy()
  expect(await callFrom(phone)).toMatchObject(UNAUTHORIZED)
  expect(await send(METHOD, RUN, 'not-a-paired-token')).toMatchObject(UNAUTHORIZED)
  expect(await send(METHOD, RUN, null)).toMatchObject(UNAUTHORIZED)
  expect(getRecord).not.toHaveBeenCalled()
})

it("refuses a paired computer and the CLI on a phone's pairing", async () => {
  expect(await callFrom(pair('runtime'))).toMatchObject(REFUSED)
  expect(
    await callFrom(pair('mobile'), RUN, METHOD, [CLI_AGENT_CALLER_CLIENT_CAPABILITY])
  ).toMatchObject(REFUSED)
  expect(getRecord).not.toHaveBeenCalled()
})

const PHONE: RpcDispatchStreamingOptions = {
  clientKind: 'mobile',
  callerScope: { kind: 'mobile' },
  pairedDeviceId: 'phone-1'
}
const dispatch = (options: RpcDispatchStreamingOptions) =>
  new RpcDispatcher({ runtime, methods }).dispatch(
    { id: 'read', authToken: '', method: METHOD, params: RUN },
    options
  )

it('answers a phone stamped as the transport stamps it, and the desktop window', async () => {
  expect(await dispatch(PHONE)).toMatchObject(FOUND)
  expect(await dispatch({ caller: { kind: 'desktop' } })).toMatchObject(FOUND)
})

it.each<[string, RpcDispatchStreamingOptions]>([
  [
    'a phone relayed by another computer',
    {
      ...PHONE,
      callerScope: { kind: 'mobile', delegated: true },
      pairedDeviceParentId: 'desk'
    }
  ],
  ['a phone of no known device', { ...PHONE, pairedDeviceId: undefined }],
  [
    'a phone named as another device',
    { ...PHONE, caller: { kind: 'paired-device', deviceId: 'x' } }
  ],
  ['a mobile client with no proven scope', { ...PHONE, callerScope: undefined }],
  ['the local CLI', { caller: { kind: 'local-cli' } }]
])('refuses %s', async (_who, options) => {
  expect(await dispatch(options)).toMatchObject(REFUSED)
  expect(getRecord).not.toHaveBeenCalled()
})

it.each<[string, true | undefined]>([
  ['with chats only', undefined],
  ['who works in the workspaces', true]
])('refuses a teammate %s', async (_tier, workspaceTier) => {
  const answer = await dispatch({
    ...PHONE,
    callerScope: { kind: 'bot-share', botId: 'mine', accountId: 'acct-mate', workspaceTier }
  })
  expect(answer).toMatchObject({ ok: false })
  expect(getRecord).not.toHaveBeenCalled()
})

it('opens no other shared task method to the phone', async () => {
  const phone = pair('mobile')
  expect(SHARED_TASK_APPROVAL_METHODS.length).toBeGreaterThan(0)
  for (const { name } of SHARED_TASK_APPROVAL_METHODS) {
    expect(await callFrom(phone, {}, name), name).toMatchObject({
      ok: false,
      error: { code: 'forbidden' }
    })
  }
})
