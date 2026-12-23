import {
  Download,
  ExternalLink,
  FileText,
  History,
  MoreHorizontal,
  Plus,
  Share2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { CarriedBotAvatar } from '../bots/BotAvatar'
import type { CollaborationFileRevision, SpaceFile, SpaceMember } from './shared-spaces-model'
import { revisionAuthorLabel, revisionLabel, whenLabel } from './shared-spaces-labels'
import { SpaceEmptyLine, SpaceRow } from './space-rows'

export type SpaceFileActions = {
  onOpen: (file: SpaceFile) => void
  onDownload: (file: SpaceFile) => void
  onHistory: (file: SpaceFile) => void
  onAddVersion?: (file: SpaceFile) => void
  onShare?: (file: SpaceFile, revision: CollaborationFileRevision) => void
}

export function SpaceFileRows({
  files,
  members,
  viewerAccountId,
  actions,
  busyFileId,
  emptyText
}: {
  files: readonly SpaceFile[]
  members: readonly SpaceMember[]
  viewerAccountId: string | null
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
        const busy = busyFileId === file.fileId
        return (
          <div role="listitem" key={file.fileId} data-file-row={file.fileId}>
            <SpaceRow
              className="min-h-10 py-1"
              leading={
                latest.createdBy.kind === 'bot' ? (
                  <CarriedBotAvatar
                    name={latest.createdBy.displayName ?? t('sharedSpaces.bot', 'Bot')}
                    className="size-4 rounded-[4px] text-3xs"
                  />
                ) : (
                  <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                )
              }
              title={file.name}
              detail={[
                revisionLabel(latest, t),
                revisionAuthorLabel(latest, members, t, viewerAccountId),
                whenLabel(latest.createdAt, t)
              ].join(' · ')}
              ariaLabel={t('sharedSpaces.fileHistoryFor', 'Version history for {{name}}', {
                name: file.name
              })}
              onSelect={() => actions.onHistory(file)}
              trailing={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={t('sharedSpaces.fileActions', 'More actions for {{name}}', {
                        name: file.name
                      })}
                    >
                      <MoreHorizontal aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem disabled={busy} onSelect={() => actions.onOpen(file)}>
                      <ExternalLink aria-hidden />
                      {t('sharedSpaces.open', 'Open')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => actions.onHistory(file)}>
                      <History aria-hidden />
                      {t('sharedSpaces.versionHistory', 'Version history')}
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={busy} onSelect={() => actions.onDownload(file)}>
                      <Download aria-hidden />
                      {t('sharedSpaces.download', 'Download')}
                    </DropdownMenuItem>
                    {actions.onShare ? (
                      <DropdownMenuItem onSelect={() => actions.onShare?.(file, latest)}>
                        <Share2 aria-hidden />
                        {t('sharedSpaces.shareVersion', 'Share…')}
                      </DropdownMenuItem>
                    ) : null}
                    {actions.onAddVersion ? (
                      <DropdownMenuItem onSelect={() => actions.onAddVersion?.(file)}>
                        <Plus aria-hidden />
                        {t('sharedSpaces.addVersion', 'Add version')}
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          </div>
        )
      })}
    </div>
  )
}
