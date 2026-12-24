import type { z } from 'zod'
import {
  GATEWAY_ACCOUNT_HOST,
  GATEWAY_ACCOUNT_PHONE,
  GATEWAY_ACCOUNT_ROUTES,
  GatewayAccountAlertDispositionSchema,
  GatewayAccountCredentialSchema,
  GatewayAccountDirectorySchema,
  GatewayAccountEnrollmentSchema,
  GatewayAccountInboxSchema,
  GatewayAccountLeaseSchema,
  GatewayAccountQueueReceiptSchema,
  HOST_BADGE_COUNT_ROUTE,
  type GatewayAccountRoutedEnvelope,
  type GatewayRouteReport
} from '../../../shared/gateway/gateway-account-v1'
import type { GatewaySignedAlert } from '../../../shared/gateway/gateway-network-v1'

export class GatewayAccountError extends Error {
  constructor(readonly status: number) {
    super(`The account gateway request failed (${status}).`)
  }
}

export class GatewayAccountClient {
  constructor(
    private readonly origin: string,
    private readonly token: string,
    private readonly request: typeof fetch = fetch
  ) {}

  enroll(input: z.infer<typeof GatewayAccountEnrollmentSchema>) {
    return this.json(
      'POST',
      `${GATEWAY_ACCOUNT_PHONE}/gateways`,
      GatewayAccountCredentialSchema,
      GatewayAccountEnrollmentSchema.parse(input)
    )
  }

  directory() {
    return this.json('GET', `${GATEWAY_ACCOUNT_PHONE}/gateways`, GatewayAccountDirectorySchema)
  }

  async reportRoute(report: GatewayRouteReport, signal?: AbortSignal): Promise<void> {
    const response = await this.call('PUT', GATEWAY_ACCOUNT_ROUTES, report, signal)
    void response.body?.cancel().catch(() => {})
  }

  /** One integer and nothing else: the service refuses any other field. */
  async reportHostBadge(count: number): Promise<void> {
    const response = await this.call('PUT', HOST_BADGE_COUNT_ROUTE, { count })
    void response.body?.cancel().catch(() => {})
  }

  async withdrawHostBadge(): Promise<void> {
    const response = await this.call('DELETE', HOST_BADGE_COUNT_ROUTE)
    void response.body?.cancel().catch(() => {})
  }

  revoke(gatewayId: string) {
    return this.call(
      'DELETE',
      `${GATEWAY_ACCOUNT_PHONE}/gateways/${encodeURIComponent(gatewayId)}`
    ).then((response) => {
      void response.body?.cancel().catch(() => {})
    })
  }

  rotate(gatewayId: string) {
    return this.json(
      'POST',
      `${GATEWAY_ACCOUNT_PHONE}/gateways/${encodeURIComponent(gatewayId)}/credential`,
      GatewayAccountCredentialSchema
    )
  }

  renew(routeId: string, signal?: AbortSignal) {
    return this.json(
      'PUT',
      `${GATEWAY_ACCOUNT_HOST}/lease`,
      GatewayAccountLeaseSchema,
      { routeId },
      signal
    )
  }

  inbox(signal?: AbortSignal) {
    return this.json(
      'GET',
      `${GATEWAY_ACCOUNT_HOST}/envelopes`,
      GatewayAccountInboxSchema,
      undefined,
      signal
    )
  }

  enqueue(envelope: GatewayAccountRoutedEnvelope, signal?: AbortSignal) {
    return this.json(
      'POST',
      `${GATEWAY_ACCOUNT_HOST}/envelopes`,
      GatewayAccountQueueReceiptSchema,
      envelope,
      signal
    )
  }

  acknowledge(envelopeId: string, signal?: AbortSignal) {
    return this.call(
      'POST',
      `${GATEWAY_ACCOUNT_HOST}/envelopes/${encodeURIComponent(envelopeId)}/ack`,
      undefined,
      signal
    ).then((response) => {
      void response.body?.cancel().catch(() => {})
    })
  }

  cancel(envelopeId: string, signal?: AbortSignal) {
    return this.call(
      'DELETE',
      `${GATEWAY_ACCOUNT_HOST}/envelopes/${encodeURIComponent(envelopeId)}`,
      undefined,
      signal
    ).then((response) => {
      void response.body?.cancel().catch(() => {})
    })
  }

  alert(signed: GatewaySignedAlert, signal?: AbortSignal) {
    return this.json(
      'POST',
      `${GATEWAY_ACCOUNT_HOST}/alert-intents`,
      GatewayAccountAlertDispositionSchema,
      signed,
      signal
    )
  }

  async forwardAlert(wire: string, signal?: AbortSignal): Promise<void> {
    try {
      const response = await this.call(
        'POST',
        `${GATEWAY_ACCOUNT_HOST}/alert-intents`,
        wire,
        signal
      )
      GatewayAccountAlertDispositionSchema.parse(await response.json())
    } catch (error) {
      // A source registration can disappear while the relay credential is still valid.
      if (!(error instanceof GatewayAccountError) || ![400, 401, 404, 409].includes(error.status)) {
        throw error
      }
    }
  }

  private async json<T extends z.ZodType>(
    method: string,
    path: string,
    schema: T,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<z.infer<T>> {
    return schema.parse(await (await this.call(method, path, body, signal)).json())
  }

  private async call(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(8_000)
    const response = await this.request(new URL(path, this.origin), {
      method,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      ...(body === undefined
        ? {}
        : { body: typeof body === 'string' ? body : JSON.stringify(body) })
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new GatewayAccountError(response.status)
    }
    return response
  }
}
