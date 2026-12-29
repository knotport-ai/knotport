// JSON text that is only ever written up to its limit. JSON.stringify writes all of a value before its
// length can be checked, and throws on one nested a few thousand levels deep.

export type BoundedJsonLimits = {
  /** In UTF-8. */
  bytes: number
  /** Objects and arrays inside one another. */
  depth: number
}

/** The text of a value that came from JSON, as JSON.stringify gives it, or null once it is over a
 *  limit. Nothing after that point is looked at. */
export function boundedJson(value: unknown, limits: BoundedJsonLimits): string | null {
  const writer = new BoundedJsonWriter(limits.bytes, limits.depth)
  return writer.value(value, 0) ? writer.text : null
}

/** Each method is false as soon as what it writes does not fit. */
class BoundedJsonWriter {
  text = ''

  constructor(
    private room: number,
    private readonly deepest: number
  ) {}

  value(value: unknown, depth: number): boolean {
    if (typeof value === 'string') {
      return this.string(value)
    }
    if (value === null || typeof value !== 'object') {
      return this.put(JSON.stringify(value))
    }
    if (depth >= this.deepest) {
      return false
    }
    return Array.isArray(value) ? this.array(value, depth + 1) : this.object(value, depth + 1)
  }

  private array(items: readonly unknown[], depth: number): boolean {
    let before = '['
    for (const item of items) {
      if (!this.put(before) || !this.value(item, depth)) {
        return false
      }
      before = ','
    }
    return this.put(items.length === 0 ? '[]' : ']')
  }

  private object(entries: object, depth: number): boolean {
    const keys = Object.keys(entries)
    let before = '{'
    for (const key of keys) {
      if (
        !this.put(before) ||
        !this.string(key) ||
        !this.put(':') ||
        !this.value(Reflect.get(entries, key), depth)
      ) {
        return false
      }
      before = ','
    }
    return this.put(keys.length === 0 ? '{}' : '}')
  }

  private string(text: string): boolean {
    // Every UTF-16 unit takes at least a byte, so one that cannot fit is not even escaped.
    return text.length + 2 <= this.room && this.put(JSON.stringify(text))
  }

  private put(piece: string): boolean {
    this.room -= Buffer.byteLength(piece)
    if (this.room < 0) {
      return false
    }
    this.text += piece
    return true
  }
}
