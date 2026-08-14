// dsh-vision-offload — host half (persistent DSH plugin)
//
// Exposes a plain HTTP route `POST /vision-offload` that writes pasted image
// bytes to a base64 text file under $DSH_HOME/vision-attachments and returns
// the absolute path. The client half calls it with fetch(); this avoids the
// build-time Remote-service machinery entirely.
//
// Retention (1-day, mtime-based) is handled by the separate
// `dsh-vision-housekeeping` plugin; this plugin only offloads.

import { join } from "node:path";
import { homedir } from "node:os";

export const name = "vision-offload";
// 等待 fs / webServer 服务就绪后再注册路由 (cordis 4 规范)
export const inject = ["fs", "webServer"];

export function apply(ctx) {
  const fs = ctx.fs;
  const webServer = ctx.webServer;

  const home = process.env.DSH_HOME || join(homedir(), ".dsh");
  const dir = join(home, "vision-attachments");

  async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
  }

  webServer.register({
    kind: "exact",
    path: "/vision-offload",
    handler: async (req, res) => {
      try {
        if (req.method !== "POST") {
          res.writeHead(405, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "method not allowed" }));
          return;
        }
        const body = JSON.parse(await readBody(req));
        if (typeof body.b64 !== "string" || body.b64.length === 0) {
          throw new Error("missing base64 data");
        }
        const id = "img-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
        const rawName = typeof body.name === "string" ? body.name : "image";
        const safeName = rawName.replace(/[^\w.\-]+/g, "_").slice(0, 80) || "image";
        const target = await fs.resolve(join(dir, id + "-" + safeName + ".b64"));
        await fs.writeText(target, body.b64); // auto-creates vision-attachments/ if missing
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id, path: fs.processPath(target) }));
      } catch (error) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(error && error.message ? error.message : error) }));
      }
    },
  });
}
