import type { Db } from "../db/db.js";
import {
  type Wiersz, tekst, type WierszReklamacji, zWiersza, zParagonuNaWiersz, zParagonu,
  wierszeReklamacji,
} from "./reklamacje.js";
import { czyPdfZNazwy } from "./typ-podgladu.js";
import { type WierszZwrotu, listaZwrotow } from "./zwroty.js";
import {
  type SprawaZakupu, type PrzystanekDrogi, sprawyZakupu, drogaZakupu, ROZMOWA_ZAMOWIENIA,
} from "./droga-klienta.js";
import { type Zamowienie, zamowienieRozmowy } from "./zamowienia.js";
import { type StanPrzesylkiZamowienia, przesylkaZamowienia } from "./przesylka-zamowienia.js";
import { type ParagonReklamacji, paragonReklamacji } from "./paragon-reklamacji.js";
import {
  type PropozycjaWerdyktu, propozycjaZFaktow, pomylkaPotwierdzona,
} from "./werdykt-automatu.js";
import { type PaczkaKlienta, paczkaReklamacji } from "./reklamacja-paczka-opis.js";
import { type PrzypomnienieAutomatu, przypomnieniaZFaktow } from "./przypomnienia-automatu.js";
import { ofertyKartoteki } from "./dopasowanie-sku.js";
import { BladReklamacji } from "./reklamacja-zapis.js";

/* ── Jedna reklamacja w całości ──────────────────────────────────────────────
   Czat, załączniki, zamówienie i historia klienta. Kolejka tego nie niesie,
   bo na liście nikt tego nie czyta.                                        */

export interface ZalacznikReklamacji {
  id: number;
  wiadomoscId: number | null;
  nazwa: string;
  /**
   * Czy warto próbować pokazać go na osi. PODPOWIEDŹ, nie prawda.
   *
   * `PostPurchaseIssueAttachment` ma DWA pola — `fileName` i `url` — więc ani
   * typu MIME, ani stanu `SAFE` nie znamy. Rozstrzygnąć da się to wyłącznie
   * po BAJTACH, a bajty ma dopiero trasa podglądu. Ta flaga decyduje o
   * UKŁADZIE (kafel czy przycisk), a bajty decydują o wydaniu: plik, którego
   * nazwa kłamie, dostaje 415 i zostaje przy pobieraniu.
   */
  podglad: boolean;
  /**
   * Czy nazwa obiecuje PDF: panel rysuje wtedy miniaturę pierwszej strony.
   * Ta sama PODPOWIEDŹ UKŁADU co `podglad`, z tego samego powodu: bez typu
   * MIME o wydaniu rozstrzyga sygnatura `%PDF-` na trasie podglądu.
   */
  pdf: boolean;
}

/**
 * Czy nazwa pliku obiecuje obraz, który przeglądarka narysuje.
 *
 * Cztery rozszerzenia z `TYPY_PODGLADU`: `jpeg`, `png`, `gif` i `webp`.
 * `bmp` i `tiff` przeglądarki rysują nierówno albo wcale, więc zostają przy
 * pobieraniu. `webp` doszedł razem z sygnaturą w `rozpoznajMime` — od tego
 * wydania tę samą podpowiedź czyta też skrzynka, gdy Allegro nie podało
 * `mimeType`, a tam zdjęcia z Androida bywają właśnie WebP. To nie jest
 * awaria, tylko odpowiedź; rozstrzygają i tak BAJTY na trasie podglądu.
 */
export const czyObrazZNazwy = (nazwa: string | null | undefined): boolean =>
  /\.(jpe?g|png|gif|webp)$/i.test((nazwa ?? "").trim());

export interface WiadomoscReklamacji {
  id: number;
  externalId: string;
  autorLogin: string | null;
  /** BUYER, SELLER, ADMIN, SYSTEM albo FULFILLMENT. Doradca Allegro to ADMIN. */
  autorRola: string | null;
  tresc: string;
  utworzonoAt: string | null;
  /**
   * Imię agenta, który wysłał tę wiadomość z panelu, z `app_user`.
   *
   * NULL przy wiadomości spoza panelu, przy skasowanym koncie i przy każdej
   * nie naszej. Wiązanie idzie po numerze wiadomości z Allegro, bo treść
   * i czas powtarzają się między wiadomościami.
   */
  wyslalNazwa: string | null;
  zalaczniki: ZalacznikReklamacji[];
}

