import { type Db, transaction } from "../db/db.js";
import { podKlucz, podnies, zdarzenie } from "./zwrot-zapis.js";
import { logEvent } from "./events.js";
import { zamknietyKoszPozycji, zdejmijZKosza, dolozDoKosza } from "./kosze-zwrotow.js";
import { skasujOutletSkladnikow } from "./koszyk-sklad.js";

/* ── Decyzja o zwrocie ───────────────────────────────────────────────────────
   Dwa pierwsze szczeble pracy: przyjęcie albo odmowa, potem ocena towaru.
   Stoją razem, bo cofnięcie przyjęcia pyta o oceny leżące nad nim.         */

/**
 * Werdykt biura: przyjęcie albo odmowa.
 *
 * ODMOWA WYMAGA POWODU i to nie jest formalność. §25a.5 stawia ją wśród dwóch
 * rzeczy nieodwracalnych; zwrot odrzucony bez uzasadnienia nie da się później
 * obronić przed klientem ani przed Allegro.
 *
 * Nasza odmowa jest czymś innym niż `rejection_code` z Allegro i dlatego siedzi
 * w osobnych kolumnach — pochodzenie decyzji jest tu informacją, nie
 * szczegółem (patrz komentarz przy tabeli).
 */
export function rozstrzygnijZwrot(
  database: Db, zwrotId: number, decyzja: "przyjety" | "odrzucony",
  powod: string | null, wersja: number, kto: { id: number; name: string },
  teraz = new Date(),
): { werdykt: string; wersja: number } {
  const uzasadnienie = (powod ?? "").trim();
  if (decyzja === "odrzucony" && uzasadnienie === "") {
    throw new Error("Odmowa zwrotu wymaga powodu — bez niego nie ma czego pokazać klientowi.");
  }
  return transaction(database, () => {
    podKlucz(database, zwrotId, wersja);
    database.prepare(`UPDATE zwrot_klienta
      SET werdykt=?, werdykt_at=?, werdykt_przez=?, werdykt_user_id=?, werdykt_powod=?
      WHERE id=?`).run(decyzja, teraz.toISOString(), kto.name, kto.id,
        uzasadnienie === "" ? null : uzasadnienie, zwrotId);
    podnies(database, zwrotId);
    /* NA OŚ, nie tylko do dziennika. `events` jest audytem SYSTEMU: nie ma
       retencji ani ekranu i nie odpowiada biuru „co się z tą sprawą działo". */
    zdarzenie(database, zwrotId, "werdykt",
      decyzja === "przyjety" ? "Zwrot przyjęty" : `Odmowa: ${uzasadnienie}`,
      { decyzja, powod: uzasadnienie || null }, kto, teraz.toISOString());
    logEvent(`zwrot_werdykt_${decyzja}`, kto.name, null,
      { zwrotId, powod: uzasadnienie || null }, kto.id, database);
    return { werdykt: decyzja, wersja: wersja + 1 };
  })();
}

/**
 * Cofa PRZYJĘCIE zwrotu — wraca do kubełka DECYZJA.
 *
 * Trzeci i ostatni szczebel drabiny cofania. Przyjęcie idzie JEDNYM kliknięciem, bez pytania o nic — i tak ma zostać, bo tak wygląda
 * typowy zwrot. Kliknięcie bez pytania musi jednak mieć drogę powrotną,
 * inaczej cena pomyłki jest wyższa niż cena pytania, którego celowo nie ma.
 *
 * ODMOWY NIE COFAMY. Idzie do Allegro jako oświadczenie wobec klienta i drugiej
 * takiej samej nie da się złożyć (422) — dlatego to ona ma potwierdzenie
 * w formie wpisanego powodu, a nie cofnięcie.
 *
 * OCENA MUSI ZEJŚĆ PIERWSZA. Schodzi się po JEDNYM szczeblu: gdyby cofnięcie
 * werdyktu czyściło przy okazji oceny, kasowałoby wpisy, których nikt o to nie
 * prosił — a przy pozycji z zamkniętego koszyka rozjechałoby papier
 * z zawartością, czyli obeszłoby bramkę z `ocenPozycje`. Zwrot z ustaloną
 * kwotą jest tym samym przypadkiem: kwota bez kompletu ocen nie istnieje.
 */
