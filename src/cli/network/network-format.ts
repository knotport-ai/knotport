// Formatting, flag parsing, and inline content helpers for `knotport network` CLI commands.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve as resolvePath } from 'node:path'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { resolvePublishTaxonomy, stripPublishTaxonomyTags } from '../../shared/ucp/publish-taxonomy'
import {
  buildCustomDomainDnsRecords,
  type DiscoveryItem,
  type NetworkResource,
  type ResourceAnalytics,
  type ResourceOwnerKind,
  type VerifyCustomDomainResult
} from '../../shared/ucp/ucp-wire'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'

const CONFINED_SESSION_RE = /-confined-[0-9a-f]{12}$/
export const DISCOVER_SCOPES = new Set(['public', 'contacts', 'groups', 'all'])

export function assertNotConfinedSession(): void {
  const sessionId = readInjectedAgentSessionId()
  if (sessionId && CONFINED_SESSION_RE.test(sessionId)) {
    throw new RuntimeClientError(
      'forbidden',
      'Publishing or unpublishing Knotport Network resources is not permitted during a confined non-owner turn.'
    )
  }
}

export function stringFlag(ctx: HandlerContext, name: string): string | undefined {
  const value = ctx.flags.get(name)
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function rawStringFlag(ctx: HandlerContext, name: string): string | undefined {
  const value = ctx.flags.get(name)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function booleanFlag(ctx: HandlerContext, name: string): boolean {
  return ctx.flags.get(name) === true
}

export function parseIntFlag(
  ctx: HandlerContext,
  name: string,
  min: number,
  max?: number
): number | undefined {
  const raw = stringFlag(ctx, name)
  if (!raw) {
    return undefined
  }
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isInteger(parsed) || String(parsed) !== raw || parsed < min) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --${name} "${raw}": expected an integer >= ${min}.`
    )
  }
  if (max !== undefined && parsed > max) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --${name} "${raw}": expected an integer <= ${max}.`
    )
  }
  return parsed
}

