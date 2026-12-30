import React, { useId } from 'react'
import { AlertCircle, CheckCircle2, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  STATUS_POPOVER_META_TEXT,
  STATUS_POPOVER_ROW_TEXT,
  StatusPopoverSectionLabel
} from '../popover/status-popover-parts'
import {
  AgentCliUpdateList,
  type AgentCliUpdateGroup,
  type AgentCliUpdateRow
} from '../updates/AgentCliUpdateList'
import type { ResumeHostSummary } from './attention-summary'
import type { AttentionUpdateId, AttentionUpdateNotice } from './attention-update-notices'

export type AttentionHostRow = Readonly<{
  key: string
  name: string | null
  summary: ResumeHostSummary
  /** Changes whenever the host publishes an answer or its occurrence is replaced. */
  revision: string
}>

export type AttentionPopoverActions = Readonly<{
  onShowHost: (key: string) => void
  onResumeHost: (key: string) => void
  onRetryHost: (key: string) => void
  onResumeAll: () => void
  onOpenUpdate: (id: AttentionUpdateId) => void
  onUpdateCli: (row: AgentCliUpdateRow) => void
  onUpdateAllClis: () => void
  onClose: () => void
}>

const ICON = 'size-3.5 shrink-0'

/** "Resume, build-box": repeated row buttons stay distinct for assistive tech. */
function actionFor(action: string, name: string, t: Translate): string {
  return t('statusBar.attention.actionFor', '{{action}}, {{name}}', {
    action,
    name
  })
}

function SectionHeading({
  label,
  action
}: {
  label: string
  action?: React.ReactNode
}): React.JSX.Element {
  // Same end inset as the rows, so a heading action lines up with their buttons.
  return <StatusPopoverSectionLabel label={label} action={action} />
}

function Row({
  icon,
  name,
  status,
  action
}: {
  icon: React.ReactNode
  name: React.ReactNode
  status: string
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex h-8 items-center gap-2 rounded-lg px-2">
      {icon}
      {name}
      {/* Why it may shrink: a long translated status must not squeeze the name to nothing. */}
      {/* dir="auto": the translated string sets its own direction, so a count never trails its label. */}
      <span
        dir="auto"
        className={cn(
          'ms-auto min-w-0 max-w-[45%] truncate text-muted-foreground tabular-nums',
          STATUS_POPOVER_META_TEXT
        )}
      >
        {status}
      </span>
      {action}
    </div>
  )
}

type HostLine = {
  id: string
  icon: React.ReactNode
  status: string
  action?: 'resume' | 'retry'
}

function hostLines(summary: ResumeHostSummary, t: Translate): HostLine[] {
  const lines: HostLine[] = []
  if (summary.running) {
    lines.push({
      id: 'running',
      icon: (
        <Loader2
          className={`${ICON} animate-spin text-muted-foreground motion-reduce:animate-none`}
        />
      ),
      status: t('statusBar.attention.resumingProgress', 'Resuming {{done}}/{{total}}', {
        done: summary.running.done,
        total: summary.running.total
      })
    })
  }
  if (summary.pendingIds.length > 0) {
    lines.push({
      id: 'pending',
      icon: <RotateCcw className={`${ICON} text-muted-foreground`} />,
      status: String(summary.pendingIds.length),
      action: 'resume'
    })
  }
  if (summary.failureIds.length > 0) {
    const count = summary.failureIds.length
    lines.push({
      id: 'failed',
      icon: <AlertCircle className={`${ICON} text-status-warning-text`} />,
      // An unconfirmed agent may still be working, so it reads "to check", never "failed".
      status: summary.unconfirmed
        ? t('statusBar.attention.toCheck', '{{count}} to check', {
            count,
            defaultValue_one: '{{count}} to check'
          })
        : t('statusBar.attention.failed', '{{count}} failed', {
            count,
            defaultValue_one: '{{count}} failed'
          }),
      action: summary.retryIds.length > 0 ? 'retry' : undefined
    })
  }
  if (summary.resumed > 0) {
    lines.push({
      id: 'resumed',
      icon: <CheckCircle2 className={`${ICON} text-status-success`} />,
      status: t('statusBar.attention.resumed', '{{count}} resumed', {
        count: summary.resumed,
        defaultValue_one: '{{count}} resumed'
      })
    })
  }
  return lines
}

