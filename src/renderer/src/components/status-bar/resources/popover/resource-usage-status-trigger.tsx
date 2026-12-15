export function focusResourceManagerTrigger(): void {
  document.querySelector<HTMLElement>('[data-resource-manager-trigger]')?.focus()
}
