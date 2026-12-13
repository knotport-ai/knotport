/** Managed launches alone enable idle exit and name the activation fence that keeps updates/rollbacks alive.
 * Dependency-free so the knotportd launcher can read it. */
export const KNOTPORTD_MANAGED_ACTIVATION_ROOT_ENV = 'KNOTPORT_KNOTPORTD_MANAGED_ACTIVATION_ROOT'

/** Host login env naming a machine's own managed-server data on a shared home; clones copy /etc/machine-id. */
export const KNOTPORT_MACHINE_NAME_ENV = 'KNOTPORT_MACHINE_NAME'
