import { randomUUID } from 'node:crypto'
import type { EndpointKeyBundle } from '../../shared/p2p/p2p-x3dh'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import {
  MAX_RELAY_FILE_BYTES,
  type P2pActiveTransport,
  type P2pDelegationRequestPayload,
  type P2pDelegationResultPayload,
  type P2pInnerPayload,
  type P2pUcpNegotiationPayload
} from '../../shared/p2p/p2p-wire'
import { withUcpP2pCapability, type UcpProfile } from '../../shared/ucp/ucp-wire'
import {
  canonicalizeTerms,
  computeTermsSha256,
  type DelegationRequestListener,
  type DelegationResultListener,
  type PrivateDelegationRecord,
  type PrivateUcpNegotiationEvent,
  type PrivateUcpNegotiationRecord,
  type PrivateUcpNegotiationStage,
  type UcpNegotiationListener
} from './p2p-bot-ucp-types'
import type { P2pPrivateService } from './p2p-private-service'

export {
  canonicalizeTerms,
  computeTermsSha256,
  type PrivateDelegationRecord,
  type PrivateDelegationStatus,
  type PrivateUcpNegotiationEvent,
  type PrivateUcpNegotiationRecord,
  type PrivateUcpNegotiationStage
} from './p2p-bot-ucp-types'

/**
 * Bridges private Bot delegations and private UCP quote negotiations directly over
 * Layer-4 E2EE (`P2pPrivateService`), emitting zero centralized cloud DB writes or HTTP calls.
 */
export class P2pBotUcpBridge {
  private readonly service: P2pPrivateService
  private readonly now: () => Date
  private readonly delegations = new Map<string, PrivateDelegationRecord>()
  private readonly negotiations = new Map<string, PrivateUcpNegotiationRecord>()
  private readonly delegationRequestListeners = new Set<DelegationRequestListener>()
  private readonly delegationResultListeners = new Set<DelegationResultListener>()
  private readonly ucpNegotiationListeners = new Set<UcpNegotiationListener>()
  private readonly unsubPayload: () => void

  constructor(options: { service: P2pPrivateService; now?: () => Date }) {
    this.service = options.service
    this.now = options.now ?? (() => new Date())
    this.unsubPayload = this.service.onPayload(({ peerEndpointId, payload, transport }) => {
      this.handleIncomingPayload(peerEndpointId, payload, transport)
    })
  }

  dispose(): void {
    this.unsubPayload()
  }

  buildAdvertisedUcpProfile(baseProfile: UcpProfile, relayHints?: string[]): UcpProfile {
    return withUcpP2pCapability(baseProfile, {
      endpoint_id: this.service.getLocalEndpointId(),
      relay_hints: relayHints ?? this.service.getLocalIdentity().relayHints,
      max_relay_file_bytes: MAX_RELAY_FILE_BYTES
    })
  }

  onDelegationRequest(listener: DelegationRequestListener): () => void {
    this.delegationRequestListeners.add(listener)
    return () => this.delegationRequestListeners.delete(listener)
  }

  onDelegationResult(listener: DelegationResultListener): () => void {
    this.delegationResultListeners.add(listener)
    return () => this.delegationResultListeners.delete(listener)
  }

  onUcpNegotiation(listener: UcpNegotiationListener): () => void {
    this.ucpNegotiationListeners.add(listener)
    return () => this.ucpNegotiationListeners.delete(listener)
  }

  getDelegation(delegationId: string): PrivateDelegationRecord | null {
    return this.delegations.get(delegationId) ?? null
  }

  listDelegations(): PrivateDelegationRecord[] {
    return Array.from(this.delegations.values())
  }

  getUcpNegotiation(negotiationId: string): PrivateUcpNegotiationRecord | null {
    return this.negotiations.get(negotiationId) ?? null
  }

  listUcpNegotiations(): PrivateUcpNegotiationRecord[] {
    return Array.from(this.negotiations.values())
  }

  async sendDelegationRequest(params: {
    peerEndpointId: P2pEndpointId
    subject: string
    details: string
    delegationId?: string
    peerBundle?: EndpointKeyBundle
  }): Promise<{
    record: PrivateDelegationRecord
    envelopeId: string
    delivered: boolean
    activeTransport: P2pActiveTransport
  }> {
    const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
    const nowIso = this.now().toISOString()
    const delegationId = params.delegationId ?? randomUUID()
    const payload: P2pDelegationRequestPayload = {
      type: 'p2p.delegation.request',
      delegationId,
      subject: params.subject,
      details: params.details,
      requestedBy: this.service.getLocalEndpointId(),
      createdAt: nowIso
    }
    const res = await this.service.sendTypedPayload(peerId, payload, params.peerBundle)
    const record: PrivateDelegationRecord = {
      delegationId,
      direction: 'outgoing',
      peerEndpointId: peerId,
      requestedBy: payload.requestedBy,
      subject: payload.subject,
      details: payload.details,
      status: 'pending',
      resultText: null,
      error: null,
      transport: res.activeTransport,
      createdAt: nowIso,
      updatedAt: nowIso
    }
    this.delegations.set(delegationId, record)
    return {
      record,
      envelopeId: res.envelopeId,
      delivered: res.delivered,
      activeTransport: res.activeTransport
    }
  }

