// The phone's sidebar (`bots.chats.sidebar`) against the rows this window draws for the same chats, so a
// rule changed on either side alone fails here.
import type { ReactElement, ReactNode } from 'react'
import { isValidElement } from 'react'
import { describe, expect, it } from 'vitest'
import {
  projectBotChatSidebar,
  type BotChatSidebarInput
} from '../../../../main/bots/bot-chat-sidebar-projection'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { readBotChatArchives, withBotChatArchives } from '../../../../shared/bots/bot-chat-archive'
import { SIDEBAR_FIXTURE } from '../../../../shared/bots/bot-chat-sidebar.test-fixture'
import type { ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import {
  botOwnChatTree,
  orderBotChats,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import {
  botSidebarListedChats,
  isOrdinaryBotChat
} from '../../../../shared/bots/bot-sidebar-chat-groups'
import { buildBotSidebarTree } from '../../../../shared/bots/bot-sidebar-tree'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { botSidebarRowsBySide } from './BotSidebarNegotiations'
import { topicRows } from './BotTopicRows'

const bot = makeTestBot()

type RowProps = {
  chatId?: string
  group?: { id: string }
  expanded?: boolean
  children?: ReactNode
}
type SidebarSection = { group: string | null; chats: string[] }

const chatRow = ({ chat }: { chat: BotChatTreeChat }): ReactElement<RowProps> => (
  <Row key={chat.chatId} chatId={chat.chatId} />
)
function Row(_props: { chatId: string }): null {
  return null
}

/** What BotSidebarChats lists for the input: its views, and the ordinary chats that revive a group. */
function desktopSidebar({
  tree,
  topics,
  pinnedChatIds,
  activeSessionIds,
  now
}: BotChatSidebarInput) {
  const pins = new Set(pinnedChatIds)
  const archives = readBotChatArchives(topics)!
  const own = botOwnChatTree({ ...tree, chats: orderBotChats(tree.chats) }).chats
  const chats = withBotChatArchives(own, archives, pins)
  const inactive = {
    now,
    restored: archives.restored,
    activeSessionIds: new Set(activeSessionIds)
  }
  const { chats: views } = buildBotSidebarTree({
    chats,
    workspaces: [],
    workspaceChats: {},
    foldOf: () => undefined,
    stepsOf: () => 0,
    activeLineId: null,
    pinnedChatIds,
    includeFormerHomes: true,
    inactive
  })
  const listed = botSidebarListedChats(chats, pins, true, 'desktop', inactive)
  return {
    views: views.filter(({ chat }) => chat.formerHomeAt === undefined),
    scope: {
      chats,
      listed: new Set(listed.filter(isOrdinaryBotChat).map((chat) => chat.chatId))
    }
  }
}

function desktopTopicRows(
  input: BotChatSidebarInput,
  topics: ChatTopics
): readonly ReactElement<RowProps>[] {
  const { views, scope } = desktopSidebar(input)
  return topicRows(bot, views, chatRow, topics, [], undefined, false, () => {}, scope)
}

/** The drawn rows by heading; the rows under no heading (Home, then the others) come under 'none'. */
function sections(rows: readonly ReactElement<RowProps>[]): {
  loose: string[]
  groups: SidebarSection[]
} {
  const loose: string[] = []
  const groups: SidebarSection[] = []
  for (const { props } of rows) {
    const inner = isValidElement<RowProps>(props.children) ? props.children.props.chatId : undefined
    if (props.expanded !== undefined) {
      groups.push({ group: props.group?.id ?? null, chats: [] })
    } else if (inner !== undefined) {
      groups.at(-1)!.chats.push(inner)
    } else if (props.chatId !== undefined) {
      loose.push(props.chatId)
    }
  }
  return { loose, groups }
}

const inputs: [string, BotChatSidebarInput][] = [
  ['the owner', SIDEBAR_FIXTURE],
  ['nothing pinned or on screen', { ...SIDEBAR_FIXTURE, pinnedChatIds: [], activeSessionIds: [] }],
  [
    'pins in a group, in an archived group and on a finished run',
    { ...SIDEBAR_FIXTURE, pinnedChatIds: ['app-second', 'retired-hidden', 'sync-run-3'] }
  ]
]

describe.each(inputs)('bots.chats.sidebar for %s', (_name, input) => {
  it('groups the topic view as the desktop sidebar draws it', () => {
    const sidebar = projectBotChatSidebar(input)
    // A folded group draws no chats, so its members are read with every group open.
    const open = {
      ...input.topics,
      groups: input.topics.groups.map((group) => ({ ...group, collapsed: false }))
    }
    const drawn = sections(desktopTopicRows(input, open))
    expect(drawn.groups.length).toBeGreaterThan(3)
    expect(
      sidebar.groups.map(({ id, chats }) => ({ group: id, chats: chats.map((c) => c.chatId) }))
    ).toEqual(drawn.groups)
    expect([sidebar.home, ...sidebar.others].map((chat) => chat?.chatId)).toEqual(drawn.loose)
    const folds = desktopTopicRows(input, input.topics).flatMap(({ props }) =>
      props.expanded === undefined ? [] : [!props.expanded]
    )
    expect(sidebar.groups.map((group) => group.collapsed)).toEqual(folds)
  })

  it('keeps the time view’s order among the grouped chats and among the others', () => {
    const sidebar = projectBotChatSidebar({
      ...input,
      topics: { ...input.topics, viewMode: 'time' }
    })
    const { views } = desktopSidebar(input)
    const byId = new Map(views.map(({ chat }) => [chat.chatId, chat]))
    const drawn = sections(botSidebarRowsBySide(views, chatRow)).loose
    const ordinary = drawn.filter((chatId) => isOrdinaryBotChat(byId.get(chatId)!))
    const rest = drawn.filter((chatId) => !ordinary.includes(chatId))
    expect(sidebar.groups.flatMap(({ chats }) => chats.map((chat) => chat.chatId))).toEqual(
      ordinary
    )
    expect([sidebar.home, ...sidebar.others].map((chat) => chat?.chatId)).toEqual(rest)
  })

  it('marks the chats the desktop marks pinned', () => {
    const { home, groups, others, history } = projectBotChatSidebar(input)
    const rows = [...(home ? [home] : []), ...groups.flatMap((g) => g.chats), ...others, ...history]
    expect(rows.filter((row) => row.pinned)).toHaveLength(input.pinnedChatIds.length)
    for (const row of rows) {
      expect(row.pinned).toBe(isBotChatPinned(input.pinnedChatIds, row))
    }
  })
})
