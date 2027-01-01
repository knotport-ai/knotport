// Repository settings › MCP servers, on a host that serves them: which of the host's servers are on in
// this repo/folder (the same Workspaces choice a server's page edits), then the servers its own files define.
import React, { useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { BotToolLogo } from '@/components/bots/apps/BotToolAppRow'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { isFolderRepo } from '../../../../../../shared/repository/repo-kind'
import {
  setMcpServerWorkspaces,
  type McpServerView
} from '@/runtime/mcp-servers/mcp-servers-client'
import { SettingsGroup, SettingsGroupSubsection } from '../../section-layout/SettingsGroup'
import {
  useMcpServers,
  useStableMcpTarget,
  type McpReadOutcome
} from '../../mcp-servers/use-mcp-servers'
import { isMcpWorkspaceOn, withMcpWorkspace } from '../../mcp-servers/mcp-server-workspace-choice'
import {
  mcpServerLine,
  mcpServerNeedsSignIn,
  mcpServerStatus,
  mcpServerTitle,
  type McpRowStatus
} from '../../mcp-servers/mcp-server-words'
import { McpAddServerRow, McpStatusLine } from '../../mcp-servers/McpServerRows'
import { McpServersAddDialog } from '../../mcp-servers/McpServersAddDialog'
import {
  McpServerSignInDialog,
  type McpSignInServer
} from '../../mcp-servers/McpServerSignInDialog'
import { showMcpServerChangeToast } from '../../mcp-servers/mcp-server-change-toast'
import { useSettingsHostLabel } from '../../host-scope/use-host-setting'
import { useRepoMcpConfigs } from './use-repo-mcp-configs'
import { McpRepoServersPlaceholder, useRememberRepoServerCount } from './McpRepoServersPlaceholder'
import { McpConfigFileRow } from './McpConfigFileRow'
import { openMcpServersSettings } from '../../navigation/open-mcp-servers-settings'

function ServerRow({
  name,
  logoName,
  detail,
  line,
  status,
  onOpen,
  control
}: {
  name: string
  logoName?: string
  detail?: string
  line: string
  status?: McpRowStatus | null
  onOpen?: () => void
  control?: React.ReactNode
}): React.JSX.Element {
  const body = (
    <>
      <BotToolLogo name={logoName ?? name} detail={detail} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm leading-5 font-medium" title={name}>
          {name}
        </span>
        {status !== undefined ? (
          <McpStatusLine line={line} status={status} />
        ) : (
          <span className="block truncate text-xs leading-4 text-muted-foreground" title={line}>
            {line}
          </span>
        )}
      </span>
    </>
  )
  return (
    <div data-settings-row="">
      <div className="flex min-h-[42px] items-center gap-3">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {body}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
        )}
        {control}
      </div>
    </div>
  )
}

/** The screen says a failed read in the person's words; its reason goes to the log, once for each read. */
function logRepoServersRead({ listed }: McpReadOutcome): void {
  if (listed.status === 'rejected') {
    console.error('[mcp-servers] repository list read failed', listed.reason)
  }
}