/** Czat sprawy w kolejności czasu, z załącznikami przy wiadomościach. */
export function czatReklamacji(database: Db, reklamacjaId: number): WiadomoscReklamacji[] {
  /* Autora zna wyłącznie skrzynka nadawcza: Allegro podpisuje każdą naszą
     wiadomość tym samym kontem sprzedawcy. Para (sprawa, numer z Allegro)
     to ten sam klucz, po którym synchronizacja scala wiadomość z osią.
     Wiadomość wysłana z Allegro wprost nie ma wiersza w kolejce, więc
     zostaje bez imienia, zamiast dostać cudze. */
  const wiersze = database.prepare(`SELECT w.*,
      CASE WHEN w.autor_rola = 'SELLER' THEN (
        SELECT u.name FROM reklamacja_outbox o
          JOIN app_user u ON u.user_id = o.created_by
         WHERE o.reklamacja_id = w.reklamacja_id
           AND o.external_message_id = w.external_id
         ORDER BY o.id LIMIT 1) END AS wyslal_nazwa
    FROM reklamacja_wiadomosc w
    WHERE w.reklamacja_id=? ORDER BY w.utworzono_at IS NULL, w.utworzono_at ASC, w.id ASC`)
    .all(reklamacjaId) as Wiersz[];
  const zalaczniki = database.prepare(
    "SELECT id, wiadomosc_id, nazwa FROM reklamacja_zalacznik WHERE reklamacja_id=? ORDER BY id",
  ).all(reklamacjaId) as Wiersz[];
  return wiersze.map((w) => ({
    id: Number(w.id),
    externalId: String(w.external_id),
    autorLogin: tekst(w.autor_login),
    autorRola: tekst(w.autor_rola),
    tresc: String(w.tresc ?? ""),
    utworzonoAt: tekst(w.utworzono_at),
    wyslalNazwa: tekst(w.wyslal_nazwa),
    zalaczniki: zalaczniki.filter((z) => Number(z.wiadomosc_id) === Number(w.id))
      .map((z) => ({
        id: Number(z.id), wiadomoscId: Number(z.wiadomosc_id), nazwa: String(z.nazwa ?? ""),
        podglad: czyObrazZNazwy(z.nazwa as string),
        pdf: czyPdfZNazwy(z.nazwa as string),
      })),
  }));
}

/** Załączniki samej sprawy — te spoza rozmowy. */
export function zalacznikiSprawy(database: Db, reklamacjaId: number): ZalacznikReklamacji[] {
  return (database.prepare(
    `SELECT id, wiadomosc_id, nazwa FROM reklamacja_zalacznik
      WHERE reklamacja_id=? AND wiadomosc_id IS NULL ORDER BY id`,
  ).all(reklamacjaId) as Wiersz[]).map((z) => ({
    id: Number(z.id), wiadomoscId: null, nazwa: String(z.nazwa ?? ""),
    podglad: czyObrazZNazwy(z.nazwa as string),
    pdf: czyPdfZNazwy(z.nazwa as string),
  }));
}

export interface RozmowaZakupu {
  id: number;
  temat: string | null;
  status: string;
  ostatniaAt: string | null;
}

