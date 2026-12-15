import { getAccessToken, getUserID } from "zmp-sdk";

export const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";
/** Local browser testing only: send X-Dev-User instead of a Zalo token (server must run with AUTH_DEV=1). */
const DEV_USER = import.meta.env.VITE_DEV_USER as string | undefined;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

let tokenPromise: Promise<string> | null = null;
function token() {
  tokenPromise ??= getAccessToken().catch((e) => {
    tokenPromise = null;
    throw e;
  });
  return tokenPromise;
}

let userIdPromise: Promise<string> | null = null;
/** Per-app Zalo user ID. The server needs it because Zalo hides the ID from non-Vietnam server IPs. */
function zaloUserId() {
  userIdPromise ??= getUserID().catch(() => {
    userIdPromise = null;
    return "";
  });
  return userIdPromise;
}

async function authHeaders(): Promise<Record<string, string>> {
  if (DEV_USER) {
    const devUser = localStorage.getItem("devUser") || DEV_USER;
    return { "X-Dev-User": devUser, "X-Dev-Name": devUser };
  }
  const [t, id] = await Promise.all([token(), zaloUserId()]);
  return { Authorization: `Bearer ${t}`, ...(id ? { "X-Zalo-User-Id": id } : {}) };
}

export async function api<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  if (!BASE) throw new ApiError(0, "no_api_url", "Chưa cấu hình VITE_API_URL");
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { ...(await authHeaders()), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "network", "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried && !DEV_USER) {
    tokenPromise = null; // token may have expired – fetch a fresh one once
    return api<T>(method, path, body, true);
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? `Lỗi ${res.status}`);
  }
  return data as T;
}

/** Absolute URL for a server path like /files/... (signed image / ZIP links). */
export const fileUrl = (path: string) => `${BASE}${path}`;

/** multipart/form-data POST (voucher upload). */
export async function postForm<T>(path: string, form: FormData, retried = false): Promise<T> {
  if (!BASE) throw new ApiError(0, "no_api_url", "Chưa cấu hình VITE_API_URL");
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: "POST", headers: await authHeaders(), body: form });
  } catch {
    throw new ApiError(0, "network", "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried && !DEV_USER) {
    tokenPromise = null;
    return postForm<T>(path, form, true);
  }
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? `Lỗi ${res.status}`);
  return data as T;
}

export const get = <T>(path: string) => api<T>("GET", path);
export const put = <T>(path: string, body: unknown) => api<T>("PUT", path, body);
export const post = <T>(path: string, body: unknown) => api<T>("POST", path, body);
export const patch = <T>(path: string, body: unknown) => api<T>("PATCH", path, body);
export const del = <T>(path: string) => api<T>("DELETE", path);
