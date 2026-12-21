import { config } from "../config.js";
import { STATUSY_ODDANE } from "./zwrot-pieniedzy.js";
import { iloscLiczona } from "./ilosc-zwrotu.js";

/* ── Kubełki zwrotów ─────────────────────────────────────────────────────────
   Panel zwrotów jest KOLEJKĄ BRAMEK, nie rejestrem. Rejestr każe najpierw
   znaleźć zwrot, potem wybrać akcję z menu — dwa kliknięcia przed
   jakąkolwiek decyzją. Kubełek niesie dokładnie jedno pytanie, więc operator
   nie wybiera, co zrobić, tylko odpowiada.

   KUBEŁKA NIE MA W KOLUMNIE. Wynika z faktów: werdyktu, ocen pozycji, kwoty
   i numeru korekty. Zdenormalizowany rozjechałby się z nimi przy pierwszym
   zapisie, który go zapomni — a wtedy ekran pokazywałby pracę, której nie
   ma, albo chował tę, która jest.

   Kolejność w kubełku bierze się z ZEGARA USTAWOWEGO, nie z daty wpływu.
   Zwrot z dwoma dniami zapasu stoi nad wczorajszym.                       */

export type Kubelek = "decyzja" | "ocena" | "zwrot" | "korekta" | "zamkniety" | "odrzucony";

export type Sygnal = "termin" | "brak_dowodu" | "odrzucony_w_allegro"
  | "pieniadze_niepotwierdzone" | "pieniadze_poza_panelem" | "kwota_nieaktualna"
  | "rozjazd_ilosci" | "przelew_czeka" | "drugi_zwrot" | "nie_odeslany";

/**
 * Ile dni klient ma na ODESŁANIE towaru po zgłoszeniu odstąpienia.
 * Czternaście, jak termin ustawowy na odesłanie rzeczy. Po nim zwrot bez
 * nadanej paczki dostaje sygnał `nie_odeslany` i gotową odmowę.
 */
export const TERMIN_ODESLANIA_DNI = 14;

/**
 * Jak długo zwrot bez nadanej paczki stoi w DO DECYZJI mimo reguły wieku.
 * Allegro oddaje samo tylko za paczkę, która wróciła, więc nienadanej nie
 * zamykamy po `ZWROT_WYGASA_DNI`. Sufit trzyma starą historię poza kolejką.
 */
export const NIEODESLANY_WYGASA_DNI = 90;

/** Ile dni przed terminem wiersz zapala się na czerwono. */
const PROG_TERMINU_DNI = 3;

/**
 * Od kiedy biegnie zegar obsługi zwrotu.
 *
 * OD PACZKI U NAS, nie od zgłoszenia klienta. Regulamin Allegro daje siedem
 * dni od OTRZYMANIA zwrotu, a nie od jego zadeklarowania — i tym zegarem
 * właściciel kazał ustawiać kolejność pracy, bo to po nim Allegro rozlicza
 * sprzedawcę.
 *
 * TA SAMA REGUŁA CO PRZY SYGNALE „BRAK DOWODU", i to jest celowe:
 * dwie definicje „paczka wróciła" rozjechałyby się przy pierwszej poprawce
 * jednej z nich, a wtedy wiersz świeciłby terminem, mówiąc jednocześnie, że
 * paczki nie ma. Doręczenie z trackingu; a gdy trackingu NIE MA wcale,
 * zostaje data nadania — lepszy zegar z nadania niż jego brak.
 *
 * `null` znaczy: PACZKA JESZCZE NIE WRÓCIŁA, więc nie ma czego obsługiwać
 * i zegar nie ruszył. Wymyślony termin dla paczki w drodze kazałby gonić
 * pracę, której nie da się wykonać.
 */
export function poczatekTerminu(z: {
  dostarczonoAt: string | null; paczkaAt: string | null; przesylkaStatus: string | null;
}): string | null {
  if (z.dostarczonoAt) return z.dostarczonoAt;
  if (z.przesylkaStatus == null && z.paczkaAt) return z.paczkaAt;
  return null;
}

/** Termin obsługi — `null`, dopóki paczka nie wróciła. */
export function terminZwrotu(
  poczatek: string | null, dni = config.allegro.zwrotTerminDni,
): string | null {
  if (!poczatek) return null;
  return new Date(Date.parse(poczatek) + dni * 86_400_000).toISOString();
}

