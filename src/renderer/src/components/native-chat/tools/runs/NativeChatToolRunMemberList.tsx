import { useCallback, useState } from 'react'
import { NativeChatDiffCard } from '../diffs/NativeChatDiffCard'
import { NativeChatTaskList } from '../tasks/NativeChatTaskList'
import { NativeChatToolLine } from '../lines/NativeChatToolLine'
import { isToolCallBlock } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatDiffReveal } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'
import { nativeChatCallSeconds } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'
import { NativeChatStepOpening, stepJustEnded } from '../../messages/rows/NativeChatStepOpening'
import type { NativeChatToolRunRow } from './native-chat-tool-run-rows'
import { NativeChatToolRunMembers } from './NativeChatToolRunMembers'

type RowDrawing = {
  revealedDiff?: NativeChatDiffReveal
  onRevealDiff?: (element: HTMLElement) => void
  disclosureId?: string
}

function useToolRunRowRenderer(
  rows: readonly NativeChatToolRunRow[],
  { revealedDiff, onRevealDiff, disclosureId }: RowDrawing
): (row: NativeChatToolRunRow) => React.ReactNode {
  // Lines there when the list was mounted are not new, bar one that only just ended; those that join
  // it after are.
  const [openedWith] = useState(
    () => new Set(rows.filter(({ endedAt }) => !stepJustEnded(endedAt)).map(({ key }) => key))
  )
  return useCallback(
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
              // One call's files took its seconds together, so its last line states them.
              step={{
                seconds:
                  fileIndex === row.files.length - 1 && isToolCallBlock(row.call)
                    ? nativeChatCallSeconds(row.call)
                    : null
              }}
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
              disclosureKey={
                disclosureId === undefined ? undefined : `line:${disclosureId}:${row.lineIdentity}`
              }
            />
          )
      }
    },
    [disclosureId, onRevealDiff, openedWith, revealedDiff]
  )
}

/** A run's earlier steps behind its summary. Mount only while open, so a closed one lays out none. */
export function NativeChatToolRunMemberList({
  rows,
  ...drawing
}: RowDrawing & { rows: readonly NativeChatToolRunRow[] }): React.JSX.Element {
  const renderRow = useToolRunRowRenderer(rows, drawing)
  const { revealedDiff, disclosureId } = drawing
  return (
    <NativeChatToolRunMembers
      rows={rows}
      renderRow={renderRow}
      measurementKey={disclosureId}
      revealRowKey={revealedDiff ? `edit:${revealedDiff.editKey}` : undefined}
    />
  )
}

/** A run's steps as plain lines, each opening to its height as it ends. */
export function NativeChatPrintedSteps({
  rows,
  live,
  afterProse,
  ...drawing
}: RowDrawing & {
  rows: readonly NativeChatToolRunRow[]
  live: boolean
  afterProse: boolean
}): React.JSX.Element {
  const renderRow = useToolRunRowRenderer(rows, drawing)
  return (
    <div className="flex min-w-0 flex-1 flex-col" data-native-chat-printed-steps>
      {rows.map((row, index) => (
        <NativeChatStepOpening
          key={row.key}
          endedAt={row.endedAt}
          live={live}
          afterProse={afterProse && index === 0}
        >
          {renderRow(row)}
        </NativeChatStepOpening>
      ))}
    </div>
  )
}
