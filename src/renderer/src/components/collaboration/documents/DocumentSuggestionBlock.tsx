import { useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { DOCUMENT_SUGGESTION_EXCERPT_MAX } from '../../../../../shared/conversations/collaboration-document-local-wire'
import type { DocumentSelection } from './document-monaco-binding'
import { BotBadgeAvatar } from './DocumentSuggestionRow'
import {
  buildRefineInstruction,
  formatSelectionScope,
  isImeComposing,
  type PendingSuggestion,
  type SuggestionRunner
} from './document-suggestion-runner'

const REFINE_MAX = 500

/** A bot's proposal anchored beneath the selected passage. Accepting makes it the viewer's own edit. */
export function DocumentSuggestionBlock({
  suggestion,
  liveText,
  runner,
  canRequest = true,
  apply,
  onSuggested,
  onClose
}: {
  suggestion: PendingSuggestion
  /** Current text under the Yjs anchor, or null if deleted; omit in standalone renders. */
  liveText?: string | null
  /** Optional runner enabling inline Refine and Re-draft on updated text. */
  runner?: SuggestionRunner
  /** False while offline or otherwise unable to ask the Bot for another draft. */
  canRequest?: boolean
  /** False when the text under the selection is no longer what the bot was shown. */
  apply: (selection: DocumentSelection, replacement: string) => boolean
  onSuggested?: (next: PendingSuggestion) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [applyFailed, setApplyFailed] = useState(false)
  const [refining, setRefining] = useState(false)
  const [refineText, setRefineText] = useState('')
  const acceptedRef = useRef(false)

  const { bot, instruction, replacement, selection } = suggestion
  const liveDrifted = liveText !== undefined && (liveText === null || liveText !== selection.text)
  const stale = applyFailed || liveDrifted
  const scopeLabel = formatSelectionScope(selection, t)
  const drafting = runner?.drafting ?? false
  const canRedraft =
    Boolean(runner && onSuggested && canRequest && liveText) &&
    (liveText?.length ?? 0) <= DOCUMENT_SUGGESTION_EXCERPT_MAX

  const handleAccept = (): void => {
    if (acceptedRef.current || stale || drafting) {
      return
    }
    if (apply(selection, replacement)) {
      acceptedRef.current = true
      onClose()
    } else {
      setApplyFailed(true)
    }
  }

  const handleRefineSubmit = (): void => {
    if (!runner || !onSuggested || !refineText.trim() || drafting) {
      return
    }
    const followUp = refineText.trim()
    const combined = buildRefineInstruction(instruction, followUp)
    void runner.run(bot, selection, combined, followUp, (updated) => {
      setRefining(false)
      setRefineText('')
      onSuggested(updated)
    })
  }

  return (
    <section
      data-document-suggestion=""
      data-inline-bot-zone="review"
      aria-label={t('collaboration.documents.suggestionFrom', 'Suggestion from {{bot}}', {
        bot: bot.name
      })}
      className="grid gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <BotBadgeAvatar bot={bot} size="xs" />
          <span className="shrink-0 whitespace-nowrap font-semibold">{bot.name}</span>
          <span className="whitespace-nowrap text-settings-caption text-muted-foreground">
            · {scopeLabel} · {t('collaboration.documents.proposedEdit', 'Proposed edit')}
          </span>
        </div>
        <span className="shrink-0 whitespace-nowrap text-settings-caption text-muted-foreground">
          {t('collaboration.documents.privateDraft', 'Private draft')}
        </span>
      </div>

      <p className="text-settings-detail break-words text-muted-foreground">“{instruction}”</p>

      {stale ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-status-warning-background px-2 py-1 text-settings-caption text-foreground"
        >
          <span>
            {t(
              'collaboration.documents.suggestionStale',
              'The selected text changed. Select it again to ask for a new suggestion.'
            )}
          </span>
          {canRedraft && runner && onSuggested && liveText ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={drafting}
              onClick={() => {
                const refreshed: DocumentSelection = { ...selection, text: liveText }
                void runner.run(bot, refreshed, instruction, instruction, (updated) => {
                  setApplyFailed(false)
                  onSuggested(updated)
                })
              }}
            >
              {t('collaboration.documents.redraftSuggestion', 'Re-draft on updated text')}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid max-h-60 gap-1 overflow-y-auto scrollbar-sleek font-mono text-settings-detail leading-relaxed">
        <div className="document-diff-del flex gap-2 rounded-sm px-2 py-1 text-muted-foreground">
          <span aria-hidden className="select-none font-semibold text-destructive">
            −
          </span>
          <del className="min-w-0 flex-1 break-words whitespace-pre-wrap">{selection.text}</del>
        </div>
        <div className="document-diff-add flex gap-2 rounded-sm px-2 py-1 text-foreground">
          <span aria-hidden className="select-none font-semibold text-status-success">
            +
          </span>
          <ins className="min-w-0 flex-1 break-words whitespace-pre-wrap no-underline">
            {replacement}
          </ins>
        </div>
      </div>

      {drafting && runner ? (
        <div className="flex items-center justify-between gap-2" role="status">
          <span className="text-settings-detail text-muted-foreground">
            {t('collaboration.documents.suggestionUpdating', '{{bot}} is updating the draft…', {
              bot: bot.name
            })}
          </span>
          <Button type="button" size="xs" variant="ghost" onClick={runner.cancel}>
            {t('collaboration.documents.cancel', 'Cancel')}
          </Button>
        </div>
      ) : refining && runner && onSuggested ? (
        <form
          className="flex min-w-0 items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            handleRefineSubmit()
          }}
        >
          <Input
            autoFocus
            density="compact"
            value={refineText}
            maxLength={REFINE_MAX}
            onChange={(event) => setRefineText(event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event)) {
                return
              }
              if (event.key === 'Escape') {
                event.stopPropagation()
                setRefining(false)
              } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                handleRefineSubmit()
              }
            }}
            aria-label={t('collaboration.documents.refineRequest', 'How should this draft change?')}
            placeholder={t(
              'collaboration.documents.refinePlaceholder',
              'Ask {{bot}} to adjust this draft…',
              { bot: bot.name }
            )}
            className="min-w-0 flex-1"
          />
          <Button type="submit" size="xs" variant="default" disabled={!refineText.trim()}>
            {t('collaboration.documents.updateDraft', 'Update')}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setRefining(false)}>
            {t('collaboration.documents.back', 'Back')}
          </Button>
        </form>
      ) : null}

      {runner?.error ? (
        <p role="alert" className="text-settings-caption text-destructive">
          {runner.error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-settings-divider pt-1.5">
        <div className="flex items-center gap-1">
          {stale ? (
            <Button type="button" size="xs" variant="ghost" onClick={onClose}>
              {t('collaboration.documents.dismissSuggestion', 'Dismiss')}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={drafting}
                onClick={handleAccept}
              >
                {t('collaboration.documents.acceptSuggestion', 'Accept')}
              </Button>
              {runner && onSuggested ? (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={drafting || !canRequest}
                  onClick={() => setRefining((value) => !value)}
                >
                  <Pencil aria-hidden />
                  {t('collaboration.documents.refineSuggestion', 'Refine')}
                </Button>
              ) : null}
              <Button type="button" size="xs" variant="ghost" onClick={onClose}>
                {t('collaboration.documents.rejectSuggestion', 'Reject')}
              </Button>
            </>
          )}
        </div>
        {!stale ? (
          <span className="text-settings-caption text-muted-foreground">
            {t(
              'collaboration.documents.applyDisclosure',
              'Only you see this until accepted · applies as your edit'
            )}
          </span>
        ) : null}
      </div>
    </section>
  )
}
