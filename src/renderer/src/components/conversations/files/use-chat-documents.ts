import type { ConversationSendPreparation } from '../use-conversation-outgoing'
import { appendChatDocuments } from '../../../../../shared/conversations/chat-document-attachments'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import {
  MAX_CHAT_DOCUMENT_ATTACHMENTS,
  type ChatDocumentAttachment
} from '../../../../../shared/conversations/chat-document-attachments'
import {
  publishChatDocument,
  stageChatDocument,
  type StagedChatDocument
} from './chat-document-attachment-operations'

export function useChatDocuments({
  accountId,
  conversationId,
  kind,
  disabled
}: {
  accountId: string
  conversationId: string | null | undefined
  kind: 'direct' | 'group'
  disabled: boolean
}) {
  const t = useTranslate()
  const epochKey = JSON.stringify([accountId, conversationId, disabled])
  const generation = useRef(0)
  const active = useRef(false)
  const [available, setAvailable] = useState<string | null>(null)
  const [staged, setStaged] = useState<{ key: string; items: StagedChatDocument[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const files = staged?.key === epochKey ? staged.items : []

  useEffect(() => {
    const current = ++generation.current
    const api = window.api?.collaboration
    if (!api || !conversationId || disabled) {
      return
    }
    void api
      .capabilities()
      .then((result) => {
        if (generation.current === current && result.ok && result.value.files) {
          setAvailable(epochKey)
        }
      })
      .catch(() => {})
    return () => {
      generation.current += 1
    }
  }, [conversationId, disabled, epochKey])

  const select = async (): Promise<void> => {
    const api = window.api?.collaboration
    if (
      !api ||
      active.current ||
      available !== epochKey ||
      files.length >= MAX_CHAT_DOCUMENT_ATTACHMENTS
    ) {
      return
    }
    const current = generation.current
    active.current = true
    setBusy(true)
    try {
      const selection = await requireCollaboration(api.files.select())
      if (selection && current === generation.current) {
        setStaged({ key: epochKey, items: [...files, stageChatDocument(selection)] })
      }
    } catch {
      toast.error(t('collaboration.files.selectFailed', 'Could not select a file.'))
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  const publish = async (): Promise<ChatDocumentAttachment[] | null> => {
    if (files.length === 0) {
      return []
    }
    const api = window.api?.collaboration
    if (!api || !conversationId || active.current || disabled) {
      return null
    }
    const current = generation.current
    active.current = true
    setBusy(true)
    try {
      const space = await requireCollaboration(
        kind === 'direct'
          ? api.spaces.ensureDirect({ conversationId, operationId: createNonSecureContextUuid() })
          : api.spaces.ensureGroup({ conversationId, operationId: createNonSecureContextUuid() })
      )
      const result: ChatDocumentAttachment[] = []
      for (const document of files) {
        if (current !== generation.current) {
          return null
        }
        result.push(await publishChatDocument(space.spaceId, document))
      }
      return current === generation.current ? result : null
    } catch {
      toast.error(
        t('collaboration.files.attachFailed', 'Could not attach the file. Try sending again.')
      )
      return null
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  return {
    files,
    busy,
    available: available === epochKey,
    select,
    publish,
    remove: (selectionHandle: string) =>
      setStaged({
        key: epochKey,
        items: files.filter((file) => file.selection.selectionHandle !== selectionHandle)
      }),
    clear: () => setStaged(null)
  }
}

export type ChatDocuments = ReturnType<typeof useChatDocuments>

export function prepareChatDocuments(
  documents: ChatDocuments,
  metadata: Record<string, unknown> | undefined
): ConversationSendPreparation | undefined {
  if (!documents.files.length) {
    return undefined
  }
  return {
    names: documents.files.map(({ selection }) => selection.name),
    publish: async () => {
      const published = await documents.publish()
      return published === null ? null : appendChatDocuments(metadata, published)
    }
  }
}
