// Every CHAT_CHANGED event carries a whole new snapshot cloned over IPC. Reusing the previous objects
// for the parts that did not change keeps a tick from one conversation from handing every open chat
// new objects (and re-rendering its transcript).

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function itemId(value: unknown): string | null {
  if (!isPlainObject(value)) {
    return null
  }
  for (const key of ['id', 'clientId', 'runId']) {
    if (typeof value[key] === 'string') {
      return `${key}:${value[key]}`
    }
  }
  return null
}

function shareArray(prev: readonly unknown[], next: readonly unknown[]): readonly unknown[] {
  // Lists such as groups re-sort when one gets a message, so match items by id before position.
  const prevById = new Map<string, unknown>()
  for (const item of prev) {
    const id = itemId(item)
    if (id !== null) {
      prevById.set(id, item)
    }
  }
  let same = prev.length === next.length
  const shared = next.map((item, index) => {
    const id = itemId(item)
    const match = id !== null && prevById.has(id) ? prevById.get(id) : prev[index]
    const value = shareStructure(match, item)
    if (value !== prev[index]) {
      same = false
    }
    return value
  })
  return same ? prev : shared
}

/** Returns `next`, with every part deep-equal to the matching part of `prev` replaced by that part. */
export function shareStructure<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) {
    return next
  }
  if (Array.isArray(prev) && Array.isArray(next)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the result is `next` with deep-equal items swapped for prev's, so it has next's type.
    return shareArray(prev, next) as T
  }
  if (!isPlainObject(prev) || !isPlainObject(next)) {
    return next
  }
  const prevKeys = Object.keys(prev)
  const nextKeys = Object.keys(next)
  let same = prevKeys.length === nextKeys.length
  const shared: Record<string, unknown> = {}
  for (const key of nextKeys) {
    const value = shareStructure(prev[key], next[key])
    shared[key] = value
    if (value !== prev[key] || !Object.hasOwn(prev, key)) {
      same = false
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: prev is returned only when deep-equal to `next`, and `shared` is next with equal parts swapped in.
  return (same ? prev : shared) as T
}
