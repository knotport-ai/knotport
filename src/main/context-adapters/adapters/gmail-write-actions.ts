import type { z } from 'zod'
import type { ContextWriteAction } from '../../../shared/context-adapters/types'
import type { ContextWriteResult } from '../context-adapter'
import {
  encodeRawMimeMessage,
  GmailDraftResponseSchema,
  GmailSendResponseSchema,
  GmailThreadModifyResponseSchema
} from './gmail-message-normalizer'

export const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me'

export type GmailPostJson = <T>(
  url: string,
  accessToken: string,
  body: Record<string, unknown>,
  schema: z.ZodType<T>
) => Promise<T>

export async function executeGmailWriteAction(params: {
  accountId: string
  accessToken: string
  action: ContextWriteAction
  postJson: GmailPostJson
}): Promise<ContextWriteResult> {
  const { accountId, accessToken, action, postJson } = params

  switch (action.action) {
    case 'send_email': {
      const to = String(action.payload.to ?? '').trim()
      const subject = String(action.payload.subject ?? '').trim()
      const body = String(action.payload.body ?? '')
      if (!to || !subject) {
        throw new Error('send_email requires "to" and "subject"')
      }
      const raw = encodeRawMimeMessage({ to, subject, body })
      const threadId =
        typeof action.payload.threadId === 'string' ? action.payload.threadId : undefined
      const sent = await postJson(
        `${GMAIL_API_BASE}/messages/send`,
        accessToken,
        { raw, ...(threadId ? { threadId } : {}) },
        GmailSendResponseSchema
      )
      return {
        ok: true,
        itemId: `gmail:${accountId}:${sent.id}`,
        sourceUrl: `https://mail.google.com/mail/u/0/#sent/${sent.id}`,
        data: { messageId: sent.id, threadId: sent.threadId }
      }
    }

    case 'create_draft': {
      const to = String(action.payload.to ?? '').trim()
      const subject = String(action.payload.subject ?? '').trim()
      const body = String(action.payload.body ?? '')
      const raw = encodeRawMimeMessage({ to, subject, body })
      const threadId =
        typeof action.payload.threadId === 'string' ? action.payload.threadId : undefined
      const draft = await postJson(
        `${GMAIL_API_BASE}/drafts`,
        accessToken,
        { message: { raw, ...(threadId ? { threadId } : {}) } },
        GmailDraftResponseSchema
      )
      return {
        ok: true,
        itemId: draft.message?.id ? `gmail:${accountId}:${draft.message.id}` : undefined,
        data: { draftId: draft.id, messageId: draft.message?.id }
      }
    }

    case 'archive_thread': {
      const threadId = String(action.payload.threadId ?? '').trim()
      if (!threadId) {
        throw new Error('archive_thread requires "threadId"')
      }
      const modified = await postJson(
        `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}/modify`,
        accessToken,
        { removeLabelIds: ['INBOX'] },
        GmailThreadModifyResponseSchema
      )
      return {
        ok: true,
        data: { threadId: modified.id, archived: true }
      }
    }

    default:
      throw new Error(`Unsupported Gmail write action: ${action.action}`)
  }
}
