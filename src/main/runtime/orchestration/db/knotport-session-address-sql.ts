import { KNOTPORT_SESSION_ADDRESS_PREFIX } from '../../../../shared/agent-session/identity/knotport-session-address-prefix'

/** Format bare ids as session addresses (NULL stays NULL); never strip addresses and risk matching handles or Runs. */
export function knotportSessionAddressSql(knotportSessionIdSql: string): string {
  return `('${KNOTPORT_SESSION_ADDRESS_PREFIX}' || ${knotportSessionIdSql})`
}

/** The bare id a session address names, NULL for anything else; comparing ids lets the id index serve. */
export function knotportSessionIdOfAddressSql(addressSql: string): string {
  return `(CASE WHEN substr(${addressSql}, 1, ${KNOTPORT_SESSION_ADDRESS_PREFIX.length}) = '${KNOTPORT_SESSION_ADDRESS_PREFIX}'
    THEN substr(${addressSql}, ${KNOTPORT_SESSION_ADDRESS_PREFIX.length + 1}) END)`
}
