import { UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import { BotAvatarTile } from '../bots/BotAvatar'
import { openJoinInvite } from '../invites/invite-dialog-store'
import { invitesOffered } from '../invites/invites-offered'

// Three faces hint at people to add, as the Bots card's do for bots.
const EMPTY_FACES = ['people-empty-1', 'people-empty-2', 'people-empty-3']

export function PeopleEmptyCard({ onAdd }: { onAdd: () => void }): React.JSX.Element {
  const t = useTranslate()
  // Opaque fill (not alpha) so the faces' ring can match the card and leave no halo.
  return (
    <div
      data-people-empty-card=""
      className="mx-1 rounded-[10px] bg-surface-raised p-2.5 shadow-surface-raised"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="flex shrink-0 gap-0.5" aria-hidden="true">
          {EMPTY_FACES.map((seed) => (
            <BotAvatarTile
              key={seed}
              src={generatedAvatar('glass', seed, false).src}
              fallback=""
              className="size-5"
            />
          ))}
        </span>
        <div className="max-w-full grow basis-16 text-[13px] leading-4.5 font-semibold break-words text-foreground">
          {t('people.section.emptyTitle', 'Add the people you work with')}
        </div>
      </div>
      <p className="mt-1 text-xs leading-4 text-muted-foreground">
        {t(
          'people.section.emptyDetail',
          'See when they are online and choose who can use your agents.'
        )}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" onClick={onAdd}>
          <UserPlus className="size-3.5" />
          {t('people.add.title', 'Add a person')}
        </Button>
        {invitesOffered() ? (
          <Button type="button" variant="ghost-muted" size="xs" onClick={() => openJoinInvite()}>
            {t('invites.join.title', 'Join with an invite')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
