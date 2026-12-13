import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BOT_TOOLS_TOKEN_ENV,
  KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV,
  SHARED_TOOL_PROCESS_INSTANCE_FIELD
} from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../../shared/security/agent-capability-env'
import {
  antigravitySessionEnvDir,
  publishAntigravitySessionToolEnv
} from '../../../antigravity/antigravity-session-tool-env'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import {
  SessionCapabilityTokenRegistry,
  issueSessionCapabilityToken,
  revokeSessionToken,
  verifySessionCapabilityToken
} from '../../../security/session-capability-token'
import {
  SharedToolProcessSession,
  forgetKeptSharedToolChat,
  restoreKeptSharedToolCaller,
  sharedToolProcessCaller
} from './shared-tool-process-callers'
import { pinProviderRelayFront } from '../../../provider-relay/provider-relay-front-pins'

const SEALED = {
  PATH: '/usr/bin',
  KNOTPORT_AGENT_SESSION_ID: 'chat-a',
  KNOTPORT_TERMINAL_HANDLE: 'structworker_a',
  KNOTPORT_BOT_TOOLS_TOKEN: 'bot-a-secret',
  KNOTPORT_STRUCTURED_SESSION: '1',
  KNOTPORT_USER_DATA_PATH: '/knotport-data',
  KNOTPORT_CLI_COMMAND: '/knotport-data/cli/bin/knotport',
  KNOTPORT_ENVIRONMENT: ''
}

function launched(sealed = SEALED) {
  const writes: Record<string, string | null>[] = []
  const withdrawn: string[] = []
  const session = SharedToolProcessSession.forLaunch(
    {
      sharedToolProcess: {
        publishSessionEnv: async ({ providerSessionId, values }) => {
          writes.push({ ...values })
          return async () => {
            withdrawn.push(providerSessionId)
          }
        }
      }
    },
    sealed
  )!
  return { session, writes, withdrawn }
}

describe('SharedToolProcessSession', () => {
  it('gives tools only a token, which names its chat until the chat ends', async () => {
    const { session, writes, withdrawn } = launched()
    await session.publishFor({ link: { handle: { nativeId: 'hermes-1' } } })
    const tools = writes[0]
    // The shared process's own copy of any chat's identity is unset, and none reaches it.
    expect(tools).toMatchObject({
      KNOTPORT_AGENT_SESSION_ID: null,
      KNOTPORT_TERMINAL_HANDLE: null,
      KNOTPORT_BOT_TOOLS_TOKEN: null,
      KNOTPORT_STRUCTURED_SESSION: '1',
      KNOTPORT_USER_DATA_PATH: '/knotport-data',
      KNOTPORT_CLI_COMMAND: '/knotport-data/cli/bin/knotport',
      KNOTPORT_ENVIRONMENT: ''
    })
    expect(Object.values(tools)).not.toContain('bot-a-secret')
    expect(tools.PATH).toBeUndefined()
    const token = tools.KNOTPORT_AGENT_SESSION_TOOL_TOKEN!
    expect(sharedToolProcessCaller(token)).toEqual({
      KNOTPORT_AGENT_SESSION_ID: 'chat-a',
      KNOTPORT_TERMINAL_HANDLE: 'structworker_a',
      KNOTPORT_BOT_TOOLS_TOKEN: 'bot-a-secret'
    })
    expect(sharedToolProcessCaller(`${token}x`)).toBeNull()

    session.end()
    expect(sharedToolProcessCaller(token)).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(withdrawn).toEqual(['hermes-1'])
  })

  it('withdraws a publish that lands after the chat ended', async () => {
    const { session, withdrawn } = launched()
    const publish = session.publishFor({ link: { handle: { nativeId: 'hermes-1' } } })
    session.end()
    await publish
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(withdrawn).toEqual(['hermes-1'])
  })

  it('keeps an earlier overlapping launch caller until that launch ends', async () => {
    const firstSealed = { ...SEALED, KNOTPORT_AGENT_SESSION_SPAWN_TOKEN: 'spawn-1' }
    const secondSealed = { ...SEALED, KNOTPORT_AGENT_SESSION_SPAWN_TOKEN: 'spawn-2' }
    const first = launched(firstSealed)
    const second = launched(secondSealed)
    await first.session.publishFor({ link: { handle: { nativeId: 'first' } } })
    await second.session.publishFor({ link: { handle: { nativeId: 'second' } } })
    pinProviderRelayFront({ chatKey: 'chat-a', spawnToken: 'spawn-1' }, 'daemon-a')
    expect(first.session.keepWith('chat-a', 'owner')).toBe(true)
    first.session.started()
    pinProviderRelayFront({ chatKey: 'chat-a', spawnToken: 'spawn-2' }, 'daemon-b')
    expect(second.session.keepWith('chat-a', 'owner')).toBe(true)
    second.session.started()
    const firstToken = first.writes[0].KNOTPORT_AGENT_SESSION_TOOL_TOKEN!
    expect(sharedToolProcessCaller(firstToken)).toMatchObject({
      KNOTPORT_AGENT_SESSION_ID: 'chat-a'
    })
    first.session.end()
    expect(sharedToolProcessCaller(firstToken)).toBeNull()
    second.session.end()
  })
})

