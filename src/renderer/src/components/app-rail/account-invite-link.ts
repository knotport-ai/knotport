import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'

const KNOTPORT_INVITE_BASE_URL = 'https://knotport.com/invite'

export function buildAccountInviteLink(identifier: string | null | undefined): string | null {
  const clean = identifier?.trim().replace(/^@+/, '') ?? ''
  if (!clean) {
    return null
  }
  return `${KNOTPORT_INVITE_BASE_URL}/${encodeURIComponent(clean)}`
}

export async function writeAccountClipboardText(text: string): Promise<void> {
  if (typeof window.api?.ui?.writeClipboardText === 'function') {
    await window.api.ui.writeClipboardText(text)
    return
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  throw new Error('Clipboard unavailable')
}

export async function copyAccountInviteLink(
  identifier: string | null | undefined,
  t: Translate
): Promise<boolean> {
  const link = buildAccountInviteLink(identifier)
  if (!link) {
    toast.error(t('appRail.inviteLinkCopyFailed', 'Could not copy invite link.'))
    return false
  }
  try {
    await writeAccountClipboardText(link)
    toast.success(t('appRail.inviteLinkCopied', 'Invite link copied'), { description: link })
    return true
  } catch {
    toast.error(t('appRail.inviteLinkCopyFailed', 'Could not copy invite link.'))
    return false
  }
}
