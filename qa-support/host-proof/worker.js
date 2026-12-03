// Throwaway host proof for the sign-in build. No dependencies, secrets, database or storage.
// GET / answers with JSON; anything else is 404.
const HEADER_NAMES = ['cf-connecting-ip', 'x-forwarded-for', 'x-real-ip'];
const COOKIE = '__Host-mt_probe';
const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method !== 'GET' || url.pathname !== '/') {
      return new Response('{"error":"not_found"}', { status: 404, headers: HEADERS });
    }

    let fetchStatus;
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
      });
      fetchStatus = res.status;
    } catch (err) {
      fetchStatus = (err && err.name) || 'Error';
    }

    const cookieEchoed = /(?:^|;\s*)__Host-mt_probe=1(?:;|$)/.test(req.headers.get('cookie') || '');
    const clientAddressHeaders = HEADER_NAMES.filter((n) => req.headers.has(n));

    const headers = new Headers(HEADERS);
    headers.append('set-cookie', `${COOKIE}=1; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`);
    return new Response(
      JSON.stringify({
        fetchStatus,
        waitUntil: typeof ctx?.waitUntil === 'function',
        cookieEchoed,
        clientAddressHeaders,
      }),
      { status: 200, headers },
    );
  },
};
