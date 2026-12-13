import React, { Suspense } from 'react'
import { Dices, Smile } from 'lucide-react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  MAX_REPO_MONOGRAM_CHARACTERS,
  sanitizeRepoMonogramText,
  type RepoIcon
} from '../../../../../shared/repository/appearance/repo-icon'
import { suggestRepoMonogram } from '../../../../../shared/repository/appearance/repo-monogram'
import {
  explicitRepoMarkColor,
  repoMarkKey,
  resolveRepoMarkAppearances
} from '../../../../../shared/repository/appearance/repo-mark-appearance'
import {
  newRepoPicture,
  type RepoPicture
} from '../../../../../shared/repository/appearance/repo-picture'
import {
  PROJECT_PICTURE_ICONS,
  projectPictureIcon,
  projectPictureImage
} from '../../../../../shared/avatars/project-picture'
import { getRepoLucideIconOptions, RepoIconGlyph } from '../repo-icon'
import { useRepoMarkAppearance } from '../RepoMark'

const RepositoryIconEmojiPicker = lazyWithRetry(
  () =>
    import('../../settings/repository/identity/RepositoryIconEmojiPicker').then((module) => ({
      default: module.RepositoryIconEmojiPicker
    })),
  { reloadKey: 'repo-icon-emoji-picker' }
)

// Package and Box draw the same cube at this size; keep Box only for projects already using it.
const VISUALLY_DUPLICATE_ICONS = new Set(['Box'])

export function IconTile({
  label,
  selected = false,
  active = false,
  disabled = false,
  onClick,
  children
}: {
  label: string
  selected?: boolean
  /** Its panel is expanded; distinct from being the current icon. */
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      aria-pressed={selected}
      aria-expanded={active || undefined}
      title={label}
      className={cn(
        'inline-flex size-6 items-center justify-center rounded-md text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
        // Same selection ring as the color swatches; a transparent offset shows the real card behind.
        active && 'bg-accent',
        selected && 'bg-accent ring-2 ring-foreground/80 ring-offset-1 ring-offset-transparent'
      )}
    >
      {children}
    </button>
  )
}

/** Letters other projects already show, so suggestions stay distinct. */
function useTakenMonograms(repo: Repo): string[] {
  const repos = useAppStore((state) => state.repos)
  const key = repoMarkKey(repo)
  return React.useMemo(() => {
    const taken: string[] = []
    for (const [otherKey, appearance] of resolveRepoMarkAppearances(repos)) {
      if (otherKey !== key && appearance.icon.type === 'letters') {
        taken.push(appearance.icon.text)
      }
    }
    return taken
  }, [repos, key])
}

export function useSuggestedMonogram(repo: Repo): string {
  const taken = useTakenMonograms(repo)
  return React.useMemo(
    () => suggestRepoMonogram(repo.displayName, taken),
    [repo.displayName, taken]
  )
}

