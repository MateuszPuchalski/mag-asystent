import { MAKS_LISTA, mag, ZRODLO, OKNO_CZESCI_H, zlecenieDlaRegalu } from "./liczenie-wspolne.js";
import { db } from "../db/db.js";
import { parseLocs } from "../locs.js";
import { poleWKolejce } from "./liczenie-adresy.js";
import { wDostawie } from "./liczenie-regal.js";

/* ── LICZENIE CYKLICZNE (inwentaryzacja ciągła) ─────────────────────────────
   Hala liczy codziennie kilkanaście towarów, zamiast raz w roku całego
   magazynu. Serwer podaje listę, przyjmuje liczbę i porównuje ją ze stanem
   z Subiekta skorygowanym o kolejkę. Do Subiekta NIE PISZE nic: korekta
   stanu to dokument w księgach, a ten wymaga zgody właściciela (`zgoda.yml`).
   Różnicę rozstrzyga biuro, w Subiekcie albo uwagą.

   LICZENIE NA ŚLEPO. Lista i odpowiedź na zapis nie niosą stanu ani różnicy
   w sztukach. Magazynier, który widzi „powinno być 12", liczy do dwunastu
   i przestaje. Kolektor dostaje tylko „zgadza się" albo „policz jeszcze raz".

   JEDEN MAGAZYN: MAG, bo tylko tam stoją lokalizacje półek. MGP i zwroty
   mają własne drogi (dostawy, kosze), które już pilnują ilości.          */

const DOMYSLNA_LISTA = 20;

export interface PozycjaDoLiczenia {
  twId: number;
  symbol: string;
  nazwa: string;
  ean: string | null;
  unit: string;
  lokalizacja: string;
  /** Ostatnie liczenie tego towaru; `null` = nie liczony nigdy. */
  ostatnioAt: string | null;
  /** Zadanie weryfikacji, gdy biuro zleciło przeliczenie. Takie idą pierwsze. */
  zadanieId: number | null;
}

/**
 * Lista na dziś: najpierw przeliczenia zlecone przez biuro, potem towary
 * liczone najdawniej (nigdy liczone na samym początku).
 *
 * KOLEJNOŚĆ WYDANEJ LISTY idzie po lokalizacji, nie po dacie: data wybiera,
 * CO liczyć, a lokalizacja mówi, w jakiej kolejności chodzić. Lista
 * posortowana po dacie kazałaby biegać z końca hali na początek.
 *
 * W cyklu stoi towar z niezerowym stanem na MAG. Zero w Subiekcie przy
 * towarze leżącym na półce to też różnica, ale takiej listy nie da się
 * wygenerować z kartoteki. Wyłapuje ją dopiero skan na półce.
 */
