import { ComposerHolidayDecoration } from '../holiday/ComposerHolidayDecoration'
import {
  ComposerRoofContext,
  ComposerRoofHostContext,
  useComposerRoofProvider
} from '../holiday/composer-roof'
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
  // The column's menus lend the holiday roof their top edge while they are open.
  const { roof, host } = useComposerRoofProvider()
  return (
    <ComposerRoofContext value={roof}>
      <ComposerRoofHostContext value={host}>
        <div
          data-composer-field={launch ? undefined : ''}
          className={cn(!launch && '@container/composer-field shrink-0', docked && 'bg-chat-pane')}
        >
          <div className={docked ? 'native-chat-composer-gutter pt-2 pb-4' : undefined}>
            <div
              className={cn(
                'relative w-full',
                docked && 'mx-auto max-w-(--chat-content-max-width)'
              )}
            >
              {children}
            </div>
          </div>
        </div>
      </ComposerRoofHostContext>
    </ComposerRoofContext>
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
  /** In-flow menus and prompts anchored on the card (People and Group `@` lists): they sit between
   *  the holiday band and the card, so the roof rides on their top edge and they keep a tight gap. */
  popover?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <>
      {!launch && !editing && !joined && <ComposerHolidayDecoration />}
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
    </>
  )
}
