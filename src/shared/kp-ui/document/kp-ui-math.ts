export type KpUiMathPiece = {
  readonly kind: 'text' | 'letter' | 'sub' | 'sup'
  readonly text: string
}

const PIECES =
  /([_^])(?:\{([^{}]{1,40})\}|\(([^()]{1,40})\)|([A-Za-z\u03B1-\u03C9\u0391-\u03A9\d+\u2212-]{1,12}|\p{Script=Han}{1,4}))|[A-Za-z\u03B1-\u03C9\u0391-\u03A9]+/gu
/** `sin`, `ln` and `max` are names, and stay upright. */
const UPRIGHT = new Set(['ln', 'lg', 'if', 'or'])

/** Reads `v_0 cos θ`, `½gt^2`: variables, and what stands below or above them. */
export function kpUiPlainMath(source: string): KpUiMathPiece[] {
  const pieces: KpUiMathPiece[] = []
  let from = 0
  let inUnit = false
  for (const match of source.matchAll(PIECES)) {
    const [whole, mark, braced, bracketed, bare] = match
    const before = source.slice(from, match.index)
    if (before) {
      pieces.push({ kind: 'text', text: before })
    }
    from = match.index + whole.length
    if (mark) {
      pieces.push({ kind: mark === '_' ? 'sub' : 'sup', text: braced ?? bracketed ?? bare ?? '' })
      continue
    }
    // `26 m` and the rest of `m/s` are units; `2g` is a factor.
    inUnit = /\d\s$/.test(source.slice(0, match.index)) || (inUnit && before === '/')
    const variable = whole.length <= 2 && !inUnit && !UPRIGHT.has(whole)
    pieces.push({ kind: variable ? 'letter' : 'text', text: whole })
  }
  return from < source.length ? [...pieces, { kind: 'text', text: source.slice(from) }] : pieces
}
