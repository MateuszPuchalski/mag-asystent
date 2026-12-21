import { type Db, transaction } from "../db/db.js";
import {
  type RodzajKosza, magazynDocelowy, powodPozaMagazynem, koszDoEdycji, uniewaznijZadanieMm,
} from "./koszyk-wspolny.js";
import { koszDoDolozenia } from "./kosze-zwrotow.js";
import { logEvent } from "./events.js";
import { skasujOutletSkladnikow } from "./koszyk-sklad.js";

/* ── Towar dołożony RĘKĄ: skanem albo z kartoteki ───────────────────────────
   Ocena „na stan" dalej dokłada sama, ale pudło bywa pełniejsze niż
   zgłoszenie:

     - paczka NIEODEBRANA zarejestrowana bez numeru zamówienia nie ma ani
       jednej pozycji, więc nie ma czego oceniać — a towar leży na biurku,
     - klient dokłada do paczki rzecz, której nie zgłosił,
     - zwrot bywa u nas szybciej niż jego kopia z Allegro.

   ── CZEGO TAKI WIERSZ NIE NIESIE ────────────────────────────────────────
   Nie ma za sobą zwrotu, więc nie ma ceny, nie wnosi nic do rozliczenia
   z klientem i NIE WCHODZI do bramki korekt (`brakujaceKorekty` pyta po
   `zwrot_pozycja_id`). Przesuwa wyłącznie TOWAR: na MM wchodzi tak samo jak
   pozostałe wiersze, a po rozłożeniu wraca z bufora tą samą drogą.

   Tym różni się od `zaznaczSkladnik`, który dopisywać kartotek nie pozwala:
   tamten rusza wiersze POZYCJI ZWROTU, gdzie cena i sztuki mają pochodzić
   z dokumentu sprzedaży, a nie z pola tekstowego.                          */

/** Ile sztuk wolno dołożyć jednym ruchem. Kosz to pudło, nie dostawa. */
export const MAX_SZTUK_RECZNIE = 999;

export interface DolozonyTowar {
  koszId: number;
  kod: string;
  pozycjaId: number;
  symbol: string;
  nazwa: string;
  /** Ile sztuk stoi w koszyku PO dołożeniu — skan po skanie to widać. */
  ilosc: number;
}

/**
 * Dokłada do otwartego koszyka towar wskazany ręką. Oddaje stan wiersza.
 *
 * DRUGI SKAN TEGO SAMEGO TOWARU DOLICZA SZTUKĘ, nie zakłada drugiego wiersza.
 * Magazynier liczy sztuki skanowaniem — to jest ten sam ruch co przy dostawie
 * i ta sama odpowiedź: licznik rośnie na oczach. Osobne wiersze kazałyby
 * potem sumować je wzrokiem.
 *
 * Kartoteka jest źródłem symbolu i nazwy. Towaru spoza niej nie dokładamy:
 * na dokument MM idzie `tw_id`, a wiersz bez kartoteki nie ma czym się tam
 * przedstawić.
 */
