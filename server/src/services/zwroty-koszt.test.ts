import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { migrate, type Db } from "../db/db.js";
import { stanRabatu } from "./rabaty.js";
import { listaZwrotow } from "./zwroty.js";

/* ── Koszt listy zwrotów ─────────────────────────────────────────────────────
   Lista liczy się synchronicznie, a „Do zrobienia" pyta o nią co pół minuty
   z każdego otwartego panelu. Zapytanie na pozycję w tej pętli wstrzymuje
   skany w hali, i to tym dłużej, im więcej zwrotów ma firma. */

const schema = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");

function baza(ile: number) {
  const d = new DatabaseSync(":memory:");
  d.exec(schema);
  migrate(d);
  d.exec("INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','k')");
  const zam = d.prepare(`INSERT INTO zamowienie_klienta(id,channel_account_id,external_id,status,suma_grosze,waluta,synced_at)
    VALUES (?,1,?,'READY_FOR_PROCESSING',4999,'PLN','2026-09-01T10:00:00Z')`);
  const pozZam = d.prepare(`INSERT INTO zamowienie_klienta_pozycja(zamowienie_id,external_id,offer_id,nazwa,sku,ilosc,cena_grosze,waluta)
    VALUES (?,?,?,'Sekator','SEK-46',1,4999,'PLN')`);
  const zwrot = d.prepare(`INSERT INTO zwrot_klienta(id,channel_account_id,external_id,order_id,status_allegro,created_at,synced_at)
    VALUES (?,1,?,?,?,'2026-09-01T08:00:00Z','2026-09-01T08:00:00Z')`);
  const pozZw = d.prepare(`INSERT INTO zwrot_klienta_pozycja(zwrot_id,klucz,offer_id,nazwa,ilosc,cena_grosze,waluta,tw_id,tw_symbol)
    VALUES (?,?,?,'Sekator',1,4999,'PLN',46,'SEK-46')`);
  const rabat = d.prepare(`INSERT INTO allegro_rabat(channel_account_id,external_id,line_item_id,status,typ,prowizja_grosze,waluta,created_at,synced_at)
    VALUES (1,?,?,?,'MANUAL',100,'PLN',?,'2026-09-02T08:00:00Z')`);
  for (let i = 1; i <= ile; i++) {
    zam.run(i, `zam-${i}`);
    pozZam.run(i, `li-${i}`, `of-${i}`);
    /* Co piąty zwrot nie zna zamówienia, a co siódmy niesie status prowizji. */
    zwrot.run(i, `zw-${i}`, i % 5 === 0 ? null : `zam-${i}`, i % 7 === 0 ? "COMMISSION_REFUNDED" : "DELIVERED");
    pozZw.run(i, `k-${i}`, i % 11 === 0 ? "obca" : `of-${i}`);
    if (i % 2) rabat.run(`rc-${i}`, `li-${i}`, ["GRANTED", "REJECTED", "CANCELLED"][i % 3], "2026-09-02T08:00:00Z");
    if (i % 6 === 1) rabat.run(`rd-${i}`, `li-${i}`, "CANCELLED", "2026-09-03T08:00:00Z");
  }
  return d;
}

function ileZapytan(d: DatabaseSync): number {
  let n = 0;
  const licznik = new Proxy(d, {
    get(cel, pole) {
      const w = Reflect.get(cel, pole, cel);
      if (typeof w !== "function") return w;
      return (...a: unknown[]) => { if (pole === "prepare") n++; return w.apply(cel, a); };
    },
  });
  listaZwrotow(licznik as unknown as Db);
  return n;
}

test("liczba zapytań nie zależy od liczby zwrotów", () => {
  const malo = ileZapytan(baza(5));
  const duzo = ileZapytan(baza(60));
  assert.equal(duzo, malo, "zapytanie w pętli po zwrotach albo pozycjach");
});

test("rabat na liście mówi to samo, co przy jednej pozycji", () => {
  const d = baza(60) as unknown as Db;
  const pozycje = listaZwrotow(d).flatMap((z) => z.pozycje);
  assert.equal(pozycje.length, 60);
  for (const p of pozycje) assert.deepEqual(p.rabat, stanRabatu(d, p.id), `pozycja ${p.id}`);
  assert.ok(new Set(pozycje.map((p) => p.rabat?.stan)).size >= 4, "dane mają pokryć różne stany");
});
