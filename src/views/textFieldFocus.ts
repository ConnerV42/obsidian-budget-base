const NOT_TEXT_INPUT_TYPES = new Set(['button', 'checkbox', 'color', 'radio', 'range', 'reset', 'submit']);

/** True when the focused element takes typed text and so has its own undo. */
export function isTypingInTextField(element: Element | null): boolean {
  if (!element) return false;
  if (element.tagName === 'INPUT') {
    return !NOT_TEXT_INPUT_TYPES.has((element as HTMLInputElement).type);
  }
  return element.tagName === 'TEXTAREA' || (element as HTMLElement).isContentEditable === true;
}
