import { ipcMain } from 'electron'
import { collaborationRoute } from '../../shared/conversations/collaboration-wire'
import type { WithSyncAuth } from '../people/people-account-ops'
import {
  collaborationFailure,
  type collaborationCloudClient
} from '../people/collaboration-cloud-client'
import { isTrustedUIRendererMainFrame } from './ui'
import { registerCollaborationDocumentDrafts } from './collaboration-document-drafts'
import type { LocalBotGenerationDeps } from '../text-generation/local-bot-generation'
import { documentSummarySchema } from '../../shared/conversations/collaboration-document-wire'
import {
  COLLABORATION_DOCUMENT_SUGGEST_CANCEL_CHANNEL,
  COLLABORATION_DOCUMENT_SUGGEST_CHANNEL,
  DOCUMENT_SUGGESTION_UNAVAILABLE,
  type CollaborationDocumentSuggestionTarget,
  collaborationDocumentSuggestionInput,
  collaborationDocumentSuggestionTarget
} from '../../shared/conversations/collaboration-document-local-wire'

export function registerDocumentIpc(
  account: () => string | null,
  currentEpoch: () => number,
  withAuth: WithSyncAuth,
  call: ReturnType<typeof collaborationCloudClient>,
  generation: LocalBotGenerationDeps
) {
  const suggestions = new Map<string, AbortController>()
  const suggestionKey = (senderId: number, target: CollaborationDocumentSuggestionTarget): string =>
    JSON.stringify([senderId, target.accountId, target.spaceId, target.documentId])

  ipcMain.handle(COLLABORATION_DOCUMENT_SUGGEST_CANCEL_CHANNEL, (event, raw: unknown) => {
    const target = collaborationDocumentSuggestionTarget.safeParse(raw)
    if (isTrustedUIRendererMainFrame(event) && target.success) {
      suggestions.get(suggestionKey(event.sender.id, target.data))?.abort()
    }
  })

  ipcMain.handle(COLLABORATION_DOCUMENT_SUGGEST_CHANNEL, async (event, raw: unknown) => {
    if (!isTrustedUIRendererMainFrame(event)) {
      return collaborationFailure('FORBIDDEN', 403)
    }
    const input = collaborationDocumentSuggestionInput.safeParse(raw)
    if (!input.success) {
      return collaborationFailure('INVALID_REQUEST', 400)
    }
    const { accountId, spaceId, documentId } = input.data
    const epoch = currentEpoch()
    const isCurrent = () => account() === accountId && currentEpoch() === epoch
    const route = collaborationRoute('documents.get')
    if (!route || !isCurrent()) {
      return collaborationFailure('ACCOUNT_CHANGED', 409)
    }
    const key = suggestionKey(event.sender.id, input.data)
    const controller = new AbortController()
    suggestions.get(key)?.abort()
    suggestions.set(key, controller)
    try {
      const result = await withAuth((auth) =>
        isCurrent()
          ? call(auth, route, { spaceId, documentId })
          : Promise.resolve(collaborationFailure('ACCOUNT_CHANGED', 409))
      )
      if (!isCurrent() || result.status === 'off') {
        return collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
      }
      if (!result.value.ok) {
        return result.value
      }
      const document = documentSummarySchema.safeParse(result.value.value)
      if (!document.success || !document.data.permissions.write) {
        return collaborationFailure('FORBIDDEN', 403)
      }
      const { generateDocumentSuggestion } =
        await import('../collaboration/documents/document-suggestion')
      return isCurrent()
        ? await generateDocumentSuggestion(input.data, {
            deps: generation,
            isCurrent,
            signal: controller.signal
          })
        : collaborationFailure('ACCOUNT_CHANGED', 409)
    } catch {
      return collaborationFailure(DOCUMENT_SUGGESTION_UNAVAILABLE, 503)
    } finally {
      if (suggestions.get(key) === controller) {
        suggestions.delete(key)
      }
    }
  })

  const drafts = registerCollaborationDocumentDrafts(
    account,
    async (accountId, { spaceId, documentId }) => {
      const route = collaborationRoute('documents.get')
      const epoch = currentEpoch()
      if (!route || account() !== accountId) {
        return
      }
      const result = await withAuth((auth) =>
        currentEpoch() === epoch && account() === accountId
          ? call(auth, route, { spaceId, documentId })
          : Promise.resolve(collaborationFailure('ACCOUNT_CHANGED', 409))
      )
      if (result.status !== 'ok') {
        return
      }
      if (result.value.ok) {
        return documentSummarySchema.parse(result.value.value)
      }
      const { code, status } = result.value.error
      return [403, 404].includes(status) && code !== 'COLLABORATION_UNAVAILABLE' ? null : undefined
    }
  )
  return {
    ...drafts,
    accountChanged(): void {
      for (const controller of suggestions.values()) {
        controller.abort()
      }
      drafts.accountChanged()
    }
  }
}
