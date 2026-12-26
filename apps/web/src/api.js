// VITE_API_URL is set on Vercel to the Railway API URL.
// Locally it falls back to the API dev server.
const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '');

let token = localStorage.getItem('crm_token') || null;
export const setToken = (t) => {
  token = t;
  if (t) localStorage.setItem('crm_token', t);
  else localStorage.removeItem('crm_token');
};
export const getToken = () => token;

export async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the API at ${API_URL}. Is it running?`);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const wsPath = (workspaceId, rest) => `/api/workspaces/${workspaceId}${rest}`;
