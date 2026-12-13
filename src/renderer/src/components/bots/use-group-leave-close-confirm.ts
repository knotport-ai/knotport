import { useContext } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ConfirmationDialogContext,
  type ConfirmationDialogOptions
} from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'

/** Asks before leaving or closing a shared group: neither can be undone from this side. */
export function useGroupLeaveCloseConfirm(): {
  confirmLeave: (group: GroupConversationView) => Promise<boolean>
  confirmClose: (group: GroupConversationView) => Promise<boolean>
} {
  const t = useTranslate()
  // Why the bare context: rows rendered outside the provider (tests, isolated surfaces) just refuse.
  const context = useContext(ConfirmationDialogContext)
  const confirm = (options: ConfirmationDialogOptions): Promise<boolean> =>
    context ? context(options) : Promise.resolve(false)
  const selfId = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.userId)
  return {
    confirmLeave: (group) => {
      // Leaving a closed group only removes it from this list.
      if (group.closedAt) {
        return Promise.resolve(true)
      }
      const owns = group.members.some(
        (m) => m.accountId === selfId && m.role === 'owner' && m.membershipState === 'active'
      )
      return confirm({
        title: t('bots.groups.leaveTitle', 'Leave {{name}}?', { name: group.title }),
        description: owns
          ? t(
              'bots.groups.leaveDescriptionOwner',
              'You stop getting its messages and your bots leave with you. Another member becomes the owner.'
            )
          : t(
              'bots.groups.leaveDescription',
              'You stop getting its messages and your bots leave with you.'
            ),
        confirmLabel: t('bots.groups.leaveGroup', 'Leave group'),
        confirmVariant: 'destructive'
      })
    },
    confirmClose: (group) =>
      confirm({
        title: t('bots.groups.closeTitle', 'Close {{name}}?', { name: group.title }),
        description: t(
          'bots.groups.closeDescription',
          'Everyone can still read past messages, but no one can send new ones.'
        ),
        confirmLabel: t('bots.groups.closeGroup', 'Close group'),
        confirmVariant: 'destructive'
      })
  }
}
