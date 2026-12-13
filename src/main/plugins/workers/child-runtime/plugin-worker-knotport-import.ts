// No `node:module` import here: `knotport plugin test` loads this on Node 20.6, which has no registerHooks.

export const isKnotportSpecifier = (specifier: string): boolean =>
  specifier === 'knotport' || specifier.startsWith('knotport/')

/** Why a worker cannot import `knotport` at run time; `knotport plugin test` says the same. */
export function pluginWorkerKnotportImportMessage(specifier: string): string {
  return `cannot import "${specifier}" at run time: it only provides types. Write \`import type { KnotportWorkerApi } from 'knotport/worker'\` and use the \`knotport\` object passed to activate(knotport).`
}
