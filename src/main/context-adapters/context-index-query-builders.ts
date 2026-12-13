/** Escape user query terms for FTS5 MATCH so punctuation never throws a syntax error. */
export function buildFtsMatchQuery(rawQuery: string): string | null {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map((token) => token.replaceAll('"', '').trim())
    .filter((token) => token.length > 0)
  if (tokens.length === 0) {
    return null
  }
  return tokens.map((token) => `"${token}"`).join(' AND ')
}

export function buildSearchFilters(query: {
  connectorIds?: readonly string[]
  accountId?: string
  kind?: string
  after?: number
  before?: number
}): { conditions: string[]; params: (string | number)[] } {
  const conditions: string[] = []
  const params: (string | number)[] = []
  if (query.connectorIds && query.connectorIds.length > 0) {
    conditions.push(`ci.connector_id IN (${query.connectorIds.map(() => '?').join(', ')})`)
    params.push(...query.connectorIds)
  }
  if (query.accountId) {
    conditions.push('ci.account_id = ?')
    params.push(query.accountId)
  }
  if (query.kind) {
    conditions.push('ci.kind = ?')
    params.push(query.kind)
  }
  if (query.after !== undefined) {
    conditions.push('ci.timestamp >= ?')
    params.push(query.after)
  }
  if (query.before !== undefined) {
    conditions.push('ci.timestamp <= ?')
    params.push(query.before)
  }
  return { conditions, params }
}
