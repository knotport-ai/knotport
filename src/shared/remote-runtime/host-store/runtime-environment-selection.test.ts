import { describe, expect, it } from 'vitest'
import type { PersistedRuntimeEnvironment } from '../host-catalog/runtime-environments'
import { resolveEnvironmentFromStore } from './runtime-environment-selection'
import { RuntimeEnvironmentStoreError } from './runtime-environment-store-records'

const saved = (id: string, name: string): PersistedRuntimeEnvironment => ({
  id,
  name,
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  runtimeId: null,
  endpoints: [
    {
      id: 'ws',
      kind: 'websocket',
      label: 'WebSocket',
      endpoint: 'ws://192.168.1.10:6768',
      deviceToken: `token-${id}`,
      publicKeyB64: 'key'
    }
  ],
  preferredEndpointId: 'ws'
})
const store = {
  environments: [saved('id-1', 'office-mac'), saved('id-2', 'office-mac'), saved('id-3', 'studio')]
}

describe('resolving a saved environment selector', () => {
  it('takes an id, then a name only one environment has', () => {
    expect(resolveEnvironmentFromStore(store, 'id-2').id).toBe('id-2')
    expect(resolveEnvironmentFromStore(store, 'studio').id).toBe('id-3')
  })

  it('refuses a shared name and names every id that has it, never a credential', () => {
    let refusal: unknown
    try {
      resolveEnvironmentFromStore(store, 'office-mac')
    } catch (error) {
      refusal = error
    }
    if (!(refusal instanceof RuntimeEnvironmentStoreError)) {
      throw new Error('expected the shared name to be refused')
    }
    const { message } = refusal
    expect(message).toContain('is ambiguous')
    expect(message).toContain('id-1, id-2')
    expect(message).not.toContain('id-3')
    expect(message).not.toContain('token-')
  })

  it('refuses a selector nothing has', () => {
    expect(() => resolveEnvironmentFromStore(store, 'nope')).toThrow('Unknown environment: nope')
  })
})
