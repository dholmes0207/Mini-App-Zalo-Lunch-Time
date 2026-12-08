import { hmacHex } from "./crypto.js";

/**
 * zaloId = null with geoRestricted = true means: Zalo accepted the token (valid session +
 * appsecret_proof) but refused to reveal the user ID because our server IP is outside
 * Vietnam (Graph error -501). Invalid tokens fail earlier with other errors (e.g. 452).
 */
export type VerifyToken = (accessToken: string) => Promise<{ zaloId: string | null; geoRestricted?: boolean }>;

/**
 * Verifies a Zalo Mini App access token (from zmp-sdk getAccessToken) by asking the
 * Zalo Graph API who it belongs to. Since 01/01/2024 Zalo requires `appsecret_proof`
 * = HMAC-SHA256(accessToken, appSecret). Results are cached briefly.
 */
export function createZaloVerifier(opts: { appSecret: string; ttlMs?: number; fetchFn?: typeof fetch }): VerifyToken {
  const ttl = opts.ttlMs ?? 10 * 60 * 1000;
  const fetchFn = opts.fetchFn ?? fetch;
  const cache = new Map<string, { zaloId: string | null; exp: number }>();
  const remember = (token: string, zaloId: string | null) => {
    cache.set(token, { zaloId, exp: Date.now() + ttl });
    if (cache.size > 1000) cache.delete(cache.keys().next().value!);
  };

  return async (accessToken) => {
    const hit = cache.get(accessToken);
    if (hit && hit.exp > Date.now()) return hit.zaloId ? { zaloId: hit.zaloId } : { zaloId: null, geoRestricted: true };

    const proof = await hmacHex(opts.appSecret, accessToken);
    const res = await fetchFn("https://graph.zalo.me/v2.0/me?fields=id", {
      headers: { access_token: accessToken, appsecret_proof: proof },
    });
    const text = await res.text();
    let body: { id?: string | number; error?: number; message?: string } = {};
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`Zalo Graph HTTP ${res.status}, non-JSON response: ${text.slice(0, 120)}`);
    }
    if (body.error === -501 && /not inside Vietnam/i.test(body.message ?? "")) {
      remember(accessToken, null);
      return { zaloId: null, geoRestricted: true };
    }
    if (!res.ok || (body.error && body.error !== 0) || !body.id) {
      throw new Error(`Zalo token rejected: HTTP ${res.status} error=${body.error ?? "-"} ${body.message ?? ""}`.trim());
    }
    const zaloId = String(body.id);
    remember(accessToken, zaloId);
    return { zaloId };
  };
}
