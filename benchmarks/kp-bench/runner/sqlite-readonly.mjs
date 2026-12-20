// Read-only access to Knotport SQLite state for verifiers.
//
// Knotport keeps its databases in WAL mode. A WAL database copied into a read-only directory
// cannot be opened read-only: SQLite needs to create or update the -shm index and fails with
// "attempt to write a readonly database" (or silently misses rows that only live in -wal).
// The fix is to snapshot first: copy the database and its sidecars into a private scratch
// directory, let SQLite recover the WAL there, and VACUUM INTO a self-contained rollback-journal
// file. That snapshot opens read-only anywhere, and is opened with immutable=1 so SQLite never
// tries to take a lock or write a sidecar.

import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  statSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const HEADER_BYTES = 20
const SIDE_FILES = ['-wal', '-shm', '-journal']

/** Write/read format bytes from the file header: 1/1 rollback journal, 2/2 WAL. Null if not SQLite. */
export function readJournalFormat(dbPath) {
  const fd = openSync(dbPath, 'r')
  try {
    const header = Buffer.alloc(HEADER_BYTES)
    const bytes = readSync(fd, header, 0, HEADER_BYTES, 0)
    if (bytes < HEADER_BYTES || !header.subarray(0, 15).equals(Buffer.from('SQLite format 3'))) {
      return null
    }
    return header[18] === 2 || header[19] === 2 ? 'wal' : 'rollback'
  } finally {
    closeSync(fd)
  }
}

function immutableUrl(dbPath) {
  const url = pathToFileURL(path.resolve(dbPath))
  url.searchParams.set('immutable', '1')
  return url
}

/**
 * Copy `sourcePath` (and any WAL sidecars) into a scratch directory, recover it, and write a
 * self-contained rollback-journal snapshot at `targetPath`. The source is never opened.
 */
export function snapshotDatabase(sourcePath, targetPath) {
  const source = path.resolve(sourcePath)
  if (!existsSync(source) || !statSync(source).isFile()) {
    throw new Error(`SQLite database not found: ${sourcePath}`)
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'kp-bench-sqlite-'))
  try {
    const working = path.join(scratch, 'source.db')
    copyFileSync(source, working)
    for (const suffix of SIDE_FILES) {
      if (existsSync(`${source}${suffix}`)) {
        copyFileSync(`${source}${suffix}`, `${working}${suffix}`)
      }
    }
    const db = new DatabaseSync(working)
    try {
      rmSync(targetPath, { force: true })
      db.prepare('VACUUM INTO ?').run(path.resolve(targetPath))
    } finally {
      db.close()
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  if (readJournalFormat(targetPath) !== 'rollback') {
    throw new Error(`SQLite snapshot is not a rollback-journal database: ${targetPath}`)
  }
  return targetPath
}

/**
 * Open a SQLite database for reading without ever writing next to it. A WAL database, or one
 * with WAL sidecars, is snapshotted into a scratch directory first; `close()` also removes the
 * snapshot.
 */
export function openReadOnlyDatabase(dbPath) {
  const resolved = path.resolve(dbPath)
  const needsSnapshot =
    readJournalFormat(resolved) === 'wal' ||
    SIDE_FILES.some((suffix) => existsSync(`${resolved}${suffix}`))
  if (!needsSnapshot) {
    return new DatabaseSync(immutableUrl(resolved), { readOnly: true })
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'kp-bench-snapshot-'))
  try {
    const snapshot = snapshotDatabase(resolved, path.join(scratch, path.basename(resolved)))
    const db = new DatabaseSync(immutableUrl(snapshot), { readOnly: true })
    const close = db.close.bind(db)
    db.close = () => {
      try {
        close()
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    }
    return db
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true })
    throw error
  }
}

export function tableExists(db, tableName) {
  return Boolean(
    db
      .prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName)
  )
}
