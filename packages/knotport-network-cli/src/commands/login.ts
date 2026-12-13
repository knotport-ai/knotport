import os from 'node:os'
import { getStringFlag, type ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { resolveServerUrl, saveCredentials } from '../config.js'
import type { CommandContext } from './context.js'

const DEFAULT_SCOPES = ['network:read', 'network:publish', 'network:negotiate']

function parseScopes(raw?: string): string[] {
  if (!raw) {
    return [...DEFAULT_SCOPES]
  }
  const scopes = raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  return scopes.length > 0 ? scopes : [...DEFAULT_SCOPES]
}

export async function runLoginCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const serverUrl = resolveServerUrl(
    getStringFlag(args.flags, 'server') ?? ctx.serverUrl,
    null,
    ctx.configOptions
  )
  const directToken = getStringFlag(args.flags, 'token')

  if (directToken) {
    if (!directToken.startsWith('knp_') && !directToken.startsWith('knotport_cs_')) {
      ctx.stderr(
        'Warning: token does not start with knp_ (Personal Access Token prefix). Saving anyway.'
      )
    }
    const savedPath = saveCredentials(
      {
        token: directToken,
        serverUrl,
        tokenPrefix: directToken.slice(0, 12)
      },
      ctx.configOptions
    )
    if (ctx.json) {
      ctx.stdout(
        JSON.stringify({
          authenticated: true,
          mode: 'token',
          server_url: serverUrl,
          token_prefix: directToken.slice(0, 12),
          credentials_path: savedPath
        })
      )
    } else {
      ctx.stdout(`Saved credentials to ${savedPath} (permissions: 0600).`)
      ctx.stdout(`Server: ${serverUrl}`)
    }
    return 0
  }

  const scopes = parseScopes(getStringFlag(args.flags, 'scopes', 'scope'))
  const deviceName =
    getStringFlag(args.flags, 'device-name') ?? `${os.hostname()} (${process.platform})`

  const client = new NetworkClient({
    serverUrl,
    fetchImpl: ctx.fetchImpl
  })

  const device = await client.startDeviceAuth({
    scopes,
    deviceName
  })

  const verificationUrl = device.verification_uri_complete || device.verification_uri

  if (!ctx.json) {
    ctx.stdout('Open this URL in your browser to authorize Knotport Network CLI:')
    ctx.stdout(`  ${verificationUrl}`)
    ctx.stdout(`Enter code: ${device.user_code}`)
    ctx.stdout(`Requested scopes: ${scopes.join(', ')}`)
    ctx.stdout('Waiting for approval...')
  } else {
    ctx.stderr(
      JSON.stringify({
        event: 'device_authorization_required',
        user_code: device.user_code,
        verification_uri: device.verification_uri,
        verification_uri_complete: verificationUrl,
        expires_in: device.expires_in
      })
    )
  }

  let intervalSec = Math.max(1, device.interval || 5)
  const deadlineMs = Date.now() + Math.max(30, device.expires_in || 600) * 1000

  while (Date.now() < deadlineMs) {
    await ctx.sleep(intervalSec * 1000)
    const poll = await client.pollDeviceToken(device.device_code)

    if (poll.status === 'authorization_pending') {
      continue
    }
    if (poll.status === 'slow_down') {
      intervalSec += 5
      continue
    }
    if (poll.status === 'access_denied') {
      ctx.stderr('Authorization was denied by the user.')
      return 1
    }
    if (poll.status === 'expired_token') {
      ctx.stderr('Device code expired before approval. Run login again.')
      return 1
    }
    if (poll.status === 'invalid_grant') {
      ctx.stderr(poll.description || 'Device authorization is no longer valid.')
      return 1
    }

    const issued = poll.token
    const issuedScopes =
      issued.scopes ?? (issued.scope ? issued.scope.split(/\s+/).filter(Boolean) : scopes)

    const savedPath = saveCredentials(
      {
        token: issued.access_token,
        serverUrl,
        tokenId: issued.token_id,
        tokenPrefix: issued.token_prefix ?? issued.access_token.slice(0, 12),
        accountId: issued.account_id,
        scopes: issuedScopes,
        expiresAt: issued.expires_at
      },
      ctx.configOptions
    )

    if (ctx.json) {
      ctx.stdout(
        JSON.stringify({
          authenticated: true,
          mode: 'device_flow',
          server_url: serverUrl,
          account_id: issued.account_id,
          token_id: issued.token_id,
          token_prefix: issued.token_prefix ?? issued.access_token.slice(0, 12),
          scopes: issuedScopes,
          expires_at: issued.expires_at,
          credentials_path: savedPath
        })
      )
    } else {
      ctx.stdout('Signed in to Knotport Network.')
      if (issued.account_id) {
        ctx.stdout(`Account: ${issued.account_id}`)
      }
      ctx.stdout(
        `Token: ${issued.token_prefix ?? issued.access_token.slice(0, 12)}... (saved to ${savedPath})`
      )
      if (issued.expires_at) {
        ctx.stdout(`Expires: ${issued.expires_at}`)
      }
    }
    return 0
  }

  ctx.stderr('Timed out waiting for device approval. Run login again.')
  return 1
}
