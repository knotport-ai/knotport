import { HUB_RESULT_MAX_BYTES } from '../../shared/mcp-hub/hub-defaults'
import type { HubToolResult } from '../../shared/mcp-hub/hub-tool-result'
import {
  redactCredentials,
  redactCredentialTokens
} from '../../shared/security/credential-redaction'

function cutToBytes(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, 'utf8')
  // A cut inside a character decodes to a replacement mark, which says nothing to a reader.
  return bytes
    .subarray(0, maxBytes)
    .toString('utf8')
    .replace(/\uFFFD+$/u, '')
}

/** What leaves the host for a client: no credential fields, no token shapes, and a bounded size. */
export function hubToolAnswer(
  value: unknown,
  options: { note?: string; maxBytes?: number } = {}
): HubToolResult {
  const maxBytes = options.maxBytes ?? HUB_RESULT_MAX_BYTES
  const shown = redactCredentials(JSON.parse(JSON.stringify(value ?? null)))
  const text = JSON.stringify(shown)
  const note = options.note ? [{ type: 'text' as const, text: options.note }] : []
  const size = Buffer.byteLength(text, 'utf8')
  if (size > maxBytes) {
    return {
      content: [
        ...note,
        { type: 'text', text: cutToBytes(text, maxBytes) },
        {
          type: 'text',
          text: `Knotport cut this answer at ${maxBytes} of ${size} bytes. Ask for less, or for the next page.`
        }
      ]
    }
  }
  const structured =
    shown !== null && typeof shown === 'object' && !Array.isArray(shown)
      ? Object.fromEntries(Object.entries(shown))
      : { result: shown }
  return { content: [...note, { type: 'text', text }], structuredContent: structured }
}

/** A refusal or failure as the model reads it; errors carry tokens as easily as results do. */
export function hubToolError(message: string): HubToolResult {
  return {
    content: [
      { type: 'text', text: cutToBytes(redactCredentialTokens(message), HUB_RESULT_MAX_BYTES) }
    ],
    isError: true
  }
}
