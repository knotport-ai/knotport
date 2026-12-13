import React from 'react'
import { Pin } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

/** Quiet pin indicator shared across Bots, Bot chats, People, and Groups sidebar rows. */
export function SidebarPinnedIndicator({ className }: { className?: string }): React.JSX.Element {
  const t = useTranslate()
  const label = t('sidebar.pin.pinned', 'Pinned')
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-sidebar-pinned=""
      className={cn('inline-flex shrink-0 items-center text-muted-foreground/75', className)}
    >
      <Pin className="size-3 shrink-0" aria-hidden="true" />
    </span>
  )
}
