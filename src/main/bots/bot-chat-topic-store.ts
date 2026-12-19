import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  emptyChatTopics,
  type ChatTopics,
  type ChatTopic,
  type ChatPlacement
} from '../../shared/bots/bot-chat-topics'
import { editChatArchives, type ChatArchiveEdit } from './bot-chat-archive-edits'
import type { ChatGroupEdit } from '../../shared/rpc-contract/bot-chat-topic-params'
import { InvalidArgumentError } from '../runtime/rpc/core'

type Snapshot = Pick<ChatTopics, 'groups' | 'assignments'>
type Undo = { before: Snapshot; after: Snapshot }
type State = ChatTopics & { undo?: Undo }
type Policy = { manual: boolean; force: boolean; root: (chatId: string) => string }
type Scope = { viewer: string; host: string; bot: string }

function group(state: Snapshot, id: string): ChatTopic {
  const result = state.groups.find((g) => g.id === id)
  if (!result) {
    throw new InvalidArgumentError('Unknown chat group')
  }
  return result
}

function upsert(state: State, id: string, name: string, policy: Policy): void {
  const current = state.groups.find((g) => g.id === id)
  if (current) {
    if (!current.nameLocked || policy.manual || policy.force) {
      current.name = name
      current.nameLocked = policy.manual
    }
    return
  }
  state.groups.push({
    id,
    name,
    order: state.groups.length,
    collapsed: false,
    nameLocked: policy.manual
  })
}

function placement(groupId: string | null, order: number, manual: boolean): ChatPlacement {
  return { groupId, order, locked: manual, source: manual ? 'manual' : 'agent' }
}

function assign(
  state: State,
  entries: { chatId: string; groupId: string | null }[],
  policy: Policy
): void {
  const seen = new Set<string>()
  let order = Object.values(state.assignments).reduce((n, v) => Math.max(n, v.order + 1), 0)
  for (const entry of entries) {
    const root = policy.root(entry.chatId.replace(/^chat:/, ''))
    if (seen.has(root)) {
      throw new InvalidArgumentError('Duplicate chat in plan')
    }
    seen.add(root)
    if (state.assignments[root]?.locked && !policy.manual && !policy.force) {
      continue
    }
    if (entry.groupId !== null) {
      group(state, entry.groupId)
    }
    state.assignments[root] = placement(entry.groupId, order++, policy.manual)
  }
}

function remove(state: State, id: string, policy: Policy): void {
  const members = Object.values(state.assignments).filter((p) => p.groupId === id)
  const topic = group(state, id)
  if (!policy.manual && !policy.force && (topic.nameLocked || members.some((p) => p.locked))) {
    return
  }
  state.groups = state.groups.filter((g) => g.id !== id)
  for (const member of members) {
    Object.assign(member, placement(null, member.order, policy.manual))
  }
}

function restore(state: State, { before, after }: Undo): void {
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

function update(state: State, edit: ChatGroupEdit, policy: Policy): void {
  switch (edit.action) {
    case 'view':
      state.viewMode = edit.mode
      return
    case 'collapse':
      group(state, edit.id).collapsed = edit.collapsed
      return
    case 'undo':
      if (state.undo) {
        restore(state, state.undo)
      }
      delete state.undo
      return
    case 'archive':
    case 'unarchive':
    case 'archiveMany':
    case 'unarchiveMany':
    case 'autoArchive':
      // Checked against the chats' host first, then `archive`.
      throw new InvalidArgumentError('Archive edits are not group edits')
    case 'create':
      upsert(state, randomUUID(), edit.name, policy)
      break
    case 'rename':
      upsert(state, group(state, edit.id).id, edit.name, policy)
      break
    case 'delete':
      remove(state, edit.id, policy)
      break
    case 'reorder':
      if (
        new Set(edit.ids).size !== state.groups.length ||
        edit.ids.length !== state.groups.length
      ) {
        throw new InvalidArgumentError('Specify each chat group exactly once')
      }
      state.groups = edit.ids.map((id) => group(state, id))
      break
    case 'assign':
    case 'ungroup':
      assign(
        state,
        [{ chatId: edit.chatId, groupId: edit.action === 'assign' ? edit.groupId : null }],
        policy
      )
      break
    case 'apply':
      if (new Set(edit.groups.map((g) => g.id)).size !== edit.groups.length) {
        throw new InvalidArgumentError('Duplicate group in plan')
      }
      for (const topic of edit.groups) {
        upsert(state, topic.id, topic.name, policy)
      }
      assign(state, edit.assignments, policy)
      break
  }
}

function snapshot({ groups, assignments }: State): Snapshot {
  return structuredClone({ groups, assignments })
}

// Separate RPC calls create separate handles. Serialize all of them by the same scoped file.
const operations = new Map<string, Promise<void>>()

function publicTopics({ undo, ...topics }: State): ChatTopics {
  return {
    ...topics,
    archived: topics.archived ?? {},
    restored: topics.restored ?? {},
    canUndo: Boolean(undo)
  }
}

export function chatTopicStore(directory: string, scope: Scope) {
  const key = createHash('sha256')
    .update(JSON.stringify([scope.viewer, scope.host, scope.bot]))
    .digest('hex')
  const path = join(directory, `${key}.json`)
  async function read(): Promise<State> {
    try {
      return JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return emptyChatTopics()
      }
      throw error
    }
  }
  function list(): Promise<ChatTopics> {
    return runKeyedSerializedOperation(operations, path, async () => publicTopics(await read()))
  }
  function write(edit: ChatGroupEdit, policy: Policy): Promise<ChatTopics> {
    return runKeyedSerializedOperation(operations, path, async () => {
      const state = await read()
      const before = snapshot(state)
      update(state, edit, policy)
      state.groups.forEach((g, i) => {
        g.order = i
      })
      const names = new Set(state.groups.map((g) => g.name.toLowerCase()))
      if (names.size !== state.groups.length) {
        throw new InvalidArgumentError('Group names must be unique')
      }
      const after = snapshot(state)
      if (
        edit.action !== 'undo' &&
        edit.action !== 'collapse' &&
        (!policy.manual || edit.action === 'apply') &&
        !isDeepStrictEqual(before, after)
      ) {
        // A placement outside the change needs neither a second copy nor an undo comparison.
        for (const [root, value] of Object.entries(before.assignments)) {
          if (isDeepStrictEqual(value, after.assignments[root])) {
            delete before.assignments[root]
            delete after.assignments[root]
          }
        }
        state.undo = { before, after }
      }
      return save(state)
    })
  }
  async function save(state: State): Promise<ChatTopics> {
    state.revision++
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const tmp = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx' })
      await rename(tmp, path)
    } catch (error) {
      await unlink(tmp).catch(() => undefined)
      throw error
    }
    return publicTopics(state)
  }
  /** Archive or restore chats; no undo entry, and nothing written when nothing changed. */
  function archive(edit: ChatArchiveEdit, now = Date.now()): Promise<ChatTopics> {
    return runKeyedSerializedOperation(operations, path, async () => {
      const state = await read()
      const before = { archived: state.archived ?? {}, restored: state.restored ?? {} }
      const after = editChatArchives(before, edit, now)
      if (isDeepStrictEqual(before, after)) {
        return publicTopics(state)
      }
      state.archived = after.archived
      state.restored = after.restored
      return save(state)
    })
  }
  return { list, write, archive }
}
