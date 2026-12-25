// Resolves the current user's Knotport Network handle, or this computer's LAN node ID when signed out.
import { useEffect, useState } from 'react'
import { usePeople } from '@/components/people/use-people'
import { useAppStore } from '@/store/index'
import { sanitizePublicHandleCandidate } from '../../../../shared/ucp/ucp-address'
import { ucpRpc } from './ucp-rpc'

const LOCAL_NODE_ID_KEY = 'knotport.ucp.localNodeId'
const NODE_ID = /^nd-[a-z0-9]{6,12}$/

// The node ID is the one the main process publishes signed-out resources under; the window only
// mirrors it, so an address preview always matches what the resource will get.
let mainNodeId: string | null = null
let pendingNodeId: Promise<string | null> | null = null

function cachedNodeId(): string {
  try {
    const cached = window.localStorage.getItem(LOCAL_NODE_ID_KEY)?.trim()
    return cached && NODE_ID.test(cached) ? cached : ''
  } catch {
    return ''
  }
}

function fetchMainNodeId(): Promise<string | null> {
  pendingNodeId ??= ucpRpc
    .getLocalNode()
    .then(({ nodeId }) => {
      if (nodeId && NODE_ID.test(nodeId)) {
        mainNodeId = nodeId
        try {
          window.localStorage.setItem(LOCAL_NODE_ID_KEY, nodeId)
        } catch {
          // Storage is only a cache for the next window.
        }
      }
      return mainNodeId
    })
    .catch(() => {
      pendingNodeId = null
      return null
    })
  return pendingNodeId
}

function useLocalNodeId(): string {
  const [nodeId, setNodeId] = useState(() => mainNodeId ?? cachedNodeId())
  useEffect(() => {
    let live = true
    void fetchMainNodeId().then((fetched) => {
      if (live && fetched) {
        setNodeId(fetched)
      }
    })
    return () => {
      live = false
    }
  }, [])
  return nodeId
}

export type UcpOwnerIdentity = {
  handle: string
  isSignedIn: boolean
  localNodeId: string
}

export function useUcpOwnerIdentity(): UcpOwnerIdentity {
  const authStatus = useAppStore((s) => s.knotportProfileAuthStatus)
  const cloud = authStatus?.cloud
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople =
    peopleSnapshot.kind === 'ready' && peopleSnapshot.accountId === cloud?.userId
      ? peopleSnapshot
      : null
  const localNodeId = useLocalNodeId()

  const cloudHandle =
    [cloud?.self?.knotportId, readyPeople?.myHandle, cloud?.displayName, cloud?.userId]
      .map(sanitizePublicHandleCandidate)
      .find((candidate): candidate is string => candidate !== null) ?? ''

  const isSignedIn = authStatus?.state === 'connected'
  return {
    handle: isSignedIn ? cloudHandle || localNodeId : localNodeId,
    isSignedIn,
    localNodeId
  }
}

export function useUcpOwnerHandle(): string {
  return useUcpOwnerIdentity().handle
}
