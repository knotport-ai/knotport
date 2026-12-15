import { createHash } from 'node:crypto'
import {
  isLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from './agent-session-account-home'

export function agentSessionAccountFingerprint(
  agent: string,
  home: AgentSessionAccountHome,
  wslDistro: string | null,
  folder?: string
): string {
  const account = isLegacyAgentSessionAccountHome(home)
    ? [home.variable, home.path]
    : [home.kind, home.locator]
  return createHash('sha256')
    .update(JSON.stringify([agent, ...account, wslDistro ?? '', ...(folder ? [folder] : [])]))
    .digest('hex')
}
