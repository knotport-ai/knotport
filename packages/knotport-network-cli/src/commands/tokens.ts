import type { ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { loadAuth } from '../config.js'
import type { CommandContext } from './context.js'

export async function runTokensCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const action = args.positionals[0]
  if (!action || (action !== 'list' && action !== 'revoke')) {
    ctx.stderr('Usage: knotport-network tokens <list|revoke <token-id>>')
    return 2
  }

  const auth = loadAuth(ctx.serverUrl, ctx.configOptions)
  if (!auth) {
    ctx.stderr('Authentication required. Run `knotport-network login` first.')
    return 1
  }

  const client = new NetworkClient({
    serverUrl: auth.serverUrl,
    token: auth.token,
    fetchImpl: ctx.fetchImpl
  })

  if (action === 'list') {
    const tokens = await client.listTokens()
    if (ctx.json) {
      ctx.stdout(JSON.stringify({ tokens }))
      return 0
    }
    if (tokens.length === 0) {
      ctx.stdout('No Personal Access Tokens found.')
      return 0
    }
    for (const token of tokens) {
      const status = token.revoked_at ? 'revoked' : 'active'
      const scopes = token.scopes.join(',')
      ctx.stdout(
        `${token.token_id}  ${token.token_prefix}...  [${status}]  scopes=${scopes}${token.expires_at ? `  expires=${token.expires_at}` : ''}`
      )
    }
    return 0
  }

  const tokenId = args.positionals[1]
  if (!tokenId) {
    ctx.stderr('Usage: knotport-network tokens revoke <token-id>')
    return 2
  }

  await client.revokeToken(tokenId)
  if (ctx.json) {
    ctx.stdout(JSON.stringify({ revoked: true, token_id: tokenId }))
  } else {
    ctx.stdout(`Revoked token ${tokenId}.`)
  }
  return 0
}
