import { type StanZdjeciaOferty, stanZdjeciaOferty } from "./zdjecia-ofert.js";
import { type Dopasowanie, type PozycjaZamowienia, zaproponujKartoteke, zrodlaKolejki } from "./dopasowanie-sku.js";
import { type StanRabatu, stanyRabatow } from "./rabaty.js";
import {
  type Kubelek, type Sygnal, terminZwrotu, poczatekTerminu, dniDoTerminu, pieniadzeCzekaja,
  kubelekZwrotu, sumaPozycji, sygnalyZwrotu, kwotaRozjechana,
} from "./zwrot-kubelek.js";
import { type Zamowienie, naZamowienie } from "./zamowienia.js";
import type { FakturaZwrotu } from "./faktury.js";
import { linkZwrotu } from "./allegro-linki.js";
import { type Db, db as defaultDb } from "../db/db.js";
import { glosAllegroPoZamknieciu } from "./glos-allegro.js";
import { ROZMOWA_ZAMOWIENIA } from "./droga-klienta.js";

/* ── Kolejka zwrotów: sam odczyt ─────────────────────────────────────────────
   Ten plik SKŁADA wiersz kolejki i niczego nie zapisuje. Reguły kubełków
   i terminów stoją w `zwrot-kubelek.ts`, a zapisy biura w plikach nazwanych
   od czynności: `zwrot-decyzja`, `zwrot-pozycje`, `zwrot-kwota`,
   `zwrot-outlet`, `zwrot-nieodebrany` i `zwrot-os`. Wspólną bramkę wersji
   trzyma `zwrot-zapis.ts`.

   Zapisy nie importują tego pliku, bo kolejka czyta ich skutki z bazy.
   Import w drugą stronę zamknąłby cykl modułów.                            */

/**
 * Zwrot tego samego zamówienia z DRUGIEGO źródła.
 *
 * Klient, którego paczka wróciła nieodebrana, bywa, że zgłasza potem
 * odstąpienie w Allegro. Synchronizacja zakłada wtedy drugi
 * zwrot tego samego zamówienia, obok przyjętej przez biuro paczki. Dwa zwroty
 * to dwie kwoty do oddania za jeden towar — worker nie wystawi drugiego ZW,
 * ale pieniądze pilnuje już tylko człowiek.
 *
 * TYLKO RÓŻNE ŹRÓDŁA. Dwa zwroty z Allegro na jedno zamówienie to zwykły
 * zwrot w dwóch paczkach, każdy z własnymi pozycjami — ostrzeżenie świeciłoby
 * na nich bez powodu i uczyło je przewijać.
 */
export interface DrugiZwrot {
  id: number;
  /** Numer do przeczytania — bez naszego przedrostka `nieodebrana:`. */
  numer: string;
  zrodlo: string;
}

export interface PozycjaZwrotu {
  id: number;
  /**
   * Ile sztuk naprawdę wróciło. `null` = nikt jeszcze nie liczył.
   *
   * `ilosc` obok niesie DEKLARACJĘ klienta i nadpisuje ją synchronizator.
   */
  iloscZwrocona: number | null;
  /** W kartonie przyjechał inny towar niż w zamówieniu — wpisuje biuro. */
  pomylonyTowar: boolean;
  /** Co przyjechało naprawdę; `null`, gdy biuro tylko zaznaczyło pomyłkę. */
  pomylonyOpis: string | null;
  /** `allegro` = ze zgłoszenia klienta, `biuro` = dopisana u nas. */
  zrodlo: string;
  offerId: string | null;
  /**
   * Numer oferty wzięty z POZYCJI ZAMÓWIENIA, nie z pozycji zwrotu.
   *
   * `offerId` wyżej należy do przestrzeni, której nie znamy; ten jest
   * `lineItems[].offer.id` ze specyfikacji. `null` znaczy „nie ma zamówienia
   * albo pozycja się z niczym nie związała".
   */
  ofertaZamowienia: string | null;
  /**
   * Co wiadomo o zdjęciu tej oferty.
   *
   * `nieznane` znaczy „jeszcze nie pytaliśmy Allegro" ALBO „nie ma numeru
   * oferty" — w obu wypadkach ekran nie ma prawa powiedzieć „bez zdjęcia",
   * bo to nieprawda. `brak` znaczy: pytaliśmy, Allegro nie podało obrazu.
   */
  ofertaZdjecie: StanZdjeciaOferty;
  nazwa: string;
  ilosc: number;
  cenaGrosze: number;
  waluta: string;
  powod: string | null;
  powodKomentarz: string | null;
  ocena: string | null;
  /** Czy pozycja leży już w koszyku zwrotów, czyli na dokumencie MM. */
  wKoszyku: boolean;
  /** Odnośnik do oferty — jedyny link udokumentowany w specyfikacji. */
  url: string | null;
  /** Kartoteka POTWIERDZONA przez człowieka; bez niej nie ma zdjęcia. */
  twId: number | null;
  twSymbol: string | null;
  twZrodlo: string | null;
  /** SKU sprzedawcy z pozycji ZAMÓWIENIA — zwrot własnego SKU nie niesie. */
  sku: string | null;
  /** EAN z kartoteki Subiekta. Allegro EAN-u nie podaje przy zwrocie wcale. */
  ean: string | null;
  /** Ile MNIEJ oddajemy za tę pozycję i DLACZEGO. */
  potracenieGrosze: number | null;
  potraceniePowod: string | null;
  /** Propozycja automatu — pokazywana obok, nigdy zamiast potwierdzonej. */
  propozycja: Dopasowanie | null;
  /**
   * Rabat transakcyjny: czy wniosek o zwrot prowizji już jest.
   * `null` tylko przy `bezRabatow` — liczniki rabatu nie czytają.
   */
  rabat: StanRabatu | null;
}

