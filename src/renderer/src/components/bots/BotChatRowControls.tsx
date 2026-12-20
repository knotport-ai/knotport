// A bot chat row's fold and paging controls, the same in the sidebar and the Activity panel.
import { Fragment, useMemo, useRef } from 'react'
import { ChevronDown, Pin } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { flashChatPaneRim } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { SidebarActiveDot } from '@/components/sidebar/SidebarActiveDot'
import { animateBotDisclosure } from '@/components/sidebar/sidebar-disclosure-motion'
import {
  BOT_SIDEBAR_ROW_GAP_CLASS,
  BOT_SIDEBAR_ROW_INSET_CLASS,
  BOT_SIDEBAR_STATUS_SLOT_CLASS
} from './bot-sidebar-row-layout'

/** Whether a chat's tab is the one in front, its fold toggle, and a flash of its pane for a press
 *  on the row of the chat already in front, for a row whose list reads its fold. */
export function useBotChatPress(
  bot: Pick<Bot, 'hostId' | 'id' | 'folderWorkspaceId'>,
  chatId: string,
  liveSessionId?: string
): {
  active: boolean
  toggle: (open: boolean) => void
  highlight: () => void
} {
  const homeKey = useMemo(() => folderWorkspaceKey(bot.folderWorkspaceId), [bot.folderWorkspaceId])
  const setBotChatFold = useAppStore((s) => s.setBotChatFold)
  const active = useAppStore((s) => {
    const activeKey = s.activeWorkspaceKey ?? s.activeWorktreeId
    if (!activeKey || physicalWorkspaceOf(activeKey) !== homeKey) {
      return false
    }
    const tab = selectFrontTab(s)
    return (
      tab?.contentType === 'agent-session' &&
      (!tab.executionHostId || tab.executionHostId === bot.hostId) &&
      (tab.entityId === chatId || tab.entityId === liveSessionId)
    )
  })
  return {
    active,
    toggle: (open) => setBotChatFold(bot.hostId, bot.id, chatId, open ? 'folded' : 'open'),
    highlight: () => {
      const tab = selectFrontTab(useAppStore.getState())
      if (
        active &&
        tab?.contentType === 'agent-session' &&
        (tab.entityId === chatId || tab.entityId === liveSessionId)
      ) {
        flashChatPaneRim(tab.id)
      }
    }
  }
}

/** A fold chevron's square, shared by chat rows and bot rows so their toggles match. */
export const FOLD_TOGGLE_CLASS =
  'flex shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50'

/** One step of the bot sidebar tree: every tree row uses `pl-1` (4px) + `size-3` (12px) icon +
 *  `gap-1.5` (6px), so stepping in by `pl-4.5` (18px, matching `SIDEBAR_TREE_INDENT`) lands each
 *  nested row's leading icon flush with its parent row's label left edge. */
export const BOT_TREE_STEP_CLASS = 'pl-4.5'

/** Shared by folder chevrons, chat toggles and the empty space on leaf chats. */
export const BOT_TREE_DISCLOSURE_CLASS = 'ml-1 flex size-4 shrink-0 items-center justify-center'

/** Hides what a row's ⋯ replaces, on exactly the hover, focus and open that show the ⋯. The ⋯ and
 *  the hidden text sit in one `group/chat-end`. */
export const MENU_TAKES_PLACE =
  'group-hover/bot-chat:invisible group-has-[[data-chat-menu]:focus-within]/chat-end:invisible group-has-[[data-state=open]]/chat-end:invisible'

/** Collapses the idle timestamp/dot cluster to zero width when hover actions take its place. */
const IDLE_TRAIL_SWAP =
  'group-hover/bot-chat:w-0 group-hover/bot-chat:overflow-hidden group-hover/bot-chat:opacity-0 group-has-[[data-chat-actions]:focus-within]/chat-end:w-0 group-has-[[data-chat-actions]:focus-within]/chat-end:overflow-hidden group-has-[[data-chat-actions]:focus-within]/chat-end:opacity-0 group-has-[[data-state=open]]/chat-end:w-0 group-has-[[data-state=open]]/chat-end:overflow-hidden group-has-[[data-state=open]]/chat-end:opacity-0'

/** Collapses hover-only actions (Pin / ⋯) to zero width while idle so titles use the full row width. */
const HOVER_ACTIONS_SWAP =
  'inline-flex items-center gap-0.5 w-0 overflow-hidden opacity-0 pointer-events-none group-hover/bot-chat:w-auto group-hover/bot-chat:overflow-visible group-hover/bot-chat:opacity-100 group-hover/bot-chat:pointer-events-auto focus-within:w-auto focus-within:overflow-visible focus-within:opacity-100 focus-within:pointer-events-auto has-[[data-state=open]]:w-auto has-[[data-state=open]]:overflow-visible has-[[data-state=open]]:opacity-100 has-[[data-state=open]]:pointer-events-auto'

