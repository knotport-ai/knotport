import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Translate } from '@/i18n/use-translate'
import {
  DOCUMENT_SUGGESTION_EXCERPT_MAX,
  DOCUMENT_SUGGESTION_NO_AGENT
} from '../../../../../shared/conversations/collaboration-document-local-wire'
import type { DocumentSelection } from './document-monaco-binding'
import type { DocumentReviewContext } from './document-review'
import {
  preferredSuggestionBot,
  rememberSuggestionBot,
  type SuggestionBot
} from './document-suggestion-bots'

export type ExplicitBotChoice = {
  account: string
  spaceId: string
  bot: SuggestionBot
}

export type ResolvedBotSelection = {
  activeBot: SuggestionBot | undefined
  revokedBotName: string | undefined
}

/**
 * Derives the effective Bot from explicit user intent, live authorized catalog, and remembered
 * preference. `explicitChoice === null` (not yet chosen) is distinct from deliberately choosing
 * `My default agent` (`botId: null`). Never silently redirects a revoked explicit choice.
 */
export function resolveBotSelection(input: {
  account: string
  spaceId: string
  bots: readonly SuggestionBot[]
  explicitChoice: ExplicitBotChoice | null
}): ResolvedBotSelection {
  const { account, spaceId, bots, explicitChoice } = input
  if (explicitChoice && explicitChoice.account === account && explicitChoice.spaceId === spaceId) {
    const live = bots.find((entry) => entry.botId === explicitChoice.bot.botId)
    return live
      ? { activeBot: live, revokedBotName: undefined }
      : { activeBot: undefined, revokedBotName: explicitChoice.bot.name }
  }
  return { activeBot: preferredSuggestionBot(spaceId, bots), revokedBotName: undefined }
}

export type PendingSuggestion = {
  selection: DocumentSelection
  bot: SuggestionBot
  instruction: string
  replacement: string
}

export type SuggestionRunner = {
  drafting: boolean
  error: string | null
  run: (
    bot: SuggestionBot,
    selection: DocumentSelection,
    instruction: string,
    displayInstruction: string,
    onDone: (next: PendingSuggestion) => void
  ) => Promise<void>
  cancel: () => void
  clearError: () => void
}

export const INSTRUCTION_MAX = 500

export function isImeComposing(event: React.KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229
}

export function formatSelectionScope(selection: DocumentSelection, t: Translate): string {
  const chars = t('collaboration.documents.scopeChars', '{{count}} chars', {
    count: selection.text.length
  })
  const scopeOnly = t('collaboration.documents.scopeSelectionOnly', 'Selection only')
  return `${chars} · ${scopeOnly}`
}

/** Builds a schema-valid (<= 500 chars) refinement request preserving prior intent when space permits. */
export function buildRefineInstruction(previous: string, followUp: string): string {
  const cleanFollowUp = followUp.trim().slice(0, INSTRUCTION_MAX)
  const combined = `${previous.trim()}\nFollow-up: ${cleanFollowUp}`
  return combined.length <= INSTRUCTION_MAX ? combined : cleanFollowUp
}

/** Runs local Bot draft requests with stale-response, permission, range, and document-switch guards. */
export function useDocumentSuggestionRunner({
  api,
  account,
  target,
  verifyBeforeSend
}: DocumentReviewContext & {
  verifyBeforeSend: (
    selection: DocumentSelection,
    botId: string | null
  ) => 'ok' | 'stale' | 'unavailable'
}): SuggestionRunner {
  const t = useTranslate()
  const [drafting, setDrafting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nextRequest = useRef(0)
  const activeRequest = useRef(0)
  const identity = `${account}:${target.spaceId}:${target.documentId}`
  const identityRef = useRef(identity)
  identityRef.current = identity

  useEffect(() => {
    const bound = { api, account, target }
    setDrafting(false)
    setError(null)
    return () => {
      if (activeRequest.current > 0) {
        activeRequest.current = 0
        void bound.api
          .cancelSuggestion({ ...bound.target, accountId: bound.account })
          .catch(() => undefined)
      }
    }
  }, [account, api, target])

  const cancel = useCallback((): void => {
    activeRequest.current = 0
    setDrafting(false)
    void api.cancelSuggestion({ ...target, accountId: account }).catch(() => undefined)
  }, [account, api, target])

  const clearError = useCallback((): void => {
    setError(null)
  }, [])

  const run: SuggestionRunner['run'] = async (
    bot,
    selection,
    instruction,
    displayInstruction,
    onDone
  ) => {
    const trimmed = instruction.trim().slice(0, INSTRUCTION_MAX)
    if (!trimmed) {
      return
    }
    const check = verifyBeforeSend(selection, bot.botId)
    if (check !== 'ok' || selection.text.length > DOCUMENT_SUGGESTION_EXCERPT_MAX) {
      setError(
        check === 'stale'
          ? t(
              'collaboration.documents.suggestionStale',
              'The selected text changed. Select it again to ask for a new suggestion.'
            )
          : t(
              'collaboration.documents.suggestionUnavailable',
              '{{bot}} could not draft a suggestion. Try again.',
              { bot: bot.name }
            )
      )
      return
    }
    const startIdentity = identityRef.current
    const current = nextRequest.current + 1
    nextRequest.current = current
    activeRequest.current = current
    setDrafting(true)
    setError(null)
    rememberSuggestionBot(target.spaceId, bot.botId)
    const result = await api
      .suggest({
        ...target,
        accountId: account,
        botId: bot.botId,
        instruction: trimmed,
        excerpt: selection.text
      })
      .catch(() => null)
    if (activeRequest.current !== current || identityRef.current !== startIdentity) {
      return
    }
    activeRequest.current = 0
    setDrafting(false)
    if (result?.ok) {
      if (verifyBeforeSend(selection, bot.botId) === 'unavailable') {
        return
      }
      onDone({
        selection,
        bot,
        instruction: displayInstruction.trim() || trimmed,
        replacement: result.value.text
      })
    } else {
      setError(
        result?.error.code === DOCUMENT_SUGGESTION_NO_AGENT
          ? t(
              'collaboration.documents.suggestionNoAgent',
              'No agent is set up on this computer for {{bot}}.',
              { bot: bot.name }
            )
          : t(
              'collaboration.documents.suggestionUnavailable',
              '{{bot}} could not draft a suggestion. Try again.',
              { bot: bot.name }
            )
      )
    }
  }

  return { drafting, error, run, cancel, clearError }
}
