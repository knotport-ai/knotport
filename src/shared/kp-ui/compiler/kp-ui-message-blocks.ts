const LANGUAGES = new Set(['kp-ui', 'kpui', 'knotport-ui', 'knotport:ui'])
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/

export function isKpUiFenceLanguage(language: string | undefined): boolean {
  return language !== undefined && LANGUAGES.has(language.toLowerCase())
}

/** The 1-based lines of a message whose fence opens a kp-ui block. Fences in lists or quotes do not. */
export function kpUiBlockLines(markdown: string): number[] {
  if (!/kp-?ui|knotport[-:]ui/i.test(markdown)) {
    return []
  }
  const lines: number[] = []
  let open: string | null = null
  markdown.split(/\r\n?|\n/).forEach((line, index) => {
    const [, fence = '', language = ''] = FENCE.exec(line) ?? []
    if (!fence) {
      return
    }
    if (open === null) {
      open = fence
      if (isKpUiFenceLanguage(language)) {
        lines.push(index + 1)
      }
    } else if (fence.startsWith(open) && line.trim() === fence) {
      open = null
    }
  })
  return lines
}
