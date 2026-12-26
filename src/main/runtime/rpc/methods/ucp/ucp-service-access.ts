import { resolveUcpService } from '../../../../ucp/ucp-service-slot'
import type { UcpService } from '../../../../ucp/ucp-service'

export async function ucpService(): Promise<UcpService> {
  const installed = await resolveUcpService()
  if (!installed) {
    throw new Error('Knotport Network service is not available on this host.')
  }
  return installed
}
