import type { JSX } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { BotAvatarTile } from './BotAvatar'
import { botFaceSrc } from './bot-avatar-image'

// Three faces hint at a team of bots, the intro's fleet story in miniature.
const FACES = ['teammate-1', 'teammate-2', 'teammate-3']

/** The Bots section before the first bot: a raised card to create one. */
export function SidebarBotsEmptyState({ onNewBot }: { onNewBot: () => void }): JSX.Element {
  const t = useTranslate()

  return (
    <div
      data-bots-empty-card=""
      className="mx-2 rounded-[10px] bg-(--bots-onboarding-card) p-3 shadow-xs ring-1 ring-foreground/[0.08] ring-inset [--bots-onboarding-card:var(--background)] dark:shadow-none dark:ring-foreground/10 dark:[--bots-onboarding-card:color-mix(in_srgb,var(--foreground)_7%,var(--sidebar))]"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="flex shrink-0 -space-x-1" aria-hidden="true">
          {FACES.map((seed) => (
            <BotAvatarTile
              key={seed}
              src={botFaceSrc(seed)}
              fallback=""
              className="size-5 ring-2 ring-(--bots-onboarding-card)"
            />
          ))}
        </span>
        <div className="max-w-full grow basis-16 text-[13px] leading-tight font-semibold break-words text-foreground">
          {t('bots.section.emptyCardTitle', 'Your AI teammate')}
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" onClick={onNewBot}>
          <Plus />
          {t('bots.section.newBot', 'New bot')}
        </Button>
      </div>
    </div>
  )
}
