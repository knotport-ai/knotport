import { TUI_AGENT_CONFIG } from '../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
// Only these ACP servers share all terminal aliases and the same subcommand grammar.
function stockAliases(agent: TuiAgent, command: string): readonly string[] {
  return (agent === 'codebuddy' || agent === 'kimi') && command === agent
    ? (TUI_AGENT_CONFIG[agent].detectCmdAliases ?? [])
    : []
}

export function resolveStockProgram(
  agent: TuiAgent,
  command: string,
  resolve: (name: string) => string | null
): string | null {
  const resolved = resolve(command)
  if (!resolved || resolved === command) {
    for (const alias of stockAliases(agent, command)) {
      const candidate = resolve(alias)
      if (candidate && candidate !== alias) {
        return candidate
      }
    }
  }

  return resolved
}
export async function resolveStockProgramAsync(
  agent: TuiAgent,
  command: string,
  resolve: (name: string) => Promise<string | null>
): Promise<string | null> {
  const resolved = await resolve(command)
  if (!resolved || resolved === command) {
    for (const alias of stockAliases(agent, command)) {
      const candidate = await resolve(alias)
      if (candidate && candidate !== alias) {
        return candidate
      }
    }
  }

  return resolved
}
