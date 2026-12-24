import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import Fastify from "fastify";
import { withEtag } from "./etag.js";
import { withKompresja } from "./kompresja.js";

/* Pilnuje trzech rzeczy: treść po rozpakowaniu jest TA SAMA, klient bez gzipa
   dostaje zwykły tekst, a 304 działa niezależnie od pakowania. */

const DUZE = { wiersze: Array.from({ length: 500 }, (_, i) => ({ id: i, nazwa: "Nóż kosiarki żółty" })) };

async function aplikacja() {
  const app = Fastify();
  withEtag(app);
  withKompresja(app);
  app.get("/api/duze", async () => DUZE);
  app.get("/api/male", async () => ({ ok: true }));
  app.get("/api/zdjecie", async (_req, reply) => reply.type("image/png").send(Buffer.alloc(9000, 1)));
  return app;
}
const gz = { "accept-encoding": "gzip, deflate" };

test("duża odpowiedź jedzie spakowana i rozpakowuje się do tej samej treści", async () => {
  const app = await aplikacja();
  const r = await app.inject({ url: "/api/duze", headers: gz });
  assert.equal(r.headers["content-encoding"], "gzip");
  assert.equal(r.headers.vary, "accept-encoding");
  assert.equal(Number(r.headers["content-length"]), r.rawPayload.length);
  assert.deepEqual(JSON.parse(zlib.gunzipSync(r.rawPayload).toString("utf8")), DUZE);
  assert.ok(r.rawPayload.length * 5 < JSON.stringify(DUZE).length);
});

test("klient bez gzipa i klient, który go odmawia, dostają zwykły tekst", async () => {
  const app = await aplikacja();
  for (const headers of [{}, { "accept-encoding": "br" }, { "accept-encoding": "gzip;q=0" }]) {
    const r = await app.inject({ url: "/api/duze", headers });
    assert.equal(r.headers["content-encoding"], undefined);
    assert.deepEqual(r.json(), DUZE);
  }
});

test("mała odpowiedź i zdjęcie idą bez pakowania", async () => {
  const app = await aplikacja();
  for (const url of ["/api/male", "/api/zdjecie"]) {
    const r = await app.inject({ url, headers: gz });
    assert.equal(r.headers["content-encoding"], undefined, url);
  }
});

test("ETag opisuje treść, więc rewalidacja dostaje puste 304", async () => {
  const app = await aplikacja();
  const zGzipem = await app.inject({ url: "/api/duze", headers: gz });
  const bez = await app.inject({ url: "/api/duze" });
  assert.equal(zGzipem.headers.etag, bez.headers.etag);
  const r = await app.inject({ url: "/api/duze",
    headers: { ...gz, "if-none-match": String(zGzipem.headers.etag) } });
  assert.equal(r.statusCode, 304);
  assert.equal(r.rawPayload.length, 0);
  assert.equal(r.headers["content-encoding"], undefined);
});
