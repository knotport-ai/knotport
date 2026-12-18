import type { NativeChatBlock } from '../native-chat/native-chat-types'

export const CONTEXT_FOOTER =
  'Use this conversation history as background context for what the user asks next.'
export const EMPTY_CONTEXT =
  '(No prior messages yet. Help the user with tasks related to this conversation.)'

/** Older launches pasted the snapshot into the draft. Match the generated prefix only. */
export function withoutInheritedContext(text: string): string {
  if (!text.startsWith('Inherited context from ')) {
    return text
  }
  const header =
    /^Inherited context from (?:People DM with [^\r\n]+|Group "[^\r\n]+")([:.])(?:\r?\n|$)/.exec(
      text
    )
  if (!header) {
    return text
  }
  const rest = text.slice(header[0].length).trimStart()
  if (header[1] === '.') {
    return rest
  }
  if (rest.startsWith(EMPTY_CONTEXT)) {
    return rest.slice(EMPTY_CONTEXT.length).trimStart()
  }
  if (!/^```text\r?\n/.test(rest)) {
    return text
  }
  // A participant may have pasted code. Prefer the generated footer over any inner fence.
  const footer = rest.indexOf(CONTEXT_FOOTER)
  if (footer !== -1 && rest.slice(0, footer).trimEnd().endsWith('```')) {
    return rest.slice(footer + CONTEXT_FOOTER.length).trimStart()
  }
  const close = /\n```(?:\r?\n|$)/.exec(rest)
  return close ? rest.slice(close.index + close[0].length).trimStart() : text
}

export function visibleConversationBlocks(blocks: NativeChatBlock[]): NativeChatBlock[] {
  const first = blocks[0]
  if (first?.type !== 'text') {
    return blocks
  }
  const text = withoutInheritedContext(first.text)
  if (text === first.text) {
    return blocks
  }
  return text ? [{ ...first, text }, ...blocks.slice(1)] : blocks.slice(1)
}
