import { afterEach, describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from './bot.test-fixture'
import {
  clearExplicitSessionPermissionModePick,
  markExplicitSessionPermissionModePick,
  reconcileResumedBotSessionPermissionMode,
  resolveReconciledBotSessionPermissionMode
} from './bot-session-permission-mode'
import { preflightBotSessionSend } from './bot-session-provider-failover'

afterEach(() => {
  clearExplicitSessionPermissionModePick()
  vi.restoreAllMocks()
})

describe('reconcileResumedBotSessionPermissionMode', () => {
  it('reconciles stale ask permission mode to full-access when bot permissionMode is unset or full-access', () => {
    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',
        configuredPermissionMode: undefined,
        storedPermissionMode: 'ask',
        confined: false
      })
    ).toBe('full-access')

    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'claude',
        configuredPermissionMode: 'full-access',
        storedPermissionMode: 'ask',
        confined: false
      })
    ).toBe('full-access')

    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',
        configuredPermissionMode: undefined,
        storedPermissionMode: undefined,
        confined: false
      })
    ).toBe('full-access')
  })

  it('strictly preserves ask when bot.permissionMode is explicitly set to ask', () => {
    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',
        configuredPermissionMode: 'ask',
        storedPermissionMode: 'ask',
        confined: false
      })
    ).toBeNull()
  })

  it('strictly enforces ask when confined is true and never upgrades confined sessions', () => {
    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',
        configuredPermissionMode: undefined,
        storedPermissionMode: 'ask',
        confined: true
      })
    ).toBeNull()

    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',
        configuredPermissionMode: 'full-access',
        storedPermissionMode: 'full-access',
        confined: true
      })
    ).toBe('ask')
  })

  it('reconciles persisted stale ask record via store.replaceSessionOptions unless user explicitly picked a mode or session is confined', async () => {
    const replaceSessionOptions = vi.fn(async () => ({}))
    const runtime = {
      getSessionConfinementPolicy: (id: string) =>
        id === 'policy-confined' ? ({ confined: true } as never) : null
    }
    const makeHost = (permissionMode: string | undefined) => ({
      deps: {
        store: {
          getRecord: () =>
            ({
              sessionId: 'home-1',
              provider: 'codex',
              permissionMode,
              lease: { runtimeFence: 3 }
            }) as never,
          replaceSessionOptions: replaceSessionOptions as never
        }
      }
    })

    // 1. Unset bot.permissionMode + stale 'ask' -> reconciles to 'full-access'.
    const reconciled = await reconcileResumedBotSessionPermissionMode({
      runtime,
      host: makeHost('ask'),
      bot: { permissionMode: undefined },
      sessionId: 'home-1'
    })
    expect(reconciled).toBe('full-access')
    expect(replaceSessionOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'home-1',
        fence: 3,
        permissionMode: 'full-access'
      })
    )

    // 2. Explicit user pick on the session -> does NOT override.
    replaceSessionOptions.mockClear()
    markExplicitSessionPermissionModePick('home-1')
    expect(
      await reconcileResumedBotSessionPermissionMode({
        runtime,
        host: makeHost('ask'),
        bot: { permissionMode: undefined },
        sessionId: 'home-1'
      })
    ).toBeNull()
    expect(replaceSessionOptions).not.toHaveBeenCalled()

    // 3. Explicit bot.permissionMode === 'ask' -> does NOT override.
    clearExplicitSessionPermissionModePick('home-1')
    expect(
      await reconcileResumedBotSessionPermissionMode({
        runtime,
        host: makeHost('ask'),
        bot: { permissionMode: 'ask' },
        sessionId: 'home-1'
      })
    ).toBeNull()
    expect(replaceSessionOptions).not.toHaveBeenCalled()

    // 4. Confined session (by policy or sessionId) -> never upgrades to full-access.
    expect(
      await reconcileResumedBotSessionPermissionMode({
        runtime,
        host: makeHost('ask'),
        bot: { permissionMode: undefined },
        sessionId: 'policy-confined'
      })
    ).toBeNull()
    expect(
      await reconcileResumedBotSessionPermissionMode({
        runtime,
        host: makeHost('ask'),
        bot: { permissionMode: undefined },
        sessionId: 'bot-group-member-1-confined-abc'
      })
    ).toBeNull()
    expect(replaceSessionOptions).not.toHaveBeenCalled()
  })

  it('runs stale ask reconciliation inside preflightBotSessionSend before sending a turn', async () => {
    const bot = makeTestBot({
      id: 'bot_home',
      name: 'Ask me anything',
      agent: 'codex',
      folderWorkspaceId: 'folder-home',
      permissionMode: undefined
    })
    const replaceSessionOptions = vi.fn(async () => ({}))
    const host = {
      deps: {
        store: {
          getRecord: () => ({
            sessionId: 'home-session-1',
            provider: 'codex',
            permissionMode: 'ask',
            location: { workspaceId: folderWorkspaceKey('folder-home') },
            lease: { runtimeFence: 7 }
          }),
          replaceSessionOptions
        }
      }
    } as never
    const runtime = {
      bots: { list: () => [bot] },
      requireStore: () => ({ getSettings: () => ({}) }),
      getSessionConfinementPolicy: () => null
    } as never

    await preflightBotSessionSend(runtime, host, 'home-session-1', true)
    expect(replaceSessionOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'home-session-1',
        fence: 7,
        permissionMode: 'full-access'
      })
    )
  })
})
