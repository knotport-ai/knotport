import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getSecretStore, type SecretStore } from '../../../shared/secure-storage/secret-store'
import { GatewayAccountCredentialSchema } from '../../../shared/gateway/gateway-account-v1'
import { GatewayPeerPinSchema } from '../../../shared/gateway/gateway-cloud-v1'
import { writeAtomicSecureJsonAsync } from '../../knotport-profiles/cloud-session/saved-knotport-accounts-files'

const stateSchema = lazyZodSchema(() =>
  GatewayAccountCredentialSchema.extend({
    accountId: z.string().min(1).max(512),
    role: z.enum(['mac', 'cloud']),
    pin: GatewayPeerPinSchema.nullable(),
    revoked: z.boolean().optional()
  })
)
export type GatewayCloudState = Readonly<z.infer<typeof stateSchema>>

export type GatewayCloudStateStore = {
  read: () => Promise<GatewayCloudState | null>
  write: (state: GatewayCloudState) => Promise<void>
}

export class SealedGatewayCloudState implements GatewayCloudStateStore {
  constructor(
    private readonly filename: string,
    private readonly secrets: () => SecretStore = getSecretStore
  ) {}

  async read(): Promise<GatewayCloudState | null> {
    let raw: string
    try {
      raw = await readFile(this.filename, 'utf8')
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return null
      }
      throw error
    }
    const encoded = z.base64().parse(JSON.parse(raw))
    return stateSchema.parse(
      JSON.parse(this.secrets().decryptString(Buffer.from(encoded, 'base64')))
    )
  }

  async write(state: GatewayCloudState): Promise<void> {
    const store = this.secrets()
    if (!store.isEncryptionAvailable() || store.describeSealing?.().kind === 'none') {
      throw new Error('Protected storage is unavailable for the gateway credential.')
    }
    const text = JSON.stringify(stateSchema.parse(state))
    const sealed = await (store.encryptStringAsync?.(text) ?? store.encryptString(text))
    await writeAtomicSecureJsonAsync(this.filename, sealed.toString('base64'))
  }
}
