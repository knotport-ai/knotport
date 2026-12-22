import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  useIntegrationCardPresentation,
  useIntegrationCardShellClass
} from './integration-card-presentation'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'

export type IntegrationCardStatusTone = 'connected' | 'attention' | 'neutral'

const STATUS_BADGE_TONE: Record<IntegrationCardStatusTone, StatusBadgeTone> = {
  connected: 'success',
  attention: 'warning',
  neutral: 'neutral'
}

export function IntegrationCardShell(props: {
  icon: React.ReactNode
  name: string
  description: React.ReactNode
  statusLabel: string
  statusTone: IntegrationCardStatusTone
  checking?: boolean
  className?: string
  settingsSectionId?: string
  actions?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  const hub = useIntegrationCardPresentation() === 'hub'
  const shellClass = useIntegrationCardShellClass(props.className)
  const status = props.checking ? (
    <LoaderCircle className="size-4 shrink-0 animate-spin text-muted-foreground" />
  ) : (
    <StatusBadge tone={STATUS_BADGE_TONE[props.statusTone]}>{props.statusLabel}</StatusBadge>
  )

  return (
    <div className={shellClass} data-settings-section={props.settingsSectionId}>
      <div className="flex flex-wrap items-start gap-3">
        <span className="shrink-0 text-muted-foreground">{props.icon}</span>
        <div className="min-w-0 flex-1 basis-[16rem] space-y-0.5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
            {props.name}
            {hub ? status : null}
          </p>
          <p className="text-xs text-muted-foreground">{props.description}</p>
        </div>
        {/* Wrap actions before narrow Settings layouts squeeze provider copy into unreadable columns. */}
        <div
          className={cn(
            'flex basis-full shrink-0 flex-wrap items-center justify-start gap-1.5 min-[1100px]:ml-auto min-[1100px]:basis-auto min-[1100px]:justify-end',
            // A hub's quiet buttons end their text, not their hover fill, on the list's edge.
            hub && 'min-[1100px]:-mr-2'
          )}
        >
          {props.actions}
          {hub ? null : status}
        </div>
      </div>
      {props.children}
    </div>
  )
}

export function IntegrationCardDetails(props: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const hub = useIntegrationCardPresentation() === 'hub'
  return (
    <div
      className={cn(
        hub ? 'mt-2 ml-8 space-y-2' : 'mt-4 space-y-2 border-t border-border/60 pt-4',
        props.className
      )}
    >
      {props.children}
    </div>
  )
}
