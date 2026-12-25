export type KpUiDiffLine =
  | { readonly kind: 'same' | 'added' | 'removed'; readonly number: string; readonly text: string }
  /** Lines were left out here. */
  | { readonly kind: 'gap'; readonly number: ''; readonly text: string }
  /** What a reviewer says about the line above. */
  | { readonly kind: 'note'; readonly who: string | null; readonly text: string }

const HUNK = /^@@ .*?\+(\d+).*?@@\s?(.*)$/
const HEADER = /^(?:diff --git |index [\da-f]+\.\.|--- |\+\+\+ )/
const NOTE = /^\s*>>\s?(?:([^:\uFF1A]{1,40})[:\uFF1A]\s*)?(.*)$/

/** A diff written with the indentation of its tag gets it taken off again. */
function withoutIndent(lines: readonly string[]): readonly string[] {
  if (lines.some((line) => /^[+-]/.test(line))) {
    return lines
  }
  const indents = lines.flatMap((line) => /^(\s+)[+-]/.exec(line)?.[1]?.length ?? [])
  const indent = indents.length > 0 ? Math.min(...indents) : 0
  const cut = new RegExp(`^\\s{0,${indent}}`)
  return lines.map((line) => line.replace(cut, ''))
}

/** Reads a unified diff; lines count from `from` until a hunk header says where they are. */
export function readKpUiDiff(source: string, from: number): KpUiDiffLine[] {
  const lines = withoutIndent(source.replace(/^\s*\n|\s+$/g, '').split('\n'))
  const result: KpUiDiffLine[] = []
  let next = Math.round(from)
  for (const line of lines) {
    const hunk = HUNK.exec(line)
    const note = NOTE.exec(line)
    if (hunk) {
      next = Number(hunk[1])
      if (result.length > 0 || hunk[2]) {
        result.push({ kind: 'gap', number: '', text: hunk[2] ?? '' })
      }
    } else if (note) {
      result.push({ kind: 'note', who: note[1]?.trim() ?? null, text: note[2] ?? '' })
    } else if (line.startsWith('+') && !HEADER.test(line)) {
      result.push({ kind: 'added', number: String(next++), text: line.slice(1) })
    } else if (line.startsWith('-') && !HEADER.test(line)) {
      result.push({ kind: 'removed', number: '', text: line.slice(1) })
    } else if (!HEADER.test(line)) {
      result.push({ kind: 'same', number: String(next++), text: line.replace(/^ /, '') })
    }
  }
  return result
}

export type KpUiCodePiece = {
  readonly kind: 'plain' | 'comment' | 'string' | 'keyword' | 'number' | 'call'
  readonly text: string
}

const TOKEN =
  /(?<comment>\/\/.*$|^\s*#.*$)|(?<string>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`)|\b(?<keyword>const|let|var|return|if|else|for|while|switch|case|async|await|export|import|from|function|func|def|class|struct|enum|type|interface|throw|throws|try|catch|new|guard|static|public|private|null|nil|None|true|false|True|False|undefined|self|this|in|of|as)\b|\b(?<number>\d[\d_.]*)\b|(?<call>[A-Za-z_]\w*)(?=\()/g
const LONGEST_TINTED = 400

/** Enough colour to read a few lines of code by, in whatever language they are. */
export function tintKpUiCode(text: string): KpUiCodePiece[] {
  if (text.length > LONGEST_TINTED) {
    return [{ kind: 'plain', text }]
  }
  const pieces: KpUiCodePiece[] = []
  let from = 0
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > from) {
      pieces.push({ kind: 'plain', text: text.slice(from, match.index) })
    }
    const kind =
      (['comment', 'string', 'keyword', 'number', 'call'] as const).find(
        (name) => match.groups?.[name] !== undefined
      ) ?? 'plain'
    pieces.push({ kind, text: match[0] })
    from = match.index + match[0].length
  }
  return from < text.length || pieces.length === 0
    ? [...pieces, { kind: 'plain', text: text.slice(from) }]
    : pieces
}
