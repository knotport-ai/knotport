import { defineFixture } from '../../component-fixtures/component-fixture'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import { BotAvatar } from './BotAvatar'
import { BotGroupMosaic } from './BotGroupMosaic'
import { BotSidebarRow } from './BotSidebarRow'

// Ids picked so the faces cover every Gaze 3D body colour; a face is drawn from its bot's id.
const BOTS = [
  { id: '37b28acf-a7ad-4775-a057-15f37f24b359', name: 'knotport roadmap' },
  { id: '83b41855-ecd1-4c95-abce-bfe0b6610115', name: 'Remember anything' },
  { id: '6f525a39-3f0a-48ee-a54d-072f965899d1', name: 'Code reviewer' },
  { id: '0670de20-0ba8-4885-a103-b8a3042fa155', name: 'Researcher' },
  { id: 'd338ad22-e158-4ddc-af56-e684262602c8', name: 'Planner' },
  { id: '87ddc69e-af20-48be-aa67-fdfb5ff1d35c', name: 'Writer' },
  { id: 'c8bed49d-f7dc-4b4e-a19e-7fc7ff127d6c', name: 'Tester' },
  { id: 'd20779d4-9707-418e-a573-30cad8f73bfb', name: 'Support' }
].map((bot) => ({ ...bot, hostId: 'local' as const, avatar: null }))

function Row({
  picture,
  name,
  status
}: {
  picture: React.ReactNode
  name: string
  status: WorktreeStatus | null
}): React.JSX.Element {
  return (
    <BotSidebarRow
      avatar={picture}
      name={name}
      workspaceId="folder:fixture-home"
      hostId="local"
      status={status}
      isUnread={false}
      isActive={false}
      onOpen={() => {}}
      onRename={async () => {}}
      age={null}
      line={null}
      hoverDetails={() => null}
      star="bot:fixture"
      menuItems={null}
      menuFooter={null}
    />
  )
}

function Sidebar({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1 bg-sidebar p-2 text-sidebar-foreground">{children}</div>
  )
}

function botRow(working: boolean, moving: boolean): React.JSX.Element {
  const [bot] = BOTS
  return (
    <Sidebar>
      <Row
        picture={<BotAvatar bot={bot!} moving={moving} className="size-6 rounded-[6px] text-xs" />}
        name={bot!.name}
        status={working ? 'working' : null}
      />
    </Sidebar>
  )
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

// A moving face plays once encoded and turns its head about 2.8 s into its cycle; the shot waits for
// the turn.
async function settleIntoMotion(frame: HTMLElement): Promise<void> {
  for (let tries = 0; tries < 50 && !frame.querySelector('img[src^="blob:"]'); tries += 1) {
    await pause(100)
  }
  await pause(2800)
}

export const botRowIdle = defineFixture({ width: 260, render: () => botRow(false, false) })

// Working, but neither under the pointer nor open: still, like every other face.
export const botRowWorking = defineFixture({
  width: 260,
  render: () => botRow(true, false),
  interact: settleIntoMotion
})

// Working and under the pointer or open in front: the one face that moves.
export const botRowWorkingUnderPointer = defineFixture({
  width: 260,
  render: () => botRow(true, true),
  interact: settleIntoMotion
})

function mosaic(count: number): React.JSX.Element {
  const members = BOTS.slice(0, count)
  return (
    <Sidebar>
      <Row
        picture={<BotGroupMosaic members={members} className="size-6 rounded-[6px]" />}
        name={`Launch crew (${count})`}
        status={null}
      />
      <div className="flex items-end gap-3 px-1.5 pt-2">
        <BotGroupMosaic members={members} className="size-18" />
        <BotGroupMosaic members={members} />
        <BotGroupMosaic members={members} className="size-3 p-px" />
      </div>
    </Sidebar>
  )
}

export const mosaicTwo = defineFixture({ width: 260, render: () => mosaic(2) })

export const mosaicThree = defineFixture({ width: 260, render: () => mosaic(3) })

export const mosaicEight = defineFixture({ width: 260, render: () => mosaic(8) })
