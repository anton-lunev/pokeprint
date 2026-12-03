import { desktop } from '@/shared/desktop';

/** True when the user is probably not looking at the app. */
function inBackground(): boolean {
  return document.hidden || !document.hasFocus();
}

/**
 * A system notification for something the user should know about while away from the app (a print
 * finished, the printer ran out of paper). In the browser it is only shown once notifications were allowed.
 */
export function notify(title: string, body?: string): void {
  if (!inBackground()) return;
  if (desktop) {
    void desktop.notify(title, body);
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(title, { body });
  }
}
