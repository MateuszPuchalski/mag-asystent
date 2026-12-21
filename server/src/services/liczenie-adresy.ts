import { parseLocs } from "../locs.js";
import { db, transaction } from "../db/db.js";
import { enqueueSetLocation } from "./queue.js";
import { config } from "../config.js";
import { validateLocationCode, pendingLocChanges } from "./locations.js";
import { logEvent } from "./events.js";

/* ── ZERO NA REGALE USUWA ADRES ──────────────────────────────────────────────
   Decyzja właściciela: towaru, którego nie ma na regale, nie trzymamy pod tym
   adresem. Inaczej kartoteka dalej posyła zbieracza w puste miejsce.
   Usuwamy od razu, bo przycisk zera jest celowy, a COFNIJ i przeliczenie
   z liczbą odwracają usunięcie.

   Ten sam zapis lokalizacji co na karcie towaru: zadanie `set_location`
   w kolejce, ze śladem w dzienniku. Pomijamy, gdy adres tego towaru już
   czeka na zmianę: pole po sklejeniu nadpisałoby cudzy zapis. */
export function usunAdresPoZerze(twId: number, kod: string, lokalizacjaTowaru: string, kto: string): number | null {
  const obecne = parseLocs(lokalizacjaTowaru);
  const nowe = obecne.filter((l) => l.toUpperCase() !== kod);
  if (nowe.length === obecne.length) return null;
  if (adresWToku(twId)) return null;
  const symbol = (db().prepare("SELECT symbol FROM sgt_towar WHERE tw_id = ?").get(twId) as { symbol: string } | undefined)?.symbol ?? "";
  return enqueueSetLocation(
    twId,
    nowe.join(" "),
    { createdBy: kto, twId, label: "Lokalizacja · " + symbol, detail: `${kod} (zero przy liczeniu)` },
    { locsPrzed: lokalizacjaTowaru, zrodlo: "liczenie", akcja: "remove", wartosc: kod },
  );
}

/** Czy jakaś zmiana adresu tego towaru czeka w kolejce albo stoi w błędzie. */
function adresWToku(twId: number): boolean {
  return !!db().prepare(
    `SELECT 1 FROM sfera_queue WHERE type = 'set_location' AND tw_id = ?
       AND status IN ('pending','processing','waiting_for_doc','error')`,
  ).get(twId);
}

/**
 * Odwołanie usunięcia adresu. Zadanie, które jeszcze czeka, anulujemy.
 * Po wykonanym dopisujemy adres z powrotem, chyba że ktoś zmienił adres
 * później: wtedy jego zapis wygrywa, a ślad zostaje w dzienniku.
 */
export function przywrocAdres(queueId: number, twId: number, kod: string, kto: string): "anulowane" | "dopisane" | "bez_zmian" {
  const z = db().prepare("SELECT status, payload FROM sfera_queue WHERE id = ?").get(queueId) as { status: string; payload: string } | undefined;
  if (!z || z.status === "cancelled") return "bez_zmian";
  if (z.status === "pending" || z.status === "error") {
    db().prepare("UPDATE sfera_queue SET status='cancelled', processed_at=(strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id=?").run(queueId);
    return "anulowane";
  }
  /* Wykonane albo w trakcie: liczy się pole, które usunięcie zapisało.
     Kartoteka z importu bywa starsza o minutę i jeszcze pokazuje regał,
     więc porównanie z nią uznałoby, że nie ma czego przywracać. Zadanie
     w trakcie nie blokuje liczby: dopisanie staje w kolejce za nim. */
  const pozniej = db().prepare(
    "SELECT 1 FROM sfera_queue WHERE type = 'set_location' AND tw_id = ? AND id > ? AND status != 'cancelled'",
  ).get(twId, queueId);
  if (pozniej) return "bez_zmian";
  const t = db().prepare("SELECT symbol FROM sgt_towar WHERE tw_id = ?").get(twId) as { symbol: string } | undefined;
  const pole = (() => {
    try { return (JSON.parse(z.payload) as { newValue?: string }).newValue ?? ""; } catch { return ""; }
  })();
  const obecne = parseLocs(pole);
  if (obecne.some((l) => l.toUpperCase() === kod)) return "bez_zmian";
  enqueueSetLocation(
    twId,
    [...obecne, kod].join(" ").slice(0, config.locFieldLimit),
    { createdBy: kto, twId, label: "Lokalizacja · " + (t?.symbol ?? ""), detail: `${kod} (cofnięte zero)` },
    { locsPrzed: pole, zrodlo: "liczenie", akcja: "add", wartosc: kod },
  );
  return "dopisane";
}

