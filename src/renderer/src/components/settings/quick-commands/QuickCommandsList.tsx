import { Check, Copy, Pencil, TerminalSquare, Trash2 } from 'lucide-react'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type {
  TerminalQuickCommand,
  TerminalQuickCommandScope
} from '../../../../../shared/terminal/quick-commands/terminal-quick-command-types'
import {
  getTerminalQuickCommandBody,
  getTerminalQuickCommandScope,
  isTerminalAgentQuickCommand
} from '../../../../../shared/terminal/quick-commands/terminal-quick-commands'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { useClipboardTextCopyFeedback } from '@/hooks/clipboard/use-clipboard-text-copy-feedback'
import { cn } from '@/lib/class-names'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { SkeletonLine, SkeletonText } from '../../ui/skeleton'
import { RepoBadgeMark } from '../../repo/RepoBadgeLabel'
import { RepoMark, type RepoMarkRepo } from '../../repo/RepoMark'
import { getQuickCommandRepoLabel } from './QuickCommandsScopeFilter'

const ROW_CLASS = 'flex items-center gap-3 px-2 py-2.5'
const LIST_CLASS = '-mx-2 divide-y divide-settings-divider border-t border-settings-divider'

type QuickCommandRepo = RepoMarkRepo & Pick<Repo, 'path'>

function getScopeLabel(
  scope: TerminalQuickCommandScope,
  repoById: Map<string, QuickCommandRepo>
): string {
  if (scope.type === 'global') {
    return 'Global'
  }
  const repo = repoById.get(scope.repoId)
  return repo ? getQuickCommandRepoLabel(repo) : 'Missing project'
}

function getRunModeLabel(command: TerminalQuickCommand, t: Translate = translate): string {
  if (isTerminalAgentQuickCommand(command)) {
    return t('auto.components.settings.QuickCommandsPane.4ccc63da87', 'Agent')
  }
  return command.appendEnter
    ? t('auto.components.settings.QuickCommandsPane.9b3e338d62', 'Enter')
    : t('auto.components.settings.QuickCommandsPane.9fcfc29519', 'Insert')
}

function ScopeBadge({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Badge variant="outline" className="max-w-44 gap-1.5 text-[11px] font-normal">
      {children}
    </Badge>
  )
}

function QuickCommandSkeletonRow({ index }: { index: number }): React.JSX.Element {
  return (
    <div className={ROW_CLASS}>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <div className="text-sm">
            <SkeletonLine width={[128, 160, 112][index % 3]} />
          </div>
          {/* The scope badge is the tallest thing on this line, so it holds the row's height. */}
          <span aria-hidden className="invisible flex">
            <ScopeBadge>{'\u00a0'}</ScopeBadge>
          </span>
        </div>
        <div className="mt-0.5 text-xs">
          <SkeletonLine width={[224, 176, 256][index % 3]} />
        </div>
      </div>
    </div>
  )
}

/** The list while a server's commands are read: as many rows as it had last time. */
export function QuickCommandsSkeleton({ rowCount }: { rowCount: number }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div>
      <span role="status" className="sr-only">
        {t('auto.components.settings.QuickCommandsPane.601d6af51f', 'Loading commands…')}
      </span>
      {rowCount === 0 ? (
        <QuickCommandsEmptyState hasCommands={false} hasQuery={false} loading />
      ) : (
        <div className={LIST_CLASS}>
          {Array.from({ length: rowCount }, (_, index) => (
            <QuickCommandSkeletonRow key={index} index={index} />
          ))}
        </div>
      )}
    </div>
  )
}

