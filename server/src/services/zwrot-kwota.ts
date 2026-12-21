import { type Db, transaction } from "../db/db.js";
import { iloscLiczona } from "./ilosc-zwrotu.js";
import { podKlucz, podnies, zdarzenie, ZwrotConflict } from "./zwrot-zapis.js";
import { logEvent } from "./events.js";
import { zakolejkujZw, odsunZwPrzedRecznym } from "./zw-automat.js";
import { wypuscGotoweKoszyki } from "./kosze-zwrotow.js";

/* ── Pieniądze zwrotu ────────────────────────────────────────────────────────
   Potrącenie, kwota i korekta, czyli ostatnie szczeble przed zamknięciem.
   Stoją razem, bo cofnięcie kwoty odmawia, dopóki stoi na niej korekta.
   Sam przelew zleca `zwrot-pieniedzy.ts`.                                  */

export function zapiszPotracenie(
  database: Db, pozycjaId: number, grosze: number | null, powod: string,
  wersja: number, kto: { id: number; name: string }, teraz = new Date(),
): { wersja: number; potracenieGrosze: number | null } {
  const p = database.prepare(
    "SELECT id, zwrot_id, cena_grosze, ilosc, ilosc_zwrocona FROM zwrot_klienta_pozycja WHERE id=?")
    .get(pozycjaId) as { id: number; zwrot_id: number; cena_grosze: number; ilosc: number;
      ilosc_zwrocona: number | null } | undefined;
  if (!p) throw new Error("Nie znaleziono pozycji zwrotu");

  const uzasadnienie = (powod ?? "").trim();
  if (grosze !== null) {
    if (!Number.isInteger(grosze) || grosze < 0) {
      throw new Error("Potrącenie to pełne grosze, nie mniej niż zero.");
    }
    /* Widełki z tego, co WRÓCIŁO, nie z deklaracji — ta sama
       liczba, z której `zapiszKwote` liczy wartość linii. Inaczej linia
       wychodziła ujemna, a wypłata odmawiała bez drogi wyjścia. */
    const wartosc = Math.round(Number(p.cena_grosze) * iloscLiczona(p));
    if (grosze > wartosc) {
      throw new Error(
        `Potrącenie nie może przekroczyć wartości pozycji (${(wartosc / 100).toFixed(2)}).`);
    }
    if (uzasadnienie === "") {
      throw new Error("Potrącenie wymaga powodu — to jego treść zobaczy klient.");
    }
  }

  return transaction(database, () => {
    const z = podKlucz(database, Number(p.zwrot_id), wersja);
    /* Tak samo jak ocena: potrącenie ma sens dopiero po przyjęciu zwrotu.
       Obniżanie kwoty przy zwrocie, którego nie przyjmujemy, zostawiałoby
       w bazie decyzję o pieniądzach, które i tak nie wyjdą. */
    if (z.werdykt !== "przyjety") throw new Error("Najpierw przyjmij zwrot");
    database.prepare(`UPDATE zwrot_klienta_pozycja
      SET potracenie_grosze=?, potracenie_powod=?, potracenie_at=?, potracenie_przez=?
      WHERE id=?`).run(
      grosze, grosze === null ? null : uzasadnienie,
      grosze === null ? null : teraz.toISOString(),
      grosze === null ? null : kto.name, pozycjaId);
    podnies(database, Number(p.zwrot_id));
    logEvent(grosze === null ? "zwrot_potracenie_cofniete" : "zwrot_potracenie",
      kto.name, null,
      { zwrotId: Number(p.zwrot_id), pozycjaId, grosze, powod: uzasadnienie || null },
      kto.id, database);
    return { wersja: wersja + 1, potracenieGrosze: grosze };
  })();
}

/**
 * Kwota do oddania — z ZAZNACZENIA, nie z liczby przysłanej przez panel.
 *
 * §25a.3 mówi wprost: „Liczy ją serwer, panel niczego nie zgaduje". Panel
 * przysyła więc listę zaznaczonych pozycji i informację o dostawie, a sumę
 * składa ta funkcja. Gdyby przyjmowała gotową liczbę, dałoby się zapisać
 * dowolną kwotę żądaniem z pominięciem ekranu — a to są cudze pieniądze.
 *
 * `kwota_wariant` wylicza się z zaznaczenia i jest ETYKIETĄ, nie wyborem:
 * wszystko z dostawą to `pelna`, wszystko bez niej `bez_wysylki`, każde inne
 * zaznaczenie `inna`.
 */
