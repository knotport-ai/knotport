// Makes a new link and puts it on the clipboard: a link can only be copied in the moment it is made.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import { writeAccountClipboardText } from '../app-rail/account-clipboard'
import { getChatClientStore } from '../people/chat-client-store'
import { groupInviteErrorSentence, inviteErrorSentence } from './invite-copy'
import { settledInviteCall } from './invite-call'
import { openGroupInvites, openPersonalInvites } from './invite-dialog-store'
import { inThisInviteSession } from './invite-session'

/** Copies without throwing; false when this window has no clipboard. */
export async function copyInviteText(text: string): Promise<boolean> {
  try {
    await writeAccountClipboardText(text)
    return true
  } catch {
    return false
  }
}

function copiedToast(onManage: () => void): void {
  toast.success(translate('bots.groups.inviteCopied', 'Invite link copied'), {
    action: {
      label: translate('invites.manage', 'Manage links'),
      onClick: inThisInviteSession(onManage)
    }
  })
}

/** Returns what went wrong, or null once the link is on the clipboard. */
export async function copyNewGroupInvite(conversationId: ConversationId): Promise<string | null> {
  const created = await settledInviteCall(
    getChatClientStore().api?.createGroupInvite({ conversationId })
  )
  if (!created.ok) {
    return groupInviteErrorSentence(translate, created.error)
  }
  if (!created.value.url || !(await copyInviteText(created.value.url))) {
    return translate('appRail.inviteLinkCopyFailed', 'Could not copy invite link.')
  }
  copiedToast(() => openGroupInvites(conversationId))
  return null
}

export async function copyNewPersonalInvite(): Promise<string | null> {
  const created = await settledInviteCall(window.api?.invites?.createPersonal({}))
  if (!created.ok) {
    return inviteErrorSentence(translate, created.error)
  }
  if (!(await copyInviteText(created.value.url))) {
    return translate('appRail.inviteLinkCopyFailed', 'Could not copy invite link.')
  }
  copiedToast(openPersonalInvites)
  return null
}
