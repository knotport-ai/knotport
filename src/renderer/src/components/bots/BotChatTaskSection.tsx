import { useId, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { shownRowCount } from '../../../../shared/list-overflow'
import { BotChatPaging } from './BotChatRowControls'

/** Rows a section shows before its own "Show N more". */
export const CHAT_TASK_SECTION_ROWS = 3

export function BotChatTaskSection({
  id,
  name,
  rows,
  hideHeading
}: {
  id: string
  /** Null for the requests after the sections, which fold the same way under no header. */
  name: string | null
  rows: readonly React.ReactNode[]
  hideHeading: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const nameId = useId()
  const [open, setOpen] = useState(false)
  if (rows.length === 0) {
    return null
  }
  const limit = hideHeading ? rows.length : shownRowCount(rows.length, CHAT_TASK_SECTION_ROWS)
  const shown = open ? rows : rows.slice(0, limit)
  const folded = rows.length - shown.length
  const paging = (
    <BotChatPaging
      more={
        folded > 0
          ? [
              {
                label: t('bots.activity.showMoreTasks', 'Show {{count}} more', { count: folded }),
                onClick: () => setOpen(true)
              }
            ]
          : []
      }
      onFewer={open && limit < rows.length ? () => setOpen(false) : null}
      className="py-0.5 pl-5.5 in-data-home-chat-tasks:text-xs/4"
    />
  )
  if (!name) {
    return (
      <>
        {shown}
        {paging}
      </>
    )
  }
  return (
    <div
      role="group"
      aria-label={hideHeading ? name : undefined}
      aria-labelledby={hideHeading ? undefined : nameId}
      className="flex flex-col"
    >
      {hideHeading ? null : (
        <div
          data-chat-task-section={id}
          className="flex h-5 min-w-0 items-end gap-1 pr-2 pl-5.5 text-2xs select-none in-data-home-chat-tasks:text-xs/4"
        >
          <span id={nameId} className="truncate font-semibold text-muted-foreground/80">
            {name}
          </span>
          <span className="tabular-nums text-muted-foreground">{rows.length}</span>
        </div>
      )}
      {shown}
      {paging}
    </div>
  )
}
