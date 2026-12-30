import * as React from 'react'
import { Command as CommandPrimitive, useCommandState } from 'cmdk'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

export function CommandEmpty({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  const t = useTranslate()
  const search = useCommandState((state) => state.search)
  const trimmed = typeof search === 'string' ? search.trim() : ''
  const defaultContent = trimmed
    ? t('emptyState.menu.noMatchesQuery', 'No matches for “{{query}}”', { query: trimmed })
    : t('emptyState.menu.noResults', 'No results')
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn('py-6 text-center text-xs text-muted-foreground', className)}
      {...props}
    >
      {children ?? defaultContent}
    </CommandPrimitive.Empty>
  )
}
