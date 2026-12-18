// A bot chat row's fold and paging controls, the same in the sidebar and the Activity panel.
import { Fragment, useMemo, useRef } from 'react'
import { ChevronDown } from 'lucide-react'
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

/** One step of the bot tree: a nested level's icon sits 24px right of its parent's, the step a chat's
 *  task rows already take under it, so folder, chat and task icons stand on one even staircase. */
export const BOT_TREE_STEP_CLASS = 'pl-6'

/** Hides what a row's ⋯ replaces, on exactly the hover, focus and open that show the ⋯. The ⋯ and
 *  the hidden text sit in one `group/chat-end`. */
export const MENU_TAKES_PLACE =
  'group-hover/bot-chat:invisible group-has-[[data-chat-menu]:focus-within]/chat-end:invisible group-has-[[data-state=open]]/chat-end:invisible'

const END_TEXT = 'min-w-0 truncate text-3xs whitespace-nowrap text-muted-foreground tabular-nums'

/** The row's right edge: its time or fold summary, which the row's ⋯ takes the place of on hover,
 *  then the fold chevron, shown while folded or unfolded. A row with nothing to fold keeps the
 *  chevron's column empty, so every row's time, dot and ⋯ line up in one column (folder rows
 *  included). Rows using it carry `group/bot-chat`. */
export function BotChatRowEnd({
  text,
  active = false,
  fold,
  menu,
  className
}: {
  text: React.ReactNode
  active?: boolean
  /** Null for a chat with nothing under it. */
  fold: { open: boolean; name: string; onToggle: (control: HTMLElement) => void } | null
  /** Null for a row with no menu, whose text then stays on hover. */
  menu: React.ReactNode
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span
      className={cn(
        'group/chat-end relative flex min-w-0 shrink-0 items-center justify-end gap-1',
        className
      )}
    >
      <span
        className={cn(
          'flex min-w-6 max-w-full items-center justify-end gap-1.5',
          menu && MENU_TAKES_PLACE
        )}
      >
        {text ? <span className={END_TEXT}>{text}</span> : null}
        {active ? <SidebarActiveDot className="mr-0.5" /> : null}
      </span>
      <span className="absolute top-1/2 right-5 -translate-y-1/2">{menu}</span>
      {fold ? (
        <button
          type="button"
          aria-expanded={fold.open}
          aria-label={
            fold.open
              ? t('bots.chats.fold', 'Fold {{name}}', { name: fold.name })
              : t('bots.chats.unfold', 'Unfold {{name}}', { name: fold.name })
          }
          // Positioned, so it sits over a row's own full-size button.
          className={cn('relative size-4', FOLD_TOGGLE_CLASS)}
          onClick={(event) => {
            event.stopPropagation()
            fold.onToggle(event.currentTarget)
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <ChevronDown className={cn('size-3.5', !fold.open && '-rotate-90')} />
        </button>
      ) : (
        <span aria-hidden="true" className="size-4 shrink-0" />
      )}
    </span>
  )
}

/** A list's paging, all in one spot on the left: "Show N more · Show fewer". */
export function BotChatPaging({
  more,
  onFewer,
  fixed = false,
  className,
  contextLabel
}: {
  more: readonly { label: string; onClick: () => void }[]
  /** Set once a step is open. */
  onFewer: (() => void) | null
  /** A single anchored disclosure. Its additional rows animate below the control. */
  fixed?: boolean
  className?: string
  contextLabel?: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const primary = useRef<HTMLButtonElement>(null)
  const links = onFewer
    ? [...more, { label: t('bots.chats.showFewer', 'Show fewer'), onClick: onFewer }]
    : more
  if (links.length === 0) {
    return null
  }
  return (
    <div
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-1 text-2xs text-muted-foreground',
        className
      )}
    >
      {links.map((link, index) => (
        <Fragment key={fixed && index === 0 ? 'disclosure' : link.label}>
          {index > 0 ? <span aria-hidden>·</span> : null}
          <button
            type="button"
            ref={fixed && index === 0 ? primary : undefined}
            aria-label={contextLabel ? `${link.label} · ${contextLabel}` : undefined}
            aria-expanded={fixed && index === 0 ? Boolean(onFewer) : undefined}
            className={cn(
              'cursor-pointer rounded-sm whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
              fixed && links.length === 1 && 'flex-1 text-left'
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
}
