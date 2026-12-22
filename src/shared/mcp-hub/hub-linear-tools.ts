import * as linear from '../rpc-contract/linear/linear-agent-access-params'
import { McpListIssues } from '../rpc-contract/linear/linear-issue-list-params'
import { IssueId, SearchIssues } from '../rpc-contract/linear/linear-params'
import { hubTools, type HubToolSpec } from './hub-tool-spec'

const { read, write } = hubTools('linear', { accountArg: 'workspaceId' })

/** `current` means the checkout a Knotport agent runs in, which a client outside has none of. */
const CHECKOUT = { current: true, context: true, writeId: true } as const

export const HUB_LINEAR_TOOLS: readonly HubToolSpec[] = [
  read({
    name: 'linear_search',
    method: 'linear.searchIssues',
    params: () => SearchIssues,
    title: 'Search Linear issues',
    description: 'Search Linear issues by text.'
  }),
  read({
    name: 'linear_list_issues',
    method: 'linear.mcpListIssues',
    params: () => McpListIssues,
    title: 'List Linear issues',
    description: 'List Linear issues by team, state, assignee, project, label or cycle.'
  }),
  read({
    name: 'linear_get_issue',
    method: 'linear.getIssue',
    params: () => IssueId,
    title: 'Read a Linear issue',
    description: 'Read one Linear issue by its identifier, for example ENG-123.'
  }),
  write({
    name: 'linear_save_issue',
    method: 'linear.saveIssue',
    params: () => linear.LinearSaveIssue.omit(CHECKOUT),
    title: 'Create or change a Linear issue',
    description:
      'Change the issue input names, or create one in team when input is left out. Fields left out stay as they are.'
  }),
  write({
    name: 'linear_comment',
    method: 'linear.issueAddComment',
    params: () =>
      linear.LinearIssueAddComment.omit({ ...CHECKOUT, callerSessionId: true }).required({
        input: true
      }),
    title: 'Comment on a Linear issue',
    description: 'Comment on the Linear issue input names, or answer a comment with replyTo.'
  })
]
