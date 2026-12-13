/** Set by `knotport serve` on its knotportd child: '1' when a service manager supervises it, '' otherwise. */
export const KNOTPORT_SERVE_SUPERVISED_ENV = 'KNOTPORT_SERVE_SUPERVISED'

/** EX_TEMPFAIL: a supervised knotportd had no terminal daemon, so its terminals would die on restart. */
export const KNOTPORTD_EXIT_TERMINALS_NOT_DURABLE = 75
