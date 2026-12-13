// Matches a comma-joined multi-pick answer back to distinct option entries, preferring exact match
// and then agent order before unordered fallback.
export function matchPickedOptions<T extends { label: string }>(
  options: readonly T[],
  words: string
): T[] | null {
  if (!words) {
    return null
  }
  const single = options.find((option) => option.label === words)
  if (single) {
    return [single]
  }
  const search = (ordered: boolean): T[] | null => {
    const dead = new Set<number>()
    const match = (at: number, from: number, mask: number): T[] | null => {
      const state = ordered ? (at << 8) | from : (at << 16) | mask
      if (dead.has(state)) {
        return null
      }
      for (let i = from; i < options.length; i++) {
        const bit = 1 << i
        if (!ordered && mask & bit) {
          continue
        }
        const option = options[i]!
        if (!words.startsWith(option.label, at)) {
          continue
        }
        const end = at + option.label.length
        if (end === words.length) {
          return [option]
        }
        if (words.startsWith(', ', end)) {
          const rest = match(end + 2, ordered ? i + 1 : 0, mask | bit)
          if (rest) {
            return [option, ...rest]
          }
        }
      }
      dead.add(state)
      return null
    }
    return match(0, 0, 0)
  }
  return search(true) ?? search(false)
}