export interface SzczegolReklamacji {
  reklamacja: WierszReklamacji;
  czat: WiadomoscReklamacji[];
  zalaczniki: ZalacznikReklamacji[];
  /** Zwroty tego samego zamówienia — ta sama funkcja co w kolejce zwrotów. */
  zwroty: WierszZwrotu[];
  /** Rozmowy o tym samym zakupie; po loginie kupującego NIE dobieramy. */
  rozmowy: RozmowaZakupu[];
  /** Inne reklamacje tego zakupu — bez tej sprawy (S1 spoiwa). */
  sprawy: SprawaZakupu[];
  /** Droga zakupu przez cztery kolejki, w kolejności czasu (S3 spoiwa). */
  droga: PrzystanekDrogi[];
  /** Zamówienie z pozycjami i cenami; `null` = jeszcze niepobrane. */
  zamowienie: Zamowienie | null;
  /** Co wiemy o paczce do klienta; `null` = nie ma zamówienia. */
  przesylka: StanPrzesylkiZamowienia | null;
  /* Ile razy TO SAMO już się zdarzyło — patrz `historiaSprawy`. */
  historia: HistoriaSprawy;
  /**
   * FS i PA zamówienia z Subiekta z pozycjami i sporną pozycją; bez dokumentu
   * sam powód braku. Tylko w szczególe: kolejka czytałaby pozycje setek
   * dokumentów, a symbol z dokumentu jest potrzebny przy jednej sprawie.
   */
  paragon: ParagonReklamacji;
  /**
   * Co orzekłby automat (tryb cienia). Czysty odczyt reguł z
   * `werdykt-automatu.ts`; werdykt dalej wysyła człowiek.
   */
  automat: PropozycjaWerdyktu;
  /** Paczka, którą klient odsyła; `null` = nikt nie uzgodnił odesłania. */
  paczka: PaczkaKlienta | null;
  /**
   * Co przypomniałby automat (tryb cienia), z `przypomnienia-automatu.ts`.
   * Pusta lista = nic do przypomnienia. Nic stąd nie wychodzi do klienta.
   */
  przypomnienia: PrzypomnienieAutomatu[];
}

/**
 * Co jeszcze wiemy o TYM ZAMÓWIENIU — zwroty i rozmowy.
 *
 * Odpowiada na pytanie biura: „czy ten klient pisał już w tej sprawie
 * gdzie indziej".
 *
 * Zero nowych żądań do Allegro: numer zamówienia sprawa ma od pierwszej
 * synchronizacji, a wiadomości leżą już w naszej bazie. Grupujemy po rozmowie,
 * bo jeden zakup potrafi mieć kilka wątków.
 */
export function kontekstZamowienia(
  database: Db, konto: number, orderId: string | null, teraz: number,
  /* Sprawa, z której pytamy — wypada z rodzeństwa. Bez tego reklamacja
     pokazywałaby w bloku „inne sprawy tego zakupu" samą siebie. */
  pomin: number | null = null,
): {
  zwroty: WierszZwrotu[]; rozmowy: RozmowaZakupu[];
  /* Rodzeństwo posprzedażowe i droga zakupu (S1 i S3 spoiwa,
     `docs/obsluga-klienta-calosc.md`). Reklamacja i rozmowa ze skrzynki
     wiążą się po numerze zamówienia w obie strony. */
  sprawy: SprawaZakupu[]; droga: PrzystanekDrogi[];
  /* ── CO KLIENT KUPIŁ I ZA ILE ────────────────────────────────────────────
     Zgłoszenie właściciela: „dodaj ceny produktów". Kolumna dowodów miała
     nazwę towaru i SKU, ale ani jednej kwoty — a przy reklamacji z żądaniem
     zwrotu pieniędzy to jest pierwsza liczba, której agent szuka.

     Odczyt jest ten sam, którym skrzynka pokazuje zamówienie przy rozmowie
     (`zamowienieRozmowy`), więc pozycje, kartoteki i zdjęcia liczą się raz
     i tak samo. `null` znaczy „zamówienia jeszcze nie pobraliśmy". */
  zamowienie: Zamowienie | null;
  /* Gdzie jest paczka — ODCZYT z naszej bazy. Pytanie do Allegro
     idzie osobną trasą, na jawne kliknięcie: to dwa żądania na zamówienie. */
  przesylka: StanPrzesylkiZamowienia | null;
} {
  if (!orderId) {
    return { zwroty: [], rozmowy: [], sprawy: [], droga: [], zamowienie: null, przesylka: null };
  }
  const wiersz = database.prepare(
    "SELECT id FROM zamowienie_klienta WHERE channel_account_id=? AND external_id=?")
    .get(konto, orderId) as { id: number } | undefined;
  return {
    zamowienie: zamowienieRozmowy(konto, orderId, database),
    przesylka: wiersz ? przesylkaZamowienia(database, wiersz.id) : null,
    sprawy: sprawyZakupu(database, konto, orderId, pomin),
    droga: drogaZakupu(database, konto, orderId),
    zwroty: listaZwrotow(database, teraz, { channelAccountId: konto, orderId }),
    rozmowy: (database.prepare(`
      SELECT c.id, c.subject, c.status,
             (SELECT MAX(x.sent_at) FROM message x WHERE x.conversation_id = c.id) AS ostatnia
        FROM ${ROZMOWA_ZAMOWIENIA} rz JOIN conversation c ON c.id = rz.conversation_id
       WHERE rz.numer = ? AND c.channel_account_id = ?
       GROUP BY c.id
       ORDER BY ostatnia DESC`).all(orderId, konto) as Wiersz[]).map((r) => ({
      id: Number(r.id),
      temat: tekst(r.subject),
      status: String(r.status),
      ostatniaAt: tekst(r.ostatnia),
    })),
  };
}

