import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { P2pStoreDb } from './p2p-store-db'

describe('P2pStoreDb security and vacuum hardening', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('creates parent directory with 0o700 and database files with 0o600 on POSIX, with incremental auto_vacuum', () => {
    const root = mkdtempSync(join(tmpdir(), 'p2p-store-db-'))
    dirs.push(root)
    const nestedDir = join(root, 'private-dir')
    const dbPath = join(nestedDir, 'p2p-private.sqlite')

    const store = new P2pStoreDb({ dbPath })
    try {
      if (process.platform !== 'win32') {
        expect(statSync(nestedDir).mode & 0o777).toBe(0o700)
        expect(statSync(dbPath).mode & 0o777).toBe(0o600)
        for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
          if (existsSync(sidecar)) {
            expect(statSync(sidecar).mode & 0o777).toBe(0o600)
          }
        }
      }
    } finally {
      store.close()
    }

    const raw = new SyncDatabase(dbPath)
    try {
      expect(Number(raw.pragma('auto_vacuum', { simple: true }))).toBe(2)
    } finally {
      raw.close()
    }
  })

  it('converts an existing legacy auto_vacuum = 0 database to INCREMENTAL on open', () => {
    const root = mkdtempSync(join(tmpdir(), 'p2p-store-legacy-'))
    dirs.push(root)
    const dbPath = join(root, 'p2p-private.sqlite')

    const legacy = new SyncDatabase(dbPath)
    legacy.exec('CREATE TABLE legacy_probe (id INTEGER PRIMARY KEY)')
    expect(Number(legacy.pragma('auto_vacuum', { simple: true }))).toBe(0)
    legacy.close()

    const store = new P2pStoreDb({ dbPath })
    store.close()

    const raw = new SyncDatabase(dbPath)
    try {
      expect(Number(raw.pragma('auto_vacuum', { simple: true }))).toBe(2)
    } finally {
      raw.close()
    }
  })
})
