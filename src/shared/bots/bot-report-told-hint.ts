// The command by which a bot says which workers' reports its reply tells its owner. Knotport never reads that
// from the reply's words: the owner's language is often not the report's.

/** `ids` is the reports' message ids, or what stands for them. */
export const botReportToldCommand = (ids: string, cli = 'knotport'): string =>
  `${cli} bot report-told ${ids}`

/** The line a worker's report carries in the chat whose owner waits for it. */
export const formatBotReportToldHint = (messageId: string, cli = 'knotport'): string =>
  `Your owner is waiting for this report, ${messageId}. In the turn whose reply tells them its result, first run: ${botReportToldCommand(messageId, cli)}`
