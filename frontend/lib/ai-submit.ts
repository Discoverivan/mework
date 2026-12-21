import type { KeyboardEvent } from "react";

const mac = typeof navigator !== "undefined" && /\bMacintosh\b/.test(navigator.userAgent);
export const aiSubmitShortcut = mac ? "\u2318+Enter" : "Ctrl+Enter";
export const aiSubmitKeys = mac ? "Meta+Enter" : "Control+Enter";

export function handleAiSubmit(event: KeyboardEvent<HTMLTextAreaElement>, disabled: boolean, submit: () => void) {
  if (event.defaultPrevented || event.key !== "Enter" || event.nativeEvent.isComposing || event.shiftKey || event.altKey) return;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (!disabled && !event.repeat) submit();
}
