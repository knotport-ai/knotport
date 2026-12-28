import React from 'react'
import { ContentCard } from '@/components/ui/content-card'
import { cn } from '@/lib/class-names'

export type AutomationProperty = {
  key: string
  label: string
  value: React.ReactNode
  title?: string
  mono?: boolean
}

/** Key-value rows on the automation pages: 28px rows and one 112px label column, so every card's
 *  values start at the same offset from its edge. */
export function AutomationPropertyCard({
  title,
  properties,
  plain = false,
  className
}: {
  title: string
  properties: readonly AutomationProperty[]
  /** Rows on the page's own surface under a group label, without the tonal card. */
  plain?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <ContentCard label={title} flush plain={plain} className={className}>
      <dl className="py-[3px]">
        {properties.map((property) => (
          <div
            key={property.key}
            className={cn(
              'grid min-h-7 grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-3',
              !plain && 'px-3'
            )}
          >
            <dt className="text-xs text-muted-foreground">{property.label}</dt>
            <dd
              className={cn(
                'min-w-0 break-words py-1',
                property.mono ? 'font-mono text-xs' : 'text-sm'
              )}
              title={property.title}
            >
              {property.value}
            </dd>
          </div>
        ))}
      </dl>
    </ContentCard>
  )
}
