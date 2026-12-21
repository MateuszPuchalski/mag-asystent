import {
  type RodzajKosza, magazynDocelowy, uniewaznijZadanieMm, powodPozaMagazynem, koszDoEdycji,
} from "./koszyk-wspolny.js";
import { type Db, transaction } from "../db/db.js";
import { logEvent } from "./events.js";
import { skasujOutletSkladnikow, outletSkladnikow } from "./koszyk-sklad.js";
import { skladPozycji, zapamietajSklad } from "./komplety.js";
import { iloscLiczona } from "./ilosc-zwrotu.js";

/* ── Koszyk zwrotów składany w panelu ───────────────────────────────────────
   Agent przy zwrotach otwiera pustą MM i dokłada kolejno towar ze zwrotów;
   pełny koszyk zamyka MM. Dokument wystawia Sfera, a numer wraca z kolejki
   i staje na ekranie.

   Reguła „tylko lokalizacja" dotyczy SUROWYCH zapisów do bazy Subiekta.
   Dokumenty idą osobnym kanałem, przez Sferę, tak samo jak korekta zwrotu.

   ── Reguły obiegu ─────────────────────────────────────────────────────────
   1. Do koszyka wchodzi WYŁĄCZNIE towar oceniony „na stan". Utylizacja nie
      jedzie MM na regał zwrotów, bo ma zejść ze stanu.
   2. Dokładanie nie jest osobnym ruchem. Ocena „na stan" JEST dołożeniem do
      koszyka — najszybsza decyzja to ta, której nie podejmuje się dwa razy. */

/** Przedrostek kodu koszy składanych u nas. */
const PRZEDROSTEK = "Z-";

export interface StanKosza {
  /** Do czego służy — panel pokazuje dwa koszyki obok siebie. */
  rodzaj: RodzajKosza;
  id: number;
  kod: string;
  pozycji: number;
  sztuk: number;
  otwartyOd: string;
  pozycje: Array<{
    /** Id wiersza koszyka — po nim zdejmuje się to, co dołożono ręką. */
    id: number;
    symbol: string;
    nazwa: string;
    ilosc: number;
    /**
     * Wiersz przyszedł z OCENY ZWROTU.
     *
     * Ekran rozstrzyga po tym, którą drogą wyjścia pokazać: wiersz ze zwrotu
     * schodzi cofnięciem oceny na karcie zwrotu, dołożony ręką — krzyżykiem
     * przy pozycji. Jedna droga na obie kosztowałaby kasowanie cudzej oceny.
     */
    zeZwrotu: boolean;
    /**
     * Zwrot, z którego wiersz przyszedł; `null` przy dołożonym ręką.
     *
     * Po nim klawisz oceny wie, do którego z kilku otwartych pudeł trafił już
     * towar TEGO zwrotu — reguła w `panel/src/zwroty/ciagi.ts`.
     */
    zwrotId: number | null;
  }>;
}

/**
 * Kod nowego koszyka.
 *
 * PRZEDROSTEK JEST KONIECZNY, nie ozdobny. Kosze z Subiekta noszą jako kod
 * samą liczbę z numeru MM („1209") — tę z kartki, którą magazynier wpisuje na
 * kolektorze. Gołe „7" z naszego licznika zderzyłoby się z tamtą przestrzenią
 * przy pierwszym trafieniu i otworzyłoby cudzy kosz.
 */
function nowyKod(database: Db): string {
  const uzyte = (database.prepare(
    `SELECT kod FROM kosz WHERE kod LIKE '${PRZEDROSTEK}%'`).all() as Array<{ kod: string }>)
    .map((k) => Number(k.kod.slice(PRZEDROSTEK.length)))
    .filter((n) => Number.isFinite(n));
  return `${PRZEDROSTEK}${(uzyte.length ? Math.max(...uzyte) : 0) + 1}`;
}

/**
 * Otwarty koszyk tego operatora — istniejący albo świeżo założony.
 *
 * Szuka po `utworzono_przez`, bo to jest właściciel fizycznego kosza. Kosze
 * z Subiekta (`mm_dok_id IS NOT NULL`) odpadają: tamte rodzi dokument, a nie
 * praca przy biurku, i nigdy nie stoją otwarte.
 */
export class WyborKoszyka extends Error {
  constructor(public readonly kosze: Array<{ id: number; kod: string }>) {
    super("Masz otwarte kilka koszyków — wskaż, do którego to wkładasz.");
    this.name = "WyborKoszyka";
  }
}

