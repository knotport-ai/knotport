import { NetworkClient } from '../client.js'
import { loadAuth, resolveServerUrl } from '../config.js'
import { NetworkApiError, type AttestationRecord } from '../types.js'
import type { CommandContext } from './context.js'

export async function runWhoamiCommand(ctx: CommandContext): Promise<number> {
  const auth = loadAuth(ctx.serverUrl, ctx.configOptions)
  if (!auth) {
    const serverUrl = resolveServerUrl(ctx.serverUrl, null, ctx.configOptions)
    if (ctx.json) {
      ctx.stdout(
        JSON.stringify({
          authenticated: false,
          server_url: serverUrl
        })
      )
    } else {
      ctx.stdout('Not signed in.')
      ctx.stdout(`Server: ${serverUrl}`)
      ctx.stdout('Run `knotport-network login` to authenticate.')
    }
    return 1
  }

  let attestation: AttestationRecord | null = null
  let tokenValid = true
  let validationNote: string | undefined

  const client = new NetworkClient({
    serverUrl: auth.serverUrl,
    token: auth.token,
    fetchImpl: ctx.fetchImpl
  })

  try {
    attestation = await client.getAttestation()
  } catch (err) {
    if (err instanceof NetworkApiError && err.status === 401) {
      tokenValid = false
      validationNote = err.message
    } else if (err instanceof NetworkApiError && err.code === 'INSUFFICIENT_SCOPE') {
      validationNote = 'Token lacks network:read scope; attestation status unchecked.'
    } else {
      validationNote =
        err instanceof Error
          ? `Could not reach server to verify attestation: ${err.message}`
          : 'Could not verify attestation status.'
    }
  }

  if (ctx.json) {
    ctx.stdout(
      JSON.stringify({
        authenticated: tokenValid,
        source: auth.source,
        server_url: auth.serverUrl,
        account_id: auth.accountId ?? attestation?.account_id ?? null,
        token_id: auth.tokenId ?? null,
        token_prefix: auth.tokenPrefix ?? null,
        scopes: auth.scopes ?? null,
        expires_at: auth.expiresAt ?? null,
        attestation,
        note: validationNote
      })
    )
  } else {
    ctx.stdout(
      tokenValid ? 'Signed in to Knotport Network.' : 'Stored token is invalid or expired.'
    )
    ctx.stdout(`Server: ${auth.serverUrl}`)
    ctx.stdout(`Source: ${auth.source}`)
    if (auth.accountId ?? attestation?.account_id) {
      ctx.stdout(`Account: ${auth.accountId ?? attestation?.account_id}`)
    }
    if (auth.tokenPrefix) {
      ctx.stdout(`Token prefix: ${auth.tokenPrefix}`)
    }
    if (auth.scopes && auth.scopes.length > 0) {
      ctx.stdout(`Scopes: ${auth.scopes.join(', ')}`)
    }
    if (auth.expiresAt) {
      ctx.stdout(`Expires: ${auth.expiresAt}`)
    }
    if (attestation) {
      ctx.stdout(
        `Publisher attestation: accepted (${attestation.terms_version} at ${attestation.attested_at})`
      )
    } else if (tokenValid && !validationNote) {
      ctx.stdout('Publisher attestation: not yet recorded')
    }
    if (validationNote) {
      ctx.stderr(validationNote)
    }
  }

  return tokenValid ? 0 : 1
}
