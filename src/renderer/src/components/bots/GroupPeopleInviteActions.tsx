import { Link2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import { openGroupInvites } from '../invites/invite-dialog-store'

/** Beside the members of a group this account may invite people to. */
export function GroupPeopleInviteActions({
  conversationId,
  onCopy
}: {
  conversationId: ConversationId
  onCopy: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex shrink-0 items-center">
      <Button type="button" variant="ghost-muted" size="xs" onClick={onCopy}>
        <Link2 className="size-3" />
        {t('bots.groups.copyInviteLink', 'Copy invite link')}
      </Button>
      <Button
        type="button"
        variant="ghost-muted"
        size="xs"
        onClick={() => openGroupInvites(conversationId)}
      >
        {t('invites.manage', 'Manage links')}
      </Button>
    </div>
  )
}
