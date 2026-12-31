import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { NativeChatExpandable } from '../../messages/disclosure/NativeChatExpandable'
import { cn } from '@/lib/class-names'
import {
  isToolCallBlock,
  type NativeChatBackgroundTaskBlock,
  type NativeChatBlock,
  type NativeChatSubagentGroupBlock,
  type NativeChatToolCallBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { isRenderableSubagentGroup } from '../../../../../../shared/native-chat/transcript/subagents/native-chat-subagent-summary'
import type { NativeChatDiffReveal } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'
import { nativeChatToolRunHeader } from '../../../../../../shared/native-chat/tools/native-chat-tool-run-header'
import { nativeChatAskRunSubject } from '../../../../../../shared/native-chat/input/questions/native-chat-ask-row'
import { NativeChatAwaitingInputRow } from '../../prompts/NativeChatAwaitingInputRow'
import { NativeChatBackgroundTaskRun } from '../tasks/NativeChatBackgroundTaskRun'
import { NativeChatSubagentRun } from '../../subagents/NativeChatSubagentRun'
import { StreamingStepsLiveContext } from '../../streaming-text/use-streaming-step-text'
import { useNativeChatRunDisclosure } from './use-native-chat-run-disclosure'
import { NativeChatToolRunHeadRow } from './NativeChatToolRunHeadRow'
import { NativeChatToolRunMemberList } from './NativeChatToolRunMemberList'
import { NativeChatBrowserRunPageButton } from './NativeChatBrowserPageButton'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'

/** Insert keyed asides before their block or after the final block. */
export type NativeChatToolRunAsides = {
  before: ReadonlyMap<NativeChatBlock, readonly React.JSX.Element[]>
  after: readonly React.JSX.Element[]
  /** The run ends on a thought that is still coming. */
  thinking: boolean
  /** Every thought among them, by its message id. */
  thoughtIds: readonly string[]
}

/** Work rows of one kind sit the transcript's small gap apart. */
const WORK_ROWS_CLASS = 'flex flex-col gap-2'

/** Stable empty default: a fresh array literal per render breaks memoization. */
const NO_SUBAGENT_GROUPS: NativeChatSubagentGroupBlock[] = []
const NO_BACKGROUND_TASKS: NativeChatBackgroundTaskBlock[] = []

export function NativeChatToolRun({
  blocks,
  previousTodoWrite,
  previousUpdatePlan,
  revealedDiff,
  onRevealDiff,
  subagentGroups = NO_SUBAGENT_GROUPS,
  onOpenSubagent,
  backgroundTasks = NO_BACKGROUND_TASKS,
  followsProse = true,
  expandSignal,
  activeTurnIsWorking,
  trailing,
  disclosureId,
  asides,
  runtimeContext
}: {
  blocks: NativeChatBlock[]
  previousTodoWrite?: NativeChatToolCallBlock
  previousUpdatePlan?: NativeChatToolCallBlock
  revealedDiff?: NativeChatDiffReveal
  onRevealDiff?: (element: HTMLElement) => void
  /** Spawn-group rosters that belong with this run's activity, one row each. */
  subagentGroups?: NativeChatSubagentGroupBlock[]
  /** Opens one of the rosters' subagents in its own view. */
  onOpenSubagent?: (agentId: string) => void
  /** Background tasks that belong with this run's activity, one row each. */
  backgroundTasks?: NativeChatBackgroundTaskBlock[]
  /** The row draws prose above this run, which starts a block of its own under it. */
  followsProse?: boolean
  /** Runs start open: every step shows rather than one line for each run. */
  expandSignal: boolean
  /** Structured lifecycle state, when available, keeps orphaned running calls from spinning. */
  activeTurnIsWorking?: boolean
  /** Only a working turn’s trailing run stays live; omitted means trailing for compatibility. */
  trailing?: boolean
  /** Remember disclosure by message id outside the windowed row’s lifetime. */
  disclosureId?: string
  asides?: NativeChatToolRunAsides
  runtimeContext?: RuntimeFileOperationArgs | null
}): React.JSX.Element | null {
  // This row owns the language subscription for its tool, diff, and task labels.
  useTranslation()
  const spacing = followsProse ? 'mt-4' : undefined
  // Key reader overrides by controlling disclosure state so returning restores them without mid-render store writes.
  const runKey =
    disclosureId === undefined
      ? undefined
      : `run:${disclosureId}:${expandSignal}:${revealedDiff?.requestId ?? '-'}`
  const { open, setOpen } = useNativeChatRunDisclosure(
    runKey,
    revealedDiff ? true : expandSignal,
    asides?.thoughtIds
  )

  // Share the renderability predicate with slot selection so childless groups cannot create empty margin wrappers.
  const subagentRows = subagentGroups
    .filter(isRenderableSubagentGroup)
    .map((group) => (
      <NativeChatSubagentRun
        key={group.groupId}
        block={group}
        disclosureId={disclosureId}
        onOpenSubagent={onOpenSubagent}
      />
    ))
  // Roster/task rows bypass tool-header hiding because they carry durable state beyond the originating turn.
  const standaloneRows = [
    ...subagentRows,
    ...backgroundTasks.map((task) => <NativeChatBackgroundTaskRun key={task.taskId} block={task} />)
  ]
  const header = useMemo(
    () => nativeChatToolRunHeader(blocks, { activeTurnIsWorking, trailing }),
    [activeTurnIsWorking, blocks, trailing]
  )
  const { asks, work } = header
  const live = blocks.length > 0 ? header.live : asides?.thinking === true
  const hasAskCall = asks.length > 0
  const hasThoughts = asides !== undefined && (asides.before.size > 0 || asides.after.length > 0)
  const showsRun = work.length > 0 || hasThoughts
  if (standaloneRows.length === 0 && !hasAskCall && !showsRun) {
    return null
  }

  return (
    <div className={spacing}>
      {standaloneRows.length > 0 ? (
        <div className={cn(WORK_ROWS_CLASS, (hasAskCall || showsRun) && 'mb-2')}>
          {standaloneRows}
        </div>
      ) : null}
      {hasAskCall ? (
        <NativeChatAwaitingInputRow
          subject={nativeChatAskRunSubject(asks)}
          pending={header.askIsActive}
          disclosureKey={disclosureId === undefined ? undefined : `ask:${disclosureId}`}
          // A grouped ask here still names only its count.
          listsQuestions={false}
        />
      ) : null}
      {showsRun ? (
        <>
          <div className="flex items-start gap-1">
            <NativeChatToolRunHeadRow
              header={header}
              live={live}
              open={open}
              onOpenChange={setOpen}
              rowId={disclosureId}
            />
            <NativeChatBrowserRunPageButton calls={work.filter(isToolCallBlock)} />
          </div>
          <NativeChatExpandable open={open}>
            <StreamingStepsLiveContext value={live}>
              <NativeChatToolRunMemberList
                blocks={blocks}
                headerBlocks={work}
                asides={asides}
                previousTodoWrite={previousTodoWrite}
                previousUpdatePlan={previousUpdatePlan}
                revealedDiff={revealedDiff}
                onRevealDiff={onRevealDiff}
                disclosureId={disclosureId}
                runtimeContext={runtimeContext}
              />
            </StreamingStepsLiveContext>
          </NativeChatExpandable>
        </>
      ) : null}
    </div>
  )
}
