// What a terms or grant failure says to the window, the CLI and an agent. Each refusal keeps the
// server's reason, so "revoked", "quota" or "stale version" reads as such instead of a bare code.
import { TermsError } from '../../../../../shared/network/network-terms'
import { ArtifactBlobMismatchError } from '../../../../ucp/network-artifact-client'
import { NetworkTermsUnavailableError } from '../../../../ucp/network-cloud-request'
import { GrantAccessStoppedError } from '../../../../ucp/network-grant-runtime'
import {
  NegotiationChangedError,
  TermsDigestMismatchError
} from '../../../../ucp/network-negotiation-service'
import { ResourceSandboxError } from '../../../../ucp/resource-data-sandbox-proxy'
import { UcpCloudRequestError } from '../../../../ucp/ucp-cloud-client'
import { MandateDeviceUnavailableError } from '../../../../ucp/ucp-mandate-signer'
import { InvalidArgumentError } from '../../core'

const STATUS_HINTS: Readonly<Record<number, string>> = {
  403: 'Not allowed (403): the grant is revoked or paused, or this account may not do this.',
  409: 'The negotiation changed (409); read it again and retry.',
  422: 'The server refused these terms (422).',
  429: 'Too many requests or no quota left (429).'
}

export function networkTermsError(error: unknown): unknown {
  if (
    error instanceof TermsError ||
    error instanceof TermsDigestMismatchError ||
    error instanceof NegotiationChangedError ||
    error instanceof MandateDeviceUnavailableError ||
    error instanceof GrantAccessStoppedError ||
    error instanceof NetworkTermsUnavailableError ||
    error instanceof ResourceSandboxError ||
    error instanceof ArtifactBlobMismatchError
  ) {
    return new InvalidArgumentError(error.message)
  }
  if (error instanceof UcpCloudRequestError && STATUS_HINTS[error.statusCode]) {
    const detail = [error.errorCode, error.serverMessage].filter(Boolean).join(': ')
    return new InvalidArgumentError(
      detail ? `${STATUS_HINTS[error.statusCode]} ${detail}` : STATUS_HINTS[error.statusCode]
    )
  }
  return error
}

export async function withTermsErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw networkTermsError(error)
  }
}
