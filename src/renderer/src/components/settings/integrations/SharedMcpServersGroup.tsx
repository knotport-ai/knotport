// The MCP servers this computer gives its bots, and which bots have each one on. A server added from a
// bot's own Connectors tab is in this same list.
import { useMemo, useState } from 'react'
import { Plus, Settings2 } from 'lucide-react'
import { BotToolLogo } from '@/components/bots/apps/BotToolAppRow'
import { BotLogoBare } from '@/components/bots/apps/BotAppRow'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Switch } from '@/components/ui/switch'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import type { Bot } from '../../../../../shared/bot-types'
import { botTakesMcpServer } from '../../../../../shared/bots/bot-mcp-servers'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  mcpServerKeptFromBot,
  mcpServerLine,
  mcpServerNeedsSignIn,
  mcpServerTitle
} from '../mcp-servers/mcp-server-words'
import { openMcpServersSettings } from '../navigation/open-mcp-servers-settings'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { ConnectionRow } from './ConnectionRow'
import { ConnectionUsageStatus } from './ConnectionStatusBadge'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import { ConnectionBotIcon, PrincipalTierLine } from './PrincipalTierLine'
import { useSharedMcpServerDialogs } from './SharedMcpServerDialogs'
import { useSharedMcpServers } from './use-shared-mcp-servers'

export function SharedMcpServersGroup({
  hostScope
}: {
  hostScope: SettingsHostScope
}): React.JSX.Element | null {
  const t = useTranslate()
  const { target } = hostScope
  const shared = useSharedMcpServers(target)
  const { add, signIn, dialogs } = useSharedMcpServerDialogs({ target, servers: shared.servers })
  const [openId, setOpenId] = useState<string | null>(null)
  const hostId = getRuntimeTargetHostId(target)
  const all = useBots()
  const bots = useMemo(
    () => all.filter((bot) => bot.hostId === hostId && !bot.shareViewer),
    [all, hostId]
  )
  if (shared.servers === null) {
    if (!shared.error) {
      return null
    }
    const failure = describeLoadFailure(
      shared.error,
      t('emptyState.settings.sharedMcpNoun', 'shared MCP servers'),
      t,
      { title: t('emptyState.settings.sharedMcpLoadFailed', 'Couldn’t load shared MCP servers') }
    )
    return (
      <SettingsGroup
        id={INTEGRATION_SETTING_TARGET_IDS.sharedMcp}
        wrapAction
        title={t('settings.connections.shared.title', 'Shared MCP servers')}
        description={t(
          'settings.connections.shared.description',
          'Added here or from any bot, and on for every bot until you turn one off. A bot that others can ask starts with them off.'
        )}
      >
        <div className="py-2">
          <EmptyState
            size="card"
            kind={failure.kind}
            title={failure.title}
            description={failure.description}
            details={failure.details}
            primaryAction={{ retry: true, busy: shared.refreshing, onClick: shared.refresh }}
          />
        </div>
      </SettingsGroup>
    )
  }
  const takes = (bot: Bot, server: McpServerView): boolean =>
    botTakesMcpServer(bot, server.name) && mcpServerKeptFromBot(server, bot, t) === null
  const row = (server: McpServerView): React.JSX.Element => {
    const title = mcpServerTitle(server.name)
    const using = bots.filter((bot) => takes(bot, server)).length
    return (
      <ConnectionRow
        key={server.id}
        icon={
          <BotLogoBare.Provider value={true}>
            <BotToolLogo name={server.name} detail={server.detail} />
          </BotLogoBare.Provider>
        }
        name={title}
        detail={mcpServerLine(server)}
        status={
          using > 0 && !mcpServerNeedsSignIn(server) ? (
            <ConnectionUsageStatus
              status="connected"
              summary={t('settings.connections.usage.bots', '{{count}} bots', {
                count: using,
                defaultValue_one: '{{count}} bot'
              })}
            />
          ) : null
        }
        actions={
          mcpServerNeedsSignIn(server) ? (
            <Button type="button" variant="ghost" size="xs" onClick={() => signIn(server)}>
              {t('settings.connections.shared.signIn', 'Sign in')}
            </Button>
          ) : null
        }
        menuItems={
          <DropdownMenuItem onSelect={() => openMcpServersSettings(target, server.id)}>
            <Settings2 />
            {t('settings.connections.identities.manage', 'Manage')}
          </DropdownMenuItem>
        }
        {...(bots.length > 0
          ? {
              open: openId === server.id,
              onOpenChange: (open: boolean) => setOpenId(open ? server.id : null)
            }
          : {})}
      >
        <ul role="list" className="@container/usage">
          {bots.map((bot) => {
            const kept = mcpServerKeptFromBot(server, bot, t)
            const label = t('settings.connections.shared.serverForBot', '{{server}} for {{bot}}', {
              server: title,
              bot: bot.name
            })
            const pending = shared.isPending(bot, server)
            return (
              <PrincipalTierLine
                key={bot.id}
                label={label}
                icon={<ConnectionBotIcon botId={bot.id} />}
                name={bot.name}
                note={kept}
                access={
                  <Switch
                    checked={takes(bot, server)}
                    disabled={pending || kept !== null}
                    pending={pending ? 'saving' : undefined}
                    aria-label={label}
                    onCheckedChange={(next) => void shared.setForBot(bot, server, next)}
                  />
                }
              />
            )
          })}
        </ul>
      </ConnectionRow>
    )
  }
  return (
    <>
      <SettingsGroup
        id={INTEGRATION_SETTING_TARGET_IDS.sharedMcp}
        wrapAction
        title={t('settings.connections.shared.title', 'Shared MCP servers')}
        description={t(
          'settings.connections.shared.description',
          'Added here or from any bot, and on for every bot until you turn one off. A bot that others can ask starts with them off.'
        )}
        action={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="-mr-1.5"
            onClick={() => add('catalog')}
          >
            <Plus className="size-3" />
            {t('bots.connector.management.addMcpServer', 'Add MCP server')}
          </Button>
        }
      >
        {/* A refused read after one that answered keeps the servers it answered and says so once. */}
        <NoticeSlot open={Boolean(shared.error)}>
          {shared.error ? (
            <p data-settings-row="" role="status" className="py-2.5 text-xs text-muted-foreground">
              {t(
                'emptyState.settings.mcpRefreshFailed',
                'Couldn’t refresh MCP servers. Showing the last read.'
              )}
            </p>
          ) : null}
        </NoticeSlot>
        {shared.servers.length === 0 ? (
          <p data-settings-row="" className="content-center py-3.5 text-sm text-badge-neutral">
            {t('settings.connections.shared.empty', 'No shared MCP servers yet.')}
          </p>
        ) : (
          shared.servers.map(row)
        )}
      </SettingsGroup>
      {dialogs}
    </>
  )
}