/** Otwarte pudła tego operatora dla tego rodzaju, od najstarszego. */
function otwarteTegoRodzaju(
  database: Db, kto: { name: string }, rodzaj: RodzajKosza,
): Array<{ id: number; kod: string }> {
  return (database.prepare(
    `SELECT id, kod FROM kosz WHERE status='otwarty' AND mm_dok_id IS NULL
       AND utworzono_przez=? AND rodzaj=? ORDER BY id`)
    .all(kto.name, rodzaj) as Array<{ id: number; kod: string }>)
    .map((k) => ({ id: Number(k.id), kod: k.kod }));
}

/**
 * Do którego pudła trafia ta sztuka.
 *
 * Operator może mieć kilka otwartych pudeł, więc przy kilku OCENA PYTA,
 * do którego. Zgadywanie „do najnowszego" wkładałoby towar do cudzego
 * kartonu bez słowa na ekranie.
 *
 * Bez wskazania rozstrzygamy tylko tam, gdzie nie ma czego zgadywać: zero
 * otwartych pudeł zakłada nowe, jedno bierze siebie.
 */
export function koszDoDolozenia(
  database: Db, kto: { id: number; name: string }, teraz = new Date(),
  rodzaj: RodzajKosza = "zwroty", koszId?: number | null,
): number {
  if (koszId) {
    const k = database.prepare(
      `SELECT id FROM kosz WHERE id=? AND status='otwarty' AND mm_dok_id IS NULL
         AND mm_queue_id IS NULL AND rodzaj=?`).get(koszId, rodzaj) as
      { id: number } | undefined;
    if (!k) {
      throw new Error("Ten koszyk nie jest już otwarty na ten rodzaj towaru — odśwież ekran.");
    }
    return Number(k.id);
  }

  /* PO RODZAJU, nie tylko po właścicielu. Operator ma przy biurku
     osobne pudła na zwroty i na odpad — a bez tego warunku pozycja do
     utylizacji wpadłaby do pierwszego z brzegu i pojechała na zły magazyn. */
  const otwarte = otwarteTegoRodzaju(database, kto, rodzaj);
  if (otwarte.length === 1) return otwarte[0].id;
  if (otwarte.length > 1) throw new WyborKoszyka(otwarte);

  return zalozPudlo(database, kto, teraz, rodzaj);
}

/** Zakłada pudło i melduje to w dzienniku. Jedyne miejsce, które je tworzy. */
function zalozPudlo(database: Db, kto: { id: number; name: string },
  teraz: Date, rodzaj: RodzajKosza): number {
  const at = teraz.toISOString();
  const kod = nowyKod(database);
  const id = Number(database.prepare(
    `INSERT INTO kosz(kod, status, rodzaj, utworzono_at, utworzono_przez)
     VALUES (?, 'otwarty', ?, ?, ?)`).run(kod, rodzaj, at, kto.name).lastInsertRowid);
  logEvent("kosz_zwrotow_otwarty", kto.name, null, { koszId: id, kod, rodzaj },
    kto.id, database);
  return id;
}

/* ── Koszyk zakładany WPROST, bez zwrotu pod ręką ───────────────────────────
   Agent często stawia przy biurku pusty karton, zanim otworzy pierwszą
   paczkę, więc pudło nie musi powstawać przy rozpakowywanym zwrocie.        */

/**
 * Zakłada koszyk WPROST — za każdym naciśnięciem NOWE pudło.
 *
 * Przy biurku stoi czasem kilka kartonów, a zamykanie pierwszego, żeby
 * zacząć drugi, wystawiałoby dokument na pudło, które jeszcze nie odjechało.
 */
export function zalozKoszyk(
  database: Db, kto: { id: number; name: string }, teraz = new Date(),
  rodzaj: RodzajKosza = "zwroty",
): StanKosza {
  if (magazynDocelowy(rodzaj) <= 0) {
    throw new Error("Ten rodzaj koszyka nie ma magazynu docelowego — sprawdź wertis.env.");
  }
  const koszId = zalozPudlo(database, kto, teraz, rodzaj);
  const stan = otwarteKoszyki(database, kto).find((k) => k.id === koszId);
  if (!stan) throw new Error("Koszyk powstał, ale nie umiem go odczytać — odśwież ekran.");
  return stan;
}

