import React from 'react'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { cn } from '@/lib/class-names'

// The Needs you hand in the --agent-question token, shared by sidebar, tabs, dashboard and kanban; callers choose size.

export function AgentQuestionIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <BotItemStatusGlyph
      status="needs_you"
      inheritColor
      className={cn('text-agent-question', className)}
    />
  )
}
