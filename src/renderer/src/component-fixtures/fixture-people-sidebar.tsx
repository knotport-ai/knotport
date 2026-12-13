// The sidebar a People fixture sits in: its own viewport, the split with Groups and Bots below People, a
// Projects header, and stand-ins for the links above and the workspaces below.
import { stubBots } from './fixture-bots'
import { FixturePeople, type FixturePeopleBehavior } from './fixture-people'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { SidebarBotsSection } from '@/components/bots/SidebarBotsSection'
import { SidebarGroupsSection } from '@/components/bots/SidebarGroupsSection'
import { SidebarBotsSplit, SidebarProjectsListSlot } from '@/components/sidebar/SidebarBotsSplit'
import { SidebarContentViewport } from '@/components/sidebar/SidebarContentViewport'
import SidebarHeader from '@/components/sidebar/chrome/SidebarHeader'
import type { PeopleSnapshot } from '@/components/people/people-view-model'
import { SidebarPeopleSection } from '@/components/people/SidebarPeopleSection'

export function bot(id: string, name: string, sidebarOrder: number): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `chat-${id}`,
    sidebarOrder,
    createdAt: 1,
    updatedAt: 1
  }
}

export const BOTS = [
  bot('37b28acf-a7ad-4775-a057-15f37f24b359', 'Release manager', 0),
  bot('83b41855-ecd1-4c95-abce-bfe0b6610115', 'Remember anything', 1),
  bot('6f525a39-3f0a-48ee-a54d-072f965899d1', 'Code reviewer', 2)
]

export const GROUPS: BotGroup[] = [
  {
    id: 'launch',
    name: 'Launch crew',
    hostId: 'local',
    revision: 1,
    folder: 'launch-crew',
    folderWorkspaceId: 'fw-launch',
    createdAt: 1,
    members: [
      { botId: BOTS[0]!.id, sessionId: 'member-release' },
      { botId: BOTS[1]!.id, sessionId: 'member-remember' }
    ],
    speaking: 'when_mentioned'
  }
]

export const STORE = {
  folderWorkspaces: [
    ...BOTS.map((each) =>
      makeFolderWorkspace({
        id: each.folderWorkspaceId,
        projectGroupId: 'bots',
        name: each.name,
        folderPath: `/workspace/fixture-user/.knotport/bots/${each.folder}`
      })
    ),
    ...GROUPS.map((each) =>
      makeFolderWorkspace({
        id: each.folderWorkspaceId,
        projectGroupId: 'bots',
        name: each.name,
        folderPath: `/workspace/fixture-user/.knotport/groups/${each.folder}`
      })
    )
  ]
}

export function setup(): void {
  stubBots(BOTS, undefined, { results: { 'bots.groups.list': { groups: GROUPS } } })
}

function NavStandIn(): React.JSX.Element {
  return (
    <div className="flex shrink-0 flex-col gap-1 px-2 pt-2">
      {['Search', 'Tasks', 'Automations', 'Knotport Mobile'].map((label) => (
        <div key={label} className="rounded-md px-2 py-1.5 text-[13px] text-muted-foreground">
          {label}
        </div>
      ))}
    </div>
  )
}

const PROJECT_STAND_INS = Array.from({ length: 6 }, (_, index) => `Project workspace ${index + 1}`)

function ProjectsStandIn(): React.JSX.Element {
  return (
    <div className="worktree-sidebar-scrollbar h-full overflow-y-auto overflow-x-hidden pl-1">
      {PROJECT_STAND_INS.map((label) => (
        <div
          key={label}
          className="my-0.5 rounded-md bg-worktree-sidebar-accent px-2 py-1.5 text-xs"
        >
          {label}
        </div>
      ))}
    </div>
  )
}

/** The sidebar's own viewport, split and Projects header, so People sits where the app puts it. */
export function SidebarFrame({
  snapshot,
  behavior,
  nav = false,
  height = 900,
  lead = 0
}: {
  snapshot: PeopleSnapshot | null
  behavior?: FixturePeopleBehavior
  /** Stands in for the search and page links above the sections, as tall as the app's. */
  nav?: boolean
  height?: number
  /** Empty room above the sidebar, to put its People rows near the bottom of the window. */
  lead?: number
}): React.JSX.Element {
  const people = <SidebarPeopleSection />
  return (
    <ConfirmationDialogProvider>
      <div
        className="flex flex-col bg-worktree-sidebar text-worktree-sidebar-foreground"
        style={{ height }}
      >
        {lead ? <div aria-hidden className="shrink-0" style={{ height: lead }} /> : null}
        <SidebarContentViewport>
          {nav ? <NavStandIn /> : null}
          <SidebarBotsSplit>
            {snapshot ? (
              <FixturePeople snapshot={snapshot} behavior={behavior}>
                {people}
              </FixturePeople>
            ) : (
              people
            )}
            <SidebarGroupsSection onOpenGroup={() => {}} />
            <SidebarBotsSection onOpenBot={() => {}} />
          </SidebarBotsSplit>
          <SidebarHeader collapsible onWorkspaceBoardMenuOpenChange={() => {}} />
          <SidebarProjectsListSlot botsShown>
            <ProjectsStandIn />
          </SidebarProjectsListSlot>
        </SidebarContentViewport>
      </div>
    </ConfirmationDialogProvider>
  )
}
