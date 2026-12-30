// Attaching an agent in two steps: which one, then exactly what is written and what it will see.
import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { HubAttachAnswer } from '../../../../../shared/mcp-hub/hub-client-views'
import type { HubToolGroup } from '../../../../../shared/mcp-hub/hub-tool-groups'
import { MCP_CONFIG_AGENTS } from '../../../../../shared/mcp-servers/mcp-config-agents'
import { mcpAgentLabel } from '../mcp-servers/mcp-server-words'
import { connectionServiceName, permissionModeName } from './connection-names'
import { POPULAR_AGENTS } from './popular-agents'
import { ConnectionAgentIcon } from './PrincipalTierLine'
import { SetupEntry } from './SetupEntry'
import type { ExternalAgentsState } from './use-external-agents'

/** The three most people use come first. */
const OFFERED_AGENTS = [
  ...POPULAR_AGENTS,
  ...MCP_CONFIG_AGENTS.filter((agent) => !POPULAR_AGENTS.some((popular) => popular === agent))
]

function AgentChoice({
  attached,
  onPick
}: {
  attached: ReadonlySet<string>
  onPick: (agent: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ul role="list" className="-mx-2 max-h-80 overflow-y-auto scrollbar-sleek">
      {OFFERED_AGENTS.map((agent) => (
        <li key={agent}>
          <button
            type="button"
            className="flex min-h-10 w-full items-center gap-3 rounded-md px-2 text-left text-sm text-foreground outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
            onClick={() => onPick(agent)}
          >
            <ConnectionAgentIcon agent={agent} />
            <span className="min-w-0 flex-1 truncate">{mcpAgentLabel(agent)}</span>
            {attached.has(agent) ? (
              <span className="text-xs text-muted-foreground">
                {t('settings.connections.agents.attached', 'Attached')}
              </span>
            ) : null}
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  )
}

function AttachPlan({
  plan,
  agentName,
  managed,
  onManage
}: {
  plan: HubAttachAnswer
  agentName: string
  managed: ReadonlySet<HubToolGroup>
  onManage: (group: HubToolGroup, on: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="min-w-0 space-y-4">
      <SetupEntry file={plan.file} entryName={plan.entryName} entry={plan.entry} />
      <div>
        <h4 className="text-xs font-medium text-muted-foreground">
          {t('settings.connections.attach.willSee', 'What it will see')}
        </h4>
        <ul role="list" className="mt-1">
          {plan.offered.map((group) => (
            <li key={group} className="flex min-h-7 items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{connectionServiceName(group, t)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {permissionModeName('ask_on_write', t)}
              </span>
            </li>
          ))}
          {plan.skipped.map(({ group, to }) => {
            const service = connectionServiceName(group, t)
            const serve = t(
              'settings.connections.attach.serveInstead',
              'Serve through Knotport instead'
            )
            return (
              <li key={group} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                <span className="min-w-0">
                  <span className="block truncate">{service}</span>
                  <span className="block text-xs text-muted-foreground wrap-anywhere">
                    {t(
                      'settings.connections.attach.skipped',
                      'Skipped: {{agent}} already has its own “{{name}}”',
                      { agent: agentName, name: to.name }
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                  {serve}
                  <Switch
                    checked={managed.has(group)}
                    aria-label={`${service}: ${serve}`}
                    onCheckedChange={(on) => onManage(group, on)}
                  />
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

export function AttachAgentDialog({
  agents,
  initialAgent,
  onClose
}: {
  agents: Pick<ExternalAgentsState, 'clients' | 'plan' | 'attach'>
  /** Skips the first step when the owner already named the agent. */
  initialAgent: string | null
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [agent, setAgent] = useState(initialAgent)
  const [plan, setPlan] = useState<HubAttachAnswer | null>(null)
  const [managed, setManaged] = useState<ReadonlySet<HubToolGroup>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const agentName = agent ? mcpAgentLabel(agent) : ''
  const { plan: readPlan } = agents

  const showPlan = (next: string): void => {
    setAgent(next)
    setPlan(null)
    setError(null)
    setManaged(new Set())
  }
  // The plan is read once per agent; the page's own refreshes hand down a new reader each time.
  const [read] = useState(() => readPlan)
  useEffect(() => {
    if (agent === null) {
      return undefined
    }
    let current = true
    read({ agent }).then(
      (answer) => {
        if (current) {
          setPlan(answer)
        }
      },
      (reason: unknown) => {
        if (current) {
          setError(errorMessage(reason))
        }
      }
    )
    return () => {
      current = false
    }
  }, [agent, read])

  const attach = (): void => {
    if (!agent) {
      return
    }
    setBusy(true)
    setError(null)
    void agents
      .attach({ agent, ...(managed.size > 0 ? { manage: [...managed] } : {}) })
      .then(
        () => {
          toast.success(
            t(
              'settings.connections.attach.done',
              'Added to {{agent}}. Restart it to load Knotport’s tools.',
              { agent: agentName }
            )
          )
          onClose()
        },
        (reason: unknown) => setError(errorMessage(reason))
      )
      .finally(() => setBusy(false))
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent steadyTop density="compact" busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {agent
              ? t('settings.connections.agents.attachNamed', 'Attach {{name}}', { name: agentName })
              : t('settings.connections.agents.attachAny', 'Attach an agent')}
          </DialogTitle>
          <DialogDescription>
            {agent
              ? t(
                  'settings.connections.attach.oneEntry',
                  'Knotport adds one entry and changes nothing else in this file.'
                )
              : t(
                  'settings.connections.attach.pick',
                  'Pick the agent that should use this computer’s accounts.'
                )}
          </DialogDescription>
        </DialogHeader>
        {agent === null ? (
          <AgentChoice
            attached={new Set((agents.clients ?? []).map((client) => client.agent))}
            onPick={showPlan}
          />
        ) : plan ? (
          plan.status === 'already_attached' ? (
            <p className="text-sm text-muted-foreground">
              {t('settings.connections.attach.already', '{{agent}} is already attached.', {
                agent: agentName
              })}
            </p>
          ) : (
            <AttachPlan
              plan={plan}
              agentName={agentName}
              managed={managed}
              onManage={(group, on) =>
                setManaged(
                  (current) =>
                    new Set(
                      on ? [...current, group] : [...current].filter((entry) => entry !== group)
                    )
                )
              }
            />
          )
        ) : error ? null : (
          <LoadingSpinner className="mx-auto my-6 size-5" />
        )}
        {error ? <DialogError>{error}</DialogError> : null}
        <DialogFooter>
          <DialogCancel />
          {agent && plan?.status !== 'already_attached' ? (
            <Button type="button" size="sm" disabled={busy || plan === null} onClick={attach}>
              <BusyButtonLabel busy={busy}>
                {t('settings.connections.attach.confirm', 'Add to {{agent}}', { agent: agentName })}
              </BusyButtonLabel>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
