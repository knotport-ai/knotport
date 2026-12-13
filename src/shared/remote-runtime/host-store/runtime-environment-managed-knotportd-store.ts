import type * as core from './runtime-environment-managed-knotportd-operations'
import { submitEnvironmentStoreCommand } from './runtime-environment-store-worker-client'

export async function addManagedKnotportdEnvironment(
  ...args: Parameters<typeof core.addManagedKnotportdEnvironment>
): Promise<ReturnType<typeof core.addManagedKnotportdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'addManagedKnotportdEnvironment',
    args
  })
  if (reply.operation !== 'addManagedKnotportdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function removeManagedKnotportdEnvironment(
  ...args: Parameters<typeof core.removeManagedKnotportdEnvironment>
): Promise<ReturnType<typeof core.removeManagedKnotportdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'removeManagedKnotportdEnvironment',
    args
  })
  if (reply.operation !== 'removeManagedKnotportdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function refreshManagedKnotportdPairing(
  ...args: Parameters<typeof core.refreshManagedKnotportdPairing>
): Promise<ReturnType<typeof core.refreshManagedKnotportdPairing>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'refreshManagedKnotportdPairing',
    args
  })
  if (reply.operation !== 'refreshManagedKnotportdPairing') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function moveManagedKnotportdLocalPort(
  ...args: Parameters<typeof core.moveManagedKnotportdLocalPort>
): Promise<ReturnType<typeof core.moveManagedKnotportdLocalPort>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'moveManagedKnotportdLocalPort',
    args
  })
  if (reply.operation !== 'moveManagedKnotportdLocalPort') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function recordManagedKnotportdMigration(
  ...args: Parameters<typeof core.recordManagedKnotportdMigration>
): Promise<ReturnType<typeof core.recordManagedKnotportdMigration>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'recordManagedKnotportdMigration',
    args
  })
  if (reply.operation !== 'recordManagedKnotportdMigration') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}
