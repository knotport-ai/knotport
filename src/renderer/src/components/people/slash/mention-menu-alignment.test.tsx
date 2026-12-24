// @vitest-environment happy-dom
// The `@` lists in People and group chats share the `/` palette's width, glass, row height and
// borderless highlight, so the two menus read as one system.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  BotIdSchema,
  ConversationIdSchema,
  type DirectConversationView,
  type GroupBotMemberView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { UnifiedGroupMentionPicker } from '../../bots/UnifiedGroupMentionPicker'
import { buildUnifiedGroupMentionCandidates } from '../../bots/unified-group-mentions'
import { GROUP, LIN } from '../../bots/unified-group-mention-fixtures'
import {
  PICKER_PALETTE_WIDTH,
  pickerRowClassName
} from '../../native-chat/composer/pickers/NativeChatPickerParts'
import { buildDirectMentionCandidates } from '../direct-chat-bot-mention-resolve'
import { DirectChatBotMentionPopover } from '../DirectChatBotMentionBar'

vi.mock('../use-people', () => ({
  usePeople: () => ({ snapshot: { kind: 'loading' } })
}))

afterEach(cleanup)

const ME = AccountIdSchema.parse('acct_me')
const PEER = AccountIdSchema.parse('acct_peer')

const SCOUT: GroupBotMemberView = {
  kind: 'bot',
  botId: BotIdSchema.parse('bot_scout'),
  ownerAccountId: PEER,
  invitedByAccountId: PEER,
  displayName: 'Scout',
  avatarDescriptor: {
    source: 'generated',
    style: 'gaze-3d',
    seed: 'scout',
    rendererVersion: null,
    uploadedAsset: null,
    version: 1
  },
  agentKind: 'claude',
  accessScope: 'participant_conversations',
  mentionableBy: 'members',
  speakingMode: 'conversation',
  membershipState: 'active',
  hostOnline: true,
  joinedAt: '2026-12-08T00:00:00Z',
  leftAt: null
}

const CONVERSATION: DirectConversationView = {
  id: ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000001'),
  peerAccountId: PEER,
  peerActive: true,
  botMembers: [SCOUT],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  peerDeliveredSequence: 0,
  peerReadSequence: 0,
  readOutboxSequence: 0,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-08T18:05:00Z'
}

function expectPaletteSurface(list: HTMLElement): void {
  const surface = list.parentElement!
  expect(surface.className).toContain('knotport-popover-glass')
  expect(surface.className).toContain('rounded-[14px]')
  expect(surface.style.maxWidth).toBe(`${PICKER_PALETTE_WIDTH}px`)
  expect(surface.className).not.toMatch(/(^|\s)(border|ring|shadow)(-|\s|$)/)
}

function expectPaletteRow(row: HTMLElement, selected: boolean): void {
  for (const token of pickerRowClassName({ selected, hoverTint: false }).split(' ')) {
    expect(row.classList).toContain(token)
  }
  expect(row.className).toContain('h-7.5')
  expect(row.className).not.toMatch(/(^|\s)border(-|\s|$)/)
}

describe('`@` menus match the `/` palette', () => {
  it('draws the 1:1 Bot list on the palette surface with palette rows', () => {
    const { getByTestId, container } = render(
      <DirectChatBotMentionPopover
        candidates={buildDirectMentionCandidates({
          query: '',
          ownBots: [],
          invitedBotIds: new Set(),
          conversation: CONVERSATION,
          accountId: ME,
          personName: 'Sam York'
        })}
        selectedIndex={0}
        onHoverIndex={vi.fn()}
        onSelect={vi.fn()}
      />
    )
    expectPaletteSurface(getByTestId('direct-chat-bot-mention-picker'))
    const row = container.querySelector<HTMLElement>('[data-direct-bot-option="bot_scout"]')!
    expectPaletteRow(row, true)
    expect(row.textContent).toContain('@Scout')
  })

  it('draws the group list the same way', () => {
    const candidates = buildUnifiedGroupMentionCandidates(GROUP, LIN, '')
    const { getByTestId } = render(
      <TooltipProvider>
        <UnifiedGroupMentionPicker
          candidates={candidates}
          activeIndex={0}
          localBots={[]}
          onHoverIndex={vi.fn()}
          onPick={vi.fn()}
        />
      </TooltipProvider>
    )
    const list = getByTestId('unified-group-mention-picker')
    expectPaletteSurface(list)
    const rows = list.querySelectorAll<HTMLElement>('[role="option"]')
    expect(rows.length).toBe(candidates.length)
    expectPaletteRow(rows[0]!, true)
    expectPaletteRow(rows[1]!, false)
  })
})
