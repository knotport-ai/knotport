import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { AvatarDescriptor } from '../../../../shared/conversations/people'
import { AccountAvatar } from './AccountAvatar'

export function EditorialProfileHeader({
  displayName,
  cleanHandle,
  avatar,
  avatarFallbackSeed,
  cleanHeadline,
  bio,
  isBuilding,
  compact,
  headerActions
}: {
  displayName: string
  cleanHandle: string | null
  avatar?: AvatarDescriptor
  avatarFallbackSeed?: string | null
  cleanHeadline: string | null
  bio?: string | null
  isBuilding: boolean
  compact: boolean
  headerActions?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="profile-identity">
      <div className="flex min-w-0 items-center gap-3.5">
        <AccountAvatar
          avatar={avatar}
          fallbackSeed={avatarFallbackSeed}
          name={displayName}
          className="profile-avatar shrink-0 text-sm"
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <p className="profile-name">{displayName}</p>
            {cleanHandle ? (
              <span className="profile-handle select-text">@{cleanHandle}</span>
            ) : null}
            {compact && cleanHeadline ? (
              <span className="profile-handle">{cleanHeadline}</span>
            ) : null}
          </div>
          {!compact && cleanHeadline ? <p className="mt-0.5">{cleanHeadline}</p> : null}
          {bio ? <p className="mt-1 whitespace-pre-wrap">{bio}</p> : null}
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
          ) : null}
        </div>
      </div>
      {headerActions ? <div className="profile-actions">{headerActions}</div> : null}
    </div>
  )
}
