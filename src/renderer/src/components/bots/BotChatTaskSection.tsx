import { useId, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { shownRowCount } from '../../../../shared/list-overflow'
import { BotItemSubgroupHeading } from './BotItemSubgroupHeading'
import { BotChatPaging } from './BotChatRowControls'

/** Rows a section shows before its own "Show N more". */
const CHAT_TASK_SECTION_ROWS = 3

export function BotChatTaskSection({
  id,
  name,
  rows
}: {
  id: string
  /** Null when it is the only section, whose rows fold the same way under no header. */
  name: string | null
  rows: readonly React.ReactNode[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const nameId = useId()
  const [open, setOpen] = useState(false)
  if (rows.length === 0) {
    return null
  }
  const limit = shownRowCount(rows.length, CHAT_TASK_SECTION_ROWS)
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
      className="py-0.5 pl-5.5"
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
    <div role="group" aria-labelledby={nameId} className="flex flex-col">
      <BotItemSubgroupHeading
        data-chat-task-section={id}
        name={name}
        nameId={nameId}
        count={rows.length}
        className="pl-5.5"
      />
      {shown}
      {paging}
    </div>
  )
}
