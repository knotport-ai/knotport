import type { ConversationSendPreparation } from '../use-conversation-outgoing'
import { appendChatDocuments } from '../../../../../shared/conversations/chat-document-attachments'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useCallback, useEffect, useRef, useState } from 'react'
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
  stageChatDocumentBatch,
  type StageDocumentInput,
  type StagedChatDocument
} from './chat-document-attachment-operations'
import type { DroppedChatFile } from './chat-file-intake'

export type StageDocumentsOutcome = {
  added: number
  skippedDirectories: number
  skippedTooLarge: boolean
  skippedTooMany: boolean
  failed: boolean
  notice: string | null
}

const EMPTY_OUTCOME: StageDocumentsOutcome = {
  added: 0,
  skippedDirectories: 0,
  skippedTooLarge: false,
  skippedTooMany: false,
  failed: false,
  notice: null
}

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
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const files = staged?.key === epochKey ? staged.items : []
  const filesRef = useRef(files)
  filesRef.current = files
  const activeNotice = notice?.key === epochKey ? notice.text : null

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

  const setScopedNotice = useCallback(
    (text: string | null) => {
      setNotice(text ? { key: epochKey, text } : null)
    },
    [epochKey]
  )

  const ensureFilesAvailable = useCallback(async (): Promise<boolean> => {
    const api = window.api?.collaboration
    if (!api || !conversationId || disabled) {
      return false
    }
    if (available === epochKey) {
      return true
    }
    const current = generation.current
    try {
      const result = await api.capabilities()
      if (generation.current === current && result.ok && result.value.files) {
        setAvailable(epochKey)
        return true
      }
    } catch {
      // Capability probe failed; report unavailable below.
    }
    return false
  }, [available, conversationId, disabled, epochKey])

  const select = async (): Promise<void> => {
    const api = window.api?.collaboration
    if (
      !api ||
      active.current ||
      available !== epochKey ||
      filesRef.current.length >= MAX_CHAT_DOCUMENT_ATTACHMENTS
    ) {
      return
    }
    const current = generation.current
    active.current = true
    setBusy(true)
    setScopedNotice(null)
    try {
      const selection = await requireCollaboration(api.files.select())
      if (selection && current === generation.current) {
        setStaged((prev) => {
          const base = prev?.key === epochKey ? prev.items : []
          return { key: epochKey, items: [...base, stageChatDocument(selection)] }
        })
      }
    } catch {
      toast.error(t('collaboration.files.selectFailed', 'Could not select a file.'))
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  const stageItems = useCallback(
    async (items: readonly StageDocumentInput[]): Promise<StageDocumentsOutcome> => {
      if (items.length === 0 || disabled) {
        return EMPTY_OUTCOME
      }
      if (!(await ensureFilesAvailable())) {
        const msg = t(
          'collaboration.files.unavailable',
          'File attachments are not available in this conversation right now.'
        )
        setScopedNotice(msg)
        return { ...EMPTY_OUTCOME, failed: true, notice: msg }
      }
      const current = generation.current
      const remainingSlots = Math.max(0, MAX_CHAT_DOCUMENT_ATTACHMENTS - filesRef.current.length)
      const skippedTooMany = items.length > remainingSlots
      const batch = await stageChatDocumentBatch(
        items.slice(0, remainingSlots),
        () => current === generation.current
      )
      if (current !== generation.current) {
        return EMPTY_OUTCOME
      }
      if (batch.addedDocs.length > 0) {
        setStaged((prev) => {
          const base = prev?.key === epochKey ? prev.items : []
          const next = [...base, ...batch.addedDocs].slice(0, MAX_CHAT_DOCUMENT_ATTACHMENTS)
          filesRef.current = next
          return { key: epochKey, items: next }
        })
      }
      let message: string | null = null
      if (skippedTooMany) {
        message = t(
          'collaboration.files.tooMany',
          'You can attach up to {{max}} files per message.',
          { max: MAX_CHAT_DOCUMENT_ATTACHMENTS }
        )
      } else if (batch.skippedDirectories > 0) {
        message = t(
          'conversations.files.foldersNotSupported',
          'Folders cannot be attached — drop or paste individual files instead.'
        )
      } else if (batch.skippedTooLarge) {
        message = t(
          'conversations.files.fileTooLarge',
          'Some files were skipped because they exceed the 25 MB size limit.'
        )
      } else if (batch.failed) {
        message = t('conversations.files.attachReadFailed', 'Some files could not be attached.')
      }
      setScopedNotice(message)
      return {
        added: batch.addedDocs.length,
        skippedDirectories: batch.skippedDirectories,
        skippedTooLarge: batch.skippedTooLarge,
        skippedTooMany,
        failed: batch.failed,
        notice: message
      }
    },
    [disabled, ensureFilesAvailable, epochKey, setScopedNotice, t]
  )

  const stagePaths = useCallback(
    (paths: readonly string[]) => stageItems(paths.map((filePath) => ({ kind: 'path', filePath }))),
    [stageItems]
  )

  const stageEntries = useCallback(
    (entries: readonly DroppedChatFile[]) =>
      stageItems(entries.map((entry) => ({ kind: 'entry', entry }))),
    [stageItems]
  )

  const publish = async (
    snapshot: readonly StagedChatDocument[] = filesRef.current
  ): Promise<ChatDocumentAttachment[] | null> => {
    if (snapshot.length === 0) {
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
      for (const document of snapshot) {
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
    notice: activeNotice,
    select,
    stagePaths,
    stageEntries,
    publish,
    remove: (selectionHandle: string) => {
      setStaged((prev) => {
        const base = prev?.key === epochKey ? prev.items : []
        const next = base.filter((file) => file.selection.selectionHandle !== selectionHandle)
        filesRef.current = next
        return { key: epochKey, items: next }
      })
      setScopedNotice(null)
    },
    clear: () => {
      filesRef.current = []
      setStaged(null)
      setScopedNotice(null)
    }
  }
}

export type ChatDocuments = ReturnType<typeof useChatDocuments>

export function prepareChatDocuments(
  documents: ChatDocuments,
  metadata: Record<string, unknown> | undefined
): ConversationSendPreparation | undefined {
  const snapshot = [...documents.files]
  if (!snapshot.length) {
    return undefined
  }
  return {
    documents: snapshot.map(({ selection: { name, sizeBytes } }) => ({ name, sizeBytes })),
    publish: async () => {
      const published = await documents.publish(snapshot)
      return published === null ? null : appendChatDocuments(metadata, published)
    }
  }
}
