import { Copy, ExternalLink, Loader2, SquareTerminal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { cn } from '@/lib/class-names'
import {
  STATUS_POPOVER_META_TEXT,
  STATUS_POPOVER_ROW_TEXT,
  StatusPopoverSectionLabel
} from '../popover/status-popover-parts'
import { useAppStore } from '@/store/index'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { AgentCliUpdateFailedChip } from '@/components/agent-cli-update/AgentCliUpdateFailedChip'
import { openAgentCliUpdateFailure } from '@/components/agent-cli-update/agent-cli-update-failure-modal'
import { agentCliUpdateHostTarget } from '@/store/slices/runtime-host-updates/agent-cli-updates'
import {
  findAgentCliUpdateWorkspace,
  isAgentCliUpdateLink,
  runAgentCliUpdateInTerminal
} from '@/components/agent-cli-update/agent-cli-update-terminal'
import {
  agentCliUpdateHostRows,
  agentCliUpdateStartable,
  type AgentCliUpdateHost,
  type AgentCliUpdateHostRow
} from '../../../../../shared/agent-launch/installation/agent-cli-update-runs'
import {
  isAgentCliUpdateAgent,
  type AgentCliUpdate
} from '../../../../../shared/agent-launch/installation/agent-cli-update'
import { agentCliUpdateIdentity } from './agent-cli-update-identity'

export type AgentCliUpdateRow = AgentCliUpdateHostRow & { hostKey: string; manualOnly?: never }

type ManualCliUpdateRow = {
  hostKey: string
  agent: string
  update: Omit<AgentCliUpdate, 'agent'>
  run: null
  manualOnly: true
}

type CliUpdateListRow = AgentCliUpdateRow | ManualCliUpdateRow

/** Every update offered or run on a host, including one started from a chat's notice. */
export function agentCliUpdateRows(hostKey: string, host: AgentCliUpdateHost): CliUpdateListRow[] {
  const known = agentCliUpdateHostRows(host).map((row) => ({ hostKey, ...row }))
  // A newer host can offer an ID outside this client's update RPC enum. Show its instructions
  // while keeping it out of unattended updates and the known-agent update toast.
  const manual = host.updates
    .filter((update) => !isAgentCliUpdateAgent(update.agent))
    .map((update): ManualCliUpdateRow => ({
      hostKey,
      agent: update.agent,
      update,
      run: null,
      manualOnly: true
    }))
  return [...known, ...manual]
}

export type AgentCliUpdateGroup = {
  hostKey: string
  /** Null when every row is on this computer and no other host is added, so no host heading is needed. */
  label: string | null
  rows: readonly CliUpdateListRow[]
}

export function isStartableCliUpdateRow(row: CliUpdateListRow): row is AgentCliUpdateRow {
  return !row.manualOnly && agentCliUpdateStartable(row)
}

export function runAgentCliUpdateRow(row: AgentCliUpdateRow): void {
  void useAppStore.getState().runAgentCliUpdate(agentCliUpdateHostTarget(row.hostKey), row.agent)
}

/** For a CLI Knotport can't update itself: the user runs its command in a terminal. Resolves whether it copied. */
export function copyAgentCliUpdateCommand(
  command: string,
  t: Translate,
  // Off when the button itself shows that it copied.
  { announce = true }: { announce?: boolean } = {}
): Promise<boolean> {
  return window.api.ui.writeClipboardText(command).then(
    () => {
      if (announce) {
        toast.success(t('agentCliUpdate.commandCopied', 'Command copied'))
      }
      return true
    },
    () => {
      toast.error(t('agentCliUpdate.commandNotCopied', 'Could not copy the command'))
      return false
    }
  )
}

function AgentCliUpdateListRow({
  row,
  hostLabel,
  onUpdate
}: {
  row: CliUpdateListRow
  /** The computer heading this row sits under, when the list names computers. */
  hostLabel: string | null
  onUpdate: (row: AgentCliUpdateRow) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { update, run } = row
  const manual = update && (row.manualOnly || !update.runnable) ? update.command : null
  const link = manual && isAgentCliUpdateLink(manual) ? manual.trim() : null
  // Commands Knotport must not run unattended run in a visible terminal on the CLI's own host.
  const canRunInTerminal = useAppStore(
    (s) => manual !== null && !link && findAgentCliUpdateWorkspace(s, row.hostKey) !== null
  )
  const { name: product, icon } = agentCliUpdateIdentity(row.agent, t)
  // Repeated Update, Try again and Copy buttons name the CLI and computer they act on, after the
  // visible label so speech and voice control match what is shown.
  const target = hostLabel
    ? t('agentCliUpdate.cliOnHost', '{{cli}} on {{host}}', { cli: product, host: hostLabel })
    : product
  const named = (label: string): string =>
    t('statusBar.attention.actionFor', '{{action}}, {{name}}', { action: label, name: target })
  const tryAgain = t('agentCliUpdate.tryAgain', 'Try again')
  const updateLabel = t('agentCliUpdate.update', 'Update')
  const copyLabel = t('agentCliUpdate.copyCommand', 'Copy')
  const runInTerminalLabel = t('agentCliUpdate.runInTerminal', 'Run in terminal')
  const openLabel = t('agentCliUpdate.open', 'Open')
  const failed = t('agentCliUpdate.failedChip', 'Failed · Details')
  const versions = update
    ? t('agentCliUpdate.versions', '{{installed}} → {{latest}}', {
        installed: update.installedVersion,
        latest: update.latestVersion
      })
    : null
  return (
    <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
      <div className="flex min-w-0 max-w-full items-center gap-2">
        <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center">
          {icon}
        </span>
        <span
          className={cn(
            'min-w-0 [overflow-wrap:anywhere] text-foreground',
            STATUS_POPOVER_ROW_TEXT
          )}
        >
          {product}
        </span>
      </div>
      {versions && !run ? (
        // Versions always read left to right, so an RTL layout never shows an upgrade backwards.
        <span
          dir="ltr"
          className={cn(
            'ms-auto min-w-0 max-w-full [overflow-wrap:anywhere] text-muted-foreground tabular-nums',
            STATUS_POPOVER_META_TEXT
          )}
        >
          {versions}
        </span>
      ) : null}
      {manual ? (
        <p
          className={cn(
            'min-w-0 basis-full [overflow-wrap:anywhere] text-muted-foreground',
            STATUS_POPOVER_META_TEXT
          )}
        >
          {link
            ? t('agentCliUpdate.linkHint', 'Update from:')
            : t('agentCliUpdate.manualHint', 'Run in a terminal:')}{' '}
          <code className="inline-block max-w-full align-top font-mono text-foreground">
            {manual}
          </code>
        </p>
      ) : null}
      <div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5">
        {run?.phase === 'queued' ? (
          <span className={cn('text-muted-foreground', STATUS_POPOVER_META_TEXT)}>
            {t('agentCliUpdate.queued', 'Queued')}
          </span>
        ) : run?.phase === 'running' ? (
          <>
            <span className={cn('text-muted-foreground', STATUS_POPOVER_META_TEXT)}>
              {t('agentCliUpdate.updating', 'Updating…')}
            </span>
            <Loader2 className="size-3 animate-spin text-muted-foreground motion-reduce:animate-none" />
          </>
        ) : run?.phase === 'failed' && !row.manualOnly ? (
          <>
            <AgentCliUpdateFailedChip
              ariaLabel={named(failed)}
              onOpen={() =>
                openAgentCliUpdateFailure({
                  hostKey: row.hostKey,
                  agent: row.agent,
                  tryAgain: () => onUpdate(row)
                })
              }
            />
            <Button
              type="button"
              variant="secondary"
              size="xs-compact"
              aria-label={named(tryAgain)}
              data-attention-row-action=""
              onClick={() => onUpdate(row)}
            >
              {tryAgain}
            </Button>
          </>
        ) : (
          <>
            {link ? (
              <Button
                type="button"
                variant="secondary"
                size="xs-compact"
                aria-label={named(openLabel)}
                data-attention-row-action=""
                onClick={() => openAppHttpLink(link, { destination: 'system' })}
              >
                <ExternalLink />
                {openLabel}
              </Button>
            ) : manual ? (
              <>
                {canRunInTerminal ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs-compact"
                    aria-label={named(runInTerminalLabel)}
                    data-attention-row-action=""
                    onClick={() => void runAgentCliUpdateInTerminal(row.hostKey, manual)}
                  >
                    <SquareTerminal />
                    {runInTerminalLabel}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="xs-compact"
                  aria-label={named(copyLabel)}
                  data-attention-row-action=""
                  onClick={() => void copyAgentCliUpdateCommand(manual, t)}
                >
                  <Copy />
                  {copyLabel}
                </Button>
              </>
            ) : !row.manualOnly ? (
              <Button
                type="button"
                variant="secondary"
                size="xs-compact"
                aria-label={named(updateLabel)}
                data-attention-row-action=""
                onClick={() => onUpdate(row)}
              >
                {updateLabel}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

/** The status bar popover's body: one row per CLI, grouped by host when more than one is listed. */
export function AgentCliUpdateList({
  groups,
  onUpdate,
  onUpdateAll
}: {
  groups: readonly AgentCliUpdateGroup[]
  onUpdate: (row: AgentCliUpdateRow) => void
  onUpdateAll: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rows = groups.flatMap((group) => group.rows)
  const startable = rows.filter(isStartableCliUpdateRow)
  return (
    <div className="flex flex-col gap-0.5">
      {/* Same right inset as the rows, so Update all lines up with their buttons. */}
      <StatusPopoverSectionLabel
        // One word like the popover's other section headings; the count is on the pill.
        label={t('agentCliUpdate.sectionHeading', 'CLIs')}
        action={
          startable.length > 1 ? (
            <Button
              type="button"
              variant="secondary"
              size="xs-compact"
              data-attention-row-action=""
              onClick={onUpdateAll}
            >
              {t('agentCliUpdate.updateAll', 'Update all')}
            </Button>
          ) : null
        }
      />
      {groups.map((group) => (
        <div key={group.hostKey} className="flex min-w-0 flex-col gap-1">
          {group.label ? (
            // Why truncate: a long unbroken computer name must not widen the popover.
            <div
              title={group.label}
              className="truncate px-2 pt-1.5 pb-1 text-2xs text-muted-foreground"
            >
              {group.label}
            </div>
          ) : null}
          {group.rows.map((row) => (
            <AgentCliUpdateListRow
              key={row.agent}
              row={row}
              hostLabel={group.label}
              onUpdate={onUpdate}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
