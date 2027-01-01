// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BotGroupPanelHeader } from './BotGroupPanelHeader'
import type { BotGroupMembersState } from './use-bot-group-members'

afterEach(cleanup)

const group: BotGroup = {
  id: 'group',
  name: 'Release crew',
  hostId: 'local',
  revision: 1,
  createdAt: 1,
  folder: 'release-crew',
  folderWorkspaceId: 'workspace',
  speaking: 'when_mentioned',
  members: [{ botId: 'a', sessionId: 'room-a' }]
}

function header(
  membersState: BotGroupMembersState,
  members: readonly Bot[] = [],
  needsYou = 0
): void {
  render(
    <BotGroupPanelHeader
      group={group}
      members={members}
      membersState={membersState}
      needsYou={needsYou}
      working={0}
      next={null}
      now={0}
      filter={null}
    />,
    {
      wrapper: ({ children }) => (
        <ConfirmationDialogProvider>
          <TooltipProvider>{children}</TooltipProvider>
        </ConfirmationDialogProvider>
      )
    }
  )
}

// The header's line agrees with the panel below it: "No bots in this group" only for a group that saves
// none, never while its saved members are read or can't be. Members that can't be read are the panel's to
// say, so then the header says nothing of them and counts none.
it.each([
  ['none', 'No bots in this group'],
  ['reading', 'Loading bots'],
  ['unavailable', null]
] as const)('says %s members as “%s”', (state, line) => {
  header(state)
  if (line !== null) {
    expect(screen.getByText(line)).toBeTruthy()
  }
  for (const other of ['No bots in this group', 'Loading bots', 'Couldn’t load bots']) {
    if (other !== line) {
      expect(screen.queryByText(other)).toBeNull()
    }
  }
  if (line === null) {
    expect(screen.getByRole('button', { name: 'Members' })).toBeTruthy()
  }
})

const ada: Bot = {
  id: 'a',
  name: 'Ada',
  hostId: 'local',
  folder: 'a',
  folderWorkspaceId: 'fw-a',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'a-home',
  createdAt: 1,
  updatedAt: 1
}

// A member read while a computer another member is on still reads its bots: the header counts nothing yet,
// neither its members nor who needs you, and says the bots load; once all are read, both counts show.
it.each([
  ['partial', null, 'Members', 'Loading bots'],
  ['shown', '2 need you', 'Members: Ada', null]
] as const)('with %s members counts %s', (state, needs, named, line) => {
  header(state, [ada], 2)
  expect(screen.queryByText('2 need you')).toBe(needs === null ? null : screen.getByText(needs))
  expect(screen.getByRole('button', { name: named })).toBeTruthy()
  if (line === null) {
    expect(screen.queryByText('Loading bots')).toBeNull()
  } else {
    expect(screen.getByText(line)).toBeTruthy()
  }
})
