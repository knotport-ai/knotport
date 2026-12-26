// Phase 7b UCP commerce HTTP helpers (`/ucp/v1/r/:resource_id/*`) for `UcpCloudClient`.
import type {
  CheckoutSession,
  NegotiationEvent,
  NegotiationSession,
  OrderRecord,
  UcpProfile
} from '../../shared/ucp/ucp-wire'
import type { SyncAuth } from '../people/people-sync-client'
import {
  parseCheckoutResponse,
  parseNegotiationResponse,
  parseOrderResponse
} from './ucp-cloud-wire-normalize'

const enc = encodeURIComponent

export type UcpCloudCallAuth = SyncAuth | { baseUrl: string; accessToken?: string }

export type UcpCloudCallFn = (
  auth: UcpCloudCallAuth,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
) => Promise<unknown>

export function createUcpCloudCommerceMethods(call: UcpCloudCallFn) {
  return {
    negotiateCapabilities: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      platformProfile: UcpProfile
    ): Promise<unknown> =>
      call(auth, 'POST', `/ucp/v1/r/${enc(resourceId)}/negotiate-capabilities`, {
        platform_profile: platformProfile
      }),

    startNegotiation: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      payload: Record<string, unknown>,
      extraHeaders?: Record<string, string>
    ): Promise<{ negotiation: NegotiationSession; events: NegotiationEvent[] }> =>
      parseNegotiationResponse(
        await call(auth, 'POST', `/ucp/v1/r/${enc(resourceId)}/negotiations`, payload, extraHeaders)
      ),

    getNegotiation: async (
      auth: SyncAuth,
      resourceId: string,
      negotiationId: string
    ): Promise<{ negotiation: NegotiationSession; events: NegotiationEvent[] }> =>
      parseNegotiationResponse(
        await call(auth, 'GET', `/ucp/v1/r/${enc(resourceId)}/negotiations/${enc(negotiationId)}`)
      ),

    acceptNegotiation: async (
      auth: SyncAuth,
      args: {
        resourceId: string
        negotiationId: string
        clientOperationId: string
        messageText?: string
        expectedVersion?: number
      }
    ): Promise<{ negotiation: NegotiationSession; events: NegotiationEvent[] }> =>
      parseNegotiationResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(args.resourceId)}/negotiations/${enc(args.negotiationId)}/accept`,
          {
            client_operation_id: args.clientOperationId,
            ...(args.messageText !== undefined ? { message_text: args.messageText } : {}),
            ...(args.expectedVersion !== undefined
              ? { expected_version: args.expectedVersion }
              : {})
          }
        )
      ),

    /** The buyer's next offer (`/offers`); a seller manager counters through `/counter-offers`. */
    submitNegotiationOffer: async (
      auth: SyncAuth,
      args: {
        resourceId: string
        negotiationId: string
        clientOperationId: string
        proposedLineItems: readonly Record<string, unknown>[]
        messageText?: string
        expectedVersion?: number
      }
    ): Promise<{ negotiation: NegotiationSession; events: NegotiationEvent[] }> =>
      parseNegotiationResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(args.resourceId)}/negotiations/${enc(args.negotiationId)}/offers`,
          {
            client_operation_id: args.clientOperationId,
            proposed_line_items: args.proposedLineItems,
            ...(args.messageText !== undefined ? { message_text: args.messageText } : {}),
            ...(args.expectedVersion !== undefined
              ? { expected_version: args.expectedVersion }
              : {})
          }
        )
      ),

    withdrawNegotiation: async (
      auth: SyncAuth,
      args: {
        resourceId: string
        negotiationId: string
        clientOperationId: string
        messageText?: string
        expectedVersion?: number
      }
    ): Promise<{ negotiation: NegotiationSession; events: NegotiationEvent[] }> =>
      parseNegotiationResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(args.resourceId)}/negotiations/${enc(args.negotiationId)}/withdraw`,
          {
            client_operation_id: args.clientOperationId,
            ...(args.messageText !== undefined ? { message_text: args.messageText } : {}),
            ...(args.expectedVersion !== undefined
              ? { expected_version: args.expectedVersion }
              : {})
          }
        )
      ),

    createCheckout: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      payload: Record<string, unknown>,
      extraHeaders?: Record<string, string>
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      parseCheckoutResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(resourceId)}/checkout-sessions`,
          payload,
          extraHeaders
        )
      ),

    getCheckout: async (
      auth: SyncAuth,
      resourceId: string,
      checkoutId: string
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      parseCheckoutResponse(
        await call(auth, 'GET', `/ucp/v1/r/${enc(resourceId)}/checkout-sessions/${enc(checkoutId)}`)
      ),

    updateCheckout: async (
      auth: SyncAuth,
      resourceId: string,
      checkoutId: string,
      payload: Record<string, unknown>
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      parseCheckoutResponse(
        await call(
          auth,
          'PUT',
          `/ucp/v1/r/${enc(resourceId)}/checkout-sessions/${enc(checkoutId)}`,
          payload
        )
      ),

    completeCheckout: async (
      auth: SyncAuth,
      args: {
        resourceId: string
        checkoutId: string
        idempotencyKey: string
        paymentHandlerId?: string
        paymentToken: string
      }
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      parseCheckoutResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(args.resourceId)}/checkout-sessions/${enc(args.checkoutId)}/complete`,
          {
            ...(args.paymentHandlerId ? { payment_handler_id: args.paymentHandlerId } : {}),
            payment_token: args.paymentToken
          },
          { 'idempotency-key': args.idempotencyKey }
        )
      ),

    cancelCheckout: async (
      auth: SyncAuth,
      resourceId: string,
      checkoutId: string
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      parseCheckoutResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(resourceId)}/checkout-sessions/${enc(checkoutId)}/cancel`
        )
      ),

    approveCheckout: async (
      auth: SyncAuth,
      args: { resourceId: string; checkoutId: string; idempotencyKey?: string; note?: string }
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      parseCheckoutResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(args.resourceId)}/checkout-sessions/${enc(args.checkoutId)}/approve`,
          undefined,
          args.idempotencyKey ? { 'idempotency-key': args.idempotencyKey } : undefined
        )
      ),

    declineCheckout: async (
      auth: SyncAuth,
      args: { resourceId: string; checkoutId: string; reason?: string }
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      parseCheckoutResponse(
        await call(
          auth,
          'POST',
          `/ucp/v1/r/${enc(args.resourceId)}/checkout-sessions/${enc(args.checkoutId)}/decline`
        )
      ),

    getOrder: async (auth: SyncAuth, resourceId: string, orderId: string): Promise<OrderRecord> =>
      parseOrderResponse(
        await call(auth, 'GET', `/ucp/v1/r/${enc(resourceId)}/orders/${enc(orderId)}`)
      )
  }
}
