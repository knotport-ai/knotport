import { ComposerHolidayDecoration } from '../holiday/ComposerHolidayDecoration'
import { ComposerFloatLine, ComposerMenuPresence, ComposerPopoverSlot } from './composer-float-slot'
import type { ReactNode, Ref } from 'react'
import {
  NATIVE_CHAT_DOCK_COLUMN,
  NATIVE_CHAT_DOCK_GUTTER
} from '../../pane/dock/native-chat-dock-column'
import { cn } from '@/lib/class-names'

/** Shared vertical outer padding for docked composer columns above a context row (main chat and item pane). With the
 *  row's own height it centers that row 32px above the pane's bottom edge, on the status strip's line. */
export const COMPOSER_DOCK_VERTICAL_PADDING = 'pt-2 pb-[21px]'
/** Shared floating capsule corner radius for docked composer cards. */
export const COMPOSER_CARD_RADIUS = 'rounded-[22px]'
/** Shared M1 inner padding for docked composer cards (`11px 12px 9px 15px`). */
export const COMPOSER_CARD_PADDING = 'pt-[11px] pr-3 pb-[9px] pl-[15px]'
/** Composers with no context row (People and groups) end lower, so their tool row takes that same line. */
const COMPOSER_DOCK_ROWLESS_PADDING = 'pt-2 pb-3'
const COMPOSER_CARD_ROWLESS_PADDING = 'pt-[11px] pr-3 pb-[6px] pl-[15px]'
/** Shared single-line idle editor minimum height (24px desktop, 40px touch). */
export const COMPOSER_EDITOR_MIN_HEIGHT = 'min-h-6 pointer-coarse:min-h-10'
/** Shared editor cap: grows with its text to eight whole lines, then scrolls inside. */
export const COMPOSER_EDITOR_MAX_HEIGHT = 'max-h-[8lh]'
/** Shared toolbar row spacing below the editor inside docked composer cards. */
export const COMPOSER_TOOLBAR_ROW_OFFSET = 'mt-2 -ml-1'
/** Shared outer footer strip geometry below docked composer cards (9px gap + 22px row). */
export const COMPOSER_FOOTER_ROW_GEOMETRY =
  'mt-[9px] flex h-5.5 min-w-0 shrink-0 items-center text-2xs'

export function NativeChatComposerColumn({
  docked = true,
  launch = false,
  contextRow = true,
  children
}: {
  docked?: boolean
  launch?: boolean
  /** False where nothing sits under the card, as in People and group chats. */
  contextRow?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    // The column's open menus take the space over the card, so a floating pill yields to them.
    <ComposerMenuPresence>
      <div
        data-composer-field={launch ? undefined : ''}
        className={cn(!launch && '@container/composer-field shrink-0', docked && 'bg-chat-pane')}
      >
        <div
          className={
            docked
              ? cn(
                  NATIVE_CHAT_DOCK_GUTTER,
                  contextRow ? COMPOSER_DOCK_VERTICAL_PADDING : COMPOSER_DOCK_ROWLESS_PADDING
                )
              : undefined
          }
        >
          <div
            // Isolated, so the holiday snow under the card can fall behind the context row's text.
            className={cn('relative isolate w-full', docked && NATIVE_CHAT_DOCK_COLUMN)}
          >
            {children}
          </div>
        </div>
      </div>
    </ComposerMenuPresence>
  )
}

export function NativeChatComposerCard({
  ref,
  launch = false,
  editing = false,
  joined = false,
  glowing = false,
  contextRow = true,
  voiceActive,
  className,
  onDragOver,
  onDragLeave,
  onDrop,
  popover,
  children
}: {
  ref?: Ref<HTMLDivElement>
  launch?: boolean
  editing?: boolean
  joined?: boolean
  glowing?: boolean
  /** False where nothing sits under the card; its tool row then carries the holiday switch. */
  contextRow?: boolean
  voiceActive?: boolean
  className?: string
  onDragOver?: React.DragEventHandler<HTMLDivElement>
  onDragLeave?: React.DragEventHandler<HTMLDivElement>
  onDrop?: React.DragEventHandler<HTMLDivElement>
  /** In-flow menus and prompts anchored on the card (People and Group `@` lists), drawn right
   *  above it at their native gap. */
  popover?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const docked = !launch && !editing
  return (
    <>
      {docked && !joined && <ComposerFloatLine />}
      {popover !== undefined && <ComposerPopoverSlot>{popover}</ComposerPopoverSlot>}
      <div
        ref={ref}
        data-native-chat-dock-pinned={launch ? undefined : ''}
        data-composer-voice-shell={voiceActive !== undefined ? '' : undefined}
        data-composer-voice-active={voiceActive ? '' : undefined}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'group/composer border',
          editing
            ? 'rounded-xl p-1.5'
            : launch
              ? `${COMPOSER_CARD_RADIUS} p-1.5`
              : `${COMPOSER_CARD_RADIUS} ${contextRow ? COMPOSER_CARD_PADDING : COMPOSER_CARD_ROWLESS_PADDING}`,
          joined && 'rounded-t-none',
          !launch && 'native-chat-composer-card',
          launch
            ? 'border-foreground/10 bg-background shadow-xs dark:bg-foreground/[0.04]'
            : 'native-chat-composer-capsule',
          '[contain:paint]',
          glowing && 'native-chat-composer-glow',
          className
        )}
      >
        {children}
      </div>
      {/* The holiday decorations hang from the card's bottom edge, clear of everything above it. */}
      {docked && <ComposerHolidayDecoration contextRow={contextRow} />}
    </>
  )
}
