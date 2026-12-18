import { db, transaction } from "../db/db.js";
import { config } from "../config.js";
import { subiekt } from "../context.js";
import { logEvent } from "./events.js";
import { pendingMmByTw } from "./stock.js";
import { dokumentySprzedazyZId } from "./faktury.js";
import { parseLocs } from "../locs.js";
import { getProductsByLocation, listLocations, pendingLocChanges, validateLocationCode } from "./locations.js";
import { enqueueSetLocation } from "./queue.js";
import { utworzZadanie, wezZadanie, wykonajZadanie, zadanie } from "./zadania-terenowe.js";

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

/** Ile minut po pierwszym liczeniu drugie liczy się jako POWTÓRKA tamtego. */
const OKNO_POWTORKI_MIN = 15;
const DOMYSLNA_LISTA = 20;
const MAKS_LISTA = 50;
/* Ilości bywają ułamkowe (metry węża, kilogramy nawozu), więc porównujemy
   z tolerancją zaokrąglenia, a nie operatorem równości. */
const TOLERANCJA = 1e-6;
const MAKS_ILOSC = 1_000_000;
const ZRODLO = "liczenie";

const mag = () => config.magId.MAG;
const teraz = () => new Date().toISOString();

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

export interface WynikLiczenia {
  /** Numer liczenia; `null`, gdy zapisano dopiero część z jednego regału. */
  id: number | null;
  twId: number;
  /** `true`, gdy liczba zgadza się z oczekiwaną; `null` przy części. */
  zgodne: boolean | null;
  /**
   * Kolektor prosi o drugie liczenie. Tylko przy różnicy i tylko raz:
   * pomyłka w liczeniu jest częstsza niż brak na półce, a druga różnica
   * z rzędu to już sprawa dla biura, nie trzecie liczenie.
   */
  przelicz: boolean;
  /** `true`, gdy towar ma jeszcze niepoliczone adresy i porównania nie było. */
  czesciowe: boolean;
  /** Adresy towaru, których w tej zmianie jeszcze nie policzono. */
  pozostaleAdresy: string[];
  /** Regał, który to zero zdjęło z lokalizacji towaru; kolektor mówi to wprost. */
  adresUsuniety?: string | null;
  /** Regał dopisany towarowi spoza kartoteki tego regału. */
  adresDopisany?: string | null;
  /** Powód, dla którego regału NIE dopisano, choć towar tu leży. */
  adresNiedopisany?: string | null;
}

export function zapiszLiczenie(
  input: { twId: number; ilosc: number; zadanieId?: number | null; lokalizacja?: string | null; liczonoAt?: string | null },
  autor: { id: number; name: string },
): WynikLiczenia {
  const zBufora = sprawdzBufor(input.liczonoAt);
  const twId = Number(input.twId);
  const ilosc = Number(input.ilosc);
  if (input.ilosc == null || !Number.isFinite(ilosc) || ilosc < 0) throw new Error("Ilość musi być liczbą nieujemną");
  if (ilosc > MAKS_ILOSC) throw new Error("Ilość jest nierealnie duża — sprawdź, czy to nie kod kreskowy");
  const towar = db().prepare("SELECT lokalizacja FROM sgt_towar WHERE tw_id = ?").get(twId) as { lokalizacja: string } | undefined;
  if (!towar) throw new Error("Nie znaleziono towaru");
  const zad = input.zadanieId != null ? sprawdzZadanie(Number(input.zadanieId), twId, autor.id) : null;
  const kod = (input.lokalizacja ?? "").trim().toUpperCase();
  if (kod) return zapiszCzesc(twId, ilosc, kod, towar.lokalizacja ?? "", zad, autor, zBufora);
  return calyTowar(twId, ilosc, towar.lokalizacja ?? "", zad, autor, zBufora);
}

/* ── LICZENIE CAŁEGO TOWARU, BEZ REGAŁU ─────────────────────────────────────
   Skan towaru bez etykiety regału. Człowiek liczy sztuki ze wszystkich
   miejsc, a serwer porównuje je z całym stanem, jak przy każdym wyniku.

   ADRESÓW NIE ZMIENIA. Zero przy regale zdejmuje adres, bo etykieta mówi,
   gdzie stał człowiek. Bez etykiety nie wiemy, które miejsce jest puste,
   a zgadywanie posłałoby zbieracza tam, gdzie towaru nie ma.

   Otwarte części z regałów tej zmiany zamyka ta liczba. Obejmuje wszystkie
   miejsca, więc część dodana później złożyłaby sumę z dwóch różnych liczeń.
   Przy prośbie o przeliczenie zostają, jak przy regale. COFNIJ otwiera je
   z powrotem (`cofnijWTx`). Zlecenie biura zamyka tak samo jak regał.   */
const calyTowar = (...a: Parameters<typeof calyTowarWTx>) => transaction(db(), calyTowarWTx)(...a);

