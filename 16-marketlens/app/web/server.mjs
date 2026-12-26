// Runs Next with one change: X-Forwarded-For is overwritten with the real client address before
// /api is proxied to FastAPI. Next's own rewrite proxy passes a client-sent X-Forwarded-For through
// untouched, so the API's login throttle could be dodged by sending a made-up one.
// Usage: node server.mjs [--dev] [-p 3011]
import { createServer } from "node:http";
import next from "next";

const args = process.argv.slice(2);
const dev = args.includes("--dev");
const pi = args.indexOf("-p");
const port = Number(pi >= 0 ? args[pi + 1] : process.env.PORT || 3011);
const host = process.env.HOST; // unset: all interfaces, as `next dev` / `next start` do
const hostname = host || "localhost";

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
await app.prepare();

createServer((req, res) => {
  const peer = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  delete req.headers["forwarded"];
  delete req.headers["x-real-ip"];
  req.headers["x-forwarded-for"] = peer; // the only hop the API trusts
  handle(req, res);
}).listen(port, host, () => console.log(`MarketLens web on http://${hostname}:${port}${dev ? " (dev)" : ""}`));
