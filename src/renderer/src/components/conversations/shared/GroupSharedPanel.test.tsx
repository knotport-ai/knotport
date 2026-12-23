// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CollaborationRequestError } from '@/components/shared-spaces/shared-spaces-api'
import {
  ACTIVITY,
  FILES,
  MEMBERS,
  SPACES,
  fakeApi
} from '@/components/shared-spaces/shared-spaces-fixture-data'
import type { SharedSpacesApi } from '@/components/shared-spaces/shared-spaces-model'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import { ConversationIdSchema } from '../../../../../shared/conversations/chat-view'
import type { CollaborationDocument } from '../../../../../shared/conversations/collaboration-document-wire'
import type { CollaborationChange } from '../../../../../shared/conversations/collaboration-wire'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { GroupSharedPanel, type SharedPanelMembership } from './GroupSharedPanel'

const mocks = vi.hoisted((): { api: unknown } => ({ api: null }))

vi.mock('@/components/shared-spaces/shared-spaces-api', async (load) => ({
  ...(await load<object>()),
  sharedSpacesApiFromWindow: () => mocks.api
}))
vi.mock('@/components/people/use-people', () => ({
  usePeople: () => ({ snapshot: { kind: 'loading' } })
}))
vi.mock('../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  KNOTPORT_LAYOUT_OWNER_IS_MAIN: false
}))

const accountId = AccountIdSchema.parse('acct_test_3')
const conversationId = ConversationIdSchema.parse(SPACES[0].spaceId)
const origin = { kind: 'group' as const, accountId, originId: conversationId, conversationId }
const capabilities = {
  version: 1 as const,
  spaces: true,
  files: true,
  documents: true,
  shares: true,
  activity: true
}
const member: SharedPanelMembership = { active: true, owner: false, closed: false }

const spec: CollaborationDocument = {
  spaceId: conversationId,
  documentId: '00000000-0000-4000-8000-000000000801',
  title: 'Launch spec',
  version: 1,
  audience: 'space',
  latestSequence: '0',
  format: 'markdown-v1',
  encryption: 'hosted-v1',
  createdBy: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
  permissions: { role: 'editor', manage: true, write: true, comment: true }
}

const missing = async (): Promise<never> => {
  throw new CollaborationRequestError({ code: 'NOT_FOUND', status: 404 })
}

function show(
  api: SharedSpacesApi,
  options: {
    membership?: SharedPanelMembership
    capabilities?: Partial<typeof capabilities>
    kind?: 'group' | 'direct'
  } = {}
) {
  mocks.api = api
  return render(
    <TooltipProvider>
      <GroupSharedPanel
        origin={origin}
        kind={options.kind ?? 'group'}
        title="Launch team"
        membership={options.membership ?? member}
        capabilities={{ ...capabilities, ...options.capabilities }}
      />
    </TooltipProvider>
  )
}

const button = (name: string): HTMLElement | null => screen.queryByRole('button', { name })

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    activeView: 'group-chat',
    activeGroupChat: { accountId, conversationId },
    conversationAssociatedTabsByKey: {}
  })
})

afterEach(cleanup)

