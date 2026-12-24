import { mag, OKNO_CZESCI_H, OKNO_POWTORKI_MIN, TOLERANCJA } from "./liczenie-wspolne.js";
import { PRZY_OKAZJI_DNI } from "./liczenie-regal.js";
import { pendingLocChangesFrom } from "./locations.js";
import { parseLocs } from "../locs.js";
import { db } from "../db/db.js";

/* ── CO JUŻ POLICZONE, DLA HALI ──────────────────────────────────────────────
   Magazynier wybiera następną półkę i chce wiedzieć, których nie ruszać.
   Skan etykiety mówi to dopiero przy półce, więc bez listy szedłby na próżno.

   PÓŁKA GOTOWA według tej samej reguły co `listaRegalu`: każdy jej towar
   policzony w ostatnim pół roku i żaden nie czeka na przeliczenie. Inna
   reguła kazałaby wierzyć albo liście, albo skanowi. Mapa biura liczy
   inaczej, bo pyta, kiedy ktoś ostatnio dotknął półki, a nie czy skończył.

   LICZENIE ZOSTAJE ŚLEPE: tylko liczba towarów i data, bez sztuk i stanów.

   ZBIORCZO, nie `listaRegalu` dla każdej półki. Półek są tysiące, a tamta
   pyta bazę kilka razy na każdy towar.                                    */

export interface PostepPolki {
  kod: string;
  /** Ile towarów z tej półki jest już policzonych. */
  policzone: number;
  towary: number;
  /** Najświeższe liczenie na półce, ISO; `null`, gdy nie ma żadnego świeżego. */
  ostatnio: string | null;
}

export interface PostepRegalu {
  regal: string;
  /** Półki policzone do końca. */
  gotowe: number;
  polki: PostepPolki[];
}

export interface PostepLiczenia {
  gotowe: number;
  wszystkich: number;
  regaly: PostepRegalu[];
}

/* Regał, sekcja i zwykle półka. Pole lokalizacji w Subiekcie niesie też
   śmieci w rodzaju „0”. Nikt nie zeskanuje ich etykiety, więc na liście
   zostałyby na zawsze jako niezrobione. */
const WZOR = /^([A-Z]+\d*[A-Z]*)-\d+(?:-\d+)?$/;
/* Jeden `Collator` na moduł: `localeCompare` z opcjami buduje go od nowa przy
   każdym porównaniu, a półek są tysiące. */
const porownaj = new Intl.Collator("pl", { numeric: true }).compare;
const dniTemu = (dni: number) => new Date(Date.now() - dni * 86_400_000).toISOString();

export function postepLiczenia(): PostepLiczenia {
  const swieze = dniTemu(PRZY_OKAZJI_DNI);
  const klucz = (twId: number, kod: string) => `${twId}|${kod.toUpperCase()}`;

  const cale = new Map((db().prepare(
    "SELECT tw_id AS twId, MAX(at) AS at FROM liczenie_cykliczne WHERE mag_id = ? AND at >= ? GROUP BY tw_id",
  ).all(mag(), swieze) as Array<{ twId: number; at: string }>).map((r) => [Number(r.twId), r.at]));
  const czesci = new Map((db().prepare(
    `SELECT tw_id AS twId, lokalizacja AS kod, MAX(at) AS at FROM liczenie_czesc
     WHERE mag_id = ? AND at >= ? GROUP BY tw_id, lokalizacja`,
  ).all(mag(), swieze) as Array<{ twId: number; kod: string; at: string }>).map((r) => [klucz(r.twId, r.kod), r.at]));
  /* Ten sam warunek co `przeliczTu` w `listaRegalu`, tylko dla wszystkich półek naraz. */
  const doPrzeliczenia = new Set((db().prepare(
    `SELECT DISTINCT c.tw_id AS twId, c.lokalizacja AS kod
     FROM liczenie_czesc c JOIN liczenie_cykliczne l ON l.tw_id = c.tw_id AND l.mag_id = c.mag_id
     WHERE c.mag_id = ? AND c.liczenie_id IS NULL AND c.at >= ?
       AND l.at >= c.at AND l.at >= ? AND ABS(l.policzono - l.oczekiwano) >= ?
       AND l.id = (SELECT MAX(id) FROM liczenie_cykliczne WHERE tw_id = c.tw_id AND mag_id = c.mag_id)`,
  ).all(mag(), new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString(),
    new Date(Date.now() - OKNO_POWTORKI_MIN * 60_000).toISOString(), TOLERANCJA,
  ) as Array<{ twId: number; kod: string }>).map((r) => klucz(r.twId, r.kod)));

  /* Zmiany adresów w drodze do Subiekta, jak w `getProductsByLocation`:
     zero przy liczeniu zdejmuje towar z półki od razu, nie po imporcie. */
  const zmiany = new Map<number, Array<{ id: number; payload: string; status: string }>>();
  for (const z of db().prepare(
    `SELECT id, tw_id, payload, status FROM sfera_queue WHERE type = 'set_location' AND tw_id IS NOT NULL
       AND status IN ('pending','processing','waiting_for_doc','error') ORDER BY id`,
  ).all() as Array<{ id: number; tw_id: number; payload: string; status: string }>) {
    zmiany.set(z.tw_id, [...(zmiany.get(z.tw_id) ?? []), z]);
  }

  const polki = new Map<string, PostepPolki>();
  for (const t of db().prepare("SELECT tw_id AS twId, lokalizacja FROM sgt_towar").all() as Array<{ twId: number; lokalizacja: string | null }>) {
    const twId = Number(t.twId);
    const obecne = parseLocs(t.lokalizacja);
    const kody = new Set(obecne.map((k) => k.toUpperCase()));
    for (const z of pendingLocChangesFrom(zmiany.get(twId) ?? [], obecne)) {
      if (z.kind === "add") kody.add(z.code.toUpperCase());
      else if (z.status !== "error") kody.delete(z.code.toUpperCase());
    }
    for (const kod of kody) {
      if (!WZOR.test(kod)) continue;
      const p = polki.get(kod) ?? { kod, policzone: 0, towary: 0, ostatnio: null };
      polki.set(kod, p);
      p.towary++;
      const at = [cale.get(twId), czesci.get(klucz(twId, kod))].reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);
      if (!at || doPrzeliczenia.has(klucz(twId, kod))) continue;
      p.policzone++;
      if (!p.ostatnio || at > p.ostatnio) p.ostatnio = at;
    }
  }

  const regaly = new Map<string, PostepRegalu>();
  for (const p of [...polki.values()].sort((a, b) => porownaj(a.kod, b.kod))) {
    const regal = WZOR.exec(p.kod)![1];
    const r = regaly.get(regal) ?? { regal, gotowe: 0, polki: [] };
    regaly.set(regal, r);
    r.polki.push(p);
    if (p.policzone === p.towary) r.gotowe++;
  }
  const lista = [...regaly.values()].sort((a, b) => porownaj(a.regal, b.regal));
  return { gotowe: lista.reduce((s, r) => s + r.gotowe, 0), wszystkich: polki.size, regaly: lista };
}
