import type { BotToolServer } from '../../../../shared/bot-tools'
import { parseBotToolPaste } from '../../../../shared/bot-tool-paste'

/** A pasted URL, or the command line that starts a server; its name from the URL or package. */
export function botToolServerOf(source: string, name?: string): BotToolServer {
  const parsed = parseBotToolPaste(source, process.platform)
  return { ...parsed, name: name ?? parsed.name }
}