export function zapiszKwote(
  database: Db, zwrotId: number, wybor: { pozycjeIds: number[]; dostawa: boolean },
  wersja: number, kto: { id: number; name: string }, teraz = new Date(),
): { kwotaGrosze: number; dostawaGrosze: number; wariant: string; wersja: number } {
  const wynik = transaction(database, () => {
    const z = podKlucz(database, zwrotId, wersja);
    if (z.werdykt !== "przyjety") throw new Error("Najpierw przyjmij zwrot");

    const wszystkie = database.prepare(
      `SELECT id, cena_grosze, ilosc, ilosc_zwrocona, potracenie_grosze
         FROM zwrot_klienta_pozycja WHERE zwrot_id=?`)
      .all(zwrotId) as Array<{ id: number; cena_grosze: number; ilosc: number;
        ilosc_zwrocona: number | null; potracenie_grosze: number | null }>;
    const znane = new Set(wszystkie.map((p) => Number(p.id)));
    /* Obca pozycja ODPADA GŁOŚNO. Ciche pominięcie zapisałoby kwotę niższą,
       niż operator widział na ekranie — a on kliknął to, co widział. */
    const obce = wybor.pozycjeIds.filter((id) => !znane.has(Number(id)));
    if (obce.length) {
      throw new Error(`Pozycje ${obce.join(", ")} nie należą do tego zwrotu.`);
    }
    const wybrane = new Set(wybor.pozycjeIds.map(Number));
    /* Potrącenie odejmuje SERWER, z tego, co zapisano przy pozycji — panel
       nadal nie przysyła ani jednej liczby o pieniądzach. Widełki sprawdziło
       `zapiszPotracenie`, więc suma nie ma prawa zejść poniżej zera. */
    const suma = wszystkie
      .filter((p) => wybrane.has(Number(p.id)))
      /* PO TYM, CO WRÓCIŁO, nie po deklaracji klienta. */
      .reduce((s, p) => s + Math.round(Number(p.cena_grosze) * iloscLiczona(p))
        - Number(p.potracenie_grosze ?? 0), 0);

    /* Koszt dostawy bierze się z ZAMÓWIENIA, nie ze zwrotu: Allegro nie
       przysyła go przy zwrocie. Brak zamówienia znaczy zero, bo nie ma czego
       oddać — a nie „oddaj nieznaną kwotę".

       KTÓRĄ dostawę oddajemy — decyzja właściciela. Tę,
       którą klient WYBRAŁ i za którą zapłacił, czyli `dostawa_grosze`
       z zamówienia. Pytanie było realne, bo ustawa pozwala oddać MNIEJ:
       gdy klient wybrał opcję droższą niż najtańsza zwykła, sprzedawca nie
       musi dopłacać różnicy. Oddajemy więcej i to jest wybór, nie
       przeoczenie — tak samo rozlicza to Allegro, a liczenie najtańszej
       opcji wymagałoby cennika oferty, którego przy zwrocie nie mamy. */
    const dostawa = wybor.dostawa
      ? Number((database.prepare(`SELECT k.dostawa_grosze AS d FROM zamowienie_klienta k
          JOIN zwrot_klienta z ON z.order_id = k.external_id
            AND z.channel_account_id = k.channel_account_id
          WHERE z.id=?`).get(zwrotId) as { d: number | null } | undefined)?.d ?? 0)
      : 0;

    const wariant = wybrane.size === wszystkie.length
      ? (wybor.dostawa ? "pelna" : "bez_wysylki")
      : "inna";

    database.prepare("UPDATE zwrot_klienta_pozycja SET w_zwrocie=0 WHERE zwrot_id=?").run(zwrotId);
    if (wybrane.size) {
      const znaki = [...wybrane].map(() => "?").join(",");
      database.prepare(
        `UPDATE zwrot_klienta_pozycja SET w_zwrocie=1 WHERE id IN (${znaki})`).run(...wybrane);
    }
    database.prepare(`UPDATE zwrot_klienta
      SET kwota_grosze=?, kwota_dostawa_grosze=?, kwota_wariant=?, kwota_at=?, kwota_przez=?
      WHERE id=?`).run(suma + dostawa, dostawa, wariant, teraz.toISOString(), kto.name, zwrotId);
    podnies(database, zwrotId);
    /* Zdanie mówi KWOTĘ I WARIANT, bo po zamknięciu zwrotu to jest jedyne
       miejsce, w którym widać, ile obiecano klientowi i za co. */
    zdarzenie(database, zwrotId, "kwota",
      `Do oddania ${((suma + dostawa) / 100).toFixed(2)} (${NAZWA_WARIANTU[wariant] ?? wariant})`,
      { kwotaGrosze: suma + dostawa, dostawaGrosze: dostawa, wariant }, kto,
      teraz.toISOString());
    logEvent("zwrot_kwota", kto.name, null,
      { zwrotId, kwotaGrosze: suma + dostawa, dostawaGrosze: dostawa, wariant,
        pozycje: [...wybrane] }, kto.id, database);
    return { kwotaGrosze: suma + dostawa, dostawaGrosze: dostawa, wariant, wersja: wersja + 1 };
  })();

  /* ZW ZLECA SIĘ SAM PO KWOCIE (decyzja właściciela). PO transakcji,
     bo `zakolejkujZw` otwiera własną, a `BEGIN IMMEDIATE` się nie zagnieżdża.
     Pod parasolem: kwota jest zapisana i obiecana klientowi, a nieudane
     zlecenie ZW nie ma prawa jej wywrócić — biuro wystawi ZW ręką. Wersji
     zwrotu zlecenie nie podnosi, więc panel zapisuje dalej bez konfliktu. */
  try {
    zakolejkujZw(database, zwrotId, kto, teraz);
  } catch (e) {
    console.error("[zw] zlecenie nie weszło:", zwrotId, e instanceof Error ? e.message : e);
  }
  return wynik;
}

