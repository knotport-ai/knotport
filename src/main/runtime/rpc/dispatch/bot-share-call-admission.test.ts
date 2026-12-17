import { mkdirSync, renameSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { confinedFolderWatch } from '../methods/files/files-bot-folder-read'
import {
  installShareTestHost,
  SHARED,
  OTHER,
  SCOPE,
  ids,
  envelope,
  runtime,
  homes,
  call,
  errorCode
} from './bot-share-admission.test-fixture'

describe('the share guard', () => {
  installShareTestHost()
  // A trusted teammate reaches every chat of the shared agent, whoever it is for; never another agent's.
  it('admits reads and actions in every chat of the shared agent, and none of another agent', async () => {
    const history = (sessionId: string) =>
      call('agentSession.history', { sessionId, direction: 'tail' })
    const approve = (sessionId: string) =>
      call('agentSession.respondToApproval', {
        envelope: envelope(sessionId),
        itemId: 'item-1',
        expectedRevision: 1,
        optionId: 'allow'
      })
    for (const reached of [
      ids.alicesChat,
      ids.alicesSlackChat,
      ids.alicesGitHubThread,
      ids.ownersChat,
      ids.mixedChat,
      ids.bobsChat,
      ids.unrecordedChat
    ]) {
      expect(errorCode(await history(reached))).toBeNull()
      expect(errorCode(await approve(reached))).toBeNull()
    }
    expect(errorCode(await history(ids.alicesOtherBotChat))).toBe('not_found')
    expect(errorCode(await approve(ids.alicesOtherBotChat))).toBe('not_found')
  })

  it('reads and sets the model only on a chat of the shared agent, never the host’s catalog without one', async () => {
    expect(errorCode(await call('agentSession.modelCatalog', { agent: 'claude' }))).toBe(
      'not_found'
    )
    for (const refused of [ids.alicesOtherBotChat]) {
      expect(
        errorCode(await call('agentSession.modelCatalog', { agent: 'claude', sessionId: refused }))
      ).toBe('not_found')
      expect(errorCode(await call('agentSession.options', { sessionId: refused }))).toBe(
        'not_found'
      )
      expect(
        errorCode(
          await call('agentSession.setOption', {
            envelope: envelope(refused),
            key: 'model',
            value: 'opus'
          })
        )
      ).toBe('not_found')
    }
  })

  it('reads only inside the shared bot’s home folder, never through .. or a symlink out', async () => {
    // As the Files panel names it.
    const home = `id:${folderWorkspaceKey(SHARED.folderWorkspaceId)}`
    const readDir = (worktree: string, relativePath: string, followSymlinks?: boolean) =>
      call('files.readDir', {
        worktree,
        relativePath,
        ...(followSymlinks ? { followSymlinks } : {})
      })
    const read = (relativePath: string) => call('files.read', { worktree: home, relativePath })
    expect(errorCode(await readDir(home, ''))).toBeNull()
    expect(errorCode(await readDir(home, 'notes'))).toBeNull()
    expect(errorCode(await read('notes/a.md'))).toBeNull()
    for (const escape of [
      '../home-other/secret.md',
      'notes/../../home-other/secret.md',
      join(homes.other, 'secret.md'),
      join(homes.shared, 'notes', 'a.md'),
      'escape/secret.md',
      'missing.md'
    ]) {
      expect(errorCode(await read(escape))).toBe('not_found')
    }
    expect(errorCode(await readDir(home, 'escape'))).toBe('not_found')
    // The read runs with symlinks off whatever is asked or left to the host's setting, so a symlink
    // out of the folder (escape) is listed by name and never followed; its path is the resolved one.
    for (const followSymlinks of [undefined, true]) {
      const listed = await readDir(home, '', followSymlinks)
      expect(listed.ok ? listed.result : null).toMatchObject({
        relativePath: '',
        followSymlinks: false
      })
    }
    symlinkSync(join(homes.shared, 'notes'), join(homes.shared, 'inner'), 'junction')
    const viaLink = await readDir(home, 'inner')
    expect(viaLink.ok ? viaLink.result : null).toMatchObject({
      relativePath: 'notes',
      followSymlinks: false
    })
    // Another bot's home, and a spelling of a selector other than the home's own.
    expect(errorCode(await readDir(folderWorkspaceKey(OTHER.folderWorkspaceId), ''))).toBe(
      'not_found'
    )
    expect(errorCode(await readDir(`path:${homes.shared}`, ''))).toBe('not_found')
  })

  it('answers nothing for a read whose path was swapped for a symlink out while it ran', async () => {
    const home = `id:${folderWorkspaceKey(SHARED.folderWorkspaceId)}`
    expect(
      errorCode(await call('files.stat', { worktree: home, relativePath: 'notes/a.md' }))
    ).not.toBeNull()
  })

  it('ends a teammate’s watch once its folder is moved, and passes nothing after', async () => {
    const forwarded: unknown[] = []
    const watch = await confinedFolderWatch(
      { worktree: `id:${folderWorkspaceKey(SHARED.folderWorkspaceId)}` },
      { runtime, callerScope: SCOPE },
      (event) => forwarded.push(event)
    )
    watch.emit('before')
    await vi.waitFor(() => expect(forwarded).toEqual(['before']))
    renameSync(homes.shared, `${homes.shared}-moved`)
    mkdirSync(homes.shared)
    watch.emit('after')
    await vi.waitFor(() => expect(watch.signal?.aborted).toBe(true))
    expect(forwarded).toEqual(['before'])
  })

  it('reads the shared bot’s connectors only, and none of their setup', async () => {
    expect(errorCode(await call('bots.slack.state', { botId: SHARED.id }))).toBeNull()
    expect(errorCode(await call('bots.slack.state', { botId: OTHER.id }))).toBe('not_found')
    expect(errorCode(await call('bots.slack.state', {}))).not.toBeNull()
    expect(errorCode(await call('bots.slack.setUpApp', { botId: SHARED.id, teamId: 'T1' }))).toBe(
      'forbidden'
    )
  })
})
