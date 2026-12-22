import { useState } from 'react'
import { Bot as BotIcon, MessageSquarePlus } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { DocumentSelection } from './document-monaco-binding'
import type { SuggestionBot } from './document-suggestion-bots'
import {
  formatSelectionScope,
  INSTRUCTION_MAX,
  isImeComposing,
  type PendingSuggestion,
  type SuggestionRunner
} from './document-suggestion-runner'

export type { PendingSuggestion }

const DEFAULT_CHOICE = 'default'

export function BotBadgeAvatar({
  bot,
  size = 'xs'
}: {
  bot: SuggestionBot | undefined
  size?: 'xs' | 'sm'
}): React.JSX.Element {
  const cls =
    size === 'sm' ? 'size-5 shrink-0 rounded-sm text-3xs' : 'size-4 shrink-0 rounded-sm text-3xs'
  if (bot?.bot) {
    return <BotAvatar bot={bot.bot} className={cls} />
  }
  return <BotIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
}

export function SelectionActionPill({
  bot,
  canSuggest,
  canComment,
  offline,
  onAskBot,
  onComment
}: {
  bot: SuggestionBot | undefined
  canSuggest: boolean
  canComment: boolean
  offline: boolean
  onAskBot: () => void
  onComment: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!canSuggest && !canComment) {
    return null
  }
  const askTitle = offline
    ? t('collaboration.documents.askBotOffline', 'Reconnect to ask a Bot')
    : t('collaboration.documents.askBotTooltip', 'Ask {{bot}} to revise selection', {
        bot: bot?.name ?? t('collaboration.documents.suggestionBot', 'Bot')
      })
  return (
    <div
      data-selection-action-pill=""
      role="toolbar"
      aria-label={t('collaboration.documents.selectionActions', 'Selection actions')}
      className="inline-flex items-center gap-0.5 rounded-md bg-floating-surface p-0.5 shadow-floating"
      onMouseDown={(event) => event.preventDefault()}
    >
      {canSuggest ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={offline}
          title={askTitle}
          data-pill-ask-bot=""
          onClick={onAskBot}
        >
          <BotBadgeAvatar bot={bot} size="xs" />
          <span>{t('collaboration.documents.askBot', 'Ask Bot')}</span>
        </Button>
      ) : null}
      {canSuggest && canComment ? (
        <span aria-hidden className="mx-0.5 h-3.5 w-px bg-settings-divider" />
      ) : null}
      {canComment ? (
        <Button type="button" size="xs" variant="ghost" data-pill-comment="" onClick={onComment}>
          <MessageSquarePlus aria-hidden />
          <span>{t('collaboration.documents.commentSelectionAction', 'Comment')}</span>
        </Button>
      ) : null}
    </div>
  )
}

