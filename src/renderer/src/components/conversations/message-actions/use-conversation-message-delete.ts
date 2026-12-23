import { useCallback } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  beginConversationMessageDeletes,
  deleteConversationMessages,
  settleConversationMessageDelete
} from './conversation-message-state-store'

/** 'everyone' removes it on the server; 'me' hides a delivered message on this device only.
 *  Unset for a message nobody else has (queued, failed or local). */
export type ConversationMessageDeleteScope = 'everyone' | 'me'

type DeletableSummary = {
  id: string
  canDiscardOutbox?: boolean
  deleteScope?: ConversationMessageDeleteScope
}

/** Resolves to an error sentence, or null once the server deleted the message for everyone. */
export type DeleteForEveryone = (messageId: string) => Promise<string | null>

export function useConversationMessageDelete({
  scopeKey,
  messageById,
  onDiscardOutbox,
  onDeleteForEveryone,
  onRemoved
}: {
  scopeKey: string
  messageById: ReadonlyMap<string, DeletableSummary>
  onDiscardOutbox?: (messageId: string) => void
  onDeleteForEveryone?: DeleteForEveryone
  onRemoved: (ids: readonly string[]) => void
}) {
  const t = useTranslate()
  const deleteScope = useCallback(
    (id: string): ConversationMessageDeleteScope | undefined => {
      const scope = messageById.get(id)?.deleteScope
      return scope === 'everyone' && !onDeleteForEveryone ? 'me' : scope
    },
    [messageById, onDeleteForEveryone]
  )

  const deleteMessageList = useCallback(
    async (ids: readonly string[]): Promise<void> => {
      const shared = onDeleteForEveryone ? ids.filter((id) => deleteScope(id) === 'everyone') : []
      const local = ids.filter((id) => !shared.includes(id))
      for (const id of local) {
        if (messageById.get(id)?.canDiscardOutbox) {
          onDiscardOutbox?.(id)
        }
      }
      // Every row leaves at once, including those the server has yet to delete.
      deleteConversationMessages(scopeKey, local)
      beginConversationMessageDeletes(scopeKey, shared)
      if (ids.length > 0) {
        onRemoved(ids)
      }
      const results = await Promise.all(
        shared.map(async (id) => {
          let error: string | null | undefined
          try {
            error = await onDeleteForEveryone?.(id)
          } finally {
            // A message the server kept comes back, so nobody believes it is gone.
            settleConversationMessageDelete(scopeKey, id, error === null)
          }
          return { id, error }
        })
      )
      const count = local.length + results.filter((r) => r.error === null).length
      if (count > 0) {
        toast.success(
          count === 1
            ? t('conversations.messageMenu.deletedOneToast', 'Message deleted')
            : t('conversations.messageMenu.deletedManyToast', '{{count}} messages deleted', {
                count
              })
        )
      }
      const failure = results.find((r) => r.error)
      if (failure?.error) {
        toast.error(
          t(
            'conversations.messageMenu.deleteFailedToast',
            'Couldn’t delete the message: {{reason}}',
            {
              reason: failure.error
            }
          )
        )
      }
    },
    [deleteScope, messageById, onDeleteForEveryone, onDiscardOutbox, onRemoved, scopeKey, t]
  )

  return { deleteMessageList, deleteScope }
}