export function dolozTowar(
  database: Db, twId: number, ile: number, kto: { id: number; name: string },
  teraz = new Date(), rodzaj: RodzajKosza = "zwroty", doKosza?: number | null,
): DolozonyTowar {
  const sztuk = Math.floor(Number(ile) || 0);
  if (sztuk < 1) throw new Error("Podaj, ile sztuk dokładasz — mniej niż jedna to nic.");
  if (sztuk > MAX_SZTUK_RECZNIE) {
    throw new Error(`Najwyżej ${MAX_SZTUK_RECZNIE} sztuk naraz — tyle mieści się w pudle.`);
  }
  if (magazynDocelowy(rodzaj) <= 0) {
    throw new Error("Ten rodzaj koszyka nie ma magazynu docelowego — sprawdź wertis.env.");
  }
  const t = database.prepare("SELECT tw_id, symbol, nazwa FROM sgt_towar WHERE tw_id = ?")
    .get(twId) as { tw_id: number; symbol: string; nazwa: string } | undefined;
  if (!t) throw new Error("Nie znam takiej kartoteki — wskaż towar ze skanu albo z listy.");
  /* ZDANIE, NIE KOD. Człowiek stoi z przedmiotem w ręku i ma wiedzieć, co
     z nim zrobić zamiast wkładać go do pudła — symbol w treści, bo skan
     pokazuje kod kreskowy, a nie to, co kartoteka o sobie mówi. */
  const powod = powodPozaMagazynem(database, twId);
  if (powod) throw new Error(`„${t.symbol}" nie wejdzie do pudła: ${powod}.`);

  return transaction(database, () => {
    const koszId = koszDoDolozenia(database, kto, teraz, rodzaj, doKosza);
    const kod = (database.prepare("SELECT kod FROM kosz WHERE id=?").get(koszId) as
      { kod: string }).kod;
    /* Wyłącznie wiersz DOŁOŻONY RĘKĄ (`zwrot_pozycja_id IS NULL`). Doliczenie
       sztuki do wiersza ze zwrotu rozjechałoby dokument MM ze zgłoszeniem
       klienta — a tamta liczba pochodzi z tego, co wróciło w paczce. */
    const stoi = database.prepare(
      `SELECT id, ilosc FROM kosz_pozycja
        WHERE kosz_id=? AND tw_id=? AND zwrot_pozycja_id IS NULL ORDER BY id LIMIT 1`)
      .get(koszId, twId) as { id: number; ilosc: number } | undefined;

    let pozycjaId: number;
    let ilosc: number;
    if (stoi) {
      ilosc = Number(stoi.ilosc) + sztuk;
      pozycjaId = Number(stoi.id);
      database.prepare("UPDATE kosz_pozycja SET ilosc=? WHERE id=?").run(ilosc, pozycjaId);
    } else {
      ilosc = sztuk;
      pozycjaId = Number(database.prepare(
        `INSERT INTO kosz_pozycja(kosz_id, tw_id, symbol, nazwa, ilosc, zwrot_pozycja_id)
         VALUES (?,?,?,?,?,NULL)`)
        .run(koszId, t.tw_id, t.symbol, t.nazwa, sztuk).lastInsertRowid);
    }
    logEvent("kosz_zwrotow_towar_dolozony", kto.name, t.tw_id,
      { koszId, kod, pozycjaId, symbol: t.symbol, dodano: sztuk, ilosc, rodzaj },
      kto.id, database);
    return { koszId, kod, pozycjaId, symbol: t.symbol, nazwa: t.nazwa, ilosc };
  })();
}

/**
 * Zdejmuje z koszyka wiersz dołożony ręką.
 *
 * Pomyłka przy skanie jest normalnym elementem tej pracy, nie wyjątkiem —
 * dlatego bez roli i bez pytania „czy na pewno".
 *
 * BRAMKĄ JEST DOKUMENT, NIE ZAMKNIĘCIE. Bez wystawionej MM nikt tego towaru
 * nigdzie nie posłał: pudło stoi, a poprawka jest zwykłą pracą. Inaczej
 * wiersz usługowy, który Sfera odrzuciła, nie dałby się zdjąć nigdzie.
 */
