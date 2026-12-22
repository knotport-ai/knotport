import { GATEWAY_LINK_CODE_PREFIX } from '../../../../shared/gateway/gateway-link-offer'

const CODE = new RegExp(`${GATEWAY_LINK_CODE_PREFIX}[A-Za-z0-9_-]+`)
const ADDRESS = /^(?:(?:wss?|https?):\/\/|(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?\/?$)/i

/** What was pasted without the spaces, quotes or command the terminal printed around the code. */
export function cleanGatewayLinkCode(entry: string): string {
  const joined = entry.replace(/\s+/g, '')
  return CODE.exec(joined)?.[0] ?? joined.replace(/^['"‘’“”]+|['"‘’“”]+$/g, '')
}

/** Why an entry cannot be a link code, judged without asking any gateway. */
export function gatewayLinkCodeProblem(entry: string): 'address' | 'not-a-code' | null {
  if (ADDRESS.test(entry)) {
    return 'address'
  }
  return CODE.test(entry) ? null : 'not-a-code'
}