/**
 * Usuwa CAŁY koszyk — także napełniony.
 *
 * BRAMKĄ JEST DOKUMENT, tak samo jak przy poprawianiu zawartości. Koszyk
 * z wystawioną MM nie schodzi: papier pojechał na halę, a stan w Subiekcie
 * już się przesunął. Kasowanie kosza u nas nie cofnęłoby żadnej z tych rzeczy.
 *
 * OCENY WRACAJĄ, wiersz po wierszu, tą samą regułą co przy zdejmowaniu
 * jednego: to ocena wsadziła towar do pudła. Zwroty wracają do kubełka
 * DO OCENY, każdy ze zdaniem na osi.
 *
 * ZADANIE MM SCHODZI RAZEM Z KOSZYKIEM. Zostawione bez kosza wisiałoby
 * w kolejce jako praca nad czymś, czego nie ma.
 */
export function usunKoszyk(
  database: Db, koszId: number, kto: { id: number; name: string },
): { koszId: number; kod: string; pozycji: number; zwrotow: number } {
  return transaction(database, () => {
    const k = database.prepare(
      `SELECT id, kod, status, rodzaj, mm_dok_id FROM kosz WHERE id=?`).get(koszId) as
      { id: number; kod: string; status: string; rodzaj: RodzajKosza;
        mm_dok_id: number | null } | undefined;
    if (!k) throw new Error("Nie znam takiego koszyka zwrotów.");
    if (k.rodzaj !== "zwroty" && k.rodzaj !== "odpad") {
      throw new Error(`Koszyk ${k.kod} nie jest koszykiem zwrotów ani odpadu.`);
    }
    if (k.mm_dok_id !== null) {
      throw new Error(
        `Koszyk ${k.kod} ma już dokument MM — towar pojechał na halę i aplikacja go nie cofnie.`);
    }

    const wiersze = database.prepare(
      `SELECT id, symbol, ilosc, zwrot_pozycja_id FROM kosz_pozycja WHERE kosz_id=?`)
      .all(koszId) as Array<{ id: number; symbol: string; ilosc: number;
        zwrot_pozycja_id: number | null }>;

    /* NAJPIERW OCENY, potem kasowanie: po `DELETE` nie ma już czego czytać,
       a numer zwrotu jest potrzebny do zdania na jego osi. */
    const zwroty = new Set<number>();
    const at = new Date().toISOString();
    for (const w of wiersze) {
      if (w.zwrot_pozycja_id === null) continue;
      const poz = Number(w.zwrot_pozycja_id);
      const z = database.prepare(
        "SELECT zwrot_id, nazwa FROM zwrot_klienta_pozycja WHERE id=?").get(poz) as
        { zwrot_id: number; nazwa: string } | undefined;
      database.prepare(`UPDATE zwrot_klienta_pozycja
        SET ocena=NULL, ocena_at=NULL, ocena_przez=NULL WHERE id=?`).run(poz);
      skasujOutletSkladnikow(database, poz, kto);
      if (!z) continue;
      zwroty.add(Number(z.zwrot_id));
      database.prepare("UPDATE zwrot_klienta SET wersja=wersja+1 WHERE id=?")
        .run(Number(z.zwrot_id));
      database.prepare(`INSERT INTO zwrot_zdarzenie
        (zwrot_id, rodzaj, tresc, dane_json, kiedy_at, kto, kto_user_id)
        VALUES (?,'ocena_cofnieta',?,?,?,?,?)`)
        .run(Number(z.zwrot_id), `${z.nazwa} — koszyk ${k.kod} usunięty, ocena cofnięta`,
          JSON.stringify({ pozycjaId: poz, koszId, kod: k.kod }), at, kto.name, kto.id);
    }

    uniewaznijZadanieMm(database, koszId, kto);
    database.prepare("DELETE FROM kosz_pozycja WHERE kosz_id=?").run(koszId);
    database.prepare("DELETE FROM kosz WHERE id=?").run(koszId);

    /* ŚLAD Z ZAWARTOŚCIĄ, nie samą liczbą. Usunięte pudło znika z bazy razem
       z wierszami, więc dziennik jest jedynym miejscem, w którym zostaje
       odpowiedź na pytanie „co w nim było". */
    logEvent("kosz_zwrotow_usuniety", kto.name, null,
      { koszId, kod: k.kod, status: k.status, rodzaj: k.rodzaj,
        pozycje: wiersze.map((w) => ({ symbol: w.symbol, ilosc: Number(w.ilosc) })),
        zwrotow: zwroty.size },
      kto.id, database);
    return { koszId, kod: k.kod, pozycji: wiersze.length, zwrotow: zwroty.size };
  })();
}

