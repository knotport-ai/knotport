import type {
  ChiefOfStaffDelegation,
  ChiefOfStaffDelegationStatus,
  ChiefOfStaffDelegationType
} from '../../../shared/bots/chief-of-staff-types'

export const COS_DEFAULT_MAX_SEEN_KEYS = 500
export const COS_DEFAULT_LIST_LIMIT = 50
export const COS_MAX_LIST_LIMIT = 200

export const SETTLED_DELEGATION_STATUSES = new Set<ChiefOfStaffDelegationStatus>([
  'completed',
  'failed',
  'canceled'
])

export const OPEN_DELEGATION_STATUSES: readonly ChiefOfStaffDelegationStatus[] = [
  'sent',
  'in_progress',
  'needs_you'
]

export const COS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cos_watermarks (
  bot_id TEXT PRIMARY KEY,
  last_sweep_at INTEGER NOT NULL,
  seen_event_keys TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cos_delegations (
  id TEXT PRIMARY KEY,
  cos_bot_id TEXT NOT NULL,
  target_bot_id TEXT NOT NULL,
  target_bot_name TEXT NOT NULL,
  target_chat_id TEXT,
  target_item_number INTEGER,
  message_id TEXT,
  delegation_type TEXT NOT NULL,
  subject TEXT NOT NULL,
  brief_summary TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  settled_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_cos_delegations_bot_status
  ON cos_delegations(cos_bot_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_cos_delegations_target
  ON cos_delegations(target_bot_id, updated_at DESC);
`

export function parseSeenKeys(raw: unknown): string[] {
  if (typeof raw !== 'string') {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
  } catch {
    return []
  }
}

export function boundSeenKeys(
  existing: readonly string[],
  added: readonly string[],
  maxSeenKeys: number
): string[] {
  const cap = Math.max(1, maxSeenKeys)
  const ordered: string[] = []
  const seen = new Set<string>()
  // Keep newest keys at the end so slicing from the end preserves recent event keys.
  for (const key of [...existing, ...added]) {
    if (!key) {
      continue
    }
    if (seen.has(key)) {
      const idx = ordered.indexOf(key)
      if (idx !== -1) {
        ordered.splice(idx, 1)
      }
    } else {
      seen.add(key)
    }
    ordered.push(key)
  }
  return ordered.length > cap ? ordered.slice(ordered.length - cap) : ordered
}

function asDelegationType(raw: unknown): ChiefOfStaffDelegationType {
  if (raw === 'question' || raw === 'worker') {
    return raw
  }
  return 'handoff'
}

function asDelegationStatus(raw: unknown): ChiefOfStaffDelegationStatus {
  switch (raw) {
    case 'sent':
    case 'in_progress':
    case 'needs_you':
    case 'completed':
    case 'failed':
    case 'canceled':
      return raw
    default:
      return 'sent'
  }
}

export function mapDelegationRow(row: Record<string, unknown>): ChiefOfStaffDelegation {
  return {
    id: String(row.id),
    cosBotId: String(row.cos_bot_id),
    targetBotId: String(row.target_bot_id),
    targetBotName: String(row.target_bot_name),
    targetChatId: typeof row.target_chat_id === 'string' ? row.target_chat_id : null,
    targetItemNumber: typeof row.target_item_number === 'number' ? row.target_item_number : null,
    messageId: typeof row.message_id === 'string' ? row.message_id : null,
    delegationType: asDelegationType(row.delegation_type),
    subject: String(row.subject),
    briefSummary: String(row.brief_summary),
    status: asDelegationStatus(row.status),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    settledAt: typeof row.settled_at === 'number' ? row.settled_at : null
  }
}
