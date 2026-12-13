// Host-advertised: knotportAccount.* lets a client sign this host's Knotport account in and out.
export const KNOTPORT_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY =
  'knotport-account.server-sign-in.v1' as const

// Host-advertised: `knotportAccount.signIn.start` takes `approveInBrowser`, so nothing is pasted back.
export const KNOTPORT_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY =
  'knotport-account.server-sign-in.approve-in-browser.v1' as const
