import { afterEach, describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from './bot.test-fixture'
import {
  reconcileResumedBotSessionPermissionMode,
  resolveReconciledBotSessionPermissionMode
} from './bot-session-permission-mode'
import { preflightBotSessionSend } from './bot-session-provider-failover'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('reconcileResumedBotSessionPermissionMode', () => {
  it('keeps saved and legacy permission records when an owner reopens Bot Home', () => {
    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',

        storedPermissionMode: 'ask',
        confined: false
      })
    ).toBeNull()

    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'claude',

        storedPermissionMode: 'ask',
        confined: false
      })
    ).toBeNull()

    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',

        storedPermissionMode: undefined,
        confined: false
      })
    ).toBeNull()
  })

  it('strictly enforces ask when confined is true and never upgrades confined sessions', () => {
    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',

        storedPermissionMode: 'ask',
        confined: true
      })
    ).toBeNull()

    expect(
      resolveReconciledBotSessionPermissionMode({
        agent: 'codex',

        storedPermissionMode: 'full-access',
        confined: true
      })
    ).toBe('ask')
  })

  it('preserves persisted Ask across fresh host instances', async () => {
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

    for (const mode of ['ask', 'full-access', undefined]) {
      expect(
        await reconcileResumedBotSessionPermissionMode({
          runtime,
          host: makeHost(mode),
          sessionId: 'home-1'
        })
      ).toBeNull()
    }

    // 4. Confined session (by policy or sessionId) -> never upgrades to full-access.
    expect(
      await reconcileResumedBotSessionPermissionMode({
        runtime,
        host: makeHost('ask'),
        sessionId: 'policy-confined'
      })
    ).toBeNull()
    expect(
      await reconcileResumedBotSessionPermissionMode({
        runtime,
        host: makeHost('ask'),
        sessionId: 'bot-group-member-1-confined-abc'
      })
    ).toBeNull()
    expect(replaceSessionOptions).not.toHaveBeenCalled()
  })

  it('keeps persisted Ask through Bot send preflight', async () => {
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
    expect(replaceSessionOptions).not.toHaveBeenCalled()
  })
})