/** Pełne dni do terminu; ujemne znaczy „po terminie", `null` — zegar nie ruszył. */
export function dniDoTerminu(terminAt: string | null, teraz = Date.now()): number | null {
  if (!terminAt) return null;
  return Math.floor((Date.parse(terminAt) - teraz) / 86_400_000);
}

/**
 * Czy zwrot czeka jeszcze na wyjście pieniędzy.
 *
 * Automatyczny ZW zamyka zwrot minutę po zapisie kwoty, a pieniądze biuro
 * oddaje ręką w Allegro. Bez tego ósmego dnia Allegro oddaje całość samo,
 * a potrącenie za uszkodzenie przepada.
 *
 * ROZLICZONE jest to, po czym jest ślad: nasze polecenie zwrotu, odmowa,
 * zapisany przelew albo potwierdzenie z Allegro. Kwota zero nie ma czego
 * oddać.
 *
 * OKNO, NIE WIECZNOŚĆ. Zamówienie opłacone w Allegro czeka do dnia po naszym
 * terminie — potem Allegro oddaje samo, wg właściciela „ósmego dnia".
 * Pobranie Allegro nie oddaje wcale, więc czeka tyle, ile stary zwrot bez
 * decyzji (`ZWROT_WYGASA_DNI`). Bez okna wróciłaby do pracy cała historia.
 */
export function pieniadzeCzekaja(z: {
  werdykt: string | null; rejectionCode: string | null; kwotaGrosze: number | null;
  statusAllegro?: string | null; rozliczonyAllegroAt?: string | null;
  /** Nasze polecenie zwrotu w Allegro — identyfikator albo sam `commandId`. */
  zlecono?: boolean;
  odmowaKod?: string | null; przelewAt?: string | null;
  platnoscTyp?: string | null; terminAt?: string | null; utworzono?: string | null;
  /** `allegro` albo `nieodebrana`. */
  zrodlo?: string | null;
}, teraz = Date.now(), wygasaDni = config.allegro.zwrotWygasaDni): boolean {
  if (z.werdykt !== "przyjety" || z.rejectionCode) return false;
  if (z.kwotaGrosze === null || z.kwotaGrosze <= 0) return false;
  if (z.rozliczonyAllegroAt || STATUSY_ODDANE.has(String(z.statusAllegro ?? ""))) return false;
  if (z.zlecono || z.odmowaKod || z.przelewAt) return false;
  /* PACZKA NIEODEBRANA CZEKA BEZ TERMINU. „Ósmego dnia Allegro
     oddaje samo" dotyczy zwrotu klienta, a tej paczki Allegro nie zna.
     Czeka więc, aż zobaczymy wypłatę, zlecenie albo przelew. */
  if (z.zrodlo === "nieodebrana") return true;
  if (z.platnoscTyp === "CASH_ON_DELIVERY") {
    return Boolean(z.utworzono) && teraz - Date.parse(String(z.utworzono)) <= wygasaDni * 86_400_000;
  }
  if (!z.terminAt) return false;
  return teraz <= Date.parse(z.terminAt) + DZIEN_AUTOMATU_ALLEGRO_MS;
}

/** Allegro oddaje samo dzień po naszym terminie — „ósmego dnia" (właściciel). */
const DZIEN_AUTOMATU_ALLEGRO_MS = 86_400_000;

/**
 * Kubełek wyliczony z faktów.
 *
 * Kolejność warunków jest UMOWĄ: stany końcowe rozstrzygają pierwsze, bo
 * zwrot zamknięty nie ma prawa wrócić do kolejki pracy tylko dlatego, że
 * któraś pozycja została bez oceny.
 */
