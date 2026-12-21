import { config } from "../config.js";
import type { Db } from "../db/db.js";
import { logEvent } from "./events.js";

/* ── Koszyk zwrotów: reguły wspólne ──────────────────────────────────────────
   Rodzaj pudła, magazyn docelowy i pytanie, czy pudło wolno jeszcze zmienić.
   Nie importuje innych plików koszyka, więc każdy może z niego czytać bez
   cyklu.                                                                      */

/**
 * Do czego ten koszyk służy.
 *
 * `zwroty` idzie na regał zwrotów, `odpad` na magazyn odpadu. Różnią się
 * WYŁĄCZNIE magazynem docelowym MM — reszta drogi jest ta sama, bo fizycznie
 * to ta sama praca: biuro zbiera towar do pudła, zamyka je i wysyła na halę
 * z jednym papierem. Dwie osobne maszynerie znaczyłyby dwa miejsca, w których
 * trzeba pamiętać o bramce korekty.
 */
export type RodzajKosza = "zwroty" | "odpad";

/**
 * Magazyn docelowy MM dla tego rodzaju. `0` znaczy WYŁĄCZONY.
 *
 * Odpad bez numeru w `wertis.env` nie ma dokąd jechać, więc koszyka nie
 * zakładamy wcale — zgadnięty numer przesunąłby złom na cudzy magazyn.
 */
export const magazynDocelowy = (rodzaj: RodzajKosza): number =>
  rodzaj === "odpad" ? config.magId.ODP : config.magId.ZWROTY;

/* ── Kartoteka, której dokument MM nie ruszy ────────────────────────────────
   Koszt przesyłki w pudle odbija MM od Sfery zdaniem „Brak towaru
   w magazynie". Bramka przy zamykaniu kosza przyszłaby za późno, więc stoi
   przy dokładaniu, gdzie się to popełnia.

   Rozstrzygamy DWIEMA rzeczami, które wiemy na pewno, a nie zgadywaniem
   rodzaju kartoteki. Kolumny `tw_Rodzaj` nie ma w read-modelu i nie ma jej
   w `docs/subiekt-gt-struktura.md` — dopisanie jej do importu z pamięci to
   dokładnie ten błąd, który regułą „kształt czyta się z pliku" zamyka CLAUDE.md.

   Pierwsza: `TW_ID_PRZESYLKA` z konfiguracji. Tę kartotekę nazwał człowiek,
   a automat ZW już jej pilnuje po swojej stronie (`services/zw-automat.ts`) —
   asymetria między ZW a MM znaczyłaby, że jedna droga ją wpuszcza, a druga nie.

   Druga: brak JAKIEGOKOLWIEK wiersza stanu. Importer bierze całe `tw_Stan`,
   bez filtra magazynów, więc kartoteka prowadzona magazynowo ma tu wiersz —
   choćby z zerem. Usługa nie ma go wcale i nie zacznie mieć, bo dokument
   magazynowy jej nie dotyczy. Towar wracający ze sprzedaży ma go z definicji:
   coś, co wyszło z magazynu, jest w nim znane.                               */

/**
 * Dlaczego ta kartoteka nie wejdzie do pudła, albo `null` gdy wejdzie.
 *
 * Numer przesyłki PARAMETREM z domyślną wartością, nie odczytem w środku:
 * `config` zamarza przy imporcie, więc test bez tego nie sprawdziłby bramki,
 * nie przestawiając całego procesu. Ten sam wzorzec co `OpcjeZw`.
 */
export function powodPozaMagazynem(
  database: Db, twId: number, przesylkaTwId = config.twIdPrzesylka,
): string | null {
  if (przesylkaTwId > 0 && twId === przesylkaTwId) {
    return "to kartoteka przesyłki — koszt dostawy wraca do klienta przelewem, " +
      "a nie dokumentem magazynowym";
  }
  /* KARTOTEKI NIEZNANEJ NIE SĄDZIMY. Importer bierze wyłącznie kartoteki
     odblokowane (`tw_Zablokowany = 0`) i tylko dla nich wstawia wiersze stanu,
     więc towar ZABLOKOWANY w Subiekcie nie ma tu ani jednego wiersza — a taki
     leży na regale zwrotów najczęściej ze wszystkich. Brak stanu znaczy
     „usługa" dopiero wtedy, gdy kartotekę skądinąd znamy. */
  const znana = database.prepare("SELECT 1 AS jest FROM sgt_towar WHERE tw_id=? LIMIT 1")
    .get(twId) as { jest: number } | undefined;
  if (!znana) return null;

  const stan = database.prepare("SELECT 1 AS jest FROM sgt_stan WHERE tw_id=? LIMIT 1")
    .get(twId) as { jest: number } | undefined;
  if (!stan) {
    return "ta kartoteka nie jest prowadzona magazynowo — dokument MM nie ma " +
      "czego na niej przesunąć";
  }
  return null;
}