/**
 * Cofa ustaloną kwotę — zwrot wraca do DO ZWROTU.
 *
 * §25a.5 obiecuje cofnięcie wszędzie poza oddaniem pieniędzy i odmową. Kwota
 * była z tej obietnicy wyjęta: nadpisać dawało się ją tylko w kubełku DO
 * ZWROTU, a zapis natychmiast z niego wyprowadzał. Pomyłka w zaznaczeniu
 * zostawała więc na zawsze.
 *
 * DWIE ODMOWY, obie z nazwą, po czym szukać:
 *
 * 1. **Pieniądze wyszły.** `zwrot_pieniedzy_id` znaczy, że przelew poszedł do
 *    klienta PRZECIW tej kwocie, a wiersz jest jedynym jego śladem. Ta sama
 *    zasada, co bramka w `zwroty-reset.ts`. Poprawia się to dopłatą w panelu
 *    Allegro, nie skasowaniem liczby u nas.
 * 2. **Korekta stoi.** Cofa się o JEDEN szczebel: najpierw korekta, potem
 *    kwota. Bez tego zdania człowiek dostałby gołe „Zwrot jest zamknięty"
 *    z `podKlucz` i nie wiedziałby, że droga wyjścia istnieje.
 *
 * Pozycje wracają do `w_zwrocie=0`, bo ta kolumna JEST zaznaczeniem: gdyby
 * została, następna wycena startowałaby z cudzego wyboru.
 */
export function cofnijKwote(
  database: Db, zwrotId: number, wersja: number, kto: { id: number; name: string },
  teraz = new Date(),
): { wersja: number } {
  return transaction(database, () => {
    const z = database.prepare(
      `SELECT wersja, kwota_grosze, korekta_numer, zwrot_pieniedzy_id
         FROM zwrot_klienta WHERE id=?`).get(zwrotId) as
      { wersja: number; kwota_grosze: number | null; korekta_numer: string | null;
        zwrot_pieniedzy_id: string | null } | undefined;
    if (!z) throw new Error("Nie znaleziono zwrotu");
    if (Number(z.wersja) !== wersja) {
      throw new ZwrotConflict(
        "Zwrot zmienił się w międzyczasie — odśwież i sprawdź, co zrobił inny agent.",
        { wersja: Number(z.wersja), przyslana: wersja });
    }
    if (z.kwota_grosze === null) throw new Error("Ten zwrot nie ma ustalonej kwoty");
    if (z.zwrot_pieniedzy_id) {
      throw new Error(
        "Pieniądze zostały już oddane — kwoty nie cofam. Różnicę dopłać w panelu Allegro.");
    }
    if (z.korekta_numer) {
      throw new Error(`Najpierw cofnij korektę ${z.korekta_numer} — kwota jest pod nią.`);
    }
    /* ZW zlecony z TEJ kwoty czeka w kolejce albo już powstał.
       Czekający anulujemy — poprawiona kwota zleci nowy. Wystawiony
       zatrzymuje cofnięcie, bo dokument stoi w Subiekcie na starą kwotę. */
    odsunZwPrzedRecznym(database, zwrotId, "kwota", teraz);

    const kiedy = teraz.toISOString();
    database.prepare("UPDATE zwrot_klienta_pozycja SET w_zwrocie=0 WHERE zwrot_id=?").run(zwrotId);
    database.prepare(
      `UPDATE zwrot_klienta
        SET kwota_grosze=NULL, kwota_dostawa_grosze=NULL, kwota_wariant=NULL,
            kwota_at=NULL, kwota_przez=NULL
        WHERE id=?`).run(zwrotId);
    podnies(database, zwrotId);
    zdarzenie(database, zwrotId, "kwota_cofnieta",
      `Cofnięto kwotę ${(Number(z.kwota_grosze) / 100).toFixed(2)}`,
      { kwotaGrosze: Number(z.kwota_grosze) }, kto, kiedy);
    logEvent("zwrot_kwota_cofnieta", kto.name, null,
      { zwrotId, kwotaGrosze: Number(z.kwota_grosze) }, kto.id, database);
    return { wersja: wersja + 1 };
  })();
}