/**
 * Dokłada pozycję zwrotu do otwartego koszyka operatora.
 *
 * Oddaje `null`, gdy dołożyć się NIE DA — i to nie jest awaria, tylko stan
 * pracy: pozycja bez kartoteki nie ma `tw_id`, a dokument MM przesuwa stany
 * kartotek, nie nazwy. Ocena zapisuje się mimo to, bo jest faktem o towarze;
 * ekran ma wtedy powiedzieć, czego nie zrobił. Cicha utrata pozycji byłaby
 * najgorszym z wyjść: karton pojechałby na halę z towarem, którego nie ma na
 * żadnym dokumencie.
 */
export function dolozDoKosza(
  database: Db, pozycjaId: number, kto: { id: number; name: string }, teraz = new Date(),
  rodzaj: RodzajKosza = "zwroty", koszId?: number | null,
): number | null {
  /* Odpad bez numeru magazynu w `wertis.env` nie ma dokąd jechać. Koszyka
     wtedy NIE zakładamy: ocena się zapisuje, a ekran powie, że do koszyka
     nie weszła. */
  if (magazynDocelowy(rodzaj) <= 0) return null;
  const p = database.prepare(
    `SELECT p.id, p.offer_id, p.tw_id, p.nazwa, p.ilosc, p.ilosc_zwrocona,
            z.channel_account_id
       FROM zwrot_klienta_pozycja p
       JOIN zwrot_klienta z ON z.id = p.zwrot_id
      WHERE p.id=?`).get(pozycjaId) as
    { id: number; offer_id: string | null; tw_id: number | null; nazwa: string;
      ilosc: number; ilosc_zwrocona: number | null; channel_account_id: number } | undefined;
  if (!p) return null;

  /* CO WCHODZI, ROZSTRZYGA PARAGON. Komplet sprzedany jako jedna
     oferta leży na magazynie osobno, a rozbicie ma wyłącznie dokument
     sprzedaży — patrz `services/komplety.ts`. Pozycja bez składu nie wchodzi
     do koszyka i to nie jest awaria, tylko stan pracy: ekran mówi, czego nie
     zrobił, zamiast po cichu dokładać jedną kartotekę zamiast trzech. */
  const sklad = skladPozycji(database, pozycjaId);
  if (!sklad.skladniki.length) return null;

  /* KARTOTEKA POZA MAGAZYNEM ZATRZYMUJE CAŁĄ POZYCJĘ, nie jeden składnik.
     Wiersz przesyłki stoi na paragonie obok towaru, więc ocena „na stan"
     wpuściłaby go do pudła tą samą drogą co komplet. Dołożenie reszty bez
     niego dałoby kosz, który nie zgadza się z tym, co operator widzi na
     ekranie zwrotu — a to gorsze niż odmowa, bo milczy. */
  for (const s of sklad.skladniki) {
    const powod = powodPozaMagazynem(database, s.twId);
    if (powod) {
      logEvent("kosz_zwrotow_odmowa", kto.name, s.twId,
        { pozycjaId, twId: s.twId, powod }, kto.id, database);
      return null;
    }
  }

  /* Wszystko na outlecie to nic do pudła. Ścieżka odkładania na to nie
     pozwala (ostatni składnik), ale pustego koszyka nie zakładamy nawet wtedy. */
  const naOutletPrzed = outletSkladnikow(database, pozycjaId);
  if (sklad.skladniki.every((s) => naOutletPrzed.has(s.twId))) return null;

  const kosz = koszDoDolozenia(database, kto, teraz, rodzaj, koszId);
  /* Dwa razy ta sama pozycja to jeden wiersz. Operator bywa poprawiany:
     cofnięcie oceny i ponowne „na stan" nie ma prawa podwoić sztuk na MM.
     Przy komplecie wierszy jest kilka, więc pytamy o ISTNIENIE, nie o jeden. */
  const stoi = database.prepare(
    "SELECT id FROM kosz_pozycja WHERE kosz_id=? AND zwrot_pozycja_id=? LIMIT 1")
    .get(kosz, pozycjaId) as { id: number } | undefined;
  if (stoi) return kosz;

  /* TO, CO WRÓCIŁO, nie deklaracja klienta — `skladPozycji` liczy
     sztuki tą samą regułą. Na dokument MM idzie towar, który fizycznie leży
     w pudle; liczba z Allegro opisuje zamiar klienta. */
  const ile = iloscLiczona(p);
  const wstaw = database.prepare(
    `INSERT INTO kosz_pozycja(kosz_id, tw_id, symbol, nazwa, ilosc, zwrot_pozycja_id)
     VALUES (?,?,?,?,?,?)`);
  /* SKŁADNIK NA OUTLECIE NIE WRACA DO PUDŁA. To decyzja człowieka o tej
     sztuce, a nie ptaszek, więc ponowne dołożenie jej nie kasuje. */
  for (const s of sklad.skladniki) {
    if (naOutletPrzed.has(s.twId)) continue;
    wstaw.run(kosz, s.twId, s.symbol, s.nazwa, s.ilosc, pozycjaId);
  }
  /* Skład policzony z dokumentu ZAPAMIĘTUJE SIĘ dopiero tutaj, na drodze
     zapisu. Liczenie go od nowa przy każdym zwrocie znaczyłoby, że ten sam
     komplet raz wchodzi do koszyka, a raz nie — zależnie od tego, co klient
     dokupił w tamtym zamówieniu. */
  if (sklad.zrodlo === "paragon" && p.offer_id && sklad.skladniki.length > 1) {
    zapamietajSklad(database, Number(p.channel_account_id), p.offer_id,
      sklad.skladniki, (s) => s.ilosc / Math.max(1, ile), "paragon", kto, teraz);
  }
  logEvent("kosz_zwrotow_dolozono", kto.name, null,
    { koszId: kosz, pozycjaId, kartotek: sklad.skladniki.length, zrodlo: sklad.zrodlo,
      sztuk: sklad.skladniki.reduce((a, s) => a + s.ilosc, 0), ilosc: ile },
    kto.id, database);
  return kosz;
}

