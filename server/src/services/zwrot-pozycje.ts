import { type Db, transaction, db as defaultDb } from "../db/db.js";
import { logEvent } from "./events.js";
import { type SkladPozycji, zapiszSkladRecznie } from "./komplety.js";
import { zdarzenie, podKlucz, podnies } from "./zwrot-zapis.js";
import { dolozDoKosza } from "./kosze-zwrotow.js";
import { type StanZdjeciaOferty, stanZdjeciaOferty } from "./zdjecia-ofert.js";

/* ── Pozycje zwrotu ──────────────────────────────────────────────────────────
   Co naprawdę leży w paczce: kartoteka, skład kompletu, dopisany produkt,
   liczba sztuk i pomylony towar. Pieniądze stoją w `zwrot-kwota.ts`.       */

/**
 * Potwierdzenie kartoteki dla pozycji zwrotu.
 *
 * Zapisuje ŹRÓDŁO razem z wyborem. `sku` znaczy „agent zatwierdził propozycję
 * automatu", `reczne` — „wskazał sam". Bez źródła nie da się później
 * odróżnić, komu wierzyć.
 *
 * `twId === null` ZDEJMUJE powiązanie — to jest droga wyjścia z błędnego
 * potwierdzenia, a nie brak funkcji.
 *
 * `zapamietaj: false` wiąże pozycję BEZ dopisania do `oferta_kartoteka`.
 * Używa tego automat sygnatur: pamięć niesie zdanie „wskazał to
 * człowiek" i jest w `zaproponujKartoteke` mocniejsza od automatu. Wpisanie
 * tam wyniku automatu podszywałoby go pod decyzję biura, a przy okazji
 * nadpisywało cudze imię w `wskazano_przez`.
 */