export interface WierszZwrotu {
  id: number;
  /** Konto kanału zwrotu — „Zła paczka” wysyła je razem z numerem zamówienia. */
  konto: number;
  externalId: string;
  numer: string | null;
  orderId: string | null;
  utworzono: string;
  paczkaAt: string | null;
  /** Kiedy paczka DOTARŁA do nas — z trackingu przewoźnika. */
  dostarczonoAt: string | null;
  /** Ostatni kod przewoźnika: `NOTICE_LEFT`, `ISSUE`, `RETURNED`… */
  przesylkaStatus: string | null;
  /**
   * Ostatni status zwrotu po stronie Allegro. Rozstrzyga o KUBEŁKU, więc
   * stoi obok niego — inaczej zwrot znika z kolejki bez wyjaśnienia.
   */
  statusAllegro: string | null;
  kubelek: Kubelek;
  /**
   * Kwota ustalona, a pieniądze jeszcze nie wyszły. Trzyma zwrot
   * w DO ZWROTU także po korekcie — powód przy `pieniadzeCzekaja`.
   */
  pieniadzeCzekaja: boolean;
  sygnaly: Sygnal[];
  /** `null`, dopóki paczka nie wróciła — zegar obsługi jeszcze nie ruszył. */
  terminAt: string | null;
  dniDoTerminu: number | null;
  sumaPozycjiGrosze: number;
  /**
   * Kwota PEŁNA: pozycje plus koszt dostawy. `null`, dopóki zamówienia nie
   * pobrano, bo koszt dostawy stoi przy zamówieniu, nie przy zwrocie.
   */
  kwotaPelnaGrosze: number | null;
  waluta: string;
  /** Odnośniki do panelu Allegro; `null` = nie ma czego linkować. */
  linkZwrotu: string | null;
  zamowienie: Zamowienie | null;
  werdykt: string | null;
  /** Powód odmowy wpisany przez biuro. */
  werdyktPowod: string | null;
  kwotaGrosze: number | null;
  kwotaWariant: string | null;
  korektaNumer: string | null;
  /**
   * Zwrot zamknięty RĘCZNIE, bez korekty: kto, kiedy i dlaczego. `null`, gdy
   * zamknęła go korekta albo wcale. Taki zwrot zostaje w zamkniętych, nawet
   * jeśli pieniądze za niego jeszcze nie wyszły — to decyzja człowieka.
   */
  zamknietyRecznie: { kiedy: string; przez: string | null; powod: string | null } | null;
  /**
   * `subiekt` = automat znalazł dokument, `reczne` = człowiek przepisał,
   * `sfera` = ZW wystawił worker Sfery.
   */
  korektaZrodlo: string | null;
  /**
   * Zadanie automatycznego ZW — `null`, gdy nie zlecono żadnego.
   * Panel mówi po nim, czy numer przyjdzie sam, czy biuro ma wystawić ZW ręką.
   */
  zw: { status: string; numer: string | null; blad: string | null } | null;
  rejectionCode: string | null;
  /** `allegro` albo `nieodebrana` — paczka, której klient nie odebrał. */
  zrodlo: string;
  /** Notatka biura — przy KAŻDYM zwrocie, nie tylko przy paczce nieodebranej. */
  notatka: string | null;
  notatkaAt: string | null;
  notatkaPrzez: string | null;
  /** Czy jest dokąd wracać cofnięciem (§25a.5). */
  maPoprzedniaNotatke: boolean;
  /** Login kupującego prosto ze zwrotu — nie wymaga pobranego zamówienia. */
  kupujacyLogin: string | null;
  /**
   * Nazwa odbiorcy Z NAKLEJKI.
   *
   * Paczki nadaje klient albo kurier, więc numeru listu z wracającego kartonu
   * nasz system NIGDY nie widział — pierwszy skan takiej paczki musi chybić.
   * Uchwytem zostaje to, co jeszcze jest na naklejce: nazwa odbiorcy.
   */
  odbiorcaNazwa: string | null;
  /** `INPOST`, `DPD`, `UNKNOWN`… — surowo, bo Allegro nie zamyka listy. */
  przewoznik: string | null;
  /**
   * Numer listu przewozowego paczki zwrotnej — to, co operator trzyma
   * w ręku przy kartonie, więc stoi tam, gdzie się na niego patrzy.
   */
  waybill: string | null;
  /**
   * Kiedy Allegro PIERWSZY RAZ powiedziało, że pieniądze wróciły.
   *
   * `status_allegro` to wskaźnik TERAZ, nie historia: zwrot rozliczony idzie
   * dalej tą samą osią czasu. Ten zatrzask trzyma fakt, a nie chwilowy stan.
   */
  rozliczonyAllegroAt: string | null;
  /** Rozmowy o TYM zakupie; puste znaczy „Allegro nic nie powiązało". */
  rozmowy: RozmowaZwrotu[];
  /** Zwrot tego zamówienia z drugiego źródła; `null` = nie ma. */
  drugiZwrot: DrugiZwrot | null;
  /** Dokument sprzedaży z Subiekta — snapshot numeru, nie odczyt na żywo. */
  faktura: FakturaZwrotu;
  wersja: number;
  pozycje: PozycjaZwrotu[];
}

/**
 * Rozmowa z klientem o tym samym zakupie.
 *
 * Mostkiem jest `message.related_order_id` z gałęzi `relatesTo.order`, więc
 * nie ma tu żadnego żądania do Allegro: wiadomości leżą już w naszej bazie.
 *
 * NUMER ZAMÓWIENIA, NIE LOGIN, i to jest wybór zakresu, nie zakaz. Wszystkie
 * rozmowy kupującego niesie historia klienta (`klient-historia.ts`).
 */
export interface RozmowaZwrotu {
  id: number;
  temat: string | null;
  status: string;
  ostatniaAt: string | null;
  /** Ostatnia prawdziwa wiadomość w wątku, do 280 znaków — bez naszej autoodpowiedzi. */
  ostatniaTresc: string | null;
  /** Czy to ostatnie słowo napisał klient, czyli wątek czeka na nas. */
  odKlienta: boolean;
}

type Wiersz = Record<string, unknown>;

