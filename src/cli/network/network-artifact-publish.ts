// `knotport network publish <path|url|->` as a machine artifact, `knotport network versions`, and the
// machine filters of `knotport network search`. Title and summary are optional: the envelope is read
// from the bytes, the app runs the preflight, and `--dry-run` shows the result without sending it.
import { readFile } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import {
  ARTIFACT_KINDS,
  ARTIFACT_RISK_TIERS,
  ARTIFACT_TRANSPORTS,
  shortArtifactDigest,
  type ArtifactEnvelope,
  type ArtifactRiskTier
} from '../../shared/network/artifact-envelope'
import type {
  ArtifactVersion,
  ArtifactVersionList
} from '../../shared/network/artifact-registry-wire'
import { normalizeVisibilityInput } from '../../shared/ucp/ucp-resource-defaults'
import type { DiscoveryItem } from '../../shared/ucp/ucp-wire'
import { readStdin } from '../arguments/flag-or-stdin-payload'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  assertNotConfinedSession,
  booleanFlag,
  formatDiscoveryList,
  parseIntFlag,
  parseTags,
  stringFlag
} from './network-format'

const ARTIFACT_ONLY_FLAGS = ['dry-run', 'manifest', 'new-version', 'version-label', 'artifact-id']

type PreflightFinding = {
  file: string
  line?: number
  rule: string
  message: string
  severity: string
}

type ArtifactPublishResult = {
  status: 'dry_run' | 'published' | 'registry_unavailable'
  envelope: ArtifactEnvelope
  digest: string
  risk: { tier: ArtifactRiskTier }
  analysis: { omitted: readonly string[] }
  preflight: { ok: boolean; findings: PreflightFinding[]; scannedFiles: number }
  resourceId?: string
  version?: ArtifactVersion
  created?: boolean
  message?: string
}

/** The artifact path: asked for with `--artifact`, implied by its own flags, stdin or a URL. */
export function wantsArtifactPublish(ctx: HandlerContext): boolean {
  const target = stringFlag(ctx, 'path')
  return (
    booleanFlag(ctx, 'artifact') ||
    ARTIFACT_ONLY_FLAGS.some((flag) => ctx.flags.has(flag)) ||
    target === '-' ||
    /^https:\/\//i.test(target ?? '')
  )
}

async function readManifest(ctx: HandlerContext): Promise<Record<string, unknown> | undefined> {
  const file = stringFlag(ctx, 'manifest')
  if (!file) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(await readFile(resolvePath(ctx.cwd, file), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(Object.entries(parsed))
    }
  } catch {
    // Reported below with the file name.
  }
  throw new RuntimeClientError('invalid_argument', `--manifest "${file}" is not a JSON object.`)
}

async function sourceParams(ctx: HandlerContext): Promise<Record<string, unknown>> {
  const target = stringFlag(ctx, 'path') ?? stringFlag(ctx, 'file')
  const name = stringFlag(ctx, 'name')
  if (target === '-') {
    return { text: await readStdin('artifact'), ...(name ? { name } : {}) }
  }
  if (target && /^https:\/\//i.test(target)) {
    return { url: target, ...(name ? { name } : {}) }
  }
  return target ? { path: resolvePath(ctx.cwd, target) } : {}
}

function findingLines(findings: readonly PreflightFinding[]): string[] {
  return findings.map((finding) => {
    const where = finding.line ? `${finding.file}:${finding.line}` : finding.file
    return `  ${finding.severity === 'block' ? 'blocked' : 'warning'}  ${where}  ${finding.message}`
  })
}

export function formatArtifactPublish(result: ArtifactPublishResult): string {
  const { envelope } = result
  const operations = (envelope.capabilities ?? []).flatMap((capability) =>
    capability.operations.map((operation) => operation.id)
  )
  const head =
    result.status === 'dry_run'
      ? 'Dry run: nothing was sent.'
      : result.status === 'published'
        ? `Published ${result.created === false ? '(already there)' : 'a new version'} to ${result.resourceId}.`
        : `Listing ${result.resourceId} is published, but not the version: ${result.message}`
  const lines = [
    head,
    `${envelope.artifact_id}@${envelope.version_label}  ${envelope.artifact_kinds.join(', ')}  ${result.risk.tier}`,
    `Digest      sha256:${result.digest}`,
    `Blobs       ${envelope.blobs.length}`,
    `Operations  ${operations.length > 0 ? operations.join(', ') : 'none'}`,
    `Preflight   ${result.preflight.ok ? 'passed' : 'blocked'} (${result.preflight.scannedFiles} text files read)`,
    ...findingLines(result.preflight.findings),
    ...result.analysis.omitted.map((file) => `  left out  ${file}`)
  ]
  return lines.join('\n')
}

