import { NativeChatExpandable } from '../../messages/disclosure/NativeChatExpandable'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { useNativeChatDisclosure } from '../../messages/disclosure/native-chat-disclosure-store'
import { ChevronRight, FilePlus2, FileMinus2, FilePen } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { DiffLineCounts } from '../../../right-sidebar/source-control/listing/diff-line-counts'
import { NativeChatCopyButton } from '../../messages/actions/NativeChatCopyButton'
import { NativeChatToolFileTarget } from '../lines/NativeChatToolFileTarget'
import { NativeChatStepChevron } from '../lines/NativeChatStepChevron'
import {
  NATIVE_CHAT_STEP_DETAIL_CLASS,
  NATIVE_CHAT_STEP_OPENED_CLASS,
  NATIVE_CHAT_STEP_OPENS_CLASS,
  NATIVE_CHAT_STEP_ROW_CLASS
} from '../lines/native-chat-step-row-classes'
import { NativeChatToolRunIcon } from '../lines/NativeChatToolIcon'
import { NativeChatStepLineCounts } from '../lines/NativeChatToolAnnotations'
import { nativeChatToolRowVerb } from '../lines/native-chat-tool-line-label'
import { nativeChatEditFilePatchText } from '../../../../../../shared/native-chat/tools/native-chat-edit-cards'
import {
  nativeChatEditFileBaseName,
  type NativeChatEditFile
} from '../../../../../../shared/native-chat/tools/native-chat-edit-model'
import NativeChatDiffCardBody from './NativeChatDiffCardBody'
import { warmNativeChatDiffHighlighter } from './native-chat-diff-worker-pool'

function VerbIcon({ kind }: { kind: NativeChatEditFile['changeKind'] }): React.JSX.Element {
  const className = 'size-3.5 shrink-0'
  if (kind === 'added') {
    return <FilePlus2 className={className} />
  }
  if (kind === 'deleted') {
    return <FileMinus2 className={className} />
  }
  return <FilePen className={className} />
}

/** Render file edits without invented line numbers; header-only changes have no empty disclosure. */
export function NativeChatDiffCard({
  file,
  revealSignal,
  onReveal,
  disclosureKey,
  initialOpen = false,
  step = false
}: {
  file: NativeChatEditFile
  revealSignal?: number
  onReveal?: (element: HTMLElement) => void
  /** Identity this card's open state is remembered under while it is unmounted. */
  disclosureKey?: string
  initialOpen?: boolean
  /** One step of an opened run: drawn on the steps' own row, with its counts in their muted hues. */
  step?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { open: expanded, setOpen: setExpanded } = useNativeChatDisclosure(
    disclosureKey,
    initialOpen
  )
  const cardRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (revealSignal && cardRef.current) {
      setExpanded(true)
      // Reveal the requested file’s own card, not the enclosing turn that may contain several files.
      onReveal?.(cardRef.current)
    }
  }, [revealSignal, onReveal, setExpanded])
  const copyText = useMemo(() => nativeChatEditFilePatchText(file.lines), [file.lines])
  const hasBody = file.lines.length > 0
  const warm = hasBody ? () => warmNativeChatDiffHighlighter(file.path) : undefined

  return (
    <div ref={cardRef} className={cn('group/diff-card min-w-0', !step && 'my-1')}>
      <div className={cn('relative flex min-w-0 items-center', !step && 'gap-2')}>
        <button
          type="button"
          onClick={() => hasBody && setExpanded(!expanded)}
          // Intent to open: load the grammar now so the rows draw on the opening frame.
          onPointerEnter={warm}
          onFocus={warm}
          className={
            step
              ? cn(
                  NATIVE_CHAT_STEP_ROW_CLASS,
                  hasBody ? NATIVE_CHAT_STEP_OPENS_CLASS : 'cursor-default',
                  hasBody && expanded && NATIVE_CHAT_STEP_OPENED_CLASS
                )
              : cn(
                  'flex min-h-6.5 min-w-0 flex-1 items-center gap-2 rounded-md text-left font-sans text-sm text-chat-foreground-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  hasBody ? 'cursor-pointer hover:bg-accent/20' : 'cursor-default'
                )
          }
          aria-expanded={hasBody ? expanded : undefined}
        >
          {step ? (
            <NativeChatToolRunIcon iconName="pencil" />
          ) : (
            <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
              <VerbIcon kind={file.changeKind} />
            </span>
          )}
          <span className="flex min-w-0 items-center gap-1">
            <span className="shrink-0">{nativeChatToolRowVerb(file.changeKind, t)}</span>
            {file.oldPath ? (
              <>
                <span
                  className="min-w-0 truncate line-through"
                  title={file.oldPath}
                  aria-hidden="true"
                >
                  {nativeChatEditFileBaseName(file.oldPath)}
                </span>
                <span className="sr-only">{file.oldPath}</span>
                <span className="shrink-0">→</span>
              </>
            ) : null}
            <NativeChatToolFileTarget
              path={file.path}
              label={nativeChatEditFileBaseName(file.path)}
              className={cn('min-w-0 truncate', !step && 'text-chat-foreground')}
              // A deleted file has nothing left to open.
              openable={file.changeKind !== 'deleted'}
            />
          </span>
          {step ? (
            <NativeChatStepLineCounts added={file.added} removed={file.removed} />
          ) : (
            <DiffLineCounts added={file.added} removed={file.removed} size="sm" />
          )}
          {file.truncated ? (
            <span className="shrink-0 text-xs">
              {t('components.native-chat.tool.diffTruncated', 'Diff truncated')}
            </span>
          ) : null}
          {!hasBody ? null : step ? (
            // Keeps room for Copy, which draws beside the chevron.
            <span className="ml-auto flex shrink-0 pl-6.5">
              <NativeChatStepChevron open={expanded} />
            </span>
          ) : (
            <ChevronRight
              className={cn(
                'size-3.5 shrink-0 transition-transform motion-reduce:transition-none',
                expanded && 'rotate-90'
              )}
            />
          )}
        </button>
        <NativeChatCopyButton
          text={copyText}
          label={t('components.native-chat.tool.copyDiff', 'Copy diff')}
          className={
            step
              ? 'absolute right-6 can-hover:opacity-0 group-hover/diff-card:opacity-100 group-focus-within/diff-card:opacity-100'
              : 'ml-auto'
          }
        />
      </div>
      {hasBody ? (
        <NativeChatExpandable open={expanded}>
          <NativeChatDiffCardBody
            file={file}
            className={step ? cn(NATIVE_CHAT_STEP_DETAIL_CLASS, 'mt-1.75 mb-2.25') : 'ml-6 mt-1'}
          />
        </NativeChatExpandable>
      ) : null}
    </div>
  )
}
