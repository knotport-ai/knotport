import crypto from 'node:crypto'
import readline from 'node:readline'
import { NetworkClient } from '../client.js'
import { loadAuth, resolveServerUrl } from '../config.js'
import { scanMetadataForRisks, scanSnapshotPath, scanTextContent } from '../preflight.js'
import {
  ABUSE_REPORT_REASONS,
  DEFAULT_PUBLISHER_TERMS_VERSION,
  NetworkApiError,
  RESOURCE_KINDS,
  VISIBILITY_TIERS,
  type AbuseReportReason,
  type ResourceKind,
  type VisibilityTier
} from '../types.js'
import type { CommandContext } from './context.js'
import { MCP_TOOLS } from './mcp-tools.js'

export { MCP_TOOLS } from './mcp-tools.js'

export type JsonRpcRequest = {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export type JsonRpcResponse = {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

const MCP_PROTOCOL_VERSION = '2024-11-05'
const SERVER_INFO = {
  name: 'knotport-network',
  version: '0.1.0'
}

function toolTextResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    ...(isError ? { isError: true } : {})
  }
}

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return base || `resource-${crypto.randomBytes(3).toString('hex')}`
}

async function callTool(name: string, args: Record<string, unknown>, ctx: CommandContext) {
  const auth = loadAuth(ctx.serverUrl, ctx.configOptions)
  const serverUrl = auth?.serverUrl ?? resolveServerUrl(ctx.serverUrl, null, ctx.configOptions)
  const client = new NetworkClient({
    serverUrl,
    token: auth?.token,
    fetchImpl: ctx.fetchImpl
  })

  if (name === 'network_search') {
    const result = await client.discover({
      q: typeof args.query === 'string' ? args.query : undefined,
      kind: typeof args.type === 'string' ? (args.type as ResourceKind) : undefined,
      capability: typeof args.capability === 'string' ? args.capability : undefined,
      tag: typeof args.tag === 'string' ? args.tag : undefined,
      onlineOnly: args.online_only === true,
      limit: typeof args.limit === 'number' ? args.limit : undefined
    })
    return toolTextResult(result)
  }

  if (name === 'network_inspect') {
    const address = typeof args.address === 'string' ? args.address.trim() : ''
    if (!address) {
      return toolTextResult({ error: 'Missing required parameter: address' }, true)
    }
    if (/^https?:\/\//i.test(address)) {
      const url = address.endsWith('/.well-known/ucp')
        ? address
        : `${address.replace(/\/+$/, '')}/.well-known/ucp`
      const ucp = await client.fetchUcpProfile(url)
      return toolTextResult({ address: url, ucp })
    }
    const uri = address.startsWith('knotport://')
      ? address
      : address.startsWith('@')
        ? `knotport://${address.slice(1)}`
        : `knotport://${address}`
    const resolved = await client.resolve(
      uri,
      typeof args.token === 'string' ? args.token : undefined
    )
    return toolTextResult(resolved)
  }

  if (!auth) {
    return toolTextResult(
      {
        error: 'AUTHENTICATION_REQUIRED',
        message: 'Run `knotport-network login` before calling write/authenticated tools.'
      },
      true
    )
  }

  if (name === 'network_publish') {
    const title = typeof args.title === 'string' ? args.title.trim() : ''
    if (!title) {
      return toolTextResult({ error: 'Missing required parameter: title' }, true)
    }
    const kind =
      typeof args.type === 'string' && (RESOURCE_KINDS as readonly string[]).includes(args.type)
        ? (args.type as ResourceKind)
        : 'document_collection'
    const visibility =
      typeof args.visibility === 'string' &&
      (VISIBILITY_TIERS as readonly string[]).includes(args.visibility)
        ? (args.visibility as VisibilityTier)
        : 'public_discoverable'
    const summary = typeof args.summary === 'string' ? args.summary : ''
    const slug =
      typeof args.slug === 'string' && args.slug.trim() ? args.slug.trim() : slugifyTitle(title)
    const tags = Array.isArray(args.tags)
      ? args.tags.filter((t): t is string => typeof t === 'string')
      : undefined

    const findings = scanMetadataForRisks({ title, summary, tags })
    let snapshotBytes: Buffer | undefined
    let snapshotContentType: string | undefined

    if (typeof args.file_path === 'string' && args.file_path.trim()) {
      const scan = scanSnapshotPath(args.file_path.trim())
      findings.push(...scan.findings)
      snapshotBytes = scan.content
      snapshotContentType = scan.contentType
    } else if (typeof args.snapshot_content === 'string') {
      snapshotContentType =
        typeof args.snapshot_content_type === 'string'
          ? args.snapshot_content_type
          : 'text/markdown'
      findings.push(
        ...scanTextContent(args.snapshot_content, 'inline-snapshot', {
          contentType: snapshotContentType
        })
      )
      snapshotBytes = Buffer.from(args.snapshot_content, 'utf8')
    }

    if (findings.length > 0) {
      return toolTextResult({ error: 'PREFLIGHT_FAILED', findings }, true)
    }

    const publishPayload = {
      owner_kind: 'account' as const,
      resource_slug: slug,
      resource_kind: kind,
      title,
      summary,
      visibility_tier: visibility,
      tags
    }

    let resource
    try {
      resource = await client.publishResource(publishPayload)
    } catch (err) {
      if (
        err instanceof NetworkApiError &&
        err.code === 'PUBLISHER_ATTESTATION_REQUIRED' &&
        args.confirm_attestation === true
      ) {
        await client.recordAttestation(DEFAULT_PUBLISHER_TERMS_VERSION, true)
        resource = await client.publishResource(publishPayload)
      } else {
        throw err
      }
    }

    let snapshot = null
    if (snapshotBytes && snapshotContentType) {
      snapshot = await client.uploadSnapshot(
        resource.resource_id,
        snapshotBytes,
        snapshotContentType
      )
    }

    return toolTextResult({ published: true, resource, snapshot })
  }

  if (name === 'network_unpublish') {
    const resourceId = typeof args.resource_id === 'string' ? args.resource_id.trim() : ''
    if (!resourceId) {
      return toolTextResult({ error: 'Missing required parameter: resource_id' }, true)
    }
    await client.unpublishResource(resourceId)
    return toolTextResult({ unpublished: true, resource_id: resourceId })
  }

  if (name === 'network_report') {
    const resourceId = typeof args.resource_id === 'string' ? args.resource_id.trim() : ''
    const reason = typeof args.reason === 'string' ? args.reason.trim().toLowerCase() : ''
    if (!resourceId || !(ABUSE_REPORT_REASONS as readonly string[]).includes(reason)) {
      return toolTextResult(
        {
          error: 'INVALID_REQUEST',
          message: `Provide resource_id and a valid reason (${ABUSE_REPORT_REASONS.join(', ')}).`
        },
        true
      )
    }
    const report = await client.reportResource({
      resource_id: resourceId,
      reason: reason as AbuseReportReason,
      details: typeof args.details === 'string' ? args.details : undefined
    })
    return toolTextResult(report)
  }

  return toolTextResult({ error: `Unknown tool: ${name}` }, true)
}

