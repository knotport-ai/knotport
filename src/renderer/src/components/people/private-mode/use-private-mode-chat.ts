import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { defaultPrivateModeClient, type PrivateModeClient } from './private-mode-rpc'
import {
  extractBoundDeviceLabel,
  formatPersonPeerEndpointId,
  type PrivatePeerStatus
} from './private-mode-types'

export function usePrivateModeChat(
  personId: string,
  client: PrivateModeClient = defaultPrivateModeClient
) {
  const peerEndpointId = useMemo(() => formatPersonPeerEndpointId(personId), [personId])
  const boundDeviceLabel = useMemo(() => extractBoundDeviceLabel(peerEndpointId), [peerEndpointId])
  const [enabled, setEnabled] = useState(false)
  const [peerPrivateActive, setPeerPrivateActive] = useState(false)
  const [safetyDialogOpen, setSafetyDialogOpen] = useState(false)
  const userToggledRef = useRef(false)
  const [status, setStatus] = useState<PrivatePeerStatus>(() => ({
    localEndpointId: 'person:local:primary',
    peerEndpointId,
    activeTransport: 'offline_queued',
    trustState: 'UNPINNED',
    pendingOutboxCount: 0,
    peerPrivateActive: false
  }))

  useEffect(() => {
    userToggledRef.current = false
  }, [peerEndpointId])

  useEffect(() => {
    let cancelled = false
    void client
      .getStatus(peerEndpointId)
      .then((next) => {
        if (!cancelled) {
          setStatus(next)
          if (next.peerPrivateActive !== undefined) {
            setPeerPrivateActive(next.peerPrivateActive)
            if (next.peerPrivateActive && !userToggledRef.current) {
              setEnabled(true)
            }
          }
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [client, enabled, peerEndpointId])

  useEffect(() => {
    const unsubscribe = client.onEvent?.((event) => {
      if (event.peerEndpointId !== peerEndpointId) {
        return
      }
      if (event.kind === 'session_state') {
        userToggledRef.current = true
        setPeerPrivateActive(event.peerActive)
        setEnabled(event.peerActive)
        setStatus((prev) => ({
          ...prev,
          activeTransport: event.activeTransport,
          peerPrivateActive: event.peerActive
        }))
        return
      }
      if (
        (event.kind === 'message_received' && event.message.direction === 'incoming') ||
        event.kind === 'file_received'
      ) {
        userToggledRef.current = true
        setPeerPrivateActive(true)
        setEnabled(true)
        setStatus((prev) => ({
          ...prev,
          activeTransport: event.activeTransport,
          peerPrivateActive: true
        }))
        return
      }
      if (event.kind === 'peer_status') {
        setStatus((prev) => ({
          ...prev,
          activeTransport: event.activeTransport,
          pendingOutboxCount: event.pendingOutboxCount ?? prev.pendingOutboxCount
        }))
      }
    })
    return () => {
      unsubscribe?.()
    }
  }, [client, peerEndpointId])

  const togglePrivateMode = useCallback(
    (nextEnabled: boolean) => {
      userToggledRef.current = true
      setEnabled(nextEnabled)
      void client
        .notifySessionOpen?.({ peerEndpointId, active: nextEnabled })
        .then((res) => {
          if (res) {
            setStatus((prev) => ({
              ...prev,
              activeTransport: res.activeTransport,
              peerPrivateActive: res.delivered ? nextEnabled : prev.peerPrivateActive
            }))
            if (res.delivered) {
              setPeerPrivateActive(nextEnabled)
            }
          }
        })
        .catch(() => {})
    },
    [client, peerEndpointId]
  )

  const switchToPrivate = useCallback(() => {
    togglePrivateMode(true)
  }, [togglePrivateMode])

  return {
    enabled,
    peerPrivateActive,
    switchToPrivate,
    headerProps: {
      enabled,
      peerPrivateActive,
      activeTransport: status.activeTransport,
      trustState: status.trustState,
      boundDeviceLabel,
      onToggle: togglePrivateMode,
      onOpenSafetyVerification: () => setSafetyDialogOpen(true)
    },
    paneProps: {
      peerEndpointId,
      status,
      client,
      safetyDialogOpen,
      onSafetyDialogOpenChange: setSafetyDialogOpen,
      onStatusChange: setStatus
    }
  }
}