function AuthorizedBotPicker({
  bots,
  bot,
  onSelect
}: {
  bots: readonly SuggestionBot[]
  bot: SuggestionBot | undefined
  onSelect: (botId: string | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  if (bots.length <= 1 && bot) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-settings-body font-medium">
        <BotBadgeAvatar bot={bot} size="xs" />
        <span>{bot.name}</span>
      </span>
    )
  }
  return (
    <Select
      value={bot ? (bot.botId ?? DEFAULT_CHOICE) : ''}
      onValueChange={(value) => onSelect(value === DEFAULT_CHOICE ? null : value)}
    >
      <SelectTrigger
        size="xs"
        aria-label={t('collaboration.documents.suggestionBot', 'Bot')}
        className="max-w-44 shrink-0"
      >
        <SelectValue
          placeholder={t('collaboration.documents.chooseBotPlaceholder', 'Choose a Bot')}
        />
      </SelectTrigger>
      <SelectContent>
        {bots.map((entry) => (
          <SelectItem key={entry.botId ?? DEFAULT_CHOICE} value={entry.botId ?? DEFAULT_CHOICE}>
            <span className="inline-flex items-center gap-1.5">
              <BotBadgeAvatar bot={entry} size="xs" />
              <span>{entry.name}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Shown when the editor clicks Ask Bot before selecting text; never sends the whole document. */
export function DocumentSuggestionDiscover({
  bots,
  bot,
  revokedBotName,
  onChooseBot,
  hasParagraph,
  onSelectParagraph,
  onClose
}: {
  bots: readonly SuggestionBot[]
  bot: SuggestionBot | undefined
  revokedBotName?: string
  onChooseBot: (botId: string | null) => void
  hasParagraph: boolean
  onSelectParagraph: () => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (bots.length === 0) {
    return null
  }
  return (
    <div data-inline-bot-zone="discover" className="grid gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <AuthorizedBotPicker bots={bots} bot={bot} onSelect={onChooseBot} />
          <span className="truncate font-medium">
            {t('collaboration.documents.discoverHeading', 'Select text to draft a change')}
          </span>
        </div>
        <span className="shrink-0 whitespace-nowrap text-settings-caption text-muted-foreground">
          {t('collaboration.documents.scopeSelectionOnly', 'Selection only')}
        </span>
      </div>
      {revokedBotName ? (
        <p role="alert" className="text-settings-caption text-destructive">
          {t(
            'collaboration.documents.botRevoked',
            '{{bot}} is no longer available here. Choose another Bot to continue.',
            { bot: revokedBotName }
          )}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className="min-w-0 flex-1 text-settings-caption text-muted-foreground">
          {t(
            'collaboration.documents.discoverDetail',
            'Highlight any passage in the doc before asking. {{bot}} receives only selected text.',
            { bot: bot?.name ?? t('collaboration.documents.suggestionBot', 'Bot') }
          )}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {hasParagraph ? (
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={!bot}
              data-select-paragraph=""
              onClick={onSelectParagraph}
            >
              {t('collaboration.documents.selectCurrentParagraph', 'Select current paragraph')}
            </Button>
          ) : null}
          <Button type="button" size="xs" variant="ghost" onClick={onClose}>
            {t('collaboration.documents.cancel', 'Cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** Inline request form anchored directly below the selected text. */
export function DocumentSuggestionRow({
  selection,
  bots,
  bot,
  revokedBotName,
  onChooseBot,
  runner,
  onSuggested,
  onClose
}: {
  selection: DocumentSelection
  bots: readonly SuggestionBot[]
  bot: SuggestionBot | undefined
  revokedBotName?: string
  onChooseBot: (botId: string | null) => void
  runner: SuggestionRunner
  onSuggested: (suggestion: PendingSuggestion) => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [instruction, setInstruction] = useState('')
  if (bots.length === 0) {
    return null
  }
  const submit = (): void => {
    if (bot && !revokedBotName && instruction.trim() && !runner.drafting) {
      void runner.run(bot, selection, instruction, instruction, onSuggested)
    }
  }
  return (
    <div data-document-suggestion-row="" data-inline-bot-zone="ask" className="grid gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <AuthorizedBotPicker bots={bots} bot={bot} onSelect={onChooseBot} />
          <span className="whitespace-nowrap text-settings-caption text-muted-foreground">
            {formatSelectionScope(selection, t)}
          </span>
        </div>
        <span className="shrink-0 whitespace-nowrap text-settings-caption text-muted-foreground">
          {t('collaboration.documents.privateDraft', 'Private draft')}
        </span>
      </div>
      {revokedBotName ? (
        <p role="alert" className="text-settings-caption text-destructive">
          {t(
            'collaboration.documents.botRevoked',
            '{{bot}} is no longer available here. Choose another Bot to continue.',
            { bot: revokedBotName }
          )}
        </p>
      ) : null}
      {runner.drafting && bot ? (
        <div className="grid gap-1" role="status">
          <p className="text-settings-detail break-words text-muted-foreground">
            “{instruction.trim()}”
          </p>
          <div className="flex min-h-6 items-center justify-between gap-2">
            <span className="text-settings-body text-muted-foreground">
              {t('collaboration.documents.suggestionDrafting', '{{bot}} is drafting…', {
                bot: bot.name
              })}
            </span>
            <Button type="button" size="xs" variant="ghost" onClick={runner.cancel}>
              {t('collaboration.documents.cancel', 'Cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="flex min-w-0 items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <Input
            autoFocus
            density="compact"
            value={instruction}
            maxLength={INSTRUCTION_MAX}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event)) {
                return
              }
              if (event.key === 'Escape') {
                event.stopPropagation()
                onClose()
              } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                submit()
              }
            }}
            aria-label={t('collaboration.documents.suggestionRequest', 'What should change?')}
            placeholder={t('collaboration.documents.suggestionRequest', 'What should change?')}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            size="xs"
            variant="default"
            disabled={!bot || Boolean(revokedBotName) || !instruction.trim()}
          >
            {t('collaboration.documents.ask', 'Ask')}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={onClose}>
            {t('collaboration.documents.cancel', 'Cancel')}
          </Button>
        </form>
      )}
      {bot ? (
        <p className="text-settings-caption text-muted-foreground">
          {t(
            'collaboration.documents.suggestionDisclosure',
            '{{bot}} receives the selected text and your request. Nothing changes until you accept.',
            { bot: bot.name }
          )}
        </p>
      ) : null}
      {runner.error ? (
        <p role="alert" className="text-settings-caption text-destructive">
          {runner.error}
        </p>
      ) : null}
    </div>
  )
}
