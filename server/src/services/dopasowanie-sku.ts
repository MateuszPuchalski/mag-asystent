import type { Db } from "../db/db.js";

/* ── Mostek oferta → kartoteka ───────────────────────────────────────────────
   Bez tego mostka pozycja zwrotu nie ma zdjęcia: `zdjecie_cache`
   i `zdjecie_wlasne` są kluczowane po `tw_id`.

   Łańcuch ma pięć ogniw, a operator ma odróżnić „sprzedawca nie wypełnił
   SKU" od „zamówienia jeszcze nie pobrano" od „kod ma błąd". Dlatego
   `Dopasowanie` niesie POWÓD, a nie tylko wynik.

   DOPASOWANIE JEST PROPOZYCJĄ, NIE FAKTEM. Projekt panelu §4.3 żąda, żeby
   kartoteka wskazana przez agenta nie udawała faktu z Allegro; wybór automatu
   tym bardziej. §11.3 każe pokazywać źródło i poziom pewności. Ta funkcja
   niczego nie zapisuje — liczy się przy odczycie.

   PO NAZWIE NIE SZUKAMY W KARTOTECE NIGDY. `routes/products.ts` opisuje,
   dlaczego furtka na literówki nie może otwierać karty sama: przeszukuje
   trzy i pół tysiąca kartotek i prowadzi do CUDZEJ. Dopasowanie po nazwie
   W OBRĘBIE JEDNEGO ZNANEGO ZAMÓWIENIA to co innego — zbiór ma dwie do
   pięciu pozycji i wszystkie pochodzą z tej samej transakcji.             */

export type PewnoscDopasowania =
  | "brak"
  | "sku"
  | "pamiec"
  | "jedyna_pozycja"
  | "nazwa_w_zamowieniu"
  | "niejednoznaczne";

/** Które ogniwo pękło. Ekran zamienia to na zdanie, panel — na licznik. */
export type PowodBraku =
  | "brak_zamowienia_w_zwrocie"
  | "zamowienie_niepobrane"
  | "oferty_nie_ma_w_zamowieniu"
  | "oferta_bez_sku"
  | "sku_nie_trafia"
  | "symbol_zdublowany"
  /* Skrzynka: snapshotu oferty jeszcze nie ma, więc SKU nie ma
     skąd wziąć. To stan PRZEJŚCIOWY — takt `allegro-oferty` dociągnie go
     w kilka minut — i ekran ma powiedzieć to, zamiast milczeć jak przy
     ofercie bez SKU, która nie naprawi się sama. */
  | "oferta_niepobrana"
  | null;

export interface Dopasowanie {
  pewnosc: PewnoscDopasowania;
  twId: number | null;
  symbol: string | null;
  /** Zdanie dla ekranu — §11.3 żąda widocznego źródła, nie samej wartości. */
  zrodlo: string;
  powod: PowodBraku;
  /**
   * Po której kolumnie trafiło złączenie z pozycją zamówienia.
   *
   * To NIE jest ozdoba, tylko odpowiedź na pytanie, którego nie rozstrzyga
   * ani specyfikacja, ani sonda — patrz `dopasujPozycjeZamowienia`.
   */
  poKolumnie: "offer_id" | "external_id" | null;
}

const brak = (powod: PowodBraku, zrodlo: string): Dopasowanie =>
  ({ pewnosc: "brak", twId: null, symbol: null, zrodlo, powod, poKolumnie: null });

export interface PozycjaZamowienia {
  id: number;
  offer_id: string | null;
  external_id: string | null;
  nazwa: string;
  sku: string | null;
}

