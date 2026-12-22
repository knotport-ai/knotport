import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'
import { z } from 'zod'
import { APPLE_FOLDER_LIMIT } from '../../shared/bots/apple-local-read'
import type { AppleOperationInput, AppleStatus } from '../../shared/bots/apple-events'
import type { GrantedFolder } from '../context-adapters/connector-grant-store'
import type { AppleGrants } from './apple-grant-table'

type FolderOperation = Extract<AppleOperationInput, { folderId: string }>
type Request =
  | { kind: 'inspect'; root: string }
  | { kind: 'available'; root: string; pin: string }
  | { kind: 'operation'; root: string; pin: string; operation: Omit<FolderOperation, 'folderId'> }

const unavailable = () => new Error('This folder is missing or no longer selected.')
const invalidSelection = () => new Error('Choose a specific folder inside your home or a drive.')

export class SelectedFolders {
  private readonly roots = new Map<string, Map<string, GrantedFolder>>()

  constructor(
    private readonly home: string,
    private readonly read: (request: Request) => Promise<unknown>,
    /** Keeps the picks across restarts. A kept one is still read only while its pin matches. */
    private readonly saved?: Pick<AppleGrants, 'folders' | 'saveFolders'>
  ) {}

  private rootMap(botId: string) {
    const known = this.roots.get(botId)
    if (known) {
      return known
    }
    const roots = new Map((this.saved?.folders(botId) ?? []).map((root) => [root.id, root]))
    if (roots.size > 0) {
      this.roots.set(botId, roots)
    }
    return roots
  }

  async status(botId: string): Promise<NonNullable<AppleStatus['folders']>> {
    const selected = await Promise.all(
      [...this.rootMap(botId).values()].map(async (root) => ({
        root,
        available: await this.available(root)
      }))
    )
    const current = this.rootMap(botId)
    return selected.flatMap(({ root, available }) =>
      current.get(root.id) === root ? [{ id: root.id, name: root.name, available }] : []
    )
  }

  private async available(root: GrantedFolder) {
    return (await this.read({ kind: 'available', root: root.path, pin: root.pin })) === true
  }

  async add(botId: string, selected: string, current: () => boolean) {
    if (!isAbsolute(selected)) {
      throw invalidSelection()
    }
    const path = await realpath(selected).catch(() => {
      throw invalidSelection()
    })
    const pin = z
      .string()
      .regex(/^\d+:\d+:-?\d+:\d+$/)
      .safeParse(await this.read({ kind: 'inspect', root: path }))
    if (!pin.success || (await this.isHomeOrAncestor(pin.data)) || !current()) {
      throw invalidSelection()
    }
    const roots = this.rootMap(botId)
    const existing = [...roots.values()].find((root) => root.path === path)
    if (existing?.pin === pin.data) {
      return
    }
    if (existing) {
      roots.delete(existing.id)
    }
    if (roots.size >= APPLE_FOLDER_LIMIT) {
      throw new Error('Remove a selected folder before adding another.')
    }
    const id = randomUUID()
    roots.set(id, { id, path, pin: pin.data, name: basename(path) })
    this.roots.set(botId, roots)
    this.saved?.saveFolders(botId, [...roots.values()])
  }

  private async isHomeOrAncestor(pin: string) {
    let path = await realpath(this.home).catch(() => {
      throw invalidSelection()
    })
    for (;;) {
      const info = await stat(path, { bigint: true }).catch(() => {
        throw invalidSelection()
      })
      if (pin.startsWith(`${BigInt.asUintN(32, info.dev)}:${info.ino}:`)) {
        return true
      }
      const parent = dirname(path)
      if (parent === path) {
        return false
      }
      path = parent
    }
  }

  remove(botId: string, id: string) {
    const roots = this.rootMap(botId)
    if (roots.delete(id)) {
      this.saved?.saveFolders(botId, [...roots.values()])
    }
    if (roots.size === 0) {
      this.roots.delete(botId)
    }
    return roots.size
  }

  async run(botId: string, op: FolderOperation): Promise<unknown> {
    const { folderId, ...operation } = op
    const root = this.rootMap(botId).get(folderId)
    if (!root || !(await this.available(root)) || this.rootMap(botId).get(folderId) !== root) {
      throw unavailable()
    }
    const result = await this.read({ kind: 'operation', root: root.path, pin: root.pin, operation })
    if (this.rootMap(botId).get(folderId) !== root || !(await this.available(root))) {
      throw unavailable()
    }
    if (result === undefined) {
      throw new Error(
        'Unable to read this entry. Use a relative path inside the selected folder and a UTF-8 text file for text reads.'
      )
    }
    return result
  }
}
