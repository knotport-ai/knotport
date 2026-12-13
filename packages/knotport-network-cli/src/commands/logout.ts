import { getBooleanFlag, type ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { clearCredentials, getCredentialsPath, loadAuth } from '../config.js'
import type { CommandContext } from './context.js'

export async function runLogoutCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const shouldRevoke = getBooleanFlag(args.flags, 'revoke')
  const auth = loadAuth(ctx.serverUrl, ctx.configOptions)
  let revokedRemote = false

  if (shouldRevoke && auth?.tokenId) {
    const client = new NetworkClient({
      serverUrl: auth.serverUrl,
      token: auth.token,
      fetchImpl: ctx.fetchImpl
    })
    try {
      await client.revokeToken(auth.tokenId)
      revokedRemote = true
    } catch (err) {
      ctx.stderr(
        `Could not revoke token remotely: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  const removed = clearCredentials(ctx.configOptions)
  const filePath = getCredentialsPath(ctx.configOptions)

  if (ctx.json) {
    ctx.stdout(
      JSON.stringify({
        logged_out: true,
        credentials_removed: removed,
        revoked_remote: revokedRemote,
        credentials_path: filePath
      })
    )
  } else if (removed) {
    ctx.stdout(`Removed local credentials (${filePath}).`)
  } else {
    ctx.stdout('No local credentials file found.')
  }

  return 0
}