export function potwierdzKartoteke(
  database: Db,
  pozycjaId: number,
  twId: number | null,
  zrodlo: "sku" | "reczne",
  /* `id: null` = zrobił to automat, nie człowiek. `zwrot_zdarzenie.kto_user_id`
     ma klucz obcy do `app_user`, więc udawane zero wywróciłoby zapis na
     kluczu — a wpisanie tam cudzego konta byłoby kłamstwem w audycie. */
  kto: { id: number | null; name: string },
  teraz = new Date(),
  zapamietaj = true,
): { twId: number | null; twSymbol: string | null; twZrodlo: string | null } {
  const pozycja = database.prepare(
    `SELECT p.id, p.zwrot_id, p.offer_id, z.channel_account_id, z.order_id
     FROM zwrot_klienta_pozycja p
     JOIN zwrot_klienta z ON z.id = p.zwrot_id
     WHERE p.id=?`
  ).get(pozycjaId) as
    { id: number; zwrot_id: number; offer_id: string | null; channel_account_id: number;
      order_id: string | null } | undefined;
  if (!pozycja) throw new Error("Nie znaleziono pozycji zwrotu");

  if (twId === null) {
    database.prepare(`UPDATE zwrot_klienta_pozycja
      SET tw_id=NULL, tw_symbol=NULL, tw_zrodlo=NULL, tw_at=?, tw_przez=? WHERE id=?`)
      .run(teraz.toISOString(), kto.name, pozycjaId);
    /* Pamięć znika RAZEM z powiązaniem. Inaczej zdjęcie kartoteki nic by nie
       dało: następny odczyt zaproponowałby ją z powrotem, a operator
       zobaczyłby, że jego decyzja się nie przyjęła. */
    if (pozycja.offer_id) {
      database.prepare("DELETE FROM oferta_kartoteka WHERE channel_account_id=? AND offer_id=?")
        .run(pozycja.channel_account_id, pozycja.offer_id);
    }
    logEvent("zwrot_kartoteka_zdjeta", kto.name, null,
      { pozycjaId, zwrotId: pozycja.zwrot_id }, undefined, database);
    return { twId: null, twSymbol: null, twZrodlo: null };
  }

  /* Symbol bierzemy z KARTOTEKI, nie z żądania. Panel mógłby przysłać dowolny
     napis, a snapshot ma przeżyć skasowanie read-modelu przy imporcie —
     kłamliwy snapshot byłby gorszy od jego braku. */
  const towar = database.prepare("SELECT tw_id, symbol FROM sgt_towar WHERE tw_id=?")
    .get(twId) as { tw_id: number; symbol: string } | undefined;
  if (!towar) throw new Error("Nie znaleziono towaru");

  database.prepare(`UPDATE zwrot_klienta_pozycja
    SET tw_id=?, tw_symbol=?, tw_zrodlo=?, tw_at=?, tw_przez=? WHERE id=?`)
    .run(towar.tw_id, towar.symbol, zrodlo, teraz.toISOString(), kto.name, pozycjaId);

  /* Audyt idzie tą samą bazą co mutacja — inaczej zdarzenie mogłoby przeżyć
     wycofaną transakcję (wzorzec z `services/wysylka.ts`). */
  logEvent("zwrot_kartoteka", kto.name, towar.tw_id,
    { pozycjaId, zwrotId: pozycja.zwrot_id, symbol: towar.symbol, zrodlo },
    kto.id, database);

  /* PAMIĘĆ POWIĄZAŃ — wzorzec `ean_alias`. Człowiek wskazuje kartotekę RAZ;
     ten sam towar wraca za miesiąc na innym zwrocie i wiąże się sam. Bez tego
     praca powtarza się w nieskończoność, a to jest dokładnie ten koszt, który
     panel zwrotów miał zdejmować.

     Pamięć trzyma się OFERTY, nie pozycji: pozycja żyje jednym zwrotem. */
  if (pozycja.offer_id && zapamietaj) {
    /* Sygnatura pozycji zamówienia W TEJ CHWILI — po obu kolumnach
       złączenia, jak `dopasujPozycjeZamowienia`. Gdy sprzedawca przepnie
       sygnaturę, to wskazanie ma jej ustąpić — patrz `pamiecAktualna`. */
    const linia = pozycja.order_id ? database.prepare(`SELECT p.sku FROM zamowienie_klienta k
        JOIN zamowienie_klienta_pozycja p ON p.zamowienie_id = k.id
       WHERE k.channel_account_id=? AND k.external_id=? AND (p.offer_id=? OR p.external_id=?) LIMIT 1`)
      .get(pozycja.channel_account_id, pozycja.order_id, pozycja.offer_id, pozycja.offer_id) as
      { sku: string | null } | undefined : undefined;
    const skuWtedy = linia?.sku == null ? null : String(linia.sku);
    database.prepare(`INSERT INTO oferta_kartoteka
      (channel_account_id,offer_id,tw_id,tw_symbol,sku,sku_wtedy,wskazano_at,wskazano_przez)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(channel_account_id, offer_id) DO UPDATE SET
        tw_id=excluded.tw_id, tw_symbol=excluded.tw_symbol, sku=excluded.sku, sku_wtedy=excluded.sku_wtedy,
        wskazano_at=excluded.wskazano_at, wskazano_przez=excluded.wskazano_przez`).run(
      pozycja.channel_account_id, pozycja.offer_id, towar.tw_id, towar.symbol,
      zrodlo === "sku" ? towar.symbol : null, skuWtedy, teraz.toISOString(), kto.name);
  }

  database.prepare(`INSERT INTO zwrot_zdarzenie(zwrot_id,rodzaj,tresc,dane_json,kiedy_at,kto,kto_user_id)
    VALUES (?,?,?,?,?,?,?)`).run(
    pozycja.zwrot_id, "kartoteka",
    `Wskazano kartotekę ${towar.symbol}`,
    JSON.stringify({ pozycjaId, twId: towar.tw_id, zrodlo }),
    teraz.toISOString(), kto.name, kto.id);

  return { twId: towar.tw_id, twSymbol: towar.symbol, twZrodlo: zrodlo };
}

