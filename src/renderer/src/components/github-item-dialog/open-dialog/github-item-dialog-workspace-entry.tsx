import React from 'react'
import { ChevronDown, ExternalLink, FolderKanban, MoreHorizontal, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'

/**
 * The issue's one workspace entry in a narrow pane, low emphasis beside its metadata: the attached workspace
 * (opens it), or Start workspace. When the host already shows and opens the workspace (the Tasks board),
 * only the menu with the secondary actions stays.
 */
export function GitHubItemDialogWorkspaceEntry({
  workItem,
  attachedLabel,
  hostShowsWorkspace,
  onOpen,
  onUse,
  className
}: {
  workItem: GitHubWorkItem
  attachedLabel: string | null
  hostShowsWorkspace: boolean
  onOpen: (item: GitHubWorkItem) => void
  onUse: (item: GitHubWorkItem) => void
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  if (!attachedLabel) {
    return (
      <Button
        type="button"
        variant="ghost-muted"
        size="xs"
        onClick={() => onUse(workItem)}
        className={className}
      >
        <Plus className="size-3.5" />
        {t('auto.components.GitHubItemDialog.0ab4664a8b', 'Start workspace')}
      </Button>
    )
  }
  const menuLabel = t('auto.components.GitHubItemDialog.fe6ff12dc2', 'More issue workspace actions')
  return (
    <div className={`inline-flex min-w-0 items-center ${className ?? ''}`}>
      {hostShowsWorkspace ? null : (
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          onClick={() => onOpen(workItem)}
          className="min-w-0"
          aria-label={t(
            'auto.components.GitHubItemDialog.84855fedd0',
            'Open workspace attached to issue'
          )}
        >
          <FolderKanban className="size-3.5 shrink-0" />
          <span className="truncate">{attachedLabel}</span>
        </Button>
      )}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={menuLabel}
            title={menuLabel}
          >
            {hostShowsWorkspace ? (
              <MoreHorizontal className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onUse(workItem)}>
            <Plus className="size-4" />
            {t('auto.components.GitHubItemDialog.36182aa57f', 'Start new workspace')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openAppHttpLink(workItem.url)}>
            <ExternalLink className="size-4" />
            {t('auto.components.GitHubItemDialog.3fdf777817', 'Open on GitHub')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