/* ── Korekta i zamknięcie ────────────────────────────────────────────────────
   Piąty kubełek był ślepym zaułkiem: `kubelekZwrotu` routuje po
   `korekta_numer`, a tej kolumny nic nie zapisywało. Zwrot z ustaloną kwotą
   stał w DO KOREKTY na zawsze, a ekran pisał przy nim „czeka na własne
   wydanie".

   KOREKTĘ WYSTAWIA CZŁOWIEK W SUBIEKCIE, a panel zapisuje jej numer. To nie
   jest półśrodek w drodze do automatu, tylko jedyna droga, jaką dziś widać:
   `korekta_zwrot` w kolejce Sfery potrzebuje `dok_Id` dokumentu SPRZEDAŻY,
   a read-model `sgt_dokument` trzyma wyłącznie FZ i PZ — zakupy. Bez tego
   identyfikatora automat musiałby go zgadywać, a zgadywanie kształtu cudzej
   bazy kosztowało już w tym repo trzy wydania.

   PIENIĄDZE NADAL ODDAJE CZŁOWIEK w panelu Allegro. Zamknięcie znaczy tu
   „nasza część jest zrobiona", nie „klient dostał przelew" — i tak samo mówi
   o tym ekran.                                                              */

/**
 * Numer korekty wystawionej w Subiekcie. Zamyka zwrot.
 *
 * Zamknięcie zapisujemy WPROST w `zamkniety_at`, choć `kubelekZwrotu`
 * wywiódłby je z samego numeru. Godzina zejścia sprawy z biurka jest faktem,
 * którego z obecności napisu nie da się odtworzyć.
 */
export function zapiszKorekte(
  database: Db, zwrotId: number, numer: string, wersja: number,
  kto: { id: number; name: string }, teraz = new Date(),
): { korektaNumer: string; zamknietyAt: string; wersja: number } {
  const dokument = (numer ?? "").trim();
  if (!dokument) {
    throw new Error("Korekta wymaga numeru dokumentu z Subiekta — bez niego nic nie domyka.");
  }
  const wynik = transaction(database, () => {
    podKlucz(database, zwrotId, wersja);
    /* Kolejność bramek jest UMOWĄ kolejki. Numer zapisany przed kwotą
       przeskoczyłby zwrot z DO ZWROTU wprost do zamkniętych — czyli zamknąłby
       sprawę pieniędzy, o których nikt nie zdecydował. */
    const stan = database.prepare(
      "SELECT werdykt, kwota_grosze FROM zwrot_klienta WHERE id=?")
      .get(zwrotId) as { werdykt: string | null; kwota_grosze: number | null };
    if (stan.werdykt !== "przyjety") throw new Error("Najpierw przyjmij zwrot");
    if (stan.kwota_grosze === null) throw new Error("Najpierw ustal kwotę do oddania");
    /* Człowiek wyprzedza automat. Bez anulowania czekającego ZW
       powstałby drugi dokument obok tego, którego numer właśnie wpisano. */
    odsunZwPrzedRecznym(database, zwrotId, "korekta", teraz);

    const kiedy = teraz.toISOString();
    /* `reczne` odróżnia to od numeru znalezionego w Subiekcie przez automat.
       Wybór człowieka nie ma udawać faktu z danych, ale i odwrotnie:
       fakt z danych nie ma udawać czyjejś decyzji. */
    database.prepare(`UPDATE zwrot_klienta
      SET korekta_numer=?, korekta_zrodlo='reczne', zamkniety_at=? WHERE id=?`)
      .run(dokument, kiedy, zwrotId);
    podnies(database, zwrotId);
    zdarzenie(database, zwrotId, "korekta", `Korekta ${dokument}`, { numer: dokument }, kto, kiedy);
    logEvent("zwrot_korekta", kto.name, null, { zwrotId, numer: dokument }, kto.id, database);
    return { korektaNumer: dokument, zamknietyAt: kiedy, wersja: wersja + 1 };
  })();

  /* Ten numer bywa OSTATNIM brakującym w koszyku, który stoi zamknięty
     i czeka na komplet korekt. MM wychodzi wtedy natychmiast,
     a nie po najbliższym takcie — biuro wpisuje numer i odchodzi.

     PO transakcji, nie w niej: `transaction` woła `BEGIN IMMEDIATE`, którego
     SQLite nie zagnieżdża. Wypuszczenie ma zresztą własną atomowość na
     koszyk i nie ma prawa wywrócić zapisu numeru. */
  wypuscGotoweKoszyki(database, teraz);
  return wynik;
}