export const handleNetworkArtifactPublish: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const manifest = await readManifest(ctx)
  const source = await sourceParams(ctx)
  if (Object.keys(source).length === 0 && !manifest) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Give a path, an https:// address, - for stdin, or --manifest <file>.'
    )
  }
  const rawVisibility = stringFlag(ctx, 'visibility')
  const visibility = rawVisibility ? normalizeVisibilityInput(rawVisibility) : undefined
  if (rawVisibility && !visibility) {
    throw new RuntimeClientError('invalid_argument', `Invalid --visibility "${rawVisibility}".`)
  }
  const optional = {
    artifactId: stringFlag(ctx, 'artifact-id'),
    versionLabel: stringFlag(ctx, 'version-label'),
    title: stringFlag(ctx, 'title'),
    summary: stringFlag(ctx, 'summary') ?? stringFlag(ctx, 'description'),
    resourceId: stringFlag(ctx, 'new-version'),
    slug: stringFlag(ctx, 'slug')?.toLowerCase(),
    visibility
  }
  const rawTags = stringFlag(ctx, 'tags')
  const response = await ctx.client.call<ArtifactPublishResult>('network.artifacts.publish', {
    ...source,
    ...(manifest ? { manifest } : {}),
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)),
    ...(rawTags ? { tags: parseTags(rawTags) } : {}),
    ...(booleanFlag(ctx, 'dry-run') ? { dryRun: true } : {})
  })
  printResult(response, ctx.json, formatArtifactPublish)
}

function formatVersionList(list: ArtifactVersionList): string {
  if (list.versions.length === 0) {
    return 'No versions published yet.'
  }
  return list.versions
    .map(
      (version) =>
        `${version.version_label}  ${shortArtifactDigest(version.manifest_digest)}  ${version.risk_tier}  ${version.publication_state}  ${version.created_at}`
    )
    .join('\n')
}

function formatVersion(version: ArtifactVersion): string {
  return [
    `${version.version_label} (${version.id})  ${version.publication_state}`,
    `Digest  sha256:${version.manifest_digest}`,
    `Risk    ${version.risk_tier}`,
    ...version.blobs.map((blob) => `  ${blob.role}  ${blob.logical_path}  ${blob.byte_length} B`)
  ].join('\n')
}

export const handleNetworkVersions: CommandHandler = async (ctx) => {
  const resourceId = stringFlag(ctx, 'id')
  if (!resourceId) {
    throw new RuntimeClientError('invalid_argument', 'Missing required resource id.')
  }
  const deprecate = stringFlag(ctx, 'deprecate')
  if (deprecate) {
    assertNotConfinedSession()
    const response = await ctx.client.call<ArtifactVersion>('network.versions.deprecate', {
      resourceId,
      versionId: deprecate
    })
    printResult(response, ctx.json, formatVersion)
    return
  }
  const versionRef = stringFlag(ctx, 'version')
  if (versionRef) {
    const response = await ctx.client.call<ArtifactVersion>('network.versions.get', {
      resourceId,
      versionRef
    })
    printResult(response, ctx.json, formatVersion)
    return
  }
  const limit = parseIntFlag(ctx, 'limit', 1, 100)
  const offset = parseIntFlag(ctx, 'offset', 0)
  const response = await ctx.client.call<ArtifactVersionList>('network.versions.list', {
    resourceId,
    ...(limit !== undefined ? { limit } : {}),
    ...(offset !== undefined ? { offset } : {})
  })
  printResult(response, ctx.json, formatVersionList)
}

function oneOf<T extends string>(
  ctx: HandlerContext,
  flag: string,
  values: readonly T[]
): T | undefined {
  const raw = stringFlag(ctx, flag)
  if (raw === undefined) {
    return undefined
  }
  const value = values.find((entry) => entry.toLowerCase() === raw.toLowerCase())
  if (!value) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --${flag} "${raw}": expected ${values.join(', ')}.`
    )
  }
  return value
}

/** `search` filters the registry indexes: kind, transport, highest risk and schema hashes. */
export function artifactDiscoverParams(ctx: HandlerContext): Record<string, string> {
  const params: Record<string, string | undefined> = {
    artifactKind: oneOf(ctx, 'artifact-kind', ARTIFACT_KINDS),
    transport: oneOf(ctx, 'transport', ARTIFACT_TRANSPORTS),
    maxRiskTier: oneOf(ctx, 'max-risk', ARTIFACT_RISK_TIERS),
    inputSchemaHash: stringFlag(ctx, 'input-schema')?.toLowerCase(),
    outputSchemaHash: stringFlag(ctx, 'output-schema')?.toLowerCase()
  }
  return Object.fromEntries(
    Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
}

/** The discovery list, with the published version's machine facts under each listing. */
export function formatArtifactDiscoveryList(items: DiscoveryItem[]): string {
  const base = formatDiscoveryList(items).split('\n')
  if (items.length === 0) {
    return base.join('\n')
  }
  return items
    .flatMap((item, index) => {
      const facts = item.latest_version_label
        ? [
            `    ${(item.artifact_kinds ?? []).join(', ') || 'artifact'}@${item.latest_version_label}  ${shortArtifactDigest(item.latest_manifest_digest ?? '')}  ${item.risk_tier ?? ''}  ${(item.interface_transports ?? []).join(', ')}`.trimEnd()
          ]
        : []
      return [base[index] ?? '', ...facts]
    })
    .join('\n')
}
