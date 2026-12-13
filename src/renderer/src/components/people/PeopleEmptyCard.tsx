import { UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import { BotAvatarTile } from '../bots/BotAvatar'

// Three faces hint at people to add, as the Bots card's do for bots.
const EMPTY_FACES = ['people-empty-1', 'people-empty-2', 'people-empty-3']

export function PeopleEmptyCard({ onAdd }: { onAdd: () => void }): React.JSX.Element {
  const t = useTranslate()
  // Opaque fill (not alpha) so the faces' ring can match the card and leave no halo.
  return (
    <div
      data-people-empty-card=""
      className="mx-1 rounded-[10px] bg-(--people-empty-card) p-2.5 shadow-xs ring-1 ring-foreground/[0.08] ring-inset [--people-empty-card:var(--background)] dark:shadow-none dark:ring-foreground/10 dark:[--people-empty-card:color-mix(in_srgb,var(--foreground)_7%,var(--sidebar))]"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="flex shrink-0 -space-x-1" aria-hidden="true">
          {EMPTY_FACES.map((seed) => (
            <BotAvatarTile
              key={seed}
              src={generatedAvatar('glass', seed, false).src}
              fallback=""
              className="size-5 ring-2 ring-(--people-empty-card)"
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
      </div>
    </div>
  )
}
