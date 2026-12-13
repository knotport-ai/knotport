import { createHash } from 'node:crypto'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type {
  P2pActiveTransport,
  P2pDelegationRequestPayload,
  P2pDelegationResultPayload,
  P2pUcpNegotiationPayload
} from '../../shared/p2p/p2p-wire'

export type P2pPayloadListener<TPayload> = (event: {
  peerEndpointId: P2pEndpointId
  payload: TPayload
  transport: P2pActiveTransport
}) => void

export type DelegationRequestListener = P2pPayloadListener<P2pDelegationRequestPayload>
export type DelegationResultListener = P2pPayloadListener<P2pDelegationResultPayload>
export type UcpNegotiationListener = P2pPayloadListener<P2pUcpNegotiationPayload>

export type PrivateDelegationStatus = 'pending' | 'accepted' | 'done' | 'declined' | 'failed'

export type PrivateDelegationRecord = {
  delegationId: string
  direction: 'outgoing' | 'incoming'
  peerEndpointId: P2pEndpointId
  requestedBy: P2pEndpointId
  subject: string
  details: string
  status: PrivateDelegationStatus
  resultText: string | null
  error: string | null
  transport: P2pActiveTransport
  createdAt: string
  updatedAt: string
}

export type PrivateUcpNegotiationStage = P2pUcpNegotiationPayload['stage']

export type PrivateUcpNegotiationEvent = {
  negotiationId: string
  direction: 'outgoing' | 'incoming'
  peerEndpointId: P2pEndpointId
  stage: PrivateUcpNegotiationStage
  termsJson: string
  termsHash: string
  transport: P2pActiveTransport
  createdAt: string
}

export type PrivateUcpNegotiationRecord = {
  negotiationId: string
  peerEndpointId: P2pEndpointId
  latestStage: PrivateUcpNegotiationStage
  latestTermsJson: string
  latestTermsHash: string
  events: PrivateUcpNegotiationEvent[]
  updatedAt: string
}

export function computeTermsSha256(termsJson: string): string {
  return createHash('sha256').update(termsJson, 'utf8').digest('hex')
}

export function canonicalizeTerms(terms: string | Record<string, unknown>): string {
  if (typeof terms === 'string') {
    return terms
  }
  const sortedKeys = Object.keys(terms).sort()
  const ordered: Record<string, unknown> = {}
  for (const key of sortedKeys) {
    ordered[key] = terms[key]
  }
  return JSON.stringify(ordered)
}
