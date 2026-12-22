import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '@/i18n/use-translate'
import { DOCUMENT_SUGGESTION_EXCERPT_MAX } from '../../../../../shared/conversations/collaboration-document-local-wire'
import type { CollaborationDocumentAnchor } from '../../../../../shared/conversations/collaboration-document-wire'
import type { DocumentEditorBinding, DocumentSelection } from './document-monaco-binding'
import type { DocumentReplica } from './document-replica'
import type { DocumentReviewContext } from './document-review'
import type { SuggestionBot } from './document-suggestion-bots'
import {
  resolveBotSelection,
  useDocumentSuggestionRunner,
  type ExplicitBotChoice,
  type PendingSuggestion
} from './document-suggestion-runner'
import { DocumentSuggestionBlock } from './DocumentSuggestionBlock'
import {
  DocumentSuggestionDiscover,
  DocumentSuggestionRow,
  SelectionActionPill
} from './DocumentSuggestionRow'
import { resolveDocumentAnchor } from './document-yjs'
import { useDocumentMarkdown } from './use-document-markdown'

type BotFlowSnapshot = {
  key: string
  discovering: boolean
  discoverEndLine: number | null
  asking: DocumentSelection | null
  askingBot: SuggestionBot | null
  suggestion: PendingSuggestion | null
}

function idleFlow(key: string, overrides?: Partial<BotFlowSnapshot>): BotFlowSnapshot {
  return {
    key,
    discovering: false,
    discoverEndLine: null,
    asking: null,
    askingBot: null,
    suggestion: null,
    ...overrides
  }
}

export type DocumentBotFlowState = {
  activeBot: SuggestionBot | undefined
  botActive: boolean
  botTooltip: string
  activeAnchor: CollaborationDocumentAnchor | null
  openBotEntry: () => void
  closeBotFlow: () => void
  portal: React.JSX.Element | null
}

/** Measures the inline zone height so Monaco's ViewZone stays synchronized with zero overlap. */
function InlineZoneShell({
  children,
  onHeight
}: {
  children: React.ReactNode
  onHeight: (heightPx: number) => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) {
      return
    }
    const report = (): void => {
      const height = node.getBoundingClientRect().height
      if (height > 0) {
        onHeight(height)
      }
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(node)
    return () => observer.disconnect()
  }, [onHeight])
  return (
    <div
      ref={ref}
      className="compact-type-scale document-strip document-strip-suggestion rounded-e-md bg-settings-surface px-3 py-2.5 text-settings-body text-foreground"
    >
      {children}
    </div>
  )
}