/**
 * Skład kompletu wskazany ręką biura, z dołożeniem do koszyka.
 *
 * Zapis samego składu nie kończy sprawy: pozycja ma już ocenę
 * „na stan", tylko odbiła się od braku rozbicia. Kazanie operatorowi cofnąć
 * ocenę i postawić ją drugi raz byłoby pytaniem o to, co już powiedział.
 *
 * DOKŁADAMY WYŁĄCZNIE PRZY OCENIE „NA STAN". Pozycja bez oceny albo do
 * utylizacji nie ma czego szukać na regale zwrotów — skład zapisuje się
 * mimo to, bo jest faktem o ofercie, nie o tym jednym zwrocie.
 */
export function wskazSklad(
  database: Db, pozycjaId: number,
  skladniki: Array<{ twId: number; naKomplet: number }>,
  kto: { id: number; name: string }, teraz = new Date(),
): { sklad: SkladPozycji; koszyk: number | null } {
  return transaction(database, () => {
    const sklad = zapiszSkladRecznie(database, pozycjaId, skladniki, kto, teraz);
    const p = database.prepare(
      "SELECT zwrot_id, ocena FROM zwrot_klienta_pozycja WHERE id=?").get(pozycjaId) as
      { zwrot_id: number; ocena: string | null };
    zdarzenie(database, Number(p.zwrot_id), "sklad_wskazany",
      `skład kompletu wskazany ręcznie — kartotek: ${sklad.skladniki.length}`,
      { pozycjaId, kartotek: sklad.skladniki.length }, kto, teraz.toISOString());
    const koszyk = p.ocena === "stan" ? dolozDoKosza(database, pozycjaId, kto, teraz) : null;
    return { sklad, koszyk };
  })();
}

/* ── Dopisanie produktu do zwrotu ────────────────────────────────────────────
   Klient zgłasza jedną rzecz, a odsyła dwie. To nie jest wypadek przy pracy,
   tylko normalny bieg: formularz zwrotu wypełnia się na ekranie, a paczkę
   pakuje się przy stole i wtedy dokłada się to, co też nie pasowało.

   Regulamin Allegro stoi po stronie klienta i nie wymaga, żeby jedno zgadzało
   się z drugim. Liczy się TERMINOWE OŚWIADCZENIE o odstąpieniu, nie zgodność
   przesyłki ze zgłoszeniem; opóźnienie samej wysyłki nie unieważnia
   odstąpienia. Pieniądze i tak trzeba oddać, więc biuro musi mieć czym
   zapisać to, co naprawdę przyszło.

   Produkt wybiera się Z ZAMÓWIENIA, nie z pola tekstowego. Klient może odesłać
   wyłącznie to, co kupił, więc lista zamówienia jest granicą naturalną —
   a ograniczenie jest tańsze od komunikatu (dekalog ergonomii, punkt 6).
   Przy okazji pozycja przynosi cenę i walutę, więc kwota do oddania dalej
   liczy się z faktów, nie z tego, co ktoś wpisze.                            */

/** Pozycja zamówienia, której NIE MA jeszcze w zwrocie — kandydat do dopisania. */
export interface DoDopisania {
  zamPozycjaId: number;
  offerId: string | null;
  /** Stan zdjęcia oferty — kandydat też jest odniesieniem do towaru. */
  ofertaZdjecie: StanZdjeciaOferty;
  nazwa: string;
  /** Ile sztuk BRAKUJE w zwrocie — tyle wejdzie przy dopisaniu. */
  ilosc: number;
  /** Ile kupiono w tej linii zamówienia; różne od `ilosc`, gdy część już wraca. */
  zamowiono: number;
  cenaGrosze: number;
  waluta: string;
}

