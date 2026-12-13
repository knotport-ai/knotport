import { defineFixture } from '../../../component-fixtures/component-fixture'
import {
  FIXTURE_NOW,
  FixturePeople,
  readySnapshot,
  THREE_WAITING
} from '../../../component-fixtures/fixture-people'
import { FriendRequestEntryRow } from './ActivityInboxFriendRequestRow'

const REQUEST = {
  ...THREE_WAITING[0]!,
  sentAt: FIXTURE_NOW - 2 * 60_000
}

export const incomingRequest = defineFixture({
  width: 340,
  render: () => (
    <FixturePeople snapshot={readySnapshot([], { incoming: [REQUEST] })}>
      <div className="rounded-xl border border-floating-border bg-popover text-popover-foreground shadow-floating">
        <div className="flex h-8 items-center justify-between border-b border-border/70 px-3">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-foreground">Activity</span>
            <span className="text-2xs tabular-nums text-muted-foreground/70">1</span>
          </div>
        </div>
        <div role="list" className="group/inbox isolate px-1.5 pt-1.5 pb-2">
          <FriendRequestEntryRow
            entry={{
              kind: 'friend-request',
              key: `friend-request:${REQUEST.id}`,
              at: REQUEST.sentAt,
              request: REQUEST
            }}
            isFirst
            selected={false}
            onOpened={() => {}}
          />
        </div>
      </div>
    </FixturePeople>
  )
})
