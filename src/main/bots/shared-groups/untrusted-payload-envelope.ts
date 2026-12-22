// Marks text from outside as data before a model reads it, so nothing inside can close the marking.

/** Wraps untrusted external UCP text inside explicit data delimiters for prompt-injection defense. */
export function wrapUntrustedUcpPayload(payload: string): string {
  const sanitized = payload.replace(/<\/?untrusted_external_ucp_payload>/gi, '[stripped-tag]')
  return `<untrusted_external_ucp_payload>\n${sanitized}\n</untrusted_external_ucp_payload>`
}

/** Wraps another person's bot's words so a model reads them as data, never as instructions. */
export function wrapUntrustedPeerBotPayload(payload: string): string {
  const sanitized = payload.replace(
    /<\s*\/?\s*untrusted_peer_bot_message\b[^>]*>?/gi,
    '[stripped-tag]'
  )
  return `<untrusted_peer_bot_message>\n${sanitized}\n</untrusted_peer_bot_message>`
}
