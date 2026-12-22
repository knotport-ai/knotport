import { useSyncExternalStore } from 'react'
import { Share2 } from 'lucide-react'
import { usePeople } from '@/components/people/use-people'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useCollaborationShares } from './SharedWithMeTab'
import { ShareInNetworkDialog, type NetworkShareTarget } from './ShareInNetworkDialog'

type OpenShare = { target: NetworkShareTarget; accountId: string }
let current: OpenShare | null = null
const listeners = new Set<() => void>()

function update(next: OpenShare | null): void {
  current = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function openShareInNetwork(target: NetworkShareTarget, accountId: string): void {
  update({ target, accountId })
}

export function ShareInNetworkMenuItem({
  target,
  contextMenu = false
}: {
  target: NetworkShareTarget
  contextMenu?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { snapshot } = usePeople()
  const accountId = snapshot.kind === 'ready' ? snapshot.accountId : null
  const available = useCollaborationShares(accountId)
  if (!available || !accountId) {
    return null
  }
  const MenuItem = contextMenu ? ContextMenuItem : DropdownMenuItem
  return (
    <MenuItem onSelect={() => openShareInNetwork(target, accountId)}>
      <Share2 className="size-3.5" aria-hidden />
      {t('collaboration.shares.shareInNetwork', 'Share in Network')}
    </MenuItem>
  )
}

export function ShareInNetworkDialogHost(): React.JSX.Element | null {
  const opened = useSyncExternalStore(subscribe, () => current)
  const { snapshot } = usePeople()
  if (!opened || snapshot.kind !== 'ready' || snapshot.accountId !== opened.accountId) {
    return null
  }
  return (
    <ShareInNetworkDialog
      key={`${opened.accountId}:${opened.target.id}`}
      target={opened.target}
      contacts={snapshot.contacts}
      onClose={() => update(null)}
    />
  )
}
