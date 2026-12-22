import { describe, expect, it } from 'vitest'
import {
  botAccessReach,
  botMcpReachScope,
  botReachLineText,
  botStartingPermission
} from './bot-access-reach'

describe('bot-access-reach (P1-1 & P2-4)', () => {
  it('resolves "Same as chats" (null/undefined) from the user global chat permission setting instead of forcing full-access', () => {
    expect(botStartingPermission({ agent: 'claude', permissionMode: null }, 'ask')).toEqual({
      mode: 'ask',
      fellBackFrom: null
    })
    expect(botStartingPermission({ agent: 'codex', permissionMode: undefined }, 'auto')).toEqual({
      mode: 'auto',
      fellBackFrom: null
    })
    expect(botStartingPermission({ agent: 'claude', permissionMode: null }, null)).toEqual({
      mode: null,
      fellBackFrom: null
    })
    expect(
      botStartingPermission({ agent: 'claude', permissionMode: 'full-access' }, 'ask')
    ).toEqual({
      mode: 'full-access',
      fellBackFrom: null
    })
  })

  it('honestly reports environment allowlist, MCP allowlist scope, and non-owner confinement in reach lines', () => {
    const permission = botStartingPermission({ agent: 'claude', permissionMode: null }, 'ask')
    const lines = botAccessReach({
      agent: 'claude',
      permission,
      connector: 'slack',
      google: [],
      envInheritAll: false,
      mcp: botMcpReachScope({ hostMcpServers: true, allowedMcpServers: ['linear', 'github'] }),
      includeOtherPeople: true
    })

    const ctx = {
      name: 'Helper',
      agentLabel: 'Claude',
      place: { computer: 'this computer' },
      mode: (m: string) => ({ label: m, description: `Mode ${m}` })
    }
    const texts = lines.map((line) => botReachLineText(line, ctx))
    expect(texts.some((t) => t.title.includes('Safe environment allowlist'))).toBe(true)
    expect(texts.some((t) => t.title.includes('Allowed host MCP servers: linear, github'))).toBe(
      true
    )
    expect(
      texts.some((t) => t.title.includes('Other people’s requests can use this bot’s tools too'))
    ).toBe(true)
    const permLine = texts.find((t) => t.title.includes('ask'))
    expect(permLine?.detail).toContain('Only the owner can approve')
  })
})
