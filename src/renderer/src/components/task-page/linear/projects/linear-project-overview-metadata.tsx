import React from 'react'

import { Badge, BadgeOverflow } from '@/components/ui/badge'
import { PropertyBlockItem } from '@/components/ui/property-block'
import { useTranslate } from '@/i18n/use-translate'

function LinearProjectPropertyLabel({
  icon,
  label
}: {
  icon?: React.ReactNode
  label: string
}): React.JSX.Element {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-top">
      {icon}
      <span className="truncate">{label}</span>
    </span>
  )
}

export function LinearProjectPropertyRow({
  label,
  value,
  icon
}: {
  label: string
  value: string
  icon?: React.ReactNode
}): React.JSX.Element {
  return (
    <PropertyBlockItem label={<LinearProjectPropertyLabel icon={icon} label={label} />} size="sm">
      {value}
    </PropertyBlockItem>
  )
}

// Names shown before the rest fold into a "+N" that names them.
const METADATA_LIST_LIMIT = 4

export function LinearProjectMetadataList({
  icon,
  label,
  items,
  wide = true
}: {
  icon?: React.ReactNode
  label: string
  /** Every name; the first few show and the rest fold into a "+N". */
  items: string[]
  /** Side by side with its siblings when false, e.g. the planning columns. */
  wide?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <PropertyBlockItem wide={wide} label={<LinearProjectPropertyLabel icon={icon} label={label} />}>
      {items.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {items.slice(0, METADATA_LIST_LIMIT).map((item) => (
            <Badge key={item} variant="outline" className="max-w-full" title={item}>
              <span className="truncate">{item}</span>
            </Badge>
          ))}
          <BadgeOverflow variant="outline" hidden={items.slice(METADATA_LIST_LIMIT)} />
        </div>
      ) : (
        <div className="text-sm text-muted-foreground">
          {t('auto.components.linear.project.view.surfaces.8bbecb2510', 'None')}
        </div>
      )}
    </PropertyBlockItem>
  )
}
