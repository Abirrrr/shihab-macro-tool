const TOAST_HOST_ID = 'shihab-macro-tool-toast-host';

export type DeliveryToastTone = 'success' | 'info' | 'error';

let hideTimer: ReturnType<typeof setTimeout> | null = null;

export function showDeliveryToast(
  doc: Document,
  message: string,
  tone: DeliveryToastTone = 'success',
): void {
  const mountTarget = doc.body ?? doc.documentElement;
  if (mountTarget === null) return;

  let host = doc.getElementById(TOAST_HOST_ID);
  let shadow: ShadowRoot | null = host?.shadowRoot ?? null;

  if (host === null) {
    host = doc.createElement('div');
    host.id = TOAST_HOST_ID;
    host.style.position = 'fixed';
    host.style.right = '16px';
    host.style.bottom = '16px';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';
    if (typeof host.attachShadow === 'function') {
      shadow = host.attachShadow({ mode: 'open' });
    }
    mountTarget.appendChild(host);
  }

  const borderColor =
    tone === 'success' ? '#10b981' : tone === 'error' ? '#f43f5e' : '#6366f1';

  const container: ParentNode = shadow ?? host;
  while (container.firstChild !== null) {
    container.removeChild(container.firstChild);
  }

  const pill = doc.createElement('div');
  pill.setAttribute('role', 'status');
  pill.setAttribute('aria-live', 'polite');
  pill.textContent = message;
  pill.style.cssText = [
    'font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    'font-size: 12px',
    'font-weight: 500',
    'line-height: 1.4',
    'color: #f8fafc',
    'background: rgba(15, 23, 42, 0.94)',
    `border: 1px solid ${borderColor}`,
    'border-radius: 8px',
    'padding: 8px 12px',
    'box-shadow: 0 10px 25px rgba(2, 6, 23, 0.45)',
    'max-width: 320px',
    'pointer-events: none',
  ].join(';');

  container.appendChild(pill);

  if (hideTimer !== null) {
    clearTimeout(hideTimer);
  }
  hideTimer = setTimeout(() => {
    const activeHost = doc.getElementById(TOAST_HOST_ID);
    activeHost?.remove();
    hideTimer = null;
  }, 2400);
}