export function kubelekZwrotu(z: {
  rejectionCode: string | null; werdykt: string | null; zamknietyAt: string | null;
  kwotaGrosze: number | null; korektaNumer: string | null;
  pozycje: Array<{ ocena: string | null }>;
  /** Ostatni status zwrotu po stronie Allegro. */
  statusAllegro?: string | null;
  /** Kiedy Allegro PIERWSZY RAZ powiedziało, że pieniądze wróciły. */
  rozliczonyAllegroAt?: string | null;
  /** Data zgłoszenia i źródło — do reguły wieku. */
  utworzono?: string | null;
  zrodlo?: string | null;
  /** Wynik `pieniadzeCzekaja` — liczony raz, przez wołającego. */
  pieniadzeCzekaja?: boolean;
  /**
   * Czy klient w ogóle nadał paczkę — numer listu albo doręczenie.
   * Brak pola znaczy „nadana": wołający, którzy go nie znają, dostają
   * dawne zachowanie reguły wieku.
   */
  nadana?: boolean;
}, teraz = Date.now(), wygasaDni = config.allegro.zwrotWygasaDni): Kubelek {
  /* ZAMKNIĘCIE NIE ZDEJMUJE NIEZAPŁACONEGO ZWROTU. Korekta
     zamyka zwrot w bazie — ręką albo automatem ZW minutę po kwocie — ale
     pieniądze wychodzą zwykle później. Taki zwrot wraca do DO ZWROTU i stoi
     tam, dopóki Allegro nie pokaże, że pieniądze wyszły, albo nie minie
     dzień, w którym oddaje samo. Powód przy `pieniadzeCzekaja`. */
  if (z.zamknietyAt) return z.pieniadzeCzekaja ? "zwrot" : "zamkniety";
  if (z.werdykt === "odrzucony" || z.rejectionCode) return "odrzucony";
  /* ALLEGRO ROZLICZYŁO — SPRAWA ZAMKNIĘTA. Ze SCHEMATU
     `CustomerReturn.status`: `FINISHED` to „the payment has been refunded,
     return process is finished", `FINISHED_APT` to to samo ręką Allegro
     Protect. Pytanie „przyjąć czy odrzucić?" nie ma już wtedy treści.

     DECYZJA WŁAŚCICIELA: całkiem z kolejki. Zdejmuje to z pracy także zwroty
     bez naszej korekty i bez oceny towaru — dlatego wychodzą one w raporcie
     rekoncyliacji (`zwrot_rozliczony_bez_korekty`), a nie w ciszy.

     ODMOWA ROZSTRZYGA WCZEŚNIEJ, linijkę wyżej. Oba stany są końcowe, więc
     żaden nie chowa pracy — ale „odrzucony" niesie POWÓD, a „zamknięty" mówi
     tylko, że sprawy nie ma. Przy wyborze między dwoma prawdami wygrywa ta,
     która więcej tłumaczy. */
  /* ZATRZASK, NIE WSKAŹNIK. `status_allegro` mówi, co jest TERAZ,
     a nie co było: zwrot rozliczony idzie dalej tą samą osią czasu — choćby
     na `COMMISSION_REFUND_CLAIMED`, który dotyczy NASZEJ prowizji, a nie
     pieniędzy klienta. Sam wskaźnik wypchnąłby taki zwrot z powrotem do
     pracy, a status ten ustawia nasz własny automat rabatów.

     Wskaźnik czytamy DALEJ, obok zatrzasku: pierwsze spojrzenie na świeżo
     zsynchronizowany zwrot bywa wcześniejsze niż zapis zatrzasku, a dwa
     źródła tej samej prawdy nie kłócą się — oba mówią „pieniądze wróciły". */
  /* PACZKI NIEODEBRANEJ WYPŁATA NIE ZAMYKA. Zwrot z Allegro po
     wypłacie wychodzi z pracy, a braki łapie rekoncyliacja. Nieodebraną
     biuro przyjmuje po to, żeby zrobić ZW i odłożyć towar —
     a pieniądze bywają oddane wcześniej, ręką w Allegro. Zamknięcie po
     wypłacie zdejmowałoby taką paczkę z kolejki w pierwszym takcie po
     przyjęciu, zanim ktokolwiek ją oceni. Wypłata dalej zdejmuje czekanie
     na pieniądze, więc po korekcie zwrot się zamyka. */
  if ((z.rozliczonyAllegroAt || STATUSY_ODDANE.has(String(z.statusAllegro ?? "")))
      && (z.zrodlo ?? "allegro") !== "nieodebrana") {
    return "zamkniety";
  }
  /* ── STARY ZWROT BEZ DECYZJI JEST ROZLICZONY ───────────────────────────
     Fakt, na którym stoi reguła, podał właściciel: sprzedawca ma siedem dni,
     a ósmego dnia Allegro oddaje pieniądze samo. Po `wygasaDni` od zgłoszenia
     pytanie „przyjąć czy odrzucić?" nie ma już treści — pieniądze są
     u klienta tak czy inaczej.

     TYLKO BEZ DECYZJI. Zwrot przyjęty czeka dalej na ocenę, kwotę albo
     korektę — to praca z dokumentem w Subiekcie, której Allegro za nas nie
     zrobi. TYLKO ZE ZGŁOSZENIA: paczki nieodebranej Allegro nie zna, więc
     niczego za nas nie oddaje.

     LICZONE, NIE ZAPISANE. Kubełek wynika z faktów przy każdym odczycie,
     więc zmiana progu w `ZWROT_WYGASA_DNI` działa od razu i w obie strony.
     Zapis w bazie byłby decyzją bez człowieka, której nie dałoby się cofnąć. */
  /* NIENADANA CZEKA DŁUŻEJ — powód przy `NIEODESLANY_WYGASA_DNI`. */
  const prog = z.nadana === false ? Math.max(wygasaDni, NIEODESLANY_WYGASA_DNI) : wygasaDni;
  if (!z.werdykt && z.utworzono && (z.zrodlo ?? "allegro") !== "nieodebrana"
      && teraz - Date.parse(z.utworzono) > prog * 86_400_000) {
    return "zamkniety";
  }
  if (z.werdykt !== "przyjety") return "decyzja";
  /* Pusta lista pozycji NIE jest „ocenione wszystko": zwrot bez pozycji nie
     ma czego wycenić, więc zostaje przy ocenie, gdzie człowiek to zobaczy. */
  if (!z.pozycje.length || z.pozycje.some((p) => !p.ocena)) return "ocena";
  if (z.kwotaGrosze === null) return "zwrot";
  if (!z.korektaNumer) return "korekta";
  return z.pieniadzeCzekaja ? "zwrot" : "zamkniety";
}

