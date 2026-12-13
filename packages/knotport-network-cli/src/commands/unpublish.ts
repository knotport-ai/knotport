import type { ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { loadAuth } from '../config.js'
import type { CommandContext } from './context.js'

export async function runUnpublishCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const resourceId = args.positionals[0]
  if (!resourceId) {
    ctx.stderr('Usage: knotport-network unpublish <resource-id>')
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

  await client.unpublishResource(resourceId)

  if (ctx.json) {
    ctx.stdout(JSON.stringify({ unpublished: true, resource_id: resourceId }))
  } else {
    ctx.stdout(`Unpublished resource ${resourceId} and purged hosted snapshots.`)
  }
  return 0
}
