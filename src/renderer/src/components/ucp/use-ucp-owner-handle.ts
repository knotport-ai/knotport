// Resolves the current user's Knotport Network handle or Timneh-style local LAN node ID when signed out.
import { useEffectiveSavedAccounts } from '@/components/knotport-profiles/AccountAvatar'
import { usePeople } from '@/components/people/use-people'
import { useAppStore } from '@/store/index'
import { sanitizePublicHandleCandidate } from '../../../../shared/ucp/ucp-address'

const LOCAL_NODE_ID_KEY = 'knotport.ucp.localNodeId'

function getOrCreateLocalNodeId(): string {
  try {
    const existing = window.localStorage.getItem(LOCAL_NODE_ID_KEY)?.trim()
    if (existing && /^nd-[a-z0-9]{6,12}$/.test(existing)) {
      return existing
    }
    const bytes = new Uint8Array(5)
    crypto.getRandomValues(bytes)
    const suffix = Array.from(bytes, (b) => b.toString(36).padStart(2, '0'))
      .join('')
      .slice(0, 8)
    const created = `nd-${suffix}`
    window.localStorage.setItem(LOCAL_NODE_ID_KEY, created)
    return created
  } catch {
    return 'nd-local01'
  }
}

export type UcpOwnerIdentity = {
  handle: string
  isSignedIn: boolean
  localNodeId: string
}

export function useUcpOwnerIdentity(): UcpOwnerIdentity {
  const authStatus = useAppStore((s) => s.knotportProfileAuthStatus)
  const cloud = authStatus?.cloud
  const savedAccounts = useEffectiveSavedAccounts()
  const activeSaved = savedAccounts.find((entry) => entry.isActive) ?? null
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople = peopleSnapshot.kind === 'ready' ? peopleSnapshot : null
  const localNodeId = getOrCreateLocalNodeId()

  const cloudHandle =
    [
      activeSaved?.knotportId,
      readyPeople?.myHandle,
      cloud?.displayName,
      cloud?.userId,
      activeSaved?.userId
    ]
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