/** Manages Option A's inline Bot flow state, safety guards, and Monaco portal rendering. */
export function useDocumentBotFlow({
  review,
  binding,
  portalNodes,
  text,
  bots,
  permissionsWrite,
  phase,
  editable,
  ready,
  canComment,
  preview,
  revisionOpen,
  selected,
  onSelect,
  onOpenComments,
  onClearRevision,
  onApply
}: {
  review: DocumentReviewContext
  binding: React.RefObject<DocumentEditorBinding | null>
  portalNodes: {
    inlineZone: HTMLDivElement | null
    selectionWidget: HTMLDivElement | null
  }
  text: DocumentReplica['markdown']
  bots: readonly SuggestionBot[]
  permissionsWrite: boolean
  phase: string
  editable: boolean
  ready: boolean
  canComment: boolean
  preview: boolean
  revisionOpen: boolean
  selected: DocumentSelection | null
  onSelect: (next: DocumentSelection) => void
  onOpenComments: () => void
  onClearRevision: () => void
  onApply: (selection: DocumentSelection, replacement: string) => boolean
}): DocumentBotFlowState {
  const t = useTranslate()
  const docKey = `${review.account}:${review.target.spaceId}:${review.target.documentId}`
  // Tracks ONLY explicit user intent; `null` (not yet chosen) is distinct from `{ bot: { botId: null } }` (My default agent).
  const [explicitChoice, setExplicitChoice] = useState<ExplicitBotChoice | null>(null)
  const [flowState, setFlowState] = useState<BotFlowSnapshot>(() => idleFlow(docKey))
  const [zoneHeight, setZoneHeight] = useState(112)
  const canSubmitRef = useRef(editable && ready)
  const botsRef = useRef(bots)
  useEffect(() => {
    canSubmitRef.current = editable && ready
    botsRef.current = bots
  }, [editable, ready, bots])

  const { activeBot, revokedBotName: explicitRevokedName } = resolveBotSelection({
    account: review.account,
    spaceId: review.target.spaceId,
    bots,
    explicitChoice
  })
  const explicitBotRevoked = Boolean(explicitRevokedName)

  const canUseBot = permissionsWrite && phase !== 'blocked'
  const sameDoc = flowState.key === docKey
  const discovering = sameDoc && canUseBot ? flowState.discovering : false
  const discoverEndLine = sameDoc && canUseBot ? flowState.discoverEndLine : null
  const asking = sameDoc && canUseBot ? flowState.asking : null
  const rawAskingBot = sameDoc && canUseBot ? flowState.askingBot : null
  const resolvedAskingBot = rawAskingBot
    ? bots.find((entry) => entry.botId === rawAskingBot.botId)
    : undefined
  const askingBotRevoked = Boolean(asking && rawAskingBot && !resolvedAskingBot)
  const rawSuggestion = sameDoc && canUseBot ? flowState.suggestion : null
  const suggestionBotRevoked = Boolean(
    rawSuggestion && !bots.some((entry) => entry.botId === rawSuggestion.bot.botId)
  )
  const suggestion = rawSuggestion && !suggestionBotRevoked ? rawSuggestion : null

  const verifyBeforeSend = useCallback(
    (candidate: DocumentSelection, botId: string | null): 'ok' | 'stale' | 'unavailable' => {
      if (!canSubmitRef.current || !botsRef.current.some((entry) => entry.botId === botId)) {
        return 'unavailable'
      }
      const offsets = resolveDocumentAnchor(text, candidate.anchor)
      if (!offsets || text.toString().slice(...offsets) !== candidate.text) {
        return 'stale'
      }
      return 'ok'
    },
    [text]
  )

  const runner = useDocumentSuggestionRunner({ ...review, verifyBeforeSend })
  const { cancel: cancelRunner, clearError: clearRunnerError } = runner

  useEffect(() => {
    if (!canUseBot || explicitBotRevoked || askingBotRevoked || suggestionBotRevoked) {
      cancelRunner()
    }
  }, [canUseBot, explicitBotRevoked, askingBotRevoked, suggestionBotRevoked, cancelRunner])

  const chooseBot = useCallback(
    (botId: string | null): void => {
      const picked = botsRef.current.find((entry) => entry.botId === botId)
      if (!picked) {
        return
      }
      clearRunnerError()
      setExplicitChoice({ account: review.account, spaceId: review.target.spaceId, bot: picked })
      setFlowState((prev) =>
        prev.key === docKey && prev.asking ? { ...prev, askingBot: picked } : prev
      )
    },
    [clearRunnerError, docKey, review.account, review.target.spaceId]
  )

  const closeBotFlow = useCallback((): void => {
    cancelRunner()
    clearRunnerError()
    setFlowState(idleFlow(docKey))
  }, [cancelRunner, clearRunnerError, docKey])

  const selectionFits = selected !== null && selected.text.length <= DOCUMENT_SUGGESTION_EXCERPT_MAX
  const canShowBotAction = permissionsWrite && bots.length > 0 && !preview && !revisionOpen
  const botActive = discovering || asking !== null || suggestion !== null
  const activeAnchor = suggestion?.selection.anchor ?? asking?.anchor ?? null

  const openBotEntry = useCallback((): void => {
    if (!editable || !ready) {
      return
    }
    clearRunnerError()
    const targetBot =
      activeBot ?? (explicitBotRevoked && explicitChoice ? explicitChoice.bot : null)
    if (selected && selectionFits) {
      setFlowState(idleFlow(docKey, { asking: selected, askingBot: targetBot }))
    } else {
      setFlowState(
        idleFlow(docKey, {
          discovering: true,
          discoverEndLine: binding.current?.getParagraphEndLine() ?? null
        })
      )
    }
  }, [
    activeBot,
    binding,
    clearRunnerError,
    docKey,
    editable,
    explicitBotRevoked,
    explicitChoice,
    ready,
    selected,
    selectionFits
  ])

  const handleSelectParagraph = (): void => {
    if (explicitBotRevoked) {
      return
    }
    const picked = binding.current?.selectCurrentParagraph()
    if (picked && picked.text && activeBot) {
      onSelect(picked)
      setFlowState(idleFlow(docKey, { asking: picked, askingBot: activeBot }))
    }
  }

  const markdown = useDocumentMarkdown(text)
  const inlineMode: 'discover' | 'ask' | 'review' | null =
    editable && !preview && !revisionOpen
      ? suggestion
        ? 'review'
        : asking
          ? 'ask'
          : discovering
            ? 'discover'
            : null
      : null

  const liveSuggestionText = useMemo(() => {
    if (!suggestion) {
      return undefined
    }
    const offsets = resolveDocumentAnchor(text, suggestion.selection.anchor)
    return offsets ? markdown.slice(...offsets) : null
  }, [markdown, suggestion, text])

  const anchoredSelection = suggestion?.selection ?? asking
  const liveEndLine = anchoredSelection
    ? binding.current?.anchorEndLine(anchoredSelection.anchor)
    : null
  const inlineAfterLine = liveEndLine ?? anchoredSelection?.endLine ?? discoverEndLine ?? 1

  useEffect(() => {
    if (!binding.current) {
      return
    }
    if (inlineMode) {
      binding.current.setInlineZone({ afterLineNumber: inlineAfterLine, heightPx: zoneHeight })
    } else {
      binding.current.setInlineZone(null)
    }
  }, [binding, inlineMode, inlineAfterLine, zoneHeight])

  const showSelectionPill =
    selected !== null &&
    !preview &&
    !revisionOpen &&
    !asking &&
    !suggestion &&
    (canShowBotAction || canComment)

  useEffect(() => {
    binding.current?.setSelectionWidget(showSelectionPill && selected ? selected.anchor : null)
  }, [binding, showSelectionPill, selected])

  const botTooltip = ready
    ? t('collaboration.documents.askBotTooltip', 'Ask {{bot}} to revise selection', {
        bot: activeBot?.name ?? t('collaboration.documents.suggestionBot', 'Bot')
      })
    : t('collaboration.documents.askBotOffline', 'Reconnect to ask a Bot')

  const portal = (
    <>
      {portalNodes.inlineZone && inlineMode
        ? createPortal(
            <InlineZoneShell onHeight={setZoneHeight}>
              {inlineMode === 'discover' ? (
                <DocumentSuggestionDiscover
                  bots={bots}
                  bot={activeBot}
                  revokedBotName={explicitRevokedName}
                  onChooseBot={chooseBot}
                  hasParagraph={discoverEndLine !== null}
                  onSelectParagraph={handleSelectParagraph}
                  onClose={closeBotFlow}
                />
              ) : inlineMode === 'ask' && asking ? (
                <DocumentSuggestionRow
                  selection={asking}
                  bots={bots}
                  bot={resolvedAskingBot}
                  revokedBotName={askingBotRevoked ? rawAskingBot?.name : undefined}
                  onChooseBot={chooseBot}
                  runner={runner}
                  onSuggested={(next) => {
                    setFlowState(idleFlow(docKey, { suggestion: next }))
                    onClearRevision()
                  }}
                  onClose={closeBotFlow}
                />
              ) : inlineMode === 'review' && suggestion ? (
                <DocumentSuggestionBlock
                  key={`${suggestion.selection.anchor.start}:${suggestion.replacement}`}
                  suggestion={suggestion}
                  liveText={liveSuggestionText}
                  runner={runner}
                  canRequest={ready}
                  apply={onApply}
                  onSuggested={(next) => setFlowState(idleFlow(docKey, { suggestion: next }))}
                  onClose={closeBotFlow}
                />
              ) : null}
            </InlineZoneShell>,
            portalNodes.inlineZone
          )
        : null}
      {portalNodes.selectionWidget && showSelectionPill
        ? createPortal(
            <SelectionActionPill
              bot={activeBot}
              canSuggest={canShowBotAction && selectionFits}
              canComment={canComment}
              offline={!ready}
              onAskBot={openBotEntry}
              onComment={onOpenComments}
            />,
            portalNodes.selectionWidget
          )
        : null}
    </>
  )

  return { activeBot, botActive, botTooltip, activeAnchor, openBotEntry, closeBotFlow, portal }
}
