/**
 * Ends typing inside `container`, which saves an edit that is still open.
 * It asks the document of the container, because the dashboard can be in a pop-out window.
 */
export function blurInside(container: HTMLElement | null) {
  const active = container?.ownerDocument.activeElement as HTMLElement | null | undefined;
  if (container && active && active !== container && container.contains(active)) active.blur();
}
