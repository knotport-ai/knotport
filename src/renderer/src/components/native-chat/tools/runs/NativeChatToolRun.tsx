import { useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NativeChatExpandable } from '../../messages/disclosure/NativeChatExpandable'
import { useNativeChatDisclosure } from '../../messages/disclosure/native-chat-disclosure-store'
import { NativeChatTranscriptScrollContext } from '../../viewport/scroll/native-chat-transcript-scroll-context'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { recomputeOn } from '@/lib/recompute-on'
import {
  isToolCallBlock,
  type NativeChatBackgroundTaskBlock,
  type NativeChatBlock,
  type NativeChatSubagentGroupBlock,
  type NativeChatToolCallBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { isRenderableSubagentGroup } from '../../../../../../shared/native-chat/transcript/subagents/native-chat-subagent-summary'
import type { NativeChatDiffReveal } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'
import { nativeChatToolRunSentence } from './native-chat-tool-run-label'
import { NATIVE_CHAT_TOOL_ACTIVITY_COPY } from '../../../../../../shared/native-chat/tools/native-chat-tool-activity'
import { nativeChatToolRunHeader } from '../../../../../../shared/native-chat/tools/native-chat-tool-run-header'
import { nativeChatAskRunSubject } from '../../../../../../shared/native-chat/input/questions/native-chat-ask-row'
import { NativeChatAwaitingInputRow } from '../../prompts/NativeChatAwaitingInputRow'
import { NativeChatBackgroundTaskRun } from '../tasks/NativeChatBackgroundTaskRun'
import { NativeChatSubagentRun } from '../../subagents/NativeChatSubagentRun'
import {
  StreamingStepsLiveContext,
  useStreamingStepText
} from '../../streaming-text/use-streaming-step-text'
import { NativeChatToolRunCallCounts } from './NativeChatToolRunCallCounts'
import { NativeChatPrintedSteps, NativeChatToolRunMemberList } from './NativeChatToolRunMemberList'
import { buildNativeChatToolRunRows } from './native-chat-tool-run-rows'
import { foldedStepsAfterGrowth, foldedStepsAtFirst } from './native-chat-printed-steps'
import { NativeChatFootNamesCallsContext } from '../../conversation/turns/native-chat-foot-context'
import { isNativeChatCallUnderWay } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'
import { NativeChatBrowserRunPageButton } from './NativeChatBrowserPageButton'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { nativeChatToolRunViewedImages } from '../../../../../../shared/native-chat/tools/native-chat-tool-viewed-images'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'

/** Insert keyed asides before their block or after the final block. */
export type NativeChatToolRunAsides = {
  before: ReadonlyMap<NativeChatBlock, readonly React.JSX.Element[]>
  after: readonly React.JSX.Element[]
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
  /** The row draws prose above this run, which the run then sits just under. */
  followsProse?: boolean
  /** Legacy view-level default; production native-chat entry points pass false. */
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
  const t = useTranslate()
  // This row owns the language subscription for its tool, diff, and task labels.
  useTranslation()
  const spacing = followsProse ? 'mt-2' : undefined
  // Key reader overrides by controlling disclosure state so returning restores them without mid-render store writes.
  const runKey =
    disclosureId === undefined
      ? undefined
      : `run:${disclosureId}:${expandSignal}:${revealedDiff?.requestId ?? '-'}`
  const { open, setOpen } = useNativeChatDisclosure(runKey, revealedDiff ? true : expandSignal)
  const transcriptScroll = useContext(NativeChatTranscriptScrollContext)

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
  const {
    asks,
    work: headerBlocks,
    askIsActive
  } = useMemo(
    () => nativeChatToolRunHeader(blocks, { activeTurnIsWorking, trailing }),
    [activeTurnIsWorking, blocks, trailing]
  )
  const footNamesCalls = useContext(NativeChatFootNamesCallsContext) && activeTurnIsWorking === true
  const steps = useMemo(
    () =>
      buildNativeChatToolRunRows({
        blocks,
        headerBlocks,
        asides,
        previousTodoWrite,
        previousUpdatePlan
      }).filter((row) =>
        row.kind === 'aside'
          ? row.focusable
          : !(footNamesCalls && row.kind === 'line' && isNativeChatCallUnderWay(row.block))
      ),
    [asides, blocks, footNamesCalls, headerBlocks, previousTodoWrite, previousUpdatePlan]
  )
  const [folded, setFolded] = useState(() => foldedStepsAtFirst(steps.length))
  const foldedNow = foldedStepsAfterGrowth(folded, steps.length)
  if (foldedNow !== folded) {
    setFolded(foldedNow)
  }
  const earlier = useMemo(() => steps.slice(0, foldedNow), [foldedNow, steps])
  const printed = useMemo(() => steps.slice(foldedNow), [foldedNow, steps])
  const earlierBlocks = useMemo(
    () => (earlier.length > 0 ? headerBlocks.slice(0, printed[0]?.at ?? headerBlocks.length) : []),
    [earlier.length, headerBlocks, printed]
  )
  const {
    callCount,
    fallbackLabel: fallbackKey,
    failedCallCount,
    interruptedCallCount
  } = useMemo(
    () => nativeChatToolRunHeader(earlierBlocks, { activeTurnIsWorking: false }),
    [earlierBlocks]
  )
  // Steps fold into the summary while the reader watches, so its new words decode.
  const words = useStreamingStepText<HTMLButtonElement>({
    live: activeTurnIsWorking === true && earlier.length > 0,
    added: false,
    stepKey: disclosureId
  })
  const viewedImages = useMemo(() => nativeChatToolRunViewedImages(headerBlocks), [headerBlocks])
  const hasAskCall = asks.length > 0
  const askSubject = hasAskCall ? nativeChatAskRunSubject(asks) : null
  // Its words read translate(), so key it on `t`.
  const runSentence = recomputeOn([t], () => nativeChatToolRunSentence(earlierBlocks))
  const fallbackLabel =
    fallbackKey === 'result'
      ? t('components.native-chat.tool.result', NATIVE_CHAT_TOOL_ACTIVITY_COPY.result)
      : t('components.native-chat.tool.callCount', '{{count}} tool calls', {
          count: callCount,
          defaultValue_one: '{{count}} tool call'
        })

  const drawsSteps = steps.length > 0
  if (standaloneRows.length === 0 && !hasAskCall && !drawsSteps && viewedImages.length === 0) {
    return null
  }
  const drawing = { revealedDiff, onRevealDiff, disclosureId }

  return (
    <div className={spacing}>
      {standaloneRows.length > 0 ? (
        <div className={cn(WORK_ROWS_CLASS, blocks.length > 0 && 'mb-2')}>{standaloneRows}</div>
      ) : null}
      {hasAskCall ? (
        <NativeChatAwaitingInputRow
          subject={askSubject}
          pending={askIsActive}
          disclosureKey={disclosureId === undefined ? undefined : `ask:${disclosureId}`}
          // A grouped ask here still names only its count.
          listsQuestions={false}
        />
      ) : null}
      <StreamingStepsLiveContext value={activeTurnIsWorking === true}>
        {earlier.length > 0 ? (
          <>
            <button
              ref={words}
              data-native-chat-step-text=""
              type="button"
              onClick={() => {
                if (!open) {
                  transcriptScroll?.readerLeavesEnd()
                }
                setOpen(!open)
              }}
              className="group/tool-run flex min-h-6 w-full min-w-0 items-start gap-1.5 rounded-md py-0.5 text-left text-sm leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-expanded={open}
              data-native-chat-tool-run-summary
            >
              {/* Keep the collapsed summary bounded; the steps it opens to carry the full commands. */}
              <span className="min-w-0 line-clamp-2 whitespace-normal break-words text-sm leading-relaxed text-chat-foreground-faint transition-colors group-hover/tool-run:text-chat-foreground">
                {runSentence ?? fallbackLabel}
              </span>
              <NativeChatToolRunCallCounts
                failed={failedCallCount}
                interrupted={interruptedCallCount}
              />
              <span className="flex h-[1lh] shrink-0 items-center">
                <ChevronRight
                  aria-hidden
                  className={cn(
                    'size-3.5 text-chat-foreground-faint transition-transform motion-reduce:transition-none',
                    open && 'rotate-90'
                  )}
                />
              </span>
            </button>
            <NativeChatExpandable open={open}>
              <NativeChatToolRunMemberList rows={earlier} {...drawing} />
            </NativeChatExpandable>
          </>
        ) : null}
        {drawsSteps ? (
          <div className="flex items-start gap-1">
            <NativeChatPrintedSteps
              rows={printed}
              live={activeTurnIsWorking === true}
              afterProse={followsProse && !hasAskCall && standaloneRows.length === 0}
              {...drawing}
            />
            <NativeChatBrowserRunPageButton calls={headerBlocks.filter(isToolCallBlock)} />
          </div>
        ) : null}
      </StreamingStepsLiveContext>
      {/* A read's result is the image the agent saw, so it shows without opening the step. */}
      <NativeChatImageAttachments
        blocks={viewedImages}
        runtimeContext={runtimeContext}
        className="mb-0 mt-1"
      />
    </div>
  )
}
