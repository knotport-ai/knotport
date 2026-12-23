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

/** The chat whose shelf is open. Its backing row shares its ID and may not exist yet. */
export type SpaceConversation = {
  conversationId: string
  kind: 'group' | 'direct'
  title: string
}

export type SpaceDetailState =
  | { status: 'loading' }
  /** `documents` are the copies this device may still open. */
  | { status: 'error'; error: unknown; documents: readonly CollaborationDocument[] }
  /** Not `provisioned`: nothing was shared yet, so there is no row to read, only one to create. */
  | { status: 'ready'; detail: SpaceDetail; provisioned: boolean }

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
  documents: ['documents'],
  activity: ['activity', 'documents'],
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

/** Change hints arrive in bursts (one per write); fold them into one reload. */
const RELOAD_DELAY_MS = 150
/** Typing in a doc announces `documents` alone, many times a minute, and changes no row here. */
const DOCUMENT_TEXT_RELOAD_DELAY_MS = 5_000

/** What an unused chat offers its members before its first doc or file creates the backing row. */
function unusedSpace({ conversationId, kind, title }: SpaceConversation): SpaceSummary {
  return {
    spaceId: conversationId,
    conversationId,
    groupId: kind === 'group' ? conversationId : null,
    kind,
    listed: false,
    title,
    description: null,
    role: 'member',
    permissions: {
      view: true,
      comment: true,
      edit: true,
      publish: true,
      run: false,
      manage: false
    },
    version: 1,
    archivedAt: null,
    updatedAt: new Date(0).toISOString()
  }
}

function emptyDetail(space: SpaceSummary): SpaceDetail {
  return {
    space,
    members: [],
    invites: [],
    files: [],
    documents: [],
    activity: [],
    botOutputs: []
  }
}

export function useSpaceDetail(
  api: SharedSpacesApi | null,
  capabilities: CollaborationCapabilities | null,
  conversation: SpaceConversation | null,
  accountId: string | null
): { state: SpaceDetailState; reload: (parts?: readonly Part[]) => Promise<void> } {
  const spaceId = conversation?.conversationId ?? null
  const [state, setState] = useState<SpaceDetailState>({ status: 'loading' })
  const requestRef = useRef(0)
  /** Parts asked for and not answered yet, so a load that overtakes another also covers its parts. */
  const unanswered = useRef(new Set<Part>())
  const stateRef = useRef(state)
  const latest = useRef({ conversation, capabilities })
  latest.current = { conversation, capabilities }

  const commit = useCallback((next: SpaceDetailState): void => {
    stateRef.current = next
    setState(next)
  }, [])

  const load = useCallback(
    async (requested: readonly Part[] = ALL_PARTS): Promise<void> => {
      if (!api || !spaceId) {
        return
      }
      const request = ++requestRef.current
      const current = (): boolean => request === requestRef.current
      const before = stateRef.current
      const known = before.status === 'ready' && before.provisioned ? before.detail : null
      for (const part of known ? requested : ALL_PARTS) {
        unanswered.current.add(part)
      }
      const want = new Set(unanswered.current)
      const { capabilities } = latest.current
      try {
        const space = !known || want.has('space') ? await api.getSpace(spaceId) : known.space
        if (!current()) {
          return
        }
        // Only the row itself is required; a list that fails keeps what was shown before.
        const read = async <T>(
          part: Part,
          allowed: boolean | undefined,
          pending: () => Promise<T>,
          previous: T | undefined
        ): Promise<T | undefined> =>
          want.has(part) && allowed ? pending().catch(() => previous) : previous
        const [members, invites, files, documents, activity, botOutputs] = await Promise.all([
          read('members', true, () => api.listMembers(spaceId), known?.members),
          read('invites', canManageMembers(space), () => api.listInvites(spaceId), known?.invites),
          read('files', capabilities?.files, () => api.listFiles(spaceId), known?.files),
          read(
            'documents',
            capabilities?.documents,
            () => api.listDocuments(spaceId),
            known?.documents
          ),
          read(
            'activity',
            capabilities?.activity,
            () => api.listActivity(spaceId),
            known?.activity
          ),
          read('botOutputs', true, () => api.listBotOutputs(spaceId), known?.botOutputs)
        ])
        if (!current()) {
          return
        }
        for (const part of want) {
          unanswered.current.delete(part)
        }
        const empty = emptyDetail(space)
        commit({
          status: 'ready',
          provisioned: true,
          detail: {
            space,
            members: members ?? empty.members,
            invites: invites ?? empty.invites,
            files: files ?? empty.files,
            documents: documents ?? empty.documents,
            activity: activity ?? empty.activity,
            botOutputs: botOutputs ?? empty.botOutputs
          }
        })
      } catch (error) {
        if (!current()) {
          return
        }
        const { conversation } = latest.current
        if (collaborationErrorCode(error) === 'NOT_FOUND' && conversation) {
          commit({
            status: 'ready',
            provisioned: false,
            detail: emptyDetail(unusedSpace(conversation))
          })
          return
        }
        if (known) {
          return
        }
        const documents = await api.listCachedDocuments(spaceId).catch(() => [])
        if (current()) {
          commit({ status: 'error', error, documents })
        }
      }
    },
    [api, commit, spaceId]
  )

  const pending = useRef<{
    parts: Set<Part>
    at: number
    timer: ReturnType<typeof setTimeout> | undefined
  }>({ parts: new Set(), at: 0, timer: undefined })
  const schedule = useCallback(
    (parts: readonly Part[], delay: number): void => {
      const queue = pending.current
      for (const part of parts) {
        queue.parts.add(part)
      }
      const at = Date.now() + delay
      if (queue.timer !== undefined && queue.at <= at) {
        return
      }
      clearTimeout(queue.timer)
      queue.at = at
      queue.timer = setTimeout(() => {
        const next = [...queue.parts]
        queue.parts.clear()
        queue.timer = undefined
        void load(next)
      }, delay)
    },
    [load]
  )

  useEffect(() => {
    const queue = pending.current
    unanswered.current.clear()
    commit({ status: 'loading' })
    void load()
    return () => {
      requestRef.current += 1
      clearTimeout(queue.timer)
      queue.timer = undefined
      queue.parts.clear()
    }
  }, [commit, load, capabilities?.files, capabilities?.documents, capabilities?.activity])

  useEffect(() => {
    if (!api || !spaceId) {
      return
    }
    return api.onChanged((change) => {
      if (change.accountId !== accountId) {
        return
      }
      const parts = new Set(change.collections.flatMap((name) => PARTS_BY_COLLECTION[name] ?? []))
      if (parts.size > 0) {
        const textOnly = change.collections.every((name) => name === 'documents')
        schedule([...parts], textOnly ? DOCUMENT_TEXT_RELOAD_DELAY_MS : RELOAD_DELAY_MS)
      }
    })
  }, [accountId, api, schedule, spaceId])

  return { state, reload: load }
}
