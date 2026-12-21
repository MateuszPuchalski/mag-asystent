import { config } from "../config.js";
import { db } from "../db/db.js";
import { dokumentySprzedazyZId } from "./faktury.js";
import { subiekt } from "../context.js";
import { pendingMmByTw } from "./stock.js";
import { zadanie } from "./zadania-terenowe.js";

/* ── Liczenie: grunt wspólny ─────────────────────────────────────────────────
   Progi, stan oczekiwany i sprawdzenie zlecenia. Nie importuje innych plików
   `liczenie-*.ts`, więc każdy może z niego czytać bez cyklu.                  */

/** Ile minut po pierwszym liczeniu drugie liczy się jako POWTÓRKA tamtego. */
export const OKNO_POWTORKI_MIN = 15;
export const MAKS_LISTA = 50;
/* Ilości bywają ułamkowe (metry węża, kilogramy nawozu), więc porównujemy
   z tolerancją zaokrąglenia, a nie operatorem równości. */
export const TOLERANCJA = 1e-6;
export const ZRODLO = "liczenie";

export const mag = () => config.magId.MAG;
export const teraz = () => new Date().toISOString();

/** Ile dni wstecz szukać zamówień zebranych, a niewydanych. */
const OKNO_ZEBRANYCH_DNI = 7;

/**
 * Sztuki towaru zebrane w Sellasist do zamówień bez FS ani PA w Subiekcie.
 *
 * Magazyn liczy w ruchu. Zebrany towar leży już w strefie wydań, a stan
 * schodzi dopiero z dokumentem sprzedaży. Bez tego odjęcia każda zbiórka
 * w toku wychodziłaby w liczeniu jako brak.
 *
 * Zamówienie bez numeru źródła pomijamy: nie da się sprawdzić, czy ma już
 * dokument, a odjęcie na ślepo dałoby fałszywą nadwyżkę na tydzień. Fałszywy
 * brak kosztuje tylko przeliczenie, nadwyżka ukryłaby prawdziwy brak.
 * Okno tygodnia, bo zamówienie zebrane dawniej i dalej bez dokumentu to
 * sprawa dla biura, nie stała poprawka stanu.
 */
export function zebraneNiewydane(twId: number, teraz = Date.now()): number {
  const t = db().prepare("SELECT symbol, ean FROM sgt_towar WHERE tw_id = ?").get(twId) as
    { symbol: string; ean: string | null } | undefined;
  if (!t) return 0;
  const granica = new Date(teraz - OKNO_ZEBRANYCH_DNI * 86_400_000).toISOString();
  const wiersze = db().prepare(
    `SELECT z.id, z.external_id AS ext, z.utworzono_at AS kupiono, SUM(MAX(p.ilosc - p.brakuje, 0)) AS ilosc
     FROM sellasist_pozycja p JOIN sellasist_zamowienie z ON z.id = p.zamowienie_id
     WHERE z.zebrano_at IS NOT NULL AND z.zebrano_at >= ? AND z.external_id IS NOT NULL
       AND (p.symbol = ? COLLATE NOCASE OR (? <> '' AND p.ean = ?))
     GROUP BY z.id`,
  ).all(granica, t.symbol, t.ean ?? "", t.ean ?? "") as Array<{ id: number; ext: string; kupiono: string | null; ilosc: number }>;
  let suma = 0;
  for (const w of wiersze) {
    if (dokumentySprzedazyZId(String(w.ext), w.kupiono, db(), teraz).length === 0) suma += Number(w.ilosc);
  }
  return suma;
}

/**
 * Stan oczekiwany na MAG: Subiekt plus to, co worker jeszcze przesunie,
 * minus to, co zebrano do zamówień bez dokumentu.
 */
export function oczekiwaneNaMag(twId: number): {
  stanSgt: number; rezSgt: number; wKolejce: number; zebrane: number; oczekiwano: number;
} {
  const { stan: stanSgt, stan_rez: rezSgt } = subiekt.getStock(twId, mag());
  const wKolejce = (pendingMmByTw({ na: mag() }).get(twId) ?? 0) - (pendingMmByTw({ z: mag() }).get(twId) ?? 0);
  const zebrane = zebraneNiewydane(twId);
  return { stanSgt, rezSgt, wKolejce, zebrane, oczekiwano: stanSgt + wKolejce - zebrane };
}

/* ── LICZENIE REGAŁAMI ───────────────────────────────────────────────────────
   Subiekt zna ilość na towar, nie na adres. Liczba z jednego regału przy
   towarze z trzech adresów to więc część, nie wynik. Serwer zbiera części
   z jednej zmiany i porównuje SUMĘ, gdy policzono każdy adres z kartoteki.

   Część z adresu spoza kartoteki (towar leżał nie tam, gdzie powinien) też
   wchodzi do sumy. Nie wstrzymuje jednak porównania, bo kartoteka o tym
   adresie nie wie i nikt by go nie domknął. Liczba większa od zera dopisuje
   ten regał do lokalizacji towaru (niżej, „TOWAR ZNALEZIONY NA REGALE").

   Drugie liczenie tego samego regału w tej zmianie ZASTĘPUJE poprzednie.
   Tak działa „policz jeszcze raz": magazynier wraca do jednego regału,
   a części z pozostałych zostają.                                         */
export const OKNO_CZESCI_H = 12;

/**
 * Otwarte zlecenie przeliczenia od biura, które to liczenie może zamknąć.
 * Regał liczy towar w całości, więc zlecenie nie musi czekać na listę.
 * Pomija zlecenie, którego ta osoba nie może wziąć (sama znalazła różnicę).
 */
export function zlecenieDlaRegalu(twId: number, userId: number): number | null {
  const r = db().prepare(
    `SELECT id FROM zadanie_terenowe WHERE zrodlo = ? AND rodzaj = 'weryfikacja' AND tw_id = ?
       AND (status = 'nowe' OR (status = 'w_toku' AND przypisano_user_id = ?)) ORDER BY id LIMIT 1`,
  ).get(ZRODLO, twId, userId) as { id: number } | undefined;
  if (!r) return null;
  try { return sprawdzZadanie(Number(r.id), twId, userId); } catch { return null; }
}

export function sprawdzZadanie(zadanieId: number, twId: number, userId: number): number {
  const z = zadanie(zadanieId);
  if (!z || z.zrodlo !== ZRODLO || z.twId !== twId) throw new Error("To zadanie nie dotyczy liczenia tego towaru");
  /* Przeliczenie zlecone przez biuro robi INNA osoba niż ta, która znalazła
     różnicę. Ten sam człowiek drugi raz liczy zwykle tak samo źle. */
  const pierwsze = db().prepare("SELECT przez_user_id FROM liczenie_cykliczne WHERE id = ?")
    .get(Number(z.zrodloRef)) as { przez_user_id: number | null } | undefined;
  if (pierwsze?.przez_user_id === userId) throw new Error("Przeliczenie robi inna osoba niż ta, która znalazła różnicę");
  if (!(z.status === "nowe" || (z.status === "w_toku" && z.przypisanoUserId === userId))) {
    throw new Error(z.status === "w_toku" ? `Przeliczenie robi już ${z.przypisanoPrzez}` : "Zadanie przeliczenia jest już zamknięte");
  }
  return zadanieId;
}
