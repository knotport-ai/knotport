import { ChevronDown, ServerCog } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { StatusBadge } from '@/components/ui/status-badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  DiscoveredLocalMcp,
  McpShareTarget
} from '../../../../../shared/connections/connection-views'
import { mcpAgentLabel } from '../mcp-servers/mcp-server-words'
import { ConnectionRow } from './ConnectionRow'
import { ConnectionAgentIcon, ConnectionBotIcon } from './PrincipalTierLine'

function ShareMcpMenu({
  server,
  sharing,
  onShare
}: {
  server: DiscoveredLocalMcp
  sharing: boolean
  onShare: (target: McpShareTarget, on: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const blockedNote = (target: McpShareTarget): string | null => {
    switch (target.blocked) {
      case 'own':
        return t('settings.connections.share.own', 'Already has its own')
      case 'folder':
        return t('settings.connections.share.folder', 'Only works in its project')
      case undefined:
        return null
    }
  }
  const kinds = [
    ['client', t('settings.connections.usage.agentsHeading', 'Agents')],
    ['bot', t('settings.connections.usage.botsHeading', 'Bots')]
  ] as const
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild disabled={sharing || !server.shareable}>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="mr-0.5"
          aria-label={t('settings.connections.share.named', 'Share {{name}}', {
            name: server.name
          })}
        >
          {sharing ? <LoadingSpinner className="size-3" /> : null}
          {t('settings.connections.share.action', 'Share')}
          <ChevronDown className="-mr-[3px] size-3 text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-64">
        {server.targets.length === 0 ? (
          <DropdownMenuLabel>
            {t('settings.connections.share.nobody', 'Attach an agent or add a bot first')}
          </DropdownMenuLabel>
        ) : null}
        {kinds.map(([kind, heading]) => {
          const targets = server.targets.filter((target) => target.kind === kind)
          return targets.length > 0 ? (
            <div key={kind} role="group" aria-label={heading}>
              <DropdownMenuLabel>{heading}</DropdownMenuLabel>
              {targets.map((target) => {
                const note = blockedNote(target)
                return (
                  <DropdownMenuCheckboxItem
                    key={target.id}
                    checked={target.shared}
                    disabled={note !== null}
                    onCheckedChange={(on) => onShare(target, on)}
                  >
                    {kind === 'bot' ? (
                      <ConnectionBotIcon botId={target.id} />
                    ) : (
                      <ConnectionAgentIcon agent={target.agent} />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate">{target.label}</span>
                      {note ? (
                        <span className="block text-xs text-muted-foreground">{note}</span>
                      ) : null}
                    </span>
                  </DropdownMenuCheckboxItem>
                )
              })}
            </div>
          ) : null
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A server from an agent's own settings. Knotport only reads it there. */
export function DiscoveredMcpRow({
  server,
  sharing,
  onShare
}: {
  server: DiscoveredLocalMcp
  sharing: boolean
  onShare: (target: McpShareTarget, on: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const names = (labels: readonly string[]): string =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(labels)
  const sharedWith = server.targets.filter(({ shared }) => shared).map(({ label }) => label)
  const facts = [
    server.detail,
    ...(server.agents.length > 1
      ? [
          t('settings.connections.discovered.inAgents', 'In {{count}} agents', {
            count: server.agents.length
          })
        ]
      : []),
    ...(server.projectNames.length > 0
      ? [
          t('settings.connections.discovered.project', 'Project: {{names}}', {
            names: names(server.projectNames)
          })
        ]
      : []),
    ...(server.shareable
      ? []
      : [
          t(
            'settings.connections.discovered.unknownFolder',
            'Belongs to a folder Knotport doesn’t know, so it can’t be shared.'
          )
        ])
  ]
  return (
    <ConnectionRow
      icon={<ServerCog className="size-5 shrink-0 p-px text-muted-foreground" aria-hidden />}
      name={server.name}
      tags={
        <span
          role="img"
          aria-label={t('settings.connections.discovered.foundIn', 'Found in {{agents}}', {
            agents: names(server.agents.map(mcpAgentLabel))
          })}
          title={names(server.agents.map(mcpAgentLabel))}
          className="inline-flex items-center"
        >
          {server.agents.map((agent) => (
            <ConnectionAgentIcon key={agent} agent={agent} />
          ))}
        </span>
      }
      detail={
        <>
          <span className="block">{facts.join(' · ')}</span>
          {sharedWith.length > 0 ? (
            <span className="block text-muted-foreground">
              {t('settings.connections.discovered.sharedWith', 'Shared with {{names}}', {
                names: names(sharedWith)
              })}
            </span>
          ) : null}
        </>
      }
      actions={<ShareMcpMenu server={server} sharing={sharing} onShare={onShare} />}
    />
  )
}

/** A connector of the owner's Claude account, listed so its absence elsewhere makes sense. */
export function ClaudeCloudRow({
  name,
  onUseShared
}: {
  name: string
  /** Goes to this computer's own account for the service, when it has one. */
  onUseShared?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ConnectionRow
      icon={<ConnectionAgentIcon agent="claude" />}
      name={name.replace(/^claude\.ai /i, '')}
      detail={t('settings.connections.cloud.detail', 'Claude cloud connector')}
      tags={
        <Tooltip>
          <TooltipTrigger asChild>
            <StatusBadge variant="tag" tabIndex={0}>
              {t('settings.connections.cloud.only', 'Claude-only')}
            </StatusBadge>
          </TooltipTrigger>
          <TooltipContent className="max-w-72">
            {t(
              'settings.connections.cloud.note',
              'A Claude cloud connector. It lives in your Claude account, so only Claude can use it. Knotport doesn’t change or copy it. To use the same service from other agents, share this computer’s account above.'
            )}
          </TooltipContent>
        </Tooltip>
      }
      actions={
        onUseShared ? (
          <Button type="button" variant="ghost-muted" size="xs" onClick={onUseShared}>
            {t('settings.connections.cloud.useShared', 'Use the shared account')}
          </Button>
        ) : null
      }
    />
  )
}
