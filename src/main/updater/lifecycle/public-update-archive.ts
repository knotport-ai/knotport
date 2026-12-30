import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, open, rm, type FileHandle } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream'

/** What Squirrel fetches the update from, as `autoUpdater.setFeedURL` takes it. */
export type UpdateArchiveFeed = { url: string; headers: Record<string, string> }

let serving: { server: Server; archive: FileHandle } | null = null

/** A copy with no name left on disk: nothing that later changes the original can reach it. */
async function openPrivateCopy(file: string): Promise<FileHandle> {
  const copy = join(dirname(file), `.installing-${randomBytes(16).toString('hex')}.zip`)
  try {
    // A clone on APFS, so it takes no time or space there.
    await copyFile(file, copy, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    return await open(copy, 'r')
  } finally {
    await rm(copy, { force: true })
  }
}

async function sha512(archive: FileHandle, ended: AbortSignal): Promise<string> {
  const hash = createHash('sha512')
  const bytes = archive.createReadStream({
    start: 0,
    autoClose: false,
    highWaterMark: 1024 * 1024
  })
  for await (const chunk of bytes) {
    ended.throwIfAborted()
    hash.update(chunk)
  }
  return hash.digest('base64')
}

/** Answers Squirrel like electron-updater's own local server, from the open copy instead of a path. */
async function serve(archive: FileHandle): Promise<{ server: Server; feed: UpdateArchiveFeed }> {
  const { size } = await archive.stat()
  const authorization = `Basic ${randomBytes(48).toString('base64')}`
  const archivePath = `/${randomBytes(32).toString('hex')}.zip`
  let origin = ''
  const server = createServer((request, response) => {
    if (request.url === archivePath) {
      response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': size })
      // Either side failing ends the other, and Squirrel reports a short archive itself.
      pipeline(archive.createReadStream({ start: 0, autoClose: false }), response, () => {})
      return
    }
    const authorized = request.headers.authorization === authorization
    if (request.url !== '/' || !authorized) {
      response.writeHead(authorized ? 404 : 401).end()
      return
    }
    response
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ url: `${origin}${archivePath}` }))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  // Waiting for Squirrel must not keep a finished process alive.
  server.unref()
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('The local update server has no port.')
  }
  origin = `http://127.0.0.1:${address.port}`
  return {
    server,
    feed: { url: origin, headers: { Authorization: authorization, 'Cache-Control': 'no-cache' } }
  }
}

/**
 * electron-updater checks an archive while it downloads, then opens it again by path when Squirrel
 * asks for it, however long after. This hashes a private copy of what is on disk now and serves only
 * that copy, so the bytes that install are the approved ones. Throws unless they are.
 */
export async function pinUpdateArchive(
  file: string,
  approvedDigest: string,
  ended: AbortSignal
): Promise<UpdateArchiveFeed> {
  const archive = await openPrivateCopy(file)
  try {
    if ((await sha512(archive, ended)) !== approvedDigest) {
      throw new Error('SHA-512 mismatch')
    }
    const { server, feed } = await serve(archive)
    if (ended.aborted) {
      server.close()
      throw new Error('The install ended before its archive was ready.')
    }
    // Squirrel has at most one install, and a retry of it reads the same copy again.
    const previous = serving
    serving = { server, archive }
    previous?.server.close()
    previous?.server.closeAllConnections()
    previous?.archive.close().catch(() => {})
    return feed
  } catch (error) {
    await archive.close()
    throw error
  }
}
