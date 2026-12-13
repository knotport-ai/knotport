// Group-bot outputs waiting for the bot owner's approval before they post into a shared space. The
// bot names a file it may read; main snapshots it, so the approved bytes are the bytes reviewed.
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { BotOutputProposal } from '../../shared/conversations/collaboration-bot-output-wire'
import { sanitizeLocalDownloadFilename } from '../ipc/filesystem/downloads/local-download-filename'
import {
  MAX_COLLABORATION_REVISION_BYTES,
  collaborationMediaType,
  sha256OfFile
} from './collaboration-file-media'

type HeldProposal = BotOutputProposal & { accountId: string; stagedPath: string; sha256: string }

export type BotOutputPublish = (proposal: {
  spaceId: string
  botId: string
  name: string
  filePath: string
  sizeBytes: number
  sha256: string
  mediaType: string
}) => Promise<{ ok: true; revision: number } | { ok: false; code: string }>

const MAX_PENDING_PER_SPACE = 20

export class CollaborationBotOutputs {
  private readonly held = new Map<string, HeldProposal>()

  constructor(
    private readonly stagingRoot: () => string,
    private readonly onChanged: (accountId: string) => void
  ) {}

  /** Stages `sourcePath` (already admitted for the bot's read scope) as a pending output. */
  async propose(input: {
    accountId: string
    spaceId: string
    spaceTitle: string
    botId: string
    botName: string
    sourcePath: string
    name?: string
    note?: string
  }): Promise<BotOutputProposal> {
    const info = await stat(input.sourcePath)
    if (!info.isFile()) {
      throw new Error('Name a file, not a folder.')
    }
    if (info.size > MAX_COLLABORATION_REVISION_BYTES) {
      throw new Error('The file is larger than a shared space allows (25 MB per version).')
    }
    const pending = [...this.held.values()].filter(
      (entry) => entry.spaceId === input.spaceId && entry.state === 'pending'
    )
    if (pending.length >= MAX_PENDING_PER_SPACE) {
      throw new Error('Too many outputs are waiting for approval in this space.')
    }
    const name = sanitizeLocalDownloadFilename(
      (input.name?.trim() || path.basename(input.sourcePath)).slice(0, 255)
    )
    const proposalId = randomUUID()
    const directory = path.join(this.stagingRoot(), proposalId)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const stagedPath = path.join(directory, name)
    await copyFile(input.sourcePath, stagedPath)
    const proposal: HeldProposal = {
      proposalId,
      spaceId: input.spaceId,
      spaceTitle: input.spaceTitle,
      botId: input.botId,
      botName: input.botName,
      name,
      sizeBytes: info.size,
      mediaType: await collaborationMediaType(name),
      note: input.note?.trim().slice(0, 500) || null,
      createdAt: new Date().toISOString(),
      state: 'pending',
      error: null,
      revision: null,
      accountId: input.accountId,
      stagedPath,
      sha256: await sha256OfFile(stagedPath)
    }
    this.held.set(proposalId, proposal)
    this.onChanged(input.accountId)
    return this.view(proposal)
  }

  list(accountId: string, spaceId?: string): BotOutputProposal[] {
    return [...this.held.values()]
      .filter((entry) => entry.accountId === accountId && (!spaceId || entry.spaceId === spaceId))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((entry) => this.view(entry))
  }

  status(accountId: string, proposalId: string): BotOutputProposal | null {
    const entry = this.held.get(proposalId)
    return entry && entry.accountId === accountId ? this.view(entry) : null
  }

  /** The owner's approval: publishes the staged copy as the bot, then drops the staged bytes. */
  async approve(
    accountId: string,
    proposalId: string,
    publish: BotOutputPublish
  ): Promise<BotOutputProposal | null> {
    const entry = this.held.get(proposalId)
    if (!entry || entry.accountId !== accountId || entry.state === 'publishing') {
      return null
    }
    if (entry.state !== 'pending' && entry.state !== 'failed') {
      return this.view(entry)
    }
    entry.state = 'publishing'
    entry.error = null
    this.onChanged(accountId)
    const result = await publish({
      spaceId: entry.spaceId,
      botId: entry.botId,
      name: entry.name,
      filePath: entry.stagedPath,
      sizeBytes: entry.sizeBytes,
      sha256: entry.sha256,
      mediaType: entry.mediaType
    }).catch(() => ({ ok: false as const, code: 'COLLABORATION_REQUEST_FAILED' }))
    if (result.ok) {
      entry.state = 'published'
      entry.revision = result.revision
      await rm(path.dirname(entry.stagedPath), { recursive: true, force: true })
    } else {
      entry.state = 'failed'
      entry.error = result.code
    }
    this.onChanged(accountId)
    return this.view(entry)
  }

  async decline(accountId: string, proposalId: string): Promise<BotOutputProposal | null> {
    const entry = this.held.get(proposalId)
    if (!entry || entry.accountId !== accountId || entry.state === 'publishing') {
      return null
    }
    entry.state = 'declined'
    await rm(path.dirname(entry.stagedPath), { recursive: true, force: true })
    this.onChanged(accountId)
    return this.view(entry)
  }

  /** The staged bytes for the owner's review, only while the proposal is undecided. */
  stagedFile(accountId: string, proposalId: string): { filePath: string; name: string } | null {
    const entry = this.held.get(proposalId)
    return entry && entry.accountId === accountId && entry.state === 'pending'
      ? { filePath: entry.stagedPath, name: entry.name }
      : null
  }

  /** Account switch or sign-out: another account's pending outputs must not survive. */
  async clear(): Promise<void> {
    this.held.clear()
    await rm(this.stagingRoot(), { recursive: true, force: true })
  }

  private view(entry: HeldProposal): BotOutputProposal {
    return {
      proposalId: entry.proposalId,
      spaceId: entry.spaceId,
      spaceTitle: entry.spaceTitle,
      botId: entry.botId,
      botName: entry.botName,
      name: entry.name,
      sizeBytes: entry.sizeBytes,
      mediaType: entry.mediaType,
      note: entry.note,
      createdAt: entry.createdAt,
      state: entry.state,
      error: entry.error,
      revision: entry.revision
    }
  }
}
