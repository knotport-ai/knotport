import React from 'react'
import { Plug } from 'lucide-react'
import { AzureDevOpsIcon } from '@/components/icons/AzureDevOpsIcon'
import { BitbucketIcon } from '@/components/icons/BitbucketIcon'
import { ComposioIcon } from '@/components/icons/ComposioIcon'
import { GiteaIcon } from '@/components/icons/GiteaIcon'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { GitLabIcon } from '@/components/icons/GitLabIcon'
import { GoogleIcon } from '@/components/icons/GoogleIcon'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { RemoteMcpIcon } from '@/components/icons/RemoteMcpIcon'
import { SlackIcon } from '@/components/icons/SlackIcon'
import { TimnehIcon } from '@/components/icons/TimnehIcon'
import { cn } from '@/lib/class-names'

export type IntegrationIconId =
  | 'google'
  | 'gmail'
  | 'google_calendar'
  | 'google_drive'
  | 'github'
  | 'linear'
  | 'slack'
  | 'timneh'
  | 'gitlab'
  | 'bitbucket'
  | 'azuredevops'
  | 'gitea'
  | 'remote-mcp'
  | 'composio'
  | (string & {})

export function IntegrationGlyph({
  id,
  className = 'size-4 shrink-0'
}: {
  id: IntegrationIconId
  className?: string
}): React.JSX.Element {
  switch (id) {
    case 'google':
    case 'gmail':
    case 'google_calendar':
    case 'google_drive':
      return <GoogleIcon className={className} />
    case 'github':
      return <GitHubIcon className={className} />
    case 'linear':
      return <LinearIcon className={className} />
    case 'slack':
      return <SlackIcon className={className} />
    case 'timneh':
      return <TimnehIcon className={className} />
    case 'gitlab':
      return <GitLabIcon className={className} />
    case 'bitbucket':
      return <BitbucketIcon className={className} />
    case 'azuredevops':
      return <AzureDevOpsIcon className={className} />
    case 'gitea':
      return <GiteaIcon className={className} />
    case 'remote-mcp':
      return <RemoteMcpIcon className={className} />
    case 'composio':
      return <ComposioIcon className={className} />
    default:
      return <Plug className={className} aria-hidden="true" />
  }
}

/** Uniform soft surface container + centered brand vector icon shared across Settings -> Integrations. */
export function IntegrationIconBadge({
  id,
  size = 'md',
  className
}: {
  id: IntegrationIconId
  size?: 'sm' | 'md'
  className?: string
}): React.JSX.Element {
  return (
    <span
      data-integration-icon-badge={String(id)}
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center bg-settings-control text-foreground ring-1 ring-inset ring-border/50',
        size === 'sm' ? 'size-6 rounded-md' : 'size-8 rounded-lg',
        className
      )}
    >
      <IntegrationGlyph
        id={id}
        className={size === 'sm' ? 'size-3.5 shrink-0' : 'size-4 shrink-0'}
      />
    </span>
  )
}
