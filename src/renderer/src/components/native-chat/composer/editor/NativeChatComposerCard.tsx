import { ComposerHolidayDecoration } from '../holiday/ComposerHolidayDecoration'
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
    <div
      data-composer-field={launch ? undefined : ''}
      className={cn(!launch && '@container/composer-field shrink-0', docked && 'bg-chat-pane')}
    >
      <div className={docked ? 'native-chat-composer-gutter pt-2 pb-4' : undefined}>
        <div
          className={cn('relative w-full', docked && 'mx-auto max-w-(--chat-content-max-width)')}
        >
          {children}
        </div>
      </div>
    </div>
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
  children: ReactNode
}): React.JSX.Element {
  return (
    <>
      {!launch && !editing && !joined && <ComposerHolidayDecoration />}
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
