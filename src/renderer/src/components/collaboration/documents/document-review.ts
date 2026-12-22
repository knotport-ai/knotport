import { getIntlLocale } from '@/i18n/i18n'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import type { CollaborationDocumentTarget } from '../../../../../shared/conversations/collaboration-document-wire'

export type DocumentReviewContext = {
  api: CollaborationApi['documents']
  account: string
  target: CollaborationDocumentTarget
}

export function documentReviewTime(iso: string): string {
  return new Intl.DateTimeFormat(getIntlLocale(), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(iso))
}