function zloz(
  z: Wiersz, pozycje: PozycjaZwrotu[], zamowienie: Zamowienie | null, teraz: number,
  rozmowy: RozmowaZwrotu[] = [],
  /* Surowe wiersze pozycji obok złożonych: sygnał rozjazdu kwoty liczy się
     z `w_zwrocie`, `cena_grosze` i `potracenie_grosze`, a DTO pozycji nie
     niesie zaznaczenia — i nie ma powodu, żeby zaczęło. */
  surowe: Wiersz[] = [],
  drugiZwrot: DrugiZwrot | null = null,
): WierszZwrotu {
  const utworzono = String(z.created_at);
  const terminAt = terminZwrotu(poczatekTerminu({
    dostarczonoAt: (z.dostarczono_at as string) ?? null,
    paczkaAt: (z.paczka_at as string) ?? null,
    przesylkaStatus: (z.przesylka_status as string) ?? null,
  }));
  const dni = dniDoTerminu(terminAt, teraz);
  const rejectionCode = (z.rejection_code as string) ?? null;
  const zamknietyRecznie = z.zamkniecie_reczne_at
    ? { kiedy: String(z.zamkniecie_reczne_at), przez: (z.zamkniecie_reczne_przez as string) ?? null,
        powod: (z.zamkniecie_reczne_powod as string) ?? null }
    : null;
  /* Ręcznie zamknięty zwrot nie wraca do DO ZWROTU, choć pieniądze mogły
     nie wyjść: zamknięcie jest decyzją człowieka, a kolejka, która ją
     odwołuje sama, uczyłaby klikać „zamknij" w kółko. */
  const czeka = !zamknietyRecznie && pieniadzeCzekaja({
    werdykt: (z.werdykt as string) ?? null, rejectionCode,
    kwotaGrosze: z.kwota_grosze == null ? null : Number(z.kwota_grosze),
    statusAllegro: (z.status_allegro as string) ?? null,
    rozliczonyAllegroAt: (z.rozliczony_allegro_at as string) ?? null,
    zlecono: Boolean(z.zwrot_pieniedzy_id || z.zwrot_pieniedzy_command_id),
    odmowaKod: (z.odmowa_kod as string) ?? null,
    przelewAt: (z.przelew_at as string) ?? null,
    platnoscTyp: zamowienie?.platnoscTyp ?? null,
    terminAt, utworzono, zrodlo: String(z.zrodlo ?? "allegro"),
  }, teraz);
  const kubelek = kubelekZwrotu({
    rejectionCode,
    werdykt: (z.werdykt as string) ?? null,
    zamknietyAt: (z.zamkniety_at as string) ?? null,
    kwotaGrosze: z.kwota_grosze == null ? null : Number(z.kwota_grosze),
    korektaNumer: (z.korekta_numer as string) ?? null,
    pozycje,
    statusAllegro: (z.status_allegro as string) ?? null,
    rozliczonyAllegroAt: (z.rozliczony_allegro_at as string) ?? null,
    utworzono,
    zrodlo: String(z.zrodlo ?? "allegro"),
    pieniadzeCzekaja: czeka,
    nadana: z.paczka_at != null || z.dostarczono_at != null,
  }, teraz);
  const suma = sumaPozycji(pozycje);
  return {
    id: Number(z.id),
    konto: Number(z.channel_account_id),
    externalId: String(z.external_id),
    numer: (z.reference_number as string) ?? null,
    orderId: (z.order_id as string) ?? null,
    utworzono,
    paczkaAt: (z.paczka_at as string) ?? null,
    dostarczonoAt: (z.dostarczono_at as string) ?? null,
    przesylkaStatus: (z.przesylka_status as string) ?? null,
    statusAllegro: (z.status_allegro as string) ?? null,
    kubelek,
    pieniadzeCzekaja: czeka,
    sygnaly: sygnalyZwrotu({
      kubelek, dni, paczkaAt: (z.paczka_at as string) ?? null,
      dostarczonoAt: (z.dostarczono_at as string) ?? null,
      przesylkaStatus: (z.przesylka_status as string) ?? null, rejectionCode,
      pieniadzeAt: (z.zwrot_pieniedzy_at as string) ?? null,
      statusAllegro: (z.status_allegro as string) ?? null,
      kwotaRozjazd: kwotaRozjechana(z as never, surowe as never),
      rozjazdIlosci: surowe.some(
        (p) => p.ilosc_zwrocona != null && Number(p.ilosc_zwrocona) !== Number(p.ilosc)),
      platnoscTyp: zamowienie?.platnoscTyp ?? null,
      przelewAt: (z.przelew_at as string) ?? null,
      kwotaUstalona: z.kwota_grosze != null,
      przyjety: z.werdykt === "przyjety",
      drugiZwrot: drugiZwrot !== null,
      utworzono,
    }, teraz),
    terminAt,
    dniDoTerminu: dni,
    sumaPozycjiGrosze: suma,
    /* Bez zamówienia zostaje `null`, a nie suma pozycji udająca całość. */
    kwotaPelnaGrosze: zamowienie ? suma + (zamowienie.dostawaGrosze ?? 0) : null,
    waluta: pozycje[0]?.waluta ?? zamowienie?.waluta ?? "PLN",
    /* Paczka nieodebrana nie ma zwrotu w Allegro, więc nie ma czego otwierać —
       link prowadziłby w 404 i kosztował zaufanie do całego ekranu. */
    linkZwrotu: String(z.zrodlo ?? "allegro") === "nieodebrana"
      ? null
      : linkZwrotu((z.reference_number as string) ?? (z.external_id as string),
        (z.created_at as string) ?? null),
    zamowienie,
    werdykt: (z.werdykt as string) ?? null,
    werdyktPowod: (z.werdykt_powod as string) ?? null,
    kwotaGrosze: z.kwota_grosze == null ? null : Number(z.kwota_grosze),
    kwotaWariant: (z.kwota_wariant as string) ?? null,
    korektaNumer: (z.korekta_numer as string) ?? null,
    zamknietyRecznie,
    korektaZrodlo: (z.korekta_zrodlo as string) ?? null,
    zw: z.zw_status == null ? null : {
      status: String(z.zw_status),
      numer: (z.zw_numer as string) ?? null,
      blad: (z.zw_blad as string) ?? null,
    },
    rejectionCode,
    drugiZwrot,
    zrodlo: String(z.zrodlo ?? "allegro"),
    notatka: (z.notatka as string) ?? null,
    notatkaAt: (z.notatka_at as string) ?? null,
    notatkaPrzez: (z.notatka_przez as string) ?? null,
    maPoprzedniaNotatke: ((z.notatka_poprzednia as string) ?? null) !== null,
    /* ZWROT ALBO JEGO ZAMÓWIENIE. Login siedzi w OBU odpowiedziach
       Allegro — `CustomerReturn.buyer.login` i `checkout-forms.buyer.login` —
       i oba synchronizatory go mapują. Zwrot bez `buyer` bierze login z
       zamówienia, którego dotyczy — to ten sam człowiek. */
    kupujacyLogin: (z.kupujacy_login as string) ?? zamowienie?.kupujacyLogin ?? null,
    /* Ten sam fallback i z tego samego powodu co przy loginie: kolumna zwrotu
       jest pierwsza, bo przy paczce nieodebranej wpisał ją człowiek patrzący
       na naklejkę, a zamówienia często nie ma wcale. */
    odbiorcaNazwa: (z.odbiorca_nazwa as string) ?? zamowienie?.odbiorcaNazwa ?? null,
    przewoznik: (z.przewoznik as string) ?? null,
    waybill: (z.waybill as string) ?? null,
    rozliczonyAllegroAt: (z.rozliczony_allegro_at as string) ?? null,
    rozmowy,
    /* Snapshot z kolumn zwrotu, a nie złączenie z `sgt_faktura`: read-model
       czyści się przy każdym imporcie i dokument wypada z okna po dwóch
       miesiącach — numer musi przeżyć własne źródło. */
    faktura: {
      dokId: z.faktura_dok_id == null ? null : Number(z.faktura_dok_id),
      numer: (z.faktura_numer as string) ?? null,
      typ: (z.faktura_typ as string) ?? null,
      zrodlo: (z.faktura_zrodlo as "numer" | "reczne") ?? null,
      at: (z.faktura_at as string) ?? null,
      przez: (z.faktura_przez as string) ?? null,
    },
    wersja: Number(z.wersja ?? 1),
    pozycje,
  };
}

