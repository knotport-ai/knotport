import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../../antigravity/antigravity-acp-launch-spec'
import { antigravitySessionSlot } from '../../../antigravity/antigravity-session-store'
import { ACP_PROTOCOL_VERSION } from '../../generated/acp-protocol.generated'
import type { AcpLaunchSpec } from '../../launch/acp-launch-contract'
import { FakeAcpChild, PID } from '../../process/testing/acp-scripted-connection.test-fixture'
import { AcpStructuredSessionAdapter } from '../acp-structured-session-adapter'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const home = (path: string) => ({ variable: 'GEMINI_HOME', path })

// agy 1.6's own log for a chat started while DNS was down and its access token had expired.
const NETWORK_LOG = [
  'I keyringAuth: loaded unified token expired=true',
  'W token refresh failed due to network error: Post "https://oauth2.googleapis.com/token": dial tcp: lookup oauth2.googleapis.com: no such host',
  'W keyringAuth: token validation failed due to network error (token may still be valid)',
  'W Silent sign-in failed; session requests fail with auth_required until the client signs in.'
].join('\n')
const SIGNED_OUT_LOG = [
  'I keyringAuth: no unified token',
  'W You are not logged into Antigravity.',
  'W Silent sign-in failed; session requests fail with auth_required until the client signs in.'
].join('\n')

async function refusedStart(log: string) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'knotport-acp-network-auth-'))
  dirs.push(dataDirectory)
  const onAuthObserved = vi.fn()
  const spec: AcpLaunchSpec = {
    ...ANTIGRAVITY_LAUNCH_SPEC,
    privateTempDirectory: undefined,
    launchGate: undefined,
    launchAccount: undefined,
    hostBackend: undefined,
    onAuthObserved,
    account: {
      pin: { accountHomeVariable: 'GEMINI_HOME' },
      resolve: async () => home(join(dataDirectory, '.gemini')),
      environment: (_home, env) => env
    }
  }
  const launch = async () => ({
    spec,
    accountHome: home(join(dataDirectory, '.gemini')),
    command: 'agy',
    prefixArgs: [],
    args: ['acp'],
    cwd: dataDirectory,
    env: { HOME: dataDirectory },
    envToDelete: [],
    fullAccess: false,
    resume: null
  })
  const sessionId = 'chat-network-auth'
  const adapter = new AcpStructuredSessionAdapter({
    spec,
    dataDirectory,
    resolveLaunch: launch,
    readLaunch: launch,
    readProcessStartTime: async () => 1,
    connect: (spawn, options) => {
      const child = new FakeAcpChild(spawn, options)
      child.agent.on('initialize', (frame) =>
        child.agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
      )
      child.agent.on('session/new', async (frame) => {
        // agy logs its failed silent sign-in before it answers the session request.
        const logDirectory = join(antigravitySessionSlot(dataDirectory, sessionId).store, 'log')
        await mkdir(logDirectory, { recursive: true })
        await writeFile(join(logDirectory, `acp-server-20261224_123827-${PID}.log`), log)
        child.agent.fail(frame, -32000, 'Authentication required')
      })
      return child
    }
  })
  const acquired = await adapter.acquire(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a scripted acquire reads only these fields
    {
      identity: { sessionId },
      fence: 1,
      spawnToken: `tok-${sessionId}`,
      events: { tryAppendTransition: () => ({ accepted: true }) }
    } as never
  )
  const opened = adapter.open({
    sessionId,
    fence: 1,
    acquisitionGeneration: acquired.acquisitionGeneration,
    signal: new AbortController().signal,
    permissionMode: () => null
  })
  const failure: unknown = await opened.then(
    () => undefined,
    (error: unknown) => error
  )
  await adapter.closeAll()
  return { failure, onAuthObserved }
}

describe('Antigravity startup sign-in refusals', () => {
  it('reads a token refresh the network failed as unavailable for now, retried and never signed out', async () => {
    const { failure, onAuthObserved } = await refusedStart(NETWORK_LOG)
    expect(failure).toMatchObject({
      name: 'AgentSessionStartFailure',
      retry: 'safe',
      fact: {
        kind: 'providerUnavailable',
        detail: {
          audience: 'person',
          text: "Antigravity couldn't reach Google to refresh its sign-in (network). Knotport retries when the connection is back."
        }
      }
    })
    expect(JSON.stringify(failure)).not.toContain('notSignedIn')
    // agy's own sign-in proof stays: its login was never refused.
    expect(onAuthObserved).not.toHaveBeenCalled()
  })

  it('keeps a real sign-out as notSignedIn, never retried', async () => {
    const { failure, onAuthObserved } = await refusedStart(SIGNED_OUT_LOG)
    expect(failure).toMatchObject({ name: 'AgentSessionStartFailure', retry: 'never' })
    expect(failure).not.toMatchObject({ fact: { kind: 'providerUnavailable' } })
    expect(JSON.stringify(failure)).toContain('notSignedIn')
    expect(onAuthObserved).toHaveBeenCalledWith(false, expect.anything())
  })

  it('keeps a refresh token Google refused as notSignedIn, even beside a network error', async () => {
    const { failure } = await refusedStart(
      `${NETWORK_LOG}\nE token refresh failed: oauth2: "invalid_grant" "Token has been expired or revoked."`
    )
    expect(failure).toMatchObject({ retry: 'never' })
    expect(JSON.stringify(failure)).toContain('notSignedIn')
  })
})
