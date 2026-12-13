import { visibleWithOverflow } from '../list-overflow'
import type { BotGroup, BotGroupMember } from './bot-group-schema'

/** Threads a group's row lists before "Show N older"; its main room always shows. */
export const BOT_GROUP_RECENT_THREAD_LIMIT = 3

/** One room under a group's sidebar row: its main room (no `threadId`) or a thread. */
export type BotGroupSidebarRoom = {
  /** What its tab opens: the group's id for the main room, else the thread's. */
  id: string
  threadId: string | undefined
  /** A thread's title as its tab shows it; unset for the main room and an untitled thread. */
  title: string | undefined
  members: BotGroupMember[]
}

/** The group's rooms as its row lists them: the main room, then threads newest first. */
export function botGroupSidebarRooms(
  group: Pick<BotGroup, 'id' | 'members' | 'threads'>
): BotGroupSidebarRoom[] {
  const threads = (group.threads ?? []).toSorted((a, b) => b.createdAt - a.createdAt)
  return [
    { id: group.id, threadId: undefined, title: undefined, members: group.members },
    ...threads.map((thread) => ({
      id: thread.id,
      threadId: thread.id,
      title: thread.title,
      members: thread.members
    }))
  ]
}

/** The rooms listed outright and those folded under "Show N older": threads past the cap, unless
 *  `keep` holds one (in front, live, unread or revealed). */
export function splitBotGroupSidebarRooms<Room extends BotGroupSidebarRoom>(
  rooms: readonly Room[],
  keep: (room: Room) => boolean
): { recent: Room[]; older: Room[] } {
  const [main, ...threads] = rooms
  const { visible } = visibleWithOverflow(threads, BOT_GROUP_RECENT_THREAD_LIMIT, keep)
  const shown = new Set(visible)
  return {
    recent: main ? [main, ...visible] : visible,
    older: threads.filter((room) => !shown.has(room))
  }
}
