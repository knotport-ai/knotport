// Undoing an agent's last organize: each group and placement goes back to what it was before, unless
// a later manual change owns it since.
import { isDeepStrictEqual } from 'node:util'
import type { ChatTopics } from '../../shared/bots/bot-chat-topics'

export type ChatTopicsSnapshot = Pick<ChatTopics, 'groups' | 'assignments'>
export type ChatTopicsUndo = { before: ChatTopicsSnapshot; after: ChatTopicsSnapshot }

export function undoChatTopics(state: ChatTopicsSnapshot, { before, after }: ChatTopicsUndo): void {
  // A subsequent manual group may have claimed a deleted group's name.
  for (const original of before.groups) {
    if (
      !after.groups.some((g) => g.id === original.id) &&
      !state.groups.some((g) => g.name.toLowerCase() === original.name.toLowerCase())
    ) {
      state.groups.unshift(original)
    }
  }
  const available = new Set(state.groups.map((g) => g.id))
  // A later manual move owns the entire placement, even if it chose the same group.
  for (const [root, applied] of Object.entries(after.assignments)) {
    if (!isDeepStrictEqual(applied, state.assignments[root])) {
      continue
    }
    const original = before.assignments[root]
    if (!original) {
      delete state.assignments[root]
    } else if (!original.groupId || available.has(original.groupId)) {
      state.assignments[root] = original
    }
  }
  for (const applied of after.groups) {
    const current = state.groups.find((g) => g.id === applied.id)
    if (!current) {
      continue
    }
    const original = before.groups.find((g) => g.id === applied.id)
    if (!original) {
      if (
        isDeepStrictEqual(current, applied) &&
        !Object.values(state.assignments).some((p) => p.groupId === current.id)
      ) {
        state.groups = state.groups.filter((g) => g !== current)
      }
      continue
    }
    if (
      current.name === applied.name &&
      current.nameLocked === applied.nameLocked &&
      !state.groups.some(
        (g) =>
          g.id !== current.id &&
          g.nameLocked &&
          g.name.toLowerCase() === original.name.toLowerCase()
      )
    ) {
      current.name = original.name
      current.nameLocked = original.nameLocked
    }
    if (current.order === applied.order) {
      current.order = original.order
    }
  }
  state.groups.sort((a, b) => a.order - b.order)
}
