import * as issues from '../rpc-contract/github/github-issue-params'
import * as pulls from '../rpc-contract/github/github-pull-request-params'
import * as pullUpdates from '../rpc-contract/github/github-pull-request-update-params'
import * as items from '../rpc-contract/github/github-repo-work-item-params'
import { hubTools, type HubToolSpec } from './hub-tool-spec'

const github = hubTools('github')

/** `repo` is the only way a client names a repository; the host fills in what the methods need. */
const PR_REPO = { prRepo: true } as const

const REPO_NOTE = 'repo is owner/name, of a repository opened in Knotport.'

export const HUB_GITHUB_TOOLS: readonly HubToolSpec[] = [
  github.read({
    name: 'github_list_items',
    method: 'github.listWorkItems',
    params: () => items.WorkItemsList.omit({ noCache: true }),
    title: 'List issues and pull requests',
    description: `List or search issues and pull requests with GitHub search syntax. ${REPO_NOTE}`,
    repoTarget: 'issueSource'
  }),
  github.read({
    name: 'github_get_item',
    method: 'github.workItemDetails',
    params: () =>
      items.WorkItemDetails.omit({ ownerRepo: true, canonical: true, expectedGhAccount: true }),
    title: 'Read an issue or pull request',
    description: `Read an issue or pull request with its body, comments and changed files. ${REPO_NOTE}`,
    repoTarget: 'ownerRepo'
  }),
  github.read({
    name: 'github_pr_checks',
    method: 'github.prChecks',
    params: () => pulls.PullRequestChecks.pick({ repo: true, prNumber: true }),
    title: 'Read pull request checks',
    description: `Read the CI checks of a pull request. ${REPO_NOTE}`,
    repoTarget: 'prRepo'
  }),
  github.read({
    name: 'github_pr_comments',
    method: 'github.prComments',
    params: () => pulls.PullRequest.pick({ repo: true, prNumber: true }),
    title: 'Read pull request comments',
    description: `Read the review and conversation comments of a pull request. ${REPO_NOTE}`,
    repoTarget: 'prRepo'
  }),
  github.read({
    name: 'github_pr_file',
    method: 'github.prFileContents',
    params: () => pulls.PullRequestFileContents.omit(PR_REPO),
    title: 'Read a file in a pull request',
    description: `Read one changed file before and after a pull request. ${REPO_NOTE}`,
    repoTarget: 'prRepo'
  }),
  github.write({
    name: 'github_comment',
    method: 'github.addIssueComment',
    params: () => issues.IssueComment.omit(PR_REPO),
    title: 'Comment on an issue or pull request',
    description: `Comment on an issue (type issue) or pull request (type pr). ${REPO_NOTE}`,
    repoTarget: 'prRepo'
  }),
  github.write({
    name: 'github_create_issue',
    method: 'github.createIssue',
    params: () => issues.CreateIssue,
    title: 'Open a GitHub issue',
    description: `Open an issue. ${REPO_NOTE}`,
    repoTarget: 'issueSource'
  }),
  github.write({
    name: 'github_update_issue',
    method: 'github.updateIssue',
    params: () => issues.UpdateIssue.omit({ ownerRepo: true }),
    title: 'Change a GitHub issue',
    description: `Change an issue's title, body, state, labels or assignees. ${REPO_NOTE}`,
    repoTarget: 'ownerRepo'
  }),
  github.write({
    name: 'github_review_comment',
    method: 'github.addPRReviewComment',
    params: () => pullUpdates.PRReviewComment.omit(PR_REPO),
    title: 'Comment on a line of a pull request',
    description: `Comment on a line of a pull request's diff. ${REPO_NOTE}`,
    repoTarget: 'prRepo'
  }),
  github.write({
    name: 'github_review_reply',
    method: 'github.addPRReviewCommentReply',
    params: () => pullUpdates.PRReviewCommentReply.omit(PR_REPO),
    title: 'Reply to a review comment',
    description: `Reply in a pull request's review thread. ${REPO_NOTE}`,
    repoTarget: 'prRepo'
  }),
  github.write({
    name: 'github_request_reviewers',
    method: 'github.requestPRReviewers',
    params: () => pullUpdates.RequestPrReviewers.omit(PR_REPO),
    title: 'Ask for a review',
    description: `Ask people to review a pull request. ${REPO_NOTE}`,
    repoTarget: 'prRepo'
  }),
  github.write({
    name: 'github_merge_pr',
    method: 'github.mergePR',
    params: () => pullUpdates.MergePr.omit(PR_REPO),
    title: 'Merge a pull request',
    description: `Merge a pull request. The owner is always asked first. ${REPO_NOTE}`,
    repoTarget: 'prRepo',
    alwaysAsk: true
  })
]