/**
 * Pozycja zamówienia odpowiadająca pozycji zwrotu.
 *
 * ZŁĄCZENIE IDZIE PO OBU KOLUMNACH, i to jest świadome. Specyfikacja Allegro
 * nie rozstrzyga, czy `CustomerReturnItem.offerId` należy do tej samej
 * przestrzeni co `CheckoutFormLineItem.offer.id`:
 *
 *   - przykład `offerId` to UUID, a `offer.id` jest wszędzie numeryczny,
 *   - w tym samym schemacie `url` kończy się numerem oferty, więc gdyby
 *     `offerId` nim był, przykład URL-a kończyłby się na nim,
 *   - UUID-owy kształt pokrywa się z `lineItems[].id`, czyli z przestrzenią
 *     POZYCJI zamówienia.
 *
 * Ale to są PRZYKŁADY, a `docs/allegro/README.md` ostrzega, że bywają
 * niezgodne ze schematem — oba pola są `type: string` bez `format`. Sonda też
 * tego nie rozstrzygnie: `services/ksztalt.ts` pokazuje wartości wyłącznie
 * dla pól słownikowych.
 *
 * Zamiast zgadywać, pytamy o obie kolumny i zapisujemy, która trafiła.
 * Poprawne pod każdym odczytem, a przy okazji odpowiada na to pytanie danymi
 * z produkcji zamiast domysłem.
 */
export function dopasujPozycjeZamowienia(
  database: Db,
  channelAccountId: number,
  orderId: string | null,
  offerId: string | null,
  nazwa: string,
): { pozycja: PozycjaZamowienia | null; poKolumnie: Dopasowanie["poKolumnie"];
     pewnosc: PewnoscDopasowania; pusteZamowienie: boolean } {
  return wybierzPozycjeZamowienia(
    pozycjeZamowienia(database, channelAccountId, orderId), offerId, nazwa);
}

const pozycjeZamowienia = (database: Db, konto: number, orderId: string | null) =>
  database.prepare(`SELECT p.id, p.offer_id, p.external_id, p.nazwa, p.sku
    FROM zamowienie_klienta k
    JOIN zamowienie_klienta_pozycja p ON p.zamowienie_id = k.id
    WHERE k.channel_account_id = ? AND k.external_id = ?`)
    .all(konto, orderId) as unknown as PozycjaZamowienia[];

/**
 * Sam wybór, bez odczytu bazy. Osobno, bo kolejka zwrotów ma pozycje wszystkich
 * zamówień w pamięci, a pytanie o każdą z osobna kosztowało tysiące zapytań.
 */
export function wybierzPozycjeZamowienia<P extends PozycjaZamowienia>(
  pozycje: P[], offerId: string | null, nazwa: string,
): { pozycja: P | null; poKolumnie: Dopasowanie["poKolumnie"];
     pewnosc: PewnoscDopasowania; pusteZamowienie: boolean } {
  if (!pozycje.length) {
    return { pozycja: null, poKolumnie: null, pewnosc: "brak", pusteZamowienie: true };
  }
  if (offerId) {
    const poOfercie = pozycje.filter((p) => p.offer_id === offerId);
    if (poOfercie.length === 1) {
      return { pozycja: poOfercie[0], poKolumnie: "offer_id", pewnosc: "sku", pusteZamowienie: false };
    }
    const poPozycji = pozycje.filter((p) => p.external_id === offerId);
    if (poPozycji.length === 1) {
      return { pozycja: poPozycji[0], poKolumnie: "external_id", pewnosc: "sku", pusteZamowienie: false };
    }
  }
  /* Zapas pierwszy: zamówienie z JEDNĄ pozycją nie ma czego mylić. */
  if (pozycje.length === 1) {
    return { pozycja: pozycje[0], poKolumnie: null, pewnosc: "jedyna_pozycja", pusteZamowienie: false };
  }
  /* Zapas drugi: dokładnie jedna pozycja tego zamówienia o zgodnej nazwie. */
  const poNazwie = pozycje.filter(
    (p) => p.nazwa.trim().toLowerCase() === nazwa.trim().toLowerCase());
  if (poNazwie.length === 1) {
    return { pozycja: poNazwie[0], poKolumnie: null, pewnosc: "nazwa_w_zamowieniu", pusteZamowienie: false };
  }
  return { pozycja: null, poKolumnie: null, pewnosc: "brak", pusteZamowienie: false };
}

