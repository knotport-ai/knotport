// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { UnifiedGroupRow } from './UnifiedGroupRow'

vi.mock('@/components/conversations/use-conversation-sidebar-tree', () => ({
  useConversationSidebarTree: () => ({
    originKey: 'origin',
    items: [],
    hasChildren: false,
    hasActiveVisibleChild: false,
    expanded: false,
    toggleExpanded: () => {},
    counts: { needsYou: 0, working: 0, waiting: 0, done: 0 }
  })
}))

const ME = AccountIdSchema.parse('acct_e4874ae8546e43cb89a730d57f5b614d')
const PEER = AccountIdSchema.parse('acct_5d884990581e4edf822a8bc5c99e2dfa')

const GROUP: GroupConversationView = {
  id: ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42'),
  kind: 'group',
  title: '圣诞出游计划',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [
    {
      kind: 'person',
      accountId: PEER,
      displayName: 'Lin Qiao',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: ME,
      displayName: 'Sam York',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    }
  ],
  botMembers: [],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-09T04:05:10Z'
}

afterEach(cleanup)

function renderRow(unreadCount: number): HTMLElement {
  const { container } = render(
    <TooltipProvider>
      <UnifiedGroupRow
        group={{ ...GROUP, unreadCount }}
        accountId={ME}
        localBots={[]}
        isActive={false}
        onSelect={() => {}}
        onManageMembers={() => {}}
      />
    </TooltipProvider>
  )
  return container.querySelector<HTMLElement>('[data-unified-group-row]')!
}

describe('UnifiedGroupRow', () => {
  it('draws its 28px mosaic on the shared picture column', () => {
    const row = renderRow(0)
    expect(row.className).toContain('pl-1.25')
    expect(row.querySelector('[data-testid="bot-group-mosaic"]')?.className).toContain('size-7')
    expect(row.querySelector('[data-avatar-unread-badge]')).toBeNull()
    expect(row.querySelector('.truncate')?.className).not.toContain('font-bold')
  })

  it('counts unread on the mosaic corner, capped at 99+, with no trailing pill', () => {
    const row = renderRow(105)
    const badge = row.querySelector('[data-avatar-unread-badge]')!
    expect(badge.textContent).toBe('99+')
    expect(badge.getAttribute('aria-label')).toBe('105 unread messages')
    expect(row.querySelector('[data-unread-message-pill]')).toBeNull()
    expect(row.querySelector('.truncate')?.className).toContain('font-bold')
    expect(renderRow(3).querySelector('[data-avatar-unread-badge]')?.textContent).toBe('3')
  })

  it('leaves an unread row on the plain sidebar: only the title and the corner count change', () => {
    const read = renderRow(0)
    const unread = renderRow(3)
    expect(unread.className).toBe(read.className)
    expect(unread.className).not.toMatch(/(^|\s)bg-/)
    expect(unread.style.background).toBe('')
    expect(unread.hasAttribute('data-sidebar-interactive-row')).toBe(true)
  })
})
