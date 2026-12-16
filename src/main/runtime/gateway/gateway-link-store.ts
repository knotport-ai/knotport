import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { writeAtomicSecureJsonAsync } from '../../knotport-profiles/cloud-session/saved-knotport-accounts-files'

const hash = () => z.string().regex(/^[0-9a-f]{64}$/)

const stateSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      /** Computers this cloud gateway carries phones to. Secrets are kept only as hashes. */
      relay: z.array(
        z
          .object({
            linkId: z.uuid(),
            gatewayId: z.uuid(),
            displayLabel: z.string().min(1).max(160),
            secretHash: hash(),
            tunnelToken: z.string().min(32).max(128),
            linkedAt: z.number().int().positive().safe(),
            /** Enrolled without a code on a public relay: carried, but with no rights here. */
            open: z.boolean().optional()
          })
          .strict()
      ),
      /** The cloud gateway this computer dials. */
      origin: z
        .object({
          linkId: z.uuid(),
          url: z.string().min(1).max(512),
          secret: z.string().min(32).max(128),
          relayGatewayId: z.uuid(),
          relayLabel: z.string().min(1).max(160),
          tunnelToken: z.string().min(32).max(128).nullable(),
          linkedAt: z.number().int().positive().safe(),
          open: z.boolean().optional()
        })
        .strict()
        .nullable(),
      /** The owner turned on internet access for this computer. */
      publicAccess: z.boolean().optional(),
      /** The gateway address the owner entered for internet access. */
      publicUrl: z.string().min(1).max(512).optional()
    })
    .strict()
)
export type GatewayLinkState = z.infer<typeof stateSchema>
export type GatewayLinkRelayEntry = GatewayLinkState['relay'][number]
export type GatewayLinkOriginEntry = NonNullable<GatewayLinkState['origin']>

const EMPTY: GatewayLinkState = { schemaVersion: 1, relay: [], origin: null }

export function hashGatewayLinkSecret(secret: string): string {
  return createHash('sha256').update(`knotport-gateway-link/v1\n${secret}`).digest('hex')
}

export function gatewayLinkSecretMatches(secret: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashGatewayLinkSecret(secret), 'hex')
  const expected = Buffer.from(expectedHash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Owner-only file beside the gateway's other state; the link secret is useless without the device keys. */
export class GatewayLinkStore {
  private current: GatewayLinkState | undefined
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly filename: string) {}

  async read(): Promise<GatewayLinkState> {
    if (this.current) {
      return this.current
    }
    try {
      this.current = stateSchema.parse(JSON.parse(await readFile(this.filename, 'utf8')))
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        console.warn('[gateway-link] Ignoring unreadable link state:', error)
      }
      this.current = EMPTY
    }
    return this.current
  }

  async update(change: (state: GatewayLinkState) => GatewayLinkState): Promise<GatewayLinkState> {
    const next = stateSchema.parse(change(await this.read()))
    this.current = next
    this.writing = this.writing
      .catch(() => {})
      .then(() => writeAtomicSecureJsonAsync(this.filename, next))
    await this.writing
    return next
  }
}