const END_TEXT = 'min-w-0 truncate text-3xs whitespace-nowrap text-muted-foreground tabular-nums'

/** Time and status share a column with the folders, swapping in place for hover actions (Pin / ⋯).
 *  Leaf rows keep the same disclosure space without adding a button. */
export function BotChatRowEnd({
  text,
  status,
  active = false,
  pinned = false,
  fold,
  pin,
  menu,
  className
}: {
  text: string | null
  status?: React.ReactNode
  active?: boolean
  pinned?: boolean
  /** Null for a chat with nothing under it. */
  fold: { open: boolean; name: string; onToggle: (control: HTMLElement) => void } | null
  /** Optional Pin control rendered inside the hover-action cluster. */
  pin?: React.ReactNode
  /** Null for a row with no menu, whose text then stays on hover. */
  menu: React.ReactNode
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const hasActions = Boolean(pin || menu)
  return (
    <span
      className={cn(
        'group/chat-end relative ml-0.5 flex min-w-0 shrink-0 items-center justify-end',
        className
      )}
    >
      <span
        data-chat-trailing=""
        className={cn('flex min-w-0 items-center justify-end gap-1', hasActions && IDLE_TRAIL_SWAP)}
      >
        {pinned ? (
          <Pin aria-hidden="true" className="size-3 shrink-0 fill-current text-muted-foreground" />
        ) : null}
        {status ?? (text ? <span className={END_TEXT}>{text}</span> : null)}
        {active ? <SidebarActiveDot /> : null}
      </span>
      {hasActions ? (
        <span data-chat-actions="" className={HOVER_ACTIONS_SWAP}>
          {pin}
          {menu}
        </span>
      ) : null}
      {fold ? (
        <button
          type="button"
          data-bot-tree-disclosure=""
          aria-expanded={fold.open}
          aria-label={
            fold.open
              ? t('bots.chats.fold', 'Fold {{name}}', { name: fold.name })
              : t('bots.chats.unfold', 'Unfold {{name}}', { name: fold.name })
          }
          // Positioned, so it sits over a row's own full-size button.
          className={cn('relative', BOT_TREE_DISCLOSURE_CLASS, FOLD_TOGGLE_CLASS)}
          onClick={(event) => {
            event.stopPropagation()
            fold.onToggle(event.currentTarget)
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <ChevronDown className={cn('size-3.5', !fold.open && '-rotate-90')} />
        </button>
      ) : (
        <span
          aria-hidden="true"
          data-bot-tree-disclosure=""
          className={BOT_TREE_DISCLOSURE_CLASS}
        />
      )}
    </span>
  )
}

/** A list's paging, with room for both controls on intermediate pages. */
export function BotChatPaging({
  more,
  onFewer,
  fixed = false,
  sidebar = false,
  className
}: {
  more: readonly { label: string; onClick: () => void }[]
  /** Set once a step is open. */
  onFewer: (() => void) | null
  /** Retain the primary button and its focus while its adjacent rows animate. */
  fixed?: boolean
  sidebar?: boolean
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const primary = useRef<HTMLButtonElement>(null)
  const links = onFewer
    ? [...more, { label: t('bots.chats.showFewer', 'Show fewer'), onClick: onFewer }]
    : more
  if (links.length === 0) {
    return null
  }
  const paging = (
    <div
      className={cn(
        'flex min-w-0',
        sidebar
          ? 'flex-1 flex-col items-start'
          : 'flex-wrap items-center gap-x-1 text-2xs text-muted-foreground',
        !sidebar && className
      )}
    >
      {links.map((link, index) => (
        <Fragment key={fixed && index === 0 ? 'disclosure' : link.label}>
          {!sidebar && index > 0 ? <span aria-hidden>·</span> : null}
          <button
            type="button"
            ref={fixed && index === 0 ? primary : undefined}
            aria-expanded={fixed && index === 0 ? Boolean(onFewer) : undefined}
            className={cn(
              'cursor-pointer rounded-sm whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
              fixed && links.length === 1 && (sidebar ? 'w-full text-left' : 'flex-1 text-left')
            )}
            onClick={(event) => {
              if (!fixed) {
                animateBotDisclosure(event.currentTarget, link.onClick)
                return
              }
              // With another page available, the secondary "Show fewer" disappears on collapse.
              if (index > 0 && event.currentTarget === document.activeElement) {
                primary.current?.focus({ preventScroll: true })
              }
              link.onClick()
            }}
          >
            {link.label}
          </button>
        </Fragment>
      ))}
    </div>
  )
  return sidebar ? (
    <div
      className={cn(
        'flex min-w-0 text-2xs text-muted-foreground',
        BOT_SIDEBAR_ROW_INSET_CLASS,
        BOT_SIDEBAR_ROW_GAP_CLASS,
        className
      )}
    >
      <span aria-hidden className={BOT_SIDEBAR_STATUS_SLOT_CLASS} />
      {paging}
    </div>
  ) : (
    paging
  )
}
