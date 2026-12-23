import { RefreshCw } from 'lucide-react'
import { SwitchIndicator } from '../ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { StatsHeaderLine } from './StatsHeaderLine'

type ClaudeUsageLoadingStateProps = {
  title: string
  figureCount?: number
}

/** Placeholder with the shape of a provider's figures and chart. */
export function ClaudeUsageLoadingState({
  title,
  figureCount = 8
}: ClaudeUsageLoadingStateProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <section aria-label={title} aria-busy className="@container space-y-7">
      <StatsHeaderLine
        actions={
          <>
            <RefreshCw aria-hidden className="size-3.5 animate-spin" />
            <span className="ml-1.5 flex items-center gap-2 text-foreground">
              {t('stats.tracking', 'Tracking')}
              <SwitchIndicator checked />
            </span>
          </>
        }
      >
        <span className="h-3 w-48 animate-pulse rounded bg-foreground/8" />
      </StatsHeaderLine>

      <div className="grid grid-cols-2 gap-x-10 gap-y-5 @xl:grid-cols-4">
        {Array.from({ length: figureCount }, (_, index) => (
          <div key={index} className="space-y-2">
            <div className="h-6 w-20 animate-pulse rounded bg-foreground/8" />
            <div className="h-3 w-24 animate-pulse rounded bg-foreground/6" />
          </div>
        ))}
      </div>

      <div className="grid h-44 grid-cols-10 items-end gap-3">
        {Array.from({ length: 10 }, (_, index) => (
          <div
            key={index}
            className="mx-auto w-full max-w-9 animate-pulse rounded-t-sm bg-foreground/6"
            style={{ height: `${35 + ((index % 5) + 1) * 10}%` }}
          />
        ))}
      </div>
    </section>
  )
}
