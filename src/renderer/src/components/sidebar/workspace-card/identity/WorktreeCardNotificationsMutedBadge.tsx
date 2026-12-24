import { MutedIndicator } from '@/components/sidebar/MutedIndicator'
import { useAppStore } from '@/store'

/** Title-row bell-off mark for a worktree whose notifications the user muted; renders nothing otherwise. */
export function WorktreeCardNotificationsMutedBadge({
  worktreeId
}: {
  worktreeId: string
}): React.JSX.Element | null {
  // Boolean selector: a card re-renders only when its own mute flips.
  const muted = useAppStore((s) => s.notificationsMutedByWorktree?.[worktreeId] === true)
  return muted ? <MutedIndicator /> : null
}
