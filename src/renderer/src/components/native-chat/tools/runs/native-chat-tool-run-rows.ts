import type {
  NativeChatBlock,
  NativeChatToolCallBlock,
  NativeChatToolResultBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { pairNativeChatToolResults } from '../../../../../../shared/native-chat/tools/native-chat-tool-pairing'
import { nativeChatToolLineIdentity } from '../../../../../../shared/native-chat/tools/native-chat-tool-line-identity'
import { buildEditCards } from '../../../../../../shared/native-chat/tools/native-chat-edit-cards'
import type { NativeChatEditFile } from '../../../../../../shared/native-chat/tools/native-chat-edit-model'
import {
  buildNativeChatTaskListRows,
  type NativeChatTaskListRow
} from '../../../../../../shared/native-chat/input/task-lists/native-chat-task-list-history'
import type { NativeChatToolRunAsides } from './NativeChatToolRun'

/** One drawn row of a run. `focusable`: it renders a control, so keyboard order can land on it.
 *  `at`: the run's block it draws at. `endedAt`: when that step ended, where the host saw it. */
export type NativeChatToolRunRow = { at: number; endedAt?: number } & NativeChatToolRunRowBody

type NativeChatToolRunRowBody =
  | { kind: 'aside'; key: string; focusable: boolean; element: React.JSX.Element }
  | { kind: 'tasks'; key: string; focusable: boolean; taskList: NativeChatTaskListRow }
  | {
      kind: 'edit'
      key: string
      focusable: true
      editKey: string
      call: NativeChatBlock
      files: NativeChatEditFile[]
    }
  | {
      kind: 'line'
      key: string
      focusable: true
      block: NativeChatBlock
      result: NativeChatToolResultBlock | undefined
      lineIdentity: string
    }

function asideEndedAt(element: React.JSX.Element): number | undefined {
  const props: unknown = element.props
  if (typeof props !== 'object' || props === null || !('message' in props)) {
    return undefined
  }
  const { message } = props
  return typeof message === 'object' &&
    message !== null &&
    'completedAt' in message &&
    typeof message.completedAt === 'number'
    ? message.completedAt
    : undefined
}

/** A thought with no words draws nothing, so keyboard order cannot land on it. */
function asideDrawsControl(element: React.JSX.Element): boolean {
  const props: unknown = element.props
  return !(
    typeof props === 'object' &&
    props !== null &&
    'markdown' in props &&
    typeof props.markdown === 'string' &&
    props.markdown.trim() === ''
  )
}

/** The run's rows in drawing order, with today's keys; pairing and grouping run once over the whole run. */
export function buildNativeChatToolRunRows({
  blocks,
  headerBlocks,
  asides,
  previousTodoWrite,
  previousUpdatePlan
}: {
  blocks: NativeChatBlock[]
  headerBlocks: NativeChatBlock[]
  asides?: NativeChatToolRunAsides
  previousTodoWrite?: NativeChatToolCallBlock
  previousUpdatePlan?: NativeChatToolCallBlock
}): NativeChatToolRunRow[] {
  const taskLists = buildNativeChatTaskListRows(blocks, {
    todowrite: previousTodoWrite,
    update_plan: previousUpdatePlan
  })
  const { editCards, consumedResults } = buildEditCards(blocks)
  const { resultByCall, pairedResults } = pairNativeChatToolResults(headerBlocks)
  const seen = new Map<string, number>()
  const rows: NativeChatToolRunRow[] = []
  const pushAsides = (elements: readonly React.JSX.Element[] | undefined, at: number): void => {
    for (const element of elements ?? []) {
      rows.push({
        at,
        endedAt: asideEndedAt(element),
        kind: 'aside',
        key: String(element.key),
        focusable: asideDrawsControl(element),
        element
      })
    }
  }
  for (const [blockIndex, block] of headerBlocks.entries()) {
    pushAsides(asides?.before.get(block), blockIndex)
    const step = {
      at: blockIndex,
      endedAt: block.type === 'tool-call' ? block.completedAt : undefined
    }
    const taskList = taskLists.rows.get(block)
    if (taskList) {
      // Only an update shows its "Full task list" trigger; a first list has no control.
      rows.push({
        ...step,
        kind: 'tasks',
        key: `tasks:${blockIndex}`,
        focusable: taskList.previous !== undefined,
        taskList
      })
      continue
    }
    if (taskLists.consumedResults.has(block)) {
      continue
    }
    const edit = editCards.get(block)
    if (edit) {
      rows.push({
        ...step,
        kind: 'edit',
        call: block,
        key: `edit:${edit.key}`,
        focusable: true,
        editKey: edit.key,
        files: edit.files
      })
      continue
    }
    // A result its call now owns is drawn by that call's line, not as a row of its own.
    if (consumedResults.has(block) || pairedResults.has(block)) {
      continue
    }
    const lineIdentity = nativeChatToolLineIdentity(block, seen)
    rows.push({
      ...step,
      kind: 'line',
      key: lineIdentity,
      focusable: true,
      block,
      result: block.type === 'tool-call' ? resultByCall.get(block) : undefined,
      lineIdentity
    })
  }
  pushAsides(asides?.after, headerBlocks.length)
  return rows
}
