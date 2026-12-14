import { refuse } from './github-broker-error'

const MAX_API_BYTES = 512 * 1024
export const ISSUE_CREATE_UNCONFIRMED =
  'GitHub did not confirm issue creation. Check the repository’s issue list before retrying.'

async function* credentialCheckedChunks(response: Response, token: string): AsyncGenerator<Buffer> {
  const reader = response.body?.getReader()
  const secret = Buffer.from(token)
  let tail = Buffer.alloc(0)
  let bytes = 0
  try {
    while (reader) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      bytes += value.byteLength
      if (bytes > MAX_API_BYTES) {
        refuse('The GitHub response exceeds the workspace RPC limit')
      }
      const content = Buffer.allocUnsafe(tail.length + value.byteLength)
      content.set(tail)
      content.set(value, tail.length)
      if (content.includes(secret)) {
        refuse('GitHub returned a protected credential')
      }
      const end = Math.max(0, content.length - secret.length + 1)
      yield content.subarray(0, end)
      tail = content.subarray(end)
    }
    yield tail
  } finally {
    await reader?.cancel().catch(() => {})
  }
}

export async function readCredentialCheckedResponse(
  response: Response,
  token: string
): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of credentialCheckedChunks(response, token)) {
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function readResponse(bytes: Buffer, plainText: boolean): unknown {
  const text = bytes.toString('utf8')
  if (plainText) {
    return text
  }
  const data: unknown = text ? JSON.parse(text) : null
  return data
}

export function property(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined
}

export function checkCreatedIssue(
  data: unknown,
  repository: string,
  labels: unknown
): string | undefined {
  const url = property(data, 'html_url')
  const issue =
    typeof url === 'string' &&
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/[1-9]\d*$/i.exec(url)
  if (!issue || issue[1]?.toLowerCase() !== repository) {
    refuse(ISSUE_CREATE_UNCONFIRMED)
  }
  const entries = property(data, 'labels')
  const applied = new Set(
    Array.isArray(entries) ? entries.map((entry) => property(entry, 'name')) : []
  )
  if (Array.isArray(labels) && labels.some((label) => !applied.has(label))) {
    return `${url}\nGitHub created the issue but did not apply every requested label. Check the labels and the account’s permissions on the created issue.\n`
  }
  return undefined
}
