/**
 * Which web addresses may call the API (and open live-update sockets) from a browser.
 *
 * Allowed: every address in CORS_ORIGIN (comma-separated) and CLIENT_URL.
 * Outside production the usual local client addresses are allowed as well: the
 * Vite dev server (5173) and `vite preview` (4173), on localhost and 127.0.0.1.
 * A page on any other address gets no response it can read, which the client
 * reports as "can't reach the server".
 */
const LOCAL_DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'];

const clean = (url) => String(url || '').trim().replace(/\/+$/, '');

export function allowedOrigins(env = process.env) {
  const list = [...String(env.CORS_ORIGIN || '').split(','), env.CLIENT_URL || 'http://localhost:5173'].map(clean).filter(Boolean);
  if (env.NODE_ENV !== 'production') list.push(...LOCAL_DEV_ORIGINS);
  return [...new Set(list)];
}

/** Options for the `cors` middleware and for Socket.io. */
export function corsOptions(env = process.env) {
  const allowed = new Set(allowedOrigins(env));
  return {
    // Requests without an Origin (curl, server-to-server, same-origin) are not CORS requests
    origin: (origin, callback) => callback(null, !origin || allowed.has(clean(origin))),
    credentials: true,
  };
}
