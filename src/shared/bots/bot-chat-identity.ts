/** Every chat in a bot's home workspace belongs to that bot unless an external link names another bot. */
export function botOwnsChatSession(
  bot: { id: string; chatSessionId?: string | null },
  sessionId: string | null,
  links: readonly unknown[] = []
): boolean {
  if (sessionId === null) {
    return false
  }
  if (bot.chatSessionId === sessionId) {
    return true
  }
  for (const link of links) {
    if (
      link !== null &&
      typeof link === 'object' &&
      'sessionId' in link &&
      link.sessionId === sessionId &&
      'bot' in link &&
      link.bot !== null &&
      typeof link.bot === 'object' &&
      'botId' in link.bot &&
      typeof link.bot.botId === 'string'
    ) {
      return link.bot.botId === bot.id
    }
  }
  return true
}
