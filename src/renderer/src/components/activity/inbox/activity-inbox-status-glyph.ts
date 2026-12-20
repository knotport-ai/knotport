import type { AgentListStatus } from '../../../../../shared/agent-status/presentation/agent-list-status'
import type { BotItemStatusGlyphKind } from '../../../../../shared/bots/bot-item-status-glyphs'

export const activityAgentStatusGlyph = {
  working: 'working',
  monitoring: 'working',
  waiting: 'waiting',
  blocked: 'needs_you',
  permission: 'needs_you',
  interrupted: 'canceled',
  failed: 'failed',
  done: 'done',
  idle: 'planned',
  unverifiable: 'stale',
  unconfirmed: 'stale'
} as const satisfies Record<AgentListStatus, BotItemStatusGlyphKind>