export function listaDoLiczenia(opts: { limit?: number; userId?: number } = {}): PozycjaDoLiczenia[] {
  const limit = Math.min(MAKS_LISTA, Math.max(1, Math.floor(opts.limit ?? DOMYSLNA_LISTA)));
  const zlecone = db().prepare(
    `SELECT z.id AS zadanieId, t.tw_id AS twId, t.symbol, t.nazwa, t.ean, t.unit, t.lokalizacja,
       (SELECT MAX(l.at) FROM liczenie_cykliczne l WHERE l.tw_id = t.tw_id AND l.mag_id = ?) AS ostatnioAt
     FROM zadanie_terenowe z JOIN sgt_towar t ON t.tw_id = z.tw_id
     WHERE z.zrodlo = ? AND z.rodzaj = 'weryfikacja'
       AND (z.status = 'nowe' OR (z.status = 'w_toku' AND z.przypisano_user_id IS ?))
       AND NOT EXISTS (SELECT 1 FROM liczenie_cykliczne r
         WHERE r.id = CAST(z.zrodlo_ref AS INTEGER) AND r.przez_user_id IS ?)
     ORDER BY z.utworzono_at`,
  ).all(mag(), ZRODLO, opts.userId ?? null, opts.userId ?? null) as unknown as PozycjaDoLiczenia[];
  const juz = new Set(zlecone.map((p) => Number(p.twId)));
  const reszta = Math.max(0, limit - zlecone.length);
  const cykl = reszta === 0 ? [] : (db().prepare(
    `SELECT t.tw_id AS twId, t.symbol, t.nazwa, t.ean, t.unit, t.lokalizacja,
       (SELECT MAX(l.at) FROM liczenie_cykliczne l WHERE l.tw_id = t.tw_id AND l.mag_id = s.mag_id) AS ostatnioAt,
       NULL AS zadanieId
     FROM sgt_stan s JOIN sgt_towar t ON t.tw_id = s.tw_id
     WHERE s.mag_id = ? AND s.stan <> 0
     ORDER BY ostatnioAt IS NOT NULL, ostatnioAt, t.lokalizacja, t.symbol
     LIMIT ?`,
  ).all(mag(), reszta + juz.size) as unknown as PozycjaDoLiczenia[])
    .filter((p) => !juz.has(Number(p.twId))).slice(0, reszta);
  /* Pusta lokalizacja na koniec: towar bez adresu i tak trzeba szukać. */
  const poAdresie = (a: PozycjaDoLiczenia, b: PozycjaDoLiczenia) =>
    (a.lokalizacja ? 0 : 1) - (b.lokalizacja ? 0 : 1)
    || a.lokalizacja.localeCompare(b.lokalizacja, "pl") || a.symbol.localeCompare(b.symbol, "pl");
  return [...zlecone.map(normuj), ...cykl.map(normuj).sort(poAdresie)];
}

function normuj(p: PozycjaDoLiczenia): PozycjaDoLiczenia {
  return { ...p, twId: Number(p.twId), zadanieId: p.zadanieId == null ? null : Number(p.zadanieId),
    ean: p.ean || null, lokalizacja: p.lokalizacja ?? "", ostatnioAt: p.ostatnioAt ?? null };
}

export interface TowarDoLiczenia {
  twId: number;
  symbol: string;
  nazwa: string;
  ean: string | null;
  unit: string;
  /** Wszystkie adresy towaru: miejsca, które trzeba obejść, żeby policzyć całość. */
  adresy: string[];
  /** Część towaru czeka nierozłożona w otwartej dostawie. */
  wDostawie: boolean;
  /** Biuro prosi o przeliczenie i ta osoba może je zrobić. */
  zlecenie: boolean;
  /** Regały z częściami tej zmiany; liczba całego towaru je zastąpi. */
  liczoneRegaly: string[];
}

/**
 * Towar do liczenia bez regału. Ślepy jak lista regału: adresy tak, stan nie.
 * Adresy bierzemy z kolejki, gdy zmiana czeka, bo kartoteka z importu bywa
 * o minutę starsza, a człowiek ma obejść miejsca, które są teraz.
 */
export function towarDoLiczenia(twId: number, userId: number): TowarDoLiczenia {
  const t = db().prepare("SELECT tw_id, symbol, nazwa, ean, unit, lokalizacja FROM sgt_towar WHERE tw_id = ?").get(twId) as
    { tw_id: number; symbol: string; nazwa: string; ean: string | null; unit: string | null; lokalizacja: string | null } | undefined;
  if (!t) throw new Error("Nie znaleziono towaru");
  const granica = new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString();
  const czesci = db().prepare(
    "SELECT DISTINCT lokalizacja FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND at >= ? AND liczenie_id IS NULL ORDER BY lokalizacja",
  ).all(twId, mag(), granica) as Array<{ lokalizacja: string }>;
  return {
    twId: Number(t.tw_id),
    symbol: t.symbol,
    nazwa: t.nazwa ?? "",
    ean: t.ean || null,
    unit: t.unit || "szt.",
    adresy: parseLocs(poleWKolejce(twId) ?? t.lokalizacja ?? "").map((l) => l.toUpperCase()),
    wDostawie: wDostawie(twId),
    zlecenie: zlecenieDlaRegalu(twId, userId) != null,
    liczoneRegaly: czesci.map((c) => c.lokalizacja),
  };
}
