import type React from 'react'
import { cn } from '@/lib/class-names'
import { ClaudeIcon, DroidIcon, OpenAIIcon } from '@/components/status-bar/accounts/provider-icons'
import type { TerminalAgent } from '../../../../../shared/agent-status/identity/terminal-agent'
import {
  AgentLetterIcon,
  AiderIcon,
  CopilotIcon,
  KiloIcon,
  OmpIcon,
  OpenCodeIcon,
  PiIcon
} from './agent-icon-glyphs'
import { AGENT_FAVICON_ASSETS, DARK_AGENT_ASSETS } from './agent-favicon-assets'

export function AgentIcon({
  agent,
  size = 14,
  className,
  monochrome = false
}: {
  agent: TerminalAgent | null | undefined
  size?: number
  className?: string
  monochrome?: boolean
}): React.JSX.Element {
  const mutedClass = monochrome ? cn('grayscale opacity-75', className) : className
  // Unknown identity gets a neutral glyph so Codex panes cannot briefly display Claude’s icon before hooks arrive.
  if (!agent) {
    return <AgentLetterIcon letter="?" size={size} className={className} />
  }
  if (agent === 'claude' || agent === 'claude-agent-teams') {
    return <ClaudeIcon size={size} className={className} monochrome={monochrome} />
  }
  if (agent === 'codex' || agent === 'openai-dots') {
    return <OpenAIIcon size={size} className={className} />
  }
  if (agent === 'droid') {
    return <DroidIcon size={size} className={mutedClass} />
  }
  if (agent === 'pi') {
    return <PiIcon size={size} className={className} />
  }
  if (agent === 'omp') {
    return <OmpIcon size={size} className={className} monochrome={monochrome} />
  }
  if (agent === 'aider') {
    return <AiderIcon size={size} className={className} />
  }
  if (agent === 'kilo') {
    return <KiloIcon size={size} className={mutedClass} />
  }
  if (agent === 'copilot') {
    return <CopilotIcon size={size} className={className} />
  }
  if (agent === 'opencode' || agent === 'opencode2') {
    return <OpenCodeIcon size={size} className={className} />
  }
  // Index the literal map after narrowing the inline marks. Missing built-ins fail type checking.
  const id = agent === 'dsb' ? 'dsh' : agent
  if (!Object.hasOwn(AGENT_FAVICON_ASSETS, id)) {
    return <AgentLetterIcon letter="?" size={size} className={className} />
  }
  const dark = DARK_AGENT_ASSETS[id]
  const image = (src: string, visibility?: string) => (
    <img
      src={src}
      width={size}
      height={size}
      className={cn(mutedClass, visibility)}
      alt=""
      aria-hidden
      style={{ borderRadius: 2 }}
    />
  )
  const light = AGENT_FAVICON_ASSETS[id]
  return dark ? (
    <>
      {image(light, 'dark:hidden')}
      {image(dark, 'hidden dark:block')}
    </>
  ) : (
    image(light)
  )
}