function calyTowarWTx(
  twId: number, ilosc: number, lokalizacjaTowaru: string, zad: number | null,
  autor: { id: number; name: string }, zBufora: boolean,
): WynikLiczenia {
  const w = ostateczne(twId, ilosc, lokalizacjaTowaru, zad ?? zlecenieDlaRegalu(twId, autor.id), autor, zBufora);
  if (!w.przelicz) {
    const granica = new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString();
    db().prepare("UPDATE liczenie_czesc SET liczenie_id = ? WHERE tw_id = ? AND mag_id = ? AND at >= ? AND liczenie_id IS NULL")
      .run(w.id, twId, mag(), granica);
  }
  return { ...w, czesciowe: false, pozostaleAdresy: [] };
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

/* ── LICZENIE Z BUFORA (bez Wi-Fi) ──────────────────────────────────────────
   Kolektor bez zasięgu trzyma wynik i wysyła go później z chwilą liczenia.
   Stan porównujemy z TERAZ, bo stanu z przeszłości nie znamy. Dlatego
   bufor ma krótkie okno: po pół godzinie ruch w magazynie robi z porównania
   loterię, więc serwer odmawia, a towar wraca do cyklu.

   Wynik z bufora nie prosi o powtórkę. Magazynier stoi już gdzie indziej,
   a prośba przyszłaby do niego jako zagadka bez kontekstu. */
const OKNO_BUFORA_MIN = 30;

function sprawdzBufor(liczonoAt: string | null | undefined): boolean {
  if (liczonoAt == null || liczonoAt === "") return false;
  const t = Date.parse(liczonoAt);
  if (!Number.isFinite(t)) throw new Error("Nieczytelna chwila liczenia");
  if (Date.now() - t > OKNO_BUFORA_MIN * 60_000) {
    throw new Error(`Liczenie czekało bez sieci dłużej niż ${OKNO_BUFORA_MIN} min, więc nie da się go porównać. Towar wróci na listę.`);
  }
  return true;
}

/** Liczenie całego towaru: porównanie, zapis, powtórka i zadanie biura. */
function ostateczne(
  twId: number, ilosc: number, lokalizacja: string, zad: number | null, autor: { id: number; name: string },
  zBufora = false,
): { id: number; twId: number; zgodne: boolean; przelicz: boolean } {
  const { stanSgt, rezSgt, wKolejce, zebrane, oczekiwano } = oczekiwaneNaMag(twId);
  const zgodne = Math.abs(ilosc - oczekiwano) < TOLERANCJA;
  const granica = new Date(Date.now() - OKNO_POWTORKI_MIN * 60_000).toISOString();
  const powtorka = !!db().prepare(
    "SELECT 1 FROM liczenie_cykliczne WHERE tw_id = ? AND mag_id = ? AND at >= ?",
  ).get(twId, mag(), granica);
  const przelicz = !zgodne && !powtorka && !zBufora;

  const id = Number(db().prepare(
    `INSERT INTO liczenie_cykliczne(tw_id, mag_id, policzono, oczekiwano, stan_sgt, rez_sgt, w_kolejce, zebrane_niewydane,
       lokalizacja, zadanie_id, at, przez, przez_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(twId, mag(), ilosc, oczekiwano, stanSgt, rezSgt, wKolejce, zebrane, lokalizacja, zad, teraz(), autor.name, autor.id)
    .lastInsertRowid);
  logEvent("liczenie_cykliczne", autor.name, twId, { liczenieId: id, policzono: ilosc, oczekiwano, zgodne, zBufora });

  /* Zadanie zamyka dopiero liczenie OSTATECZNE. Po prośbie o powtórkę
     zostaje przejęte, żeby drugi magazynier nie liczył tego samego. */
  if (zad != null) {
    if (zadanie(zad)?.status === "nowe") wezZadanie(zad, autor);
    if (!przelicz) {
      wykonajZadanie(zad, `Policzono ${ilosc} (oczekiwano ${oczekiwano}). ${zgodne ? "Zgadza się." : "Różnica zostaje do rozliczenia."}`, autor);
    }
  }
  return { id, twId, zgodne, przelicz };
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
const OKNO_CZESCI_H = 12;

const zapiszCzesc = (...a: Parameters<typeof zapiszCzescWTx>) => transaction(db(), zapiszCzescWTx)(...a);

function zapiszCzescWTx(
  twId: number, ilosc: number, kod: string, lokalizacjaTowaru: string, zad: number | null,
  autor: { id: number; name: string }, zBufora = false,
): WynikLiczenia {
  if (kod.length > 40) throw new Error("Kod regału jest za długi");
  const granica = new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString();
  const otwarte = `tw_id = ? AND mag_id = ? AND at >= ? AND liczenie_id IS NULL`;
  const poprzednia = db().prepare(`SELECT lok_queue_id, dopis_queue_id FROM liczenie_czesc WHERE ${otwarte} AND lokalizacja = ?`)
    .all(twId, mag(), granica, kod) as Array<{ lok_queue_id: number | null; dopis_queue_id: number | null }>;
  // przeliczenie z liczbą większą od zera odwołuje usunięcie adresu po wcześniejszym zerze
  const adresPrzywrocony = poprzednia.some((c) => c.lok_queue_id != null && ilosc > 0
    && przywrocAdres(Number(c.lok_queue_id), twId, kod, autor.name) !== "bez_zmian");
  db().prepare(`DELETE FROM liczenie_czesc WHERE ${otwarte} AND lokalizacja = ?`).run(twId, mag(), granica, kod);
  const zZera = poprzednia.find((c) => c.lok_queue_id != null)?.lok_queue_id ?? null;
  const dopis = dopisanieRegalu(twId, ilosc, kod, lokalizacjaTowaru, poprzednia, autor.name);
  /* Zero po dopisaniu odwołuje dopisanie, a nie zdejmuje adresu drugi raz:
     kartoteka po imporcie już go zna, więc obie drogi zakolejkowałyby to samo. */
  const lokQueueId = ilosc === 0 && !dopis.odwolano
    ? (zZera ?? usunAdresPoZerze(twId, kod, lokalizacjaTowaru, autor.name)) : null;
  db().prepare(`INSERT INTO liczenie_czesc(tw_id, mag_id, lokalizacja, ilosc, at, przez, przez_user_id, lok_queue_id, dopis_queue_id)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(twId, mag(), kod, ilosc, teraz(), autor.name, autor.id, lokQueueId, dopis.queueId);
  const czesci = db().prepare(`SELECT lokalizacja, ilosc FROM liczenie_czesc WHERE ${otwarte}`)
    .all(twId, mag(), granica) as Array<{ lokalizacja: string; ilosc: number }>;
  const policzone = new Set(czesci.map((c) => c.lokalizacja));
  const pozostaleAdresy = parseLocs(lokalizacjaTowaru).map((l) => l.toUpperCase()).filter((l) => !policzone.has(l));
  logEvent("liczenie_czesc", autor.name, twId, {
    lokalizacja: kod, ilosc, pozostaleAdresy,
    ...(lokQueueId != null ? { adresUsuniety: lokQueueId } : {}),
    ...(adresPrzywrocony ? { adresPrzywrocony: true } : {}),
    ...(dopis.nowy != null ? { adresDopisany: dopis.nowy } : {}),
    ...(dopis.powod ? { adresNiedopisany: dopis.powod } : {}),
  });
  const adresUsuniety = lokQueueId != null ? kod : null;
  // pola tylko, gdy coś się stało: odpowiedź na zwykłą liczbę zostaje bez zmian
  const oDopisie = {
    ...(dopis.nowy != null ? { adresDopisany: kod } : {}),
    ...(dopis.powod ? { adresNiedopisany: dopis.powod } : {}),
  };
  if (pozostaleAdresy.length) {
    return { id: null, twId, zgodne: null, przelicz: false, czesciowe: true, pozostaleAdresy, adresUsuniety, ...oDopisie };
  }

  const suma = czesci.reduce((a, c) => a + Number(c.ilosc), 0);
  const w = ostateczne(twId, suma, lokalizacjaTowaru, zad ?? zlecenieDlaRegalu(twId, autor.id), autor, zBufora);
  /* Przy prośbie o powtórkę części zostają otwarte: magazynier przeliczy
     jeden regał, a reszta wejdzie do sumy jeszcze raz. */
  if (!w.przelicz) {
    db().prepare(`UPDATE liczenie_czesc SET liczenie_id = ? WHERE ${otwarte}`).run(w.id, twId, mag(), granica);
    return { ...w, czesciowe: false, pozostaleAdresy: [], adresUsuniety, ...oDopisie };
  }
  /* Prośba o przeliczenie mówi, że któraś liczba jest podejrzana, także
     zero. Zdjęty adres ukryłby towar z listy regału i przeliczenie stałoby
     się niemożliwe. Wracamy więc do adresów sprzed zer, a drugie zero
     po przeliczeniu zdejmie adres już bez prośby. */
  const zdjete = db().prepare(`SELECT id, lokalizacja, lok_queue_id FROM liczenie_czesc WHERE ${otwarte} AND lok_queue_id IS NOT NULL`)
    .all(twId, mag(), granica) as Array<{ id: number; lokalizacja: string; lok_queue_id: number }>;
  for (const c of zdjete) {
    przywrocAdres(Number(c.lok_queue_id), twId, c.lokalizacja, autor.name);
    db().prepare("UPDATE liczenie_czesc SET lok_queue_id = NULL WHERE id = ?").run(c.id);
  }
  if (zdjete.length) logEvent("liczenie_czesc", autor.name, twId, { lokalizacja: kod, adresyWstrzymane: zdjete.map((c) => c.lokalizacja) });
  return { ...w, czesciowe: false, pozostaleAdresy: [], adresUsuniety: null, ...oDopisie };
}

/* ── COFNIĘCIE POMYŁKOWEJ LICZBY ─────────────────────────────────────────────
   Klawisz „Gotowe" zapisuje od razu, więc literówka trafia na serwer, zanim
   człowiek ją zobaczy. Kolektor pokazuje zapisaną liczbę i daje COFNIJ.

   TYLKO SWOJE, ŚWIEŻE I NAJNOWSZE. Dziesięć minut wystarcza, żeby zauważyć
   pomyłkę przy tej samej półce, a nie pozwala przepisywać historii. Cudzego
   liczenia nie cofa nikt z hali: to robota biura, z uwagą przy różnicy.

   Wiersz liczenia znika, ale ślad zostaje w dzienniku ze starą liczbą.
   Części z innych regałów wracają do otwartych, bo suma była dobra poza
   tą jedną liczbą. Część z regału, przy którym stoi człowiek, znika.

   Zlecenia biura, które ta liczba zamknęła, nie otwieramy z powrotem. Biuro
   mogło już przeczytać wynik, więc poprawka idzie przez biuro.          */
const OKNO_COFNIECIA_MIN = 10;

export function cofnijLiczenie(
  input: { twId: number; lokalizacja?: string | null },
  autor: { id: number; name: string },
): { cofnieto: "liczenie" | "czesc" } {
  // cofnięcie części może też odwołać usunięcie adresu, więc wszystko albo nic
  return transaction(db(), cofnijWTx)(input, autor);
}

function cofnijWTx(
  input: { twId: number; lokalizacja?: string | null },
  autor: { id: number; name: string },
): { cofnieto: "liczenie" | "czesc" } {
  const twId = Number(input.twId);
  if (!Number.isFinite(twId)) throw new Error("Brak towaru do cofnięcia");
  const kod = (input.lokalizacja ?? "").trim().toUpperCase();
  const granica = new Date(Date.now() - OKNO_COFNIECIA_MIN * 60_000).toISOString();
  const nie = `Nie ma tu Twojego liczenia z ostatnich ${OKNO_COFNIECIA_MIN} minut. Poprawkę zrobi biuro`;

  const w = db().prepare(
    `SELECT id, policzono, oczekiwano, zadanie_id, at, przez_user_id, rozliczono_at FROM liczenie_cykliczne
     WHERE tw_id = ? AND mag_id = ? ORDER BY id DESC LIMIT 1`,
  ).get(twId, mag()) as { id: number; policzono: number; oczekiwano: number; zadanie_id: number | null; at: string;
    przez_user_id: number | null; rozliczono_at: string | null } | undefined;
  if (w && w.przez_user_id === autor.id && w.at >= granica && !w.rozliczono_at) {
    if (w.zadanie_id != null && zadanie(Number(w.zadanie_id))?.status === "wykonane") {
      throw new Error("Ta liczba zamknęła zlecenie biura. Powiedz biuru, że liczba jest zła");
    }
    const zlecone = db().prepare("SELECT 1 FROM zadanie_terenowe WHERE zrodlo = ? AND zrodlo_ref = ?").get(ZRODLO, String(w.id));
    if (zlecone) throw new Error("Biuro zleciło już przeliczenie tej liczby. Poprawkę zrobi biuro");
    db().prepare("UPDATE liczenie_czesc SET liczenie_id = NULL WHERE liczenie_id = ?").run(w.id);
    if (kod) usunCzesc(twId, kod, autor, granica);
    db().prepare("DELETE FROM liczenie_cykliczne WHERE id = ?").run(w.id);
    logEvent("liczenie_cofniete", autor.name, twId,
      { liczenieId: Number(w.id), policzono: w.policzono, oczekiwano: w.oczekiwano, lokalizacja: kod || null });
    return { cofnieto: "liczenie" };
  }
  if (kod && usunCzesc(twId, kod, autor, granica)) {
    logEvent("liczenie_cofniete", autor.name, twId, { liczenieId: null, lokalizacja: kod });
    return { cofnieto: "czesc" };
  }
  throw new Error(nie);
}

/** Otwarta część tego regału, liczona przez tę osobę po `granica`. Zero oddaje też adres. */
function usunCzesc(twId: number, kod: string, autor: { id: number; name: string }, granica: string): boolean {
  const czesci = db().prepare(
    `SELECT id, lok_queue_id, dopis_queue_id FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND lokalizacja = ? AND przez_user_id = ?
       AND at >= ? AND liczenie_id IS NULL`,
  ).all(twId, mag(), kod, autor.id, granica) as Array<{ id: number; lok_queue_id: number | null; dopis_queue_id: number | null }>;
  for (const c of czesci) {
    if (c.lok_queue_id != null) przywrocAdres(Number(c.lok_queue_id), twId, kod, autor.name);
    if (c.dopis_queue_id != null) odwolajDopisanie(Number(c.dopis_queue_id), twId, kod, autor.name);
    db().prepare("DELETE FROM liczenie_czesc WHERE id = ?").run(c.id);
  }
  return czesci.length > 0;
}

/* ── ZERO NA REGALE USUWA ADRES ──────────────────────────────────────────────
   Decyzja właściciela: towaru, którego nie ma na regale, nie trzymamy pod tym
   adresem. Inaczej kartoteka dalej posyła zbieracza w puste miejsce.
   Usuwamy od razu, bo przycisk zera jest celowy, a COFNIJ i przeliczenie
   z liczbą odwracają usunięcie.

   Ten sam zapis lokalizacji co na karcie towaru: zadanie `set_location`
   w kolejce, ze śladem w dzienniku. Pomijamy, gdy adres tego towaru już
   czeka na zmianę: pole po sklejeniu nadpisałoby cudzy zapis. */
function usunAdresPoZerze(twId: number, kod: string, lokalizacjaTowaru: string, kto: string): number | null {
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
function przywrocAdres(queueId: number, twId: number, kod: string, kto: string): "anulowane" | "dopisane" | "bez_zmian" {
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

function dopisanieRegalu(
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
function poleWKolejce(twId: number): string | null {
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
function odwolajDopisanie(queueId: number, twId: number, kod: string, kto: string): void {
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

/**
 * Otwarte zlecenie przeliczenia od biura, które to liczenie może zamknąć.
 * Regał liczy towar w całości, więc zlecenie nie musi czekać na listę.
 * Pomija zlecenie, którego ta osoba nie może wziąć (sama znalazła różnicę).
 */
function zlecenieDlaRegalu(twId: number, userId: number): number | null {
  const r = db().prepare(
    `SELECT id FROM zadanie_terenowe WHERE zrodlo = ? AND rodzaj = 'weryfikacja' AND tw_id = ?
       AND (status = 'nowe' OR (status = 'w_toku' AND przypisano_user_id = ?)) ORDER BY id LIMIT 1`,
  ).get(ZRODLO, twId, userId) as { id: number } | undefined;
  if (!r) return null;
  try { return sprawdzZadanie(Number(r.id), twId, userId); } catch { return null; }
}

/* ── LICZENIE PRZY OKAZJI ───────────────────────────────────────────────────
   Magazynier i tak stoi przy półce, gdy odkłada albo pobiera towar. Jeśli
   ten towar czeka w cyklu, kolektor proponuje policzyć go od razu, na tym
   adresie. Cykl zapełnia się wtedy bez dodatkowego chodzenia.

   PRÓG PÓŁ ROKU, nie „każdy towar". Pytanie przy każdym odłożeniu nauczyłoby
   odruchowego „pomiń", a wtedy nie działałoby już nigdy. Pół roku daje cztery
   okazje w cyklu dwóch lat, a reszta przychodzi z listy dziennej.        */
const PRZY_OKAZJI_DNI = 180;

export function przyOkazji(twId: number, lokalizacja: string | null, userId: number): { policz: boolean; powod: "zlecenie" | "cykl" | null } {
  if (zlecenieDlaRegalu(twId, userId) != null) return { policz: true, powod: "zlecenie" };
  const stan = db().prepare("SELECT stan FROM sgt_stan WHERE tw_id = ? AND mag_id = ?").get(twId, mag()) as { stan: number } | undefined;
  if (!stan || Number(stan.stan) === 0) return { policz: false, powod: null };
  /* Towar z rezerwacją bywa w trakcie kompletacji, a z dostawą częściowo
     jeszcze poza regałem. Liczba „przy okazji” dałaby wtedy pozorną różnicę
     i przeliczenie bez powodu. Cykl weźmie je przy liczeniu regału. */
  if (db().prepare("SELECT 1 FROM sgt_stan WHERE tw_id = ? AND mag_id = ? AND stan_rez > 0").get(twId, mag())
    || wDostawie(twId)) return { policz: false, powod: null };
  const kod = (lokalizacja ?? "").trim().toUpperCase();
  const granicaCzesci = new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString();
  if (kod && db().prepare("SELECT 1 FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND lokalizacja = ? AND at >= ?")
    .get(twId, mag(), kod, granicaCzesci)) return { policz: false, powod: null };
  const granica = new Date(Date.now() - PRZY_OKAZJI_DNI * 86_400_000).toISOString();
  const swieze = db().prepare("SELECT 1 FROM liczenie_cykliczne WHERE tw_id = ? AND mag_id = ? AND at >= ?").get(twId, mag(), granica);
  return swieze ? { policz: false, powod: null } : { policz: true, powod: "cykl" };
}

export interface PozycjaRegalu {
  twId: number;
  symbol: string;
  nazwa: string;
  ean: string | null;
  unit: string;
  /** Pozostałe adresy towaru: tyle jeszcze trzeba obejść, zanim będzie wynik. */
  inneAdresy: string[];
  /** Towar policzono tu niedawno (część z tego regału albo całe liczenie). */
  policzonoTu: boolean;
  /** Kiedy, ISO; kolektor mówi datę, gdy to nie dziś. `null` przy niepoliczonym. */
  policzonoAt: string | null;
  /** Serwer czeka na drugie liczenie tego towaru z tego regału. */
  przeliczTu: boolean;
  /** Część towaru czeka nierozłożona w otwartej dostawie. */
  wDostawie: boolean;
}

/**
 * Towary na regale, bez stanów: liczenie zostaje ślepe także w tym trybie.
 * Towar z zerowym stanem też tu stoi, bo regał liczy się cały. Towar na
 * półce przy zerze w Subiekcie to właśnie różnica, której cykl nie złapie.
 */
export function listaRegalu(kodRegalu: string): { kod: string; pozycje: PozycjaRegalu[] } {
  const kod = kodRegalu.trim().toUpperCase();
  if (!kod) throw new Error("Zeskanuj etykietę regału");
  const granica = new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString();
  /* Policzony regał to policzony na dłużej niż jedną zmianę. Okno zmiany
     przy powrocie następnego dnia pokazywało cały regał jako do liczenia,
     a cykl ma dwa lata. Próg ten sam co „przy okazji”: towar świeży tam
     jest świeży i tu, a starszy wraca do kolejki regału. */
  const granicaSwiezych = new Date(Date.now() - PRZY_OKAZJI_DNI * 86_400_000).toISOString();
  const czescTu = db().prepare("SELECT MAX(at) AS at FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND lokalizacja = ? AND at >= ?");
  const caly = db().prepare("SELECT MAX(at) AS at FROM liczenie_cykliczne WHERE tw_id = ? AND mag_id = ? AND at >= ?");
  const policzono = (twId: number): string | null => {
    const a = (czescTu.get(twId, mag(), kod, granicaSwiezych) as { at: string | null }).at;
    const b = (caly.get(twId, mag(), granicaSwiezych) as { at: string | null }).at;
    return a && b ? (a > b ? a : b) : (a ?? b);
  };
  const jednostka = db().prepare("SELECT unit FROM sgt_towar WHERE tw_id = ?");
  /* Prośba o przeliczenie czeka, gdy otwarta część z tego regału poprzedza
     świeże porównanie z różnicą. Bez tej flagi powrót na regał pokazałby
     towar jako policzony i prośba przepadłaby po cichu. */
  const przeliczTu = db().prepare(
    `SELECT 1 FROM liczenie_czesc c JOIN liczenie_cykliczne l ON l.tw_id = c.tw_id AND l.mag_id = c.mag_id
     WHERE c.tw_id = ? AND c.mag_id = ? AND c.lokalizacja = ? AND c.liczenie_id IS NULL AND c.at >= ?
       AND l.at >= c.at AND l.at >= ? AND ABS(l.policzono - l.oczekiwano) >= ?
       AND l.id = (SELECT MAX(id) FROM liczenie_cykliczne WHERE tw_id = c.tw_id AND mag_id = c.mag_id)`);
  const granicaPowtorki = new Date(Date.now() - OKNO_POWTORKI_MIN * 60_000).toISOString();
  const rezerwacja = db().prepare("SELECT 1 FROM sgt_stan WHERE tw_id = ? AND mag_id = ? AND stan_rez > 0");
  /* Towar, który właśnie z tego regału schodzi, już tu nie stoi. */
  const pozycje = getProductsByLocation(kod).filter((p) => p.pendingHere !== "remove").map((p) => {
    const policzonoAt = policzono(Number(p.id));
    return {
    twId: Number(p.id),
    symbol: p.sym,
    nazwa: p.name,
    ean: p.ean || null,
    unit: (jednostka.get(p.id) as { unit: string } | undefined)?.unit ?? "szt.",
    inneAdresy: p.locs.map((l) => l.toUpperCase()).filter((l) => l !== kod),
    policzonoTu: policzonoAt != null,
    policzonoAt,
    przeliczTu: !!przeliczTu.get(p.id, mag(), kod, granica, granicaPowtorki, TOLERANCJA),
    // znacznik bez ilości, więc liczenie zostaje ślepe
    wDostawie: wDostawie(Number(p.id)),
  }; }).map((p) => (p.przeliczTu ? { ...p, policzonoTu: false } : p));
  /* Najpierw towary bez rezerwacji i bez dostawy: ich liczba porównuje się
     czysto. Z rezerwacją bywa w trakcie kompletacji, więc idzie na koniec.
     Sama kolejność niczego nie zdradza, kolektor nie dostaje flagi rezerwacji. */
  const pozniej = new Map(pozycje.map((p) => [p.twId, rezerwacja.get(p.twId, mag()) || p.wDostawie ? 1 : 0]));
  pozycje.sort((a, b) => pozniej.get(a.twId)! - pozniej.get(b.twId)!);
  return { kod, pozycje };
}

function sprawdzZadanie(zadanieId: number, twId: number, userId: number): number {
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

export interface RoznicaLiczenia {
  id: number;
  twId: number;
  symbol: string;
  nazwa: string;
  unit: string;
  lokalizacja: string;
  policzono: number;
  oczekiwano: number;
  stanSgt: number;
  /**
   * Rezerwacja w chwili liczenia. Brak nie większy niż ona to zwykle towar
   * zebrany do zamówienia, którego Subiekt jeszcze nie wydał dokumentem.
   */
  rezSgt: number;
  wKolejce: number;
  /** Zebrane w Sellasist bez dokumentu sprzedaży, już odjęte od oczekiwanego. */
  zebraneNiewydane: number;
  /** Policzono minus oczekiwano: ujemna to brak na półce. */
  roznica: number;
  /** Stan na MAG teraz, do porównania z oczekiwanym w chwili liczenia. */
  stanTeraz: number;
  at: string;
  przez: string;
  /** Ostatnie zlecenie przeliczenia tej różnicy, gdy biuro o nie poprosiło. */
  zadanieId: number | null;
  zadanieStatus: string | null;
}

export interface PodsumowanieLiczenia {
  /** Towary z niezerowym stanem na MAG, czyli cały cykl. */
  wCyklu: number;
  /** Ile z nich policzono w ostatnich 30 dniach. */
  policzone30d: number;
  /** Ile towarów policzonych w 30 dniach ma najnowsze liczenie zgodne. */
  zgodne30d: number;
  /** Towary z cyklu policzone w ostatnich dwóch latach, czyli pokryte. */
  pokryte: number;
  /** Towary z cyklu, których nie liczono nigdy. */
  nigdy: number;
  /** Pierwsze liczenie w historii, czyli start pierwszego cyklu; `null` przed nim. */
  cyklOd: string | null;
  /** Do kiedy pierwszy cykl musi objąć cały MAG; `null` przed pierwszym liczeniem. */
  termin: string | null;
  /** Ile różnych towarów liczono dziennie, średnio z 30 dni. */
  tempo: number;
  /** Ile towarów dziennie trzeba liczyć, żeby zdążyć przed terminem. */
  potrzeba: number;
}

export interface RozniceLiczenia {
  roznice: RoznicaLiczenia[];
  podsumowanie: PodsumowanieLiczenia;
}

/* Najnowsze liczenie każdego towaru. Starsze wiersze to historia: różnicę
   z wczoraj, którą dziś przeliczono na zgodną, zamknęła półka, nie biuro. */
const NAJNOWSZE = `SELECT l.* FROM liczenie_cykliczne l
  WHERE l.mag_id = ? AND l.id = (SELECT MAX(id) FROM liczenie_cykliczne x WHERE x.tw_id = l.tw_id AND x.mag_id = l.mag_id)`;

/** Różnice do rozstrzygnięcia przez biuro. Tylko odczyt. */
export function rozniceLiczenia(): RozniceLiczenia {
  const wiersze = db().prepare(
    `SELECT n.id, n.tw_id AS twId, t.symbol, t.nazwa, t.unit, n.lokalizacja, n.policzono, n.oczekiwano,
       n.stan_sgt AS stanSgt, n.rez_sgt AS rezSgt, n.w_kolejce AS wKolejce, n.zebrane_niewydane AS zebraneNiewydane, n.at, n.przez,
       COALESCE((SELECT s.stan FROM sgt_stan s WHERE s.tw_id = n.tw_id AND s.mag_id = n.mag_id), 0) AS stanTeraz,
       (SELECT z.id FROM zadanie_terenowe z WHERE z.zrodlo = ? AND z.zrodlo_ref = CAST(n.id AS TEXT)
          ORDER BY z.id DESC LIMIT 1) AS zadanieId
     FROM (${NAJNOWSZE}) n JOIN sgt_towar t ON t.tw_id = n.tw_id
     WHERE n.rozliczono_at IS NULL AND ABS(n.policzono - n.oczekiwano) >= ?
     ORDER BY ABS(n.policzono - n.oczekiwano) DESC, n.at`,
  ).all(ZRODLO, mag(), TOLERANCJA) as unknown as Array<Omit<RoznicaLiczenia, "roznica" | "zadanieStatus">>;
  const roznice: RoznicaLiczenia[] = wiersze.map((w) => {
    const zid = w.zadanieId == null ? null : Number(w.zadanieId);
    return { ...w, id: Number(w.id), twId: Number(w.twId), zadanieId: zid,
      zadanieStatus: zid == null ? null : zadanie(zid)?.status ?? null,
      roznica: Math.round((w.policzono - w.oczekiwano) * 1000) / 1000 };
  });
  const granica = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const p = db().prepare(
    `SELECT
       (SELECT COUNT(*) FROM sgt_stan WHERE mag_id = ? AND stan <> 0) AS wCyklu,
       (SELECT COUNT(DISTINCT l.tw_id) FROM liczenie_cykliczne l JOIN sgt_stan s ON s.tw_id = l.tw_id AND s.mag_id = l.mag_id
          WHERE l.mag_id = ? AND s.stan <> 0 AND l.at >= ?) AS policzone30d,
       (SELECT COUNT(*) FROM (${NAJNOWSZE}) n WHERE n.at >= ? AND ABS(n.policzono - n.oczekiwano) < ?) AS zgodne30d`,
  ).get(mag(), mag(), granica, mag(), granica, TOLERANCJA) as unknown as PodsumowanieLiczenia;
  return { roznice, podsumowanie: { wCyklu: Number(p.wCyklu), policzone30d: Number(p.policzone30d), zgodne30d: Number(p.zgodne30d),
    ...postepCyklu(Number(p.wCyklu), Number(p.policzone30d)) } };
}

/* ── POSTĘP CYKLU ───────────────────────────────────────────────────────────
   Ustawa o rachunkowości (art. 26 ust. 1 pkt 1) pozwala liczyć zapasy
   z ewidencją ilościową raz na dwa lata, zamiast spisu na koniec roku.
   Warunek: każdy towar policzony w tym oknie. Stąd okno 730 dni, a nie rok.

   POKRYCIE KROCZĄCE: towar jest pokryty, jeśli liczono go w ostatnich
   dwóch latach. Termin pierwszego cyklu liczymy od pierwszego liczenia,
   bo wcześniej żadnego cyklu nie było.

   TEMPO Z 30 DNI, w dniach kalendarzowych. Weekend zaniża średnią, ale
   termin też liczy się w dniach kalendarzowych, więc obie liczby są
   porównywalne.                                                         */
const CYKL_DNI = 730;

function postepCyklu(wCyklu: number, policzone30d: number) {
  const teraz = Date.now();
  const granica = new Date(teraz - CYKL_DNI * 86_400_000).toISOString();
  const r = db().prepare(
    `SELECT
       (SELECT COUNT(DISTINCT l.tw_id) FROM liczenie_cykliczne l JOIN sgt_stan s ON s.tw_id = l.tw_id AND s.mag_id = l.mag_id
          WHERE l.mag_id = ? AND s.stan <> 0 AND l.at >= ?) AS pokryte,
       (SELECT COUNT(*) FROM sgt_stan s WHERE s.mag_id = ? AND s.stan <> 0
          AND NOT EXISTS (SELECT 1 FROM liczenie_cykliczne l WHERE l.tw_id = s.tw_id AND l.mag_id = s.mag_id)) AS nigdy,
       (SELECT MIN(at) FROM liczenie_cykliczne WHERE mag_id = ?) AS cyklOd`,
  ).get(mag(), granica, mag(), mag()) as { pokryte: number; nigdy: number; cyklOd: string | null };
  const cyklOd = r.cyklOd ?? null;
  const termin = cyklOd ? new Date(Date.parse(cyklOd) + CYKL_DNI * 86_400_000).toISOString() : null;
  const zostalo = Math.max(0, wCyklu - Number(r.pokryte));
  /* Po terminie zostaje jeden dzień: wszystko, czego brakuje, jest na dziś. */
  const dni = termin ? Math.max(1, Math.ceil((Date.parse(termin) - teraz) / 86_400_000)) : CYKL_DNI;
  return {
    pokryte: Number(r.pokryte), nigdy: Number(r.nigdy), cyklOd, termin,
    tempo: Math.round((policzone30d / 30) * 10) / 10,
    potrzeba: Math.ceil(zostalo / dni),
  };
}

interface WierszLiczenia {
  tw_id: number; policzono: number; oczekiwano: number; at: string; rozliczono_at: string | null;
}

/** Wiersz, który dziś niesie różnicę towaru — inaczej rozliczać nie ma czego. */
function roznicaDoDecyzji(id: number): WierszLiczenia {
  const w = db().prepare(`SELECT n.* FROM (${NAJNOWSZE}) n WHERE n.id = ?`).get(mag(), id) as WierszLiczenia | undefined;
  if (!w) throw new Error("To liczenie nie jest najnowszym dla towaru albo nie istnieje");
  if (w.rozliczono_at) throw new Error("Różnica jest już rozliczona");
  if (Math.abs(w.policzono - w.oczekiwano) < TOLERANCJA) throw new Error("To liczenie zgadza się ze stanem");
  return w;
}

/**
 * Biuro zamyka różnicę uwagą. Uwaga obowiązkowa: „rozliczone" bez słowa
 * nie mówi za miesiąc, czy była korekta w Subiekcie, czy towar się znalazł.
 */
export function rozliczRoznice(id: number, uwaga: string, autor: { id: number; name: string }): void {
  const w = roznicaDoDecyzji(id);
  const tekst = (uwaga ?? "").trim();
  if (!tekst) throw new Error("Napisz, jak rozliczono różnicę");
  if (tekst.length > 500) throw new Error("Uwaga może mieć najwyżej 500 znaków");
  db().prepare("UPDATE liczenie_cykliczne SET rozliczono_at = ?, rozliczono_przez = ?, rozliczenie = ? WHERE id = ?")
    .run(teraz(), autor.name, tekst, id);
  logEvent("liczenie_rozliczone", autor.name, Number(w.tw_id), { liczenieId: id, uwaga: tekst });
}

/**
 * Biuro zleca przeliczenie zwykłym zadaniem `weryfikacja`. Zadanie niesie
 * własność, odesłanie z powodem i ślad w dzienniku, więc druga kolejka do
 * hali nie jest potrzebna. Kolektor stawia je na początku listy liczenia.
 */
export function zlecPrzeliczenie(id: number, autor: { id: number; name: string }) {
  const w = roznicaDoDecyzji(id);
  const otwarte = db().prepare(
    "SELECT id FROM zadanie_terenowe WHERE zrodlo = ? AND tw_id = ? AND status IN ('nowe','w_toku','odeslane')",
  ).get(ZRODLO, w.tw_id);
  if (otwarte) throw new Error("Przeliczenie tego towaru jest już zlecone");
  return utworzZadanie({
    rodzaj: "weryfikacja",
    tytul: "Przelicz towar",
    instrukcja: "Policz wszystkie sztuki na MAG we wszystkich lokalizacjach. Wynik wpisz w ekranie Liczenie.",
    /* Bez liczb: zadanie jedzie na kolektor, a ten liczy na ślepo. Liczby
       biuro ma w panelu przy różnicy. */
    kontekst: `Różnica z liczenia z ${w.at}.`,
    twId: Number(w.tw_id),
    zrodlo: ZRODLO,
    zrodloRef: String(id),
  }, autor);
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

/* ── POKRYCIE PO REGAŁACH ────────────────────────────────────────────────────
   Hala liczy regałami, więc dziurę w cyklu widać jako regał, którego dawno
   nikt nie dotknął. Datą regału jest jego ostatnia część: kolektor nie
   liczy już inaczej. Regały z kartoteki bez żadnego liczenia idą pierwsze. */
export interface PokrycieRegalu {
  kod: string;
  /** Ostatnie liczenie tego regału; `null` = nigdy. */
  ostatnio: string | null;
}

export function pokrycieRegalow(): PokrycieRegalu[] {
  const ostatnie = new Map(
    (db().prepare("SELECT lokalizacja AS kod, MAX(at) AS at FROM liczenie_czesc WHERE mag_id = ? GROUP BY lokalizacja")
      .all(mag()) as Array<{ kod: string; at: string }>).map((r) => [r.kod.toUpperCase(), r.at]),
  );
  const kody = new Set(listLocations().map((k) => k.toUpperCase()));
  return [...kody].map((kod) => ({ kod, ostatnio: ostatnie.get(kod) ?? null }))
    .sort((a, b) => (a.ostatnio ?? "").localeCompare(b.ostatnio ?? "") || a.kod.localeCompare(b.kod, "pl"));
}

/* ── TOWARY PÓŁKI DLA BIURA ──────────────────────────────────────────────────
   Biuro klika półkę na mapie i widzi, co na niej stoi według kartoteki,
   ile hala tu ostatnio naliczyła i z jakim skutkiem. Sprawdza miejsce bez
   wychodzenia do hali. Biuro nie liczy, więc stan Subiekta może tu stać:
   ślepe liczenie dotyczy kolektora. Porównanie w `liczenie_cykliczne` jest
   dla całego towaru ze wszystkich miejsc, więc różnica stoi jako różnica
   towaru, nie tej półki. */
export interface TowarPolki {
  twId: number;
  symbol: string;
  nazwa: string;
  unit: string;
  /** Stan na MAG w Subiekcie teraz. */
  stanSgt: number;
  /** Ostatnia część z tej półki: ile hala tu naliczyła; `null` = nigdy. */
  tu: { ilosc: number; at: string; przez: string } | null;
  /** Ostatnie porównanie całego towaru; `null` = towar nigdy nie zamknięty liczeniem. */
  porownanie: { policzono: number; oczekiwano: number; at: string } | null;
}

export function towaryPolki(kodPolki: string): { kod: string; towary: TowarPolki[] } {
  const kod = kodPolki.trim().toUpperCase();
  if (!kod) throw new Error("Podaj kod półki");
  const jednostka = db().prepare("SELECT unit FROM sgt_towar WHERE tw_id = ?");
  const stan = db().prepare("SELECT stan FROM sgt_stan WHERE tw_id = ? AND mag_id = ?");
  const tu = db().prepare(
    `SELECT ilosc, at, przez FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND UPPER(lokalizacja) = ?
     ORDER BY at DESC, id DESC LIMIT 1`);
  const porownanie = db().prepare(
    "SELECT policzono, oczekiwano, at FROM liczenie_cykliczne WHERE tw_id = ? AND mag_id = ? ORDER BY id DESC LIMIT 1");
  /* Towar, który właśnie z tej półki schodzi, już tu nie stoi. */
  const towary = getProductsByLocation(kod).filter((p) => p.pendingHere !== "remove").map((p) => {
    const t = tu.get(p.id, mag(), kod) as { ilosc: number; at: string; przez: string } | undefined;
    const c = porownanie.get(p.id, mag()) as { policzono: number; oczekiwano: number; at: string } | undefined;
    return {
      twId: Number(p.id),
      symbol: p.sym,
      nazwa: p.name,
      unit: (jednostka.get(p.id) as { unit: string } | undefined)?.unit ?? "szt.",
      stanSgt: Number((stan.get(p.id, mag()) as { stan: number } | undefined)?.stan ?? 0),
      tu: t ? { ilosc: Number(t.ilosc), at: t.at, przez: t.przez } : null,
      porownanie: c ? { policzono: Number(c.policzono), oczekiwano: Number(c.oczekiwano), at: c.at } : null,
    };
  });
  return { kod, towary };
}

/**
 * Czy część towaru czeka w otwartej dostawie, nierozłożona. Te sztuki stoją
 * przy rampie albo w alejce, nie na regale, więc kolektor mówi, żeby ich
 * nie doliczać. Bez ilości: liczenie zostaje ślepe.
 */
function wDostawie(twId: number): boolean {
  return !!db().prepare(
    `SELECT 1 FROM delivery_line l JOIN delivery d ON d.id = l.delivery_id
     WHERE l.tw_id = ? AND d.status = 'open' AND l.status NOT IN ('done', 'skipped') AND l.ilosc_odlozona < l.ilosc_dok`,
  ).get(twId);
}
