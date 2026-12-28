// Settings › Bots below the switches: each computer's own group (its Enable toggle, bots, and paired access).
import React, { useState } from 'react'
import { ChevronDown, ChevronRight, Laptop, Server, UserRound } from 'lucide-react'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { GitHubAccountSettings } from '@/components/bots/github/GitHubAccountSettings'
import { LinearAccountSettings } from '@/components/bots/linear/LinearAccountSettings'
import { SlackWorkspacesSettings } from '@/components/bots/slack/SlackWorkspacesSettings'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { EmptyState } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBots, useHostBots } from '@/lib/bot-catalog'
import { useHostBotsListed, useHostBotsListFailed } from '@/lib/bot-known-no-bot'
import { useBotHostKnotportAccount } from '@/lib/bot-host-knotport-account'
import { useBotHostListReadRefused } from '@/lib/bot-host-link-read'
import { useBotHostNeedsBot } from '@/lib/bot-host-page'
import { botHostNeedsBotMessage } from '@/components/bots/bot-host-copy'
import { useAppStore } from '@/store'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { useSharedBotHosts } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { BotSettingsAccount, BotSettingsComputer } from './bot-settings-computers'
import { useServerBotsEnabled } from './use-server-bots-enabled'
import { PairedServerAgentAccessSection } from './PairedServerAgentAccessSwitch'
import { PairedHostServerAccessSwitches } from './PairedHostServerAccessSwitches'
import { usePairedServerAgentAccess } from './use-paired-server-agent-access'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { botAgentLabel } from '@/components/bots/bot-presentation'
import { openBotSettingsPage } from '@/components/bots/bot-settings-open'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'

