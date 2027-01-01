// Bot settings › Tools: whether the bot's sessions also take its host's MCP servers (Settings › MCP
// servers), above the tools only it has. Shown only by a host that serves them.
import React, { useState } from 'react'
import { Plug } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmptyStateRetryButton } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import { changed } from '@/components/bots/bot-tools-revision'
import type { Bot } from '../../../../../shared/bot-types'
import { botMcpServers, botTakesMcpServer } from '../../../../../shared/bots/bot-mcp-servers'
import {
  isMcpServerOnInWorkspace,
  normalizeMcpAgentId
} from '../../../../../shared/mcp-servers/mcp-servers'
import { openMcpServersSettings } from '../navigation/open-mcp-servers-settings'
import { logMcpRead } from '../mcp-servers/use-mcp-read-failures'
import {
  useMcpServers,
  useStableMcpTarget,
  type McpServersState
} from '../mcp-servers/use-mcp-servers'
import { mcpAgentLabel, mcpAgentProblemText, mcpServerTitle } from '../mcp-servers/mcp-server-words'

/** What the last read of the host's servers says for this bot: a restriction of its agent, or names. */
function HostServerNames({ bot, read }: { bot: Bot; read: McpServersState }): React.JSX.Element {
  const t = useTranslate()
  const { list, error, refreshing, refresh } = read
  const agentId = normalizeMcpAgentId(bot.agent)
  const agentProblem = list?.agentProblems?.[agentId] ?? list?.agentProblems?.[bot.agent]

  if (agentProblem) {
    const problemText = mcpAgentProblemText(agentId, agentProblem, t)
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span
          aria-hidden
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            agentProblem.kind === 'blocked' ? 'bg-status-warning' : 'bg-muted-foreground/40'
          )}
        />
        <span className="truncate" title={problemText}>
          {problemText}
        </span>
      </span>
    )
  }

  if (!list && error) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span role="status">
          {t('emptyState.settings.mcpLoadFailed', 'Couldn’t load MCP servers')}
        </span>
        <EmptyStateRetryButton
          variant="link-quiet"
          size="inlineText"
          busy={refreshing}
          onClick={refresh}
        />
      </span>
    )
  }

  if (!list) {
    return (
      <span
        role="status"
        aria-busy="true"
        aria-label={t('settings.mcpServers.loading', 'Reading MCP servers…')}
        className="block"
      >
        <Skeleton className="mt-1 h-3 w-36" />
      </span>
    )
  }

  // Only servers enabled for this bot's agent AND enabled outside specific workspaces (later === true).
  const off = botMcpServers(bot).kind === 'off'
  const agentAllowed = list.servers.filter(
    (server) => !server.agentsOff.includes(agentId) && (off || botTakesMcpServer(bot, server.name))
  )
  const names = agentAllowed
    .filter((server) => isMcpServerOnInWorkspace(server.workspaces, null))
    .map((server) => mcpServerTitle(server.name))

  let text: string
  if (names.length > 0) {
    text = names.join(', ')
  } else if (list.servers.length === 0) {
    text = t('emptyState.settings.noMcpServers', 'No MCP servers yet')
  } else if (agentAllowed.length === 0) {
    text = t('settings.bots.tools.hostMcpOffForAgent', 'All host servers are off for {{agent}}', {
      agent: mcpAgentLabel(agentId)
    })
  } else {
    text = t(
      'settings.bots.tools.hostMcpWorkspaceOnly',
      'Host servers are limited to specific workspaces'
    )
  }

  return (
    <span className="block truncate text-xs text-muted-foreground" title={text}>
      {text}
    </span>
  )
}

export function BotHostMcpServersRow({
  bot,
  enabled
}: {
  bot: Bot
  enabled: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const target = useStableMcpTarget(botTarget(bot))
  const read = useMcpServers(target, false, logMcpRead)
  const [saving, setSaving] = useState(false)
  const title = t('settings.bots.tools.hostMcp', 'Your MCP servers')
  const set = (next: boolean): void => {
    setSaving(true)
    void callBotRpc(bot, 'bots.tools.setHostMcpServers', { botId: bot.id, enabled: next })
      .then(changed)
      .catch((error: unknown) => toast.error(botToolErrorMessage(error)))
      .finally(() => setSaving(false))
  }
  return (
    <div className="px-3 py-[9px]">
      <div className="flex items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
          <Plug className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{title}</span>
          <HostServerNames bot={bot} read={read} />
        </span>
        <Button
          type="button"
          variant="link-muted"
          size="inlineText"
          className="shrink-0"
          onClick={() => openMcpServersSettings(target)}
        >
          {t('settings.bots.tools.hostMcpManage', 'Manage')}
        </Button>
        <Switch
          checked={bot.allowedMcpServers ? bot.allowedMcpServers.length > 0 : enabled}
          disabled={saving}
          pending={saving ? 'saving' : undefined}
          aria-label={title}
          onCheckedChange={set}
        />
      </div>
      {/* A refused read after one that answered keeps what it answered, names or the agent's
          restriction, and says so once, across the row right under them, so the row's controls stay
          put and the line has the row's width to fold in. */}
      <NoticeSlot open={Boolean(read.list && read.error)}>
        {read.list && read.error ? (
          <p role="status" className="pl-11 text-xs text-muted-foreground">
            {t(
              'emptyState.settings.mcpRefreshFailed',
              'Couldn’t refresh MCP servers. Showing the last read.'
            )}
          </p>
        ) : null}
      </NoticeSlot>
    </div>
  )
}