/**
 * Kartoteka wskazana przez SKU.
 *
 * Trim po OBU stronach porównania: `subiekt.mssql.ts` nie trimuje
 * `tw_Symbol` przy imporcie, więc symbol z białym znakiem na końcu
 * inaczej nie trafiłby nigdy.
 *
 * Dwa trafienia to NIE powód do wybrania pierwszego. Symbol miał być
 * unikalny; skoro nie jest, rozstrzyga człowiek.
 */
export function kartotekaPoSku(database: Db, sku: string | null | undefined) {
  const szukane = (sku ?? "").trim();
  if (!szukane) return { stan: "puste" as const, twId: null, symbol: null };
  const trafienia = database.prepare(
    "SELECT tw_id, symbol FROM sgt_towar WHERE TRIM(symbol) = ? COLLATE NOCASE LIMIT 2"
  ).all(szukane) as unknown as Kartoteka[];
  return rozstrzygnij(trafienia);
}

interface Kartoteka { tw_id: number; symbol: string }

/** Jedno trafienie wiąże, dwa nie — wspólne dla pytania o jeden symbol i o całą kolejkę. */
function rozstrzygnij(trafienia: Kartoteka[]) {
  if (trafienia.length === 0) return { stan: "brak" as const, twId: null, symbol: null };
  if (trafienia.length > 1) return { stan: "wiele" as const, twId: null, symbol: null };
  return { stan: "jedno" as const, twId: Number(trafienia[0].tw_id), symbol: trafienia[0].symbol };
}

interface Wskazanie {
  tw_id: number; tw_symbol: string; wskazano_przez: string;
  sku: string | null; sku_wtedy: string | null;
}

/** Wcześniejsze wskazanie tej samej oferty — pamięć wzorowana na `ean_alias`. */
export function zPamieci(database: Db, channelAccountId: number, offerId: string | null) {
  if (!offerId) return null;
  return (database.prepare(
    `SELECT tw_id, tw_symbol, wskazano_przez, sku, sku_wtedy FROM oferta_kartoteka
     WHERE channel_account_id=? AND offer_id=?`
  ).get(channelAccountId, offerId) as Wskazanie | undefined) ?? null;
}

/** Skąd `zaproponujKartoteke` bierze dane: z bazy po jednym albo z map na całą kolejkę. */
export interface ZrodlaKartotek {
  pamiec(konto: number, offerId: string | null): Wskazanie | null;
  pozycje(konto: number, orderId: string): PozycjaZamowienia[];
  kartoteka(sku: string): ReturnType<typeof kartotekaPoSku>;
}

const zBazy = (database: Db): ZrodlaKartotek => ({
  pamiec: (konto, offerId) => zPamieci(database, konto, offerId),
  pozycje: (konto, orderId) => pozycjeZamowienia(database, konto, orderId),
  kartoteka: (sku) => kartotekaPoSku(database, sku),
});

/**
 * Źródła na CAŁĄ KOLEJKĘ. Symbolu szuka się po `TRIM`, więc indeks nie pomaga
 * i każde pytanie czyta wszystkie kartoteki. Przy setkach pozycji taniej
 * wczytać je raz. Mapy powstają przy pierwszym pytaniu, bo kolejka bez
 * niezwiązanych pozycji nie potrzebuje żadnej.
 *
 * Klucz składa SQLite (`TRIM`, `LOWER`), nie JS: tylko wtedy znaczy to samo
 * co `TRIM(symbol) = ? COLLATE NOCASE` w `kartotekaPoSku`. `toLowerCase`
 * zrównałby „Ł" z „ł", a NOCASE składa wyłącznie litery ASCII.
 */
