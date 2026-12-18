import type { TuiAgent } from './tui-agent'

// Keep search-only product names separate from commands probed on PATH.
export const AGENT_SEARCH_ALIASES: Partial<Record<TuiAgent, readonly string[]>> = {
  antigravity: ['agy'],
  kimi: ['kimi-code'],
  codebuddy: ['workbuddy', 'cbc', 'codebuddy-code'],
  doubao: ['doubao', '@bytedance/doubao-cli', '\u8c46\u5305']
}