/**
 * Czy z tego kosza wolno jeszcze wyjmować i dokładać.
 *
 * Ta sama bramka co wyżej, tylko pytana o KOSZ, nie o pozycję — potrzebuje jej
 * ekran biura, żeby nie pokazywać przycisków, których serwer i tak nie przyjmie.
 */
export function koszDoEdycji(database: Db, koszId: number): boolean {
  const w = database.prepare(
    `SELECT k.mm_dok_id, k.mm_numer, q.status AS q_status
       FROM kosz k LEFT JOIN sfera_queue q ON q.id = k.mm_queue_id
      WHERE k.id=?`).get(koszId) as
    { mm_dok_id: number | null; mm_numer: string | null; q_status: string | null } | undefined;
  if (!w) return false;
  if (w.mm_dok_id != null || w.mm_numer != null) return false;
  return !["processing", "waiting_for_doc", "done"].includes(String(w.q_status ?? ""));
}

/**
 * Stany zadania MM, w których DOKUMENTU JESZCZE NIE MA.
 *
 * Tylko z tych wolno je zgasić przy poprawce zawartości. `done` i `processing`
 * na tej liście nie stoją i stać nie będą: przy pierwszym papier już wyszedł,
 * przy drugim może właśnie wychodzić.
 */
const MM_BEZ_DOKUMENTU = ["pending", "waiting_for_doc", "error"];

/**
 * Unieważnia zadanie MM ułożone dla poprzedniej zawartości kosza.
 *
 * Kosz bez `mm_queue_id` wraca pod `wypuscGotoweKoszyki` i dostaje świeże
 * zadanie z nową zawartością — na tym polega cała ta funkcja.
 *
 * ── GASIMY STARE ZADANIE, NIE TYLKO ODPINAMY ──────────────────────────────
 * `error` i `waiting_for_doc` też schodzą, nie tylko `pending`. Odpięte, ale
 * żywe zadanie wygląda w kolejce jak praca do odzyskania. Każde wskrzeszone
 * PONÓW wystawia WŁASNY dokument MM na to samo pudło, czyli ten sam towar
 * przesunięty kilka razy. Ślad po nieudanej próbie zostaje w `error_msg`.
 *
 * ── ZADANIE W TOKU ZATRZYMUJE CAŁĄ POPRAWKĘ ───────────────────────────────
 * `processing` znaczy, że worker trzyma to zadanie TERAZ i może być w środku
 * `Zapisz()`. Nie wolno go zgasić (dokument mógł już powstać) ani odpiąć po
 * cichu (powstanie dokument, o którym kosz nie będzie wiedział). Wołający jest
 * w transakcji, więc odmowa wycofuje całą poprawkę.
 *
 * Bramka `koszDoEdycji` odsiewa ten stan wcześniej i normalnie tu nie dojdzie.
 * Ten warunek jest drugą linią na wyścig: między sprawdzeniem bramki a tym
 * zapisem worker może zdążyć wziąć zadanie.
 */
export function uniewaznijZadanieMm(
  database: Db, koszId: number, kto: { id: number | null; name: string },
): void {
  const k = database.prepare("SELECT mm_queue_id, kod FROM kosz WHERE id=?").get(koszId) as
    { mm_queue_id: number | null; kod: string } | undefined;
  if (!k?.mm_queue_id) return;
  const z = database.prepare("SELECT status FROM sfera_queue WHERE id=?")
    .get(k.mm_queue_id) as { status: string } | undefined;
  const stan = String(z?.status ?? "");
  /* `done` to NIE „w toku": dokument już stoi, więc czekanie nic
     nie da — zawartości po MM się nie poprawia. */
  if (stan === "done") {
    throw new Error(
      `Koszyk ${k.kod} ma już wystawione MM — zawartości po dokumencie się nie poprawia. ` +
      "Różnicę przesuń w Subiekcie osobnym dokumentem.");
  }
  if (stan === "processing") {
    throw new Error(
      `Koszyk ${k.kod} ma zadanie MM w toku — dokument właśnie powstaje. ` +
      "Poczekaj, aż kolejka je domknie, i popraw zawartość dopiero wtedy.");
  }
  if (z && MM_BEZ_DOKUMENTU.includes(stan)) {
    /* `error_msg` zostaje nietknięty jako ślad po nieudanej próbie. PONÓW
       przyjmuje wyłącznie `error`, więc `cancelled` nikt już nie wskrzesi. */
    database.prepare(
      `UPDATE sfera_queue SET status='cancelled',
        processed_at=(strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id=?`).run(k.mm_queue_id);
  }
  database.prepare("UPDATE kosz SET mm_queue_id=NULL WHERE id=?").run(koszId);
  logEvent("kosz_zwrotow_mm_uniewazniona", kto.name, null,
    { koszId, queueId: k.mm_queue_id, stan: z?.status ?? null }, kto.id, database);
}
