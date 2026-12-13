import type { IncomingMessage } from 'node:http'
import { z } from 'zod'

const MAX_BATCH_BYTES = 256 * 1024
const oid = z.string().regex(/^[a-f0-9]{64}$/)
const size = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const gitLfsObject = z.object({ oid, size })
export const gitLfsBatchInput = z.object({
  operation: z.enum(['download', 'upload']),
  objects: z.array(gitLfsObject).max(100),
  ref: z.object({ name: z.string().max(1024) }).optional()
})
const actionLink = z.object({
  href: z.string().max(8192),
  header: z.record(z.string(), z.string()).optional(),
  expires_in: z.number().positive().optional(),
  expires_at: z.string().optional()
})
export const gitLfsBatchOutput = z.object({
  objects: z
    .array(
      gitLfsObject.extend({
        actions: z
          .object({
            download: actionLink.optional(),
            upload: actionLink.optional(),
            verify: actionLink.optional()
          })
          .optional(),
        error: z.object({ code: z.number().int() }).optional()
      })
    )
    .max(100)
})
export async function readGitLfsJson(stream: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    if (!Buffer.isBuffer(chunk) || (size += chunk.length) > MAX_BATCH_BYTES) {
      throw new Error('Git LFS JSON exceeds the broker limit')
    }
    chunks.push(chunk)
  }
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return data
}

export function isGithubLfsStorage(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    !url.hash &&
    (url.hostname === 'github.com' ||
      url.hostname === 'lfs.github.com' ||
      url.hostname === 'github-cloud.s3.amazonaws.com' ||
      url.hostname.endsWith('.githubusercontent.com'))
  )
}