/**
 * Cała kolejka, jednym zapytaniem plus jednym na pozycje.
 *
 * Zwrotów w pracy są dziesiątki, nie tysiące, więc stronicowanie po stronie
 * serwera kupiłoby złożoność bez zysku. Panel filtruje kubełkiem u siebie
 * i dzięki temu przełączenie kubełka jest natychmiastowe — a to jest
 * dokładnie ten koszt, który miał zniknąć.
 */
/**
 * Zawężenie listy: zwroty JEDNEGO zamówienia, JEDEN zwrot albo zwroty bez
 * decyzji. To ostatnie jest NADZBIOREM kubełka „decyzja": odrzuca tylko to,
 * co `kubelekZwrotu` na pewno kładzie gdzie indziej. Kubełek dalej liczy
 * `kubelekZwrotu`, bo reguła wieku i statusów mieszka tam.
 */
export type FiltrZwrotow =
  | { channelAccountId: number; orderId: string }
  | { id: number }
  | { bezDecyzji: true };

export function listaZwrotow(
  database: Db = defaultDb(), teraz = Date.now(),
  /* Zwroty JEDNEGO zamówienia — dla bloku zwrotu przy rozmowie.
     Ten sam skład wiersza, co w kolejce zwrotów: druga funkcja składająca
     zwrot rozjechałaby się z pierwszą przy pierwszym nowym polu.

     JEDEN ZWROT — dla szczegółu, który odświeża się po każdym zapisie.
     Filtr zawęża też odczyty słownikowe niżej. */
  filtr: FiltrZwrotow | null = null,
  /* BEZ RABATÓW dla liczników, które pytają tylko o kubełek i sygnały.
     Rabat dokłada pracę przy KAŻDEJ pozycji zwrotu, a cała lista liczy się
     synchronicznie w wątku serwera. Przez ten czas nie odpowiada żadne inne
     żądanie, a takty Allegro przekraczają swoje limity czasu. */
  opcje: { bezRabatow?: boolean } = {},
): WierszZwrotu[] {
  const znaki = (n: number) => Array.from({ length: n }, () => "?").join(",");
  /* Stan zadania ZW złączeniem, nie osobnym zapytaniem na zwrot:
     zadanie jest co najwyżej jedno i wskazuje je kolumna zwrotu. Aliasy z
     przedrostkiem `zw_`, żeby nie zasłoniły kolumn zwrotu o tych samych nazwach. */
  const ZWROTY_Z_ZW = `SELECT z.*, q.status AS zw_status, q.sgt_doc_number AS zw_numer,
      q.error_msg AS zw_blad
    FROM zwrot_klienta z
    LEFT JOIN sfera_queue q ON q.id = z.korekta_queue_id AND q.type = 'zw'`;
  const zwroty = (filtr === null
    ? database.prepare(`${ZWROTY_Z_ZW} ORDER BY z.created_at ASC`).all()
    : "id" in filtr
      ? database.prepare(`${ZWROTY_Z_ZW} WHERE z.id=?`).all(filtr.id)
    : "bezDecyzji" in filtr
      ? database.prepare(`${ZWROTY_Z_ZW}
          WHERE COALESCE(z.zamkniety_at,'')='' AND COALESCE(z.rejection_code,'')=''
            AND COALESCE(z.werdykt,'') NOT IN ('przyjety','odrzucony')
          ORDER BY z.created_at ASC`).all()
      : database.prepare(`${ZWROTY_Z_ZW} WHERE z.channel_account_id=? AND z.order_id=?
          ORDER BY z.created_at ASC`).all(filtr.channelAccountId, filtr.orderId)) as Wiersz[];
  const idyZwrotow = zwroty.map((z) => Number(z.id));
  /* ZWROTY TYCH SAMYCH ZAMÓWIEŃ, do sygnału `drugi_zwrot`. Pełna
     kolejka ma je już w pamięci. Szczegół jednego zwrotu pyta o jedno
     zamówienie — jego drugi zwrot zwykle nie przeszedł filtra. */
  type ZwrotZamowienia = { id: number; zrodlo: string; numer: string };
  const wgZamowienia = new Map<string, ZwrotZamowienia[]>();
  const klucz = (konto: unknown, zam: unknown) => `${konto}|${zam}`;
  const zamowieniaZwrotow = [...new Set(zwroty.filter((z) => z.order_id != null)
    .map((z) => klucz(z.channel_account_id, z.order_id)))];
  const rodzenstwo = (filtr === null ? zwroty : zamowieniaZwrotow.length === 0 ? [] : database.prepare(
    `SELECT id, channel_account_id, order_id, zrodlo, reference_number, external_id
       FROM zwrot_klienta WHERE order_id IN (${znaki(zamowieniaZwrotow.length)})`)
    .all(...zamowieniaZwrotow.map((k) => k.slice(k.indexOf("|") + 1)))) as Wiersz[];
  for (const r of rodzenstwo) {
    if (r.order_id == null) continue;
    const k = klucz(r.channel_account_id, r.order_id);
    const lista = wgZamowienia.get(k) ?? [];
    lista.push({ id: Number(r.id), zrodlo: String(r.zrodlo ?? "allegro"),
      numer: String(r.reference_number ?? r.external_id).replace(/^nieodebrana:/, "") });
    wgZamowienia.set(k, lista);
  }
  const drugiZwrotDla = (z: Wiersz): DrugiZwrot | null => {
    if (z.order_id == null) return null;
    const wlasne = String(z.zrodlo ?? "allegro");
    return (wgZamowienia.get(klucz(z.channel_account_id, z.order_id)) ?? [])
      .find((r) => r.id !== Number(z.id) && r.zrodlo !== wlasne) ?? null;
  };
  const pozycje = (filtr === null
    ? database.prepare("SELECT * FROM zwrot_klienta_pozycja ORDER BY id ASC").all()
    : idyZwrotow.length
      ? database.prepare(`SELECT * FROM zwrot_klienta_pozycja
          WHERE zwrot_id IN (${znaki(idyZwrotow.length)}) ORDER BY id ASC`).all(...idyZwrotow)
      : []) as Wiersz[];
  const idyPozycji = pozycje.map((p) => Number(p.id));
  /* Które pozycje leżą już w koszyku zwrotów. Osobne zapytanie,
     nie złączenie: `listaZwrotow` czyta całe tabele naraz i dokładanie
     `LEFT JOIN` do jednej z nich rozjechałoby ten wzorzec bez zysku. */
  const wKoszyku = new Set(((filtr === null
    ? database.prepare(
      "SELECT zwrot_pozycja_id AS id FROM kosz_pozycja WHERE zwrot_pozycja_id IS NOT NULL").all()
    : idyPozycji.length
      ? database.prepare(`SELECT zwrot_pozycja_id AS id FROM kosz_pozycja
          WHERE zwrot_pozycja_id IN (${znaki(idyPozycji.length)})`).all(...idyPozycji)
      : []) as Array<{ id: number }>).map((k) => Number(k.id)));
  /* Przy filtrze tylko zamówienia, do których prowadzą zwroty. Para konto plus
     numer, bo przestrzeń numerów nie jest wspólna dla kont (§15.1). */
  const pary = [...new Map(zwroty.filter((z) => z.order_id)
    .map((z) => [`${z.channel_account_id}|${z.order_id}`, z] as const)).values()];
  const zamowienia = (filtr === null
    /* Tylko zamówienia, które MAJĄ zwrot. Reszta to zakupy pytających
       w skrzynce: jest ich wielokrotnie więcej i przybywa co dzień. */
    ? database.prepare(`SELECT * FROM zamowienie_klienta
        WHERE (channel_account_id, external_id) IN
          (SELECT channel_account_id, order_id FROM zwrot_klienta)`).all()
    : pary.length
      ? database.prepare(`SELECT * FROM zamowienie_klienta
          WHERE (channel_account_id, external_id) IN (VALUES ${pary.map(() => "(?,?)").join(",")})`)
        .all(...pary.flatMap((z) => [Number(z.channel_account_id), String(z.order_id)]))
      : []) as Wiersz[];
  const idyZamowien = zamowienia.map((k) => Number(k.id));
  const pozZam = (filtr === null
    ? database.prepare(`SELECT * FROM zamowienie_klienta_pozycja WHERE zamowienie_id IN
        (SELECT k.id FROM zamowienie_klienta k WHERE (k.channel_account_id, k.external_id) IN
          (SELECT channel_account_id, order_id FROM zwrot_klienta)) ORDER BY id ASC`).all()
    : idyZamowien.length
      ? database.prepare(`SELECT * FROM zamowienie_klienta_pozycja
          WHERE zamowienie_id IN (${znaki(idyZamowien.length)}) ORDER BY id ASC`)
        .all(...idyZamowien)
      : []) as Wiersz[];

  /* Stan zdjęcia oferty. JEDNO zapytanie na całą kolejkę, jak przy
     zamówieniach wyżej — snapshotów jest tyle, co ofert, a `LEFT JOIN` na
     wiersz pozycji ciągnąłby je po jednym. Ekran ma tu powiedzieć trzy różne
     rzeczy, więc niesie stan, a nie samo „jest/nie ma". */
  const zdjeciaOfert = new Map<string, string | null>();
  for (const o of database.prepare(
    "SELECT channel_account_id AS konto, external_id AS id, primary_image_url AS url FROM offer_snapshot",
  ).all() as Array<{ konto: number; id: string; url: string | null }>) {
    zdjeciaOfert.set(`${o.konto}|${o.id}`, o.url);
  }

  const zamWgKlucza = new Map<string, Wiersz>();
  for (const k of zamowienia) zamWgKlucza.set(`${k.channel_account_id}|${k.external_id}`, k);
  const pozWgZam = new Map<number, Wiersz[]>();
  for (const p of pozZam) {
    const l = pozWgZam.get(Number(p.zamowienie_id)) ?? [];
    l.push(p);
    pozWgZam.set(Number(p.zamowienie_id), l);
  }

  const wgZwrotu = new Map<number, Wiersz[]>();
  for (const p of pozycje) {
    const lista = wgZwrotu.get(Number(p.zwrot_id)) ?? [];
    lista.push(p);
    wgZwrotu.set(Number(p.zwrot_id), lista);
  }

  /* EAN bierze się z KARTOTEKI, bo Allegro go przy zwrocie nie podaje w ogóle
     (jest tylko przy One Fulfillment, którego ta firma nie używa). Jedno
     zapytanie na całą kolejkę, nie jedno na pozycję. */
  const eanWgTw = new Map<number, string>();
  /* Przy filtrze tylko kartoteki pozycji tych zwrotów, nie cały słownik EAN-ów. */
  const twIdy = [...new Set(pozycje.filter((p) => p.tw_id != null).map((p) => Number(p.tw_id)))];
  for (const t of (filtr === null
    ? database.prepare("SELECT tw_id, ean FROM sgt_towar WHERE ean IS NOT NULL AND ean <> ''").all()
    : twIdy.length
      ? database.prepare(`SELECT tw_id, ean FROM sgt_towar WHERE ean IS NOT NULL AND ean <> ''
          AND tw_id IN (${znaki(twIdy.length)})`).all(...twIdy)
      : []) as Wiersz[]) {
    eanWgTw.set(Number(t.tw_id), String(t.ean));
  }

  /* Rozmowy o tym zakupie. Grupujemy po numerze zamówienia, bo jeden zakup
     potrafi mieć kilka wątków — dlatego lista, a nie kolumna `conversation_id`
     przy zwrocie, która mieści jedną. Przy filtrze tylko numery tych zwrotów. */
  const rozmowyWgZam = new Map<string, RozmowaZwrotu[]>();
  const numery = [...new Set(zwroty.filter((z) => z.order_id).map((z) => String(z.order_id)))];
  const rozmowy = filtr !== null && !numery.length ? [] : database.prepare(`
    SELECT rz.numer AS zam, c.id, c.subject, c.status,
           (SELECT MAX(x.sent_at) FROM message x WHERE x.conversation_id = c.id) AS ostatnia,
           /* OSTATNIE SŁOWO W WĄTKU — do nagłówka zwrotu. Zgłoszenie
              właściciela: „potrzebuję więcej informacji o kliencie w nagłówku,
              szczególnie jeśli jest konwersacja o tym zwrocie". Temat i data
              nie mówią, czy klient czeka na nas. Pomijamy naszą automatyczną
              odpowiedź: echo „dziękujemy za kontakt" udawałoby odpisanie.
              Podzapytanie idzie po indeksie (conversation_id, sent_at). */
           (SELECT substr(x.body, 1, 280) FROM message x
             WHERE x.conversation_id = c.id AND x.auto_odpowiedz = 0
               AND NOT ${glosAllegroPoZamknieciu("x")}
             ORDER BY x.sent_at DESC LIMIT 1) AS tresc,
           (SELECT x.direction FROM message x
             WHERE x.conversation_id = c.id AND x.auto_odpowiedz = 0
               AND NOT ${glosAllegroPoZamknieciu("x")}
             ORDER BY x.sent_at DESC LIMIT 1) AS kierunek
      FROM ${ROZMOWA_ZAMOWIENIA} rz JOIN conversation c ON c.id = rz.conversation_id
      /* Konto rozmowy musi być kontem zwrotu, jak w reszcie mostka. */
      JOIN zwrot_klienta zk ON zk.order_id = rz.numer AND zk.channel_account_id = c.channel_account_id
     WHERE 1=1
       ${filtr === null ? "" : `AND rz.numer IN (${znaki(numery.length)})`}
     GROUP BY rz.numer, c.id
     ORDER BY ostatnia DESC`).all(...(filtr === null ? [] : numery));
  for (const r of rozmowy as Wiersz[]) {
    const klucz = String(r.zam);
    const lista = rozmowyWgZam.get(klucz) ?? [];
    lista.push({
      id: Number(r.id),
      temat: (r.subject as string) ?? null,
      status: String(r.status),
      ostatniaAt: (r.ostatnia as string) ?? null,
      ostatniaTresc: (r.tresc as string) ?? null,
      /* „Czeka na nas" = ostatnie prawdziwe słowo należy do klienta. */
      odKlienta: r.kierunek === "incoming",
    });
    rozmowyWgZam.set(klucz, lista);
  }

  const rabatPozycji = opcje.bezRabatow ? null : stanyRabatow(database);
  /* Jeden zwrot pyta bazę po jednej pozycji; wczytanie wszystkich kartotek
     kosztowałoby tam więcej niż kilka pytań. Pozycje zamówień kolejka ma już
     w pamięci. */
  const zrodla = filtr === null || "bezDecyzji" in filtr
    ? zrodlaKolejki(database, (konto, orderId) => {
      const zam = zamWgKlucza.get(`${konto}|${orderId}`);
      return (zam ? pozWgZam.get(Number(zam.id)) ?? [] : []) as unknown as PozycjaZamowienia[];
    })
    : undefined;

  return zwroty
    .map((z) => {
      const surowe = wgZwrotu.get(Number(z.id)) ?? [];
      const zam = zamWgKlucza.get(`${z.channel_account_id}|${z.order_id}`) ?? null;
      const pozZamowienia = zam ? pozWgZam.get(Number(zam.id)) ?? [] : [];
      /* SZTUKI, nie sam fakt. Ta sama oferta bywa w zwrocie w kilku
         wierszach (`klucz` z przyrostkiem), więc sztuki się SUMUJĄ — inaczej
         „wraca 1" przy dwóch wierszach po jednej sztuce byłoby nieprawdą. */
      const wracajace = new Map<string, number>();
      for (const p of surowe) {
        const k = (p.offer_id as string) ?? "";
        if (!k) continue;
        wracajace.set(k, (wracajace.get(k) ?? 0) + Number(p.ilosc ?? 0));
      }

      /* SKU sprzedawcy niesie POZYCJA ZAMÓWIENIA — pozycja zwrotu ma w
         specyfikacji samo `offerId`, bez zagnieżdżonej oferty. Dopasowanie
         po obu kolumnach z tego samego powodu co niżej przy plakietce WRACA. */
      const skuWgOferty = new Map<string, string>();
      for (const pz of pozZamowienia) {
        const sku = (pz.sku as string) ?? "";
        if (!sku) continue;
        for (const k of [pz.offer_id, pz.external_id]) {
          if (k) skuWgOferty.set(String(k), sku);
        }
      }

      /* ── NUMER OFERTY DO ZDJĘCIA ────────────────────────────────────────
         `PozycjaZwrotu.offerId` do zdjęcia się NIE NADAJE i mówi o tym cały
         akapit niżej: nie wiadomo, czy to numer oferty, czy identyfikator
         pozycji zamówienia (`[WERYFIKUJ]` w `docs/allegro-ksztalt.md`).
         Pytanie CDN-u tym identyfikatorem trafiałoby raz w dziesięć.

         `zamowienie_klienta_pozycja.offer_id` dwuznaczności nie ma: to
         `lineItems[].offer.id` ze specyfikacji zamówienia. Przechodzimy więc
         przez pozycję ZAMÓWIENIA — tą samą drogą i tym samym dopasowaniem po
         obu kolumnach, którym wyżej idzie SKU. Druga, własna reguła
         dopasowania rozjechałaby się z tamtą przy pierwszej poprawce. */
      const ofertaWgKlucza = new Map<string, string>();
      for (const pz of pozZamowienia) {
        const oferta = (pz.offer_id as string) ?? "";
        if (!oferta) continue;
        for (const k of [pz.offer_id, pz.external_id]) {
          if (k) ofertaWgKlucza.set(String(k), oferta);
        }
      }

      const zlozone: PozycjaZwrotu[] = surowe.map((p) => {
        const twId = p.tw_id == null ? null : Number(p.tw_id);
        const oferta = ofertaWgKlucza.get(String(p.offer_id ?? "")) ?? null;
        return {
          id: Number(p.id),
          offerId: (p.offer_id as string) ?? null,
          nazwa: String(p.nazwa),
          ilosc: Number(p.ilosc),
          cenaGrosze: Number(p.cena_grosze),
          waluta: String(p.waluta),
          powod: (p.powod as string) ?? null,
          powodKomentarz: (p.powod_komentarz as string) ?? null,
          ocena: (p.ocena as string) ?? null,
          /* Czy ta pozycja jest na dokumencie MM. Ocena „na stan"
             dokłada ją do koszyka, ale pozycja BEZ KARTOTEKI wejść nie może —
             MM przesuwa stany kartotek. Ekran ma to powiedzieć wprost, bo
             cicha strata kończy się kartonem na hali z towarem spoza
             dokumentu. */
          wKoszyku: wKoszyku.has(Number(p.id)),
          url: (p.url as string) ?? null,
          twId,
          twSymbol: (p.tw_symbol as string) ?? null,
          twZrodlo: (p.tw_zrodlo as string) ?? null,
          sku: skuWgOferty.get(String(p.offer_id ?? "")) ?? null,
          /* Numer oferty NADAJĄCY SIĘ do zapytania o zdjęcie — patrz wyżej. */
          ofertaZamowienia: oferta,
          /* Bez numeru oferty nie ma o co pytać i to NIE jest „brak zdjęcia" —
             stan zostaje nieznany, a kafel mówi wtedy o braku POWIĄZANIA. */
          ofertaZdjecie: oferta === null ? "nieznane"
            : stanZdjeciaOferty(zdjeciaOfert.get(`${z.channel_account_id}|${oferta}`)),
          ean: twId === null ? null : eanWgTw.get(twId) ?? null,
          zrodlo: String(p.zrodlo ?? "allegro"),
          /* Ile NAPRAWDĘ wróciło; `null` = nikt jeszcze nie liczył. */
          iloscZwrocona: p.ilosc_zwrocona == null ? null : Number(p.ilosc_zwrocona),
          pomylonyTowar: Number(p.pomylony_towar ?? 0) === 1,
          pomylonyOpis: (p.pomylony_opis as string) ?? null,
          potracenieGrosze: p.potracenie_grosze == null ? null : Number(p.potracenie_grosze),
          potraceniePowod: (p.potracenie_powod as string) ?? null,
          /* Propozycję liczymy TYLKO tam, gdzie kartoteki jeszcze nie ma.
             Podpowiadanie obok potwierdzonego wyboru byłoby podważaniem
             decyzji człowieka, a §4.3 stawia ją wyżej niż wynik automatu. */
          propozycja: twId === null ? zaproponujKartoteke(database, {
            channelAccountId: Number(z.channel_account_id),
            orderId: (z.order_id as string) ?? null,
            offerId: (p.offer_id as string) ?? null,
            nazwa: String(p.nazwa),
          }, zrodla) : null,
          /* Rabat liczy się dla KAŻDEJ pozycji, także rozstrzygniętej: wniosek
             o prowizję żyje własnym rytmem po stronie Allegro i bywa złożony
             długo po tym, jak zwrot zszedł z biurka. */
          rabat: rabatPozycji && rabatPozycji(
            { order_id: (z.order_id as string) ?? null, status_allegro: (z.status_allegro as string) ?? null },
            { offer_id: (p.offer_id as string) ?? null, nazwa: String(p.nazwa), ilosc: Number(p.ilosc) },
            pozZamowienia as unknown as PozycjaZamowienia[]),
        };
      });

      /* Które pozycje wracają — to jest cały powód, dla którego panel
         pokazuje CAŁE zamówienie, a nie same zwracane sztuki.

         Sprawdzamy OBIE kolumny z tego samego powodu co złączenie
         w `dopasowanie-sku.ts`: nie wiadomo, czy `offerId` ze zwrotu to
         numer oferty, czy identyfikator pozycji zamówienia. */
      const zamowienie = zam ? naZamowienie(zam, pozZamowienia, (p) =>
        wracajace.get((p.offer_id as string) ?? "")
          ?? wracajace.get((p.external_id as string) ?? "")
          ?? 0,
      /* Kartoteki przy pozycji ZAMÓWIENIA nie dokładamy i to jest decyzja:
         kolumna dowodów mówi, co klient KUPIŁ na Allegro, a co mamy na półce
         — mówi kolumna środkowa, przy pozycji zwrotu. Dwa razy to samo
         w jednym ekranie to szum, nie pomoc (dekalog, punkt 5). */
      undefined,
      /* Stan zdjęcia z mapy wczytanej raz na całą kolejkę. `offer_id` pozycji
         ZAMÓWIENIA to `lineItems[].offer.id` ze specyfikacji, więc tym wolno
         pytać — inaczej niż `offerId` pozycji zwrotu. */
      (p) => {
        const oferta = (p.offer_id as string) ?? "";
        return oferta === "" ? "nieznane"
          : stanZdjeciaOferty(zdjeciaOfert.get(`${z.channel_account_id}|${oferta}`));
      }) : null;

      return zloz(z, zlozone, zamowienie, teraz,
        rozmowyWgZam.get(String(z.order_id ?? "")) ?? [], surowe,
        drugiZwrotDla(z));
    })
    /* Najkrótszy termin na górze — to jest cała reguła kolejności i jedyna,
       jakiej ten ekran potrzebuje. ZWROTY BEZ TERMINU IDĄ NA KONIEC:
       ich paczka jeszcze nie wróciła, więc nie ma czego obsłużyć, a puste
       miejsce po terminie nie ma prawa udawać najpilniejszego. */
    .sort((a, b) => (a.dniDoTerminu ?? Infinity) - (b.dniDoTerminu ?? Infinity));
}