export function zdejmijTowar(
  database: Db, pozycjaId: number, kto: { id: number; name: string },
): { koszId: number; kod: string; symbol: string } {
  return transaction(database, () => {
    const w = database.prepare(
      `SELECT kp.id, kp.kosz_id, kp.tw_id, kp.symbol, kp.zwrot_pozycja_id, k.kod, k.rodzaj
         FROM kosz_pozycja kp JOIN kosz k ON k.id = kp.kosz_id
        WHERE kp.id = ?`).get(pozycjaId) as
      { id: number; kosz_id: number; tw_id: number; symbol: string;
        zwrot_pozycja_id: number | null; kod: string; rodzaj: string | null } | undefined;
    if (!w) throw new Error("Nie znam takiej pozycji koszyka.");
    /* KARTON NIE JEST KOSZYKIEM ZWROTÓW i po zdjęciu bramki zamknięcia trzeba
       to powiedzieć wprost. Karton nie jedzie na MM w ogóle, więc
       `koszDoEdycji` przepuszcza go zawsze — a pudło dostawy stojące na hali
       z listą do rozłożenia nie jest niczyją pomyłką przy skanie. */
    if ((w.rodzaj ?? "zwroty") !== "zwroty" && (w.rodzaj ?? "zwroty") !== "odpad") {
      throw new Error(`Koszyk ${w.kod} nie jest koszykiem zwrotów ani odpadu.`);
    }
    const koszId = Number(w.kosz_id);
    /* TA SAMA BRAMKA CO WSZĘDZIE W TYM PLIKU. Własny warunek
       rozjechałby się z `zdejmijZKosza` i `przeliczKosz` przy pierwszej zmianie
       jednej z nich — a rozjazd znaczyłby tu wiersz zdjęty z dokumentu, który
       już pojechał na halę. */
    if (!koszDoEdycji(database, koszId)) {
      throw new Error(`Koszyk ${w.kod} ma już dokument MM — jego zawartości aplikacja nie zmieni.`);
    }
    /* ── WIERSZ ZE ZWROTU SCHODZI TAKŻE STĄD ───────────────────────────
       Inaczej koszyk odrzucony przez Sferę na wierszu z oceny nie miałby
       wyjścia z tego ekranu.

       OCENA SCHODZI RAZEM Z WIERSZEM, i to jest warunek spójności, nie dodatek.
       To ocena „na stan" wsadziła towar do pudła, więc wyjęcie go bez zdjęcia
       oceny zostawiłoby kartę zwrotu mówiącą, że sztuka jedzie na regał,
       którego dokument jej nie niesie. Zwrot wraca do kubełka DO OCENY.

       SUROWY SQL, bo `zwrot-decyzja.ts` importuje pliki koszyka; import w drugą
       stronę groziłby cyklem modułów. Ten sam wzorzec co w `zw-automat.ts`. */
    if (w.zwrot_pozycja_id !== null) {
      const poz = Number(w.zwrot_pozycja_id);
      const z = database.prepare(
        `SELECT p.zwrot_id, p.nazwa FROM zwrot_klienta_pozycja p WHERE p.id=?`)
        .get(poz) as { zwrot_id: number; nazwa: string } | undefined;
      database.prepare(`DELETE FROM kosz_pozycja
        WHERE kosz_id=? AND zwrot_pozycja_id=?`).run(koszId, poz);
      database.prepare(`UPDATE zwrot_klienta_pozycja
        SET ocena=NULL, ocena_at=NULL, ocena_przez=NULL WHERE id=?`).run(poz);
      skasujOutletSkladnikow(database, poz, kto);
      if (z) {
        const at = new Date().toISOString();
        database.prepare(`UPDATE zwrot_klienta SET wersja=wersja+1 WHERE id=?`)
          .run(Number(z.zwrot_id));
        database.prepare(`INSERT INTO zwrot_zdarzenie
          (zwrot_id, rodzaj, tresc, dane_json, kiedy_at, kto, kto_user_id)
          VALUES (?,'ocena_cofnieta',?,?,?,?,?)`)
          .run(Number(z.zwrot_id), `${z.nazwa} — zdjęty z koszyka ${w.kod}, ocena cofnięta`,
            JSON.stringify({ pozycjaId: poz, koszId, kod: w.kod }), at, kto.name, kto.id);
      }
    } else {
      database.prepare("DELETE FROM kosz_pozycja WHERE id=?").run(pozycjaId);
    }
    /* Zadanie MM ułożone dla starej zawartości traci ważność — tak samo jak
       przy zdjęciu pozycji ze zwrotu. */
    uniewaznijZadanieMm(database, koszId, kto);
    logEvent("kosz_zwrotow_towar_zdjety", kto.name, Number(w.tw_id),
      { koszId, kod: w.kod, pozycjaId, symbol: w.symbol,
        zeZwrotu: w.zwrot_pozycja_id !== null }, kto.id, database);
    return { koszId, kod: w.kod, symbol: w.symbol };
  })();
}
