import React, { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '@/i18n/use-translate'
import type { ActivityInboxEntry } from './activity-inbox-entries'

const MAX_VISIBLE_COUNT = 99

/** Counts the filtered list, excluding rows kept only because they were opened. */
export function ActivityInboxHeaderCount({
  rows,
  target,
  approvals = 0,
  pending = false
}: {
  /** The rows the list shows. */
  rows: readonly Pick<ActivityInboxEntry, 'gone' | 'openedOnly'>[]
  target: HTMLElement | null | undefined
  approvals?: number
  pending?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const count = useMemo(
    () =>
      approvals +
      rows.reduce((total, entry) => (entry.gone || entry.openedOnly ? total : total + 1), 0),
    [approvals, rows]
  )
  if (!target) {
    return null
  }
  return createPortal(
    <>
      {!pending && count > 0 ? (
        <span
          aria-hidden
          className="shrink-0 whitespace-nowrap text-2xs font-normal tabular-nums text-muted-foreground/70 select-none"
        >
          {count > MAX_VISIBLE_COUNT ? `${MAX_VISIBLE_COUNT}+` : count}
        </span>
      ) : null}
      <span role="status" className="sr-only">
        {pending ? null : (
          <>
            {' '}
            {t('activityInbox.rowCount', '{{count}} items', {
              count,
              defaultValue_one: '{{count}} item'
            })}
          </>
        )}
      </span>
    </>,
    target
  )
}
