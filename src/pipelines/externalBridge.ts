const CONTROL_PLANE_URL = process.env.REACT_APP_PIPELINE_API_URL || '';

export function syncToExternalControlPlane(path: string, body: Record<string, unknown>): void {
  if (!CONTROL_PLANE_URL || typeof fetch !== 'function') {
    return;
  }
  fetch(`${CONTROL_PLANE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {
    // Offline/GitHub Pages mode relies on local Dexie IndexedDB
  });
}