/**
 * Koszyk ZAMKNIĘTY, na którym siedzi ta pozycja — albo `null`.
 *
 * Bramka dla zmiany i cofnięcia oceny. Bez niej towar zostałby na dokumencie
 * MM, który pojechał na halę, a w bazie nie byłoby oceny, która go tam posłała.
 *
 * Oddajemy KOD, nie samo „tak": człowiek ma wiedzieć, na którym papierze
 * szukać, a nie tylko że się nie da.
 */
export function zamknietyKoszPozycji(
  database: Db, pozycjaId: number,
): { id: number; kod: string } | null {
  /* BRAMKĄ JEST DOKUMENT, NIE STATUS. Kosz bywa zamknięty tygodniami, bo MM
     czeka na komplet korekt, a pomyłkę w pudle przy biurku trzeba móc
     poprawić, póki żaden dokument nie wyszedł.

     Zadanie w toku blokuje tak samo jak gotowy numer: worker mógł już zacząć
     wystawiać dokument, a wtedy edycja rozjechałaby papier z zawartością.
     `pending` i `error` są bezpieczne — pierwsze jeszcze nie ruszyło, drugie
     się nie udało. */
  const w = database.prepare(
    `SELECT k.id, k.kod, k.mm_numer, q.status AS q_status
       FROM kosz_pozycja kp
       JOIN kosz k ON k.id = kp.kosz_id
       LEFT JOIN sfera_queue q ON q.id = k.mm_queue_id
      WHERE kp.zwrot_pozycja_id=? AND k.status<>'otwarty'
        AND (k.mm_dok_id IS NOT NULL OR k.mm_numer IS NOT NULL
             OR q.status IN ('processing','waiting_for_doc','done'))
      ORDER BY k.id LIMIT 1`)
    .get(pozycjaId) as { id: number; kod: string } | undefined;
  return w ? { id: Number(w.id), kod: w.kod } : null;
}

/**
 * Zdejmuje pozycję z koszyka po cofnięciu albo zmianie oceny.
 *
 * TYLKO Z KOSZA BEZ DOKUMENTU. Kosz z wystawioną MM pojechał już na
 * halę z papierem — wyjęcie z niego wiersza rozjechałoby dokument z zawartością,
 * a magazynier szukałby towaru, którego nikt nie wyjął z kartonu.
 */
