import { access } from 'node:fs/promises'
import Database from '../../sqlite/sync-database'

export async function readGatewaySourceDatabase<T>(
  path: string,
  read: (db: Database) => T
): Promise<T | null> {
  try {
    await access(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
  const db = new Database(path, { readonly: true, fileMustExist: true, timeout: 0 })
  try {
    db.exec('BEGIN')
    return read(db)
  } finally {
    db.close()
  }
}
