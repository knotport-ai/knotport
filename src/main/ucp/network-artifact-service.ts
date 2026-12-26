// Publishing anything as a machine artifact: extract the envelope, run the local preflight (a block
// stops here), then create or reuse the Network resource, upload the blobs and publish an immutable
// version. Title and summary are optional; the resource takes the lens title or the artifact ID.
import { randomUUID } from 'node:crypto'
import type { ArtifactEnvelope } from '../../shared/network/artifact-envelope'
import { readArtifactLens } from '../../shared/network/artifact-envelope'
import type { DerivedArtifactRisk } from '../../shared/network/artifact-risk'
import type {
  ArtifactVersion,
  ArtifactVersionList
} from '../../shared/network/artifact-registry-wire'
import { deriveSlugFromText } from '../../shared/ucp/ucp-resource-defaults'
import {
  UcpPublishResourceInputWire,
  type NetworkResource,
  type ResourceKind,
  type UcpPublishResourceInput,
  type VisibilityLevel
} from '../../shared/ucp/ucp-wire'
import {
  extractArtifactEnvelope,
  type ArtifactAnalysis,
  type ArtifactExtractOptions,
  type ArtifactExtractTarget,
  type ArtifactExtraction
} from '../network/extractors/extract-artifact-envelope'
import {
  formatPreflightFindings,
  scanArtifactPreflight,
  type PreflightReport
} from '../network/preflight-scanner'
import type { SyncAuth } from '../people/people-sync-client'
import {
  ArtifactRegistryUnavailableError,
  createNetworkArtifactClient,
  type NetworkArtifactClient
} from './network-artifact-client'
import { uploadArtifactBlobs } from './network-artifact-upload'
import type { UcpCloudClient } from './ucp-cloud-client'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'

/** What the Drop-Anything preview shows; plain data, safe to send to the window. */
export type ArtifactPreview = {
  envelope: ArtifactEnvelope
  digest: string
  canonical: string
  risk: DerivedArtifactRisk
  analysis: ArtifactAnalysis
  preflight: PreflightReport
}

export type ArtifactPublishInput = {
  target: ArtifactExtractTarget
  options?: ArtifactExtractOptions
  /** Publish as a new version of this resource instead of creating one. */
  resourceId?: string
  visibility?: VisibilityLevel
  slug?: string
  tags?: string[]
  dryRun?: boolean
}

export type ArtifactPublishOutcome = ArtifactPreview &
  (
    | { status: 'dry_run' }
    | {
        status: 'published'
        resourceId: string
        resource: NetworkResource | null
        version: ArtifactVersion
        created: boolean
      }
    | {
        status: 'registry_unavailable'
        resourceId: string
        resource: NetworkResource | null
        message: string
      }
  )

export class ArtifactPreflightBlockedError extends Error {
  readonly code = 'preflight_blocked'
  constructor(readonly report: PreflightReport) {
    super(
      `Publishing stopped: the preflight found something that must not be shared.\n${formatPreflightFindings(
        report.findings.filter((finding) => finding.severity === 'block')
      )}`
    )
    this.name = 'ArtifactPreflightBlockedError'
  }
}

export type NetworkArtifactAccess = {
  cloud: UcpCloudClient
  resolveAuth: () => Promise<SyncAuth>
  /** Signed-in auth when there is one, else the public base URL, for reading public versions. */
  resolveOptionalAuth?: () => Promise<UcpCloudCallAuth>
  fetchImpl?: typeof globalThis.fetch
}

function previewOf(extraction: ArtifactExtraction, preflight: PreflightReport): ArtifactPreview {
  return {
    envelope: extraction.envelope,
    digest: extraction.digest,
    canonical: extraction.canonical,
    risk: extraction.risk,
    analysis: extraction.analysis,
    preflight
  }
}

/** A remote endpoint makes it a service; everything else is files someone downloads. */
function resourceKindOf(envelope: ArtifactEnvelope): ResourceKind {
  return (envelope.bindings ?? []).some((binding) => binding.transport !== 'download')
    ? 'service'
    : 'document_collection'
}

