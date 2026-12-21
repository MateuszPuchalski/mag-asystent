import { db, transaction } from "../db/db.js";
import {
  sprawdzZadanie, zlecenieDlaRegalu, OKNO_CZESCI_H, mag, oczekiwaneNaMag, TOLERANCJA,
  OKNO_POWTORKI_MIN, teraz, ZRODLO,
} from "./liczenie-wspolne.js";
import { logEvent } from "./events.js";
import { zadanie, wezZadanie, wykonajZadanie } from "./zadania-terenowe.js";
import {
  przywrocAdres, dopisanieRegalu, usunAdresPoZerze, odwolajDopisanie,
} from "./liczenie-adresy.js";
import { parseLocs } from "../locs.js";

/* ── Liczenie: zapis liczby i jej cofnięcie ──────────────────────────────────
   Cały towar albo jeden regał, na żywo albo z bufora kolektora. Jedyny plik
   liczenia, który przyjmuje liczbę z hali.                                    */

const MAKS_ILOSC = 1_000_000;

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
