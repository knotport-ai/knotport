import type React from 'react'
import { useEffect, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { rememberedRowCount, rememberRowCount } from './settings-row-count-memory'

const TITLE_WIDTHS = [128, 160, 112]
const DESCRIPTION_WIDTHS = [224, 176, 256]

/** A bar centred in one line of the surrounding text, so the line keeps its real height. */
function SkeletonLine({ width }: { width: number }): React.JSX.Element {
  return (
    <span className="flex h-[1lh] max-w-full items-center">
      <Skeleton className="h-[0.75em] max-w-full" style={{ width }} />
    </span>
  )
}

/** A SettingsRow still loading, drawn through SettingsRow itself so both have one height. */
export function SettingsSkeletonRow({
  index = 0,
  hasDescription = true,
  hasControl = true
}: {
  /** Varies the bar widths down a list. */
  index?: number
  hasDescription?: boolean
  hasControl?: boolean
}): React.JSX.Element {
  return (
    <SettingsRow
      label={<SkeletonLine width={TITLE_WIDTHS[index % TITLE_WIDTHS.length]} />}
      description={
        hasDescription ? (
          <SkeletonLine width={DESCRIPTION_WIDTHS[index % DESCRIPTION_WIDTHS.length]} />
        ) : undefined
      }
      control={hasControl ? <Skeleton shape="control" className="h-6 w-14" /> : null}
    />
  )
}

/**
 * Rows that arrive later. Until the first load it holds as many placeholder rows as the list had last
 * time. Once `loaded`, keep passing the rows you have: a refresh must not bring the placeholders back.
 */
export function SettingsAsyncRows({
  list,
  loaded,
  rowCount,
  defaultRowCount = 3,
  loadingLabel,
  hasDescription,
  hasControl,
  children
}: {
  /** Names the list in the remembered row counts; one per list, not per host. */
  list: string
  loaded: boolean
  /** How many rows `children` draws once loaded. */
  rowCount: number
  defaultRowCount?: number
  /** Announced while the placeholders show. */
  loadingLabel: string
  hasDescription?: boolean
  hasControl?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [placeholderCount] = useState(() => rememberedRowCount(list) ?? defaultRowCount)
  useEffect(() => {
    if (loaded) {
      rememberRowCount(list, rowCount)
    }
  }, [list, loaded, rowCount])
  if (loaded) {
    return <>{children}</>
  }
  // The rows stay direct children: the group draws and drops its dividers by position.
  return (
    <>
      {Array.from({ length: placeholderCount }, (_, index) => (
        <SettingsSkeletonRow
          key={index}
          index={index}
          hasDescription={hasDescription}
          hasControl={hasControl}
        />
      ))}
      <span role="status" className="sr-only">
        {loadingLabel}
      </span>
    </>
  )
}