export function zrodlaKolejki(
  database: Db, pozycje: ZrodlaKartotek["pozycje"] = zBazy(database).pozycje,
): ZrodlaKartotek {
  const ascii = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  let wskazania: Map<string, Wskazanie> | null = null;
  let kartoteki: Map<string, Kartoteka[]> | null = null;
  return {
    pozycje,
    pamiec(konto, offerId) {
      if (!offerId) return null;
      wskazania ??= new Map((database.prepare(
        `SELECT channel_account_id AS konto, offer_id, tw_id, tw_symbol, wskazano_przez, sku, sku_wtedy
           FROM oferta_kartoteka`).all() as unknown as Array<Wskazanie & { konto: number; offer_id: string }>)
        .map((w) => [`${w.konto}|${w.offer_id}`, w]));
      return wskazania.get(`${konto}|${offerId}`) ?? null;
    },
    kartoteka(sku) {
      const szukane = sku.trim();
      if (!szukane) return kartotekaPoSku(database, sku);
      if (!kartoteki) {
        kartoteki = new Map();
        for (const k of database.prepare(
          "SELECT tw_id, symbol, LOWER(TRIM(symbol)) AS klucz FROM sgt_towar WHERE symbol IS NOT NULL",
        ).all() as unknown as Array<Kartoteka & { klucz: string }>) {
          const lista = kartoteki.get(k.klucz);
          if (lista) lista.push(k); else kartoteki.set(k.klucz, [k]);
        }
      }
      return rozstrzygnij(kartoteki.get(ascii(szukane)) ?? []);
    },
  };
}

const zwinSku = (s: string) => s.trim().toLowerCase();

/**
 * Czy pamięć wskazania obowiązuje przy DZISIEJSZEJ sygnaturze oferty.
 *
 * Decyzja właściciela: sprzedawca przepina sygnaturę oferty, gdy towar od
 * jednego dostawcy się wyczerpie. Para oferta–kartoteka zapamiętana przy
 * dawnej sygnaturze mówi wtedy o towarze, którego już nie sprzedajemy pod tym
 * numerem — i musi ustąpić sygnaturze. Wiersz pamięta sygnaturę z chwili
 * wskazania: `sku` przy zatwierdzonej propozycji, `sku_wtedy` przy ręcznym.
 *
 * `undefined` = sygnatury dziś nie znamy (snapshotu jeszcze nie ma, zwrot bez
 * zamówienia) — wtedy pamięć obowiązuje, bo nie ma czym jej podważyć. Wiersz
 * bez zapisanej sygnatury też obowiązuje.
 */
export function pamiecAktualna(
  pamiec: { sku: string | null; sku_wtedy: string | null }, skuTeraz: string | null | undefined,
): boolean {
  if (skuTeraz === undefined) return true;
  const wtedy = pamiec.sku ?? pamiec.sku_wtedy;
  if (wtedy == null) return true;
  return zwinSku(wtedy) === zwinSku(skuTeraz ?? "");
}

/** Dopisek do zdania źródła, gdy dawne wskazanie ustąpiło nowej sygnaturze. */
const poZmianieSygnatury = (pamiec: { sku: string | null; sku_wtedy: string | null; wskazano_przez: string }) =>
  ` — sygnatura zmieniła się z „${pamiec.sku ?? pamiec.sku_wtedy}”, dawne wskazanie (${pamiec.wskazano_przez}) nie obowiązuje`;

/**
 * Propozycja kartoteki dla pozycji zwrotu — z powodem, gdy jej nie ma.
 *
 * Kolejność jest kolejnością pewności: pamięć wcześniejszego wskazania bije
 * automat, bo za nią stoi decyzja człowieka.
 */
