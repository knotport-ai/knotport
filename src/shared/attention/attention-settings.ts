// What the owner chose for "My rhythm". Only choices live here: everything learned sits in the host's
// own store, where forgetting it deletes it.

/** What an alert is about, as the owner names what may reach them while they sleep. */
export const ATTENTION_CATEGORIES = [
  'questions',
  'approvals',
  'people',
  'briefings',
  'problems',
  'updates'
] as const
export type AttentionCategory = (typeof ATTENTION_CATEGORIES)[number]

export type AttentionSettings = {
  /** Off: each decision is only recorded, and every alert goes out as it always did. */
  holding: boolean
  /** Off: nothing more is learned or recorded. What was learned stays until it is forgotten. */
  learning: boolean
  /** The owner asked for quiet until then, whatever was learned. */
  doNotDisturbUntil: number | null
  /** What still alerts while the owner sleeps or asked not to be disturbed. */
  letThrough: AttentionCategory[]
  /** Keeps when this computer was in use, by the quarter hour. */
  presenceHistory: boolean
}

export type AttentionGlobalSettings = {
  /** Read through `readAttentionSettings`, which fills in what is missing. */
  attention?: AttentionSettings
}

export const ATTENTION_SETTINGS_DEFAULTS: AttentionSettings = {
  holding: false,
  learning: true,
  doNotDisturbUntil: null,
  letThrough: [],
  presenceHistory: false
}

export const DO_NOT_DISTURB_MS = 2 * 60 * 60 * 1000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The stored choice, with anything missing or damaged at its default. */
export function readAttentionSettings(stored: unknown): AttentionSettings {
  if (!isRecord(stored)) {
    return ATTENTION_SETTINGS_DEFAULTS
  }
  const until = stored.doNotDisturbUntil
  const letThrough: readonly unknown[] = Array.isArray(stored.letThrough) ? stored.letThrough : []
  return {
    holding: stored.holding === true,
    learning: stored.learning !== false,
    doNotDisturbUntil: typeof until === 'number' && Number.isFinite(until) ? until : null,
    letThrough: ATTENTION_CATEGORIES.filter((category) => letThrough.includes(category)),
    presenceHistory: stored.presenceHistory === true
  }
}
