import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { AvatarDescriptor } from '../../../../shared/conversations/people'
import { AccountAvatar } from './AccountAvatar'

export function EditorialProfileHeader({
  displayName,
  cleanHandle,
  avatar,
  avatarFallbackSeed,
  cleanHeadline,
  metadataSubtitle,
  isBuilding,
  compact,
  headerActions
}: {
  displayName: string
  cleanHandle: string | null
  avatar?: AvatarDescriptor
  avatarFallbackSeed?: string | null
  cleanHeadline: string | null
  metadataSubtitle: string
  isBuilding: boolean
  compact: boolean
  headerActions?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border-b border-border/50',
        compact ? 'pb-3' : 'px-5 pt-4.5 pb-3.5'
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <AccountAvatar
          avatar={avatar}
          fallbackSeed={avatarFallbackSeed}
          name={displayName}
          className="size-10 shrink-0 text-sm"
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <p className="truncate text-sm font-semibold text-foreground">{displayName}</p>
            {cleanHandle ? (
              <span className="truncate font-mono text-xs text-muted-foreground select-text">
                @{cleanHandle}
              </span>
            ) : null}
          </div>
          {cleanHeadline ? (
            <p className="mt-0.5 truncate text-xs text-foreground/80">{cleanHeadline}</p>
          ) : null}
          {isBuilding ? (
            <p className="mt-0.5 inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
              <Loader2
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>
                {t('settings.profileCard.syncingFromMd', 'Syncing from local .md files…')}
              </span>
            </p>
          ) : metadataSubtitle ? (
            <p className="mt-0.5 truncate text-2xs text-muted-foreground tabular-nums">
              {metadataSubtitle}
            </p>
          ) : null}
        </div>
      </div>
      {headerActions ? (
        <div className="flex shrink-0 items-center gap-1.5">{headerActions}</div>
      ) : null}
    </div>
  )
}