/**
 * Co jeszcze z tego zamówienia można dopisać.
 *
 * Lista jest RÓŻNICĄ zamówienia i zwrotu, a nie całym zamówieniem. Pokazywanie
 * pozycji już zgłoszonych kazałoby operatorowi porównywać dwie listy oczami —
 * a to jest dokładnie ta praca, którą ekran ma zdjąć (dekalog, punkt 5).
 *
 * ── RÓŻNICA W SZTUKACH, NIE W LINIACH ───────────────────────────────────────
 * Klient zgłasza jedną nakrętkę z dwóch, a w kartonie przychodzą obie. Linia
 * wypada więc z listy dopiero wtedy, gdy w zwrocie są WSZYSTKIE jej sztuki. Sztuki liczymy tą samą regułą co
 * plakietkę „↩ 1 z 2" w dowodach (`listaZwrotow`): pozycja zwrotu trafia
 * w linię po `offer_id` albo po `external_id`, bo nie wiadomo, którym z nich
 * Allegro ją podpisuje. Pula sztuk jest WSPÓLNA dla oferty i schodzi linia po
 * linii — dwie linie tej samej oferty nie policzą jednej sztuki dwa razy.
 *
 * Stary warunek po kluczu zostaje jako zapas: pozycja, której numer nie trafia
 * w żadną kolumnę zamówienia, a klucz tak, dalej zdejmuje całą linię. Bez tego
 * zwrot o nieznanej przestrzeni numerów dostałby do dopisania to, co już ma.
 */
export function doDopisania(zwrotId: number, database: Db = defaultDb()): DoDopisania[] {
  const z = database.prepare(
    "SELECT channel_account_id, order_id FROM zwrot_klienta WHERE id=?")
    .get(zwrotId) as { channel_account_id: number; order_id: string | null } | undefined;
  if (!z?.order_id) return [];

  const wZwrocie = database.prepare(
    "SELECT klucz, offer_id, ilosc FROM zwrot_klienta_pozycja WHERE zwrot_id=?").all(zwrotId) as
    Array<{ klucz: string; offer_id: string | null; ilosc: number }>;
  const klucze = new Set(wZwrocie.map((r) => String(r.klucz)));
  /* Sztuki w zwrocie według numeru, pod którym stoją. DEKLARACJA klienta,
     nie `ilosc_zwrocona`: brak sztuk w kartonie to potrącenie w kwocie, a nie
     powód, żeby ta sama linia wróciła na listę do dopisania. */
  const pula = new Map<string, number>();
  for (const r of wZwrocie) {
    if (!r.offer_id) continue;
    pula.set(r.offer_id, (pula.get(r.offer_id) ?? 0) + Number(r.ilosc ?? 0));
  }

  const poz = database.prepare(`SELECT p.id, p.offer_id, p.external_id, p.nazwa, p.ilosc,
         p.cena_grosze, p.waluta
      FROM zamowienie_klienta_pozycja p
      JOIN zamowienie_klienta k ON k.id = p.zamowienie_id
     WHERE k.channel_account_id=? AND k.external_id=?
     ORDER BY p.id`).all(z.channel_account_id, z.order_id) as Array<Record<string, unknown>>;

  /* Snapshoty ofert TEGO konta jednym zapytaniem — kandydatów bywa kilku. */
  const obrazy = new Map<string, string | null>();
  for (const o of database.prepare(
    "SELECT external_id AS id, primary_image_url AS url FROM offer_snapshot WHERE channel_account_id=?",
  ).all(z.channel_account_id) as Array<{ id: string; url: string | null }>) {
    obrazy.set(o.id, o.url);
  }

  /* Klucz liczy się tak samo jak przy synchronizacji i przy paczce
     nieodebranej: przyrostek per POWTÓRZENIE pary `offer_id|nazwa`. */
  const licznik = new Map<string, number>();
  const wynik: DoDopisania[] = [];
  for (const p of poz) {
    const baza = `${p.offer_id ?? ""}|${p.nazwa}`;
    const n = (licznik.get(baza) ?? 0) + 1;
    licznik.set(baza, n);
    const zamowiono = Number(p.ilosc);

    const numer = [p.offer_id, p.external_id].map((x) => (x as string) ?? "")
      .find((x) => x && pula.has(x));
    let wraca = 0;
    if (numer) {
      wraca = Math.min(zamowiono, pula.get(numer)!);
      pula.set(numer, pula.get(numer)! - wraca);
    } else if (klucze.has(n === 1 ? baza : `${baza}|#${n}`)) {
      wraca = zamowiono;
    }
    const brakuje = zamowiono - wraca;
    if (brakuje <= 0) continue;

    wynik.push({
      zamPozycjaId: Number(p.id), offerId: (p.offer_id as string) ?? null,
      ofertaZdjecie: (p.offer_id as string)
        ? stanZdjeciaOferty(obrazy.get(String(p.offer_id))) : "nieznane",
      nazwa: String(p.nazwa), ilosc: brakuje, zamowiono,
      cenaGrosze: Number(p.cena_grosze), waluta: String(p.waluta ?? "PLN"),
    });
  }
  return wynik;
}

