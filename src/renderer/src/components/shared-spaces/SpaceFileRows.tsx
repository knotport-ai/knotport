import { Download, FileText, History, MoreHorizontal, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import { CarriedBotAvatar } from '../bots/BotAvatar'
import type { SpaceFile, SpaceMember } from './shared-spaces-model'
import { revisionAuthorLabel, revisionLabel, updatedLabel } from './shared-spaces-labels'
import { SpaceEmptyLine, SpaceIconTile, SpaceRow } from './space-rows'

export type SpaceFileActions = {
  onOpen: (file: SpaceFile) => void
  onDownload: (file: SpaceFile) => void
  onHistory: (file: SpaceFile) => void
  onAddVersion?: (file: SpaceFile) => void
}

export function SpaceFileRows({
  files,
  members,
  actions,
  busyFileId,
  emptyText
}: {
  files: readonly SpaceFile[]
  members: readonly SpaceMember[]
  actions: SpaceFileActions
  busyFileId?: string | null
  emptyText: string
}): React.JSX.Element {
  const t = useTranslate()
  if (files.length === 0) {
    return <SpaceEmptyLine>{emptyText}</SpaceEmptyLine>
  }
  return (
    <div role="list" className="flex flex-col">
      {files.map((file) => {
        const latest = file.latestRevision
        const fromBot = latest.createdBy.kind === 'bot'
        const author = revisionAuthorLabel(latest, members, t)
        return (
          <div role="listitem" key={file.fileId}>
            <SpaceRow
              leading={
                fromBot ? (
                  <CarriedBotAvatar
                    name={latest.createdBy.displayName ?? t('sharedSpaces.bot', 'Bot')}
                    className="size-8"
                  />
                ) : (
                  <SpaceIconTile>
                    <FileText />
                  </SpaceIconTile>
                )
              }
              title={file.name}
              detail={`${author} · ${updatedLabel(latest.createdAt, t)}`}
              ariaLabel={t('sharedSpaces.fileHistoryFor', 'Version history for {{name}}', {
                name: file.name
              })}
              onSelect={() => actions.onHistory(file)}
              trailing={
                <>
                  <StatusBadge variant="tag">{revisionLabel(latest, t)}</StatusBadge>
                  <Button
                    type="button"
                    variant="ghost"
                    size="toolbar"
                    disabled={busyFileId === file.fileId}
                    onClick={() => actions.onOpen(file)}
                  >
                    {t('sharedSpaces.open', 'Open')}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('sharedSpaces.fileActions', 'More actions for {{name}}', {
                          name: file.name
                        })}
                      >
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => actions.onHistory(file)}>
                        <History aria-hidden />
                        {t('sharedSpaces.versionHistory', 'Version history')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => actions.onDownload(file)}>
                        <Download aria-hidden />
                        {t('sharedSpaces.download', 'Download')}
                      </DropdownMenuItem>
                      {actions.onAddVersion ? (
                        <DropdownMenuItem onSelect={() => actions.onAddVersion?.(file)}>
                          <Plus aria-hidden />
                          {t('sharedSpaces.addVersion', 'Add version')}
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              }
            />
          </div>
        )
      })}
    </div>
  )
}