export async function handleMcpMessage(
  request: JsonRpcRequest,
  ctx: CommandContext
): Promise<JsonRpcResponse | null> {
  if (request.id === undefined) {
    return null
  }

  const id = request.id

  try {
    switch (request.method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO
          }
        }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} }
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } }
      case 'tools/call': {
        const params = request.params ?? {}
        const toolName = typeof params.name === 'string' ? params.name : ''
        const toolArgs =
          params.arguments && typeof params.arguments === 'object'
            ? (params.arguments as Record<string, unknown>)
            : {}
        const result = await callTool(toolName, toolArgs, ctx)
        return { jsonrpc: '2.0', id, result }
      }
      default:
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${request.method}` }
        }
    }
  } catch (err) {
    if (err instanceof NetworkApiError) {
      return {
        jsonrpc: '2.0',
        id,
        result: toolTextResult({ error: err.code, status: err.status, message: err.message }, true)
      }
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : String(err) }
    }
  }
}

export async function runMcpCommand(
  ctx: CommandContext,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout
): Promise<number> {
  const rl = readline.createInterface({
    input,
    crlfDelay: Number.POSITIVE_INFINITY
  })

  for await (const line of rl) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    let parsed: JsonRpcRequest
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest
    } catch {
      const errResp: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' }
      }
      output.write(`${JSON.stringify(errResp)}\n`)
      continue
    }

    const response = await handleMcpMessage(parsed, ctx)
    if (response) {
      output.write(`${JSON.stringify(response)}\n`)
    }
  }

  return 0
}
