const retained = new Map<string, number>()

export function retainNativeChatAttachmentPreview(url: string): void {
  if (url.startsWith('blob:')) {
    retained.set(url, (retained.get(url) ?? 0) + 1)
  }
}

export function releaseNativeChatAttachmentPreview(url: string | undefined): void {
  if (!url?.startsWith('blob:')) {
    return
  }
  const count = retained.get(url) ?? 0
  if (count > 1) {
    retained.set(url, count - 1)
  } else {
    retained.delete(url)
    URL.revokeObjectURL(url)
  }
}
