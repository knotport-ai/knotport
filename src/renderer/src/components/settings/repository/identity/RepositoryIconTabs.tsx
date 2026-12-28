import { Suspense } from 'react'
import { Github, Image } from 'lucide-react'
import type { RepoIcon } from '../../../../../../shared/repository/appearance/repo-icon'
import { Button } from '../../../ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip'
import { getRepoLucideIconOptions } from '../../../repo/repo-icon'
import { useTranslate } from '@/i18n/use-translate'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { RepositoryIconEmojiPickerSkeleton } from './RepositoryIconEmojiPickerSkeleton'
import { useRepositoryIconImagePicks } from './use-repository-icon-image-picks'

const importEmojiPicker = () =>
  import('./RepositoryIconEmojiPicker').then((module) => ({
    default: module.RepositoryIconEmojiPicker
  }))

const RepositoryIconEmojiPicker = lazyWithRetry(importEmojiPicker, {
  reloadKey: 'repo-icon-emoji-picker'
})

/** Starts the picker's download while the pointer or focus is still on its tab. */
function preloadEmojiPicker(): void {
  // A failed preload is retried, and reported, when the tab opens.
  void importEmojiPicker().catch(() => {})
}

type RepositoryIconTabsProps = {
  initialTab: 'picture' | 'letters' | 'avatar' | 'icon' | 'emoji'
  /** The picture and monogram editors, shared with the sidebar project card. */
  picturePanel: React.ReactNode
  lettersPanel: React.ReactNode
  selectedLucideName: string | null
  selectedEmoji: string
  loadingGitHub: boolean
  onSetIcon: (repoIcon: RepoIcon | null) => void
  onUseGitHubAvatar: () => void
}

export function RepositoryIconTabs({
  initialTab,
  picturePanel,
  lettersPanel,
  selectedLucideName,
  selectedEmoji,
  loadingGitHub,
  onSetIcon,
  onUseGitHubAvatar
}: RepositoryIconTabsProps): React.JSX.Element {
  const t = useTranslate()

  const { uploadImage: handleUploadImage } = useRepositoryIconImagePicks(onSetIcon)

  return (
    <Tabs defaultValue={initialTab} className="gap-3">
      <TabsList variant="line" size="sm">
        <TabsTrigger value="picture" className="h-7">
          {t('projects.picture.tab', 'Picture')}
        </TabsTrigger>
        <TabsTrigger value="letters" className="h-7">
          {t('auto.components.repo.ProjectPeek.styleLetters', 'Letters')}
        </TabsTrigger>
        <TabsTrigger value="avatar" className="h-7">
          {t('auto.components.settings.RepositoryIconPicker.2d8bd302fa', 'Avatar')}
        </TabsTrigger>
        <TabsTrigger value="icon" className="h-7">
          {t('auto.components.settings.RepositoryIconPicker.b2d7fd2116', 'Icon')}
        </TabsTrigger>
        <TabsTrigger
          value="emoji"
          className="h-7"
          onPointerEnter={preloadEmojiPicker}
          onFocus={preloadEmojiPicker}
        >
          {t('auto.components.settings.RepositoryIconPicker.c490787d24', 'Emoji')}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="picture">{picturePanel}</TabsContent>
      <TabsContent value="letters">{lettersPanel}</TabsContent>

      <TabsContent value="avatar" className="space-y-3">
        <Button
          type="button"
          variant="default"
          className="w-full gap-2"
          disabled={loadingGitHub}
          onClick={() => void onUseGitHubAvatar()}
        >
          <Github className="size-3.5" />
          {t('auto.components.settings.RepositoryIconPicker.cc76342291', 'Use GitHub avatar')}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.RepositoryIconPicker.7da623abcc',
            "Used by default — GitHub always provides one, even when the owner hasn't set a custom image."
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={() => void handleUploadImage()}
        >
          <Image className="size-3.5" />
          {t('auto.components.settings.RepositoryIconPicker.381b4844fd', 'Upload PNG')}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.RepositoryIconPicker.fde066a63b',
            'PNG uploads must be 256KB or smaller.'
          )}
        </p>
      </TabsContent>

      <TabsContent value="icon" className="space-y-3">
        <div className="grid grid-cols-10 gap-1.5">
          {getRepoLucideIconOptions().map((option) => (
            <Tooltip key={option.name}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant={selectedLucideName === option.name ? 'secondary' : 'ghost'}
                  size="icon-xs"
                  className="size-8"
                  onClick={() => onSetIcon({ type: 'lucide', name: option.name })}
                  aria-label={t(
                    'auto.components.settings.RepositoryIconPicker.useRepoIcon',
                    'Use {{value0}} repo icon',
                    { value0: option.label }
                  )}
                >
                  <option.icon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {option.label}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      </TabsContent>

      <TabsContent value="emoji">
        <Suspense fallback={<RepositoryIconEmojiPickerSkeleton selectedEmoji={selectedEmoji} />}>
          <RepositoryIconEmojiPicker selectedEmoji={selectedEmoji} onSetIcon={onSetIcon} />
        </Suspense>
      </TabsContent>
    </Tabs>
  )
}
