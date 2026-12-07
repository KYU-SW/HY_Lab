// 로컬 Web Push 수신기: 서버(web-push)가 보낸 암호화된 푸시를 받아 복호화하고 JSON 줄로 기록한다.
// 실행: node push-receiver.mjs <repo 경로> <포트> <출력 폴더>
import https from "node:https";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const [repo, port, outDir] = process.argv.slice(2);
const require = createRequire(path.join(repo, "package.json"));
const ece = require("http_ece");

const ecdh = crypto.createECDH("prime256v1");
ecdh.generateKeys();
const auth = crypto.randomBytes(16);
fs.writeFileSync(path.join(outDir, "sub-keys.json"), JSON.stringify({
  p256dh: ecdh.getPublicKey().toString("base64url"),
  auth: auth.toString("base64url"),
}));
const logFile = path.join(outDir, "push-received.jsonl");

https.createServer({ key: fs.readFileSync("key.pem"), cert: fs.readFileSync("cert.pem") }, (req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let payload = null, error = null;
    try {
      payload = JSON.parse(ece.decrypt(Buffer.concat(chunks), { version: "aes128gcm", privateKey: ecdh, authSecret: auth }).toString());
    } catch (e) { error = String(e.message); }
    const rec = { at: new Date().toISOString(), path: req.url, ttl: req.headers.ttl, payload, error };
    fs.appendFileSync(logFile, JSON.stringify(rec) + "\n");
    res.writeHead(201).end();
  });
}).listen(Number(port), "127.0.0.1", () => console.log("push receiver on", port));