function readJsonObject(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Expected JSON object')
  }
  return Object.fromEntries(Object.entries(parsed))
}

describe('SharedToolProcessSession Antigravity self-healing and ownership', () => {
  const dirs: string[] = []

  afterEach(async () => {
    forgetKeptSharedToolChat('chat-reattach')
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('self-heals a missing <convId>.json and missing in-memory caller via ensurePublished() before a turn', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-heal-'))
    dirs.push(appDataDir)
    const sealed = {
      ...SEALED,
      ANTIGRAVITY_APP_DATA_DIR: appDataDir,
      KNOTPORT_RUNTIME_SOURCE_ID: 'profile-main',
      KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-1'
    }
    const spec = { sharedToolProcess: { publishSessionEnv: publishAntigravitySessionToolEnv } }
    const session = SharedToolProcessSession.forLaunch(spec, sealed)!
    await session.publishFor({ link: { handle: { nativeId: 'conv-heal-1' } } })

    const file = join(antigravitySessionEnvDir(sealed), 'conv-heal-1.json')
    const initial = readJsonObject(await readFile(file, 'utf-8'))
    const token = String(initial[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV])
    expect(sharedToolProcessCaller(token)).toMatchObject({ KNOTPORT_AGENT_SESSION_ID: 'chat-a' })

    // Simulate external deletion of <convId>.json before the next turn.
    await rm(file, { force: true })
    await expect(access(file)).rejects.toThrow()

    await session.ensurePublished()

    const healed = readJsonObject(await readFile(file, 'utf-8'))
    expect(healed[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]).toBe(token)
    expect(healed[SHARED_TOOL_PROCESS_INSTANCE_FIELD]).toBe('inc-1')
    expect(sharedToolProcessCaller(token)).toMatchObject({ KNOTPORT_AGENT_SESSION_ID: 'chat-a' })

    session.end()
    await vi.waitFor(async () => {
      await expect(access(file)).rejects.toThrow()
    })
  })

  it('refuses to unlink a file owned by a different token or runtime instance on withdrawPublished()', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-own-'))
    dirs.push(appDataDir)
    let withdrawCount = 0
    const spec = {
      sharedToolProcess: {
        publishSessionEnv: async (
          input: Parameters<typeof publishAntigravitySessionToolEnv>[0]
        ) => {
          const withdraw = await publishAntigravitySessionToolEnv(input)
          return async () => {
            try {
              await withdraw()
            } finally {
              withdrawCount += 1
            }
          }
        }
      }
    }
    const oldSealed = {
      ...SEALED,
      ANTIGRAVITY_APP_DATA_DIR: appDataDir,
      KNOTPORT_RUNTIME_SOURCE_ID: 'profile-shared',
      KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-old'
    }
    const oldSession = SharedToolProcessSession.forLaunch(spec, oldSealed)!
    await oldSession.publishFor({ link: { handle: { nativeId: 'conv-owned-1' } } })

    const file = join(antigravitySessionEnvDir(oldSealed), 'conv-owned-1.json')
    const before = readJsonObject(await readFile(file, 'utf-8'))
    const sameToken = String(before[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV])

    // Simulate a newer runtime instance (or different token) taking over the file on disk
    // without touching this process's in-memory `owners` map.
    await writeFile(
      file,
      JSON.stringify({
        ...before,
        [KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]: sameToken,
        [SHARED_TOOL_PROCESS_INSTANCE_FIELD]: 'inc-new'
      })
    )

    oldSession.end()
    await vi.waitFor(() => expect(withdrawCount).toBe(1))

    const surviving = readJsonObject(await readFile(file, 'utf-8'))
    expect(surviving[SHARED_TOOL_PROCESS_INSTANCE_FIELD]).toBe('inc-new')
    expect(surviving[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]).toBe(sameToken)

    // Also verify a different token in the same runtime instance is never unlinked.
    const secondSession = SharedToolProcessSession.forLaunch(spec, oldSealed)!
    await secondSession.publishFor({ link: { handle: { nativeId: 'conv-owned-2' } } })
    const file2 = join(antigravitySessionEnvDir(oldSealed), 'conv-owned-2.json')
    const before2 = readJsonObject(await readFile(file2, 'utf-8'))
    await writeFile(
      file2,
      JSON.stringify({
        ...before2,
        [KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]: 'foreign-token'
      })
    )
    secondSession.end()
    await vi.waitFor(() => expect(withdrawCount).toBe(2))
    const surviving2 = readJsonObject(await readFile(file2, 'utf-8'))
    expect(surviving2[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]).toBe('foreign-token')
  })

  it('isolates caller directories across distinct Knotport instances', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-iso-'))
    dirs.push(appDataDir)
    const spec = { sharedToolProcess: { publishSessionEnv: publishAntigravitySessionToolEnv } }
    const devSealed = {
      ...SEALED,
      ANTIGRAVITY_APP_DATA_DIR: appDataDir,
      KNOTPORT_USER_DATA_PATH: '/profiles/knotport-dev',
      KNOTPORT_RUNTIME_SOURCE_ID: 'source-dev',
      KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-dev'
    }
    const previewSealed = {
      ...SEALED,
      ANTIGRAVITY_APP_DATA_DIR: appDataDir,
      KNOTPORT_USER_DATA_PATH: '/profiles/next-preview',
      KNOTPORT_RUNTIME_SOURCE_ID: 'source-preview',
      KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-preview'
    }
    const devSession = SharedToolProcessSession.forLaunch(spec, devSealed)!
    const previewSession = SharedToolProcessSession.forLaunch(spec, previewSealed)!
    await devSession.publishFor({ link: { handle: { nativeId: 'conv-same' } } })
    await previewSession.publishFor({ link: { handle: { nativeId: 'conv-same' } } })

    const devFile = join(antigravitySessionEnvDir(devSealed), 'conv-same.json')
    const previewFile = join(antigravitySessionEnvDir(previewSealed), 'conv-same.json')
    expect(devFile).not.toBe(previewFile)

    previewSession.end()
    await vi.waitFor(async () => {
      await expect(access(previewFile)).rejects.toThrow()
    })
    // Unlinking next-preview's session never removes knotport-dev's session file.
    await expect(access(devFile)).resolves.toBeUndefined()
    devSession.end()
  })

  it('restores both in-memory callers and <convId>.json on reattached()', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-reattach-'))
    dirs.push(appDataDir)
    const spec = { sharedToolProcess: { publishSessionEnv: publishAntigravitySessionToolEnv } }
    const keptToken = 'kept-token-after-restart'
    const keptCaller = {
      KNOTPORT_AGENT_SESSION_ID: 'chat-reattach',
      KNOTPORT_TERMINAL_HANDLE: 'structworker_reattach'
    }
    restoreKeptSharedToolCaller('chat-reattach', {
      owner: 'owner-1',
      token: keptToken,
      caller: keptCaller
    })

    const sealed = {
      PATH: '/usr/bin',
      KNOTPORT_AGENT_SESSION_ID: 'chat-reattach',
      KNOTPORT_TERMINAL_HANDLE: 'structworker_reattach',
      KNOTPORT_STRUCTURED_SESSION: '1',
      KNOTPORT_USER_DATA_PATH: '/knotport-data',
      KNOTPORT_CLI_COMMAND: '/knotport-data/cli/bin/knotport',
      KNOTPORT_ENVIRONMENT: '',
      ANTIGRAVITY_APP_DATA_DIR: appDataDir,
      KNOTPORT_RUNTIME_SOURCE_ID: 'profile-restart',
      KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-restarted'
    }
    const file = join(antigravitySessionEnvDir(sealed), 'conv-reattached-1.json')
    await expect(access(file)).rejects.toThrow()

    const session = SharedToolProcessSession.reattached(
      spec,
      sealed,
      'chat-reattach',
      undefined,
      'conv-reattached-1'
    )!
    expect(session).not.toBeNull()
    expect(sharedToolProcessCaller(keptToken)).toEqual(keptCaller)

    // Wait for the atomic rewrite kicked off by reattached() to complete.
    await session.ensurePublished()
    const restored = readJsonObject(await readFile(file, 'utf-8'))
    expect(restored[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]).toBe(keptToken)
    expect(restored[SHARED_TOOL_PROCESS_INSTANCE_FIELD]).toBe('inc-restarted')

    session.end()
    await vi.waitFor(async () => {
      await expect(access(file)).rejects.toThrow()
    })
  })

  it('re-mints a fresh capability token and updates broker endpoint on post-restart reattached() and ensurePublished()', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-restart-cap-'))
    dirs.push(appDataDir)
    const spec = { sharedToolProcess: { publishSessionEnv: publishAntigravitySessionToolEnv } }
    const grant = await botToolRelay.grant('bot-tomorrow', {})
    const oldRuntimeRegistry = new SessionCapabilityTokenRegistry()
    const stalePreRestartToken = oldRuntimeRegistry.issue({
      principalKind: 'bot',
      botId: 'bot-tomorrow',
      sessionId: 'chat-reattach',
      actsFor: 'owner'
    }).token
    expect(verifySessionCapabilityToken(stalePreRestartToken)).toEqual({
      ok: false,
      reason: 'invalid_signature'
    })

    const keptToken = 'kept-bot-token-across-restart'
    restoreKeptSharedToolCaller('chat-reattach', {
      owner: 'bot-tomorrow',
      token: keptToken,
      caller: {
        KNOTPORT_AGENT_SESSION_ID: 'chat-reattach',
        [BOT_TOOLS_TOKEN_ENV]: grant.token,
        [AGENT_CAPABILITY_TOKEN_ENV]: stalePreRestartToken,
        [AGENT_RPC_ENDPOINT_ENV]: '/tmp/a-99999-dead.sock'
      }
    })

    expect(sharedToolProcessCaller(keptToken)?.[AGENT_CAPABILITY_TOKEN_ENV]).toBeUndefined()
    const authorized = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-tomorrow',
      sessionId: 'chat-reattach',
      actsFor: 'non_owner',
      tainted: true
    })
    const sealed = {
      PATH: '/usr/bin',
      [AGENT_CAPABILITY_TOKEN_ENV]: authorized.token,
      KNOTPORT_AGENT_SESSION_ID: 'chat-reattach',
      [BOT_TOOLS_TOKEN_ENV]: grant.token,
      [AGENT_RPC_ENDPOINT_ENV]: '/tmp/a-12345-live.sock',
      KNOTPORT_STRUCTURED_SESSION: '1',
      KNOTPORT_USER_DATA_PATH: '/knotport-data',
      KNOTPORT_CLI_COMMAND: '/knotport-data/cli/bin/knotport',
      KNOTPORT_ENVIRONMENT: '',
      ANTIGRAVITY_APP_DATA_DIR: appDataDir,
      KNOTPORT_RUNTIME_SOURCE_ID: 'profile-restart-cap',
      KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-new'
    }
    const session = SharedToolProcessSession.reattached(
      spec,
      sealed,
      'chat-reattach',
      undefined,
      'conv-tomorrow-restart'
    )!
    revokeSessionToken(authorized.payload.tokenId)
    await session.ensurePublished()

    const file = join(antigravitySessionEnvDir(sealed), 'conv-tomorrow-restart.json')
    const disk = readJsonObject(await readFile(file, 'utf-8'))
    expect(disk[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]).toBe(keptToken)
    expect(disk[AGENT_RPC_ENDPOINT_ENV]).toBe('/tmp/a-12345-live.sock')
    expect(verifySessionCapabilityToken(disk[AGENT_CAPABILITY_TOKEN_ENV] as string)).toMatchObject({
      ok: true,
      payload: {
        botId: 'bot-tomorrow',
        sessionId: 'chat-reattach',
        actsFor: 'non_owner',
        tainted: true
      }
    })

    // Ending the session revokes its capability token and unlinks the file.
    const publishedCap = disk[AGENT_CAPABILITY_TOKEN_ENV] as string
    session.end()
    expect(verifySessionCapabilityToken(publishedCap)).toEqual({ ok: false, reason: 'revoked' })
    await vi.waitFor(async () => {
      await expect(access(file)).rejects.toThrow()
    })
  })
})
