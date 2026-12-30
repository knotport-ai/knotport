// Typed zero-amount negotiation for one signed-in account: open with structured terms, counter,
// accept, withdraw or decline, and the owner's signed approval that issues a grant. Every write
// reads the latest version first and checks the server's `terms_sha256` against the canonical
// digest computed here. A caller that names the version and digest it showed gets exactly those
// sent for CAS; an approval always names them, so a counter-offer that lands while the owner reads
// is refused (409) instead of signed unseen.
import { randomUUID } from 'node:crypto'
import type {
  GovernancePolicy,
  PendingApprovalPage,
  ShareResolve,
  TypedNegotiation
} from '../../shared/network/network-grant-wire'
import {
  TermsError,
  assertZeroAmount,
  buildTypedTerms,
  combineOverrides,
  tightenPresetOverride,
  typedTermsSha256,
  type TermsProposal,
  type TightenPreset
} from '../../shared/network/network-terms'
import { effectiveTerms } from '../../shared/network/network-terms-normalize'
import type { SyncAuth } from '../people/people-sync-client'
import { createNetworkArtifactClient } from './network-artifact-client'
import {
  createNetworkTermsClient,
  type GovernancePolicyInput,
  type NegotiationDecision,
  type NetworkTermsClient
} from './network-terms-client'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'
import {
  MandateDeviceUnavailableError,
  signUcpMandate,
  type MandateDevice
} from './ucp-mandate-signer'

export type NetworkTermsAccess = {
  /** The signal aborts when nobody waits for it any more. */
  resolveAuth: (signal?: AbortSignal) => Promise<SyncAuth>
  resolveOptionalAuth?: () => Promise<UcpCloudCallAuth>
  resolveMandateDevice?: () => Promise<MandateDevice>
  fetchImpl?: typeof globalThis.fetch
}

export class TermsDigestMismatchError extends Error {
  readonly code = 'terms_digest_mismatch'
  constructor() {
    super('The terms the server returned do not match their digest, so nothing was agreed.')
    this.name = 'TermsDigestMismatchError'
  }
}

/** Terms as a requester proposes them; the version may be named by label or digest instead. */
export type OpenTermsInput = Omit<TermsProposal, 'artifactVersionId'> & {
  artifactVersionId?: string
  versionRef?: string
}

/** The negotiation moved on since the caller read it; nothing was sent or signed. */
export class NegotiationChangedError extends Error {
  readonly code = 'STALE_NEGOTIATION_VERSION'
  constructor() {
    super('The negotiation changed (409) since these terms were shown; read it again first.')
    this.name = 'NegotiationChangedError'
  }
}

export type NegotiationRef = { resourceId: string; negotiationId: string }
/** The version and terms digest the caller showed, so only that exact offer is answered. */
export type NegotiationPins = { expectedVersion?: number; termsSha256?: string }
export type DecisionInput = NegotiationRef & NegotiationPins & { message?: string }

export type ApproveInput = NegotiationRef & {
  expectedVersion: number
  termsSha256: string
  /** Partial terms that narrow the offer; a broadening is refused by the server (409). */
  override?: Record<string, unknown>
  presets?: readonly TightenPreset[]
  message?: string
}

async function verified(negotiation: TypedNegotiation): Promise<TypedNegotiation> {
  if ((await typedTermsSha256(negotiation.typed_terms)) !== negotiation.terms_sha256) {
    throw new TermsDigestMismatchError()
  }
  return negotiation
}

