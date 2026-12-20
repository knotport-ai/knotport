// Shared read-only SQLite and file helpers for Track C real-state exporters.
// Exporters run from baseRef in an isolated read-only tree, so they rely only on Node built-ins
// and runner/sqlite-readonly.mjs.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { openReadOnlyDatabase, tableExists } from '../runner/sqlite-readonly.mjs'

export function readJsonIfExists(filePath, fallback = null) {
  if (!filePath || !existsSync(filePath)) {
    return fallback
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

export function readJsonlIfExists(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return []
  }
  const records = []
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    try {
      records.push(JSON.parse(trimmed))
    } catch {
      // Ignore partial or malformed log lines.
    }
  }
  return records
}

export function writeJson(filePath, payload) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return filePath
}

export function writeJsonl(filePath, records) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const body = records.map((record) => `${JSON.stringify(record)}\n`).join('')
  writeFileSync(filePath, body, 'utf8')
  return filePath
}

export function copyTreeFiltered(
  sourceDir,
  targetDir,
  { skipNames = new Set(['.git', 'node_modules']) } = {}
) {
  if (!sourceDir || !existsSync(sourceDir)) {
    return 0
  }
  let copied = 0
  function walk(src, dst) {
    mkdirSync(dst, { recursive: true })
    for (const dirent of readdirSync(src, { withFileTypes: true }).toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    )) {
      if (skipNames.has(dirent.name)) {
        continue
      }
      const nextSrc = path.join(src, dirent.name)
      const nextDst = path.join(dst, dirent.name)
      if (dirent.isDirectory()) {
        walk(nextSrc, nextDst)
      } else if (dirent.isFile()) {
        copyFileSync(nextSrc, nextDst)
        copied += 1
      }
    }
  }
  walk(sourceDir, targetDir)
  return copied
}

export function parseJsonSafe(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return fallback
  }
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value !== 'string' || !value.trim()) {
    return Number.NaN
  }
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value.trim())
  return Date.parse(sqliteUtc ? `${value.trim().replace(' ', 'T')}Z` : value.trim())
}

export function withReadOnlyDb(dbPath, fn) {
  if (!dbPath || !existsSync(dbPath)) {
    return fn(null)
  }
  const db = openReadOnlyDatabase(dbPath)
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

export function queryAllIfTable(db, tableName, sql, params = []) {
  if (!db || !tableExists(db, tableName)) {
    return []
  }
  return db.prepare(sql).all(...params)
}

export function countTableRows(db, tableName) {
  if (!db || !tableExists(db, tableName)) {
    return 0
  }
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get()
  return Number(row?.count ?? 0)
}

export function firstExistingPath(candidates) {
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate
    }
  }
  return null
}
