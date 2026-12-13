import crypto from 'node:crypto'
import path from 'node:path'
import { getBooleanFlag, getStringFlag, type ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { loadAuth } from '../config.js'
import { formatPreflightFindings, scanMetadataForRisks, scanSnapshotPath } from '../preflight.js'
import {
  DEFAULT_PUBLISHER_TERMS_VERSION,
  NetworkApiError,
  RESOURCE_KINDS,
  VISIBILITY_TIERS,
  type PublishedResource,
  type PublishResourceInput,
  type ResourceKind,
  type SnapshotUploadResult,
  type VisibilityTier
} from '../types.js'
import type { CommandContext } from './context.js'

const PUBLISHER_ATTESTATION_NOTICE = [
  'Publisher Responsibility Attestation required before your first publish:',
  '  1. You hold the rights to publish this content and it is lawful.',
  '  2. Your account identity and metadata are accurate (no impersonation).',
  '  3. The upload contains no malware, phishing, secrets, or credential harvesting.',
  '  4. You will comply with Knotport Network takedown and moderation notices.'
].join('\n')

function slugify(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return base || `resource-${crypto.randomBytes(3).toString('hex')}`
}

function parseKind(raw?: string): ResourceKind {
  const value = (raw ?? 'document_collection').trim().toLowerCase()
  if ((RESOURCE_KINDS as readonly string[]).includes(value)) {
    return value as ResourceKind
  }
  throw new Error(`Invalid --type "${raw}". Allowed values: ${RESOURCE_KINDS.join(', ')}`)
}

function parseVisibility(raw?: string): VisibilityTier {
  const value = (raw ?? 'public_discoverable').trim().toLowerCase()
  if ((VISIBILITY_TIERS as readonly string[]).includes(value)) {
    return value as VisibilityTier
  }
  throw new Error(`Invalid --visibility "${raw}". Allowed values: ${VISIBILITY_TIERS.join(', ')}`)
}

function extractTermsVersion(err: NetworkApiError): string {
  const fromDetails = err.details?.current_terms_version
  if (typeof fromDetails === 'string' && fromDetails.trim()) {
    return fromDetails.trim()
  }
  const match = err.message.match(/terms_version\s+'([^']+)'/i)
  if (match?.[1]) {
    return match[1]
  }
  return DEFAULT_PUBLISHER_TERMS_VERSION
}

export async function runPublishCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const filePath = getStringFlag(args.flags, 'file')
  const dirPath = getStringFlag(args.flags, 'dir')
  if (filePath && dirPath) {
    ctx.stderr('Specify either --file or --dir, not both.')
    return 2
  }

  const snapshotSource = filePath ?? dirPath
  const rawTitle =
    getStringFlag(args.flags, 'title') ??
    (snapshotSource ? path.basename(snapshotSource, path.extname(snapshotSource)) : undefined)
  if (!rawTitle) {
    ctx.stderr(
      'Missing required --title. Usage: knotport-network publish --title "<title>" [--type document_collection] [--visibility public_discoverable] [--file <path> | --dir <path>]'
    )
    return 2
  }

  const kind = parseKind(getStringFlag(args.flags, 'type', 'kind'))
  const visibility = parseVisibility(getStringFlag(args.flags, 'visibility'))
  const summary = getStringFlag(args.flags, 'summary') ?? ''
  const slug = getStringFlag(args.flags, 'slug') ?? slugify(rawTitle)
  const category = getStringFlag(args.flags, 'category')
  const tagsRaw = getStringFlag(args.flags, 'tags')
  const tags = tagsRaw
    ? tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : undefined

  const metadataFindings = scanMetadataForRisks({
    title: rawTitle,
    summary,
    tags
  })

  const snapshotScan = snapshotSource ? scanSnapshotPath(snapshotSource) : null
  const allFindings = [...metadataFindings, ...(snapshotScan ? snapshotScan.findings : [])]

  if (allFindings.length > 0) {
    if (ctx.json) {
      ctx.stdout(
        JSON.stringify({
          published: false,
          error: 'PREFLIGHT_FAILED',
          findings: allFindings
        })
      )
    } else {
      ctx.stderr('Preflight safety scan blocked publishing:')
      ctx.stderr(formatPreflightFindings(allFindings))
    }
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

  const payload: PublishResourceInput = {
    owner_kind: 'account',
    resource_slug: slug,
    resource_kind: kind,
    title: rawTitle,
    summary,
    visibility_tier: visibility,
    tags,
    category
  }

  const acceptFlag = getBooleanFlag(args.flags, 'yes')
  const explicitTerms = getStringFlag(args.flags, 'accept-publisher-terms')

  let resource: PublishedResource
  let attestedVersion: string | undefined

  try {
    resource = await client.publishResource(payload)
  } catch (err) {
    if (!(err instanceof NetworkApiError) || err.code !== 'PUBLISHER_ATTESTATION_REQUIRED') {
      throw err
    }

    const termsVersion = explicitTerms ?? extractTermsVersion(err)
    let accepted = acceptFlag || Boolean(explicitTerms)

    if (!accepted) {
      if (!ctx.isTTY) {
        ctx.stderr(PUBLISHER_ATTESTATION_NOTICE)
        ctx.stderr(
          `Re-run with --yes or --accept-publisher-terms ${termsVersion} to record your publisher attestation.`
        )
        return 1
      }
      ctx.stderr(PUBLISHER_ATTESTATION_NOTICE)
      accepted = await ctx.confirm(
        `Accept Publisher Terms (${termsVersion}) and continue publishing?`
      )
      if (!accepted) {
        ctx.stderr('Publishing cancelled because publisher terms were not accepted.')
        return 1
      }
    }

    await client.recordAttestation(termsVersion, true)
    attestedVersion = termsVersion
    resource = await client.publishResource(payload)
  }

  let snapshotResult: SnapshotUploadResult | undefined
  if (snapshotScan?.content && snapshotScan.contentType) {
    snapshotResult = await client.uploadSnapshot(
      resource.resource_id,
      snapshotScan.content,
      snapshotScan.contentType
    )
  }

  if (ctx.json) {
    ctx.stdout(
      JSON.stringify({
        published: true,
        attested_terms_version: attestedVersion ?? null,
        resource,
        snapshot: snapshotResult ?? null
      })
    )
  } else {
    ctx.stdout(`Published "${resource.title ?? rawTitle}" (${resource.resource_id}).`)
    if (resource.canonical_uri) {
      ctx.stdout(`URI: ${resource.canonical_uri}`)
    }
    if (resource.https_url) {
      ctx.stdout(`HTTPS: ${resource.https_url}`)
    }
    if (attestedVersion) {
      ctx.stdout(`Recorded publisher attestation (${attestedVersion}).`)
    }
    if (snapshotResult) {
      ctx.stdout(
        `Uploaded static snapshot (${snapshotResult.byte_size ?? snapshotScan?.byteSize} bytes, sha256=${snapshotResult.content_sha256 ?? snapshotScan?.sha256}).`
      )
      if (snapshotResult.snapshot_url) {
        ctx.stdout(`Snapshot URL: ${snapshotResult.snapshot_url}`)
      }
    }
  }

  return 0
}