function QuickCommandRow({
  command,
  repoById,
  onEdit,
  onRemove
}: {
  command: TerminalQuickCommand
  repoById: Map<string, QuickCommandRepo>
  onEdit: (command: TerminalQuickCommand) => void
  onRemove: (command: TerminalQuickCommand) => void
}): React.JSX.Element {
  const t = useTranslate()
  const scope = getTerminalQuickCommandScope(command)
  const body = getTerminalQuickCommandBody(command)
  const { canCopy, copyText, status } = useClipboardTextCopyFeedback(body)
  const commandName = command.label || 'quick command'

  const copyLabel =
    status === 'copied'
      ? t('auto.components.settings.QuickCommandsPane.8d525e5f15', 'Copied')
      : status === 'failed'
        ? t('auto.components.settings.QuickCommandsPane.53b17a4b1b', "Couldn't copy")
        : canCopy
          ? t('auto.components.settings.QuickCommandsPane.a9a564b7e7', 'Copy {{value0}}', {
              value0: commandName
            })
          : t('auto.components.settings.QuickCommandsPane.69a1441a21', 'Nothing to copy')
  const editLabel = t('auto.components.settings.QuickCommandsPane.7d90fd5299', 'Edit {{value0}}', {
    value0: commandName
  })

  return (
    <div
      className={cn(
        ROW_CLASS,
        'group/qc transition-colors hover:bg-accent/60 focus-within:bg-accent/60'
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <div className="truncate text-sm font-medium">
            {command.label ||
              t('auto.components.settings.QuickCommandsPane.2bb9e38e93', 'Untitled')}
          </div>
          <ScopeBadge>
            {scope.type === 'repo' ? (
              <>
                {repoById.get(scope.repoId) ? (
                  <RepoMark repo={repoById.get(scope.repoId)!} />
                ) : (
                  <RepoBadgeMark color={undefined} />
                )}
                <span className="truncate">{getScopeLabel(scope, repoById)}</span>
              </>
            ) : (
              <span className="truncate">{getScopeLabel(scope, repoById)}</span>
            )}
          </ScopeBadge>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {isTerminalAgentQuickCommand(command) ? (
            <span className="shrink-0">
              <AgentIcon agent={command.agent} size={12} />
            </span>
          ) : null}
          <span className={cn('truncate', isTerminalAgentQuickCommand(command) ? '' : 'font-mono')}>
            {isTerminalAgentQuickCommand(command)
              ? `${getAgentLabel(command.agent)}: ${body}`
              : body ||
                t('auto.components.settings.QuickCommandsPane.0252ddd578', 'No command text')}
          </span>
        </div>
      </div>
      <div className="w-12 shrink-0 text-right text-[11px] text-muted-foreground">
        {getRunModeLabel(command, t)}
      </div>
      {/* Touch devices cannot hover, so keep actions visible there. */}
      <div className="flex shrink-0 items-center gap-0.5 transition-opacity can-hover:opacity-0 group-hover/qc:opacity-100 group-focus-within/qc:opacity-100">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={editLabel}
          title={editLabel}
          onClick={() => onEdit(command)}
        >
          <Pencil />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!canCopy}
          aria-label={copyLabel}
          title={copyLabel}
          onClick={() => void copyText()}
          className={cn(
            status === 'copied' && 'text-status-success',
            status === 'failed' && 'text-destructive'
          )}
        >
          {status === 'copied' ? <Check /> : <Copy />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t(
            'auto.components.settings.QuickCommandsPane.8764c6e9e4',
            'Remove {{value0}}',
            { value0: commandName }
          )}
          onClick={() => onRemove(command)}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  )
}

function QuickCommandsEmptyState({
  hasCommands,
  hasQuery,
  loading = false
}: {
  hasCommands: boolean
  hasQuery: boolean
  loading?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const shown = (text: string): React.ReactNode =>
    loading ? <SkeletonText>{text}</SkeletonText> : text
  if (hasCommands) {
    return (
      <div className="border-t border-settings-divider py-3.5 text-sm text-muted-foreground">
        {hasQuery
          ? t(
              'auto.components.settings.QuickCommandsList.noSearchMatches',
              'No commands match this search.'
            )
          : t(
              'auto.components.settings.QuickCommandsPane.3eb9897ab0',
              'No commands in the selected scopes.'
            )}
      </div>
    )
  }
  // The toolbar already provides Add Command.
  return (
    <div className="flex items-start gap-3 border-t border-settings-divider py-3.5">
      <TerminalSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="space-y-0.5">
        <p className="text-sm">
          {shown(
            t('auto.components.settings.QuickCommandsPane.38d61927e6', 'No quick commands saved.')
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {shown(
            t(
              'auto.components.settings.QuickCommandsPane.c36912efd5',
              'Run them from the Quick Commands button in the tab bar, or right-click inside any terminal.'
            )
          )}
        </p>
      </div>
    </div>
  )
}

export function QuickCommandsList({
  commands,
  visibleCommands,
  hasQuery,
  repoById,
  onEdit,
  onRemove
}: {
  commands: TerminalQuickCommand[]
  visibleCommands: TerminalQuickCommand[]
  hasQuery: boolean
  repoById: Map<string, QuickCommandRepo>
  onEdit: (command: TerminalQuickCommand) => void
  onRemove: (command: TerminalQuickCommand) => void
}): React.JSX.Element {
  if (visibleCommands.length === 0) {
    return <QuickCommandsEmptyState hasCommands={commands.length > 0} hasQuery={hasQuery} />
  }
  return (
    <div className={LIST_CLASS}>
      {visibleCommands.map((command) => (
        <QuickCommandRow
          key={command.id}
          command={command}
          repoById={repoById}
          onEdit={onEdit}
          onRemove={onRemove}
        />
      ))}
    </div>
  )
}
