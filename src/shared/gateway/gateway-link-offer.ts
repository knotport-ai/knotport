// What a link code looks like and how to make one, without the schemas that decode it.
export const GATEWAY_LINK_CODE_PREFIX = 'knotport-gateway-link:'
export const GATEWAY_LINK_OFFER_LIFETIME_MS = 10 * 60_000
/** Run on the server that carries the gateway; the address phones reach it at comes after it. */
export const GATEWAY_LINK_OFFER_COMMAND = 'knotport pair gateway --offer --address'