describe('GroupSharedPanel', () => {
  it('starts empty and writable in a group that never shared anything, and sets up on first doc', async () => {
    const created: string[] = []
    const ensureConversation = vi.fn(async () => {
      created.push('group')
      return SPACES[0]
    })
    const createDocument = vi.fn(async (_id: string, title: string) => {
      created.push(title)
      return { ...spec, title }
    })
    show(fakeApi({ getSpace: missing, ensureConversation, createDocument }))
    fireEvent.click(await screen.findByRole('button', { name: 'New doc' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Launch spec' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(created).toEqual(['group', 'Launch spec']))
    expect(ensureConversation).toHaveBeenCalledWith(conversationId, 'group')
    await waitFor(() =>
      expect(
        useAppStore.getState().conversationAssociatedTabsByKey[conversationOriginKey(origin)]
      ).toMatchObject([{ kind: 'document', tabId: spec.documentId, title: 'Launch spec' }])
    )
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('lists docs, files with their version and author, and recent activity', async () => {
    show(fakeApi({ listDocuments: async () => [spec] }))
    expect(await screen.findByText('Launch spec')).toBeTruthy()
    expect(screen.getAllByText('QA checklist.pdf').length).toBeGreaterThan(0)
    expect(screen.getByText(/^Version 3 · Test Nora · /)).toBeTruthy()
    expect(screen.getByText('published a new file version')).toBeTruthy()
    expect(button('Show all')).toBeNull()
  })

  it('shows five rows of activity until asked for the rest', async () => {
    const items = Array.from({ length: 7 }, (_, index) => ({
      ...ACTIVITY[0],
      eventId: `00000000-0000-4000-8000-00000000090${index}`
    }))
    const { container } = show(fakeApi({ listActivity: async () => items }))
    const rows = (): number => container.querySelectorAll('[data-group-activity] li').length
    fireEvent.click(await screen.findByRole('button', { name: 'Show all' }))
    expect(rows()).toBe(7)
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(rows()).toBe(5)
  })

  it('offers a guest nothing to add', async () => {
    const permissions = {
      view: true,
      comment: false,
      edit: false,
      publish: false,
      run: false,
      manage: false
    }
    show(
      fakeApi({
        getSpace: async () => ({ ...SPACES[0], role: 'guest', permissions }),
        listDocuments: async () => [
          {
            ...spec,
            permissions: { role: 'viewer', manage: false, write: false, comment: false }
          }
        ]
      })
    )
    expect(await screen.findByText('View only')).toBeTruthy()
    expect(button('New doc')).toBeNull()
    expect(button('Add file')).toBeNull()
    expect(button('Manage access')).toBeNull()
  })

  it('marks a doc only while someone else is in it', async () => {
    const presence = {
      sessionId: '00000000-0000-4000-8000-000000000950',
      cursor: null,
      expiresAt: '2026-01-01T00:00:00.000Z'
    }
    const documentPresence = vi.fn(async () => [{ ...presence, accountId, displayName: 'Test Jo' }])
    const { container, unmount } = show(
      fakeApi({ listDocuments: async () => [spec], documentPresence })
    )
    await waitFor(() => expect(documentPresence).toHaveBeenCalled())
    await act(async () => {})
    expect(container.querySelector('.document-strip')).toBeNull()
    unmount()

    const other = AccountIdSchema.parse('acct_test_1')
    const second = show(
      fakeApi({
        listDocuments: async () => [spec],
        documentPresence: async () => [{ ...presence, accountId: other, displayName: 'Test Nora' }]
      })
    )
    expect(await screen.findByText('Test Nora is editing')).toBeTruthy()
    expect(second.container.querySelectorAll('.document-strip')).toHaveLength(1)
  })

  it('leaves out what the server does not offer', async () => {
    show(fakeApi(), { capabilities: { documents: false, activity: false } })
    expect(await screen.findByText('Files')).toBeTruthy()
    expect(screen.queryByText('Docs')).toBeNull()
    expect(screen.queryByText('Recent activity')).toBeNull()
  })

  it('clears the shelf when this person is removed', async () => {
    const api = fakeApi({ listDocuments: async () => [spec] })
    const { rerender } = show(api)
    expect(await screen.findByText('Launch spec')).toBeTruthy()
    rerender(
      <TooltipProvider>
        <GroupSharedPanel
          origin={origin}
          kind="group"
          title="Launch team"
          membership={{ ...member, active: false }}
          capabilities={capabilities}
        />
      </TooltipProvider>
    )
    expect(screen.queryByText('Launch spec')).toBeNull()
    expect(screen.getByText('You no longer have access to what is shared here.')).toBeTruthy()
  })

  it('reloads files when the group hears about a new version', async () => {
    let announce: ((change: CollaborationChange) => void) | undefined
    const listFiles = vi.fn(async () => FILES.slice(0, 1))
    show(
      fakeApi({
        listFiles,
        listMembers: async () => MEMBERS,
        onChanged: (listener) => {
          announce = listener
          return () => undefined
        }
      })
    )
    expect(await screen.findByText(/^Version 3 · /)).toBeTruthy()
    const [file] = FILES
    listFiles.mockResolvedValue([
      { ...file, latestRevision: { ...file.latestRevision, number: 4 } }
    ])
    act(() => announce?.({ accountId, generation: 1, collections: ['files'] }))
    expect(await screen.findByText(/^Version 4 · /)).toBeTruthy()
  })

  it('says who can edit before the first doc in a direct chat', async () => {
    show(fakeApi({ getSpace: missing }), { kind: 'direct' })
    fireEvent.click(await screen.findByRole('button', { name: 'New doc' }))
    expect(screen.getByText('Both people in this chat can edit the new doc.')).toBeTruthy()
  })
})
