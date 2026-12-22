type GatewayLink = typeof window.api.mobile.gatewayLink

export type MobileGatewayStatus = Extract<Awaited<ReturnType<GatewayLink>>, { ok: true }>

export type RunGatewayAction = (
  request: Parameters<GatewayLink>[0],
  failure: string,
  options?: { routeChanged?: boolean; row?: string; message?: string }
) => Promise<void>

/** Why the last change failed; `needsCode` offers the way that would work. */
export type GatewayActionError = { text: string; needsCode: boolean }
