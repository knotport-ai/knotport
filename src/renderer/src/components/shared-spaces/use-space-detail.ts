import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BotOutputProposal,
  CollaborationActivity,
  CollaborationCapabilities,
  CollaborationDocument,
  SharedSpacesApi,
  SpaceFile,
  SpaceInvite,
  SpaceMember,
  SpaceSummary
} from './shared-spaces-model'
import { canManageMembers } from './shared-spaces-model'
import { collaborationErrorCode } from './shared-spaces-errors'

export type SpaceDetail = {
  space: SpaceSummary
  members: readonly SpaceMember[]
  /** Owner only; others never load the invite list. */
  invites: readonly SpaceInvite[]
  files: readonly SpaceFile[]
  documents: readonly CollaborationDocument[]
  activity: readonly CollaborationActivity[]
  botOutputs: readonly BotOutputProposal[]
}

export type SpaceDetailState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown; notFound: boolean }
  | { status: 'ready'; detail: SpaceDetail }

export type SpaceDetailPart =
  | 'space'
  | 'members'
  | 'invites'
  | 'files'
  | 'documents'
  | 'activity'
  | 'botOutputs'
type Part = SpaceDetailPart

const PARTS_BY_COLLECTION: Record<string, readonly Part[]> = {
  spaces: ['space', 'members', 'invites'],
  invitations: ['invites', 'members'],
  files: ['files', 'activity'],
  documents: ['documents', 'activity'],
  activity: ['activity'],
  botOutputs: ['botOutputs', 'files', 'activity']
}

const ALL_PARTS: readonly Part[] = [
  'space',
  'members',
  'invites',
  'files',
  'documents',
  'activity',
  'botOutputs'
]

function isNotFound(error: unknown): boolean {
  return collaborationErrorCode(error) === 'NOT_FOUND'
}

export function useSpaceDetail(
  api: SharedSpacesApi | null,
  capabilities: CollaborationCapabilities | null,
  initial: SpaceSummary | null,
  signal: { generation: number; collections: readonly string[] }
): { state: SpaceDetailState; reload: (parts?: readonly Part[]) => Promise<void> } {
  const spaceId = initial?.spaceId ?? null
  const [state, setState] = useState<SpaceDetailState>(() =>
    initial
      ? {
          status: 'ready',
          detail: {
            space: initial,
            members: [],
            invites: [],
            files: [],
            documents: [],
            activity: [],
            botOutputs: []
          }
        }
      : { status: 'loading' }
  )
  const requestRef = useRef(0)
  const initialRef = useRef(initial)
  initialRef.current = initial
  // A list refresh hands a new capabilities object; it must not reset or refetch the open space.
  const capabilitiesRef = useRef(capabilities)
  capabilitiesRef.current = capabilities

  const load = useCallback(
    async (parts: readonly Part[] = ALL_PARTS): Promise<void> => {
      if (!api || !spaceId) {
        return
      }
      const request = ++requestRef.current
      const want = new Set(parts)
      const capabilities = capabilitiesRef.current
      const ownerView = initialRef.current ? canManageMembers(initialRef.current) : false
      try {
        // Only the space itself is required; a list that fails keeps what was shown before.
        const optional = <T>(pending: Promise<T> | null): Promise<T | null> =>
          pending ? pending.catch(() => null) : Promise.resolve(null)
        const [space, members, invites, files, documents, activity, botOutputs] = await Promise.all(
          [
            want.has('space') ? api.getSpace(spaceId) : null,
            optional(want.has('members') ? api.listMembers(spaceId) : null),
            optional(want.has('invites') && ownerView ? api.listInvites(spaceId) : null),
            optional(
              want.has('files') && capabilities?.files !== false ? api.listFiles(spaceId) : null
            ),
            optional(
              want.has('documents') && capabilities?.documents ? api.listDocuments(spaceId) : null
            ),
            optional(
              want.has('activity') && capabilities?.activity !== false
                ? api.listActivity(spaceId)
                : null
            ),
            optional(want.has('botOutputs') ? api.listBotOutputs(spaceId) : null)
          ]
        )
        if (request !== requestRef.current) {
          return
        }
        setState((current) => {
          const known = space ?? initialRef.current
          const base: SpaceDetail | null =
            current.status === 'ready' && current.detail.space.spaceId === spaceId
              ? current.detail
              : known
                ? {
                    space: known,
                    members: [],
                    invites: [],
                    files: [],
                    documents: [],
                    activity: [],
                    botOutputs: []
                  }
                : null
          if (!base) {
            return current
          }
          return {
            status: 'ready',
            detail: {
              space: space ?? base.space,
              members: members ?? base.members,
              invites: invites ?? base.invites,
              files: files ?? base.files,
              documents: documents ?? base.documents,
              activity: activity ?? base.activity,
              botOutputs: botOutputs ?? base.botOutputs
            }
          }
        })
      } catch (error) {
        if (request !== requestRef.current) {
          return
        }
        const notFound = isNotFound(error)
        setState((current) =>
          current.status === 'ready' && !notFound ? current : { status: 'error', error, notFound }
        )
      }
    },
    [api, spaceId]
  )

  // Change hints arrive in bursts (one per write); fold them into one reload.
  const pendingPartsRef = useRef(new Set<Part>())
  const flushRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const schedule = useCallback(
    (parts: readonly Part[]): void => {
      for (const part of parts) {
        pendingPartsRef.current.add(part)
      }
      if (flushRef.current) {
        return
      }
      flushRef.current = setTimeout(() => {
        flushRef.current = null
        const next = [...pendingPartsRef.current]
        pendingPartsRef.current.clear()
        void load(next)
      }, 150)
    },
    [load]
  )

  useEffect(
    () => () => {
      if (flushRef.current) {
        clearTimeout(flushRef.current)
        flushRef.current = null
      }
      pendingPartsRef.current.clear()
    },
    [spaceId]
  )

  useEffect(() => {
    if (!spaceId) {
      return
    }
    const seed = initialRef.current
    setState(
      seed
        ? {
            status: 'ready',
            detail: {
              space: seed,
              members: [],
              invites: [],
              files: [],
              documents: [],
              activity: [],
              botOutputs: []
            }
          }
        : { status: 'loading' }
    )
    void load()
  }, [load, spaceId])

  useEffect(() => {
    if (signal.generation === 0) {
      return
    }
    const parts = new Set<Part>()
    for (const name of signal.collections) {
      for (const part of PARTS_BY_COLLECTION[name] ?? []) {
        parts.add(part)
      }
    }
    if (parts.size > 0) {
      schedule([...parts])
    }
  }, [schedule, signal])

  return { state, reload: load }
}
