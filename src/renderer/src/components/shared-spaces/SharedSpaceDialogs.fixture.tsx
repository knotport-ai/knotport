import { defineFixture } from '../../component-fixtures/component-fixture'
import { FileVersionConflict } from './FileVersionConflict'
import { FileVersionsDialog } from './FileVersionsDialog'
import { ManageSpaceAccessDialog } from './ManageSpaceAccessDialog'
import { SpaceInviteReviewDialog } from './SpaceInviteReviewDialog'
import { FILES, INVITES, MEMBERS, SPACES, fakeApi, id } from './shared-spaces-fixture-data'
import type { CollaborationFileRevision } from './shared-spaces-model'

const noop = (): void => undefined
const stage = (child: React.ReactNode): React.JSX.Element => (
  <div style={{ height: 620 }}>{child}</div>
)

const HISTORY: CollaborationFileRevision[] = [3, 2, 1].map((number) => ({
  ...FILES[0].latestRevision,
  revisionId: id(400 + number),
  number,
  createdAt: new Date(Date.now() - (4 - number) * 26 * 3_600_000).toISOString(),
  createdBy:
    number === 2
      ? { kind: 'person', id: 'acct_test_2', displayName: 'Test Eli' }
      : { kind: 'person', id: 'acct_test_1', displayName: 'Test Nora' }
}))
HISTORY[0] = { ...HISTORY[0], revisionId: FILES[0].latestRevision.revisionId }

const historyApi = fakeApi({ listRevisions: async () => HISTORY })

export const inviteReview = defineFixture({
  width: 900,
  render: () =>
    stage(
      <SpaceInviteReviewDialog
        reference={{ inviteId: INVITES[0].inviteId }}
        initialInvite={INVITES[0]}
        viewerName="Test Jo"
        api={fakeApi()}
        onClose={noop}
        onJoined={noop}
      />
    )
})

export const versionConflict = defineFixture({
  width: 900,
  render: () =>
    stage(
      <FileVersionConflict
        api={historyApi}
        space={SPACES[0]}
        members={MEMBERS}
        conflict={{
          uploadId: id(501),
          currentRevisionId: FILES[0].latestRevision.revisionId,
          expiresAt: new Date(Date.now() + 23 * 3_600_000).toISOString(),
          file: { ...FILES[0], latestRevision: HISTORY[1] },
          selection: {
            selectionHandle: id(601),
            name: 'QA checklist.pdf',
            sizeBytes: 51_200,
            sha256: 'b'.repeat(64),
            mediaType: 'application/pdf'
          }
        }}
        onClose={noop}
        onPublished={noop}
      />
    )
})

export const versionHistory = defineFixture({
  width: 900,
  render: () =>
    stage(
      <FileVersionsDialog
        api={historyApi}
        space={SPACES[0]}
        file={FILES[0]}
        members={MEMBERS}
        busyRevisionId={null}
        onOpenRevision={noop}
        onDownloadRevision={noop}
        onAddVersion={noop}
        onClose={noop}
      />
    )
})

export const manageAccess = defineFixture({
  width: 900,
  render: () =>
    stage(
      <ManageSpaceAccessDialog
        api={fakeApi()}
        space={SPACES[0]}
        members={MEMBERS}
        invites={[{ ...INVITES[0], spaceId: SPACES[0].spaceId, recipientAccountId: 'acct_test_4' }]}
        accountName={(accountId) => (accountId === 'acct_test_4' ? 'Test Sam' : null)}
        onClose={noop}
        onInvite={noop}
        onChanged={noop}
      />
    )
})
