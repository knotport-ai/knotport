import type { NearbyDecision } from './nearby-people'

export type NearbyParticipant = [
  attestationId: string,
  accountId: string,
  deviceId: string,
  deviceKey: string,
  ephemeralKey: string
]

export type NearbyBase = [
  'knotport-nearby/v1',
  sessionId: string,
  expiresAt: number,
  initiator: NearbyParticipant,
  responder: NearbyParticipant
]

export type NearbyTranscript = [NearbyBase, initiatorNonce: string, responderNonce: string]

export type NearbySignedPayload =
  | ['knotport-nearby-attest/v1', accountId: string, ephemeralKey: string, expiresAt: number]
  | ['commit', NearbyBase, commitment: string]
  | ['challenge', NearbyBase, commitment: string, responderNonce: string]
  | ['request' | 'receipt', NearbyTranscript]
  | ['decision', NearbyTranscript, NearbyDecision]
