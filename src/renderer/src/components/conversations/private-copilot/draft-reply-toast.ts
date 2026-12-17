import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

export function showDraftReplyToast(undo: () => void): void {
  toast.success(translate('privateCopilot.draftAdded', 'Added draft reply to composer'), {
    action: { label: translate('common.undo', 'Undo'), onClick: undo }
  })
}