/**
 * Dopisuje pozycję zamówienia do zwrotu jako pozycję BIURA.
 *
 * `zrodlo='biuro'` nie jest etykietą dla ozdoby. Po pierwsze, synchronizacja
 * kasuje pozycje, których Allegro nie oddaje — bez tej wartości dopisana
 * znikałaby przy najbliższym takcie razem z oceną hali. Po drugie, ekran ma
 * mówić, że to zapis człowieka, a nie zgłoszenie klienta: projekt panelu §4.3
 * nie pozwala, żeby wybór człowieka udawał fakt z Allegro.
 */
export function dopiszPozycje(
  database: Db, zwrotId: number, zamPozycjaId: number, wersja: number,
  kto: { id: number; name: string },
): { wersja: number; pozycjaId: number } {
  return transaction(database, () => {
    podKlucz(database, zwrotId, wersja);
    /* Kandydata bierzemy z TEJ SAMEJ listy, którą widział operator. Dzięki temu
       nie da się dopisać pozycji z cudzego zamówienia ani zdublować tej, która
       w zwrocie już stoi — jedno zapytanie zamiast trzech osobnych warunków. */
    const kandydat = doDopisania(zwrotId, database)
      .find((k) => k.zamPozycjaId === zamPozycjaId);
    if (!kandydat) {
      throw new Error(
        "Tej pozycji nie ma na liście do dopisania — jest już w zwrocie albo " +
        "nie pochodzi z tego zamówienia. Odśwież ekran.");
    }

    /* Klucz musi być liczony PONOWNIE względem tego, co stoi w zwrocie, a nie
       przepisany z zamówienia: pozycja o tej samej parze mogła już wejść ze
       zgłoszenia klienta. Duplikat klucza wywróciłby zapis na indeksie UNIQUE. */
    const baza = `${kandydat.offerId ?? ""}|${kandydat.nazwa}`;
    const zajete = new Set((database.prepare(
      "SELECT klucz FROM zwrot_klienta_pozycja WHERE zwrot_id=?").all(zwrotId) as
      Array<{ klucz: string }>).map((r) => String(r.klucz)));
    let klucz = baza;
    for (let n = 2; zajete.has(klucz); n++) klucz = `${baza}|#${n}`;

    const wynik = database.prepare(`INSERT INTO zwrot_klienta_pozycja
      (zwrot_id,offer_id,nazwa,ilosc,cena_grosze,waluta,klucz,zrodlo)
      VALUES (?,?,?,?,?,?,?,'biuro')`).run(
      zwrotId, kandydat.offerId, kandydat.nazwa, kandydat.ilosc,
      kandydat.cenaGrosze, kandydat.waluta, klucz);

    podnies(database, zwrotId);
    logEvent("zwrot_pozycja_dopisana", kto.name, null,
      { zwrotId, klucz, nazwa: kandydat.nazwa, cenaGrosze: kandydat.cenaGrosze },
      kto.id, database);
    return { wersja: wersja + 1, pozycjaId: Number(wynik.lastInsertRowid) };
  })();
}

/**
 * Zdejmuje pozycję dopisaną przez biuro — cofnięcie zamiast potwierdzenia
 * (§25a.5).
 *
 * Pozycji ze zgłoszenia klienta zdjąć się NIE DA i to nie jest brak funkcji.
 * Ona przyszła z Allegro; usunięta u nas wróciłaby przy najbliższym takcie,
 * więc przycisk obiecywałby skutek, którego nie ma.
 */
