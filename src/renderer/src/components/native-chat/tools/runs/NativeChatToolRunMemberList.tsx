import { useCallback, useMemo, useState } from 'react'
import { NativeChatDiffCard } from '../diffs/NativeChatDiffCard'
import { NativeChatTaskList } from '../tasks/NativeChatTaskList'
import { NativeChatToolLine } from '../lines/NativeChatToolLine'
import type {
  NativeChatBlock,
  NativeChatToolCallBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatDiffReveal } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { NativeChatToolRunAsides } from './NativeChatToolRun'
import { buildNativeChatToolRunRows, type NativeChatToolRunRow } from './native-chat-tool-run-rows'
import { NativeChatToolRunMembers } from './NativeChatToolRunMembers'

/** An opened run's steps. Mount only while open, so a closed run pairs no members and diffs nothing. */
export function NativeChatToolRunMemberList({
  blocks,
  headerBlocks,
  asides,
  previousTodoWrite,
  previousUpdatePlan,
  revealedDiff,
  onRevealDiff,
  disclosureId,
  runtimeContext
}: {
  /** Every tool block of the run; `headerBlocks` is those minus its asks. */
  blocks: NativeChatBlock[]
  headerBlocks: NativeChatBlock[]
  /** Rows the transcript draws among the calls, such as the thoughts between them. */
  asides?: NativeChatToolRunAsides
  previousTodoWrite?: NativeChatToolCallBlock
  previousUpdatePlan?: NativeChatToolCallBlock
  revealedDiff?: NativeChatDiffReveal
  onRevealDiff?: (element: HTMLElement) => void
  disclosureId?: string
  runtimeContext?: RuntimeFileOperationArgs | null
}): React.JSX.Element {
  // One flat keyed row list with or without asides, so a row gaining its first never remounts a line.
  const rows = useMemo(
    () =>
      buildNativeChatToolRunRows({
        blocks,
        headerBlocks,
        asides,
        previousTodoWrite,
        previousUpdatePlan
      }),
    [asides, blocks, headerBlocks, previousTodoWrite, previousUpdatePlan]
  )
  // Lines there when the run was opened are not new; those that join it after are.
  const [openedWith] = useState(() => new Set(rows.map(({ key }) => key)))
  const renderRow = useCallback(
    (row: NativeChatToolRunRow): React.ReactNode => {
      switch (row.kind) {
        case 'aside':
          return row.element
        case 'tasks':
          return (
            <NativeChatTaskList
              {...row.taskList}
              disclosureKey={
                disclosureId === undefined ? undefined : `tasks:${disclosureId}:${row.key}`
              }
            />
          )
        case 'edit':
          return row.files.map((file, fileIndex) => (
            <NativeChatDiffCard
              key={`${row.editKey}:${fileIndex}`}
              file={file}
              step
              revealSignal={
                revealedDiff?.editKey === row.editKey && revealedDiff.fileIndex === fileIndex
                  ? revealedDiff.requestId
                  : undefined
              }
              onReveal={onRevealDiff}
              disclosureKey={
                disclosureId === undefined
                  ? undefined
                  : `diff:${disclosureId}:${row.editKey}:${fileIndex}`
              }
            />
          ))
        case 'line':
          return (
            <NativeChatToolLine
              block={row.block}
              result={row.result}
              added={!openedWith.has(row.key)}
              runtimeContext={runtimeContext}
              disclosureKey={
                disclosureId === undefined ? undefined : `line:${disclosureId}:${row.lineIdentity}`
              }
            />
          )
      }
    },
    [disclosureId, onRevealDiff, openedWith, revealedDiff, runtimeContext]
  )
  return (
    <NativeChatToolRunMembers
      rows={rows}
      renderRow={renderRow}
      measurementKey={disclosureId}
      revealRowKey={revealedDiff ? `edit:${revealedDiff.editKey}` : undefined}
    />
  )
}
