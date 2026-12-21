// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() }
}))

const mockFetch = vi.fn<typeof globalThis.fetch>()
vi.mock('../network/main-session-fetch', () => ({
  mainSessionFetch: (...args: Parameters<typeof globalThis.fetch>) => mockFetch(...args)
}))

import { CollaborationLocalFiles } from './collaboration-local-files'

function fakeSender(id = 42): WebContents {
  return {
    id,
    isDestroyed: () => false,
    send: vi.fn()
  } as unknown as WebContents
}

let tempDir: string | null = null

afterEach(async () => {
  mockFetch.mockReset()
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true })
    tempDir = null
  }
})

describe('CollaborationLocalFiles staging', () => {
  it('stages local .md, .pdf, and .zip files via stagePath and rejects directories and missing files', async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'kp-collab-stage-'))
    const mdPath = path.join(tempDir, 'Knotport-E2EE-Blind-Relay-Architecture.md')
    const pdfPath = path.join(tempDir, 'architecture.pdf')
    const zipPath = path.join(tempDir, 'bundle.zip')
    const folderPath = path.join(tempDir, 'nested-folder')

    await writeFile(mdPath, '# E2EE Relay\n\nDetails here.\n', 'utf8')
    await writeFile(pdfPath, '%PDF-1.4\n', 'utf8')
    await writeFile(zipPath, 'PK\x03\x04', 'binary')
    await mkdir(folderPath)

    const store = new CollaborationLocalFiles()
    const sender = fakeSender()

    const md = await store.stagePath(mdPath, sender, 'acct_1', () => true)
    expect(md.ok).toBe(true)
    if (md.ok) {
      expect(md.value.name).toBe('Knotport-E2EE-Blind-Relay-Architecture.md')
      expect(md.value.sizeBytes).toBeGreaterThan(0)
      expect(md.value.sha256).toMatch(/^[a-f0-9]{64}$/)
    }

    const pdf = await store.stagePath(pdfPath, sender, 'acct_1', () => true)
    expect(pdf.ok).toBe(true)
    if (pdf.ok) {
      expect(pdf.value.name).toBe('architecture.pdf')
    }

    const zip = await store.stagePath(zipPath, sender, 'acct_1', () => true)
    expect(zip.ok).toBe(true)
    if (zip.ok) {
      expect(zip.value.name).toBe('bundle.zip')
    }

    const dir = await store.stagePath(folderPath, sender, 'acct_1', () => true)
    expect(dir.ok).toBe(false)
    if (!dir.ok) {
      expect(dir.error.code).toBe('IS_DIRECTORY')
    }

    const missing = await store.stagePath(
      path.join(tempDir, 'does-not-exist.md'),
      sender,
      'acct_1',
      () => true
    )
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.error.code).toBe('NOT_FOUND')
    }
  })

  it('stages in-memory file bytes via stageBytes and uploads them cleanly', async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 204 }))
    const store = new CollaborationLocalFiles()
    const sender = fakeSender(7)
    const content = Buffer.from('# Staged markdown bytes\n', 'utf8').toString('base64')

    const staged = await store.stageBytes(
      'Knotport-E2EE-Blind-Relay-Architecture.md',
      content,
      sender,
      'acct_1',
      () => true
    )
    expect(staged.ok).toBe(true)
    if (!staged.ok) {
      return
    }
    expect(staged.value.name).toBe('Knotport-E2EE-Blind-Relay-Architecture.md')

    const uploaded = await store.upload(
      {
        spaceId: '0193a600-1122-7000-8abc-001122334455',
        uploadId: '0193a600-1122-7000-8abc-001122334456',
        selectionHandle: staged.value.selectionHandle
      },
      { baseUrl: 'https://cloud.example', accessToken: 'tok' },
      sender,
      'acct_1',
      () => true
    )
    expect(uploaded).toEqual({ ok: true, value: { uploaded: true } })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})