/** Ślad w historii: ile spraw, ile skończyło się uznaniem, ile odmową. */
export interface SladHistorii {
  ile: number;
  uznanych: number;
  odrzuconych: number;
}

/**
 * Czy to się już zdarzało — przy TYM towarze i przy TYM kliencie.
 *
 * `null` znaczy „nie mamy po czym liczyć", nigdy „zero": sprawa bez
 * potwierdzonej kartoteki nie ma towaru, po którym szukać, a sprawa bywa
 * bez loginu. Zero i brak wiedzy to dwie różne odpowiedzi — zasada
 * nadrzędna 9 projektu panelu (§27).
 */
export interface HistoriaSprawy {
  towar: SladHistorii | null;
  klient: SladHistorii | null;
}

/* Uznane i odrzucone liczymy z OBU źródeł naraz — status Allegro i nasz
   werdykt. Sprawa rozstrzygnięta w panelu ma `werdykt` na długo przed tym,
   nim synchronizacja przestawi `status_allegro`; liczenie po samym statusie
   gubiłoby dzisiejsze decyzje, czyli te najświeższe. */
const LICZNIKI_HISTORII = `
  COUNT(*) AS ile,
  SUM(CASE WHEN r.status_allegro = 'CLAIM_ACCEPTED'
             OR r.werdykt LIKE 'ACCEPTED%' THEN 1 ELSE 0 END) AS uznanych,
  SUM(CASE WHEN r.status_allegro = 'CLAIM_REJECTED'
             OR r.werdykt LIKE 'REJECTED%' THEN 1 ELSE 0 END) AS odrzuconych`;

const slad = (w: Wiersz | undefined): SladHistorii | null => {
  if (!w || Number(w.ile ?? 0) === 0) return null;
  return {
    ile: Number(w.ile),
    uznanych: Number(w.uznanych ?? 0),
    odrzuconych: Number(w.odrzuconych ?? 0),
  };
};

/**
 * Ile razy TO SAMO już się zdarzyło.
 *
 * Właściciel o cenach: „są kluczowe do szybkiego oceniania, czy warto
 * rozpatrywać reklamację". Cena mówi, ile kosztuje ustąpienie; te dwie liczby
 * mówią, czy w ogóle jest o co się spierać. Towar z pięcioma reklamacjami,
 * z których cztery uznaliśmy, to wada partii, a nie sprawa do rozstrzygania
 * od zera — a piąta odmowa temu samemu klientowi to inna rozmowa niż pierwsza.
 *
 * NASZA BAZA, ZERO ŻĄDAŃ DO ALLEGRO. Obie liczby stoją w `reklamacja_klienta`
 * od pierwszej synchronizacji; brakowało wyłącznie pytania o nie.
 *
 * TYLKO W SZCZEGÓLE, nigdy w kolejce: to dwa podzapytania na sprawę, a kolejka
 * czyta setki wierszy naraz. Na ekranie widać JEDNĄ sprawę i tam ta liczba
 * zmienia decyzję.
 *
 * TA SPRAWA WYPADA z obu liczników — inaczej każda reklamacja mówiłaby
 * o sobie „to już drugi raz przy tym towarze", licząc siebie.
 *
 * MIANOWNIKA TU NIE MA I NIE BĘDZIE, dopóki nie zmieni się import. „Trzy
 * reklamacje na czterysta sprzedanych" i „trzy na cztery" to dwie różne
 * sprawy, więc odsetek byłby liczbą znacznie lepszą od samego licznika —
 * tyle że nie da się go policzyć uczciwie. Sprzedaż stoi w `sgt_faktura`,
 * a ta tabela niesie OKNO `DOK_SPRZEDAZ_DNI_WSTECZ` (domyślnie 90 dni);
 * reklamacje sięgają lat. Iloraz dwóch liczb o różnych zakresach czasu jest
 * gorszy od braku ilorazu, bo wygląda na wynik. Odsetek w oknie sprzedaży
 * liczy przekrój towaru (`przekroj-towaru.ts`), tu licznik zostaje sam.
 */