export function zaproponujKartoteke(
  database: Db,
  { channelAccountId, orderId, offerId, nazwa }: {
    channelAccountId: number; orderId: string | null;
    offerId: string | null; nazwa: string;
  },
  zrodla: ZrodlaKartotek = zBazy(database),
): Dopasowanie {
  const pamiec = zrodla.pamiec(channelAccountId, offerId);
  /* Pozycję zamówienia liczymy PRZED rozstrzygnięciem pamięci: to jej SKU
     mówi, czy pamięć jeszcze obowiązuje. Bez zamówienia albo bez
     pozycji sygnatury nie znamy i pamięć obowiązuje. */
  const t = orderId ? wybierzPozycjeZamowienia(zrodla.pozycje(channelAccountId, orderId), offerId, nazwa) : null;
  const skuTeraz = t?.pozycja ? (t.pozycja.sku ?? "") : undefined;
  if (pamiec && pamiecAktualna(pamiec, skuTeraz)) {
    return {
      pewnosc: "pamiec", twId: pamiec.tw_id, symbol: pamiec.tw_symbol,
      zrodlo: `Wskazane wcześniej przez: ${pamiec.wskazano_przez}`,
      powod: null, poKolumnie: null,
    };
  }
  const dopisek = pamiec ? poZmianieSygnatury(pamiec) : "";

  if (!orderId || !t) return brak("brak_zamowienia_w_zwrocie", "Zwrot bez numeru zamówienia");

  if (t.pusteZamowienie) {
    return brak("zamowienie_niepobrane", "Zamówienia jeszcze nie pobrano");
  }
  if (!t.pozycja) {
    return brak("oferty_nie_ma_w_zamowieniu", "Tej oferty nie ma w pobranym zamówieniu");
  }

  const sku = (t.pozycja.sku ?? "").trim();
  if (!sku) return brak("oferta_bez_sku", `Oferta bez SKU w Allegro (pole „sygnatura”)${dopisek}`);

  const k = zrodla.kartoteka(sku);
  if (k.stan === "brak") {
    return brak("sku_nie_trafia", `Kartoteki o symbolu „${sku}" nie ma${dopisek}`);
  }
  if (k.stan === "wiele") {
    return {
      pewnosc: "niejednoznaczne", twId: null, symbol: null,
      zrodlo: `Symbol „${sku}" ma więcej niż jedną kartotekę — wskaż ją${dopisek}`,
      powod: "symbol_zdublowany", poKolumnie: t.poKolumnie,
    };
  }

  const jak = t.pewnosc === "sku"
    ? `SKU oferty „${sku}"`
    : t.pewnosc === "jedyna_pozycja"
      ? `SKU „${sku}" z jedynej pozycji zamówienia`
      : `SKU „${sku}" z pozycji zamówienia o tej samej nazwie`;
  return {
    pewnosc: t.pewnosc, twId: k.twId, symbol: k.symbol,
    zrodlo: jak + dopisek, powod: null, poKolumnie: t.poKolumnie,
  };
}

/**
 * Kartoteka dla oferty ze SKRZYNKI — bez zamówienia.
 *
 * `zaproponujKartoteke` obok wymaga numeru zamówienia i przy jego braku mówi
 * „Zwrot bez numeru zamówienia". W skrzynce to zdanie byłoby nieprawdziwe
 * dwa razy: nie ma tam zwrotu, a pytanie pada zwykle PRZED zakupem, więc
 * zamówienia nie ma i mieć nie będzie. Zostają dwa ogniwa łańcucha, które
 * pytania sprzed zakupu dotyczą: pamięć wskazań i SKU ze snapshotu oferty.
 *
 * Kolejność jest ta sama i z tego samego powodu: za pamięcią stoi decyzja
 * człowieka, więc bije automat.
 */
export function kartotekaOferty(
  database: Db,
  channelAccountId: number,
  offerId: string | null,
  sku: string | null | undefined,
): Dopasowanie {
  const pamiec = zPamieci(database, channelAccountId, offerId);
  /* Pamięć obowiązuje, dopóki sygnatura oferty jest ta sama;
     `undefined` (bez snapshotu) jej nie podważa. */
  if (pamiec && pamiecAktualna(pamiec, sku === null ? undefined : sku)) {
    return {
      pewnosc: "pamiec", twId: pamiec.tw_id, symbol: pamiec.tw_symbol,
      zrodlo: `Wskazane wcześniej przez: ${pamiec.wskazano_przez}`,
      powod: null, poKolumnie: null,
    };
  }
  const dopisek = pamiec ? poZmianieSygnatury(pamiec) : "";

  /* `undefined` znaczy „nie mamy snapshotu", a `""` — „mamy snapshot, ale
     sprzedawca nie wypełnił sygnatury". Pierwsze naprawi się samo, drugie
     wymaga człowieka, więc ekran nie ma prawa pokazać tego samego zdania. */
  if (sku === undefined || sku === null) {
    return brak("oferta_niepobrana", "Oferty jeszcze nie pobrano z Allegro");
  }

  const szukane = sku.trim();
  if (!szukane) return brak("oferta_bez_sku", `Oferta bez SKU w Allegro (pole „sygnatura”)${dopisek}`);

  const k = kartotekaPoSku(database, szukane);
  if (k.stan === "brak") return brak("sku_nie_trafia", `Kartoteki o symbolu „${szukane}" nie ma${dopisek}`);
  if (k.stan === "wiele") {
    return {
      pewnosc: "niejednoznaczne", twId: null, symbol: null,
      zrodlo: `Symbol „${szukane}" ma więcej niż jedną kartotekę — wskaż ją${dopisek}`,
      powod: "symbol_zdublowany", poKolumnie: null,
    };
  }
  /* JEDNO trafienie po sygnaturze to POWIĄZANIE, nie propozycja (decyzja
     właściciela), jak przy zwrotach. Zdanie źródła mówi, że stoi za nim
     sygnatura, nie człowiek. */
  return {
    pewnosc: "sku", twId: k.twId, symbol: k.symbol,
    zrodlo: `SKU oferty „${szukane}"${dopisek}`, powod: null, poKolumnie: null,
  };
}

