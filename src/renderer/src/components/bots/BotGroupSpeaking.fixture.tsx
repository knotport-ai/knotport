// When a group's agents speak: the room's title-row control, a member's own setting in Manage
// members, and a muted member in the composer's `@` list.
import { useMemo } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { rankNativeChatRoomMembers } from '../../../../shared/native-chat/input/native-chat-room-mentions'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { NativeChatMessageList } from '../native-chat/NativeChatMessageList'
import { NativeChatMentionMenu } from '../native-chat/composer/pickers/NativeChatAutocompleteMenus'
import { NativeChatRoomContext } from '../native-chat/native-chat-room-context'
import type { NativeChatLiveSession } from '../native-chat/session/terminal/read/native-chat-live-session-contract'
import { BotGroupMembersDialog } from './BotGroupMembersDialog'
import { BotGroupRoomTitleRow } from './BotGroupRoomTitleRow'
import { useBotGroupComposerRoom } from './use-bot-group-composer-room'

function bot(id: string, name: string): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `${id}-home`,
    createdAt: 1,
    updatedAt: 1
  }
}

const BOTS = [bot('scout', 'Scout'), bot('notes', 'Release notes'), bot('builds', 'Nightly builds')]
const PURPOSES: Record<string, string> = {
  scout: 'Looks into bugs and reports what it finds',
  notes: 'Drafts release notes from merged pull requests',
  builds: 'Runs the nightly build and reports failures'
}

/** Agents speak when mentioned; Release notes joins in, and Nightly builds is muted here. */
const CREW: BotGroup = {
  id: 'crew',
  name: 'Release crew',
  hostId: 'local',
  revision: 4,
  folder: 'release-crew',
  folderWorkspaceId: 'fw-crew',
  createdAt: 1,
  members: BOTS.map((each) => ({ botId: each.id, sessionId: `bot-group-member-${each.id}` })),
  speaking: 'when_mentioned',
  memberSpeaking: { notes: 'join_in', builds: 'muted' }
}

const ROOM: NativeChatLiveSession = {
  agent: 'claude',
  sessionId: 'bot-group:crew',
  status: 'ready',
  readPhase: 'ready',
  messages: [
    {
      id: 'post',
      role: 'user',
      source: 'transcript',
      timestamp: null,
      blocks: [{ type: 'text', text: '@Scout the export button is gone on the settings page.' }]
    },
    {
      id: 'reply',
      role: 'assistant',
      source: 'transcript',
      timestamp: null,
      blocks: [{ type: 'text', text: 'Found it: the button is hidden behind a feature flag.' }]
    }
  ],
  hasMore: false,
  loadingEarlier: false,
  olderHistoryGeneration: 0,
  loadEarlier: async () => 'applied'
}

function openTrigger(label: string): () => Promise<void> {
  return async () => {
    document
      .querySelector<HTMLElement>(`[aria-label^="${label}"]`)
      ?.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
      )
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
}

function roomTitle(open: boolean) {
  return defineFixture({
    width: 640,
    setup: () => stubBots(BOTS, PURPOSES),
    render: () => (
      <div className="native-chat-appearance relative flex h-[340px] flex-col bg-chat-pane pt-6">
        <BotGroupRoomTitleRow room={CREW} group={CREW} onChange={() => {}} />
        <NativeChatMessageList session={ROOM} isWorking={false} expandSignal={false} />
      </div>
    ),
    interact: open ? openTrigger('Agents speak') : undefined
  })
}

function members(openRow?: string) {
  return defineFixture({
    width: 560,
    setup: () => stubBots(BOTS, PURPOSES),
    render: () => (
      <ConfirmationDialogProvider>
        <BotGroupMembersDialog group={CREW} onClose={() => {}} />
      </ConfirmationDialogProvider>
    ),
    interact: openRow ? openTrigger(`When ${openRow} speaks`) : undefined
  })
}

/** The composer's `@` list as the room builds it, with every member shown. */
function MentionList(): React.JSX.Element {
  const { room } = useBotGroupComposerRoom('bot-group:crew', CREW, BOTS)
  const ranked = useMemo(() => {
    const mentions = room?.mentions ?? []
    const { matches, recentCount } = rankNativeChatRoomMembers(mentions, '', [])
    return {
      rows: matches.filter((match) => !match.unavailable).map((match) => match.value),
      room: {
        replies: null,
        mentions,
        withFiles: false,
        unavailable: matches.filter((match) => match.unavailable).map((match) => match.value),
        matches,
        recentCount,
        query: ''
      }
    }
  }, [room])
  return (
    <div className="native-chat-appearance bg-background px-4 pb-4" style={{ paddingTop: 220 }}>
      <NativeChatRoomContext.Provider value={ranked.room}>
        <div className="relative">
          <NativeChatMentionMenu
            mention={{ files: ranked.rows, loading: false, failed: false }}
            activeIndex={0}
            listboxId="mentions"
            onChoose={() => {}}
            onHover={() => {}}
          />
          <div className="h-16 rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground">
            @
          </div>
        </div>
      </NativeChatRoomContext.Provider>
    </div>
  )
}

/** The room's title row: agents speak when mentioned. */
export const titleRow = roomTitle(false)
/** Its menu: the three modes, and how many members have their own setting. */
export const titleRowOpen = roomTitle(true)
/** Manage members: Release notes joins in, Nightly builds is muted, Scout follows the room. */
export const memberExceptions = members()
/** A member's choices: the room's setting, or one of the three. */
export const memberExceptionOpen = members('Scout')
/** The `@` list: Nightly builds is listed, dimmed, as Muted here. */
export const mentionMuted = defineFixture({
  width: 420,
  setup: () => stubBots(BOTS, PURPOSES),
  render: () => <MentionList />
})
