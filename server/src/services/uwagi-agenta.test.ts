import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../db/db.js";
import {
  BladUwagi, LEKCJI_W_SZKICU, komentarzDoLekcji, lekcjeAgenta, usunLekcje, zapiszUwage, zdanieLekcji,
} from "./uwagi-agenta.js";

/* ── Uwagi biura dla agenta ─────────────────────────────────────────────────
   Pilnujemy trzech rzeczy: zapis bierze kategorię szkicu, lekcja nie przenosi
   numerów ani danych osobowych z komentarza, a do szkicu idzie tylko kilka
   świeżych uwag tej samej kategorii. */

const schema = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");

function baza() {
  const d = new DatabaseSync(":memory:");
  d.exec(schema);
  migrate(d);
  d.prepare("INSERT INTO app_user(user_id,login,name,role) VALUES (1,'ala','Ala','biuro')").run();
  const konto = Number(d.prepare("INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','s')")
    .run().lastInsertRowid);
  const rozmowa = Number(d.prepare("INSERT INTO conversation(channel_account_id,external_conversation_id) VALUES (?,'w')")
    .run(konto).lastInsertRowid);
  const wiad = Number(d.prepare(`INSERT INTO message(conversation_id,channel_account_id,external_message_id,direction,body,sent_at)
    VALUES (?,?,'m1','incoming','Pasuje?','2026-12-20T10:00:00Z')`).run(rozmowa, konto).lastInsertRowid);
  d.prepare(`INSERT INTO decyzja_klasyfikacji(conversation_id,message_id,wersja,aktywna,zrodlo,status,kategoria,akcja,
    wymaga_czlowieka,brak_danych_zamowienia,brak_danych_produktu,taksonomia_wersja,polityka_wersja,at,przez)
    VALUES (?,?,1,1,'MODEL','SUCCESS','PRODUCT_COMPATIBILITY','CHECK_COMPATIBILITY',0,0,0,'v2','p1','2026-12-20T10:01:00Z','automat')`)
    .run(rozmowa, wiad);
  return { d, rozmowa };
}

const KTO = { id: 1, name: "Ala" };

test("zapis bierze kategorię rozmowy, porządkuje znaczniki i nie wpisuje treści do dziennika", () => {
  const { d, rozmowa } = baza();
  const u = zapiszUwage(d, rozmowa, { tagi: ["ton", "okazja"], komentarz: "  pasek  na zapas " }, KTO,
    new Date("2026-12-21T10:00:00Z"));
  assert.deepEqual(u.tagi, ["okazja", "ton"]);
  assert.equal(u.komentarz, "pasek na zapas");
  const w = d.prepare("SELECT kategoria FROM uwaga_agenta").get() as { kategoria: string };
  assert.equal(w.kategoria, "PRODUCT_COMPATIBILITY");
  const ev = d.prepare("SELECT payload FROM events WHERE type='copilot_szkic_uwaga'").get() as { payload: string };
  assert.doesNotMatch(ev.payload, /pasek/);
});

test("pusta uwaga, obcy znacznik i za długi komentarz odpadają", () => {
  const { d, rozmowa } = baza();
  assert.throws(() => zapiszUwage(d, rozmowa, { tagi: [] }, KTO), /Zaznacz/);
  assert.throws(() => zapiszUwage(d, rozmowa, { tagi: ["cena"] }, KTO), /okazja/);
  assert.throws(() => zapiszUwage(d, rozmowa, { komentarz: "x".repeat(301) }, KTO), /300/);
  assert.throws(() => zapiszUwage(d, 999, { tagi: ["ton"] }, KTO), /rozmowy/);
});

test("komentarz do lekcji traci numery części i dane osobowe", () => {
  assert.equal(komentarzDoLekcji("dodaj filtr 17211-ZE1-517 i pasek 5321 972"),
    "dodaj filtr [numer]-ZE1-[numer] i pasek [numer]");
  assert.doesNotMatch(String(komentarzDoLekcji("napisz na jan.kowalski@example.com")), /example\.com/);
  /* Krótka liczba zostaje, bo „2 sztuki" to wskazówka, nie numer. */
  assert.equal(komentarzDoLekcji("zaproponuj 2 sztuki"), "zaproponuj 2 sztuki");
});

test("lekcja bierze kilka najnowszych uwag kategorii z ostatnich 90 dni", () => {
  const { d, rozmowa } = baza();
  const teraz = new Date("2026-12-21T12:00:00Z");
  zapiszUwage(d, rozmowa, { komentarz: "stara uwaga" }, KTO, new Date("2026-08-01T10:00:00Z"));
  for (let i = 0; i < LEKCJI_W_SZKICU + 2; i++) {
    zapiszUwage(d, rozmowa, { komentarz: `uwaga ${String.fromCharCode(97 + i)}` }, KTO,
      new Date(Date.UTC(2026, 11, 10 + i)));
  }
  const l = String(zdanieLekcji(d, "PRODUCT_COMPATIBILITY", teraz));
  assert.equal((l.match(/komentarz biura/g) ?? []).length, LEKCJI_W_SZKICU);
  assert.match(l, /uwaga g/);
  assert.doesNotMatch(l, /stara uwaga|uwaga a\b/);
  assert.equal(zdanieLekcji(d, "ORDER_STATUS", teraz), null);
});

test("ekran lekcji: świeże uwagi od najnowszej, usunięcie znika z kolejnych szkiców", () => {
  /* Zła uwaga uczyłaby agenta 90 dni, a jedyną drogą do jej cofnięcia była baza. */
  const { d, rozmowa } = baza();
  const teraz = new Date("2026-12-21T12:00:00Z");
  const stara = zapiszUwage(d, rozmowa, { komentarz: "stara" }, KTO, new Date("2026-08-01T10:00:00Z"));
  const pierwsza = zapiszUwage(d, rozmowa, { komentarz: "pierwsza" }, KTO, new Date("2026-12-20T10:00:00Z"));
  const druga = zapiszUwage(d, rozmowa, { tagi: ["okazja"], komentarz: "" }, KTO, new Date("2026-12-21T10:00:00Z"));
  const lista = lekcjeAgenta(d, teraz);
  assert.deepEqual(lista.map((l) => l.id), [druga.id, pierwsza.id], "bez uwagi spoza okna 90 dni");
  assert.equal(lista[0]!.kategoria, "PRODUCT_COMPATIBILITY");
  usunLekcje(d, druga.id, KTO);
  assert.doesNotMatch(zdanieLekcji(d, "PRODUCT_COMPATIBILITY", teraz) ?? "", /okazj/);
  const ev = d.prepare("SELECT payload FROM events WHERE type='agent_lekcja_usunieta'").get() as { payload: string };
  assert.deepEqual(JSON.parse(ev.payload), { id: druga.id, kategoria: "PRODUCT_COMPATIBILITY" });
  assert.throws(() => usunLekcje(d, druga.id, KTO), BladUwagi);
  assert.ok(stara.id);
});
