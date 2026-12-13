import React from 'react'
import { Check, ImageUp } from 'lucide-react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  githubAvatarIcon,
  type RepoIcon
} from '../../../../../shared/repository/appearance/repo-icon'
import { useRepositoryIconImagePicks } from '../../settings/repository/identity/use-repository-icon-image-picks'
import { RepoIconGlyph } from '../repo-icon'
import type { ProjectRemoteDisplay } from './project-remote-display'

function PlaceholderThumb({ icon: Icon }: { icon: typeof ImageUp }): React.JSX.Element {
  return (
    <span className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-[4px] bg-muted text-muted-foreground">
      <Icon className="size-3" />
    </span>
  )
}

function SourceThumb({ repoIcon }: { repoIcon: RepoIcon }): React.JSX.Element {
  return (
    <RepoIconGlyph
      repoIcon={repoIcon}
      className="size-[18px] shrink-0"
      iconClassName="size-[18px]"
    />
  )
}

function SourceRow({
  thumb,
  label,
  detail,
  active,
  busy = false,
  error = false,
  disabled = false,
  onClick
}: {
  thumb: React.ReactNode
  label: string
  detail?: string
  active: boolean
  busy?: boolean
  error?: boolean
  disabled?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    // Bleeds 8px past the content edge so the hover fill has room while thumbs stay on the edge.
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        '-mx-2 flex h-[30px] w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 text-start text-settings-detail text-foreground outline-none transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
        active && 'bg-accent hover:bg-accent'
      )}
    >
      {thumb}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail ? (
        <span
          className={cn(
            'max-w-[45%] truncate text-2xs',
            // On the active fill, muted text drops below 4.5:1 in dark mode.
            error ? 'text-destructive' : active ? 'text-foreground/70' : 'text-muted-foreground'
          )}
        >
          {detail}
        </span>
      ) : null}
      {busy ? (
        <span className="inline-flex shrink-0 text-muted-foreground">
          <LoadingSpinner className="size-3.5" />
        </span>
      ) : (
        <Check
          aria-hidden="true"
          className={cn('size-3.5 shrink-0', active ? 'visible' : 'invisible')}
        />
      )}
    </button>
  )
}

/** Image icon sources as one list: GitHub avatar and uploaded PNG. */
export function ProjectImageSourceList({
  repo,
  remote,
  loadingGitHub,
  onUseGitHubAvatar,
  onSetIcon
}: {
  repo: Repo
  remote: ProjectRemoteDisplay | null
  loadingGitHub: boolean
  onUseGitHubAvatar: () => void
  onSetIcon: (repoIcon: RepoIcon | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [sizeError, setSizeError] = React.useState(false)
  const { uploadImage } = useRepositoryIconImagePicks(onSetIcon, {
    onTooLarge: () => setSizeError(true)
  })
  const repoIcon = repo.repoIcon
  const source = repoIcon?.type === 'image' ? repoIcon.source : null

  const githubPreview =
    remote?.owner && remote.name
      ? githubAvatarIcon({ owner: remote.owner, repo: remote.name, host: remote.host ?? undefined })
      : null

  const tooLargeMessage = t('auto.components.repo.ProjectPeek.uploadTooLarge', 'Over 256 KB')

  return (
    <div className="flex flex-col gap-px">
      {githubPreview && remote?.owner ? (
        <SourceRow
          thumb={<SourceThumb repoIcon={githubPreview} />}
          label={t('auto.components.repo.ProjectPeek.githubAvatar', 'GitHub avatar')}
          detail={`@${remote.owner}`}
          active={source === 'github'}
          busy={loadingGitHub}
          disabled={loadingGitHub}
          onClick={() => {
            setSizeError(false)
            if (source !== 'github') {
              onUseGitHubAvatar()
            }
          }}
        />
      ) : null}
      <SourceRow
        thumb={
          source === 'upload' && repoIcon ? (
            <SourceThumb repoIcon={repoIcon} />
          ) : (
            <PlaceholderThumb icon={ImageUp} />
          )
        }
        // Stays an action even while an upload is in use, so replacing it is obvious.
        label={t('auto.components.settings.RepositoryIconPicker.381b4844fd', 'Upload PNG')}
        detail={
          sizeError
            ? tooLargeMessage
            : source === 'upload' && repoIcon?.type === 'image'
              ? repoIcon.label
              : undefined
        }
        active={source === 'upload'}
        error={sizeError}
        onClick={() => {
          setSizeError(false)
          void uploadImage()
        }}
      />
      {/* Mounted up front so screen readers announce the size error when it appears. */}
      <span role="status" className="sr-only">
        {sizeError ? tooLargeMessage : ''}
      </span>
    </div>
  )
}
