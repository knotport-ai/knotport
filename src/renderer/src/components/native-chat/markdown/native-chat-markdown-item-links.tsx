// An agent's `[words](item:<n>)` in a chat whose home is a bot's or a group's: the words open that
// item (botItemPanel picks the panel). In any other chat they stay plain words: no item opens there.
import {
  useContext,
  type ComponentPropsWithoutRef,
  type ElementType,
  type KeyboardEvent
} from 'react'
import type { Components, ExtraProps } from 'react-markdown'
import type { CommentMarkdownExtension } from '@/components/comment-markdown/CommentMarkdown'
import {
  NativeChatTranscriptTaskLinks,
  NATIVE_CHAT_PILL_LABEL,
  NATIVE_CHAT_TASK_LINK
} from '../messages/events/native-chat-inline-chip'
import {
  BotItemLinkHomeContext,
  useResolvedBotItemLink,
  type BotItemLinkHome
} from '@/components/bots/items/bot-item-link-resolution'
import { NativeChatHeldTextSessionContext } from './native-chat-reply-reveals'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { useTranslate } from '@/i18n/use-translate'
import { BOT_ITEM_STATUSES } from '../../../../../shared/bots/bot-items'
import { botItemStatusName } from '../../../../../shared/bots/bot-item-status-name'
import { openBotItemNumber } from '@/components/bots/items/bot-item-open'
import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import { openBotHome, useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { sayBotItemNotOpened } from '@/lib/bot-link-open'
import { runBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import type { BotRef } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import { botOfHomeWorkspace } from '../../../../../shared/bots/bot-homes'
import { botItemReferenceNumber } from '../../../../../shared/bots/bot-item-references'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'

// Hast property sanitize must let through to the span renderer.
const ITEM_PROPERTY = 'dataKnotportBotItem'

type MarkdownNode = {
  type: string
  url?: string
  data?: { hName?: string; hProperties?: Record<string, string> }
  children?: MarkdownNode[]
}

function markItemLinks(node: MarkdownNode): void {
  for (const child of node.children ?? []) {
    const number = child.type === 'link' ? botItemReferenceNumber(child.url) : null
    if (number === null) {
      markItemLinks(child)
      continue
    }
    child.data = { hName: 'span', hProperties: { [ITEM_PROPERTY]: String(number) } }
  }
}

/** The bot or group whose home the chat is in, on the chat's own host; null for any other chat. */
function chatHome(
  bots: readonly Bot[],
  groups: readonly BotGroup[],
  workspaceId: string | null,
  hostId: ExecutionHostId | null
): { bot: BotRef; group: boolean } | null {
  const bot = findBotByWorkspace(bots, workspaceId, hostId ?? undefined)
  if (bot) {
    return { bot, group: false }
  }
  const onHost = hostId ? groups.filter((group) => group.hostId === hostId) : groups
  const group = botOfHomeWorkspace(onHost, workspaceId)
  return group ? { bot: group, group: true } : null
}

function openChatItem(home: BotItemLinkHome, number: number, markMissing: () => boolean): void {
  // A newer click or navigation cancels it, so a slower read can't replace the item shown.
  void runBotThreadOpen(JSON.stringify([home.bot.hostId, home.bot.id, 'item', number]), (signal) =>
    openBotItemNumber(home, number, openBotHome, { signal }).then((outcome) => {
      if (outcome === 'missing' && !markMissing()) {
        return
      }
      sayBotItemNotOpened(outcome, home.bot.hostId)
    })
  )
}

type SpanProps = ComponentPropsWithoutRef<'span'> & ExtraProps

/** Item links; `span` draws every other span (mentions, visuals). */
export function createNativeChatItemLinkExtension(
  span?: Components['span']
): Pick<CommentMarkdownExtension, 'remarkPlugins' | 'sanitizeAttributes' | 'components'> {
  const Span: ElementType = span ?? 'span'
  function ItemLink({ number, children }: { number: number; children: React.ReactNode }) {
    const t = useTranslate()
    const inTranscript = useContext(NativeChatTranscriptTaskLinks)
    const contextHome = useContext(BotItemLinkHomeContext)
    const workspaceId = useAppStore((state) => state.activeWorktreeId)
    const hostId = useAppStore((state) => state.activeWorkspaceExecutionHostId ?? null)
    const botsEnabled = useBotsEnabled()
    // Only a folder workspace can be an agent's home, so no other chat reads the lists; subscribed,
    // so a link drawn before they load becomes one when they do.
    const homes =
      !contextHome && botsEnabled && parseWorkspaceKey(workspaceId ?? '')?.type === 'folder'
    const bots = useBots(homes)
    const groups = useBotGroups(homes)
    const home = contextHome ?? chatHome(bots, groups, workspaceId, hostId)
    const sessionId = useContext(NativeChatHeldTextSessionContext)
    const {
      target: resolved,
      revalidating,
      pendingStatus,
      isCurrent,
      markMissing
    } = useResolvedBotItemLink(home, number, sessionId)
    const label = inTranscript ? (
      <span className={NATIVE_CHAT_PILL_LABEL}>{children}</span>
    ) : (
      children
    )
    const status = inTranscript
      ? BOT_ITEM_STATUSES.find((value) => value === (resolved?.status ?? pendingStatus))
      : null
    if (inTranscript && revalidating) {
      const className = `${NATIVE_CHAT_TASK_LINK} pointer-events-none`
      // A placeholder anchor keeps the glyph and label mounted but gives up
      // focus, the target, link semantics and handlers until verification.
      return status ? (
        <a className={className} ref={(node) => node?.blur()}>
          <BotItemStatusGlyph status={status} />
          {label}
        </a>
      ) : (
        <span className={className}>{label}</span>
      )
    }
    if (!home || !resolved) {
      return <>{children}</>
    }
    const crossBot = !home.group && resolved.ownerBotId !== home.bot.id
    const open = (): void => {
      if (isCurrent()) {
        openChatItem(home, number, markMissing)
      }
    }
    return (
      <a
        role="link"
        tabIndex={0}
        aria-description={status ? botItemStatusName(status, t) : undefined}
        data-cross-bot-task-link={crossBot ? resolved.ownerBotId : undefined}
        title={crossBot ? `${resolved.ownerBotName} #${resolved.number}` : undefined}
        className={
          inTranscript ? `${NATIVE_CHAT_TASK_LINK} cursor-pointer` : 'cursor-pointer underline'
        }
        onClick={open}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'Enter') {
            open()
          }
        }}
      >
        {status ? <BotItemStatusGlyph status={status} /> : null}
        {label}
      </a>
    )
  }
  function ItemLinkSpan({
    node: _node,
    'data-knotport-bot-item': item,
    ...props
  }: SpanProps & { 'data-knotport-bot-item'?: string }): React.JSX.Element {
    const number = item === undefined ? null : botItemReferenceNumber(`item:${item}`)
    return number === null ? (
      <Span {...props} />
    ) : (
      <ItemLink number={number}>{props.children}</ItemLink>
    )
  }
  return {
    remarkPlugins: [() => markItemLinks],
    sanitizeAttributes: { span: [ITEM_PROPERTY] },
    components: { span: ItemLinkSpan }
  }
}