/** One group: an icon, its name, then what it is or why it is closed; open unless it has no body. */
function SettingsGroup({
  icon: Icon,
  title,
  detail,
  children
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  detail: string | null
  children?: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(true)
  const header = (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <h3 className="shrink-0 text-sm font-semibold">{title}</h3>
      {detail ? (
        <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">
          · {detail}
        </span>
      ) : null}
    </span>
  )
  return (
    <section className="border-t border-border pt-6 first:border-t-0 first:pt-0">
      {children ? (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger variant="bleed-row">
            {header}
            {open ? (
              <ChevronDown className="size-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-4 text-muted-foreground" />
            )}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-3 space-y-3">{children}</div>
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <div className="flex items-center py-2">{header}</div>
      )}
    </section>
  )
}

/** A Knotport account's Slack workspaces, Linear and GitHub, answered by one computer on it. */
export function BotAccountGroup({ account }: { account: BotSettingsAccount }): React.JSX.Element {
  const t = useTranslate()
  const computers = account.computers.join(', ')
  return (
    <SettingsGroup
      icon={UserRound}
      title={account.email ?? t('settings.bots.group.noAccount', 'Knotport account')}
      detail={
        !account.email
          ? t('settings.bots.group.notSignedIn', 'Not signed in · {{computers}}', { computers })
          : account.own
            ? t('settings.bots.group.yourAccount', 'your account · {{computers}}', { computers })
            : computers
      }
    >
      <SlackWorkspacesSettings
        hostId={account.hostId}
        botHostIds={account.hostIds}
        account={account.email}
      />
      <LinearAccountSettings hostId={account.hostId} hostName={account.hostName} />
      <GitHubAccountSettings hostId={account.hostId} hostName={account.hostName} />
    </SettingsGroup>
  )
}

/** The computer's bots, each opening its settings in place of this list. */
function ComputerBots({
  computer,
  needsBot = false
}: {
  computer: BotSettingsComputer
  needsBot?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useHostBots(computer.hostId)
  const listed = useHostBotsListed(computer.hostId)
  const listFailed = useHostBotsListFailed(computer.hostId)
  const refreshRefused = useBotHostListReadRefused(computer.hostId)
  const [retrying, setRetrying] = useState(false)
  // "No bots yet" waits for a list that answered with none, on this computer as on a server.
  if (listFailed && bots.length === 0) {
    return (
      <SettingsInsetGroup>
        <EmptyState
          size="row"
          kind="failed"
          title={t('emptyState.startPage.loadFailed', 'Couldn’t load bots')}
          primaryAction={{
            retry: true,
            busy: retrying,
            onClick: () => {
              setRetrying(true)
              void refreshBots().finally(() => setRetrying(false))
            }
          }}
        />
      </SettingsInsetGroup>
    )
  }
  if (!listed && bots.length === 0) {
    return (
      <SettingsInsetGroup>
        <div
          role="status"
          aria-label={t('emptyState.start.loadingBots', 'Loading bots')}
          className="space-y-2 p-3"
        >
          <Skeleton shape="control" className="h-8 w-full" />
        </div>
      </SettingsInsetGroup>
    )
  }
  // A refused read keeps what the list last read, its bots or none, and says so once, under it.
  return (
    <div>
      {bots.length === 0 ? (
        <SettingsInsetGroup>
          <EmptyState
            size="row"
            kind="first-use"
            title={t('emptyState.start.noBots', 'No bots yet')}
            description={needsBot ? botHostNeedsBotMessage(computer.name) : undefined}
          />
        </SettingsInsetGroup>
      ) : (
        <SettingsInsetGroup>
          {bots.map((bot) => (
            <SettingsInsetRow
              key={bot.id}
              icon={<BotAvatar bot={bot} className="size-6 rounded-md text-xs" />}
              title={bot.name}
              className="[--row-icon-width:24px]"
              detail={[
                botAgentLabel(bot.agent),
                bot.paused
                  ? t('bots.settingsPage.paused', 'Paused')
                  : t('bots.settingsPage.active', 'Active')
              ].join(' · ')}
              onOpen={() => openBotSettingsPage(bot.id)}
            />
          ))}
        </SettingsInsetGroup>
      )}
      <NoticeSlot open={refreshRefused}>
        <p role="status" className="pt-2 text-xs text-muted-foreground">
          {t(
            'emptyState.settings.botsRefreshFailed',
            'Couldn’t refresh bots. Showing the last read.'
          )}
        </p>
      </NoticeSlot>
    </div>
  )
}

function ServerEnableRow({
  hostId,
  host
}: {
  hostId: ExecutionHostId
  host: string
}): React.JSX.Element {
  const t = useTranslate()
  const { enabled, blocked, set } = useServerBotsEnabled(hostId, host)
  return (
    <SettingsSwitchRow
      label={t('settings.bots.enableOnHost', 'Enable bots on {{host}}', { host })}
      description={
        blocked
          ? t('settings.bots.teamDisabled', 'Bots are turned off by your team.')
          : t(
              'settings.bots.enableOnHostDescription',
              'Lets {{host}}’s bots take messages and run automations, for every device paired to it. Turning this off hides them everywhere; their folders, memory and chats stay on {{host}}.',
              { host }
            )
      }
      checked={enabled ?? false}
      disabled={enabled === null || blocked}
      onChange={() => void set(!enabled)}
    />
  )
}

/** The account a live server runs as, or why it has none. */
function useServerAccountLine(computer: BotSettingsComputer): string | null {
  const t = useTranslate()
  const account = useBotHostKnotportAccount(computer.hostId)
  if (!account || account.state === 'unconfigured') {
    return null
  }
  if (account.state === 'signed-in') {
    return account.email ?? null
  }
  return account.state === 'signed-out'
    ? t('settings.bots.group.signedOut', 'Signed out of Knotport')
    : t('settings.bots.group.signInChanged', 'Knotport sign-in changed')
}

function ServerGroup({ computer }: { computer: BotSettingsComputer }): React.JSX.Element {
  const t = useTranslate()
  const host = computer.name
  if (computer.state === 'update-needed') {
    return (
      <SettingsGroup
        icon={Server}
        title={host}
        detail={t(
          'settings.bots.group.updateNeeded',
          'Update Knotport on {{host}} to manage its bots here',
          { host }
        )}
      />
    )
  }
  if (computer.state === 'offline') {
    return (
      <SettingsGroup
        icon={Server}
        title={host}
        detail={t('settings.bots.group.offline', 'Can’t reach {{host}}', { host })}
      />
    )
  }
  return <LiveServerGroup computer={computer} />
}

function LiveServerGroup({ computer }: { computer: BotSettingsComputer }): React.JSX.Element {
  const host = computer.name
  const needsBot = useBotHostNeedsBot(computer.hostId)
  return (
    <SettingsGroup icon={Server} title={host} detail={useServerAccountLine(computer)}>
      <ServerEnableRow hostId={computer.hostId} host={host} />
      <ComputerBots computer={computer} needsBot={needsBot} />
      <PairedHostServerAccessSwitches hostId={computer.hostId} />
    </SettingsGroup>
  )
}

/** The servers this computer is paired to and the hosts of agents shared with it, each with its
 *  switch for messages to bots here. */
function LocalPairedServers(): React.JSX.Element | null {
  const environments = useAppStore((state) => state.runtimeEnvironments)
  const sharedIds = useSharedBotHosts().map((host) => host.environmentId)
  const { servers, refreshFailed, setAccess } = usePairedServerAgentAccess([
    ...environments.map((environment) => environment.id),
    ...sharedIds
  ])
  // A shared agent's host reads as the sidebar names it: a rename, else its owner's computer.
  const sharedLabels = useAppStore((state) =>
    sharedIds
      .map((id) => selectExecutionHostDisplayLabel(state, toRuntimeExecutionHostId(id)))
      .join('\n')
  ).split('\n')
  const labelOf = new Map(sharedIds.map((id, index) => [id, sharedLabels[index]]))
  return (
    <PairedServerAgentAccessSection
      servers={[...servers.values()].map((server) =>
        server.sharedAgentName && labelOf.get(server.environmentId)
          ? { ...server, serverName: labelOf.get(server.environmentId)! }
          : server
      )}
      refreshFailed={refreshFailed}
      onChange={(server, allowed) => setAccess(server.environmentId, allowed)}
    />
  )
}

/** This computer's group: its bots and paired server access; app connections live in Integrations. */
function LocalGroup({ computer }: { computer: BotSettingsComputer }): React.JSX.Element {
  const email = useAppStore((state) => state.knotportProfileAuthStatus?.cloud?.email ?? null)
  return (
    <SettingsGroup icon={Laptop} title={computer.name} detail={email}>
      <ComputerBots computer={computer} />
      <LocalPairedServers />
    </SettingsGroup>
  )
}

export function BotComputerGroup({
  computer
}: {
  computer: BotSettingsComputer
}): React.JSX.Element {
  return computer.local ? <LocalGroup computer={computer} /> : <ServerGroup computer={computer} />
}
