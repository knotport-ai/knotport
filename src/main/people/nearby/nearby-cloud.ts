import { z } from 'zod'
import nacl from 'tweetnacl'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { NearbyDecision } from '../../../shared/conversations/nearby-people'
import type { NearbyTranscript } from '../../../shared/conversations/nearby-people-proof'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { SyncAuth } from '../people-sync-client'
import type { WithSyncAuth } from '../people-account-ops'
import type { NearbyIdentity, NearbySigner } from './nearby-exchange'
import {
  Attestation,
  NEARBY_ATTESTATION_SECONDS,
  nearbyTime,
  type NearbyAttestation
} from './nearby-protocol'

const ROOT = '/v1/cloud/contacts/nearby'

const AttestedPerson = lazyZodSchema(() =>
  z.object({
    kind: z.literal('person'),
    id: AccountIdSchema,
    knotportId: z.null(),
    name: z.string().min(1).max(256),
    avatar: z.discriminatedUnion('source', [
      z.object({
        source: z.literal('generated'),
        seed: z.string(),
        style: z.literal('glass').optional(),
        version: z.number().optional()
      }),
      z.object({
        source: z.literal('uploaded'),
        uploadedAsset: z.string(),
        version: z.number().optional()
      })
    ])
  })
)

const Resolved = lazyZodSchema(() => Attestation.extend({ person: AttestedPerson }))
export type ResolvedNearbyAttestation = z.infer<typeof Resolved>

export function nearbyCloudRoutes(
  call: (auth: SyncAuth, method: 'POST', path: string, body: unknown) => Promise<unknown>
) {
  return {
    async attest(auth: SyncAuth, body: { ephemeralKey: string; expiresAt: number; proof: string }) {
      return Attestation.parse(await call(auth, 'POST', `${ROOT}/attestations`, body))
    },
    async resolve(auth: SyncAuth, attestationId: string) {
      const resolved = Resolved.parse(
        await call(auth, 'POST', `${ROOT}/attestations/resolve`, { attestationId })
      )
      if (
        resolved.participant[0] !== attestationId ||
        resolved.participant[1] !== resolved.person.id
      ) {
        throw new Error('Invalid Nearby profile binding')
      }
      return resolved
    },
    async register(
      auth: SyncAuth,
      body: { transcript: NearbyTranscript; requestProof: string; receiptProof: string }
    ) {
      z.object({ status: z.literal('pending') }).parse(
        await call(auth, 'POST', `${ROOT}/requests`, body)
      )
    },
    async finalize(
      auth: SyncAuth,
      sessionId: string,
      body: { transcript: NearbyTranscript; initiatorProof: string; responderProof: string }
    ) {
      z.object({ status: z.literal('accepted') }).parse(
        await call(auth, 'POST', `${ROOT}/requests/${sessionId}/finalize`, body)
      )
    },
    async close(
      auth: SyncAuth,
      sessionId: string,
      body: {
        transcript: NearbyTranscript
        decision: Exclude<NearbyDecision, 'match'>
        proof: string
      }
    ) {
      z.object({ status: z.literal('closed') }).parse(
        await call(auth, 'POST', `${ROOT}/requests/${sessionId}/close`, body)
      )
    }
  }
}

export type NearbyCloud = ReturnType<typeof nearbyCloudRoutes>

export class NearbyOffline extends Error {}

export function nearbyAuthorization(ports: {
  account: () => string | null
  withAuth: WithSyncAuth
}) {
  return async <T>(account: string, call: (auth: SyncAuth) => Promise<T>): Promise<T> => {
    const result = await ports.withAuth((auth) => {
      if (ports.account() !== account) {
        throw new NearbyOffline()
      }
      return call(auth)
    })
    if (result.status !== 'ok' || ports.account() !== account) {
      throw new NearbyOffline()
    }
    return result.value
  }
}

export async function issueNearbyIdentity(
  account: string,
  signer: { publicKey: string; sign: NearbySigner },
  attest: (body: {
    ephemeralKey: string
    expiresAt: number
    proof: string
  }) => Promise<NearbyAttestation>
): Promise<NearbyIdentity> {
  const keys = nacl.box.keyPair()
  try {
    const expiresAt = nearbyTime() + NEARBY_ATTESTATION_SECONDS
    const ephemeralKey = Buffer.from(keys.publicKey).toString('base64url')
    const proof = signer.sign(['knotport-nearby-attest/v1', account, ephemeralKey, expiresAt])
    const attestation = await attest({ ephemeralKey, expiresAt, proof })
    if (
      attestation.participant[1] !== account ||
      attestation.participant[3] !== signer.publicKey ||
      attestation.participant[4] !== ephemeralKey ||
      attestation.expiresAt !== expiresAt
    ) {
      throw new Error('Unexpected Nearby attestation')
    }
    return { attestation, secretKey: keys.secretKey, sign: signer.sign }
  } catch (error) {
    keys.secretKey.fill(0)
    throw error
  }
}
