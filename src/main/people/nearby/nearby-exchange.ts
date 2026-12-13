import { randomUUID } from 'node:crypto'
import type { NearbyDecision } from '../../../shared/conversations/nearby-people'
import type {
  NearbyBase,
  NearbySignedPayload,
  NearbyTranscript
} from '../../../shared/conversations/nearby-people-proof'
import type { ResolvedNearbyAttestation } from './nearby-cloud'
import {
  Header,
  NEARBY_DOMAIN,
  NEARBY_REQUEST_SECONDS,
  nearbyCode,
  nearbyCommitment,
  nearbyKeys,
  nearbyNonce,
  nearbyTime,
  openNearbyFrame,
  sealNearbyFrame,
  validNearbyHeader,
  verifyNearbyProof,
  type NearbyAttestation,
  type NearbyFrame,
  type NearbyHeader
} from './nearby-protocol'
import type { NearbySocket } from './nearby-transport'

const STEP_TIMEOUT_MS = 6_000

export type NearbySigner = (payload: NearbySignedPayload) => string
export type NearbyIdentity = {
  attestation: NearbyAttestation
  secretKey: Uint8Array
  sign: NearbySigner
}

export type NearbyExchange = {
  socket: NearbySocket
  transcript: NearbyTranscript
  frameKey: Buffer
  code: string
  peer: ResolvedNearbyAttestation
  requestProof: string
  receiptProof: string
  direction: 'incoming' | 'outgoing'
}

function baseFor(
  header: NearbyHeader,
  initiator: NearbyAttestation,
  responder: NearbyAttestation
): NearbyBase {
  if (!validNearbyHeader(header, initiator, responder)) {
    throw new Error('Unavailable Nearby request')
  }
  return [
    NEARBY_DOMAIN,
    header.sessionId,
    header.expiresAt,
    initiator.participant,
    responder.participant
  ]
}

function finishExchange(options: Omit<NearbyExchange, 'code'>, sas: Buffer): NearbyExchange {
  return { ...options, code: nearbyCode(sas, options.transcript) }
}

async function send(socket: NearbySocket, key: Buffer, value: NearbyFrame): Promise<void> {
  await socket.send(sealNearbyFrame(key, value))
}

async function read(socket: NearbySocket, key: Buffer): Promise<NearbyFrame> {
  return openNearbyFrame(key, await socket.read(STEP_TIMEOUT_MS))
}

export async function requestNearbyExchange(
  socket: NearbySocket,
  identity: NearbyIdentity,
  peer: ResolvedNearbyAttestation
): Promise<NearbyExchange> {
  const header: NearbyHeader = {
    v: 1,
    sessionId: randomUUID(),
    expiresAt: Math.min(
      nearbyTime() + NEARBY_REQUEST_SECONDS,
      identity.attestation.expiresAt,
      peer.expiresAt
    ),
    initiatorAttestationId: identity.attestation.participant[0],
    responderAttestationId: peer.participant[0]
  }
  const base = baseFor(header, identity.attestation, peer)
  const keys = nearbyKeys(base, identity.secretKey, peer.participant[4])
  try {
    const initiatorNonce = nearbyNonce()
    const commitment = nearbyCommitment(base, initiatorNonce)
    await socket.send(JSON.stringify(header))
    await send(socket, keys.frame, [
      'commit',
      commitment,
      identity.sign(['commit', base, commitment])
    ])
    const challenge = await read(socket, keys.frame)
    if (
      challenge[0] !== 'challenge' ||
      !verifyNearbyProof(
        peer.participant,
        ['challenge', base, commitment, challenge[1]],
        challenge[2]
      )
    ) {
      throw new Error('Invalid Nearby challenge')
    }
    const transcript: NearbyTranscript = [base, initiatorNonce, challenge[1]]
    const requestProof = identity.sign(['request', transcript])
    await send(socket, keys.frame, ['request', initiatorNonce, requestProof])
    const receipt = await read(socket, keys.frame)
    if (
      receipt[0] !== 'receipt' ||
      !verifyNearbyProof(peer.participant, ['receipt', transcript], receipt[1]) ||
      header.expiresAt <= nearbyTime()
    ) {
      throw new Error('Invalid Nearby receipt')
    }
    return finishExchange(
      {
        socket,
        transcript,
        frameKey: keys.frame,
        peer,
        requestProof,
        receiptProof: receipt[1],
        direction: 'outgoing'
      },
      keys.sas
    )
  } catch (error) {
    keys.frame.fill(0)
    throw error
  } finally {
    keys.sas.fill(0)
  }
}

export async function receiveNearbyExchange(options: {
  socket: NearbySocket
  identity: NearbyIdentity
  resolve: (id: string) => Promise<ResolvedNearbyAttestation>
  admit: (header: NearbyHeader, peer: ResolvedNearbyAttestation) => boolean
}): Promise<NearbyExchange> {
  const { socket, identity } = options
  const header = Header.parse(JSON.parse(await socket.read(STEP_TIMEOUT_MS)))
  if (
    header.responderAttestationId !== identity.attestation.participant[0] ||
    header.expiresAt <= nearbyTime()
  ) {
    throw new Error('Unavailable Nearby request')
  }
  const peer = await options.resolve(header.initiatorAttestationId)
  const base = baseFor(header, peer, identity.attestation)
  if (!options.admit(header, peer)) {
    throw new Error('Unavailable Nearby request')
  }
  const keys = nearbyKeys(base, identity.secretKey, peer.participant[4])
  try {
    const commit = await read(socket, keys.frame)
    if (
      commit[0] !== 'commit' ||
      !verifyNearbyProof(peer.participant, ['commit', base, commit[1]], commit[2])
    ) {
      throw new Error('Invalid Nearby commitment')
    }
    const responderNonce = nearbyNonce()
    await send(socket, keys.frame, [
      'challenge',
      responderNonce,
      identity.sign(['challenge', base, commit[1], responderNonce])
    ])
    const request = await read(socket, keys.frame)
    if (request[0] !== 'request' || nearbyCommitment(base, request[1]) !== commit[1]) {
      throw new Error('Invalid Nearby opening')
    }
    const transcript: NearbyTranscript = [base, request[1], responderNonce]
    if (
      !verifyNearbyProof(peer.participant, ['request', transcript], request[2]) ||
      header.expiresAt <= nearbyTime()
    ) {
      throw new Error('Invalid Nearby request proof')
    }
    const receiptProof = identity.sign(['receipt', transcript])
    await send(socket, keys.frame, ['receipt', receiptProof])
    return finishExchange(
      {
        socket,
        transcript,
        frameKey: keys.frame,
        peer,
        requestProof: request[2],
        receiptProof,
        direction: 'incoming'
      },
      keys.sas
    )
  } catch (error) {
    keys.frame.fill(0)
    throw error
  } finally {
    keys.sas.fill(0)
  }
}

export function nearbySideMayDecide(
  direction: NearbyExchange['direction'],
  decision: NearbyDecision
): boolean {
  return (
    decision === 'match' ||
    decision === 'mismatch' ||
    (decision === 'cancel' ? direction === 'outgoing' : direction === 'incoming')
  )
}
