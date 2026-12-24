export function focusResourceManagerTrigger(): void {
  document.querySelector<HTMLElement>('[data-control-center-trigger]')?.focus()
}