export function createNetworkNegotiationService(
  access: NetworkTermsAccess,
  client: NetworkTermsClient = createNetworkTermsClient(access.fetchImpl ?? globalThis.fetch)
) {
  const artifacts = createNetworkArtifactClient(access.fetchImpl ?? globalThis.fetch)
  const readAuth = (): Promise<UcpCloudCallAuth> =>
    access.resolveOptionalAuth ? access.resolveOptionalAuth() : access.resolveAuth()

  /** The pinned version the terms name: by ID, by label or digest, or else the latest published. */
  async function pinVersion(
    resourceId: string,
    input: OpenTermsInput
  ): Promise<Pick<TermsProposal, 'artifactVersionId' | 'versionLabel' | 'manifestDigest'>> {
    if (input.artifactVersionId) {
      return {
        artifactVersionId: input.artifactVersionId,
        ...(input.versionLabel ? { versionLabel: input.versionLabel } : {}),
        ...(input.manifestDigest ? { manifestDigest: input.manifestDigest } : {})
      }
    }
    const auth = await readAuth()
    let ref = input.versionRef ?? input.manifestDigest ?? input.versionLabel
    if (!ref) {
      const { versions } = await artifacts.listVersions(auth, resourceId, { limit: 20 })
      ref = versions.find((version) => version.publication_state === 'published')?.manifest_digest
    }
    if (!ref) {
      throw new TermsError('This resource has no published version to ask for.')
    }
    const version = await artifacts.getVersion(auth, resourceId, ref)
    return {
      artifactVersionId: version.id,
      versionLabel: version.version_label,
      manifestDigest: version.manifest_digest
    }
  }

  /** The latest verified negotiation; refused when it is no longer the one the caller pinned. */
  async function latest(ref: NegotiationRef & NegotiationPins) {
    const auth = await access.resolveAuth()
    const current = await verified(await client.get(auth, ref.resourceId, ref.negotiationId))
    if (
      (ref.expectedVersion !== undefined && ref.expectedVersion !== current.version) ||
      (ref.termsSha256 !== undefined && ref.termsSha256 !== current.terms_sha256)
    ) {
      throw new NegotiationChangedError()
    }
    // The pinned values, when given, are what the server's CAS checks; they equal `current` here.
    return {
      auth,
      current,
      version: ref.expectedVersion ?? current.version,
      digest: ref.termsSha256 ?? current.terms_sha256
    }
  }

  async function decide(
    decision: NegotiationDecision,
    input: DecisionInput
  ): Promise<TypedNegotiation> {
    const { auth, version, digest } = await latest(input)
    return verified(
      await client.decide(auth, input.resourceId, input.negotiationId, decision, {
        client_operation_id: randomUUID(),
        expected_version: version,
        terms_sha256: digest,
        ...(input.message ? { message_text: input.message } : {})
      })
    )
  }

  return {
    open: async (input: {
      resourceId: string
      terms: OpenTermsInput
      message?: string
      quiet?: boolean
    }): Promise<{ negotiation: TypedNegotiation; created: boolean }> => {
      const pinned = await pinVersion(input.resourceId, input.terms)
      const typed = buildTypedTerms({ ...input.terms, ...pinned })
      assertZeroAmount(typed)
      const opened = await client.open(await access.resolveAuth(), input.resourceId, {
        client_operation_id: randomUUID(),
        expected_version: 0,
        typed_terms: typed,
        ...(input.message ? { message_text: input.message } : {}),
        ...(input.quiet ? { quiet: true } : {})
      })
      return { negotiation: await verified(opened.negotiation), created: opened.created }
    },

    get: async (ref: NegotiationRef, signal?: AbortSignal): Promise<TypedNegotiation> => {
      const auth = await access.resolveAuth(signal)
      // The account it was asked for may have signed out while its session was read or renewed.
      signal?.throwIfAborted()
      return verified(await client.get(auth, ref.resourceId, ref.negotiationId, signal))
    },

    counter: async (
      input: DecisionInput & { terms: OpenTermsInput }
    ): Promise<TypedNegotiation> => {
      const { auth, current, version } = await latest(input)
      const artifactVersionId =
        typeof current.typed_terms.artifact_version_id === 'string'
          ? current.typed_terms.artifact_version_id
          : undefined
      const pinned = await pinVersion(input.resourceId, { artifactVersionId, ...input.terms })
      const typed = buildTypedTerms({ ...input.terms, ...pinned })
      assertZeroAmount(typed)
      return verified(
        await client.counterOffer(auth, input.resourceId, input.negotiationId, {
          client_operation_id: randomUUID(),
          expected_version: version,
          typed_terms: typed,
          ...(input.message ? { message_text: input.message } : {})
        })
      )
    },

    accept: (input: DecisionInput) => decide('accept', input),
    decline: (input: DecisionInput) => decide('decline', input),
    withdraw: (input: DecisionInput) => decide('withdraw', input),

    /**
     * Signs the effective terms of the exact version the owner saw with this confirmed device and
     * asks the server to issue the grant. A newer offer is refused here, and the server's CAS
     * refuses one that lands after this read, so unseen terms are never signed.
     */
    approve: async (input: ApproveInput): Promise<TypedNegotiation> => {
      if (!access.resolveMandateDevice) {
        throw new MandateDeviceUnavailableError()
      }
      const { auth, current, version, digest } = await latest(input)
      const override = combineOverrides([
        ...(input.presets ?? []).map((preset) =>
          tightenPresetOverride(preset, current.typed_terms)
        ),
        input.override ?? null
      ])
      if (override) {
        assertZeroAmount({ ...current.typed_terms, ...override })
      }
      // The server normalizes the override over its stored terms and hashes the result; the same
      // normalization here gives the digest it checks. Without an override it is the pinned one.
      const finalTerms = override ? effectiveTerms(current.typed_terms, override) : null
      const manifestDigest = (finalTerms ?? current.typed_terms).manifest_digest
      if (typeof manifestDigest !== 'string') {
        throw new TermsError('The terms do not name the version they cover.')
      }
      const finalTermsSha256 = finalTerms ? await typedTermsSha256(finalTerms) : digest
      const device = await access.resolveMandateDevice()
      const signature = signUcpMandate(
        {
          negotiationId: current.negotiation_id,
          resourceId: current.resource_id,
          manifestDigest,
          finalTermsSha256,
          granteeAccountId: current.requester_account_id
        },
        device
      )
      return verified(
        await client.approve(auth, input.resourceId, input.negotiationId, {
          client_operation_id: randomUUID(),
          expected_version: version,
          // The digest the owner read, for CAS; the signature binds the narrowed one.
          terms_sha256: digest,
          ...(override ? { override_terms: override } : {}),
          ...(input.message ? { message_text: input.message } : {}),
          ...signature
        })
      )
    },

    getPolicy: async (resourceId: string): Promise<GovernancePolicy> =>
      client.getPolicy(await access.resolveAuth(), resourceId),

    setPolicy: async (
      resourceId: string,
      policy: GovernancePolicyInput
    ): Promise<GovernancePolicy> =>
      client.setPolicy(await access.resolveAuth(), resourceId, policy),

    listPending: async (page?: { limit?: number; offset?: number }): Promise<PendingApprovalPage> =>
      client.listPending(await access.resolveAuth(), page),

    shareResolve: async (ref: string, token?: string): Promise<ShareResolve> =>
      client.shareResolve(await readAuth(), ref, token)
  }
}

export type NetworkNegotiationService = ReturnType<typeof createNetworkNegotiationService>