function UpdateRow({
  notice,
  onOpen
}: {
  notice: AttentionUpdateNotice
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const detailId = useId()
  const open = t('statusBar.attention.open', 'Open')
  return (
    <Row
      icon={notice.icon}
      name={
        <span
          title={notice.tooltip}
          className={cn('min-w-0 flex-1 truncate', STATUS_POPOVER_ROW_TEXT)}
        >
          {notice.name}
          {/* The hover detail, readable from keyboard focus on Open too. */}
          <span id={detailId} className="sr-only">
            {notice.tooltip}
          </span>
        </span>
      }
      status={notice.status}
      action={
        <Button
          type="button"
          variant="secondary"
          size="xs-compact"
          aria-label={actionFor(open, notice.name, t)}
          aria-describedby={detailId}
          data-attention-row-action=""
          onClick={onOpen}
        >
          {open}
        </Button>
      }
    />
  )
}

export function StatusBarAttentionPopoverBody({
  hosts,
  notices,
  cliGroups,
  busy,
  actions
}: {
  hosts: readonly AttentionHostRow[]
  notices: readonly AttentionUpdateNotice[]
  cliGroups: readonly AgentCliUpdateGroup[]
  /** Computers that refused a Resume or Retry because another action is still running there. */
  busy: ReadonlySet<string>
  actions: AttentionPopoverActions
}): React.JSX.Element {
  const t = useTranslate()
  const busyLabel = t('statusBar.attention.busy', 'Busy')
  const hostName = (host: AttentionHostRow): string =>
    host.name ?? t('agentCliUpdate.thisComputer', 'This computer')
  const busyNames = hosts.filter((host) => busy.has(host.key)).map(hostName)
  const resumable = hosts.filter((host) => host.summary.pendingIds.length > 0).length
  const resume = t('statusBar.attention.resume', 'Resume')
  const retry = t('statusBar.attention.retry', 'Retry')
  const sections: React.ReactNode[] = []
  if (hosts.length > 0) {
    sections.push(
      <div key="agents" className="flex flex-col gap-0.5">
        <SectionHeading
          label={t('statusBar.attention.agents', 'Agents')}
          action={
            resumable > 1 ? (
              <Button
                type="button"
                variant="secondary"
                size="xs-compact"
                onClick={actions.onResumeAll}
              >
                {t('statusBar.attention.resumeAll', 'Resume all')}
              </Button>
            ) : null
          }
        />
        {/* Says which computer refused, since the popover stays open instead of closing. */}
        <span role="status" className="sr-only">
          {busyNames.length > 0
            ? t('statusBar.attention.busyOn', 'Busy: {{names}}', {
                names: busyNames.join(', ')
              })
            : ''}
        </span>
        {hosts.flatMap((host) => {
          const name = hostName(host)
          const hostBusy = busy.has(host.key)
          return hostLines(host.summary, t).map((line) => (
            <Row
              key={`${host.key}:${line.id}`}
              icon={line.icon}
              name={
                // Opens the host's resume list, where single agents can be picked.
                <button
                  type="button"
                  aria-label={actionFor(
                    t('statusBar.attention.showAgents', 'Show agents'),
                    name,
                    t
                  )}
                  className={cn(
                    '-mx-1 flex min-w-0 flex-1 cursor-pointer items-center rounded px-1 text-start hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                    STATUS_POPOVER_ROW_TEXT
                  )}
                  onClick={() => actions.onShowHost(host.key)}
                >
                  <SmartTruncate text={name} className="flex-1" onTooltipEscape={actions.onClose} />
                </button>
              }
              // Another action still runs there; the button stays so it can be pressed again.
              status={hostBusy && line.action ? busyLabel : line.status}
              action={
                line.action === 'resume' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs-compact"
                    aria-label={actionFor(resume, name, t)}
                    data-attention-row-action=""
                    onClick={() => actions.onResumeHost(host.key)}
                  >
                    {resume}
                  </Button>
                ) : line.action === 'retry' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs-compact"
                    aria-label={actionFor(retry, name, t)}
                    data-attention-row-action=""
                    onClick={() => actions.onRetryHost(host.key)}
                  >
                    {retry}
                  </Button>
                ) : null
              }
            />
          ))
        })}
      </div>
    )
  }
  if (notices.length > 0) {
    sections.push(
      <div key="updates" className="flex flex-col gap-0.5">
        <SectionHeading label={t('statusBar.attention.updates', 'Updates')} />
        {notices.map((notice) => (
          <UpdateRow
            key={notice.id}
            notice={notice}
            onOpen={() => actions.onOpenUpdate(notice.id)}
          />
        ))}
      </div>
    )
  }
  if (cliGroups.some((group) => group.rows.length > 0)) {
    // Agent CLIs keep their own list, with Update and Update all as before.
    sections.push(
      <AgentCliUpdateList
        key="clis"
        groups={cliGroups}
        onUpdate={actions.onUpdateCli}
        onUpdateAll={actions.onUpdateAllClis}
      />
    )
  }
  return <div className="flex flex-col gap-2">{sections}</div>
}
