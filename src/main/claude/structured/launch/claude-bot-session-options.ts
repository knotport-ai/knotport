import type { Options as ClaudeAgentSdkOptions } from '@anthropic-ai/claude-agent-sdk'
import { claudeLaunchServers } from '../../../bots/bot-tools-claude'
import { botToolsOffInstruction } from '../../../bots/bot-launch-tools'
import type { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import type { ReadOnlySessionMode } from '../../../bots/bot-look-around-policy'
import type { ResolvedTurnToolPolicy } from '../../../bots/shared-groups/non-owner-tool-policy'
import {
  linkedSkillsSection,
  type LinkedSkillProject
} from '../../../native-chat/native-chat-skill-roots'
import {
  type ClaudeReadOnlyOptions,
  claudeConfinedNonOwnerOptions,
  claudeReadOnlyOptions
} from '../../claude-structured-read-only-options'
import type { GuardExecPolicy } from '../../../security/knotport-guard-bridge'
import { isNightlyOwnerHardeningEnabled } from '../../../security/ordinary-owner-authority'
import { isSessionTainted } from '../../../security/taint-policy'
import { createClaudeShellGuardPreToolUseHook } from '../../../security/shell-command-guard'

/** What a chat adds over the base launch: its instructions, a read-only session's limits, and a
 *  bot's own tools on top of the owner's (a read-only session gets none, nor one whose managed
 *  settings refused them). */
export async function claudeBotSessionOptions(
  basis: {
    instructions(linkedSkills?: string | null): Promise<string | null>
    readOnly?: ReadOnlySessionMode | null
    confinedPolicy?: ResolvedTurnToolPolicy | null
    shellGuardPolicy?: GuardExecPolicy | null
  },
  linked: readonly LinkedSkillProject[],
  tools: SessionMcpTools,
  refused: { mcpConfig: boolean },
  shellContext?: { sessionId?: string; cwd?: string }
): Promise<
  Pick<ClaudeAgentSdkOptions, 'systemPrompt' | 'mcpServers' | 'mcpServersDelivery'> &
    ClaudeReadOnlyOptions
> {
  // Claude loads every linked project's skills, so the section lists none as unloaded.
  const own = await basis.instructions(linkedSkillsSection(linked, []))
  // Managed settings that refuse --mcp-config would stop Claude starting; it starts without them.
  const toolsOff = tools.servers.length > 0 && refused.mcpConfig
  // Only a bot's own tools are announced off; the host list's go quietly (its settings page says why).
  const ownOff = toolsOff && tools.servers.length > tools.hostNames.size
  const instructions = ownOff
    ? [own, botToolsOffInstruction("your organization's Claude Code managed settings refuse them")]
        .filter(Boolean)
        .join('\n\n')
    : own
  const enforceShellGuard = Boolean(
    basis.shellGuardPolicy ||
      isNightlyOwnerHardeningEnabled() ||
      (shellContext?.sessionId && isSessionTainted(shellContext.sessionId))
  )
  const restrictionOptions: ClaudeReadOnlyOptions = basis.confinedPolicy
    ? claudeConfinedNonOwnerOptions(basis.confinedPolicy)
    : basis.readOnly
      ? claudeReadOnlyOptions(basis.readOnly)
      : enforceShellGuard
        ? {
            hooks: {
              PreToolUse: [
                {
                  hooks: [
                    createClaudeShellGuardPreToolUseHook({
                      profile: 'workspace-yolo',
                      ...(tools.botId ? { botId: tools.botId } : {}),
                      ...(shellContext?.sessionId ? { sessionId: shellContext.sessionId } : {}),
                      ...(shellContext?.cwd
                        ? { writableRoots: [shellContext.cwd], readableRoots: [shellContext.cwd] }
                        : {}),
                      ...basis.shellGuardPolicy
                    })
                  ]
                }
              ]
            }
          }
        : {}
  return {
    ...(instructions
      ? { systemPrompt: { type: 'preset', preset: 'claude_code', append: instructions } }
      : {}),
    ...restrictionOptions,
    // Strict MCP isolation blocks ambient ~/.claude.json MCP servers on bot sessions by default.
    ...(!basis.confinedPolicy && !refused.mcpConfig && tools.strictMcpConfig
      ? { strictMcpConfig: true }
      : {}),
    // The user's own CLI may predate reading MCP servers from initialize, the SDK's planned default.
    ...(!basis.confinedPolicy && tools.servers.length > 0 && !toolsOff
      ? { mcpServers: claudeLaunchServers(tools), mcpServersDelivery: 'argv' as const }
      : {})
  }
}

export function claudeSessionResumeOptions(
  resumesTranscript: boolean,
  providerSessionId: string,
  fork?: { sourceSessionId: string; throughEntryId?: string | null } | null
): Pick<ClaudeAgentSdkOptions, 'resume' | 'sessionId' | 'resumeSessionAt' | 'forkSession'> {
  if (resumesTranscript) {
    return { resume: providerSessionId }
  }
  return {
    sessionId: providerSessionId,
    ...(fork?.throughEntryId
      ? {
          resume: fork.sourceSessionId,
          resumeSessionAt: fork.throughEntryId,
          forkSession: true
        }
      : {})
  }
}
