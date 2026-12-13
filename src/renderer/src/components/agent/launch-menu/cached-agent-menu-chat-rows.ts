import { readHostModelCatalogSnapshot } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import {
  buildNewTabAgentMenuRows,
  agentMenuRowReady,
  agentMenuRowSupportsChat
} from '../../../../../shared/agent-launch/picker/agent-launch-picker-rows'

export function cachedAgentMenuChatRows(
  inputs: Parameters<typeof buildNewTabAgentMenuRows>[0],
  executionHostId: string,
  worktreeId?: string
) {
  const target = structuredAgentSessionTargetForHost(executionHostId)
  if (!target) {
    return []
  }
  const chatAgents = inputs.chatAgents.filter((agent) => {
    const catalog = readHostModelCatalogSnapshot(target, agent, {
      newLaunch: true,
      worktree: worktreeId ? `id:${worktreeId}` : undefined,
      seedsModel: true
    })
    return catalog?.origin !== 'unknown' && catalog?.verified === true && !catalog.unavailable
  })
  if (!chatAgents.length) {
    return []
  }
  return buildNewTabAgentMenuRows({
    ...inputs,
    chatAgents,
    chatProgram: () => 'available',
    hostChatAnswer: (agent) => {
      const answer = inputs.hostChatAnswer(agent)
      return answer === 'not-yet-known' && chatAgents.includes(agent) ? 'yes' : answer
    }
  }).filter((row) => agentMenuRowSupportsChat(row) && agentMenuRowReady(row))
}
