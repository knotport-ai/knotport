// The seven probes as this host reads their sources, each through the reader Knotport already has.
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { BotGroupStore } from '../bot-group-store'
import { readGitHubRestIfChanged } from '../../github/api/github-rest-revalidation'
import { postConnectorAction } from '../../connector-cloud/connector-actions'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { listMcpIssues } from '../../linear/issues/mcp-issue-list'
import { BOT_ITEM_STATUSES } from '../../../shared/bots/bot-items'
import type { GoalProbeAdapters } from './goal-probe-runner'
import { connectorEventProbe } from './probes/connector-event-probe'
import { githubPollProbe } from './probes/github-poll-probe'
import { groupChatProbe } from './probes/group-chat-probe'
import { itemsProbe } from './probes/items-probe'
import { linearCursorProbe } from './probes/linear-cursor-probe'
import { localGitProbe } from './probes/local-git-probe'
import { slackCursorProbe } from './probes/slack-cursor-probe'

export function goalHostAdapters(runtime: KnotportRuntimeService): GoalProbeAdapters {
  return {
    connector_event: connectorEventProbe,
    github_poll: githubPollProbe((repo, endpoint, etag, signal) => {
      const [owner = '', name = ''] = repo.split('/')
      return readGitHubRestIfChanged({ owner, repo: name }, endpoint, { signal }, etag)
    }),
    linear_cursor: linearCursorProbe(listMcpIssues),
    slack_cursor: slackCursorProbe(async (botId, ref, signal) => {
      const cloud = runtime.getConnectorCloud()
      if (!cloud) {
        throw new Error('connectors_unavailable')
      }
      const answer = await postConnectorAction(
        cloud,
        { botId, verb: 'read', ref, args: { limit: 100 } },
        signal
      )
      if (!answer.ok || !answer.value.ok) {
        throw new Error('slack_read_failed')
      }
      return answer.value.result
    }),
    group_chat: groupChatProbe((botId, groupId, limit) => {
      const groups = new BotGroupStore(runtime.getOrchestrationDb())
      const group = groups.list().find((entry) => entry.id === groupId)
      return group?.members.some((member) => member.botId === botId)
        ? groups.messages(groupId, limit)
        : null
    }),
    local_git: localGitProbe(
      async (path, args, signal) =>
        (await gitExecFileAsync(['--no-optional-locks', ...args], { cwd: path, signal })).stdout
    ),
    items: itemsProbe({
      latestEventId: async (botId) =>
        (await (await runtime.botItems.existingStore())?.latestEventId(botId)) ?? 0,
      // The owner's own: what a bot does for teammates is theirs.
      recent: async (botId, limit) =>
        (
          await (
            await runtime.botItems.existingStore()
          )?.list({ botId, statuses: [...BOT_ITEM_STATUSES], actsForAccounts: null, limit })
        )?.items ?? [],
      proposalItems: async (botId) =>
        new Set(
          (await runtime.goals.listProposals(botId, { limit: 500 })).flatMap(
            ({ itemUid }) => itemUid ?? []
          )
        )
    })
  }
}
