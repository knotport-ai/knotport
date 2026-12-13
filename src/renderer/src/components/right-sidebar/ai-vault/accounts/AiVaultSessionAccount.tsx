import type React from 'react'
import { UserRound } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function SessionAccountSection({
  accountLabel
}: {
  accountLabel: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
      <UserRound aria-hidden className="size-3 shrink-0" />
      <span className="shrink-0 font-medium">{t('aiVault.sessionAccount', 'Account')}</span>
      <span
        className={cn(
          'min-w-0 select-text truncate',
          accountLabel ? 'text-foreground/85' : 'text-muted-foreground'
        )}
        title={accountLabel ?? undefined}
      >
        {accountLabel ?? t('aiVault.sessionAccountUnknown', 'Unknown')}
      </span>
    </section>
  )
}
