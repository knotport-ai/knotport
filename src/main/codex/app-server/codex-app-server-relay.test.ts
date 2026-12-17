import { describe, expect, it, vi } from 'vitest'
import * as appServer from './codex-app-server-connection'
import { codexConnectionOpener } from '../structured/acquisition/codex-structured-connection-opener'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../shared/security/agent-capability-env'
import { SessionCapabilityTokenRegistry } from '../../security/session-capability-token'
import { launchToolsRefreshDue } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-delivery-loop-deps'
import { ProviderRelayKeptState } from '../../daemon/provider-relay/provider-relay-kept-state'
import type { RelayedProviderChild } from '../../provider-relay/relayed-provider-child'
import {
  codexKeptLaunchOutgrown,
  codexLaunchToolsKey,
  codexRelayKeepFor
} from './codex-app-server-relay'

function fakeReattachedChild(launchNote: string | undefined): RelayedProviderChild {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: codexKeptLaunchOutgrown reads only attachResult and replayAcked.
  return {
    attachResult: launchNote === undefined ? {} : { launchNote },
    replayAcked: () => true
  } as unknown as RelayedProviderChild
}

describe('codexRelayKeepFor launchNote round-trip', () => {
  it('retires an idle pre-upgrade command environment once, without interrupting a running turn', async () => {
    const spawn = vi.spyOn(appServer, 'spawnRelayedCodexAppServerConnection')
    try {
      const credentials = new SessionCapabilityTokenRegistry()
      const launchKey = async (endpoint: string) => {
        const { token } = credentials.issue({
          botId: 'bot',
          sessionId: 'chat',
          principalKind: 'bot',
          actsFor: 'owner'
        })
        codexConnectionOpener({}, 'chat', {
          commandEnv: {
            [AGENT_CAPABILITY_TOKEN_ENV]: token,
            [AGENT_RPC_ENDPOINT_ENV]: endpoint
          }
        })
        const key = await spawn.mock.calls.at(-1)?.[0].toolsKey?.()
        if (!key) {
          throw new Error('no launch key')
        }
        expect(key).not.toContain(token)
        expect(key).not.toContain(endpoint)
        return key
      }
      const legacy = await codexLaunchToolsKey(undefined)
      const keys = [
        legacy,
        await launchKey('broker-1'),
        await launchKey('broker-2'),
        await launchKey('broker-3')
      ]
      for (const [i, key] of keys.entries()) {
        const kept = new ProviderRelayKeptState()
        kept.configure(codexRelayKeepFor(key))
        const child = fakeReattachedChild(kept.attachDetails(0).launchNote)
        const next = keys[i + 1]
        if (next) {
          const check = codexKeptLaunchOutgrown(child, next)
          let working = true
          const refresh = launchToolsRefreshDue(
            undefined,
            async () => working,
            (_, outdated, owes) => check(outdated, owes)
          )
          expect(await refresh?.('chat', 'queued-send')).toBe('not-due')
          working = false
          expect(await refresh?.('chat', 'queued-send')).toBe('due')
        }
        if (i > 0) {
          const same = codexKeptLaunchOutgrown(child, await launchKey(`broker-${i}`))
          expect(await same(false, async () => false)).toBeUndefined()
        }
      }
    } finally {
      spawn.mockRestore()
    }
  })

  it('survives keep-spec parsing (including pre-fix daemons) and avoids false outgrown retirement', async () => {
    const toolsKey = await codexLaunchToolsKey(undefined)
    expect(toolsKey).toBe('none')

    const spec = codexRelayKeepFor(toolsKey)
    expect(spec?.note).toBe('tools=none')
    // Adopted pre-fix daemons drop keep specs whose named arrays are all empty.
    expect(spec?.answers.length).toBeGreaterThan(0)

    const kept = new ProviderRelayKeptState()
    kept.configure(spec)
    kept.observeRequest('j:1', 1, 'initialize', '{"id":1,"method":"initialize","params":{}}')
    expect(kept.awaiting).toBe(false)

    const { launchNote } = kept.attachDetails(0)
    expect(launchNote).toBe('tools=none')

    const sameTools = codexKeptLaunchOutgrown(fakeReattachedChild(launchNote), toolsKey)
    expect(await sameTools(false, async () => false)).toBeUndefined()

    const changedTools = codexKeptLaunchOutgrown(fakeReattachedChild(launchNote), 'other-key')
    expect(await changedTools(false, async () => false)).toBe(true)
  })
})