/**
 * Oferty kartoteki — `kartotekaOferty` w drugą stronę.
 *
 * Te same dwie drogi: pamięć wskazań (`oferta_kartoteka`) i oferty, których
 * sygnatura jest symbolem kartoteki. Sygnaturę porównujemy regułą
 * `kartotekaPoSku`: trim po obu stronach, bez wielkości liter, a symbol pod
 * dwiema kartotekami nie wiąże żadnej. Inna reguła po tej stronie
 * przypisywałaby towarowi oferty, których sprawa mu nie przypisuje, i licznik
 * „ten towar" rozjechałby się z kartoteką na ekranie tej samej sprawy.
 *
 * PAMIĘĆ BIJE SYGNATURĘ: oferta z wierszem w `oferta_kartoteka` należy
 * wyłącznie do wskazanej kartoteki, nawet gdy jej SKU trafia w inną.
 * Człowiek przepina ofertę ze skrzynki właśnie wtedy, gdy sygnatura myli.
 * Bierzemy KAŻDY wiersz pamięci, także sprzed zmiany sygnatury, bo z tego
 * samego złączenia `r.twId` bierze kartotekę na ekranie reklamacji.
 *
 * Czytają ją przekrój towaru i historia reklamacji. Jedna funkcja, bo dwie
 * kopie tego złączenia rozjeżdżają się przy pierwszej poprawce jednej z nich.
 */
export function ofertyKartoteki(
  database: Db, twId: number,
): Array<{ konto: number; ofertaId: string; nazwa: string | null }> {
  const symbol = String((database.prepare("SELECT symbol FROM sgt_towar WHERE tw_id=?")
    .get(twId) as { symbol?: string | null } | undefined)?.symbol ?? "").trim();
  const jedyny = symbol !== "" && (database.prepare(
    "SELECT tw_id FROM sgt_towar WHERE TRIM(symbol) = ? COLLATE NOCASE LIMIT 2",
  ).all(symbol)).length === 1;
  const oferty = new Map<string, { konto: number; ofertaId: string; nazwa: string | null }>();
  for (const w of database.prepare(`
    SELECT k.channel_account_id AS konto, k.offer_id AS oferta, s.nazwa
      FROM oferta_kartoteka k
      LEFT JOIN offer_snapshot s ON s.channel_account_id = k.channel_account_id AND s.external_id = k.offer_id
     WHERE k.tw_id = ?
    UNION
    SELECT s.channel_account_id, s.external_id, s.nazwa FROM offer_snapshot s
     WHERE ? = 1 AND TRIM(s.sku) = ? COLLATE NOCASE
       AND NOT EXISTS (SELECT 1 FROM oferta_kartoteka p
                        WHERE p.channel_account_id = s.channel_account_id
                          AND p.offer_id = s.external_id)`).all(twId, jedyny ? 1 : 0, symbol) as
    Array<{ konto: number; oferta: string; nazwa: string | null }>) {
    oferty.set(`${w.konto}|${w.oferta}`, { konto: Number(w.konto), ofertaId: String(w.oferta),
      nazwa: w.nazwa ?? null });
  }
  return [...oferty.values()];
}
