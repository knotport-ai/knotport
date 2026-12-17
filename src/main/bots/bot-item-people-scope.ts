import type { BotItemListQuery } from './bot-items-reads'

/** The list's people part: the owner's own (null), any of these teammates', or everyone's (absent). */
export function peopleScope(query: Pick<BotItemListQuery, 'actsForAccounts'>): {
  sql: string
  args: string[]
} {
  const accounts = query.actsForAccounts
  if (accounts === undefined) {
    return { sql: '', args: [] }
  }
  return accounts === null
    ? { sql: ' AND items.acts_for_accounts IS NULL', args: [] }
    : {
        sql: ' AND EXISTS (SELECT 1 FROM json_each(items.acts_for_accounts) WHERE value IN (SELECT value FROM json_each(?)))',
        args: [JSON.stringify(accounts)]
      }
}
