export type MobilePairingConnectionMode = 'automatic' | 'local-only'

/** Signed-out desktops default to LAN unless a self-hosted custom gateway is configured with its own operator key. */
export function resolveMobilePairingConnectionMode(
  saved: MobilePairingConnectionMode | null | undefined,
  context: { signedIn: boolean; customGatewayService?: boolean }
): MobilePairingConnectionMode {
  const relayAuthorized = context.signedIn || context.customGatewayService === true
  return saved === 'local-only' || !relayAuthorized ? 'local-only' : 'automatic'
}

/** Reconcile the active selection after settings or auth changes without kicking an active Relay selection back to LAN. */
export function nextMobilePairingConnectionMode(args: {
  current: MobilePairingConnectionMode
  previousSaved: MobilePairingConnectionMode | null | undefined
  saved: MobilePairingConnectionMode | null | undefined
  signedIn: boolean
  customGatewayService?: boolean
}): MobilePairingConnectionMode {
  if (args.signedIn || args.customGatewayService === true) {
    return resolveMobilePairingConnectionMode(args.saved, {
      signedIn: args.signedIn,
      customGatewayService: args.customGatewayService
    })
  }
  // Keep explicit/active Relay selection on sign-out or when saving 'automatic' so the sign-in CTA stays visible.
  if (args.previousSaved !== args.saved && args.saved === 'local-only') {
    return 'local-only'
  }
  return args.current
}

/** Anywhere QR mode requires either a signed-in desktop Relay session or a self-hosted custom gateway service. */
export function effectiveMobilePairingConnectionMode(args: {
  preferred: MobilePairingConnectionMode
  signedIn: boolean
  customGatewayService?: boolean
}): MobilePairingConnectionMode {
  if (args.preferred === 'automatic' && !args.signedIn && args.customGatewayService !== true) {
    return 'local-only'
  }
  return args.preferred
}

/** Gate both mint surfaces: unsigned Anywhere cannot silently produce a LAN-only QR under the Relay label. */
export function canMintMobilePairingOffer(args: {
  connectionMode: MobilePairingConnectionMode
  signedIn: boolean
  customGatewayService?: boolean
}): boolean {
  return !(
    args.connectionMode === 'automatic' &&
    !args.signedIn &&
    args.customGatewayService !== true
  )
}