export function historiaSprawy(
  database: Db, konto: number, pomin: number,
  twId: number | null, login: string | null,
): HistoriaSprawy {
  /* Po KARTOTECE, nie po numerze oferty: ten sam towar bywa wystawiony
     w kilku ofertach, a reklamacje rozstrzyga rzecz, nie ogłoszenie.
     Oferty towaru wybiera `ofertyKartoteki`, ta sama co w przekroju towaru:
     pamięć wskazań i sygnatura. Sama pamięć nie wystarcza, bo ekran sprawy
     pokazuje także kartotekę powiązaną po SKU. */
  const oferty = twId === null ? [] : ofertyKartoteki(database, twId)
    .filter((o) => o.konto === konto).map((o) => o.ofertaId);
  const towar = oferty.length === 0 ? null : slad(database.prepare(`
    SELECT ${LICZNIKI_HISTORII}
      FROM reklamacja_klienta r
     WHERE r.channel_account_id = ? AND r.typ = 'CLAIM'
       AND r.offer_id IN (${oferty.map(() => "?").join(",")})
       AND r.id <> ?`).get(konto, ...oferty, pomin) as Wiersz | undefined);
  const klient = login === null ? null : slad(database.prepare(`
    SELECT ${LICZNIKI_HISTORII}
      FROM reklamacja_klienta r
     WHERE r.channel_account_id = ? AND r.typ = 'CLAIM'
       AND r.kupujacy_login = ? COLLATE NOCASE AND r.id <> ?`).get(konto, login, pomin) as Wiersz | undefined);
  return { towar, klient };
}

/**
 * Wiersz reklamacji w kształcie szczegółu: z sygnaturą z paragonu.
 *
 * Wspólny dla ekranu reklamacji i dla drogi zakupu, bo dwa składania tej samej
 * reklamacji rozjechałyby się przy pierwszym nowym polu. Czysty odczyt.
 * Sygnatura z paragonu bije dzisiejsze mapowanie oferty — powód przy `zParagonu`.
 */
export function reklamacjaZeSzczegolu(
  database: Db, w: Wiersz, teraz: number,
): WierszReklamacji {
  const reklamacja = zWiersza(w, teraz);
  zParagonuNaWiersz(reklamacja, w.sku_paragonu,
    zParagonu(database, [w.sku_paragonu as string | null]));
  return reklamacja;
}

/**
 * Najnowsza reklamacja (typ CLAIM) zamówienia w kształcie szczegółu; `null`,
 * gdy zakup jej nie ma. Zamówienie bywa objęte kilkoma wierszami — tu
 * interesuje nas najnowszy. Konto w warunku, bo `order_id` nie jest rozłączny między kontami.
 */
export function najnowszaReklamacjaZamowienia(
  database: Db, konto: number, orderId: string, teraz: number,
): WierszReklamacji | null {
  const w = wierszeReklamacji(database,
    "r.channel_account_id = ? AND r.order_id = ?", konto, orderId)
    .sort((a, b) => String(b.otwarto_at ?? "").localeCompare(String(a.otwarto_at ?? ""))
      || Number(b.id) - Number(a.id))[0];
  return w ? reklamacjaZeSzczegolu(database, w, teraz) : null;
}

