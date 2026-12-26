// An item's `edited` event as Activity reads it: each text field it changed (title, description, done
// means) with its value before and after. The host writes `data.fields` as `{ [field]: { from, to } }`,
// both strings or null (null: empty). Shapes from older or other writers still read: a bare new value is
// an after with no before, and a field named without values (`fields: ['title']`) shows that it changed.
// The yes-or-no fields an edit can carry (auto-close, self-closing) are not text edits.

export const BOT_ITEM_TEXT_FIELDS = ['title', 'description', 'doneMeans'] as const
export type BotItemTextField = (typeof BOT_ITEM_TEXT_FIELDS)[number]

export type BotItemFieldEdit = {
  field: BotItemTextField
  /** Null: it was empty, or `recorded` is false. */
  before: string | null
  /** Null: it was cleared, or `recorded` is false. */
  after: string | null
  /** The event carries the values; false where it only names the field. */
  recorded: boolean
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function fieldEdit(field: BotItemTextField, change: unknown): BotItemFieldEdit {
  if (typeof change === 'string') {
    return { field, before: null, after: textOrNull(change), recorded: true }
  }
  if (typeof change === 'object' && change !== null && ('from' in change || 'to' in change)) {
    const before = 'from' in change ? textOrNull(change.from) : null
    const after = 'to' in change ? textOrNull(change.to) : null
    return { field, before, after, recorded: true }
  }
  return { field, before: null, after: null, recorded: false }
}

/** The text fields an `edited` event changed, title first, then description and done means. */
export function botItemFieldEdits(data: Readonly<Record<string, unknown>>): BotItemFieldEdit[] {
  const { fields } = data
  if (Array.isArray(fields)) {
    const named = new Set(fields.filter((name): name is string => typeof name === 'string'))
    return BOT_ITEM_TEXT_FIELDS.filter((field) => named.has(field)).map((field) =>
      fieldEdit(field, undefined)
    )
  }
  if (typeof fields !== 'object' || fields === null) {
    return []
  }
  const changes = new Map<string, unknown>(Object.entries(fields))
  return BOT_ITEM_TEXT_FIELDS.filter((field) => changes.has(field)).map((field) =>
    fieldEdit(field, changes.get(field))
  )
}
