import { ComposerHolidayDecoration } from '../holiday/ComposerHolidayDecoration'
import { ComposerFloatLine, ComposerMenuPresence } from './composer-float-slot'
import type { ReactNode, Ref } from 'react'
import { cn } from '@/lib/class-names'

export function NativeChatComposerColumn({
  docked = true,
  launch = false,
  children
}: {
  docked?: boolean
  launch?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    // The column's open menus take the space over the card, so a floating pill yields to them.
    <ComposerMenuPresence>
      <div
        data-composer-field={launch ? undefined : ''}
        className={cn(!launch && '@container/composer-field shrink-0', docked && 'bg-chat-pane')}
      >
        <div className={docked ? 'native-chat-composer-gutter pt-2 pb-4' : undefined}>
          <div
            // Isolated, so the holiday snow under the card can fall behind the context row's text.
            className={cn(
              'relative isolate w-full',
              docked && 'mx-auto max-w-(--chat-content-max-width)'
            )}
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
      {popover !== undefined && <div data-composer-popover-slot="">{popover}</div>}
      <div
        ref={ref}
        data-native-chat-dock-pinned={launch ? undefined : ''}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'group/composer border',
          editing
            ? 'rounded-xl p-1.5'
            : launch
              ? 'rounded-[22px] p-1.5'
              : 'rounded-[22px] pt-[11px] pr-3 pb-[9px] pl-[15px]',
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
      {docked && <ComposerHolidayDecoration />}
    </>
  )
}
