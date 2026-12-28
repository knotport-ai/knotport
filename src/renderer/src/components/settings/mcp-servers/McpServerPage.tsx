// Settings › MCP servers › one server: its sign-in or connection status, its own details, which
// agents and workspaces get it, and Remove. A plugin's server keeps its details and stays; its switches still work.
import React, { useEffect, useRef, useState } from 'react'
import { Ellipsis, Loader2, LogOut, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { BotToolLogo } from '@/components/bots/apps/BotToolAppRow'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import type { BotToolProblem } from '../../../../../shared/bot-tools'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  removeMcpServer,
  signOutMcpServer,
  type McpServerView
} from '@/runtime/mcp-servers/mcp-servers-client'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useMcpServers, useStableMcpTarget } from './use-mcp-servers'
import { useMcpHostPlatform, useMcpServerAgents } from './mcp-server-agents'
import { useMcpHostWorkspaces, useMcpHostWorkspacesCatalog } from './use-mcp-host-workspaces'
import {
  mcpServerLine,
  mcpServerNeedsSignIn,
  mcpServerStatus,
  mcpServerTitle,
  mcpServerUnreadable
} from './mcp-server-words'
import { McpStatusLine } from './McpServerRows'
import { McpServerLaunchGroup } from './McpServerLaunchGroup'
import { McpServerPagePlaceholder } from './McpServersPlaceholder'
import { McpServerAgentsGroup } from './McpServerAgentsGroup'
import { McpServerWorkspacesGroup } from './McpServerWorkspacesGroup'
import { McpServerSignInDialog, type McpSignInServer } from './McpServerSignInDialog'
import { showMcpServerChangeToast } from './mcp-server-change-toast'

