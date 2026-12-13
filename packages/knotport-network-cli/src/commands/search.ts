import { getBooleanFlag, getStringFlag, type ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { loadAuth, resolveServerUrl } from '../config.js'
import { RESOURCE_KINDS, type ResourceKind } from '../types.js'
import type { CommandContext } from './context.js'

function parseResourceKind(raw?: string): ResourceKind | undefined {
  if (!raw) {
    return undefined
  }
  const normalized = raw.trim().toLowerCase()
  if ((RESOURCE_KINDS as readonly string[]).includes(normalized)) {
    return normalized as ResourceKind
  }
  throw new Error(`Invalid resource type "${raw}". Allowed values: ${RESOURCE_KINDS.join(', ')}`)
}

export async function runSearchCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const query = args.positionals.join(' ').trim() || undefined
  const kind = parseResourceKind(getStringFlag(args.flags, 'type', 'kind'))
  const capability = getStringFlag(args.flags, 'capability')
  const tag = getStringFlag(args.flags, 'tag')
  const category = getStringFlag(args.flags, 'category')
  const scope = getStringFlag(args.flags, 'scope')
  const onlineOnly = getBooleanFlag(args.flags, 'online-only')

  const limitRaw = getStringFlag(args.flags, 'limit')
  const offsetRaw = getStringFlag(args.flags, 'offset')
  const limit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : undefined
  const offset = offsetRaw !== undefined ? Number.parseInt(offsetRaw, 10) : undefined

  if (limit !== undefined && (!Number.isFinite(limit) || limit < 1 || limit > 100)) {
    ctx.stderr('--limit must be an integer between 1 and 100.')
    return 2
  }
  if (offset !== undefined && (!Number.isFinite(offset) || offset < 0)) {
    ctx.stderr('--offset must be a non-negative integer.')
    return 2
  }

  const auth = loadAuth(ctx.serverUrl, ctx.configOptions)
  const serverUrl = auth?.serverUrl ?? resolveServerUrl(ctx.serverUrl, null, ctx.configOptions)

  const client = new NetworkClient({
    serverUrl,
    token: auth?.token,
    fetchImpl: ctx.fetchImpl
  })

  const result = await client.discover({
    q: query,
    kind,
    capability,
    tag,
    category,
    scope,
    onlineOnly,
    limit,
    offset
  })

  if (ctx.json) {
    ctx.stdout(JSON.stringify(result))
    return 0
  }

  if (result.items.length === 0) {
    ctx.stdout('No matching Knotport Network resources found.')
    return 0
  }

  ctx.stdout(`Found ${result.total} resource(s) (showing ${result.items.length}):`)
  for (const item of result.items) {
    const status = item.host_online ? 'online' : 'static/offline'
    ctx.stdout(`- ${item.title} [${item.resource_kind}] (${status})`)
    ctx.stdout(`  URI: ${item.canonical_uri}  ID: ${item.resource_id}`)
    if (item.summary) {
      ctx.stdout(`  ${item.summary}`)
    }
  }
  return 0
}