export function artifactResourcePayload(
  envelope: ArtifactEnvelope,
  input: ArtifactPublishInput
): UcpPublishResourceInput {
  const lens = readArtifactLens(envelope.lens)
  return UcpPublishResourceInputWire.parse({
    owner_kind: 'account',
    client_operation_id: randomUUID(),
    resource_slug: input.slug ?? deriveSlugFromText(envelope.artifact_id, { ensureValid: true }),
    resource_kind: resourceKindOf(envelope),
    title: (lens.title ?? envelope.artifact_id).slice(0, 120),
    summary: (lens.summary ?? '').slice(0, 1000),
    tags: input.tags ?? [],
    visibility_tier: input.visibility ?? 'private',
    capabilities: (envelope.capabilities ?? []).map((capability) => capability.id).slice(0, 32),
    metadata: { artifact_id: envelope.artifact_id, artifact_kinds: envelope.artifact_kinds }
  })
}

export function createNetworkArtifactService(access: NetworkArtifactAccess) {
  const client: NetworkArtifactClient = createNetworkArtifactClient(
    access.fetchImpl ?? globalThis.fetch
  )

  async function analyze(
    target: ArtifactExtractTarget,
    options: ArtifactExtractOptions = {},
    tags?: readonly string[]
  ): Promise<{ extraction: ArtifactExtraction; preview: ArtifactPreview }> {
    const extraction = await extractArtifactEnvelope(target, options)
    const preflight = await scanArtifactPreflight({
      envelope: extraction.envelope,
      fileSet: extraction.fileSet,
      archives: extraction.archives,
      metadata: { title: options.title, summary: options.summary, tags: tags ? [...tags] : [] },
      omitted: extraction.analysis.omitted
    })
    return { extraction, preview: previewOf(extraction, preflight) }
  }

  const readAuth = (): Promise<UcpCloudCallAuth> =>
    access.resolveOptionalAuth ? access.resolveOptionalAuth() : access.resolveAuth()

  return {
    /** The envelope, digest, risk and preflight for a dropped item; nothing leaves the machine. */
    preview: async (
      target: ArtifactExtractTarget,
      options?: ArtifactExtractOptions
    ): Promise<ArtifactPreview> => (await analyze(target, options)).preview,

    publish: async (input: ArtifactPublishInput): Promise<ArtifactPublishOutcome> => {
      const { extraction, preview } = await analyze(input.target, input.options, input.tags)
      if (!preview.preflight.ok) {
        throw new ArtifactPreflightBlockedError(preview.preflight)
      }
      if (input.dryRun) {
        return { ...preview, status: 'dry_run' }
      }
      const auth = await access.resolveAuth()
      const resource = input.resourceId
        ? null
        : await access.cloud.publishResource(
            auth,
            artifactResourcePayload(extraction.envelope, input)
          )
      const resourceId = input.resourceId ?? resource?.resource_id ?? ''
      try {
        const envelope = await uploadArtifactBlobs({
          client,
          auth,
          resourceId,
          envelope: extraction.envelope,
          sources: extraction.blobSources
        })
        const { version, created } = await client.publishVersion(auth, resourceId, envelope)
        return { ...preview, status: 'published', resourceId, resource, version, created }
      } catch (error) {
        if (!(error instanceof ArtifactRegistryUnavailableError)) {
          throw error
        }
        return {
          ...preview,
          status: 'registry_unavailable',
          resourceId,
          resource,
          message: `${error.message} The listing is published; publish the version again once the server is updated.`
        }
      }
    },

    listVersions: async (
      resourceId: string,
      page?: { limit?: number; offset?: number }
    ): Promise<ArtifactVersionList> => client.listVersions(await readAuth(), resourceId, page),

    getVersion: async (resourceId: string, versionRef: string): Promise<ArtifactVersion> =>
      client.getVersion(await readAuth(), resourceId, versionRef),

    deprecateVersion: async (resourceId: string, versionId: string): Promise<ArtifactVersion> =>
      client.deprecateVersion(await access.resolveAuth(), resourceId, versionId)
  }
}

export type NetworkArtifactService = ReturnType<typeof createNetworkArtifactService>