/**
 * Ile dni czekamy na potwierdzenie przelewu, zanim zapalimy sygnał.
 *
 * Allegro przestawia `CustomerReturn.status` na `FINISHED` dopiero po
 * rozliczeniu płatności, a nie w chwili przyjęcia polecenia. Trzy dni, bo
 * przelew zlecony w piątek ma mieć prawo potwierdzić się w poniedziałek —
 * sygnał krzyczący przez weekend nauczyłby operatora przewijać go dalej.
 */
const PROG_POTWIERDZENIA_DNI = 3;

/**
 * Sygnały — jedyne rzeczy, które każą przeczytać wiersz.
 *
 * Wszystko inne wiersz mówi bez czytania.
 *
 * DWA SYGNAŁY O PIENIĄDZACH SĄ OSOBNE, BO MÓWIĄ COŚ INNEGO. Jeden mówi
 * „wysłaliśmy i nie wiemy", drugi „nie wysyłaliśmy, a poszło". Zwinięte
 * w jeden kolor kazałyby operatorowi otwierać wiersz, żeby dowiedzieć się,
 * w którą stronę patrzeć.
 */
export function sygnalyZwrotu(z: {
  kubelek: Kubelek; dni: number | null; paczkaAt: string | null;
  dostarczonoAt: string | null; przesylkaStatus: string | null;
  rejectionCode: string | null;
  /* Kiedy TO MY zleciliśmy przelew; `null` = nie zleciliśmy go z panelu. */
  pieniadzeAt: string | null;
  /* Ostatni status zwrotu po stronie Allegro — nasze jedyne potwierdzenie. */
  statusAllegro: string | null;
  /** Czy zapisana kwota rozjechała się z pozycjami. */
  kwotaRozjazd?: boolean;
  /** Czy któraś pozycja wróciła w innej liczbie, niż klient zgłosił. */
  rozjazdIlosci?: boolean;
  /** Forma płatności zamówienia; pobranie oddaje się przelewem. */
  platnoscTyp?: string | null;
  /** Kiedy biuro zapisało, że przelew poszedł; `null` = nie ma śladu. */
  przelewAt?: string | null;
  /** Czy kwota jest już ustalona — bez niej nie ma czego oddawać. */
  kwotaUstalona?: boolean;
  /** Czy zwrot został przyjęty; odmowa nie prosi o pieniądze. */
  przyjety?: boolean;
  /** Czy to zamówienie ma zwrot z drugiego źródła. */
  drugiZwrot?: boolean;
  /** Data zgłoszenia — od niej liczy się termin odesłania. */
  utworzono?: string | null;
}, teraz = Date.now()): Sygnal[] {
  const s: Sygnal[] = [];
  /* Stany końcowe nie mają terminu do pilnowania — czerwień na nich uczyłaby
     przewijać czerwone wiersze. */
  const wPracy = z.kubelek !== "zamkniety" && z.kubelek !== "odrzucony";
  /* `null` = paczka jeszcze nie wróciła, więc zegar nie ruszył.
     Sygnał terminu na paczce w drodze kazałby gonić pracę, której nie da się
     wykonać — od tego jest `brak_dowodu` linijkę niżej. */
  if (wPracy && z.dni !== null && z.dni <= PROG_TERMINU_DNI) s.push("termin");
  /* Dowodem jest DORĘCZENIE, nie nadanie — paczka w drodze nie jest paczką
     u nas. Gdy trackingu nie ma, zostaje data nadania: lepszy sygnał niż brak. */
  const wrocila = z.dostarczonoAt != null
    || (z.przesylkaStatus == null && Boolean(z.paczkaAt));
  /* KLIENT NIE ODESŁAŁ. Zgłosił odstąpienie, a przez czternaście
     dni nie nadał paczki — nie ma ani numeru listu, ani doręczenia. Pieniądze
     się nie należą, więc sygnał zastępuje „nie nadana": to już nie czekanie,
     tylko decyzja do podjęcia. Tylko w DO DECYZJI — po werdykcie ktoś ją
     już podjął. */
  const nieOdeslany = z.kubelek === "decyzja" && !z.paczkaAt && !z.dostarczonoAt
    && !z.rejectionCode && Boolean(z.utworzono)
    && teraz - Date.parse(String(z.utworzono)) > TERMIN_ODESLANIA_DNI * 86_400_000;
  if (nieOdeslany) s.push("nie_odeslany");
  else if (wPracy && !wrocila) s.push("brak_dowodu");
  /* Odrzucone w panelu Allegro, nie u nas. Bez tego biuro drugi raz
     rozstrzygałoby sprawę, którą ktoś już zamknął gdzie indziej. */
  if (z.rejectionCode) s.push("odrzucony_w_allegro");

  const oddane = STATUSY_ODDANE.has(String(z.statusAllegro ?? ""));
  /* PRZELEW BEZ POTWIERDZENIA. Odpowiedź na `POST /payments/refunds` nie
     mówi, czy przelew wyszedł. Potwierdzeniem jest status zwrotu, bo `GET`
     po identyfikatorze zwrotu płatności w specyfikacji NIE ISTNIEJE.

     Ten jeden sygnał obowiązuje TAKŻE na zwrocie zamkniętym. Wszystkie
     pozostałe gasną na stanach końcowych, bo mówią o pracy do zrobienia —
     a ten mówi o pieniądzach, które mogły nie wyjść. Zwrot zamyka się zaraz
     po korekcie, czyli zwykle ZANIM Allegro potwierdzi przelew; gaszenie go
     razem z resztą wyciszyłoby go dokładnie wtedy, gdy zaczyna być prawdziwy. */
  if (z.pieniadzeAt && !oddane
      && teraz - Date.parse(z.pieniadzeAt) > PROG_POTWIERDZENIA_DNI * 86_400_000) {
    s.push("pieniadze_niepotwierdzone");
  }
  /* PIENIĄDZE POSZŁY POZA PANELEM. Allegro mówi, że płatność jest oddana,
     a u nas nie ma po niej śladu — ktoś oddał ją ręką w panelu Allegro albo
     zrobiło to Allegro Protect. Sygnał chroni przed DRUGIM przelewem: bez
     niego zwrot stoi w kubełku „do zwrotu" i prosi o pieniądze, które klient
     już ma.

     Tylko na zwrocie w pracy. Na zamkniętych zapaliłby się na całej
     historii — a tam nie ma już czego zapłacić drugi raz. */
  if (wPracy && oddane && !z.pieniadzeAt) s.push("pieniadze_poza_panelem");
  /* POBRANIE CZEKA NA PRZELEW. Allegro tych pieniędzy nie trzymało,
     więc przycisk ODDAJ PIENIĄDZE jest zamknięty z definicji — a zwrot zamyka
     się korektą i schodzi z kolejki. Bez tego sygnału jedynym śladem po
     niewykonanej wypłacie jest brak wyciągu bankowego, czyli nic.

     Świeci TAKŻE na zwrocie zamkniętym, z tego samego powodu co
     niepotwierdzony przelew: pieniądze wychodzą zwykle po korekcie, więc
     gaszenie sygnału razem z kubełkiem wyciszałoby go w chwili, w której
     zaczyna być prawdziwy. Gaśnie dopiero, gdy biuro zapisze przelew. */
  if (z.platnoscTyp === "CASH_ON_DELIVERY" && z.przyjety && z.kwotaUstalona
      && !z.przelewAt && !oddane) {
    s.push("przelew_czeka");
  }
  /* DRUGI ZWROT TEGO ZAMÓWIENIA. Tylko w pracy: gdy oba są
     zamknięte, pieniądze są już rozstrzygnięte, a świecący sygnał na
     historii uczyłby go nie czytać. Świeci na OBU wierszach, bo każdy
     z nich może być tym, który ktoś zaraz wypłaci. */
  if (wPracy && z.drugiZwrot) s.push("drugi_zwrot");
  /* KWOTA ROZJECHANA Z POZYCJAMI. Świeci także na zwrocie ZAMKNIĘTYM, z tego
     samego powodu co niepotwierdzony przelew: mówi o pieniądzach, które mogły
     wyjść w złej wysokości, a zwrot zamyka się zaraz po korekcie. Gaśnie
     dopiero wtedy, gdy ktoś kwotę poprawi — drabina cofania daje na to
     drogę nawet po zamknięciu. */
  if (z.kwotaRozjazd) s.push("kwota_nieaktualna");
  /* ROZJAZD ILOŚCI. Liczbę zwróconą liczy biuro przy rozpakowaniu.

     Świeci także na zwrocie zamkniętym: mówi, że wypłata poszła za inną liczbę
     sztuk, niż klient zgłosił — a to jest zdanie, którego szuka się po fakcie,
     przy reklamacji. */
  if (z.rozjazdIlosci) s.push("rozjazd_ilosci");
  return s;
}

