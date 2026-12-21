// Uploads whose chat is remembered until a message claims them; the oldest go first past this.
const UPLOADED_FOR_KEPT = 256

/** The chat each upload this launch was made for, newest kept. */
export class AttachmentUploaderChats {
  private readonly byUpload = new Map<string, { sessionId: string; name: string }>()

  remember(uploadId: string, sessionId: string, name: string): void {
    this.byUpload.set(uploadId, { sessionId, name })
    for (const oldest of this.byUpload.keys()) {
      if (this.byUpload.size <= UPLOADED_FOR_KEPT) {
        break
      }
      this.byUpload.delete(oldest)
    }
  }

  chatOf(uploadId: string): string | undefined {
    return this.byUpload.get(uploadId)?.sessionId
  }

  matches(uploadId: string, name: string, sessionId: string): boolean {
    const upload = this.byUpload.get(uploadId)
    return upload?.sessionId === sessionId && upload.name === name
  }
}