export function usunDopisanaPozycje(
  database: Db, pozycjaId: number, wersja: number,
  kto: { id: number; name: string },
): { wersja: number } {
  return transaction(database, () => {
    const p = database.prepare(
      "SELECT id, zwrot_id, zrodlo, nazwa FROM zwrot_klienta_pozycja WHERE id=?")
      .get(pozycjaId) as
      { id: number; zwrot_id: number; zrodlo: string; nazwa: string } | undefined;
    if (!p) throw new Error("Nie znaleziono pozycji zwrotu");
    if (String(p.zrodlo) !== "biuro") {
      throw new Error(
        "Tej pozycji nie dopisało biuro — przyszła ze zgłoszenia klienta " +
        "i usunięta u nas wróciłaby przy najbliższej synchronizacji.");
    }
    podKlucz(database, Number(p.zwrot_id), wersja);
    database.prepare("DELETE FROM zwrot_klienta_pozycja WHERE id=?").run(pozycjaId);
    podnies(database, Number(p.zwrot_id));
    logEvent("zwrot_pozycja_zdjeta", kto.name, null,
      { zwrotId: Number(p.zwrot_id), nazwa: String(p.nazwa) }, kto.id, database);
    return { wersja: wersja + 1 };
  })();
}

/**
 * Potrącenie za utratę wartości pojedynczej pozycji.
 *
 * Towar wracający używany musi mieć jak zjechać w dół, a to codzienność biura.
 *
 * Panel NIE przysyła kwoty do oddania —
 * przysyła zaznaczenie, a sumę składa `zapiszKwote`. Potrącenie jest osobnym,
 * WALIDOWANYM zapisem przy pozycji, a nie liczbą doklejaną do sumy. Widełki
 * `0…cena × ilość` pilnuje serwer: potrącenie większe niż wartość pozycji
 * znaczyłoby, że klient nam dopłaca.
 *
 * Powód jest OBOWIĄZKOWY, bo to jego treść tłumaczy klientowi, czemu dostał
 * mniej. `null` w kwocie cofa potrącenie razem z powodem — to samo cofnięcie
 * co przy ocenie i korekcie (§25a.5).
 */
/**
 * Ile sztuk NAPRAWDĘ wróciło w kartonie.
 *
 * Klient zgłasza w Allegro dwie sztuki, w paczce przyjeżdża jedna. Pozycji
 * z Allegro nie da się poprawić, a kwota ma iść za to, co wróciło.
 *
 * LICZY BIURO — decyzja właściciela: to ono otwiera i procesuje zwroty.
 *
 * `null` CZYŚCI zapis i wraca do deklaracji. To nie to samo co zero: zero
 * znaczy „nie wróciło nic", puste — „nikt jeszcze nie liczył".
 *
 * Więcej niż zgłoszono ODPADA. W kartonie bywa więcej, niż klient zgłosił, ale
 * to jest INNA pozycja i ma własną drogę (`dopiszPozycje`).
 * Podniesienie liczby tutaj wypłaciłoby za sztuki, o których zwrocie klient
 * nigdy nie napisał.
 */