/**
 * Propozycja kwoty: suma pozycji.
 *
 * To NIE jest jeszcze „kwota pełna". Koszt dostawy nie przyjeżdża ze
 * zwrotem — Allegro trzyma go przy zamówieniu (`/order/checkout-forms`)
 * i przy inicjowaniu zwrotu płatności (`delivery.value`).
 */
export function sumaPozycji(pozycje: Array<{ cenaGrosze: number; ilosc: number }>): number {
  return pozycje.reduce((s, p) => s + Math.round(p.cenaGrosze * p.ilosc), 0);
}

/**
 * Czy zapisana kwota nadal zgadza się z pozycjami.
 *
 * KWOTA JEST MIGAWKĄ, A POZYCJE ŻYJĄ DALEJ. Synchronizator przy każdym takcie
 * nadpisuje `ilosc` i `cena_grosze` pozycji z Allegro, a zapisanej
 * `kwota_grosze` nie dotyka nic. Bez porównania zwrot poprawiony przez
 * klienta po wycenie wypłaciłby kwotę sprzed poprawki.
 *
 * Liczymy TĄ SAMĄ arytmetyką co `zapiszKwote`: zaznaczone pozycje minus
 * potrącenia, plus zapisany koszt dostawy. Inna dałaby fałszywy alarm przy
 * pierwszej różnicy zaokrąglenia.
 *
 * `w_zwrocie` JEST zaznaczeniem i przeżywa synchronizację, więc pozycja
 * dołożona przez Allegro po wycenie ma tam zero i sumy nie rusza. Tego
 * przypadku ten sygnał NIE łapie — nie da się odróżnić pozycji dołożonej
 * później od świadomie odznaczonej, bo pozycja nie ma daty dopisania.
 */
export function kwotaRozjechana(
  z: { kwota_grosze: unknown; kwota_dostawa_grosze: unknown },
  surowe: Array<{ w_zwrocie: unknown; cena_grosze: unknown; ilosc: unknown;
    ilosc_zwrocona?: unknown; potracenie_grosze: unknown }>,
): boolean {
  if (z.kwota_grosze == null) return false;
  const zPozycji = surowe
    .filter((p) => Number(p.w_zwrocie) === 1)
    .reduce((sum, p) => sum
      + Math.round(Number(p.cena_grosze) * iloscLiczona(p))
      - Number(p.potracenie_grosze ?? 0), 0);
  return zPozycji + Number(z.kwota_dostawa_grosze ?? 0) !== Number(z.kwota_grosze);
}