/**
 * Ile pozycji czeka na kartotekę i z jakiego powodu.
 *
 * Bez tej liczby nie da się powiedzieć, czy problem jest w kodzie, czy
 * w danych po stronie Allegro.
 */
export function bilansKartotek(zwroty: WierszZwrotu[]) {
  const powody: Record<string, number> = {};
  let bez = 0;
  let wszystkie = 0;
  for (const z of zwroty) {
    /* Stany końcowe nie są pracą do zrobienia i nie mają prawa zawyżać
       licznika, który ma mówić „ile jeszcze przede mną". */
    if (z.kubelek === "zamkniety" || z.kubelek === "odrzucony") continue;
    for (const p of z.pozycje) {
      wszystkie++;
      if (p.twId !== null) continue;
      bez++;
      /* DWA RODZAJE CZEKANIA, bo znaczą co innego i co innego
         każą zrobić. Pewność `sku` wiąże automat sam — pozycja z taką
         propozycją NIE POWINNA tu stać, a gdy stoi, znaczy to, że automat
         nie chodzi (`services/wiazania.ts`). Pozostałe stopnie czekają
         na człowieka z założenia: zgadywanie prowadzi do korekty stanu
         w Subiekcie, więc klika je biuro. Jedna liczba na oba przypadki
         mieszała usterkę z pracą do zrobienia. */
      const powod = p.propozycja?.powod
        ?? (p.propozycja?.twId == null ? "inne"
          : p.propozycja.pewnosc === "sku" ? "do_zwiazania" : "do_zatwierdzenia");
      powody[powod] = (powody[powod] ?? 0) + 1;
    }
  }
  return { bez, wszystkie, powody };
}