export function zapiszIloscZwrocona(
  database: Db, pozycjaId: number, ilosc: number | null,
  wersja: number, kto: { id: number; name: string },
): { wersja: number; iloscZwrocona: number | null } {
  const p = database.prepare(
    `SELECT id, zwrot_id, ilosc, nazwa, cena_grosze, potracenie_grosze
       FROM zwrot_klienta_pozycja WHERE id=?`)
    .get(pozycjaId) as
    { id: number; zwrot_id: number; ilosc: number; nazwa: string;
      cena_grosze: number; potracenie_grosze: number | null } | undefined;
  if (!p) throw new Error("Nie znaleziono pozycji zwrotu");

  if (ilosc !== null) {
    if (!Number.isFinite(ilosc) || ilosc < 0) {
      throw new Error("Liczba sztuk nie może być ujemna.");
    }
    if (ilosc > Number(p.ilosc)) {
      throw new Error(
        `Klient zgłosił ${Number(p.ilosc)} szt. — więcej nie wpiszesz. ` +
        "Nadmiar z kartonu dopisz jako osobną pozycję.");
    }
  }

  /* POTRĄCENIE NIE MOŻE PRZEROSNĄĆ TEGO, CO WRÓCIŁO. Widełki
     potrącenia liczyły się z deklaracji; mniejsza liczba sztuk po nim dawała
     linię ujemną. `zapiszKwote` ją sumował, a zwrot pieniędzy pomijał — i
     przycisk wypłaty odmawiał zdaniem „popraw kwotę", którego nie dało się
     wykonać. */
  const potracenie = Number(p.potracenie_grosze ?? 0);
  if (ilosc !== null && potracenie > Math.round(Number(p.cena_grosze) * ilosc)) {
    throw new Error("Potrącenie jest większe niż wartość tylu sztuk — najpierw je zmniejsz.");
  }

  return transaction(database, () => {
    const z = podKlucz(database, Number(p.zwrot_id), wersja);
    /* Tak samo jak ocena i potrącenie: liczenie sztuk ma sens po przyjęciu. */
    if (z.werdykt !== "przyjety") throw new Error("Najpierw przyjmij zwrot");
    database.prepare("UPDATE zwrot_klienta_pozycja SET ilosc_zwrocona=? WHERE id=?")
      .run(ilosc, pozycjaId);
    podnies(database, Number(p.zwrot_id));
    logEvent("zwrot_ilosc_zwrocona", kto.name, null,
      { zwrotId: Number(p.zwrot_id), pozycjaId, zgloszono: Number(p.ilosc), wrocilo: ilosc },
      kto.id, database);
    return { wersja: wersja + 1, iloscZwrocona: ilosc };
  })();
}

/**
 * Zaznacza, że w kartonie leży INNY towar niż w zamówieniu.
 *
 * Pomyłka jest faktem o pozycji, nie oceną: nie zmienia kwoty ani koszyka.
 * Ma tylko wyjść na wierzch, bo ocena „na stan" pod kartoteką zamówionego
 * towaru wpisałaby na półkę coś, czego tam nie ma. Opis jest dobrowolny —
 * zaznaczenie nie może kosztować pisania przy otwartym kartonie.
 *
 * `false` czyści flagę razem z opisem. Bramka „najpierw przyjmij" jak przy
 * liczeniu sztuk: pomyłkę widać dopiero po otwarciu paczki.
 */
export function zapiszPomylonyTowar(
  database: Db, pozycjaId: number, pomylony: boolean, opis: string,
  wersja: number, kto: { id: number; name: string },
): { wersja: number; pomylonyTowar: boolean; pomylonyOpis: string | null } {
  const p = database.prepare("SELECT id, zwrot_id FROM zwrot_klienta_pozycja WHERE id=?")
    .get(pozycjaId) as { id: number; zwrot_id: number } | undefined;
  if (!p) throw new Error("Nie znaleziono pozycji zwrotu");

  const tekst = (opis ?? "").trim().slice(0, 300);
  const zapis = pomylony && tekst ? tekst : null;

  return transaction(database, () => {
    const z = podKlucz(database, Number(p.zwrot_id), wersja);
    if (z.werdykt !== "przyjety") throw new Error("Najpierw przyjmij zwrot");
    database.prepare(
      "UPDATE zwrot_klienta_pozycja SET pomylony_towar=?, pomylony_opis=? WHERE id=?")
      .run(pomylony ? 1 : 0, zapis, pozycjaId);
    podnies(database, Number(p.zwrot_id));
    logEvent("zwrot_pomylony_towar", kto.name, null,
      { zwrotId: Number(p.zwrot_id), pozycjaId, pomylony, opis: zapis }, kto.id, database);
    return { wersja: wersja + 1, pomylonyTowar: pomylony, pomylonyOpis: zapis };
  })();
}