export function parseThresholdMinor(raw: string | undefined): number | null {
  if (!raw) {
    return null
  }
  const parsed = Number.parseFloat(raw)
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --threshold "${raw}": expected a non-negative number.`
    )
  }
  return Math.round(parsed * 100)
}

export function parseOwnerKind(raw: string | undefined): ResourceOwnerKind {
  if (!raw || raw === 'account') {
    return 'account'
  }
  if (raw === 'group') {
    return 'group'
  }
  throw new RuntimeClientError(
    'invalid_argument',
    `Invalid --owner-kind "${raw}": expected "account" or "group".`
  )
}

export function parseTags(raw: string | undefined): string[] {
  if (!raw) {
    return []
  }
  return raw
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 20)
}

export function deriveTitleFromContent(content: string): string {
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    const heading = trimmed.replace(/^#{1,6}\s+/, '').trim()
    if (heading) {
      return heading.slice(0, 120)
    }
  }
  return ''
}

export function deriveSummaryFromContent(content: string): string {
  const plain = content
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length <= 240 ? plain : `${plain.slice(0, 237)}...`
}

function formatTaxonomySummary(
  resource: Pick<NetworkResource, 'resource_kind' | 'metadata' | 'tags' | 'capabilities'>
): string {
  const taxonomy = resolvePublishTaxonomy(resource)
  const base = `${taxonomy.category}/${taxonomy.subtype}`
  if (taxonomy.category === 'service' && taxonomy.deliveryInterfaces.length > 0) {
    return `${base} (${taxonomy.deliveryInterfaces.join(', ')})`
  }
  return base
}

export function formatPublishedSummary(data: {
  resource: NetworkResource
  canonicalUri: string | null
  httpsUrl: string | null
  publishedFilePath?: string | null
}): string {
  const lines = [
    `Published "${data.resource.title}" (${data.resource.resource_id})`,
    `Type: ${formatTaxonomySummary(data.resource)} | Visibility: ${data.resource.visibility_tier}`
  ]
  if (data.canonicalUri) {
    lines.push(`Knotport URI: ${data.canonicalUri}`)
  }
  if (data.httpsUrl) {
    lines.push(`HTTPS URL:    ${data.httpsUrl}`)
  }
  if (data.resource.custom_domain) {
    const records = buildCustomDomainDnsRecords(data.resource.custom_domain, {
      dnsTarget: data.resource.dns_target,
      verificationToken: data.resource.custom_domain_verification_token
    })
    lines.push(
      `Custom domain: ${data.resource.custom_domain} (${data.resource.custom_domain_status ?? 'pending'})`
    )
    lines.push(`DNS CNAME:    ${records.cnameHost} -> ${records.cnameTarget}`)
    if (records.hasExactToken) {
      lines.push(`DNS TXT:      ${records.txtHost} = ${records.txtValue}`)
    }
  }
  if (data.publishedFilePath) {
    lines.push(`Artifact:     ${data.publishedFilePath}`)
  }
  return lines.join('\n')
}

export function formatResourceList(resources: NetworkResource[]): string {
  if (resources.length === 0) {
    return 'No published Knotport Network resources.'
  }
  return resources
    .map((item) => {
      const uri = item.canonical_uri ?? item.resource_slug
      return `${item.resource_id}  ${item.title}  [${formatTaxonomySummary(item)}, ${item.visibility_tier}]  ${uri}`
    })
    .join('\n')
}

export function formatDiscoveryList(items: DiscoveryItem[]): string {
  if (items.length === 0) {
    return 'No matching Knotport Network resources found.'
  }
  return items
    .map((item) => {
      const owner = item.owner_display_name ? ` by ${item.owner_display_name}` : ''
      const summary = item.summary ? ` — ${item.summary}` : ''
      return `${item.resource_id}  ${item.title}${owner}  [${formatTaxonomySummary(item)}]  ${item.canonical_uri}${summary}`
    })
    .join('\n')
}

export function formatInspectedResource(data: {
  resource: NetworkResource
  canonicalUri: string | null
  httpsUrl: string | null
  ucpProfileUrl: string | null
  hostOnline?: boolean
  analytics?: ResourceAnalytics | null
}): string {
  const { resource } = data
  const userTags = stripPublishTaxonomyTags(resource.tags)
  const lines = [
    `${resource.title} (${resource.resource_id})`,
    `Slug: ${resource.resource_slug} | Type: ${formatTaxonomySummary(resource)} | Visibility: ${resource.visibility_tier}`
  ]
  if (resource.summary) {
    lines.push(`Summary: ${resource.summary}`)
  }
  if (userTags.length > 0) {
    lines.push(`Tags: ${userTags.join(', ')}`)
  }
  if (data.canonicalUri) {
    lines.push(`Knotport URI: ${data.canonicalUri}`)
  }
  if (data.httpsUrl) {
    lines.push(`HTTPS URL:    ${data.httpsUrl}`)
  }
  if (resource.custom_domain) {
    lines.push(
      `Custom domain: ${resource.custom_domain} (${resource.custom_domain_status ?? 'pending'})`
    )
  }
  if (data.ucpProfileUrl) {
    lines.push(`UCP Profile:  ${data.ucpProfileUrl}`)
  }
  if (data.hostOnline !== undefined) {
    lines.push(`Host online:  ${data.hostOnline ? 'yes' : 'no'}`)
  }
  if (data.analytics) {
    const s = data.analytics.summary
    lines.push(
      `Analytics (${data.analytics.days}d): ${s.total_views} views · ${s.unique_visitors} unique visitors · ${s.search_appearances} search impressions · ${s.agent_calls} agent calls`
    )
  } else if (typeof resource.view_count === 'number') {
    lines.push(`Views:        ${resource.view_count}`)
  }
  return lines.join('\n')
}

export function formatDomainVerification(result: VerifyCustomDomainResult): string {
  const lines = [
    `Domain: ${result.custom_domain} (${result.custom_domain_status})`,
    `Verified: ${result.verified ? 'yes' : 'no'} (CNAME: ${result.cname_verified ? 'ok' : 'pending'}, TXT: ${result.txt_verified ? 'ok' : 'pending'})`,
    result.message
  ]
  return lines.join('\n')
}

export async function resolvePublishInputs(ctx: HandlerContext): Promise<{
  resolvedLocalPath: string | undefined
  resolvedContentFile: string | undefined
  contentText: string | undefined
}> {
  const pathFlag = stringFlag(ctx, 'path')
  const fileFlag = stringFlag(ctx, 'file')
  if (pathFlag && fileFlag && pathFlag !== fileFlag) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Specify either --file or --path, not both with different values.'
    )
  }
  const rawPath = fileFlag ?? pathFlag

  const inlineContent = rawStringFlag(ctx, 'content')
  const contentFileFlag = stringFlag(ctx, 'content-file')
  if (inlineContent !== undefined && contentFileFlag !== undefined) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Specify either --content or --content-file, not both.'
    )
  }
  const resolvedContentFile = contentFileFlag ? resolvePath(ctx.cwd, contentFileFlag) : undefined
  const contentText =
    inlineContent !== undefined
      ? inlineContent
      : resolvedContentFile
        ? await readFile(resolvedContentFile, 'utf8').catch((error: unknown) => {
            throw new RuntimeClientError(
              'invalid_argument',
              `Could not read --content-file "${contentFileFlag}": ${error instanceof Error ? error.message : String(error)}`
            )
          })
        : undefined

  return {
    resolvedLocalPath: rawPath ? resolvePath(ctx.cwd, rawPath) : undefined,
    resolvedContentFile,
    contentText
  }
}

export async function writeInlineNetworkArtifact(
  cwd: string,
  slug: string,
  content: string
): Promise<string> {
  const artifactsDir = join(cwd, 'network-artifacts')
  await mkdir(artifactsDir, { recursive: true })
  const artifactPath = join(artifactsDir, `${slug}.md`)
  await writeFile(artifactPath, content, 'utf8')
  return artifactPath
}
