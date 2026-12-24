import { Copy, IdCard, Loader2, Pin, PinOff, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import {
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { MuteMenuItem } from '@/components/sidebar/MuteMenuItem'
import { isContactPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { personStarKey } from '@/components/sidebar/pages/sidebar-star-keys'
import { StarMenuItem } from '@/components/sidebar/pages/StarMenuItem'
import type { ContactView, PersonId } from './people-view-model'
import type { People } from './use-people'
import { useConversationMute } from './use-conversation-mute'

export function PersonRowMenu({
  people,
  contact,
  accountId,
  onOpenDetails
}: {
  people: People
  contact: ContactView
  accountId: PersonId
  onOpenDetails?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const agents = people.activity.agentAccess.get(contact.id)
  const savingAgents = agents?.state.kind === 'pending'
  const cardPerm = people.activity.cardAccess.get(contact.id)
  const savingCard = cardPerm?.state.kind === 'pending'
  const removal = people.activity.removals.get(contact.id)
  const removing = removal?.kind === 'pending'
  const remove = t('people.card.remove', 'Remove contact')
  const handle = contact.handle
  const pinned = useAppStore((s) => isContactPinned(s.pinnedContactIds, contact.id))
  const mute = useConversationMute(contact.conversation ?? null)
  const togglePinnedContact = useAppStore((s) => s.togglePinnedContact)

  async function removeContact(): Promise<void> {
    if (
      await confirm({
        title: remove,
        description: t(
          'people.card.removeDetail',
          'You will no longer be each other’s contacts. To connect again, one of you sends a new request.'
        ),
        confirmLabel: t('people.card.removeShort', 'Remove'),
        cancelLabel: t('people.card.cancel', 'Cancel'),
        confirmVariant: 'destructive'
      })
    ) {
      if (await people.actions.remove(contact)) {
        useAppStore.getState().removePinnedContact(contact.id)
        useAppStore.getState().closeContactChatTab({ accountId, personId: contact.id })
      } else {
        toast.error(t('people.card.removeFailed', 'Could not remove this contact.'))
      }
    }
  }

  const permissionError =
    agents?.state.kind === 'failed'
      ? agents.state.message
      : cardPerm?.state.kind === 'failed'
        ? cardPerm.state.message
        : null

  return (
    <>
      {onOpenDetails ? (
        <ContextMenuItem onSelect={onOpenDetails}>
          <IdCard className="size-3.5" />
          {t('people.card.contactDetails', 'Contact details…')}
        </ContextMenuItem>
      ) : null}
      <StarMenuItem star={personStarKey(contact.id)} />
      <ContextMenuItem onSelect={() => togglePinnedContact(contact.id)}>
        {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
        {pinned ? t('sidebar.pin.unpin', 'Unpin') : t('sidebar.pin.pin', 'Pin')}
      </ContextMenuItem>
      {contact.conversation ? <MuteMenuItem muted={mute.muted} onToggle={mute.toggle} /> : null}
      {handle ? (
        <ContextMenuItem onSelect={() => void window.api.ui.writeClipboardText(handle)}>
          <Copy className="size-3.5" />
          {t('people.card.copyId', 'Copy Knotport ID')}
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuCheckboxItem
        checked={savingAgents ? agents.on : contact.agentsAllowed}
        disabled={savingAgents}
        onSelect={(event) => event.preventDefault()}
        onCheckedChange={(on) => people.actions.setUseMyAgents(contact, on)}
      >
        {t('people.card.useMyAgents', 'Use my agents')}
        {savingAgents ? <Loader2 className="ml-auto size-3.5 animate-spin" /> : null}
      </ContextMenuCheckboxItem>
      <ContextMenuCheckboxItem
        checked={savingCard ? cardPerm.on : (contact.cardAllowed ?? true)}
        disabled={savingCard}
        onSelect={(event) => event.preventDefault()}
        onCheckedChange={(on) => people.actions.setSeeMyCard(contact, on)}
      >
        {t('people.card.seeMyCard', 'See my card')}
        {savingCard ? <Loader2 className="ml-auto size-3.5 animate-spin" /> : null}
      </ContextMenuCheckboxItem>
      {permissionError ? (
        <ContextMenuLabel>
          <span className="block font-normal text-destructive" role="status">
            {permissionError}
          </span>
        </ContextMenuLabel>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuItem
        variant="destructive"
        disabled={removing}
        onSelect={() => void removeContact()}
      >
        {removing ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {removing ? t('people.card.removing', 'Removing…') : remove}
      </ContextMenuItem>
    </>
  )
}
