/** The host's own Knotport account sign-in, which a phone runs on the host it names; spread into the
 *  execution-host routes. Signing in/out needs the same power as running commands on the host. */
export const MOBILE_KNOTPORT_ACCOUNT_RPC_METHODS = [
  'knotportAccount.selectOrg',
  'knotportAccount.signIn.cancel',
  'knotportAccount.signIn.complete',
  'knotportAccount.signIn.start',
  'knotportAccount.signIn.wait',
  'knotportAccount.signOut',
  'knotportAccount.status',
  'knotportAccount.subscribe',
  'knotportAccount.unsubscribe'
] as const
