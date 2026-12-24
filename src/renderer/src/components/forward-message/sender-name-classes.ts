// Name text colors for senders known only by name, as in a forwarded record.
const SENDER_NAME_CLASSES = [
  'text-group-sender-name-0',
  'text-group-sender-name-1',
  'text-group-sender-name-2',
  'text-group-sender-name-3',
  'text-group-sender-name-4',
  'text-group-sender-name-5',
  'text-group-sender-name-6'
] as const

/** FNV-1a 32-bit hash, so a sender keeps the same hue everywhere. */
export function senderNameHue(name: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % SENDER_NAME_CLASSES.length
}

/** One hue a name, whatever their order; names share one only once every hue is taken. */
export function buildSenderNameClasses(names: readonly string[]): ReadonlyMap<string, string> {
  const classes = new Map<string, string>()
  const used = new Set<number>()
  for (const name of [...new Set(names)].sort()) {
    const preferred = senderNameHue(name)
    const free = SENDER_NAME_CLASSES.map(
      (_, offset) => (preferred + offset) % SENDER_NAME_CLASSES.length
    ).find((hue) => !used.has(hue))
    const hue = free ?? preferred
    used.add(hue)
    classes.set(name, SENDER_NAME_CLASSES[hue]!)
  }
  return classes
}
