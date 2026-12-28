import { useContext, useMemo } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import {
  isToolCallBlock,
  isToolResultBlock,
  type NativeChatBlock,
  type NativeChatToolResultBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import {
  NativeChatSearchResults,
  NativeChatStepExitCode,
  NativeChatToolName
} from './NativeChatToolAnnotations'
import { NativeChatToolFileTarget } from './NativeChatToolFileTarget'
import { NativeChatToolIcon } from './NativeChatToolIcon'
import { NativeChatStepChevron } from './NativeChatStepChevron'
import {
  NATIVE_CHAT_STEP_DETAIL_CLASS,
  NATIVE_CHAT_STEP_OPENED_CLASS,
  NATIVE_CHAT_STEP_OPENS_CLASS,
  NATIVE_CHAT_STEP_ROW_CLASS
} from './native-chat-step-row-classes'
import { NativeChatDiffView } from '../diffs/NativeChatDiffView'
import { nativeChatToolRowVerb } from './native-chat-tool-line-label'
import { NATIVE_CHAT_TOOL_ACTIVITY_COPY } from '../../../../../../shared/native-chat/tools/native-chat-tool-activity'
import { nativeChatToolRunViewedImages } from '../../../../../../shared/native-chat/tools/native-chat-tool-viewed-images'
import {
  nativeChatToolLineView,
  type NativeChatToolLineView
} from '../../../../../../shared/native-chat/tools/native-chat-tool-line-view'
import {
  diffFromText,
  diffFromToolCall
} from '../../../../../../shared/native-chat/tools/native-chat-diff'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { NativeChatExpandable } from '../../messages/disclosure/NativeChatExpandable'
import { useNativeChatDisclosure } from '../../messages/disclosure/native-chat-disclosure-store'
import {
  StreamingStepsLiveContext,
  useStreamingStepText
} from '../../streaming-text/use-streaming-step-text'
import { NativeChatToolOutput } from './NativeChatToolOutput'

/** What a step opens to, under its words: the command it ran over what that said, in one tinted
 *  block. Mounted only while open, so collapsed rows do no diff work. */
function ToolLineDetail({
  block,
  view
}: {
  block: NativeChatBlock
  view: NativeChatToolLineView
}): React.JSX.Element {
  const { body, results, failed } = view
  const diff = isToolCallBlock(block)
    ? diffFromToolCall(block.name, block.input)
    : isToolResultBlock(block)
      ? diffFromText(block.output)
      : null
  const command = diff ? null : (view.label?.fullCommand ?? null)
  const output = body && (body.output.trim() !== '' || body.fullOutputItemId) ? body : null
  return (
    <div className={cn(NATIVE_CHAT_STEP_DETAIL_CLASS, 'space-y-1.5 pt-1.75 pb-2.25')}>
      {results.length > 0 ? <NativeChatSearchResults results={results} /> : null}
      {diff ? <NativeChatDiffView lines={diff} /> : null}
      {command || output ? (
        <div
          data-native-chat-step-detail={failed ? 'failed' : ''}
          className={cn(
            'rounded-lg px-3.25 py-2.5',
            failed ? 'bg-chat-process-failed-surface' : 'bg-chat-process-surface'
          )}
        >
          {command ? (
            <pre
              data-native-chat-code-content
              className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-chat-code text-chat-process scrollbar-sleek"
            >
              <span aria-hidden className="select-none">
                ${' '}
              </span>
              {command}
            </pre>
          ) : null}
          {command && output ? (
            <div aria-hidden className="my-1.75 h-px bg-chat-process-guide" />
          ) : null}
          {output ? <NativeChatToolOutput body={output} failed={failed} /> : null}
        </div>
      ) : null}
    </div>
  )
}

/** One step of an opened run: its icon and what it was for, with the command and its output behind
 *  its own remembered disclosure. A step that failed says so by its icon and exit code. */
export function NativeChatToolLine({
  block,
  result,
  disclosureKey,
  runtimeContext,
  added = false
}: {
  block: NativeChatBlock
  /** Pair output with its call instead of adding a separate Result row. */
  result?: NativeChatToolResultBlock
  /** Identity this line's open state is remembered under while it is unmounted. */
  disclosureKey?: string
  runtimeContext?: RuntimeFileOperationArgs | null
  /** The line joined a run the reader already had open, so its words are new. */
  added?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const words = useStreamingStepText<HTMLButtonElement>({
    live: useContext(StreamingStepsLiveContext),
    added,
    stepKey: disclosureKey
  })
  const { open: expanded, setOpen: setExpanded } = useNativeChatDisclosure(disclosureKey, false)
  const view = useMemo(
    () =>
      isToolCallBlock(block) || isToolResultBlock(block)
        ? nativeChatToolLineView(block, result)
        : null,
    [block, result]
  )
  const viewedImages = useMemo(
    () => nativeChatToolRunViewedImages(result ? [block, result] : [block]),
    [block, result]
  )
  if (!view) {
    return null
  }
  const { call, label, resultPreview, failed, failedExitCode } = view
  const name =
    call?.name ?? t('components.native-chat.tool.result', NATIVE_CHAT_TOOL_ACTIVITY_COPY.result)
  const verb = label && label.verb !== null ? nativeChatToolRowVerb(label.verb, t) : null
  const target = label?.description ?? label?.target ?? resultPreview
  // The icon says a command ran, so its row keeps the visible words for what it did.
  const namesCommand = label?.command === true && target !== ''
  // Even a short command opens, as its row may show only what it was for.
  const opens = view.hasDetail || label?.fullCommand != null

  return (
    <div>
      <button
        ref={words}
        data-native-chat-step-text=""
        type="button"
        onClick={() => opens && setExpanded(!expanded)}
        className={cn(
          NATIVE_CHAT_STEP_ROW_CLASS,
          opens ? NATIVE_CHAT_STEP_OPENS_CLASS : 'cursor-default',
          opens && expanded && NATIVE_CHAT_STEP_OPENED_CLASS
        )}
        aria-expanded={opens ? expanded : undefined}
      >
        <NativeChatToolIcon
          rowWord={name}
          mcpIdentity={call?.mcpIdentity}
          input={call?.input}
          className={failed ? 'text-chat-process-failed' : undefined}
        />
        {namesCommand || (verb !== null && verb !== name) ? (
          <span className="sr-only">
            {name} {namesCommand ? verb : null}{' '}
          </span>
        ) : null}
        <span className="min-w-0 truncate" title={label?.title ?? resultPreview}>
          {namesCommand
            ? null
            : (verb ??
              (call ? <NativeChatToolName name={name} mcpIdentity={call.mcpIdentity} /> : name))}
          {target && !namesCommand ? ' ' : null}
          {label?.filePath ? (
            <NativeChatToolFileTarget path={label.filePath} label={label.target} className="" />
          ) : (
            target
          )}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {failedExitCode === null ? null : <NativeChatStepExitCode code={failedExitCode} />}
          {opens ? <NativeChatStepChevron open={expanded} /> : null}
        </span>
      </button>
      {opens ? (
        <NativeChatExpandable open={expanded}>
          <ToolLineDetail block={block} view={view} />
        </NativeChatExpandable>
      ) : null}
      {/* A read's result is the image the agent saw, so it shows once the run is open. */}
      <NativeChatImageAttachments
        blocks={viewedImages}
        runtimeContext={runtimeContext}
        className={cn(NATIVE_CHAT_STEP_DETAIL_CLASS, 'mt-1 mb-1.5')}
        tileClassName="h-13.25 w-22"
      />
    </div>
  )
}
