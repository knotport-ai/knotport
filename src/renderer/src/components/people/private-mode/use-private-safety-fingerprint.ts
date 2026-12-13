import { useCallback, useEffect, useState } from 'react'
import type { PrivateModeClient } from './private-mode-rpc'
import type { PrivatePeerStatus, PrivateSafetyFingerprint } from './private-mode-types'

export function usePrivateSafetyFingerprint({
  client,
  peerEndpointId,
  safetyDialogOpen,
  status,
  onStatusChange
}: {
  client: PrivateModeClient
  peerEndpointId: string
  safetyDialogOpen: boolean
  status: PrivatePeerStatus
  onStatusChange?: (next: PrivatePeerStatus) => void
}) {
  const [fingerprint, setFingerprint] = useState<PrivateSafetyFingerprint | null>(null)
  const [loadingFingerprint, setLoadingFingerprint] = useState(false)
  const [verifyingKey, setVerifyingKey] = useState(false)
  const [fingerprintError, setFingerprintError] = useState<string | null>(null)

  useEffect(() => {
    if (!safetyDialogOpen) {
      return
    }
    let cancelled = false
    setLoadingFingerprint(true)
    setFingerprintError(null)
    void client
      .getSafetyFingerprint(peerEndpointId)
      .then((info) => {
        if (!cancelled) {
          setFingerprint(info)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFingerprint(null)
          setFingerprintError(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFingerprint(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [client, peerEndpointId, safetyDialogOpen])

  const handleVerifyKey = useCallback(
    async ({ acceptKeyChange }: { acceptKeyChange: boolean }) => {
      setVerifyingKey(true)
      setFingerprintError(null)
      try {
        const res = await client.verifyPeerKey({ peerEndpointId, acceptKeyChange })
        onStatusChange?.({ ...status, trustState: res.peer.trustState })
        setFingerprint((prev) =>
          prev
            ? { ...prev, trustState: res.peer.trustState, verifiedAt: res.peer.verifiedAt }
            : prev
        )
      } catch (err: unknown) {
        setFingerprintError(err instanceof Error ? err.message : String(err))
      } finally {
        setVerifyingKey(false)
      }
    },
    [client, onStatusChange, peerEndpointId, status]
  )

  return { fingerprint, loadingFingerprint, verifyingKey, fingerprintError, handleVerifyKey }
}