export function zdejmijZKosza(
  database: Db, pozycjaId: number, kto: { id: number; name: string },
): number | null {
  /* WSZYSTKIE wiersze tej pozycji, nie pierwszy z brzegu: komplet wchodzi
     do koszyka kilkoma kartotekami. Zdjęcie jednej zostawiłoby resztę
     zestawu na dokumencie MM. */
  /* KOSZ ZAMKNIĘTY BEZ DOKUMENTU TEŻ. Bramkę trzyma `zamknietyKoszPozycji`:
     gdy dokument już wyszedł, wołający dostaje odmowę, zanim tu dojdzie. */
  const wiersze = database.prepare(
    `SELECT kp.id, kp.kosz_id FROM kosz_pozycja kp
       JOIN kosz k ON k.id = kp.kosz_id
      WHERE kp.zwrot_pozycja_id=?`)
    .all(pozycjaId) as Array<{ id: number; kosz_id: number }>;
  if (!wiersze.length) return null;
  const koszId = Number(wiersze[0].kosz_id);
  /* JEDNA BRAMKA NA OBU DROGACH. Gdyby ta funkcja miała własny warunek,
     rozjechałaby się z `zamknietyKoszPozycji` przy pierwszej zmianie jednej
     z nich — a rozjazd znaczyłby tu wiersz zdjęty z dokumentu, który już
     pojechał na halę. */
  if (!koszDoEdycji(database, koszId)) return null;
  const usun = database.prepare("DELETE FROM kosz_pozycja WHERE id=?");
  for (const w of wiersze) usun.run(w.id);
  /* Zadanie MM ułożone dla STAREJ zawartości traci ważność. Kasujemy je
     i zerujemy `mm_queue_id`, bo tylko kosz bez zadania wraca pod
     `wypuscGotoweKoszyki` — inaczej papier pojechałby z tym, co już zdjęto. */
  uniewaznijZadanieMm(database, koszId, kto);
  logEvent("kosz_zwrotow_zdjeto", kto.name, null,
    { koszId, pozycjaId, kartotek: wiersze.length },
    kto.id, database);
  return koszId;
}

/** Co leży w otwartym koszyku tego rodzaju. `null`, gdy jeszcze żadnego nie ma. */
export function stanOtwartegoKosza(
  database: Db, kto: { name: string }, rodzaj: RodzajKosza = "zwroty",
): StanKosza | null {
  const k = database.prepare(
    `SELECT id FROM kosz WHERE status='otwarty' AND mm_dok_id IS NULL
       AND utworzono_przez=? AND rodzaj=? ORDER BY id LIMIT 1`).get(kto.name, rodzaj) as
    { id: number } | undefined;
  return k ? stanKosza(database, Number(k.id), rodzaj) : null;
}

/** Jedno pudło z zawartością — wspólny kształt dla wszystkich odczytów. */
function stanKosza(database: Db, koszId: number, rodzaj: RodzajKosza): StanKosza {
  const k = database.prepare("SELECT id, kod, utworzono_at FROM kosz WHERE id=?")
    .get(koszId) as { id: number; kod: string; utworzono_at: string };
  /* `LEFT JOIN`, bo pozycja zwrotu bywa skasowana resetem, a wiersz
     koszyka zostaje — wtedy nie wiemy, z którego zwrotu przyszedł. */
  const pozycje = database.prepare(
    `SELECT p.id, p.symbol, p.nazwa, p.ilosc, p.zwrot_pozycja_id, zp.zwrot_id
       FROM kosz_pozycja p LEFT JOIN zwrot_klienta_pozycja zp ON zp.id = p.zwrot_pozycja_id
      WHERE p.kosz_id=? ORDER BY p.id`)
    .all(k.id) as Array<{
    id: number; symbol: string; nazwa: string; ilosc: number;
    zwrot_pozycja_id: number | null; zwrot_id: number | null;
  }>;
  return {
    rodzaj,
    id: Number(k.id), kod: k.kod, otwartyOd: k.utworzono_at,
    pozycji: pozycje.length,
    sztuk: pozycje.reduce((s, p) => s + Number(p.ilosc), 0),
    pozycje: pozycje.map((p) => ({
      id: Number(p.id), symbol: p.symbol, nazwa: p.nazwa, ilosc: Number(p.ilosc),
      zeZwrotu: p.zwrot_pozycja_id !== null,
      zwrotId: p.zwrot_id == null ? null : Number(p.zwrot_id),
    })),
  };
}

/**
 * WSZYSTKIE otwarte pudła operatora, od najstarszego. Lista z jednym
 * z kilku kłamałaby o tym, ile kartonów stoi przy biurku.
 */
export function otwarteKoszyki(database: Db, kto: { name: string }): StanKosza[] {
  const rodzaje: RodzajKosza[] = ["zwroty", "odpad"];
  const out: StanKosza[] = [];
  for (const r of rodzaje) {
    if (magazynDocelowy(r) <= 0) continue;
    for (const k of otwarteTegoRodzaju(database, kto, r)) {
      out.push(stanKosza(database, k.id, r));
    }
  }
  return out;
}
