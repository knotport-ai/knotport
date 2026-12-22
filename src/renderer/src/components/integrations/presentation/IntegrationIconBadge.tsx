import React from 'react'
import { useIntegrationCardPresentation } from './integration-card-presentation'
import googleMark from '@/assets/connector-brands/google.svg'
import slackMark from '@/assets/connector-brands/slack.svg'
import gitlabMark from '@/assets/connector-brands/gitlab.svg'
import timnehMark from '@/assets/connector-brands/timneh.svg'
import calendarMark from '@/assets/google-products/calendar.svg'
import driveMark from '@/assets/google-products/drive.svg'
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
      // Its mark is the parrot's own colors on light and dark alike, with no one-color version.
      return <img src={timnehMark} alt="" className={className} draggable={false} />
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

const marks: Partial<Record<IntegrationIconId, string>> = {
  google: googleMark,
  gmail: googleMark,
  google_calendar: calendarMark,
  google_drive: driveMark,
  slack: slackMark,
  gitlab: gitlabMark,
  timneh: timnehMark
}
const colors: Partial<Record<IntegrationIconId, string>> = {
  linear: 'text-theme-accent',
  bitbucket: 'text-theme-accent',
  azuredevops: 'text-theme-accent',
  gitea: 'text-status-success',
  composio: 'text-status-warning-text',
  'remote-mcp': 'text-theme-accent'
}

/** A single brand mark in the same icon column as the bot's connector rows. */
export function IntegrationIconBadge({
  id,
  bare,
  size = 'md',
  className
}: {
  id: IntegrationIconId
  bare?: boolean
  size?: 'sm' | 'md'
  className?: string
}): React.JSX.Element {
  const presentation = useIntegrationCardPresentation()
  if (!bare && presentation !== 'hub') {
    return (
      <span
        data-integration-icon-badge={String(id)}
        aria-hidden="true"
        className={cn(
          'flex shrink-0 items-center justify-center bg-settings-control text-foreground',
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
  const logo = marks[id]
  return (
    <span
      data-integration-icon-badge={String(id)}
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center',
        size === 'sm' ? 'size-4' : 'size-5',
        colors[id] ?? 'text-foreground',
        className
      )}
    >
      {logo ? (
        <img src={logo} alt="" className="size-full object-contain" draggable={false} />
      ) : (
        <IntegrationGlyph id={id} className="size-full" />
      )}
    </span>
  )
}