/**
 * Wszystko o jednej sprawie — CZYSTY ODCZYT.
 *
 * Otwarcie reklamacji niczego nie mutuje. Rozmowa dociąga się
 * taktem synchronizacji, a nie wejściem na ekran: pobranie przy patrzeniu
 * byłoby zapisem, a przy okazji żądaniem do Allegro na każde kliknięcie
 * w wiersz kolejki.
 */
export function szczegolReklamacji(
  database: Db, id: number, teraz = Date.now(),
): SzczegolReklamacji {
  /* Skład wiersza jest TEN SAM, co w kolejce — `wierszeReklamacji`. */
  const w = wierszeReklamacji(database, "r.id = ?", id)[0];
  /* Wiersz dawnej dyskusji pod tym identyfikatorem to dla TEGO ekranu brak,
     a nie sprawa bez werdyktu: `wierszeReklamacji` go nie zwraca, więc trasa
     oddaje 404. */
  if (!w) throw new BladReklamacji(`Reklamacja ${id} nie istnieje`, 404);
  const reklamacja = reklamacjaZeSzczegolu(database, w, teraz);
  const konto = Number(w.channel_account_id);

  const { zwroty, rozmowy, sprawy, droga, zamowienie, przesylka } =
    kontekstZamowienia(database, konto, reklamacja.orderId, teraz, id);

  /* Kandydaci na sporną pozycję to mapowanie oferty i sygnatura z pozycji
     zamówienia. Obie są tylko podpowiedzią: rozstrzyga dokument po
     odejmowaniu, a symbol na ekran idzie wyłącznie z dokumentu. */
  const paragon = paragonReklamacji(database, {
    konto, orderId: reklamacja.orderId, offerId: reklamacja.offerId,
    kupionoAt: reklamacja.kupionoAt,
    kandydaci: [
      w.tw_id == null ? null : Number(w.tw_id),
      reklamacja.twZParagonu ? reklamacja.twId : null,
    ],
  }, teraz);
  /* Towar sprawy to sporna pozycja paragonu i nic innego. Karta „Produkt"
     w panelu rysuje stan i ceny z `paragon.spornaTwId`, więc licznik „ten
     towar" liczony z mapowania mówiłby o innej rzeczy w tej samej karcie.
     Bez spornej pozycji licznika nie ma, bo towar sprawy byłby zgadnięty. */
  const towarSprawy = paragon.spornaTwId;

  const czat = czatReklamacji(database, id);
  const zalaczniki = zalacznikiSprawy(database, id);
  const historia = historiaSprawy(database, konto, id, towarSprawy, reklamacja.kupujacyLogin);
  const paczka = paczkaReklamacji(database, id, teraz);
  return {
    reklamacja, czat, zalaczniki,
    zwroty, rozmowy, sprawy, droga, zamowienie, przesylka,
    historia, paragon,
    automat: propozycjaZFaktow({ reklamacja, czat, zalaczniki, historia },
      pomylkaPotwierdzona(database, reklamacja.orderId)),
    paczka,
    przypomnienia: przypomnieniaZFaktow({ reklamacja, czat, zalaczniki, paczka }, teraz),
  };
}

/**
 * Adres załącznika u Allegro.
 *
 * Trasa pobrania czyta go stąd, a nie z żądania — inaczej nasz serwer stałby
 * się bramką pod dowolny adres. Sam `pobierzZalacznik` sprawdza jeszcze host
 * i to są dwie niezależne zapory, bo obie kosztują jedną linijkę.
 */
export function adresZalacznika(
  database: Db, reklamacjaId: number, zalacznikId: number,
): { url: string; nazwa: string } {
  const z = database.prepare(
    "SELECT url, nazwa FROM reklamacja_zalacznik WHERE id=? AND reklamacja_id=?",
  ).get(zalacznikId, reklamacjaId) as { url: string; nazwa: string } | undefined;
  if (!z) throw new BladReklamacji("Nie ma takiego załącznika przy tej reklamacji", 404);
  return { url: z.url, nazwa: z.nazwa || "zalacznik" };
}
