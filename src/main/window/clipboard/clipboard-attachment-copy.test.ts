import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../shared/agent-session/agent-session-attachments'
import type { IpcHandleListener, IpcHandleRegistrar } from '../../ipc/lazy-ipc-handle-group'
import { PATH_ACCESS_DENIED_MESSAGE } from '../../ipc/filesystem/access/filesystem-auth'
import { AgentSessionAttachmentStore } from '../../native-chat/agent-session-attachments/agent-session-attachment-store'
import { copyCachedFileToClipboard, copyVoiceMessageToClipboard } from './clipboard-attachment-copy'
import { registerClipboardHandlers } from './clipboard-ipc-handlers'

const mocks = vi.hoisted(() => ({
  temp: '',
  trusted: true,
  decodes: true,
  writeBuffer: vi.fn(async (_format: string, _buffer: Buffer) => {}),
  writePng: vi.fn(async (_buffer: Buffer) => {})
}))

vi.mock('electron', () => ({
  app: { getPath: () => mocks.temp, isPackaged: false, getAppPath: () => mocks.temp },
  clipboard: {},
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  nativeImage: {
    createFromBuffer: (buffer: Buffer) => ({
      isEmpty: () => !mocks.decodes,
      getSize: () => ({ width: 2, height: 2 }),
      toPNG: () => Buffer.concat([Buffer.from('png:'), buffer])
    })
  }
}))
vi.mock('./clipboard-formats', () => ({
  clipboardFormatSnapshot: vi.fn(),
  writeClipboardBuffer: mocks.writeBuffer,
  writeClipboardPng: mocks.writePng
}))
vi.mock('./clipboard-ipc-sender-trust', () => ({
  isTrustedClipboardSender: () => mocks.trusted,
  assertTrustedClipboardTextSender: () => {},
  assertTrustedClipboardSender: () => {
    if (!mocks.trusted) {
      throw new Error('Unauthorized clipboard IPC sender')
    }
  }
}))

let dir: string
let cacheRoot: string

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), 'attachment-copy-')))
  cacheRoot = path.join(dir, 'cache')
  await mkdir(cacheRoot)
  mocks.temp = dir
  mocks.trusted = true
  mocks.decodes = true
  mocks.writeBuffer.mockClear()
  mocks.writePng.mockClear()
  // The file-url format is what Finder, chat and mail apps read on macOS.
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

/** The file the clipboard now names. */
function copiedPath(): string {
  expect(mocks.writeBuffer).toHaveBeenCalledTimes(1)
  const [format, buffer] = mocks.writeBuffer.mock.calls[0]
  expect(format).toBe('public.file-url')
  return fileURLToPath(buffer.toString('utf8'))
}

describe('copying a fetched attachment', () => {
  it('puts the real file on the macOS pasteboard', async () => {
    const filePath = path.join(cacheRoot, 'Q4 report & plan.pdf')
    await writeFile(filePath, 'pdf')
    expect(await copyCachedFileToClipboard({ cacheRoot, filePath, as: 'file' })).toBe('file')
    expect(copiedPath()).toBe(filePath)
    expect(mocks.writePng).not.toHaveBeenCalled()
  })

  it('copies an image as its bitmap, or as its file when it cannot be decoded', async () => {
    const filePath = path.join(cacheRoot, 'photo.jpg')
    await writeFile(filePath, 'jpeg')
    expect(await copyCachedFileToClipboard({ cacheRoot, filePath, as: 'image' })).toBe('image')
    expect(mocks.writePng.mock.calls[0]?.[0].toString()).toBe('png:jpeg')
    expect(mocks.writeBuffer).not.toHaveBeenCalled()

    mocks.decodes = false
    expect(await copyCachedFileToClipboard({ cacheRoot, filePath, as: 'image' })).toBe('file')
    expect(copiedPath()).toBe(filePath)
  })

  it('refuses anything that is not a regular file inside the cache', async () => {
    const secret = path.join(dir, 'secret.txt')
    await writeFile(secret, 'secret')
    await mkdir(`${cacheRoot}-other`)
    await writeFile(path.join(`${cacheRoot}-other`, 'a.txt'), 'x')
    await symlink(secret, path.join(cacheRoot, 'link.txt'))
    await symlink(dir, path.join(cacheRoot, 'folder-link'))
    for (const filePath of [
      secret,
      path.join(cacheRoot, '..', 'secret.txt'),
      path.join(`${cacheRoot}-other`, 'a.txt'),
      path.join(cacheRoot, 'link.txt'),
      path.join(cacheRoot, 'folder-link', 'secret.txt'),
      path.join(cacheRoot, 'missing.txt'),
      cacheRoot
    ]) {
      expect(await copyCachedFileToClipboard({ cacheRoot, filePath, as: 'file' })).toBeNull()
      expect(await copyCachedFileToClipboard({ cacheRoot, filePath, as: 'image' })).toBeNull()
    }
    expect(mocks.writeBuffer).not.toHaveBeenCalled()
    expect(mocks.writePng).not.toHaveBeenCalled()
  })
})

