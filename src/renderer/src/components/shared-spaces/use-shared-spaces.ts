import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CollaborationCapabilities,
  SharedSpacesApi,
  SpaceInvite,
  SpaceSummary
} from './shared-spaces-model'
import { inviteIsOpen } from './shared-spaces-model'
import { collaborationErrorCode } from './shared-spaces-errors'

export type SharedSpacesListState =
  | { status: 'unavailable' }
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | {
      status: 'ready'
      capabilities: CollaborationCapabilities
      spaces: readonly SpaceSummary[]
      incomingInvites: readonly SpaceInvite[]
    }

export type SharedSpacesList = {
  state: SharedSpacesListState
  refreshing: boolean
  refresh: () => Promise<void>
  /** Replaces an accepted invitation with its group before the next list arrives. */
  acceptInvite: (inviteId: string, space: SpaceSummary) => void
}

const LIST_COLLECTIONS: ReadonlySet<string> = new Set(['spaces', 'invitations'])

function sortSpaces(spaces: readonly SpaceSummary[]): SpaceSummary[] {
  return [...spaces]
    .filter((space) => !space.archivedAt && (space.kind === 'group' || space.listed))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
}

export function useSharedSpacesList(
  api: SharedSpacesApi | null,
  signedIn: boolean,
  refreshSignal = 0,
  onRefreshingChange?: (busy: boolean) => void
): SharedSpacesList {
  const [state, setState] = useState<SharedSpacesListState>(() =>
    api ? { status: 'loading' } : { status: 'unavailable' }
  )
  const [refreshing, setRefreshing] = useState(false)
  const requestRef = useRef(0)
  const accountRef = useRef<string | null>(null)
  const generationRef = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    if (!api || !signedIn) {
      setState({ status: 'unavailable' })
      return
    }
    const request = ++requestRef.current
    setRefreshing(true)
    try {
      const capabilities = await api.capabilities()
      if (!capabilities.spaces) {
        if (request === requestRef.current) {
          setState({ status: 'unavailable' })
        }
        return
      }
      const [spaces, incomingInvites] = await Promise.all([
        api.listSpaces(),
        api.listIncomingInvites()
      ])
      if (request !== requestRef.current) {
        return
      }
      setState({
        status: 'ready',
        capabilities,
        spaces: sortSpaces(spaces),
        incomingInvites: incomingInvites.filter(inviteIsOpen)
      })
    } catch (error) {
      if (request === requestRef.current) {
        setState((current) =>
          collaborationErrorCode(error) === 'UNAVAILABLE'
            ? { status: 'unavailable' }
            : current.status === 'ready'
              ? current
              : { status: 'error', error }
        )
      }
    } finally {
      if (request === requestRef.current) {
        setRefreshing(false)
      }
    }
  }, [api, signedIn])

  useEffect(() => {
    void refresh()
  }, [refresh, refreshSignal])

  useEffect(() => {
    onRefreshingChange?.(refreshing)
  }, [onRefreshingChange, refreshing])

  useEffect(() => {
    if (!api || !signedIn) {
      return
    }
    return api.onChanged((change) => {
      if (accountRef.current !== null && accountRef.current !== change.accountId) {
        // Another account signed in: nothing from the previous one may stay on screen.
        generationRef.current = 0
        requestRef.current += 1
        setState({ status: 'loading' })
      }
      accountRef.current = change.accountId
      if (change.generation <= generationRef.current) {
        return
      }
      generationRef.current = change.generation
      if (change.collections.some((name) => LIST_COLLECTIONS.has(name))) {
        void refresh()
      }
    })
  }, [api, refresh, signedIn])

  const acceptInvite = useCallback((inviteId: string, space: SpaceSummary): void => {
    setState((current) =>
      current.status === 'ready'
        ? {
            ...current,
            spaces: sortSpaces([
              space,
              ...current.spaces.filter((entry) => entry.spaceId !== space.spaceId)
            ]),
            incomingInvites: current.incomingInvites.filter((entry) => entry.inviteId !== inviteId)
          }
        : current
    )
  }, [])

  return { state, refreshing, refresh, acceptInvite }
}