export function cofnijWerdykt(
  database: Db, zwrotId: number, wersja: number, kto: { id: number; name: string },
  teraz = new Date(),
): { wersja: number } {
  return transaction(database, () => {
    const z = podKlucz(database, zwrotId, wersja);
    if (!z.werdykt) throw new Error("Ten zwrot nie ma jeszcze werdyktu");
    if (z.werdykt === "odrzucony") {
      throw new Error(
        "Odmowy zwrotu nie cofam — poszła do klienta jako oświadczenie i drugiej " +
        "takiej samej Allegro nie przyjmie.");
    }
    const pieniadze = database.prepare(
      "SELECT zwrot_pieniedzy_id FROM zwrot_klienta WHERE id=?")
      .get(zwrotId) as { zwrot_pieniedzy_id: string | null };
    if (pieniadze.zwrot_pieniedzy_id) {
      throw new Error("Pieniądze zostały już oddane — przyjęcia nie cofam.");
    }
    /* KWOTA BEZ OCEN ISTNIEJE. `zapiszKwote` wymaga samego
       przyjęcia, więc komentarz wyżej zakładał za dużo: cofnięcie werdyktu
       zostawiało kwotę i zlecone ZW na zwrocie bez decyzji. */
    const kwota = database.prepare("SELECT kwota_grosze FROM zwrot_klienta WHERE id=?")
      .get(zwrotId) as { kwota_grosze: number | null };
    if (kwota.kwota_grosze != null) {
      throw new Error("Najpierw cofnij kwotę — przyjęcie jest pod nią.");
    }
    const ocenione = database.prepare(
      `SELECT id, nazwa FROM zwrot_klienta_pozycja
        WHERE zwrot_id=? AND ocena IS NOT NULL`).all(zwrotId) as Array<{ id: number; nazwa: string }>;
    /* Pozycja na wystawionym MM oceny nie odda (`ocenPozycje`), więc „najpierw
       cofnij oceny" byłoby drogą donikąd. Mówimy to wprost. */
    for (const p of ocenione) {
      const kosz = zamknietyKoszPozycji(database, Number(p.id));
      if (kosz) {
        throw new Error(`„${p.nazwa}” jest już na dokumencie MM koszyka ${kosz.kod} — ` +
          "przyjęcia nie cofnę, bo towar pojechał na regał.");
      }
    }
    if (ocenione.length > 0) {
      throw new Error(`Najpierw cofnij oceny (${ocenione.length}) — przyjęcie jest pod nimi.`);
    }

    const kiedy = teraz.toISOString();
    database.prepare(`UPDATE zwrot_klienta
      SET werdykt=NULL, werdykt_at=NULL, werdykt_przez=NULL, werdykt_user_id=NULL,
          werdykt_powod=NULL
      WHERE id=?`).run(zwrotId);
    podnies(database, zwrotId);
    zdarzenie(database, zwrotId, "werdykt_cofniety", "Cofnięto przyjęcie zwrotu", {}, kto, kiedy);
    logEvent("zwrot_werdykt_cofniety", kto.name, null, { zwrotId }, kto.id, database);
    return { wersja: wersja + 1 };
  })();
}

/** Trzy oceny pozycji zwrotu; `null` cofa ocenę. */
export type OcenaPozycji = "stan" | "utylizacja" | "outlet" | null;

/** Jak ocena brzmi na osi zwrotu — czyta ją człowiek, nie kod. */
const OPIS_OCENY: Record<Exclude<OcenaPozycji, null>, string> = {
  stan: "na stan", utylizacja: "utylizacja", outlet: "na outlet",
};

/**
 * Ocena towaru: na stan, do utylizacji albo na outlet. `null` cofa ocenę.
 *
 * OCENA „NA STAN" DOKŁADA POZYCJĘ DO KOSZYKA ZWROTÓW — bez
 * osobnego ruchu. Właściciel opisał obieg biura tak: „gdy agent zasiada do
 * zwrotów, to otwiera pustą MM i dodaje kolejno przedmioty ze zwrotów; gdy
 * koszyk się zapełni, zamyka MM i tak w kółko". Naciśnięcie, które operator
 * i tak wykonuje, JEST tym dołożeniem; osobny przycisk kazałby mu powiedzieć
 * dwa razy to samo.
 *
 * OCENY SĄ TRZY, a trzecia ma warunek. Przycisk, który wygląda jak decyzja,
 * a nie prowadzi donikąd, kosztuje operatora namysł przy każdej pozycji.
 *
 * „Outlet" nie tworzy dokumentu — magazyn outletowy właściciel obsługuje
 * RĘKĄ. Wolno mu tu stać, bo kończy się LISTĄ ROBOCZĄ: `pozycjeNaOutlet`
 * wymienia, co czeka na przeniesienie, a `przeniesionoNaOutlet` to odklikuje.
 *
 * Czego ta ocena BRONI: towar używany bez własnej oceny dostawał „na stan",
 * jechał na halę i wracał MM-em powrotnym na półkę pickingową obok
 * fabrycznych. Kompletujący brał ten, który stał bliżej.
 *
 * KAŻDA OCENA MA SWÓJ KOSZYK. „Stan" idzie na regał zwrotów,
 * „utylizacja" na magazyn odpadu — decyzja właściciela.
 *
 * Odpad bez `MAG_ID_ODP` w `wertis.env`: ocena się zapisuje, koszyka nie ma. Zgadnięty numer magazynu wystawiłby
 * dokument przesuwający złom w cudze miejsce.
 *
 * `koszyk` w wyniku mówi, czy dołożenie się udało. Pozycja bez kartoteki nie
 * ma `tw_id`, a MM przesuwa stany kartotek — ocena zapisuje się mimo to, bo
 * jest faktem o towarze, ale ekran musi powiedzieć, czego nie zrobił.
 */
