import type { McpConfigAgent } from '../../../../../shared/mcp-servers/mcp-config-agents'

/** Agents the page names before they are attached. */
export const POPULAR_AGENTS = [
  'claude',
  'codex',
  'cursor'
] as const satisfies readonly McpConfigAgent[]
