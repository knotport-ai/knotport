import type { MobileRelayMintFailure } from '../../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'

// The terminal has no Relay notice: name the fix, and never suggest LAN to a loopback-only host.
export function ownerRelayGuidance(
  failure: MobileRelayMintFailure | undefined,
  loopbackPinned: boolean
): string | null {
  if (!failure) {
    return null
  }
  if (failure.code === 'relay_signed_out') {
    return 'Knotport Gateway needs this host signed in to Knotport. Run `knotport auth login` here, then retry.'
  }
  if (failure.code === 'relay_not_entitled') {
    return 'Knotport Gateway isn’t included with the Knotport account this host is signed in to.'
  }
  if (failure.stage === 'provider_missing') {
    return 'Knotport Gateway isn’t running on this host yet. Retry in a moment; `knotport auth status` shows whether this host is signed in.'
  }
  return loopbackPinned ? 'Knotport Gateway could not create a pairing invite. Retry.' : null
}