/**
 * Cofnięcie korekty — JEDYNA operacja dozwolona na zamkniętym zwrocie.
 *
 * §25a.5: potwierdzenie dostają dwie rzeczy nieodwracalne (oddanie pieniędzy
 * i odmowa), reszta ma cofnięcie. Numer dokumentu jest tu przepisywany
 * z Subiekta ręką, więc literówka jest zdarzeniem normalnym, nie awarią.
 *
 * Cofamy KOREKTĘ, nie pracę nad zwrotem: werdykt, oceny i kwota zostają, więc
 * zwrot wraca do DO KOREKTY, a nie na początek kolejki.
 */
export function cofnijKorekte(
  database: Db, zwrotId: number, wersja: number, kto: { id: number; name: string },
  teraz = new Date(),
): { wersja: number } {
  return transaction(database, () => {
    /* Z pominięciem `podKlucz`: ta bramka odrzuca zwrot zamknięty, a tu
       zamknięcie jest właśnie tym, co cofamy. Wersji pilnujemy tak samo. */
    const z = database.prepare(
      "SELECT wersja, korekta_numer FROM zwrot_klienta WHERE id=?")
      .get(zwrotId) as { wersja: number; korekta_numer: string | null } | undefined;
    if (!z) throw new Error("Nie znaleziono zwrotu");
    if (Number(z.wersja) !== wersja) {
      throw new ZwrotConflict(
        "Zwrot zmienił się w międzyczasie — odśwież i sprawdź, co zrobił inny agent.",
        { wersja: Number(z.wersja), przyslana: wersja });
    }
    if (!z.korekta_numer) throw new Error("Ten zwrot nie ma zapisanej korekty");

    const kiedy = teraz.toISOString();
    database.prepare(
      `UPDATE zwrot_klienta
        SET korekta_numer=NULL, korekta_zrodlo=NULL, zamkniety_at=NULL,
            korekta_queue_id=NULL WHERE id=?`).run(zwrotId);
    /* `korekta_queue_id` ODPINAMY. Wykonane zadanie ZW zostałoby
       inaczej przy zwrocie i `wpiszNumeryZw` wpisałby cofnięty numer z powrotem
       w ciągu minuty. Sam dokument zostaje w Subiekcie — usuwa go biuro. */
    podnies(database, zwrotId);
    zdarzenie(database, zwrotId, "korekta_cofnieta", `Cofnięto korektę ${z.korekta_numer}`,
      { numer: z.korekta_numer }, kto, kiedy);
    logEvent("zwrot_korekta_cofnieta", kto.name, null,
      { zwrotId, numer: z.korekta_numer }, kto.id, database);
    return { wersja: wersja + 1 };
  })();
}

/**
 * Wariant kwoty po ludzku — na oś, nie do bazy.
 *
 * Kolumna niesie `pelna` / `bez_wysylki` / `inna`, bo to KLUCZ. Oś czyta
 * człowiek, a „bez_wysylki" w zdaniu o pieniądzach wygląda jak usterka.
 */
const NAZWA_WARIANTU: Record<string, string> = {
  pelna: "pełna", bez_wysylki: "bez wysyłki", inna: "część pozycji",
};