/* ── TOWAR ZNALEZIONY NA REGALE ──────────────────────────────────────────────
   Decyzja właściciela: towar, który leży na regale, a kartoteka go tam nie
   zna, dostaje ten adres OD RAZU, bez kolejki decyzji w biurze. Skan już
   potwierdził towar, a policzone sztuki to dowód, że stoi właśnie tutaj.
   Bez adresu zbieracz nigdy by go tu nie szukał.

   DOPISUJEMY, NIE PRZENOSIMY. Subiekt trzyma jedno pole adresów bez ilości
   na adres, więc nie wiemy, czy pod starym adresem coś zostało. Kolektor
   pokazuje stare adresy, a zero przy tamtym regale zdejmie je jak zwykle.

   Tylko liczba większa od zera. Zero przy towarze spoza kartoteki znaczy
   „tu go nie ma", więc nie ma czego dopisywać. COFNIJ i zero przy
   przeliczeniu odwołują dopisanie tak samo, jak odwołują zdjęcie adresu.

   Pole budujemy na tym, co już czeka w kolejce, a nie na kartotece z importu.
   Towar znaleziony na dwóch obcych regałach w jednej zmianie dostałby inaczej
   tylko drugi z nich, bo drugie zadanie nadpisałoby pierwsze.            */

interface Dopisanie {
  /** Zadanie dopisania związane z tą częścią; `null`, gdy go nie ma. */
  queueId: number | null;
  /** Nowo zakolejkowane zadanie; tylko wtedy kolektor mówi „dopisano". */
  nowy: number | null;
  powod: string | null;
  /** Zero odwołało wcześniejsze dopisanie z tej zmiany. */
  odwolano: boolean;
}

export function dopisanieRegalu(
  twId: number, ilosc: number, kod: string, lokalizacjaTowaru: string,
  poprzednia: Array<{ dopis_queue_id: number | null }>, kto: string,
): Dopisanie {
  const wczesniej = poprzednia.find((c) => c.dopis_queue_id != null)?.dopis_queue_id ?? null;
  if (ilosc === 0) {
    if (wczesniej == null) return { queueId: null, nowy: null, powod: null, odwolano: false };
    odwolajDopisanie(Number(wczesniej), twId, kod, kto);
    return { queueId: null, nowy: null, powod: null, odwolano: true };
  }
  // przeliczenie tego samego regału nie dopisuje drugi raz
  if (wczesniej != null) return { queueId: Number(wczesniej), nowy: null, powod: null, odwolano: false };
  if (parseLocs(lokalizacjaTowaru).some((l) => l.toUpperCase() === kod)) return { queueId: null, nowy: null, powod: null, odwolano: false };
  const d = dopiszAdres(twId, kod, lokalizacjaTowaru, kto);
  return { queueId: d.queueId, nowy: d.queueId, powod: d.powod, odwolano: false };
}

function dopiszAdres(twId: number, kod: string, lokalizacjaTowaru: string, kto: string): { queueId: number | null; powod: string | null } {
  if (validateLocationCode(kod)) return { queueId: null, powod: `${kod} nie ma kształtu adresu regału, więc go nie dopisałem` };
  const zmiany = pendingLocChanges(twId, parseLocs(lokalizacjaTowaru));
  if (zmiany.some((z) => z.status === "error")) {
    return { queueId: null, powod: "Zmiana adresu tego towaru stoi w błędzie. Biuro musi ją ponowić, potem dopisz regał na karcie" };
  }
  // ktoś już dopisuje ten regał, na przykład przy rozkładaniu dostawy
  if (zmiany.some((z) => z.code.toUpperCase() === kod && z.kind === "add")) return { queueId: null, powod: null };
  const pole = poleWKolejce(twId) ?? lokalizacjaTowaru;
  const obecne = parseLocs(pole);
  if (obecne.some((l) => l.toUpperCase() === kod)) return { queueId: null, powod: null };
  const wartosc = [...obecne, kod].join(" ");
  /* Pełne pole odmawia, zamiast uciąć kod w połowie. Ucięty adres to adres,
     którego nikt nie znajdzie. Tak samo robią karta towaru i dostawa. */
  if (wartosc.length > config.locFieldLimit) {
    return { queueId: null, powod: `Pole adresów jest pełne (limit ${config.locFieldLimit} znaków). Zdejmij zbędny adres na karcie towaru` };
  }
  const symbol = (db().prepare("SELECT symbol FROM sgt_towar WHERE tw_id = ?").get(twId) as { symbol: string } | undefined)?.symbol ?? "";
  const queueId = enqueueSetLocation(
    twId,
    wartosc,
    { createdBy: kto, twId, label: "Lokalizacja · " + symbol, detail: `${kod} (znaleziony przy liczeniu)` },
    { locsPrzed: pole, zrodlo: "liczenie", akcja: "add", wartosc: kod },
  );
  return { queueId, powod: null };
}

/** Pole adresów, które zapisze ostatnie zadanie w toku; `null`, gdy nic nie czeka. */
export function poleWKolejce(twId: number): string | null {
  const z = db().prepare(
    `SELECT payload FROM sfera_queue WHERE type = 'set_location' AND tw_id = ?
       AND status IN ('pending','processing','waiting_for_doc') ORDER BY id DESC LIMIT 1`,
  ).get(twId) as { payload: string } | undefined;
  if (!z) return null;
  try { return (JSON.parse(z.payload) as { newValue?: string }).newValue ?? ""; } catch { return null; }
}

/**
 * Odwołanie dopisanego regału. Czekające zadanie, na którym nikt nie
 * zbudował następnego, anulujemy. W każdym innym razie kolejkujemy zdjęcie
 * tego regału z najnowszego pola, bo późniejsze zadanie mogło już nieść
 * dopisany adres dalej.
 */