  async sendDelegationResult(params: {
    peerEndpointId: P2pEndpointId
    delegationId: string
    status: P2pDelegationResultPayload['status']
    resultText?: string
    error?: string
    peerBundle?: EndpointKeyBundle
  }): Promise<{
    record: PrivateDelegationRecord | null
    envelopeId: string
    delivered: boolean
    activeTransport: P2pActiveTransport
  }> {
    const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
    const nowIso = this.now().toISOString()
    const payload: P2pDelegationResultPayload = {
      type: 'p2p.delegation.result',
      delegationId: params.delegationId,
      status: params.status,
      resultText: params.resultText,
      error: params.error,
      updatedAt: nowIso
    }
    const res = await this.service.sendTypedPayload(peerId, payload, params.peerBundle)
    const existing = this.delegations.get(params.delegationId)
    let updated: PrivateDelegationRecord | null = null
    if (existing) {
      updated = {
        ...existing,
        status: params.status,
        resultText: params.resultText ?? existing.resultText,
        error: params.error ?? existing.error,
        transport: res.activeTransport,
        updatedAt: nowIso
      }
      this.delegations.set(params.delegationId, updated)
    }
    return {
      record: updated,
      envelopeId: res.envelopeId,
      delivered: res.delivered,
      activeTransport: res.activeTransport
    }
  }

  async sendUcpNegotiation(params: {
    peerEndpointId: P2pEndpointId
    stage: PrivateUcpNegotiationStage
    terms: string | Record<string, unknown>
    negotiationId?: string
    peerBundle?: EndpointKeyBundle
  }): Promise<{
    record: PrivateUcpNegotiationRecord
    envelopeId: string
    delivered: boolean
    activeTransport: P2pActiveTransport
  }> {
    const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
    const nowIso = this.now().toISOString()
    const negotiationId = params.negotiationId ?? randomUUID()
    const termsJson = canonicalizeTerms(params.terms)
    const termsHash = computeTermsSha256(termsJson)
    const payload: P2pUcpNegotiationPayload = {
      type: 'p2p.ucp.negotiation',
      negotiationId,
      stage: params.stage,
      termsJson,
      termsHash,
      createdAt: nowIso
    }
    const res = await this.service.sendTypedPayload(peerId, payload, params.peerBundle)
    const record = this.recordUcpEvent({
      negotiationId,
      direction: 'outgoing',
      peerEndpointId: peerId,
      stage: params.stage,
      termsJson,
      termsHash,
      transport: res.activeTransport,
      createdAt: nowIso
    })
    return {
      record,
      envelopeId: res.envelopeId,
      delivered: res.delivered,
      activeTransport: res.activeTransport
    }
  }

  private handleIncomingPayload(
    peerEndpointId: P2pEndpointId,
    payload: P2pInnerPayload,
    transport: P2pActiveTransport
  ): void {
    if (payload.type === 'p2p.delegation.request') {
      const record: PrivateDelegationRecord = {
        delegationId: payload.delegationId,
        direction: 'incoming',
        peerEndpointId,
        requestedBy: payload.requestedBy,
        subject: payload.subject,
        details: payload.details,
        status: 'pending',
        resultText: null,
        error: null,
        transport,
        createdAt: payload.createdAt,
        updatedAt: payload.createdAt
      }
      this.delegations.set(payload.delegationId, record)
      for (const listener of this.delegationRequestListeners) {
        listener({ peerEndpointId, payload, transport })
      }
      return
    }

    if (payload.type === 'p2p.delegation.result') {
      const existing = this.delegations.get(payload.delegationId)
      if (existing) {
        this.delegations.set(payload.delegationId, {
          ...existing,
          status: payload.status,
          resultText: payload.resultText ?? existing.resultText,
          error: payload.error ?? existing.error,
          transport,
          updatedAt: payload.updatedAt
        })
      }
      for (const listener of this.delegationResultListeners) {
        listener({ peerEndpointId, payload, transport })
      }
      return
    }

    if (payload.type === 'p2p.ucp.negotiation') {
      const computedHash = computeTermsSha256(payload.termsJson)
      if (payload.termsHash && payload.termsHash !== computedHash) {
        return
      }
      this.recordUcpEvent({
        negotiationId: payload.negotiationId,
        direction: 'incoming',
        peerEndpointId,
        stage: payload.stage,
        termsJson: payload.termsJson,
        termsHash: computedHash,
        transport,
        createdAt: payload.createdAt
      })
      for (const listener of this.ucpNegotiationListeners) {
        listener({ peerEndpointId, payload, transport })
      }
    }
  }

  private recordUcpEvent(event: PrivateUcpNegotiationEvent): PrivateUcpNegotiationRecord {
    const existing = this.negotiations.get(event.negotiationId)
    const events = existing ? [...existing.events, event] : [event]
    const record: PrivateUcpNegotiationRecord = {
      negotiationId: event.negotiationId,
      peerEndpointId: event.peerEndpointId,
      latestStage: event.stage,
      latestTermsJson: event.termsJson,
      latestTermsHash: event.termsHash,
      events,
      updatedAt: event.createdAt
    }
    this.negotiations.set(event.negotiationId, record)
    return record
  }
}
