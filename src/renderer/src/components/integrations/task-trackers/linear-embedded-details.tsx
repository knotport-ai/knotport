import React, { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  ListTodo,
  LoaderCircle,
  Unlink
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapse } from '@/components/ui/collapse'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { taskProviderErrorMessage } from '@/lib/work-items/task-provider-error-copy'
import { useAppStore } from '@/store/index'
import { useSettingsTargetReveal } from '@/components/settings/section-layout/settings-target-highlight'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SettingsHostScope } from '../../settings/host-scope/settings-host-scope'
import { UnsealedCredentialNotice } from '../../provider-accounts/UnsealedCredentialNotice'
import { LinearAgentSkillInstallCta } from '../../skills/setup/linear-agent-skill-install-cta'
import { useIntegrationSubordinateRowClass } from '../presentation/integration-card-presentation'
import { LinearApiKeyDialog } from './linear-api-key-dialog'
import { ProviderAccountScopeRow, useLinearCardConnection } from './linear-integration-card'
import { LINEAR_INTEGRATION_SECTION_ID } from './task-provider-integration-section-ids'

type VerificationResult = { state: 'ok' | 'error'; error?: string }

/** Compact Linear task-provider status & workspace controls embedded under the unified Linear row. */
export function LinearTaskProviderEmbeddedDetails({
  hostScope
}: {
  hostScope?: SettingsHostScope
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const mountedRef = useMountedRef()
  const connection = useLinearCardConnection(hostScope)
  const {
    status: linearStatus,
    checking,
    connected,
    unreachableNote,
    writeBlockedNote
  } = connection

  const [open, setOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [testingWorkspaceId, setTestingWorkspaceId] = useState<string | null>(null)
  const [testResultByWorkspace, setTestResultByWorkspace] = useState<
    Record<string, VerificationResult>
  >({})
  const { hostKey } = connection
  const [shownHostKey, setShownHostKey] = useState(hostKey)
  if (shownHostKey !== hostKey) {
    setShownHostKey(hostKey)
    setDialogOpen(false)
    setTestingWorkspaceId(null)
    setTestResultByWorkspace({})
  }
  const hostVisit = useRef(0)
  useLayoutEffect(() => {
    const visits = hostVisit
    return () => void (visits.current += 1)
  }, [hostKey])
  const revealRef = useSettingsTargetReveal<HTMLDivElement>(() => setOpen(true))

  const workspaces = linearStatus.workspaces ?? []
  const subordinateRowClass = useIntegrationSubordinateRowClass('flex items-center gap-3')

  const handleDisconnect = async (workspaceId: string): Promise<void> => {
    const visit = hostVisit.current
    const shown = (): boolean => mountedRef.current && hostVisit.current === visit
    try {
      await connection.disconnect(workspaceId)
    } catch (error) {
      if (!shown()) {
        return
      }
      toast.error(
        t('components.integrations.linear.disconnectFailed', "Couldn't disconnect Linear."),
        { description: errorMessage(error) }
      )
    }
    if (shown()) {
      setTestResultByWorkspace({})
    }
  }

  const handleTest = async (workspaceId: string): Promise<void> => {
    const visit = hostVisit.current
    setTestingWorkspaceId(workspaceId)
    setTestResultByWorkspace((prev) => {
      const next = { ...prev }
      delete next[workspaceId]
      return next
    })
    const result = await connection.test(workspaceId)
    if (!mountedRef.current || hostVisit.current !== visit) {
      return
    }
    setTestResultByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: result.ok
        ? { state: 'ok' }
        : { state: 'error', error: taskProviderErrorMessage(result) }
    }))
    setTestingWorkspaceId(null)
  }

  const statusLabel = connected
    ? t('auto.components.settings.task.tracker.integration.cards.statusConnected', 'Connected')
    : unreachableNote
      ? t('components.integrations.statusUnavailable', 'Unavailable')
      : t(
          'auto.components.settings.task.tracker.integration.cards.statusNotConnected',
          'Not connected'
        )
  const dotClass = connected
    ? 'bg-workspace-status-review'
    : checking
      ? 'bg-annotation-highlight'
      : 'bg-muted-foreground/50'

  return (
    <div
      ref={revealRef}
      data-testid="linear-task-provider-subrow"
      data-settings-section={LINEAR_INTEGRATION_SECTION_ID}
      className="mt-1.5 ml-10.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
          />
          <ListTodo className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate font-medium text-foreground">
            {t('settings.integrations.linearTaskSubrowTitle', 'Issue tracker')}
          </span>
          {connected ? (
            <span className="truncate text-muted-foreground">
              ·{' '}
              {t(
                workspaces.length === 1
                  ? 'auto.components.settings.task.tracker.integration.cards.connectedWorkspaceSingular'
                  : 'auto.components.settings.task.tracker.integration.cards.connectedWorkspacePlural',
                workspaces.length === 1
                  ? '{{count}} workspace connected'
                  : '{{count}} workspaces connected',
                { count: workspaces.length }
              )}
            </span>
          ) : null}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {!checking && !unreachableNote ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={writeBlockedNote !== null}
              onClick={() => setDialogOpen(true)}
            >
              {connected
                ? t(
                    'auto.components.settings.task.tracker.integration.cards.622c224082',
                    'Add workspace access'
                  )
                : t(
                    'auto.components.settings.task.tracker.integration.cards.1a12e33fe5',
                    'Add Linear access'
                  )}
            </Button>
          ) : null}
          {checking ? (
            <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
          ) : (
            <Badge variant={connected ? 'dot' : 'compactMuted'}>
              <span className={cn('size-1.5 rounded-full', dotClass)} aria-hidden="true" />
              {statusLabel}
            </Badge>
          )}
        </div>
      </div>

      <Collapse open={open} keepMounted>
        <div className="space-y-2 pt-2.5">
          <ProviderAccountScopeRow
            scope={connection.scope}
            followsHostPicker={connection.followsHostPicker}
          />
          {writeBlockedNote ? (
            <p className="text-xs text-muted-foreground">{writeBlockedNote}</p>
          ) : null}
          <UnsealedCredentialNotice
            protection={linearStatus.credentialProtection ?? null}
            credentialName={t(
              'auto.components.settings.task.tracker.integration.cards.linearTokenName',
              'Your Linear API token'
            )}
          />
          {connected ? (
            <div className="space-y-2">
              {workspaces.map((workspace) => {
                const testResult = testResultByWorkspace[workspace.id]
                const testing = testingWorkspaceId === workspace.id
                return (
                  <div key={workspace.id} className={subordinateRowClass}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {workspace.organizationName}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {workspace.displayName}
                        {workspace.email ? ` · ${workspace.email}` : ''}
                      </p>
                    </div>
                    {testResult?.state === 'ok' ? (
                      <span className="flex shrink-0 items-center gap-1 text-xs text-status-success">
                        <CheckCircle2 className="size-3.5" />
                        {t(
                          'auto.components.settings.task.tracker.integration.cards.a2c0015fb8',
                          'Verified'
                        )}
                      </span>
                    ) : null}
                    {testResult?.state === 'error' ? (
                      <span className="flex min-w-0 max-w-[220px] shrink items-center gap-1 truncate text-xs text-destructive">
                        <AlertCircle className="size-3.5 shrink-0" />
                        <span className="truncate">{testResult.error}</span>
                      </span>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void handleTest(workspace.id)}
                      disabled={testing || writeBlockedNote !== null}
                    >
                      {testing ? (
                        <>
                          <LoaderCircle className="mr-1 size-3 animate-spin" />
                          {t(
                            'auto.components.settings.task.tracker.integration.cards.3e7c10d286',
                            'Testing...'
                          )}
                        </>
                      ) : (
                        t(
                          'auto.components.settings.task.tracker.integration.cards.c24e56c532',
                          'Test'
                        )
                      )}
                    </Button>
                    <button
                      type="button"
                      disabled={writeBlockedNote !== null}
                      onClick={() => void handleDisconnect(workspace.id)}
                      aria-label={t(
                        'auto.components.settings.task.tracker.integration.cards.dd3529015d',
                        'Disconnect {{value0}}',
                        { value0: workspace.organizationName }
                      )}
                      className="rounded-md p-1 text-muted-foreground/50 transition-colors hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
                    >
                      <Unlink className="size-3.5" />
                    </button>
                  </div>
                )
              })}
              <p className="text-2xs text-muted-foreground/70">
                {t(
                  'auto.components.settings.task.tracker.integration.cards.6224fe9d34',
                  'Each connected Linear workspace has one key stored by the active runtime. Full-access keys can cover all teams the key owner can access; restricted keys can be replaced any time.'
                )}
              </p>
            </div>
          ) : !checking ? (
            <>
              {unreachableNote ? (
                <p className="text-xs text-muted-foreground">{unreachableNote}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'auto.components.settings.task.tracker.integration.cards.cef18762a2',
                    'Add access with a Personal API key from your Linear settings. Full-access keys can see every team the key owner can reach.'
                  )}
                </p>
              )}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={connection.rechecking}
                onClick={connection.recheck}
              >
                {t(
                  'auto.components.settings.task.tracker.integration.cards.c90f2ef419',
                  'Re-check'
                )}
              </Button>
            </>
          ) : null}
          <LinearAgentSkillInstallCta settings={settings} />
        </div>
      </Collapse>

      <LinearApiKeyDialog
        key={hostKey}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        connectLabel="Add Linear access"
        host={connection.dialogHost}
        onConnected={() => setTestResultByWorkspace({})}
        overlayClassName="z-[110]"
        contentClassName="z-[120]"
      />
    </div>
  )
}
