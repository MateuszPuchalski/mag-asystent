import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wertis-noc-"));
process.env.DB_PATH = path.join(dir, "wertis.db");
process.env.KOPIE_KATALOG = path.join(dir, "kopie");
process.env.SGT_MODE = "seeded";
process.env.LOG_LEVEL = "silent";

/* Przebieg nocny zastąpił dwa wpisy w Harmonogramie zadań. Ten test pilnuje,
   że jedno wywołanie w nocy robi OBIE rzeczy, zostawia ślad w dzienniku
   biura i nie powtarza się tej samej nocy. W dzień nie robi nic. */

test("noc: kopia i rekoncyliacja raz, w dzień nic", async () => {
  const { przebiegNocny } = await import("./przebieg-nocny.js");
  const { db } = await import("../db/db.js");
  const { czytajStan } = await import("./kopie-bazy.js");

  const dzien = przebiegNocny("2026-09-24T10:00:00.000Z");
  assert.deepEqual(dzien, { kopia: null, rozjazdow: null });

  const noc = przebiegNocny("2026-09-24T00:30:00.000Z");
  assert.equal(noc.kopia, "noc-2026-09-24.db");
  assert.equal(noc.rozjazdow, 0, "pusta baza demo nie ma rozjazdów");
  assert.ok(fs.existsSync(path.join(process.env.KOPIE_KATALOG!, "noc-2026-09-24.db")));
  assert.equal(czytajStan().rekoncyliacja?.rozjazdow, 0);

  const znowu = przebiegNocny("2026-09-24T01:45:00.000Z");
  assert.deepEqual(znowu, { kopia: null, rozjazdow: null }, "druga runda tej samej nocy");

  const wpisy = db()
    .prepare("SELECT type FROM events WHERE type IN ('kopia_bazy','rekoncyliacja') ORDER BY id")
    .all() as Array<{ type: string }>;
  assert.deepEqual(wpisy.map((w) => w.type), ["kopia_bazy", "rekoncyliacja"]);
});

/* Produkcja stoi na komputerze wyłączanym na noc. Bez nadrabiania przy starcie
   taka maszyna nie ma ani jednej kopii doby. */
test("start po nocy bez kopii: jedna na dobę, tylko na bazie firmy", async () => {
  const { nadrobKopie, przebiegNocny } = await import("./przebieg-nocny.js");
  const { czytajStan } = await import("./kopie-bazy.js");
  const { db } = await import("../db/db.js");

  assert.equal(nadrobKopie("seeded", "2026-09-25T06:00:00.000Z"), null, "demo nie ma czego chronić");
  assert.equal(nadrobKopie("mssql", "2026-09-25T06:00:00.000Z"), "noc-2026-09-25.db");
  assert.equal(czytajStan().noc?.plik, "noc-2026-09-25.db", "zdrowie widzi świeżą kopię");
  assert.equal(nadrobKopie("mssql", "2026-09-25T09:00:00.000Z"), null, "restart w dzień to nie druga kopia");

  /* Dzień później o wcześniejszej porze: od poprzedniej kopii nie minęła
     pełna doba, a kopia i tak ma powstać. */
  assert.equal(nadrobKopie("mssql", "2026-09-26T05:50:00.000Z"), "noc-2026-09-26.db");

  assert.equal(przebiegNocny("2026-09-27T00:30:00.000Z").kopia, "noc-2026-09-27.db");
  assert.equal(nadrobKopie("mssql", "2026-09-27T06:00:00.000Z"), null, "noc już ją zrobiła");

  const slady = db().prepare(
    "SELECT COUNT(*) AS n FROM events WHERE type='kopia_bazy' AND payload LIKE '%przyStarcie%'")
    .get() as { n: number };
  assert.equal(slady.n, 2);
});

test("zaległa kopia, która padła, nie zatrzymuje startu i mówi o sobie w zdrowiu", async () => {
  const { nadrobKopie } = await import("./przebieg-nocny.js");
  const { czytajStan } = await import("./kopie-bazy.js");
  /* Niepusty katalog pod nazwą pliku tymczasowego: `rmSync` bez `recursive`
     rzuca na nim tak samo na Windows i na Linuksie. */
  const zawada = path.join(process.env.KOPIE_KATALOG!, "noc-2026-09-28.db.tmp");
  fs.mkdirSync(zawada);
  fs.writeFileSync(path.join(zawada, "x"), "");

  assert.equal(nadrobKopie("mssql", "2026-09-28T06:00:00.000Z"), null);
  assert.equal(czytajStan().blad?.rodzaj, "noc");
});

test("zaległa rekoncyliacja: raz na dobę, po oknie nocnym, tylko na bazie firmy", async () => {
  const { nadrobRekoncyliacje, przebiegNocny } = await import("./przebieg-nocny.js");
  const { czytajStan } = await import("./kopie-bazy.js");

  const rano = "2026-10-01T06:20:00.000Z";
  assert.equal(nadrobRekoncyliacje(rano, "seeded", rano), null, "demo nie ma czego porównywać");
  assert.equal(nadrobRekoncyliacje(rano, "mssql", "2026-09-30T22:10:00.000Z"), null,
    "tuż po północy robota należy jeszcze do nocnego przebiegu");
  assert.equal(nadrobRekoncyliacje(rano, "mssql", rano), 0);
  assert.equal(czytajStan().rekoncyliacja?.at, rano);
  assert.equal(nadrobRekoncyliacje(rano, "mssql", "2026-10-01T06:21:00.000Z"), null,
    "następny import tego dnia nie powtarza");

  assert.equal(przebiegNocny("2026-10-02T00:30:00.000Z").rozjazdow, 0);
  assert.equal(nadrobRekoncyliacje(rano, "mssql", "2026-10-02T06:20:00.000Z"), null, "noc już ją zrobiła");
});

test("adres zapisany po ruszeniu importu nie jest rozjazdem, także z wcześniejszym zapisem", async () => {
  const { db } = await import("../db/db.js");
  const { reconcile } = await import("./reconcile.js");
  const temu = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  db().prepare("INSERT INTO sgt_towar (tw_id, symbol, nazwa, lokalizacja) VALUES (901,'T-901','Towar','A1')").run();
  const zapis = db().prepare(`INSERT INTO sfera_queue(type, payload, status, label, detail, tw_id, created_by, created_at, processed_at)
    VALUES ('set_location', ?, 'done', 'x', 'x', 901, 'test', ?, ?)`);
  const adresy = (d: string | null) => reconcile(d).rozjazdy.filter((r) => r.rodzaj === "lokalizacja").length;

  zapis.run(JSON.stringify({ newValue: "B2" }), temu(60), temu(60));
  assert.equal(adresy(temu(10)), 1, "zapis sprzed importu, którego Subiekt nie ma, to rozjazd");
  zapis.run(JSON.stringify({ newValue: "C3" }), temu(5), temu(5));
  assert.equal(adresy(temu(10)), 0, "świeższy zapis wyłącza kartotekę do następnego razu");
  assert.equal(adresy(null), 1, "bez granicy kontrola działa jak w nocy");
});