/** Zwrot, w którym klient wskazał powód „inny towar". */
export interface ZwrotInnyTowar {
  id: number;
  numer: string | null;
  utworzono: string;
  /** Nazwy pozycji z tym powodem. */
  pozycje: string[];
  /** Słowa klienta z pierwszej takiej pozycji, o ile je napisał. */
  komentarz: string | null;
}

/**
 * Zwroty w pracy, w których klient jako powód wybrał „inny towar" (`DIFFERENT`).
 *
 * To zarzut wobec nas: albo wysłaliśmy co innego, albo klient oddaje cudzy
 * przedmiot, więc biuro ma o tym wiedzieć, zanim ktoś otworzy kolejkę.
 * Zamknięty i odrzucony zwrot odpada, bo nie ma już kogo alarmować.
 * Odczyt bez zapisu — alarm pyta o to stale.
 */
export function zwrotyZInnymTowarem(database: Db): ZwrotInnyTowar[] {
  const wiersze = database.prepare(
    `SELECT z.id, z.reference_number, z.created_at, p.nazwa, p.powod_komentarz
       FROM zwrot_klienta z JOIN zwrot_klienta_pozycja p ON p.zwrot_id = z.id
      WHERE p.powod = 'DIFFERENT'
        AND z.zamkniety_at IS NULL AND z.rejection_code IS NULL
        AND z.werdykt IS NOT 'odrzucony'
      ORDER BY z.created_at DESC, z.id DESC, p.id ASC`)
    .all() as Array<{ id: number; reference_number: string | null; created_at: string;
      nazwa: string; powod_komentarz: string | null }>;
  const wg = new Map<number, ZwrotInnyTowar>();
  for (const w of wiersze) {
    const z = wg.get(Number(w.id)) ?? {
      id: Number(w.id), numer: w.reference_number, utworzono: w.created_at,
      pozycje: [], komentarz: null,
    };
    z.pozycje.push(String(w.nazwa));
    z.komentarz ??= w.powod_komentarz?.trim() || null;
    wg.set(Number(w.id), z);
  }
  return [...wg.values()];
}

/** Ile pracy stoi w każdym kubełku — liczby przy zakładkach kolejki. */
export function licznikiKubelkow(zwroty: WierszZwrotu[]): Record<Kubelek, number> {
  const puste: Record<Kubelek, number> = {
    decyzja: 0, ocena: 0, zwrot: 0, korekta: 0, zamkniety: 0, odrzucony: 0,
  };
  for (const z of zwroty) puste[z.kubelek]++;
  return puste;
}