export function McpRepoServersSection({
  repo,
  target: given
}: {
  repo: Repo
  target: RuntimeClientTarget
}): React.JSX.Element {
  const t = useTranslate()
  const isFolder = isFolderRepo(repo)
  const target = useStableMcpTarget(given)
  const hostName = useSettingsHostLabel(target)
  const { list, error, refreshing, refresh } = useMcpServers(target, false, logRepoServersRead)
  const files = useRepoMcpConfigs(repo)
  const [adding, setAdding] = useState(false)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set())
  const servers = list?.servers ?? []
  useRememberRepoServerCount(list?.servers.length ?? null)
  const fileServers = files.visibleConfigs.flatMap((config) =>
    config.status === 'valid' ? config.servers.map((server) => ({ server, config })) : []
  )
  // Each file that gives servers gets its Open; one Knotport can't read says why, as MCP configs does.
  const contributing = files.visibleConfigs.filter(
    (config) => config.status === 'valid' && config.servers.length > 0
  )
  const broken = files.visibleConfigs.filter(
    (config) => config.status !== 'valid' || config.readError
  )

  const setOn = (server: McpServerView, on: boolean): void => {
    setSavingIds((current) => new Set([...current, server.id]))
    void setMcpServerWorkspaces(
      target,
      server.id,
      withMcpWorkspace(server.workspaces, repo.id, on),
      server.workspaces
    )
      .then(() =>
        showMcpServerChangeToast(
          target,
          on
            ? t('settings.mcpServers.toast.repoOn', '{{name}} turned on in {{repo}}', {
                name: mcpServerTitle(server.name),
                repo: repo.displayName
              })
            : t('settings.mcpServers.toast.repoOff', '{{name}} turned off in {{repo}}', {
                name: mcpServerTitle(server.name),
                repo: repo.displayName
              })
        )
      )
      .catch((caught: unknown) => toast.error(botToolErrorMessage(caught)))
      .finally(() =>
        setSavingIds((current) => {
          const next = new Set(current)
          next.delete(server.id)
          return next
        })
      )
  }

  const handleRefresh = (): void => {
    refresh()
    void files.loadConfigs()
  }
  const isBusyRefreshing = refreshing || files.loading
  const failedTitle = t('emptyState.settings.mcpLoadFailed', 'Couldn’t load MCP servers')
  // While the failure offers Try again it is the one way to read again, so it reads what Refresh reads.
  const failed = (
    <EmptyState
      size="row"
      kind="failed"
      title={failedTitle}
      primaryAction={{ retry: true, busy: isBusyRefreshing, onClick: handleRefresh }}
    />
  )

  return (
    <SettingsGroup
      title={t('settings.mcpServers.title', 'MCP servers')}
      description={t(
        'settings.mcpServers.repo.inheritedDescription',
        'Inherits global MCP servers enabled for all workspaces on {{host}}. Toggle a server below to override it here.',
        { host: hostName }
      )}
      action={
        <span className="flex items-center gap-1">
          <Button variant="ghost" size="xs" onClick={() => openMcpServersSettings(target)}>
            <ExternalLink className="size-3.5" />
            {t('settings.mcpServers.repo.manageGlobal', 'Manage global')}
          </Button>
          <span className={error ? 'invisible contents' : 'contents'}>
            <Button variant="ghost" size="xs" disabled={isBusyRefreshing} onClick={handleRefresh}>
              <RefreshCw className={isBusyRefreshing ? 'size-3.5 animate-spin' : 'size-3.5'} />
              {t('settings.mcpServers.refresh', 'Refresh')}
            </Button>
          </span>
        </span>
      }
    >
      <SettingsGroupSubsection
        title={
          isFolder
            ? t('settings.mcpServers.folder.on', 'On in this folder')
            : t('settings.mcpServers.repo.on', 'On in this repo')
        }
      >
        {/* A read that fails with servers listed keeps them, with the notice above them. */}
        <NoticeSlot open={Boolean(error) && list !== null}>
          <div data-settings-row="">{failed}</div>
        </NoticeSlot>
        {list !== null ? null : error ? (
          // A first read that fails stands where its placeholder stood, over an unseen copy of it.
          <div className="grid">
            <div aria-hidden className="invisible col-start-1 row-start-1">
              <McpRepoServersPlaceholder />
            </div>
            <div className="col-start-1 row-start-1 self-center">{failed}</div>
          </div>
        ) : (
          <McpRepoServersPlaceholder />
        )}
        {servers.map((server) => {
          const title = mcpServerTitle(server.name)
          const status = mcpServerStatus(server, undefined, hostName, t)
          const needsSignIn = mcpServerNeedsSignIn(server)
          const saving = savingIds.has(server.id)
          const isOn = isMcpWorkspaceOn(server.workspaces, repo.id)
          const isInherited =
            isOn && server.workspaces.later && !server.workspaces.on.includes(repo.id)
          const isExcluded = server.workspaces.later && server.workspaces.off.includes(repo.id)
          const scopeLabel = isInherited
            ? t('settings.mcpServers.repo.scopeInherited', 'Inherited')
            : isExcluded
              ? t('settings.mcpServers.repo.scopeOffHere', 'Off here')
              : isOn
                ? t('settings.mcpServers.repo.scopeOnlyHere', 'Project override')
                : null
          return (
            <ServerRow
              key={server.id}
              name={title}
              logoName={server.name}
              detail={server.detail}
              line={server.plugin ? server.plugin.name : mcpServerLine(server)}
              status={status}
              onOpen={() => openMcpServersSettings(target, server.id)}
              control={
                <span className="flex shrink-0 items-center gap-2">
                  {scopeLabel ? (
                    <span className="text-xs text-muted-foreground">{scopeLabel}</span>
                  ) : null}
                  {needsSignIn ? (
                    <Button
                      variant="secondary"
                      size="pill"
                      onClick={() =>
                        setSigningIn({ id: server.id, name: server.name, detail: server.detail })
                      }
                    >
                      {t('settings.mcpServers.signIn', 'Sign in')}
                    </Button>
                  ) : null}
                  <Switch
                    checked={isOn}
                    disabled={saving}
                    pending={saving ? 'saving' : undefined}
                    aria-label={title}
                    onCheckedChange={(on) => setOn(server, on)}
                  />
                </span>
              }
            />
          )
        })}
        <McpAddServerRow
          label={
            isFolder
              ? t('settings.mcpServers.folder.add', 'Add a server for this folder')
              : t('settings.mcpServers.repo.add', 'Add a server for this repo')
          }
          disabled={list === null}
          onOpen={() => {
            if (list !== null) {
              setAdding(true)
            }
          }}
        />
      </SettingsGroupSubsection>
      {fileServers.length > 0 || broken.length > 0 || files.inspectionUnavailableMessage ? (
        <SettingsGroupSubsection
          title={
            isFolder
              ? t('settings.mcpServers.folder.files', 'From this folder’s files')
              : t('settings.mcpServers.repo.files', 'From this repo’s files')
          }
          action={
            contributing.length > 0 ? (
              <span className="flex items-center gap-1">
                {contributing.map((config) => (
                  <Button
                    key={config.candidate.relativePath}
                    variant="ghost"
                    size="xs"
                    onClick={() => files.handleOpen(config)}
                  >
                    <ExternalLink />
                    {t('settings.mcpServers.repo.open', 'Open {{file}}', {
                      file: config.candidate.relativePath
                    })}
                  </Button>
                ))}
              </span>
            ) : undefined
          }
        >
          {fileServers.map(({ server, config }) => {
            const detailText =
              (server.url ?? server.command)?.replace(/^https?:\/\//i, '').trim() ||
              server.issue ||
              t('settings.mcp.invalidServer', 'Invalid server')
            const invalidStatus: McpRowStatus | undefined =
              server.status === 'invalid' || server.issue
                ? {
                    label: server.issue ?? t('settings.mcp.invalidServer', 'Invalid server'),
                    tone: 'failed',
                    replacesLine: false
                  }
                : undefined
            return (
              <ServerRow
                key={`${config.candidate.relativePath}:${server.name}`}
                name={server.name}
                detail={server.url}
                line={
                  invalidStatus
                    ? config.candidate.relativePath
                    : `${detailText} · ${config.candidate.relativePath}`
                }
                status={invalidStatus}
              />
            )
          })}
          {broken.map((config) => (
            <McpConfigFileRow
              key={config.candidate.relativePath}
              config={config}
              onOpen={files.handleOpen}
            />
          ))}
          {files.inspectionUnavailableMessage ? (
            <p data-settings-row="" className="text-xs text-muted-foreground">
              {files.inspectionUnavailableMessage}
            </p>
          ) : null}
        </SettingsGroupSubsection>
      ) : null}
      {list !== null ? (
        <McpServersAddDialog
          target={target}
          servers={list.servers}
          open={adding}
          onOpenChange={setAdding}
          onSignIn={setSigningIn}
          workspaces={{ later: false, on: [repo.id], off: [] }}
          onManage={(server) => openMcpServersSettings(target, server.id)}
        />
      ) : null}
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signingIn}
        onClose={() => setSigningIn(null)}
      />
    </SettingsGroup>
  )
}