describe('copying a voice message', () => {
  it('writes a private audio file named by main and copies that', async () => {
    const audio = Buffer.from('voice bytes')
    const dataUrl = `data:audio/mp4;codecs=mp4a.40.2;base64,${audio.toString('base64')}`
    expect(await copyVoiceMessageToClipboard(dataUrl)).toEqual({ ok: true })
    const copied = copiedPath()
    expect(copied.startsWith(dir + path.sep)).toBe(true)
    expect(path.basename(copied)).toBe('Voice message.m4a')
    expect(await readFile(copied)).toEqual(audio)
  })

  it('refuses data that is not a voice message', async () => {
    for (const value of [
      null,
      '/etc/passwd',
      'file:///etc/passwd',
      'data:text/html;base64,PGI+',
      'data:audio/webm;base64,'
    ]) {
      expect(await copyVoiceMessageToClipboard(value)).toEqual({
        ok: false,
        reason: 'invalid-attachment'
      })
    }
    expect(mocks.writeBuffer).not.toHaveBeenCalled()
  })
})

describe('clipboard file requests from the window', () => {
  const uploadId = '0193a600-1122-4000-8abc-001122334499'

  async function setup() {
    const rootDir = path.join(dir, AGENT_SESSION_ATTACHMENTS_DIR_NAME)
    await mkdir(path.join(rootDir, uploadId), { recursive: true })
    const stored = path.join(rootDir, uploadId, 'notes.pdf')
    await writeFile(stored, 'pdf')
    const handlers = new Map<string, IpcHandleListener>()
    const ipc: IpcHandleRegistrar = {
      handle: (channel, handler) => {
        handlers.set(channel, handler)
      }
    }
    const store = new AgentSessionAttachmentStore(rootDir, { hasSession: () => true })
    registerClipboardHandlers(
      async () => {
        throw new Error(PATH_ACCESS_DENIED_MESSAGE)
      },
      { localChatAttachmentStore: async () => store },
      ipc
    )
    const request = async (channel: string, value: unknown): Promise<unknown> =>
      Reflect.apply(handlers.get(channel) ?? (() => 'missing'), undefined, [{}, value])
    return { rootDir, stored, request }
  }

  it('allows a file in this computer’s chat attachment store and nothing else outside access', async () => {
    const { rootDir, stored, request } = await setup()
    expect(await request('clipboard:writeFile', stored)).toEqual({ ok: true })
    expect(copiedPath()).toBe(stored)
    mocks.writeBuffer.mockClear()

    const elsewhere = path.join(dir, 'other', AGENT_SESSION_ATTACHMENTS_DIR_NAME, uploadId)
    await mkdir(elsewhere, { recursive: true })
    await writeFile(path.join(elsewhere, 'fake.pdf'), 'x')
    const link = path.join(rootDir, uploadId, 'link.pdf')
    await symlink('/etc/hosts', link)
    for (const filePath of ['/etc/hosts', path.join(elsewhere, 'fake.pdf'), link]) {
      expect(await request('clipboard:writeFile', filePath)).toEqual({
        ok: false,
        reason: 'access-denied'
      })
    }
    expect(mocks.writeBuffer).not.toHaveBeenCalled()
  })

  it('refuses an untrusted sender', async () => {
    const { stored, request } = await setup()
    mocks.trusted = false
    await expect(request('clipboard:writeFile', stored)).rejects.toThrow('Unauthorized')
    await expect(
      request('clipboard:writeVoiceMessage', 'data:audio/webm;base64,AAAA')
    ).rejects.toThrow('Unauthorized')
  })
})
