// One item replacing another (`--supersedes`): each side's event names the other, so either item leads to
// the one that took over or that it took over from.

/** An item named from another's event; the number is what people and the CLI call it. */
export type BotItemRef = { uid: string; number: number }

function refOf(value: unknown): BotItemRef | null {
  return typeof value === 'object' &&
    value !== null &&
    'uid' in value &&
    typeof value.uid === 'string' &&
    'number' in value &&
    typeof value.number === 'number'
    ? { uid: value.uid, number: value.number }
    : null
}

/** The items a `made` event or a delivery comment says it replaced. */
export function botItemSupersedesOf(data: Record<string, unknown>): BotItemRef[] {
  return Array.isArray(data.supersedes)
    ? data.supersedes.flatMap((entry) => refOf(entry) ?? [])
    : []
}

/** The item that replaced this one, from the status event that closed it. */
export function botItemSupersededByOf(data: Record<string, unknown>): BotItemRef | null {
  return data.cause === 'superseded' ? refOf(data.by) : null
}

/** "#12, #14" */
export function botItemRefNumbers(refs: readonly Pick<BotItemRef, 'number'>[]): string {
  return refs.map(({ number }) => `#${number}`).join(', ')
}
