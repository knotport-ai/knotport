import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useAppStore } from '../../../../store/index'
import type { KnotportProfileAuthStatus } from '../../../../../../shared/knotport-profiles/knotport-profiles'
import type { MobileRelayMintFailure } from '../../../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'

export type MobilePairingOffer = {
  qrDataUrl: string | null
  qrSize: number | null
  pairingUrl: string
  /** Null for a host that sends no expiry: its codes work until they are scanned. */
  expiresAt: number | null
  endpoint: string | null
}

/** The signed-in account a code is made for, or null when signed out. */
export function mobilePairingAccount(auth: KnotportProfileAuthStatus | null): string | null {
  if (auth?.state !== 'connected') {
    return null
  }
  return JSON.stringify([
    auth.activeProfileId,
    auth.cloudApiBaseUrl,
    auth.cloud?.cloudProfileId,
    auth.cloud?.userId,
    auth.cloud?.activeOrgId
  ])
}

const currentAccount = (): string | null =>
  mobilePairingAccount(useAppStore.getState().knotportProfileAuthStatus)

/** What the code on its way takes the place of, for controls that must not change in between. */
type Replaced = { picture: boolean; expires: boolean }
type Pending = { id: number; account: string | null; rotate: boolean; replaced: Replaced | null }
type Settled = {
  account: string | null
  offer: MobilePairingOffer | null
  failure: MobileRelayMintFailure | null
}

/**
 * The pairing code on screen and the one on its way. A code goes the moment another is asked for, and
 * everything here belongs to the account it was made for: the next account sees none of it, not even
 * for a frame, and an answer still on its way to the last one is dropped.
 */
export function useMobilePairingOffer(): {
  offer: MobilePairingOffer | null
  failure: MobileRelayMintFailure | null
  loading: boolean
  /** Set while a code is on its way in place of one that was on screen. */
  replaced: Replaced | null
  begin: (opts: { rotate: boolean }) => Pending
  isCurrent: (request: Pending) => boolean
  settle: (request: Pending, answer: Partial<Pick<Settled, 'offer' | 'failure'>>) => void
  /** Takes the code off the screen and leaves one on its way alone. */
  drop: () => void
  invalidate: (opts?: { armRotate?: boolean }) => void
} {
  const account = useAppStore((state) => mobilePairingAccount(state.knotportProfileAuthStatus))
  const [settled, setSettled] = useState<Settled | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  // Read by callbacks that must stay stable: a new code may not reload the network interfaces.
  const latest = useRef<{
    id: number
    offer: MobilePairingOffer | null
    pending: Pending | null
    rotateNext: boolean
  }>({ id: 0, offer: null, pending: null, rotateNext: false })

  const drop = useCallback((): void => {
    latest.current.offer = null
    setSettled((last) => (last?.offer ? { ...last, offer: null } : last))
  }, [])

  const begin = useCallback(
    ({ rotate }: { rotate: boolean }): Pending => {
      const { offer, pending: overtaken, rotateNext } = latest.current
      const request: Pending = {
        id: ++latest.current.id,
        account: currentAccount(),
        rotate: rotate || rotateNext,
        replaced: offer
          ? { picture: offer.qrDataUrl !== null, expires: offer.expiresAt !== null }
          : (overtaken?.replaced ?? null)
      }
      latest.current.pending = request
      setPending(request)
      drop()
      return request
    },
    [drop]
  )

  const isCurrent = useCallback(
    (request: Pending): boolean =>
      request.id === latest.current.id && request.account === currentAccount(),
    []
  )

  const settle = useCallback(
    (request: Pending, { offer = null, failure = null }: Partial<Settled>): void => {
      if (!isCurrent(request)) {
        return
      }
      latest.current.offer = offer
      latest.current.pending = null
      if (offer) {
        latest.current.rotateNext = false
      }
      setSettled({ account: request.account, offer, failure })
      setPending(null)
    },
    [isCurrent]
  )

  const invalidate = useCallback((opts: { armRotate?: boolean } = {}): void => {
    const { offer, pending: overtaken } = latest.current
    latest.current.id += 1
    // The next code must not be the one just withdrawn. Main rotates by itself when only the mode
    // changed, and a second rotation would race other windows off the fresh code.
    if ((offer || overtaken) && opts.armRotate !== false) {
      latest.current.rotateNext = true
    }
    latest.current.offer = null
    latest.current.pending = null
    setSettled(null)
    setPending(null)
  }, [])

  // Told by the store itself, so no answer can arrive between a new sign-in and the next render.
  useLayoutEffect(
    () =>
      useAppStore.subscribe((next, last) => {
        if (
          next.knotportProfileAuthStatus !== last.knotportProfileAuthStatus &&
          mobilePairingAccount(next.knotportProfileAuthStatus) !==
            mobilePairingAccount(last.knotportProfileAuthStatus)
        ) {
          invalidate()
        }
      }),
    [invalidate]
  )

  const shown = settled?.account === account ? settled : null
  const awaited = pending?.account === account ? pending : null
  return {
    offer: shown?.offer ?? null,
    failure: shown?.failure ?? null,
    loading: awaited !== null,
    replaced: awaited?.replaced ?? null,
    begin,
    isCurrent,
    settle,
    drop,
    invalidate
  }
}
