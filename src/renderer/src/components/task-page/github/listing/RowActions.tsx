import { useState } from 'react'
import { ArrowRight, ChevronDown, EllipsisVertical, ExternalLink, Plus } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ButtonGroup } from '@/components/ui/button-group'
import { Button } from '@/components/ui/button'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'

export function PRRowActions({
  item,
  attachedWorkspace,
  onOpenOrUse,
  onUseNew
}: {
  item: GitHubWorkItem
  attachedWorkspace: boolean
  onOpenOrUse: () => void
  onUseNew: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [engaged, setEngaged] = useState<{ openOnMount: boolean } | null>(null)
  const primaryButton = (
    <Button
      type="button"
      variant={attachedWorkspace ? 'default' : 'outline'}
      size="xs"
      data-contextual-tour-target="tasks-start-workspace"
      onClick={(event) => {
        event.stopPropagation()
        onOpenOrUse()
      }}
      className={cn(
        'min-w-[72px] gap-1 font-semibold',
        attachedWorkspace ? 'shadow-xs' : 'bg-background/80'
      )}
      aria-label={
        attachedWorkspace
          ? t('auto.components.TaskPage.67d881244c', 'Resume workspace attached to PR')
          : t('auto.components.TaskPage.e4b29c5bcf', 'Start workspace from PR')
      }
    >
      {attachedWorkspace
        ? t('auto.components.TaskPage.7753652524', 'Resume')
        : t('auto.components.TaskPage.7d08e8be0f', 'Start')}
      <ArrowRight className="size-3" />
    </Button>
  )
  if (!engaged) {
    return (
      <ButtonGroup>
        {primaryButton}
        <Button
          type="button"
          variant={attachedWorkspace ? 'default' : 'outline'}
          size="icon-xs"
          onPointerEnter={() => setEngaged({ openOnMount: false })}
          onFocus={() => setEngaged({ openOnMount: false })}
          onClick={(event) => {
            event.stopPropagation()
            setEngaged({ openOnMount: true })
          }}
          className={cn(attachedWorkspace ? 'shadow-xs' : 'bg-background/80')}
          aria-label={t('auto.components.TaskPage.7deb9e59a5', 'More PR actions')}
        >
          <ChevronDown className="size-3" />
        </Button>
      </ButtonGroup>
    )
  }
  return (
    <DropdownMenu defaultOpen={engaged.openOnMount} modal={false}>
      <ButtonGroup>
        {primaryButton}
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant={attachedWorkspace ? 'default' : 'outline'}
            size="icon-xs"
            onClick={(event) => event.stopPropagation()}
            className={cn(attachedWorkspace ? 'shadow-xs' : 'bg-background/80')}
            aria-label={t('auto.components.TaskPage.7deb9e59a5', 'More PR actions')}
          >
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
      </ButtonGroup>
      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
        {attachedWorkspace ? (
          <DropdownMenuItem onSelect={onUseNew}>
            <Plus className="size-4" />
            {t('auto.components.TaskPage.b6329379ca', 'Start new workspace')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => openAppHttpLink(item.url)}>
          <ExternalLink className="size-4" />
          {t('auto.components.TaskPage.c1d1600362', 'Open in browser')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function IssueMoreActions({
  item,
  attachedWorkspace,
  onUseNew
}: {
  item: GitHubWorkItem
  attachedWorkspace: boolean
  onUseNew: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [engaged, setEngaged] = useState<{ openOnMount: boolean } | null>(null)
  if (!engaged) {
    return (
      <button
        type="button"
        onPointerEnter={() => setEngaged({ openOnMount: false })}
        onFocus={() => setEngaged({ openOnMount: false })}
        onClick={(e) => {
          e.stopPropagation()
          setEngaged({ openOnMount: true })
        }}
        className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
        aria-label={t('auto.components.TaskPage.66ae7330f6', 'More actions')}
      >
        <EllipsisVertical className="size-4" />
      </button>
    )
  }
  return (
    <DropdownMenu defaultOpen={engaged.openOnMount} modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
          aria-label={t('auto.components.TaskPage.66ae7330f6', 'More actions')}
        >
          <EllipsisVertical className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        {attachedWorkspace ? (
          <DropdownMenuItem onSelect={onUseNew}>
            <Plus className="size-4" />
            {t('auto.components.TaskPage.b6329379ca', 'Start new workspace')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => openAppHttpLink(item.url)}>
          <ExternalLink className="size-4" />
          {t('auto.components.TaskPage.c1d1600362', 'Open in browser')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
