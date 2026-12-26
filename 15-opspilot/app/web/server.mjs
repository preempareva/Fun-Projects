// Runs Next behind a plain Node server so X-Forwarded-For is set from the real socket address.
// Next's own /api rewrite passes the browser's X-Forwarded-For through unchanged, so a client
// could claim any address and dodge the API's login throttle. Here the header is overwritten.
import { createServer } from "node:http";
import next from "next";

const dev = !process.argv.includes("--prod");
const port = Number(process.env.PORT ?? 3000);
const app = next({ dev, port });
const handle = app.getRequestHandler();

await app.prepare();
createServer((req, res) => {
  req.headers["x-forwarded-for"] = req.socket.remoteAddress ?? "";
  handle(req, res);
}).listen(port, () => console.log(`OpsPilot web on http://localhost:${port}${dev ? " (dev)" : ""}`));