function SignInRow({
  target,
  hostName,
  server,
  onSignIn
}: {
  target: RuntimeClientTarget
  hostName: string
  server: McpServerView
  onSignIn: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const needs = mcpServerNeedsSignIn(server)
  const unreadable = mcpServerUnreadable(server)
  return (
    <SettingsGroup>
      <div data-settings-row="" className="flex min-h-12 items-center gap-3 py-2">
        <span className="min-w-0 flex-1 text-sm">
          {needs ? (
            <McpStatusLine
              line={
                unreadable
                  ? t(
                      'settings.mcpServers.unreadableOnHost',
                      'Saved sign-in or key can’t be opened on {{host}}',
                      { host: hostName }
                    )
                  : null
              }
              status={{
                label: unreadable
                  ? t('settings.mcpServers.signInAgain', 'Sign in again')
                  : t('settings.mcpServers.status.needsSignIn', 'Needs sign-in'),
                tone: 'attention',
                replacesLine: false
              }}
            />
          ) : (
            t('settings.mcpServers.status.signedIn', 'Signed in')
          )}
        </span>
        {needs ? (
          <Button variant="secondary" size="pill" onClick={onSignIn}>
            {t('settings.mcpServers.signIn', 'Sign in')}
          </Button>
        ) : (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('settings.mcpServers.signInActions', 'Sign-in actions')}
              >
                <Ellipsis className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onSignIn}>
                <RefreshCw />
                {t('settings.mcpServers.signInAgain', 'Sign in again')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() =>
                  void signOutMcpServer(target, server.id).then(
                    () =>
                      showMcpServerChangeToast(
                        target,
                        t('settings.mcpServers.toast.signedOut', 'Signed out of {{name}}', {
                          name: mcpServerTitle(server.name)
                        })
                      ),
                    (error: unknown) => toast.error(botToolErrorMessage(error))
                  )
                }
              >
                <LogOut />
                {t('settings.mcpServers.signOut', 'Sign out')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </SettingsGroup>
  )
}

function ConnectionCheckRow({
  server,
  hostName,
  problem,
  checked,
  checking,
  onCheck
}: {
  server: McpServerView
  hostName: string
  problem: BotToolProblem | undefined
  checked: boolean
  checking: boolean
  onCheck: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const status = mcpServerStatus(server, problem, hostName, t)
  return (
    <SettingsGroup>
      <div data-settings-row="" className="flex min-h-12 items-center gap-3 py-2">
        <span className="min-w-0 flex-1 text-sm">
          {checking ? (
            <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {t('settings.mcpServers.checkingConnection', 'Checking connection…')}
            </span>
          ) : status ? (
            <McpStatusLine line={null} status={status} />
          ) : checked ? (
            <span className="text-xs text-muted-foreground">
              {t('settings.mcpServers.status.ready', 'Connection verified')}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              {t('settings.mcpServers.status.notChecked', 'Not checked yet')}
            </span>
          )}
        </span>
        <Button variant="secondary-pill" size="sm" disabled={checking} onClick={onCheck}>
          <RefreshCw className={checking ? 'animate-spin' : undefined} />
          {t('settings.mcpServers.checkConnection', 'Check connection')}
        </Button>
      </div>
    </SettingsGroup>
  )
}

export function McpServerPage({
  target: given,
  hostName,
  serverId,
  onTitle,
  onBack
}: {
  target: RuntimeClientTarget
  hostName: string
  serverId: string
  /** The page title once the server is read. */
  onTitle: (title: string) => void
  /** Back to the list: the server is gone, or was removed here. */
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const target = useStableMcpTarget(given)
  const { list, upToDate, problems, error, refreshing, checkingProblems, reload, checkProblems } =
    useMcpServers(target)
  const agents = useMcpServerAgents(target)
  const workspaces = useMcpHostWorkspaces(target)
  const workspacesCatalog = useMcpHostWorkspacesCatalog(target)
  const retryPage = (): void => {
    reload()
    workspacesCatalog.retry()
  }
  const platform = useMcpHostPlatform(target)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  const [checkedConnection, setCheckedConnection] = useState(false)
  const [removing, setRemoving] = useState(false)
  const removingRef = useRef(false)
  const server = list?.servers.find((entry) => entry.id === serverId)
  const title = server ? mcpServerTitle(server.name) : null
  const fallbackTitle = t('settings.mcpServers.serverFallbackTitle', 'MCP server')
  useEffect(() => {
    onTitle(title ?? fallbackTitle)
  }, [title, fallbackTitle, onTitle])
  const gone = upToDate && !server
  useEffect(() => {
    if (gone) {
      onBack()
    }
  }, [gone, onBack])
  // The screen says what failed in the person's words; the host's own reason goes to the log.
  useEffect(() => {
    if (error) {
      console.error('[mcp-servers] read failed', error)
    }
  }, [error])
  const failure = error
    ? describeLoadFailure(error, t('emptyState.settings.mcpServerNoun', 'this MCP server'), t, {
        title: t('emptyState.settings.mcpServerLoadFailed', 'Couldn’t load this MCP server')
      })
    : null

  if (!server || !list) {
    return failure ? (
      <div className="px-1">
        <EmptyState
          size="card"
          kind={failure.kind}
          title={failure.title}
          description={failure.description}
          details={failure.details}
          primaryAction={{ retry: true, busy: refreshing, onClick: retryPage }}
        />
      </div>
    ) : (
      <McpServerPagePlaceholder />
    )
  }
  const plugin = server.plugin !== undefined
  const remove = async (): Promise<void> => {
    if (removingRef.current) {
      return
    }
    removingRef.current = true
    setRemoving(true)
    const name = mcpServerTitle(server.name)
    void confirm({
      title: t('settings.mcpServers.remove.title', 'Remove {{name}}?', { name }),
      description: t(
        'settings.mcpServers.remove.line',
        'New sessions on {{host}} won’t have it. Its saved values and sign-in are deleted.',
        { host: hostName }
      ),
      confirmLabel: t('settings.mcpServers.remove.confirm', 'Remove'),
      confirmVariant: 'destructive'
    })
      .then(async (ok) => {
        if (!ok) {
          return
        }
        await removeMcpServer(target, server.id)
        onBack()
        void showMcpServerChangeToast(
          target,
          t('settings.mcpServers.toast.removed', '{{name}} removed', { name })
        )
      })
      .catch((caught: unknown) => {
        toast.error(botToolErrorMessage(caught))
      })
      .finally(() => {
        removingRef.current = false
        setRemoving(false)
      })
  }
  const subtitle = plugin ? (server.plugin?.name ?? '') : mcpServerLine(server)

  return (
    <>
      {failure ? (
        <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="min-w-0 flex-1 text-sm text-destructive">{failure.title}</p>
          <Button variant="secondary-pill" size="sm" onClick={retryPage}>
            <RefreshCw />
            {t('emptyState.retry', 'Try again')}
          </Button>
        </div>
      ) : null}
      <div className="flex items-center gap-4 border-b border-settings-divider pb-5">
        <BotToolLogo name={server.name} detail={server.detail} size="lg" />
        <div className="min-w-0 space-y-1">
          <p
            className="font-mono text-settings-detail wrap-anywhere text-muted-foreground"
            title={plugin ? subtitle : server.detail}
          >
            {subtitle}
          </p>
        </div>
      </div>
      {server.signIn ? (
        <SignInRow
          target={target}
          hostName={hostName}
          server={server}
          onSignIn={() => setSigningIn({ id: server.id, name: server.name, detail: server.detail })}
        />
      ) : (
        <ConnectionCheckRow
          server={server}
          hostName={hostName}
          problem={problems[server.id]}
          checked={checkedConnection}
          checking={checkingProblems}
          onCheck={() => {
            void checkProblems([server.id]).then((result) => {
              if (result !== null) {
                setCheckedConnection(true)
              }
            })
          }}
        />
      )}
      <McpServerLaunchGroup
        target={target}
        server={server}
        platform={platform}
        readOnly={plugin}
        onSaved={(updated) => onTitle(mcpServerTitle(updated.name))}
      />
      {agents && agents.length > 0 ? (
        <McpServerAgentsGroup
          target={target}
          server={server}
          agents={agents}
          agentFiles={list.agentFiles}
          agentProblems={list.agentProblems}
        />
      ) : null}
      <McpServerWorkspacesGroup
        target={target}
        server={server}
        workspaces={workspaces}
        loading={workspacesCatalog.loading}
        retrying={workspacesCatalog.retrying}
        onRetry={workspacesCatalog.canRetry ? workspacesCatalog.retry : undefined}
      />
      {plugin ? null : (
        <div>
          <Button
            variant="ghost-destructive"
            size="sm"
            className="-ml-3"
            busy={removing}
            busyLabel={t('settings.mcpServers.remove.removing', 'Removing…')}
            onClick={() => void remove()}
          >
            <Trash2 />
            {t('settings.mcpServers.remove.button', 'Remove server')}
          </Button>
        </div>
      )}
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signingIn}
        onClose={() => setSigningIn(null)}
      />
    </>
  )
}
