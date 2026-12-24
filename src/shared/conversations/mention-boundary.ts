// Where an `@name` token may start and end inside a message, shared by the composers and by main.

export function isMentionPrefix(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    /[\s([{\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3001\u3002\u300c\u300e\uff08\uff0c\uff01\uff1f\uff1a\uff1b]/u.test(
      ch
    )
  )
}

export function isMentionSuffix(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    /[\s.,!?:;)\]}\u3001\u3002\u300d\u300f\uff09\uff0c\uff01\uff1f\uff1a\uff1b]/u.test(ch)
  )
}

/** Finds the next boundary-valid index of `@<label>` in `lowerText`, or -1 if absent. */
export function findBoundaryMentionIndex(
  lowerText: string,
  labelLower: string,
  fromIndex = 0
): number {
  const token = `@${labelLower}`
  const normalized = lowerText.replace(/\uff20/g, '@')
  let pos = Math.max(0, fromIndex)
  while (pos <= lowerText.length - token.length) {
    const idx = normalized.indexOf(token, pos)
    if (idx === -1) {
      return -1
    }
    const before = idx > 0 ? lowerText[idx - 1] : undefined
    const after = lowerText[idx + token.length]
    if (isMentionPrefix(before) && isMentionSuffix(after)) {
      return idx
    }
    pos = idx + 1
  }
  return -1
}
