// The items a chat's running turn is surely about: the ones it added itself, and the ones whose owner
// comment it was handed. In memory only: no turn runs across a restart.
export class BotTurnItems {
  /** By chat, then by item: the turn that added it, or null for one that came with the turn itself. */
  private readonly chats = new Map<string, Map<string, string | null>>()

  add(sessionId: string, uid: string, turnItemId: string | null): void {
    const items = this.chats.get(sessionId) ?? new Map<string, string | null>()
    items.set(uid, turnItemId)
    this.chats.set(sessionId, items)
  }

  of(sessionId: string, turnItemId: string): string[] {
    return [...(this.chats.get(sessionId) ?? [])].flatMap(([uid, turn]) =>
      turn === null || turn === turnItemId ? [uid] : []
    )
  }

  ended(sessionId: string): void {
    this.chats.delete(sessionId)
  }

  clear(): void {
    this.chats.clear()
  }
}
