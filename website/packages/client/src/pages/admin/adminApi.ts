import { fetchPath } from '../../vars';

/** Call an admin endpoint (/api/serverReq/data/...); throws with the server's message on failure. */
export async function adminApi<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${fetchPath}/api/serverReq/data${path}`, {
    credentials: 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(
      (body as any)?.message || (body as any)?.error || `Request failed (${resp.status})`
    );
  }
  return body as T;
}