export function ocenPozycje(
  database: Db, pozycjaId: number, ocena: OcenaPozycji,
  wersja: number, kto: { id: number; name: string }, teraz = new Date(),
  koszId?: number | null,
): { wersja: number; koszyk: number | null } {
  const p = database.prepare(
    "SELECT id, zwrot_id, nazwa, ocena FROM zwrot_klienta_pozycja WHERE id=?")
    .get(pozycjaId) as
    { id: number; zwrot_id: number; nazwa: string; ocena: string | null } | undefined;
  if (!p) throw new Error("Nie znaleziono pozycji zwrotu");
  return transaction(database, () => {
    const z = podKlucz(database, Number(p.zwrot_id), wersja);
    /* Ocena ma sens dopiero po przyjęciu. Ocenianie towaru ze zwrotu, którego
       nie przyjęliśmy, zostawiałoby w bazie decyzję o czymś, co nie wraca. */
    if (z.werdykt !== "przyjety") throw new Error("Najpierw przyjmij zwrot");
    /* ODMOWA PRZED ZAPISEM, nie po nim: pozycja z zamkniętego koszyka jest już
       na dokumencie MM, który pojechał na halę. Zmiana oceny zostawiłaby
       towar na cudzym papierze bez tropu przy szukaniu. */
    const zamkniety = zamknietyKoszPozycji(database, pozycjaId);
    if (zamkniety) {
      throw new Error(`Pozycja jest na zamkniętym koszyku ${zamkniety.kod} — ` +
        "dokument już pojechał na halę.");
    }
    database.prepare(`UPDATE zwrot_klienta_pozycja
      SET ocena=?, ocena_at=?, ocena_przez=? WHERE id=?`)
      .run(ocena, ocena === null ? null : teraz.toISOString(),
        ocena === null ? null : kto.name, pozycjaId);
    podnies(database, Number(p.zwrot_id));
    /* Zdanie niesie NAZWĘ TOWARU, nie identyfikator pozycji: oś czyta człowiek
       szukający odpowiedzi „co się stało z tym sekatorem", a numer wiersza nie
       odpowiada na nic. */
    zdarzenie(database, Number(p.zwrot_id), ocena === null ? "ocena_cofnieta" : "ocena",
      ocena === null ? `${p.nazwa} — cofnięto ocenę` : `${p.nazwa} — ${OPIS_OCENY[ocena]}`,
      { pozycjaId, ocena }, kto, teraz.toISOString());
    logEvent(ocena === null ? "zwrot_ocena_cofnieta" : "zwrot_ocena", kto.name, null,
      { zwrotId: Number(p.zwrot_id), pozycjaId, ocena }, kto.id, database);
    /* Zmiana oceny ZDEJMUJE z koszyka, zanim cokolwiek dołoży. Inaczej
       „na stan", potem „utylizacja" zostawiłoby towar na dokumencie MM,
       którego nikt już nie chce na regale. Kosza z DOKUMENTEM to nie rusza —
       tamten pojechał na halę z wystawionym papierem (bramka wyżej). */
    zdejmijZKosza(database, pozycjaId, kto);
    /* ZMIANA OCENY KASUJE ODŁOŻONE SKŁADNIKI, zanim cokolwiek wróci do pudła.
       Odłożenie części ma sens tylko przy „na stan", a nowa ocena to nowa
       decyzja o całej pozycji. Ta sama ocena drugi raz niczego nie zmienia,
       więc oznaczenia zostają, a `dolozDoKosza` je pominie. */
    if ((p.ocena ?? null) !== ocena) skasujOutletSkladnikow(database, pozycjaId, kto);
    /* Każda ocena do SWOJEGO koszyka. `zdejmijZKosza` wyżej zdejmuje
       z dowolnego kosza bez dokumentu, więc „na stan", potem „utylizacja"
       przenosi pozycję z jednego pudła do drugiego, a nie zostawia jej w obu. */
    /* OUTLET NIE MA KOSZYKA i to jest jego definicja, nie brak. Magazyn
       outletowy nie jest skonfigurowany, więc dokument MM nie miałby dokąd
       jechać — a zgadnięty numer przesunąłby używkę w cudze miejsce. */
    /* WSKAZANY KOSZYK JEDZIE DALEJ. Przy kilku otwartych pudłach
       `dolozDoKosza` odmawia zgadywania i oddaje wybór ekranowi — decyzja
       właściciela. Przy jednym pudle nikt o nic nie pyta. */
    const koszyk = ocena === null || ocena === "outlet" ? null
      : dolozDoKosza(database, pozycjaId, kto, teraz,
        ocena === "utylizacja" ? "odpad" : "zwroty", koszId);
    /* Zmiana oceny na inną KASUJE ślad przeniesienia: pozycja, która wraca do
       obiegu magazynowego, nie czeka już na niczyją rękę przy regale. */
    if (ocena !== "outlet") {
      database.prepare(
        "UPDATE zwrot_klienta_pozycja SET outlet_at=NULL, outlet_przez=NULL WHERE id=?")
        .run(pozycjaId);
    }
    return { wersja: wersja + 1, koszyk };
  })();
}