export function odwolajDopisanie(queueId: number, twId: number, kod: string, kto: string): void {
  const z = db().prepare("SELECT status FROM sfera_queue WHERE id = ?").get(queueId) as { status: string } | undefined;
  if (!z || z.status === "cancelled") return;
  const pozniej = db().prepare(
    "SELECT 1 FROM sfera_queue WHERE type = 'set_location' AND tw_id = ? AND id > ? AND status != 'cancelled'",
  ).get(twId, queueId);
  if (!pozniej && (z.status === "pending" || z.status === "error")) {
    db().prepare("UPDATE sfera_queue SET status='cancelled', processed_at=(strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id=?").run(queueId);
    // historia towaru pokazuje dopisanie, więc musi pokazać i jego odwołanie
    logEvent("liczenie_dopis_odwolany", kto, twId, { queueId, lokalizacja: kod });
    return;
  }
  /* Kartoteka z importu bywa starsza o minutę i jeszcze nie zna dopisanego
     regału, więc najnowsze pole bierzemy z kolejki, łącznie z wykonanymi. */
  const ostatnie = db().prepare(
    `SELECT payload FROM sfera_queue WHERE type = 'set_location' AND tw_id = ? AND id >= ?
       AND status NOT IN ('cancelled','error') ORDER BY id DESC LIMIT 1`,
  ).get(twId, queueId) as { payload: string } | undefined;
  const pole = (() => {
    try { return (JSON.parse(ostatnie?.payload ?? "{}") as { newValue?: string }).newValue ?? ""; } catch { return ""; }
  })();
  const obecne = parseLocs(pole);
  const nowe = obecne.filter((l) => l.toUpperCase() !== kod);
  if (nowe.length === obecne.length) return;
  const symbol = (db().prepare("SELECT symbol FROM sgt_towar WHERE tw_id = ?").get(twId) as { symbol: string } | undefined)?.symbol ?? "";
  enqueueSetLocation(
    twId,
    nowe.join(" "),
    { createdBy: kto, twId, label: "Lokalizacja · " + symbol, detail: `${kod} (cofnięte dopisanie)` },
    { locsPrzed: pole, zrodlo: "liczenie", akcja: "remove", wartosc: kod },
  );
}

/* ── ADRESY ZDJĘTE PRZEZ ZERO ────────────────────────────────────────────────
   Zero przy regale usuwa adres od razu, więc biuro potrzebuje jednego
   miejsca, gdzie widać te usunięcia i gdzie da się je odwołać. Lista bierze
   dwa tygodnie, bo pomyłkę zauważa się zwykle przy następnej kompletacji. */
const OKNO_USUNIETYCH_DNI = 14;

export interface UsunietyAdres {
  czescId: number;
  twId: number;
  symbol: string;
  nazwa: string;
  lokalizacja: string;
  at: string;
  przez: string;
  /** Stan zadania w kolejce Subiekta: `pending`, `done`, `error`… */
  status: string;
}

export function usunieteAdresy(): UsunietyAdres[] {
  const od = new Date(Date.now() - OKNO_USUNIETYCH_DNI * 86_400_000).toISOString();
  return (db().prepare(
    `SELECT c.id AS czescId, c.tw_id AS twId, COALESCE(t.symbol, '') AS symbol, COALESCE(t.nazwa, '') AS nazwa,
       c.lokalizacja, c.at, c.przez, q.status
     FROM liczenie_czesc c JOIN sfera_queue q ON q.id = c.lok_queue_id
     LEFT JOIN sgt_towar t ON t.tw_id = c.tw_id
     WHERE c.lok_queue_id IS NOT NULL AND c.at >= ? AND q.status != 'cancelled'
     ORDER BY c.at DESC`,
  ).all(od) as unknown as UsunietyAdres[]).map((r) => ({ ...r, czescId: Number(r.czescId), twId: Number(r.twId) }));
}

/** Biuro odwołuje usunięcie adresu. Część z zerem zostaje, bo liczba była prawdziwa. */
export function przywrocUsunietyAdres(czescId: number, autor: { id: number; name: string }): { skutek: "anulowane" | "dopisane" | "bez_zmian" } {
  return transaction(db(), () => {
    const c = db().prepare("SELECT tw_id, lokalizacja, lok_queue_id FROM liczenie_czesc WHERE id = ?").get(czescId) as
      { tw_id: number; lokalizacja: string; lok_queue_id: number | null } | undefined;
    if (!c || c.lok_queue_id == null) throw new Error("Tego usunięcia już nie ma. Odśwież listę");
    const skutek = przywrocAdres(Number(c.lok_queue_id), Number(c.tw_id), c.lokalizacja, autor.name);
    db().prepare("UPDATE liczenie_czesc SET lok_queue_id = NULL WHERE id = ?").run(czescId);
    logEvent("liczenie_adres_przywrocony", autor.name, Number(c.tw_id), { czescId, lokalizacja: c.lokalizacja, skutek });
    return { skutek };
  })();
}
