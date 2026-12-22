/** The agents that keep MCP servers in files Knotport can read, and can attach to its hub, in the
 *  order merged rows name them. */
export const MCP_CONFIG_AGENTS = [
  'claude',
  'codex',
  'opencode',
  'gemini',
  'copilot',
  'pi',
  'grok',
  'cursor',
  'droid',
  'amp',
  'antigravity'
] as const
export type McpConfigAgent = (typeof MCP_CONFIG_AGENTS)[number]
