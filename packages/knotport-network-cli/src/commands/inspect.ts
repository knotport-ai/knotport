import { getStringFlag, type ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { loadAuth, resolveServerUrl } from '../config.js'
import type { CommandContext } from './context.js'

function normalizeAddress(
  raw: string
): { kind: 'http'; url: string } | { kind: 'knotport'; uri: string } {
  const trimmed = raw.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    const url = trimmed.endsWith('/.well-known/ucp')
      ? trimmed
      : `${trimmed.replace(/\/+$/, '')}/.well-known/ucp`
    return { kind: 'http', url }
  }
  if (trimmed.startsWith('knotport://')) {
    return { kind: 'knotport', uri: trimmed }
  }
  if (trimmed.startsWith('@')) {
    return { kind: 'knotport', uri: `knotport://${trimmed.slice(1)}` }
  }
  return { kind: 'knotport', uri: `knotport://${trimmed}` }
}

export async function runInspectCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const address = args.positionals[0]
  if (!address) {
    ctx.stderr(
      'Usage: knotport-network inspect <knotport://handle/slug | https://host/.well-known/ucp>'
    )
    return 2
  }

  const unlistedToken = getStringFlag(args.flags, 'token')
  const auth = loadAuth(ctx.serverUrl, ctx.configOptions)
  const serverUrl = auth?.serverUrl ?? resolveServerUrl(ctx.serverUrl, null, ctx.configOptions)

  const client = new NetworkClient({
    serverUrl,
    token: auth?.token,
    fetchImpl: ctx.fetchImpl
  })

  const target = normalizeAddress(address)

  if (target.kind === 'http') {
    const profile = await client.fetchUcpProfile(target.url)
    if (ctx.json) {
      ctx.stdout(JSON.stringify({ address: target.url, ucp: profile }))
    } else {
      ctx.stdout(`UCP Profile: ${target.url}`)
      ctx.stdout(JSON.stringify(profile, null, 2))
    }
    return 0
  }

  const resolved = await client.resolve(target.uri, unlistedToken)
  if (ctx.json) {
    ctx.stdout(JSON.stringify(resolved))
    return 0
  }

  ctx.stdout(`Title: ${resolved.title ?? '(untitled)'}`)
  if (resolved.canonical_uri) {
    ctx.stdout(`URI: ${resolved.canonical_uri}`)
  }
  if (resolved.resource_id) {
    ctx.stdout(`ID: ${resolved.resource_id}`)
  }
  if (resolved.resource_kind) {
    ctx.stdout(`Kind: ${resolved.resource_kind}`)
  }
  if (resolved.visibility_tier) {
    ctx.stdout(`Visibility: ${resolved.visibility_tier}`)
  }
  if (resolved.owner_display_name) {
    ctx.stdout(`Publisher: ${resolved.owner_display_name}`)
  }
  if (resolved.https_url) {
    ctx.stdout(`HTTPS: ${resolved.https_url}`)
  }
  if (resolved.ucp_profile_url) {
    ctx.stdout(`UCP: ${resolved.ucp_profile_url}`)
  }
  if (resolved.snapshot_url) {
    ctx.stdout(`Snapshot: ${resolved.snapshot_url}`)
  }
  if (resolved.summary) {
    ctx.stdout(`Summary: ${resolved.summary}`)
  }
  if (resolved.capabilities && resolved.capabilities.length > 0) {
    ctx.stdout(`Capabilities: ${resolved.capabilities.join(', ')}`)
  }
  return 0
}
