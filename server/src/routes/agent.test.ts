import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";

/* ── Ustawienia agenta ───────────────────────────────────────────────────────
   Trzy gwarancje: biuro widzi ustawienia, hala nie; patrzenie nic nie
   zapisuje; lekcję usuwa biuro, a usunięcie zostawia ślad w dzienniku. */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wertis-agent-"));
fs.writeFileSync(path.join(dir, "wertis.env"), [
  "export AGENT_TRYBY=RETURN=ty",
  "export PRZEPLYW_NA_ZYWO=ORDER_STATUS",
  "export WERDYKT_SUFIT_ZL=250",
].join("\n"));
process.env.WERTIS_ENV_FILE = path.join(dir, "wertis.env");
process.env.DB_PATH = path.join(dir, "t.db");
process.env.LOG_LEVEL = "silent";

let app: FastifyInstance;
let db: typeof import("../db/db.js").db;
let createUser: typeof import("../services/users.js").createUser;

before(async () => {
  ({ db } = await import("../db/db.js"));
  ({ createUser } = await import("../services/users.js"));
  app = await (await import("../index.js")).buildApp();
});

let kolejny = 0;
function jako(rola: "admin" | "biuro" | "magazynier"): { "x-session": string } {
  const u = createUser(`Ktoś ${rola}`, rola, `a${rola}-${++kolejny}`, "tajnehaslo");
  const token = `tok-${u.userId}-${kolejny}`;
  const teraz = new Date().toISOString();
  db().prepare("INSERT INTO device_session(token, user_id, device_id, created_at, last_seen) VALUES (?,?,?,?,?)")
    .run(token, u.userId, "biuro-pc", teraz, teraz);
  return { "x-session": token };
}

const zdarzen = () => Number((db().prepare("SELECT count(*) n FROM events").get() as { n: number }).n);

test("biuro widzi tryby z pliku, hala i brak sesji — nie; patrzenie nic nie zapisuje", async () => {
  assert.equal((await app.inject({ method: "GET", url: "/api/obsluga/agent" })).statusCode, 401);
  assert.equal((await app.inject({ method: "GET", url: "/api/obsluga/agent", headers: jako("magazynier") }))
    .statusCode, 403);
  const naglowki = jako("biuro");
  const przed = zdarzen();
  const r = await app.inject({ method: "GET", url: "/api/obsluga/agent", headers: naglowki });
  assert.equal(r.statusCode, 200);
  assert.equal(zdarzen(), przed, "otwarcie ekranu nie pisze do dziennika");
  const u = r.json() as { kategorie: Array<{ kategoria: string; tryb: string; samMozliwe: boolean }>;
    werdykt: { sufitZl: number } };
  const k = (n: string) => u.kategorie.find((x) => x.kategoria === n)!;
  assert.equal(k("RETURN").tryb, "ty");
  assert.equal(k("ORDER_STATUS").tryb, "sam");
  assert.equal(k("COMPLAINT").tryb, "cien");
  assert.equal(k("COMPLAINT").samMozliwe, false);
  assert.equal(u.werdykt.sufitZl, 250);
});

test("lekcję usuwa biuro, a dziennik mówi, kto i którą", async () => {
  const konto = Number(db().prepare("INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','s')")
    .run().lastInsertRowid);
  const rozmowa = Number(db().prepare("INSERT INTO conversation(channel_account_id,external_conversation_id) VALUES (?,'w')")
    .run(konto).lastInsertRowid);
  const id = Number(db().prepare(`INSERT INTO uwaga_agenta(conversation_id,kategoria,tagi,komentarz,przez)
    VALUES (?,'RETURN','["ton"]','za sucho','Ala')`).run(rozmowa).lastInsertRowid);
  assert.equal((await app.inject({ method: "DELETE", url: `/api/obsluga/agent/lekcje/${id}`,
    headers: jako("magazynier") })).statusCode, 403);
  const r = await app.inject({ method: "DELETE", url: `/api/obsluga/agent/lekcje/${id}`, headers: jako("biuro") });
  assert.equal(r.statusCode, 200);
  assert.equal(db().prepare("SELECT 1 FROM uwaga_agenta WHERE id=?").get(id), undefined);
  assert.ok(db().prepare("SELECT 1 FROM events WHERE type='agent_lekcja_usunieta'").get());
  assert.equal((await app.inject({ method: "DELETE", url: `/api/obsluga/agent/lekcje/${id}`,
    headers: jako("biuro") })).statusCode, 404);
});

test("zapis zbiorczy konfiguracji: tylko admin, zły kształt to 400", async () => {
  const url = "/api/biuro/konfiguracja/zbiorczo";
  const zmiany = [{ klucz: "AGENT_TRYBY", wartosc: "INVOICE=ty" }];
  assert.equal((await app.inject({ method: "POST", url, payload: { zmiany } })).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url, payload: { zmiany }, headers: jako("biuro") })).statusCode, 403);
  const zly = await app.inject({ method: "POST", url, payload: { zmiany: [{ klucz: 7 }] }, headers: jako("admin") });
  assert.equal(zly.statusCode, 400);
  const pusty = await app.inject({ method: "POST", url, payload: { zmiany: [] }, headers: jako("admin") });
  assert.equal(pusty.statusCode, 400);
});
