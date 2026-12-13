import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { adoptSessionToolCaller } from './session-tool-caller'

// A shared tool process keeps the identity of whichever chat started it.
const inherited = () => ({
  KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'token-b',
  KNOTPORT_AGENT_SESSION_ID: 'chat-a',
  KNOTPORT_TERMINAL_HANDLE: 'term_a',
  KNOTPORT_BOT_TOOLS_TOKEN: 'bot-a-secret'
})

describe('adoptSessionToolCaller', () => {
  it("takes the host's identity for the token, never the inherited one", async () => {
    const env: NodeJS.ProcessEnv = inherited()
    await adoptSessionToolCaller(env, async (token) =>
      token === 'token-b' ? { env: { KNOTPORT_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
    )
    expect(env).toEqual({
      KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'token-b',
      KNOTPORT_AGENT_SESSION_ID: 'chat-b'
    })
  })

  it('runs nothing when the host names no one or cannot answer', async () => {
    for (const answer of [
      async () => ({ env: null }),
      async () => {
        throw new Error('runtime_unavailable')
      }
    ]) {
      const env: NodeJS.ProcessEnv = inherited()
      await expect(adoptSessionToolCaller(env, answer)).rejects.toThrow(/ran nothing/)
      expect(env).toEqual({ KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'token-b' })
    }
  })

  it("refuses a bot's tool whose token never arrived, and only a bot's", async () => {
    const home = await mkdtemp(join(tmpdir(), 'knotport-tool-caller-'))
    try {
      await mkdir(join(home, 'knotport-sessions'))
      await writeFile(
        join(home, 'knotport-sessions', 'local-bot.json'),
        JSON.stringify({ knotportBot: '1' })
      )
      await writeFile(join(home, 'knotport-sessions', 'local-chat.json'), JSON.stringify({}))
      const noTrade = async () => {
        throw new Error('no token to trade')
      }
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-bot' }, noTrade)
      ).rejects.toThrow(/ran nothing/)
      // A delegated subagent's tool runs under its own session id, beside its chat's.
      await expect(
        adoptSessionToolCaller(
          { HERMES_HOME: home, HERMES_SESSION_ID: 'child', HERMES_SESSION_CHAT_ID: 'local-bot' },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-chat' }, noTrade)
      ).resolves.toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('applies CLI routing env from the matching session file before trading the token', async () => {
    const home = await mkdtemp(join(tmpdir(), 'knotport-tool-caller-'))
    try {
      await mkdir(join(home, 'knotport-sessions'))
      await writeFile(
        join(home, 'knotport-sessions', 'local-b.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'token-b',
          KNOTPORT_USER_DATA_PATH: '/knotport-b',
          KNOTPORT_STRUCTURED_SESSION: '1',
          KNOTPORT_ENVIRONMENT: '',
          KNOTPORT_PAIRING_CODE: null,
          KNOTPORT_RUNTIME_SOURCE_ID: 'src-b',
          KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-b',
          KNOTPORT_RUNTIME_SOURCE_PROFILE_PATH: '/knotport-b',
          UNRELATED_KEY: 'ignored'
        })
      )
      const env: NodeJS.ProcessEnv = {
        ...inherited(),
        HERMES_HOME: home,
        HERMES_SESSION_ID: 'local-b',
        KNOTPORT_USER_DATA_PATH: '/stale-gateway',
        KNOTPORT_ENVIRONMENT: 'stale-remote',
        KNOTPORT_PAIRING_CODE: 'stale-pair',
        KNOTPORT_RUNTIME_SOURCE_ID: 'stale-src'
      }
      let seenDuringTrade: Record<string, string | undefined> | undefined
      await adoptSessionToolCaller(env, async (token) => {
        seenDuringTrade = {
          KNOTPORT_USER_DATA_PATH: env.KNOTPORT_USER_DATA_PATH,
          KNOTPORT_ENVIRONMENT: env.KNOTPORT_ENVIRONMENT,
          KNOTPORT_PAIRING_CODE: env.KNOTPORT_PAIRING_CODE,
          KNOTPORT_RUNTIME_SOURCE_ID: env.KNOTPORT_RUNTIME_SOURCE_ID,
          KNOTPORT_AGENT_SESSION_ID: env.KNOTPORT_AGENT_SESSION_ID
        }
        return token === 'token-b'
          ? { env: { KNOTPORT_AGENT_SESSION_ID: 'chat-b' } }
          : { env: null }
      })
      expect(seenDuringTrade).toEqual({
        KNOTPORT_USER_DATA_PATH: '/knotport-b',
        KNOTPORT_ENVIRONMENT: '',
        KNOTPORT_PAIRING_CODE: undefined,
        KNOTPORT_RUNTIME_SOURCE_ID: 'src-b',
        KNOTPORT_AGENT_SESSION_ID: undefined
      })
      expect(env).toMatchObject({
        KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'token-b',
        KNOTPORT_AGENT_SESSION_ID: 'chat-b',
        KNOTPORT_USER_DATA_PATH: '/knotport-b',
        KNOTPORT_STRUCTURED_SESSION: '1',
        KNOTPORT_ENVIRONMENT: '',
        KNOTPORT_RUNTIME_SOURCE_ID: 'src-b',
        KNOTPORT_RUNTIME_SOURCE_INCARNATION: 'inc-b',
        KNOTPORT_RUNTIME_SOURCE_PROFILE_PATH: '/knotport-b'
      })
      expect(env.KNOTPORT_PAIRING_CODE).toBeUndefined()
      expect(env.UNRELATED_KEY).toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('adopts Antigravity file tokens only under KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER=antigravity and fails closed on missing or unreadable files', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-caller-'))
    const lockedFile = join(appDataDir, 'knotport-sessions', 'conv-sandboxed.json')
    try {
      await mkdir(join(appDataDir, 'knotport-sessions'))
      await writeFile(
        join(appDataDir, 'knotport-sessions', 'conv-1.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'agy-token-1',
          KNOTPORT_USER_DATA_PATH: '/knotport-agy',
          KNOTPORT_STRUCTURED_SESSION: '1'
        })
      )
      await writeFile(
        join(appDataDir, 'knotport-sessions', 'conv-bot-closed.json'),
        JSON.stringify({ knotportBot: '1' })
      )
      await writeFile(lockedFile, JSON.stringify({ KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'locked' }))

      // Inside a shared Antigravity server: reads token from file and trades it.
      const sharedEnv: NodeJS.ProcessEnv = {
        KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        KNOTPORT_STRUCTURED_SESSION: '1',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-1',
        KNOTPORT_AGENT_SESSION_ID: 'stale-other-chat'
      }
      await adoptSessionToolCaller(sharedEnv, async (token) =>
        token === 'agy-token-1'
          ? { env: { KNOTPORT_AGENT_SESSION_ID: 'agy-chat-1' } }
          : { env: null }
      )
      expect(sharedEnv.KNOTPORT_AGENT_SESSION_ID).toBe('agy-chat-1')
      expect(sharedEnv.KNOTPORT_USER_DATA_PATH).toBe('/knotport-agy')

      // Standalone terminal or nested non-Antigravity structured session ignores Antigravity's file.
      for (const extra of [{}, { KNOTPORT_STRUCTURED_SESSION: '1' }]) {
        const env: NodeJS.ProcessEnv = {
          ...extra,
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          ANTIGRAVITY_CONVERSATION_ID: 'conv-1'
        }
        let traded = false
        await adoptSessionToolCaller(env, async () => {
          traded = true
          return { env: null }
        })
        expect(traded).toBe(false)
      }

      // Under KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER=antigravity: missing id, absent file, and closed-bot
      // sentinel ALL fail closed (never falling through as CLI owner).
      const noTrade = async () => ({ env: null })
      await expect(
        adoptSessionToolCaller(
          {
            KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-absent'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-bot-closed'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)

      // Simulating macOS Seatbelt sandbox blocking reads (EACCES): must fail closed, never become owner.
      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        await chmod(lockedFile, 0o000)
        await expect(
          adoptSessionToolCaller(
            {
              KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
              ANTIGRAVITY_APP_DATA_DIR: appDataDir,
              ANTIGRAVITY_CONVERSATION_ID: 'conv-sandboxed'
            },
            noTrade
          )
        ).rejects.toThrow(/BypassSandbox: true/)
      }
    } finally {
      await chmod(lockedFile, 0o600).catch(() => undefined)
      await rm(appDataDir, { recursive: true, force: true })
    }
  })

  it('preserves KNOTPORT_CLI_COMMAND under the packaged Windows launcher even when published as a path or null', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-win-launcher-'))
    try {
      await mkdir(join(appDataDir, 'knotport-sessions'))
      for (const [id, publishedCommand] of [
        [
          'conv-path',
          'C:\\Users\\alice\\AppData\\Local\\Programs\\knotport\\resources\\bin\\knotport.exe'
        ],
        ['conv-null', null]
      ] as const) {
        await writeFile(
          join(appDataDir, 'knotport-sessions', `${id}.json`),
          JSON.stringify({
            KNOTPORT_AGENT_SESSION_TOOL_TOKEN: `tok-${id}`,
            KNOTPORT_USER_DATA_PATH: '/knotport-win',
            KNOTPORT_CLI_COMMAND: publishedCommand
          })
        )
        const env: NodeJS.ProcessEnv = {
          KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          ANTIGRAVITY_CONVERSATION_ID: id,
          KNOTPORT_WINDOWS_PACKAGED_CLI_LAUNCHER: '1',
          KNOTPORT_CLI_COMMAND: 'knotport'
        }
        await adoptSessionToolCaller(env, async () => ({ env: { KNOTPORT_AGENT_SESSION_ID: id } }))
        expect(env.KNOTPORT_CLI_COMMAND).toBe('knotport')
        expect(env.KNOTPORT_USER_DATA_PATH).toBe('/knotport-win')
      }
    } finally {
      await rm(appDataDir, { recursive: true, force: true })
    }
  })

  it('resolves Antigravity caller files from the instance-scoped directory without cross-instance leakage', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-scope-'))
    try {
      const scopeA = createHash('sha256').update('source-a').digest('hex').slice(0, 16)
      const scopeB = createHash('sha256').update('source-b').digest('hex').slice(0, 16)
      await mkdir(join(appDataDir, 'knotport-sessions', scopeA), { recursive: true })
      await mkdir(join(appDataDir, 'knotport-sessions', scopeB), { recursive: true })
      await writeFile(
        join(appDataDir, 'knotport-sessions', scopeA, 'conv-shared.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'tok-a',
          KNOTPORT_USER_DATA_PATH: '/profile-a'
        })
      )
      await writeFile(
        join(appDataDir, 'knotport-sessions', scopeB, 'conv-shared.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'tok-b',
          KNOTPORT_USER_DATA_PATH: '/profile-b'
        })
      )

      const envA: NodeJS.ProcessEnv = {
        KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-shared',
        KNOTPORT_RUNTIME_SOURCE_ID: 'source-a'
      }
      await adoptSessionToolCaller(envA, async (token) =>
        token === 'tok-a' ? { env: { KNOTPORT_AGENT_SESSION_ID: 'chat-a' } } : { env: null }
      )
      expect(envA.KNOTPORT_AGENT_SESSION_ID).toBe('chat-a')
      expect(envA.KNOTPORT_USER_DATA_PATH).toBe('/profile-a')

      const envB: NodeJS.ProcessEnv = {
        KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-shared',
        KNOTPORT_RUNTIME_SOURCE_ID: 'source-b'
      }
      await adoptSessionToolCaller(envB, async (token) =>
        token === 'tok-b' ? { env: { KNOTPORT_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
      )
      expect(envB.KNOTPORT_AGENT_SESSION_ID).toBe('chat-b')
      expect(envB.KNOTPORT_USER_DATA_PATH).toBe('/profile-b')
    } finally {
      await rm(appDataDir, { recursive: true, force: true })
    }
  })

  it('recovers a shared-chat Bot identity file when another CLI launcher overwrote KNOTPORT_USER_DATA_PATH', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-cross-launcher-'))
    try {
      const previewProfile = '/Users/test/Library/Application Support/knotport-next-preview'
      const previewScope = createHash('sha256').update(previewProfile).digest('hex').slice(0, 16)
      await mkdir(join(appDataDir, 'knotport-sessions', previewScope), { recursive: true })
      await writeFile(
        join(appDataDir, 'knotport-sessions', previewScope, 'conv-dm-bot-1.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'bot-tok-preview',
          KNOTPORT_USER_DATA_PATH: previewProfile,
          KNOTPORT_CLI_COMMAND: `${previewProfile}/cli/bin/knotport-dev`,
          KNOTPORT_STRUCTURED_SESSION: '1',
          knotportBot: '1'
        })
      )

      // Simulates bare `knotport` from knotport-dev overwriting KNOTPORT_USER_DATA_PATH inside preview's agy acp shell.
      const envWithCliBin: NodeJS.ProcessEnv = {
        KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-dm-bot-1',
        KNOTPORT_USER_DATA_PATH: '/Users/test/Library/Application Support/knotport-dev',
        KNOTPORT_CLI_BIN_DIR: `${previewProfile}/cli/bin`,
        KNOTPORT_CLI_COMMAND: `${previewProfile}/cli/bin/knotport-dev`
      }
      let tradedProfile: string | undefined
      await adoptSessionToolCaller(envWithCliBin, async (token) => {
        tradedProfile = envWithCliBin.KNOTPORT_USER_DATA_PATH
        return token === 'bot-tok-preview'
          ? {
              env: {
                KNOTPORT_AGENT_SESSION_ID: 'bot-group-member-owner-1',
                KNOTPORT_BOT_TOOLS_TOKEN: 'relay-bot-1'
              }
            }
          : { env: null }
      })
      expect(tradedProfile).toBe(previewProfile)
      expect(envWithCliBin.KNOTPORT_USER_DATA_PATH).toBe(previewProfile)
      expect(envWithCliBin.KNOTPORT_AGENT_SESSION_ID).toBe('bot-group-member-owner-1')
      expect(envWithCliBin.KNOTPORT_BOT_TOOLS_TOKEN).toBe('relay-bot-1')

      // Even without KNOTPORT_CLI_BIN_DIR / KNOTPORT_CLI_COMMAND, unique conversation UUID in another scope recovers.
      const envScopeScan: NodeJS.ProcessEnv = {
        KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-dm-bot-1',
        KNOTPORT_USER_DATA_PATH: '/Users/test/Library/Application Support/knotport-dev'
      }
      await adoptSessionToolCaller(envScopeScan, async (token) =>
        token === 'bot-tok-preview'
          ? { env: { KNOTPORT_AGENT_SESSION_ID: 'bot-group-member-owner-1' } }
          : { env: null }
      )
      expect(envScopeScan.KNOTPORT_USER_DATA_PATH).toBe(previewProfile)
      expect(envScopeScan.KNOTPORT_AGENT_SESSION_ID).toBe('bot-group-member-owner-1')

      // Ambiguous multi-instance collision with no matching scope or KNOTPORT_CLI_COMMAND still fails closed.
      const otherScope = createHash('sha256').update('/other-profile').digest('hex').slice(0, 16)
      await mkdir(join(appDataDir, 'knotport-sessions', otherScope), { recursive: true })
      await writeFile(
        join(appDataDir, 'knotport-sessions', otherScope, 'conv-dm-bot-1.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'other-tok',
          KNOTPORT_USER_DATA_PATH: '/other-profile'
        })
      )
      await expect(
        adoptSessionToolCaller(
          {
            KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-dm-bot-1',
            KNOTPORT_USER_DATA_PATH: '/third-profile'
          },
          async () => ({ env: null })
        )
      ).rejects.toThrow(/ran nothing/)
    } finally {
      await rm(appDataDir, { recursive: true, force: true })
    }
  })

  it('loads broker capability token + endpoint from Antigravity session file before trading and clears stale broker env for non-bot sessions', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'knotport-agy-broker-env-'))
    try {
      const profile = '/Users/test/Library/Application Support/knotport-next-preview'
      const scope = createHash('sha256').update(profile).digest('hex').slice(0, 16)
      await mkdir(join(appDataDir, 'knotport-sessions', scope), { recursive: true })
      await writeFile(
        join(appDataDir, 'knotport-sessions', scope, 'conv-bot-broker.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'tool-tok-bot',
          KNOTPORT_AGENT_CAPABILITY_TOKEN: 'kp_sct_v1.file_payload.file_sig',
          KNOTPORT_AGENT_RPC_ENDPOINT: '/tmp/a-live.sock',
          KNOTPORT_USER_DATA_PATH: profile,
          knotportBot: '1'
        })
      )
      await writeFile(
        join(appDataDir, 'knotport-sessions', scope, 'conv-owner-plain.json'),
        JSON.stringify({
          KNOTPORT_AGENT_SESSION_TOOL_TOKEN: 'tool-tok-owner',
          KNOTPORT_AGENT_CAPABILITY_TOKEN: null,
          KNOTPORT_AGENT_RPC_ENDPOINT: null,
          KNOTPORT_USER_DATA_PATH: profile
        })
      )

      const botEnv: NodeJS.ProcessEnv = {
        KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-bot-broker',
        KNOTPORT_USER_DATA_PATH: profile,
        KNOTPORT_AGENT_RPC_ENDPOINT: '/tmp/a-stale-dead.sock'
      }
      let seenDuringTrade: { cap?: string; endpoint?: string } = {}
      await adoptSessionToolCaller(botEnv, async (token) => {
        seenDuringTrade = {
          cap: botEnv.KNOTPORT_AGENT_CAPABILITY_TOKEN,
          endpoint: botEnv.KNOTPORT_AGENT_RPC_ENDPOINT
        }
        return token === 'tool-tok-bot'
          ? {
              env: {
                KNOTPORT_AGENT_SESSION_ID: 'sess-tomorrow',
                KNOTPORT_BOT_TOOLS_TOKEN: 'bot-relay-tok',
                KNOTPORT_AGENT_CAPABILITY_TOKEN: 'kp_sct_v1.fresh_payload.fresh_sig',
                KNOTPORT_AGENT_RPC_ENDPOINT: '/tmp/a-live.sock'
              }
            }
          : { env: null }
      })
      expect(seenDuringTrade).toEqual({
        cap: 'kp_sct_v1.file_payload.file_sig',
        endpoint: '/tmp/a-live.sock'
      })
      expect(botEnv.KNOTPORT_AGENT_CAPABILITY_TOKEN).toBe('kp_sct_v1.fresh_payload.fresh_sig')
      expect(botEnv.KNOTPORT_AGENT_RPC_ENDPOINT).toBe('/tmp/a-live.sock')
      expect(botEnv.KNOTPORT_AGENT_SESSION_ID).toBe('sess-tomorrow')

      // Non-bot owner session clears any stale broker endpoint inherited from a shared server.
      const ownerEnv: NodeJS.ProcessEnv = {
        KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-owner-plain',
        KNOTPORT_USER_DATA_PATH: profile,
        KNOTPORT_AGENT_RPC_ENDPOINT: '/tmp/a-stale-dead.sock',
        KNOTPORT_AGENT_CAPABILITY_TOKEN: 'kp_sct_v1.stale.sig'
      }
      let ownerSeenDuringTrade: { cap?: string; endpoint?: string } = {}
      await adoptSessionToolCaller(ownerEnv, async () => {
        ownerSeenDuringTrade = {
          cap: ownerEnv.KNOTPORT_AGENT_CAPABILITY_TOKEN,
          endpoint: ownerEnv.KNOTPORT_AGENT_RPC_ENDPOINT
        }
        return { env: { KNOTPORT_AGENT_SESSION_ID: 'sess-owner' } }
      })
      expect(ownerSeenDuringTrade).toEqual({ cap: undefined, endpoint: undefined })
      expect(ownerEnv.KNOTPORT_AGENT_CAPABILITY_TOKEN).toBeUndefined()
      expect(ownerEnv.KNOTPORT_AGENT_RPC_ENDPOINT).toBeUndefined()
      expect(ownerEnv.KNOTPORT_AGENT_SESSION_ID).toBe('sess-owner')
    } finally {
      await rm(appDataDir, { recursive: true, force: true })
    }
  })
})
