// Keep the startup account hook independent of the lazy speech graph.
let reset: (() => Promise<void>) | undefined
let generation = 0
export function listeningGeneration(): number {
  return generation
}
export function onListeningAccountChange(handler: () => Promise<void>): void {
  reset = handler
}
export async function resetListeningAccount(): Promise<void> {
  generation++
  await reset?.()
}
