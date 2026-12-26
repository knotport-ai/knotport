// Machine artifacts on Knotport Network: preview the envelope of anything dropped, publish it as an
// immutable version, and read or deprecate versions. A dry run and the preview never leave the
// machine; a publish or deprecate is a write under the bot's `network` connector grant, and its
// visibility answers to the team's sharing switch like any other Network resource.
import {
  NetworkArtifactPublishParams,
  NetworkEnvelopeExtractParams,
  NetworkVersionDeprecateParams,
  NetworkVersionGetParams,
  NetworkVersionsListParams,
  type NetworkEnvelopeExtractInput
} from '../../../../../shared/rpc-contract/ucp/ucp-artifact-params'
import type {
  ArtifactExtractOptions,
  ArtifactExtractTarget
} from '../../../../network/extractors/extract-artifact-envelope'
import { mainSessionFetch } from '../../../../network/main-session-fetch'
import { fetchArtifactUrl } from '../../../../ucp/external-artifact-fetch'
import { ExternalInspectRefused } from '../../../../ucp/external-ucp-inspect'
import { ArtifactPreflightBlockedError } from '../../../../ucp/network-artifact-service'
import { defineMethod, InvalidArgumentError } from '../../core'
import {
  enforceNetworkPublishPolicy,
  enforceNetworkSharingPolicy,
  isNetworkSharingTeamBlocked
} from './ucp-caller-gates'
import { ucpService } from './ucp-service-access'

const artifacts = async () => (await ucpService()).network().artifacts

async function extractRequest(params: NetworkEnvelopeExtractInput): Promise<{
  target: ArtifactExtractTarget
  options: ArtifactExtractOptions
}> {
  const options: ArtifactExtractOptions = {
    ...(params.artifactId ? { artifactId: params.artifactId } : {}),
    ...(params.versionLabel ? { versionLabel: params.versionLabel } : {}),
    ...(params.title ? { title: params.title } : {}),
    ...(params.summary ? { summary: params.summary } : {})
  }
  if (params.path) {
    return {
      target: { kind: 'path', path: params.path },
      options: params.manifest ? { ...options, manifest: params.manifest } : options
    }
  }
  const fetched = params.url
    ? await fetchArtifactUrl({ fetchImpl: mainSessionFetch }, params.url).catch((error) => {
        throw error instanceof ExternalInspectRefused
          ? new InvalidArgumentError(error.message)
          : error
      })
    : null
  const text = fetched?.text ?? params.text
  const name = params.name ?? fetched?.name
  if (text) {
    return {
      target: { kind: 'inline', text, ...(name ? { name } : {}) },
      options: params.manifest ? { ...options, manifest: params.manifest } : options
    }
  }
  return { target: { kind: 'inline', text: JSON.stringify(params.manifest ?? {}) }, options }
}

/** A blocked preflight is the caller's to fix, so it surfaces as an argument error with its list. */
async function unlessBlocked<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof ArtifactPreflightBlockedError) {
      throw new InvalidArgumentError(error.message)
    }
    throw error
  }
}

export const NETWORK_ARTIFACT_METHODS = [
  defineMethod({
    name: 'network.envelope.extract',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkEnvelopeExtractParams,
    handler: async (params) => {
      const { target, options } = await extractRequest(params)
      return unlessBlocked(async () => (await artifacts()).preview(target, options))
    }
  }),
  defineMethod({
    name: 'network.artifacts.publish',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkArtifactPublishParams,
    handler: async (params, context) => {
      if (!params.dryRun) {
        enforceNetworkPublishPolicy(context, 'network.artifacts.publish', params)
        // A new version keeps its resource's visibility, so that is what the team switch judges.
        const visibility =
          params.visibility ??
          (params.resourceId && isNetworkSharingTeamBlocked()
            ? (await (await ucpService()).getResource(params.resourceId)).visibility_tier
            : undefined)
        enforceNetworkSharingPolicy(context, visibility)
      }
      const { target, options } = await extractRequest(params)
      return unlessBlocked(async () =>
        (await artifacts()).publish({
          target,
          options,
          ...(params.resourceId ? { resourceId: params.resourceId } : {}),
          ...(params.visibility ? { visibility: params.visibility } : {}),
          ...(params.slug ? { slug: params.slug } : {}),
          ...(params.tags ? { tags: params.tags } : {}),
          ...(params.dryRun ? { dryRun: true } : {})
        })
      )
    }
  }),
  defineMethod({
    name: 'network.versions.list',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkVersionsListParams,
    handler: async ({ resourceId, limit, offset }) =>
      (await artifacts()).listVersions(resourceId, {
        ...(limit !== undefined ? { limit } : {}),
        ...(offset !== undefined ? { offset } : {})
      })
  }),
  defineMethod({
    name: 'network.versions.get',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkVersionGetParams,
    handler: async ({ resourceId, versionRef }) =>
      (await artifacts()).getVersion(resourceId, versionRef)
  }),
  defineMethod({
    name: 'network.versions.deprecate',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkVersionDeprecateParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.versions.deprecate', params)
      return (await artifacts()).deprecateVersion(params.resourceId, params.versionId)
    }
  })
]
