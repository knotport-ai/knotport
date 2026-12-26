// What a bot's words say in its own voice, before a reader looks for asks, pushes, waits or pull requests
// in them: code blocks, inline code and quoted lines are someone else's words or examples, never its own.

/** `text` without fenced code, inline code and quoted lines. */
export function botTextWithoutCode(text: string): string {
  return text
    .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, '\n')
    .replace(/`[^`\n]*`/g, ' ')
    .split('\n')
    .filter((line) => !/^\s*>/.test(line))
    .join('\n')
}

/** `botTextWithoutCode`, and links read as their labels: a link to an item keeps its number (`item 42`),
 *  and no address, Markdown link target or bare URL, is left for a question mark or a word to match in. */
export function botProse(text: string): string {
  return botTextWithoutCode(text)
    .replace(/!?\[([^\]\n]*)\]\(\s*item:(\d+)\s*\)/gi, '$1 (item $2)')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/<?\b(?:https?|file):\/\/[^\s<>)\]]+>?/gi, ' ')
}

/** The clauses of `text`, split at sentence and clause punctuation in either language. */
export function botClauses(text: string): string[] {
  return text
    .split(/[,;:\uFF0C\uFF1B\uFF1A\u3001\u3002\uFF01\uFF1F\n]+|[.!?](?=\s|$)/)
    .map((clause) => clause.trim())
    .filter(Boolean)
}