export function LettersPanel({
  repo,
  color,
  onSetIcon
}: {
  repo: Repo
  color: string
  onSetIcon: (repoIcon: RepoIcon) => void
}): React.JSX.Element {
  const t = useTranslate()
  const taken = useTakenMonograms(repo)
  const shown = useRepoMarkAppearance(repo).icon
  const current = shown.type === 'letters' ? shown.text : ''
  // While typing, show the draft; otherwise always mirror the saved letters.
  const [draft, setDraft] = React.useState<string | null>(null)
  // Offer the smart pick plus the next distinct alternatives, so one click usually lands it.
  const suggestions = React.useMemo(() => {
    const picks: string[] = []
    for (let index = 0; index < 4; index++) {
      const next = suggestRepoMonogram(repo.displayName, [...taken, ...picks])
      if (picks.includes(next)) {
        break
      }
      picks.push(next)
    }
    return picks
  }, [repo.displayName, taken])

  const apply = (value: string): void => {
    const text = sanitizeRepoMonogramText(value.toLocaleUpperCase())
    setDraft(text ?? '')
    if (text) {
      onSetIcon({ type: 'letters', text })
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Input
        value={draft ?? current}
        onFocus={() => setDraft(current)}
        onChange={(event) => apply(event.target.value)}
        // Leaving the field drops an emptied draft, so it never hides letters the mark still shows.
        onBlur={() => setDraft(null)}
        maxLength={MAX_REPO_MONOGRAM_CHARACTERS * 2}
        density="compact"
        className="flex-1"
        aria-label={t('auto.components.repo.ProjectPeek.lettersInput', 'Up to 2 letters')}
        placeholder={t('auto.components.repo.ProjectPeek.lettersPlaceholder', '1–2 letters')}
      />
      <div className="flex shrink-0 gap-1">
        {suggestions
          .filter((suggestion) => suggestion !== current)
          .slice(0, 3)
          .map((suggestion) => (
            <IconTile
              key={suggestion}
              label={t('auto.components.repo.ProjectPeek.useLetters', 'Use “{{value0}}”', {
                value0: suggestion
              })}
              onClick={() => apply(suggestion)}
            >
              <RepoIconGlyph
                repoIcon={{ type: 'letters', text: suggestion }}
                color={color}
                className="size-5"
                iconClassName="size-5"
              />
            </IconTile>
          ))}
      </div>
    </div>
  )
}

export function GlyphPanel({
  repo,
  color,
  onSetIcon
}: {
  repo: Repo
  /** The mark's color, so the grid previews each icon as it will look. */
  color: string
  onSetIcon: (repoIcon: RepoIcon | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [emojiOpen, setEmojiOpen] = React.useState(false)
  const selectedLucideName = repo.repoIcon?.type === 'lucide' ? repo.repoIcon.name : null
  const emoji = repo.repoIcon?.type === 'emoji' ? repo.repoIcon.emoji : ''
  const options = getRepoLucideIconOptions().filter(
    (option) => !VISUALLY_DUPLICATE_ICONS.has(option.name) || option.name === selectedLucideName
  )
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-9 justify-items-center gap-1 px-0.5">
        {options.map((option) => (
          <IconTile
            key={option.name}
            label={option.label}
            selected={selectedLucideName === option.name}
            onClick={() => onSetIcon({ type: 'lucide', name: option.name })}
          >
            <option.icon className="size-3.5" style={{ color }} />
          </IconTile>
        ))}
        <IconTile
          label={t('auto.components.settings.RepositoryIconPicker.c490787d24', 'Emoji')}
          selected={emoji !== ''}
          active={emojiOpen}
          onClick={() => setEmojiOpen((open) => !open)}
        >
          {emoji ? (
            <span className="text-sm leading-none">{emoji}</span>
          ) : (
            <Smile className="size-3.5" />
          )}
        </IconTile>
      </div>
      {emojiOpen ? (
        <Suspense fallback={<div className="h-[280px] animate-pulse rounded-md bg-muted" />}>
          <RepositoryIconEmojiPicker compact selectedEmoji={emoji} onSetIcon={onSetIcon} />
        </Suspense>
      ) : null}
    </div>
  )
}

/** `piggyBank` as "Piggy bank": the style names its icons in camel case. */
function pictureIconLabel(name: string): string {
  const words = name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The project's generated picture: another random one, or one of the style's icons on its colour. */
export function PicturePanel({
  repo,
  onSetPicture
}: {
  repo: Repo
  /** Shows the picture: a chosen icon or image gives way to it. */
  onSetPicture: (picture: RepoPicture) => void
}): React.JSX.Element {
  const t = useTranslate()
  const current = repo.picture ?? { seed: repo.id }
  const background = explicitRepoMarkColor(repo.badgeColor)
  const shown = repo.repoIcon ? null : projectPictureIcon(current)
  return (
    <div className="space-y-1.5">
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={() => onSetPicture(newRepoPicture())}
      >
        <Dices />
        {t('projects.picture.another', 'Another picture')}
      </Button>
      <div
        role="group"
        aria-label={t('projects.picture.icons', 'Picture icons')}
        className="scrollbar-sleek grid max-h-[172px] grid-cols-9 justify-items-center gap-1 overflow-y-auto p-0.5"
      >
        {PROJECT_PICTURE_ICONS.map((icon) => (
          <IconTile
            key={icon}
            label={pictureIconLabel(icon)}
            selected={shown === icon}
            onClick={() => onSetPicture({ seed: current.seed, icon })}
          >
            <img
              src={projectPictureImage({ seed: current.seed, icon }, background).src}
              alt=""
              draggable={false}
              className="size-5 rounded-[17%]"
            />
          </IconTile>
        ))}
      </div>
    </div>
  )
}
