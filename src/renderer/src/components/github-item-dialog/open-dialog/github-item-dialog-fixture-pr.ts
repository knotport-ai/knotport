// Synthetic PR details for the dialog fixtures: invented people, paths and links, long enough to stress a
// narrow pane (long paths, inline code, a URL, a code block and several comments).
import type { PRComment } from '../../../../../shared/github/comments/comment-types'
import type {
  GitHubWorkItem,
  GitHubWorkItemDetails
} from '../../../../../shared/github/work-items/work-item-types'

const BODY = [
  '## Why',
  '',
  'Paired machines that reconnect inside the 30 s retry window replay `restorePinnedLayout()` against a stale snapshot, so `packages/terminal-layout/src/pinned-layout-restore/snapshot-reconciliation.ts` drops every pinned pane.',
  '',
  '## What changes',
  '',
  '- Keep the last confirmed snapshot per host: `hostId → { revision, panes }`.',
  '- Retry only after `session.resumeAck`; see https://github.com/sample-org/sample-repo/blob/main/docs/architecture/terminal-layout-reconnect-and-retry-window.md for the sequence.',
  '- `PinnedLayoutReconciliationCoordinator.applyConfirmedSnapshotRevision` replaces the old merge.',
  '',
  '```ts',
  'const restored = reconcilePinnedLayout(snapshot, incoming, { preferConfirmedRevision: true, keepDetachedPanes: false })',
  '```'
].join('\n')

const COMMENTS: [author: string, hoursAgo: number, body: string][] = [
  [
    'sample-maintainer',
    30,
    'Does this also cover a host that reconnects twice inside one window? `session.resumeAck` can arrive after the second `session.hello`, and then `confirmedRevision` would still be the first one.'
  ],
  [
    'sample-author',
    26,
    'Yes: the second hello bumps `pendingRevision` and the ack carries the revision it confirms, so the older ack is ignored. Added a case in `snapshot-reconciliation.test.ts` that interleaves them.'
  ],
  [
    'sample-maintainer',
    5,
    'Thanks. One nit: the log line in `reconnect-retry-window.ts` prints the whole snapshot. Could it print only `revision` and the pane count?'
  ],
  ['sample-author', 2, 'Done in the last push.']
]

const AVATAR =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%2394a3b8'/%3E%3C/svg%3E"

export function fixturePrDetails(pr: GitHubWorkItem): GitHubWorkItemDetails {
  const now = Date.now()
  const comments: PRComment[] = COMMENTS.map(([author, hoursAgo, body], index) => ({
    id: 9000 + index,
    author,
    // Why inline: an empty avatar URL falls back to github.com/<login>.png, a real account's picture.
    authorAvatarUrl: AVATAR,
    body,
    createdAt: new Date(now - hoursAgo * 3_600_000).toISOString(),
    url: `${pr.url}#issuecomment-${9000 + index}`
  }))
  const { repoId: _repoId, ...item } = pr
  return {
    item,
    body: BODY,
    comments,
    headSha: 'a1b2c3d4e5f6',
    baseSha: 'f6e5d4c3b2a1',
    checks: [],
    files: [],
    participants: []
  }
}
