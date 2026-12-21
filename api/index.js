import worker from '../src/index.js';

const MAX_BODY_BYTES = 262144;

function makeContext() {
  const reqCtx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  return {
    waitUntil(promise) {
      const safe = Promise.resolve(promise).catch(() => {});
      if (reqCtx && typeof reqCtx.waitUntil === 'function') {
        reqCtx.waitUntil(safe);
      }
    },
  };
}

function payloadTooLarge() {
  return new Response(JSON.stringify({ ok: false, error: 'Payload too large' }), {
    status: 413,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function readBoundedBuffer(request) {
  const clHeader = request.headers.get('content-length');
  if (clHeader !== null && clHeader.trim() !== '') {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return null;
    }
  }
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > MAX_BODY_BYTES) {
    return null;
  }
  return buffer;
}

async function forward(request) {
  const url = new URL(request.url);
  const route = url.searchParams.get('__sw_route');
  if (route) {
    url.pathname = route.startsWith('/') ? route : `/${route}`;
    url.searchParams.delete('__sw_route');
  }

  const init = {
    method: request.method,
    headers: new Headers(request.headers),
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const body = await readBoundedBuffer(request);
    if (body === null) {
      return payloadTooLarge();
    }
    init.body = body;
  }

  const forwarded = new Request(url.toString(), init);
  return worker.fetch(forwarded, process.env, makeContext());
}

export async function GET(request) {
  return forward(request);
}

export async function HEAD(request) {
  return forward(request);
}

export async function POST(request) {
  return forward(request);
}
