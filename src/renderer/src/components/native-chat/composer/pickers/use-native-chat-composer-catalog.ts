import { useMemo } from 'react'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import { getVerifiedNativeChatCommands } from '../../../../../../shared/native-chat/input/commands/native-chat-agent-profiles'
import type {
  NativeChatSessionSkill,
  SlashCommandSuggestion
} from '../../../../../../shared/native-chat/input/commands/native-chat-slash-commands'
import { nativeChatSessionSkills } from '../../../../../../shared/native-chat/input/commands/native-chat-skill-visibility'
import {
  foldNativeChatSlashCommands,
  orderNativeChatSlashCommands
} from '../../../../../../shared/native-chat/input/commands/native-chat-slash-command-groups'
import { structuredSessionSlashCommands } from '../../../../../../shared/agent-session/view/structured-agent-session-slash-menu'
import { withNativeChatResumeCommand } from '@/components/native-chat/composer/pickers/use-native-chat-resume-command'
import { withNativeChatSideChatRows } from '@/components/native-chat/composer/pickers/use-native-chat-side-chat-command'
import type { NativeChatStructuredComposerTransport } from '@/components/native-chat/composer/submit/native-chat-structured-composer-transport'

export type NativeChatComposerCatalog = {
  agentCommands: readonly SlashCommandSuggestion[]
  sessionSkills: readonly NativeChatSessionSkill[] | undefined
}

/** Structured chats use host and session-loaded commands/skills plus Knotport /resume, /side and /mcp; PTY chats retain curated catalogs. Both list in the menu's groups. */
export function useNativeChatComposerCatalog(
  agent: AgentType,
  structuredTransport?: NativeChatStructuredComposerTransport
): NativeChatComposerCatalog {
  const structured = Boolean(structuredTransport)
  const reported = structuredTransport?.sessionCommands
  const conversationCommands = structuredTransport?.conversationCommands
  const compactInstructions = structuredTransport?.compactInstructions
  const interactionMode = structuredTransport?.optionSnapshot.find(
    (entry) => entry.id === 'interactionMode'
  )
  const interactionModeSupported = interactionMode !== undefined
  const planModeActive =
    interactionMode?.kind.type === 'select' && interactionMode.kind.currentValue === 'plan'
  const accountUsage = structuredTransport?.accountUsage !== undefined
  const mcpPanel = structuredTransport?.mcpPanel !== undefined
  const fork = structuredTransport?.fork !== undefined
  const sideChat = structuredTransport?.sideChat !== undefined
  const sideChatNotReady = structuredTransport?.sideChat?.notReadyReason ?? null
  const agentCommands = useMemo(() => {
    if (!structured) {
      return orderNativeChatSlashCommands(getVerifiedNativeChatCommands(agent))
    }
    const commands = withNativeChatResumeCommand(
      structuredSessionSlashCommands(
        agent,
        conversationCommands,
        reported,
        compactInstructions,
        interactionModeSupported,
        mcpPanel
      ),
      accountUsage,
      fork
    )
    const rows = sideChat ? withNativeChatSideChatRows(commands, sideChatNotReady) : commands
    // One row per action, in the menu's groups; folded names stay typeable as aliases.
    return orderNativeChatSlashCommands(foldNativeChatSlashCommands(rows, { planModeActive }))
  }, [
    accountUsage,
    planModeActive,
    agent,
    fork,
    sideChat,
    sideChatNotReady,
    compactInstructions,
    conversationCommands,
    reported,
    structured,
    interactionModeSupported,
    mcpPanel
  ])
  const sessionSkills = useMemo(() => nativeChatSessionSkills(agent, reported), [agent, reported])
  return { agentCommands, sessionSkills }
}
