import { STATUSY_KONCOWE } from "./statusy-spraw.js";
import { type RdzenPaczki, sygnalyPaczki } from "./reklamacja-paczka-opis.js";

/* ── Reguły reklamacji ───────────────────────────────────────────────────────
   Kubełek, sygnały, terminy i kwota liczone z faktów. Bez bazy: te same
   reguły czyta kolejka, statystyki i automaty, a test nie potrzebuje wiersza. */

/**
 * Kubełki kolejki reklamacji — jedno pytanie na kubełek (dekalog, punkt 5).
 *
 * `bez_ruchu` doszedł jako czwarty na zgłoszenie właściciela „w kolejce
 * pojawiają mi się stare reklamacje". Kubełek, a NIE ukrycie: sprawa martwa
 * ma zejść z pracy, ale zniknięcie z kolejki musi mieć widoczne uzasadnienie
 * i własny licznik — ta sama reguła co przy zwrotach rozliczonych.
 */
export type Kubelek = "decyzja" | "odpowiedz" | "zamknieta" | "bez_ruchu";

export type Sygnal =
  | "termin"
  | "klient_czeka"
  | "doradca"
  | "czat_zamkniety"
  | "zwrot_wymagany"
  | "status_nieznany"
  /* ── Werdykt z panelu (przyrost trzeci) ──────────────────────────────────
     Trzy sygnały o LOSIE naszego werdyktu, bo `status_allegro` należy do
     Allegro i mówi o nim dopiero po synchronizacji. */
  /** Wysłany, a Allegro jeszcze nie pokazuje `CLAIM_*` — albo los niepewny. */
  | "werdykt_niepotwierdzony"
  /** Allegro odmówiło kodem; wolno spróbować raz jeszcze. */
  | "werdykt_nieudany"
  /** Uznana u nas, a nikt nie powiedział kupującemu, czy odsyłać towar. */
  | "towar_do_decyzji"
  /* ── Paczka od klienta ────────────────────────────────────────────────────
     Reguły w `reklamacja-paczka-opis.ts`; liczone przy odczycie, bez zapisu. */
  /** Uzgodniona ponad pięć dni temu, a klient nie podał numeru. */
  | "paczka_bez_numeru"
  /** Numer jest, przewoźnika nie rozpoznano — wybiera człowiek. */
  | "paczka_bez_przewoznika"
  /** Paczka doszła, a werdykt jeszcze nie wyszedł. */
  | "paczka_doreczona";

/** Losy próby werdyktu — te same cztery, co `reklamacja_outbox.status`. */
export type StatusWerdyktu = "sending" | "sent" | "send_uncertain" | "send_failed";

/** Losy, przy których werdykt UZNAJEMY za wydany: poszedł albo mógł pójść. */
export const WERDYKT_WYDANY: readonly string[] = ["sent", "send_uncertain"];

/**
 * Statusy, które ZNAMY ze specyfikacji (`PostPurchaseIssueStatus`).
 *
 * Wartość spoza tej listy NIE JEST BŁĘDEM: nie wywraca przebiegu i nie znika
 * z ekranu, tylko zapala sygnał. To jest mechanizm weryfikacji listy na żywym
 * koncie, a nie ozdoba — poprzednia implementacja miała go i był dobry.
 */
export const STATUSY_ALLEGRO = [
  "DISPUTE_CLOSED", "DISPUTE_ONGOING", "DISPUTE_UNRESOLVED",
  "CLAIM_SUBMITTED", "CLAIM_ACCEPTED", "CLAIM_REJECTED",
] as const;

/**
 * Statusy, które POTWIERDZAJĄ nasz werdykt — węższe niż końcowe i to jest
 * świadome.
 *
 * `werdykt_niepotwierdzony` pyta „czy Allegro przyjęło TO, co wysłaliśmy".
 * `DISPUTE_CLOSED` nie odpowiada na to pytanie: mówi, że spór zamknięto,
 * a nie że uznano albo odrzucono reklamację. Jedna stała na oba znaczenia
 * gasiłaby sygnał bez pokrycia — czyli kłamała na ekranie.
 */
const POTWIERDZAJA_WERDYKT: readonly string[] = ["CLAIM_ACCEPTED", "CLAIM_REJECTED"];

/**
 * Werdykt po polsku — zdanie pisze SERWER, panel nie tłumaczy kodów. Kod
 * spoza mapy wraca goły (`werdyktNazwa` = kod), a nie znika: kolumna ma
 * `CHECK` z jedenastoma wartościami, więc to gałąź na nowy schemat Allegro.
 */
export const NAZWA_WERDYKTU: Record<string, string> = {
  ACCEPTED_REPAIR: "Uznana — naprawa",
  ACCEPTED_REFUND: "Uznana — zwrot pieniędzy",
  ACCEPTED_EXCHANGE: "Uznana — wymiana",
  ACCEPTED_PARTIAL_REFUND: "Uznana — częściowy zwrot pieniędzy",
  REJECTED_ADDITIONAL_REQUIREMENTS_NOT_COMPLETED: "Odrzucona — kupujący nie spełnił dodatkowych wymagań",
  REJECTED_PRODUCT_NOT_RETURNED: "Odrzucona — towar nie wrócił",
  REJECTED_PRODUCT_DAMAGED_BY_USER: "Odrzucona — uszkodzenie z winy użytkownika",
  REJECTED_PRODUCT_CONFORMS_TO_CONTRACT: "Odrzucona — towar zgodny z umową",
  REJECTED_MINOR_DEFECT: "Odrzucona — wada nieistotna",
  REJECTED_OTHER: "Odrzucona — inny powód",
  REJECTED_CLAIM_WITHDRAWN_BY_BUYER: "Odrzucona — kupujący wycofał reklamację",
};

/** Statusy ostatniej wiadomości, przy których ruch należy do nas. */
const CZEKA_NA_NAS = ["NEW", "BUYER_REPLIED"];

/** Ile dni przed terminem decyzji wiersz zapala się na czerwono. */
const PROG_TERMINU_DNI = 3;

/**
 * Ile dni PO terminie sprawa przestaje być pracą, a staje się archiwum.
 *
 * TRZYDZIEŚCI, i ta liczba ma być hojna. Termin decyzji minął, więc zegar
 * i tak już nic nie mierzy; jedyne, co ta liczba chroni, to sprawa, którą
 * biuro właśnie prowadzi mimo spóźnienia. Miesiąc wystarczy każdemu urlopowi.
 */
const PROG_BEZ_RUCHU_DNI = 30;

/**
 * Po ilu dniach milczenia „klient czeka" przestaje być prawdą.
 *
 * Zgłoszenie właściciela: „widzę sporo reklamacji, które w naszej aplikacji
 * pokazuje, że klient czeka, a w Allegro są już dawno rozwiązane".
 *
 * DLACZEGO ZEGAR, A NIE TREŚĆ. „Ok. Pozdrawiam." nie wymaga niczego, a „ale
 * przysłaliście znowu nie ten" wymaga wszystkiego — i z pola
 * `chat.lastMessage.status` nie da się ich odróżnić, bo oba są
 * `BUYER_REPLIED`. Odróżnia je za to CZAS: nikt nie czeka dwóch tygodni na
 * odpowiedź, której potrzebuje. Rozstrzygnięta sprawa sprzed dwóch tygodni to
 * grzeczność bez odpowiedzi, nie dług biura.
 *
 * CZTERNAŚCIE, nie trzydzieści jak przy `bezRuchu`. Tamten próg chroni sprawę
 * NIEROZSTRZYGNIĘTĄ, czyli taką, w której naprawdę zostało coś do zrobienia,
 * i dlatego ma być hojny. Tutaj werdykt już zapadł, więc jedyne, co próg
 * chroni, to dopisek kupującego PO decyzji — a na taki odpisuje się w dni,
 * nie w miesiące.
 *
 * SPRAWA NIE ZNIKA, tylko schodzi do ROZSTRZYGNIĘTYCH, a sygnał
 * `klient_czeka` zostaje przy wierszu niezależnie od kubełka (patrz
 * `sygnaly`). Biuro przeglądające tamten kubełek dalej widzi flagę — zmienia
 * się to, czy sprawa liczy się do pracy na dziś.
 */
const PROG_ODPOWIEDZI_DNI = 14;

export const DZIEN_MS = 86_400_000;

/**
 * Dni do terminu decyzji — czysta arytmetyka, osobno od bazy.
 *
 * Ujemna liczba znaczy „po terminie". `null` na wejściu daje `null` na
 * wyjściu, bo brak terminu to brak liczby — a zero kłamałoby, że decyzja
 * przypada dziś.
 */
export function dniDoTerminu(termin: string | null, teraz = Date.now()): number | null {
  if (!termin) return null;
  const t = Date.parse(termin);
  if (!Number.isFinite(t)) return null;
  return Math.floor((t - teraz) / DZIEN_MS);
}

/**
 * Kubełek reklamacji — jedno pytanie na kubełek (dekalog, punkt 5).
 *
 * DO DECYZJI trzyma WSZYSTKO, co czeka na uznanie albo odrzucenie, także te
 * sprawy, w których klient właśnie coś dopisał. Obowiązek wobec terminu jest
 * jeden i to on rządzi kolejnością pracy; „klient czeka" jest przy takim
 * wierszu SYGNAŁEM, a nie osobną kolejką. Przeniesienie go do DO ODPOWIEDZI
 * zaniżyłoby licznik spraw z zegarem — czyli jedyną liczbę, dla której ten
 * ekran powstał.
 */
/**
 * Czy sprawa jest rozstrzygnięta — przez Allegro ALBO przez nas.
 *
 * Werdykt człowieka z panelu przebija wyliczenie ze statusu: po „WYŚLIJ
 * WERDYKT" sprawa ma zniknąć z DO DECYZJI od razu, a nie za takt
 * synchronizacji — inaczej dwie osoby przy dwóch biurkach widziałyby ją
 * jako otwartą jeszcze przez minutę. `send_uncertain` liczy się jak wydany:
 * żądanie mogło dojść, a drugiego strzału i tak nie oddamy.
 */
export const rozstrzygnieta = (w: {
  statusAllegro: string | null; werdyktStatus?: StatusWerdyktu | null;
}): boolean =>
  (STATUSY_KONCOWE as readonly string[]).includes(w.statusAllegro ?? "")
  || WERDYKT_WYDANY.includes(w.werdyktStatus ?? "");

/**
 * Sprawa BEZ RUCHU — nierozstrzygnięta, a zrobić się w niej nie da nic.
 *
 * KONIUNKCJA I OBIE CZĘŚCI SĄ POTRZEBNE. `chatActive: false` znaczy, że
 * Allegro nie przyjmie już wiadomości w tej sprawie (schemat: „Sending of new
 * messages for this issue is inactive"), więc rozmowy nie ma jak prowadzić.
 * Sam ten fakt nie wystarcza: sprawa z zamkniętym czatem i świeżym terminem
 * nadal czeka na WERDYKT, a werdykt nie jest wiadomością. Dopiero termin
 * przeterminowany o miesiąc mówi, że i tego nikt nie wyda.
 *
 * SPRAWA Z ŻYWYM CZATEM ZOSTAJE W DO DECYZJI NIEZALEŻNIE OD WIEKU. Da się
 * w niej odpisać, więc jest pracą — a kubełek, który chowa pracę, jest gorszy
 * od kolejki, która pokazuje za dużo.
 *
 * `decyzja_do IS NULL` liczy się jak termin miniony: przy reklamacji brak
 * terminu znaczy „Allegro go nie podało" (schemat dopuszcza `null` i mówi
 * wprost „Null for disputes"), a nie „termin jest odległy". Sprawa bez zegara
 * i bez czatu nie ma czym wrócić do pracy.
 */
const bezRuchu = (w: { czatAktywny: boolean; dniDoTerminu: number | null }): boolean =>
  !w.czatAktywny && (w.dniDoTerminu === null || w.dniDoTerminu < -PROG_BEZ_RUCHU_DNI);

/**
 * Ile dni milczy ostatnia wiadomość. `null` = nie wiadomo, czyli nie mierzymy.
 *
 * Brak daty czytamy jak świeżość, nie jak starość: sprawa bez znacznika czasu
 * ma zostać w kolejce roboczej, bo wycięcie jej stamtąd na podstawie braku
 * wiedzy byłoby schowaniem pracy.
 */
export function dniMilczenia(ostatniaAt: string | null, teraz = Date.now()): number | null {
  if (!ostatniaAt) return null;
  const t = Date.parse(ostatniaAt);
  if (!Number.isFinite(t)) return null;
  return Math.floor((teraz - t) / DZIEN_MS);
}

/**
 * Ile dni od zakupu. `null` = nie wiadomo, czyli nie mierzymy.
 *
 * ODWROTNY KIERUNEK NIŻ `dniDoTerminu` i dlatego OSOBNA funkcja, a nie ta sama
 * ze znakiem minus: tamta liczy, ile czasu ZOSTAŁO, ta — ile MINĘŁO. Jedna
 * funkcja na oba znaczenia kazałaby czytać liczbę ujemną raz jako „po
 * terminie", raz jako „kupione w przyszłości".
 *
 * Data z przyszłości daje zero, nie liczbę ujemną: zegar sprzedawcy bywa
 * przestawiony o kilka godzin, a „kupione −1 dnia temu" nie znaczy nic.
 */
export function dniOdZakupu(kupionoAt: string | null, teraz = Date.now()): number | null {
  if (!kupionoAt) return null;
  const t = Date.parse(kupionoAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((teraz - t) / DZIEN_MS));
}

/**
 * Czy „klient czeka" jest JESZCZE PRAWDĄ.
 *
 * JEDEN PREDYKAT, DWÓCH WOŁAJĄCYCH — kubełek i plakietka. Gdyby reguła stała
 * w dwóch miejscach, poprawka jednego zostawiłaby drugie kłamiące dalej.
 *
 * SPRAWA NIEROZSTRZYGNIĘTA CZEKA ZAWSZE, bez względu na wiek: obok niej stoi
 * termin decyzji, który i tak rządzi kolejnością pracy, a dopisek kupującego
 * jest wtedy częścią sprawy do rozstrzygnięcia, nie grzecznością po niej.
 */
export function klientCzeka(w: {
  statusAllegro: string | null;
  ostatniaWiadomoscStatus: string | null;
  ostatniaWiadomoscAt?: string | null;
  werdyktStatus?: StatusWerdyktu | null;
}, teraz = Date.now()): boolean {
  if (!CZEKA_NA_NAS.includes(w.ostatniaWiadomoscStatus ?? "")) return false;
  if (!rozstrzygnieta(w)) return true;
  const milczy = dniMilczenia(w.ostatniaWiadomoscAt ?? null, teraz);
  return milczy === null || milczy <= PROG_ODPOWIEDZI_DNI;
}

export function kubelek(w: {
  statusAllegro: string | null;
  ostatniaWiadomoscStatus: string | null;
  ostatniaWiadomoscAt?: string | null;
  czatAktywny: boolean;
  dniDoTerminu: number | null;
  werdyktStatus?: StatusWerdyktu | null;
}, teraz = Date.now()): Kubelek {
  if (!rozstrzygnieta(w)) return bezRuchu(w) ? "bez_ruchu" : "decyzja";
  /* Rozstrzygnięta, ale rozmowa trwa i ostatnie słowo było klienta. Werdykt
     zapadł, a człowiek po drugiej stronie nadal czeka na zdanie —
     DOPÓKI to czekanie jest prawdziwe, patrz `PROG_ODPOWIEDZI_DNI`. */
  if (w.czatAktywny && klientCzeka(w, teraz)) return "odpowiedz";
  return "zamknieta";
}

export function sygnaly(w: {
  statusAllegro: string | null;
  dniDoTerminu: number | null;
  ostatniaWiadomoscStatus: string | null;
  ostatniaWiadomoscAt?: string | null;
  czatAktywny: boolean;
  zwrotWymagany: boolean | null;
  werdykt?: string | null;
  werdyktStatus?: StatusWerdyktu | null;
  zwrotTowaru?: string | null;
  paczka?: RdzenPaczki | null;
}, teraz = Date.now()): Sygnal[] {
  const s: Sygnal[] = [];
  const otwarta = !rozstrzygnieta(w);
  if (otwarta && w.dniDoTerminu !== null && w.dniDoTerminu <= PROG_TERMINU_DNI) s.push("termin");
  /* Los naszego werdyktu. „Niepotwierdzony" trwa, dopóki `status_allegro`
     nie pokaże gałęzi końcowej — potwierdza synchronizacja, nie my. */
  const wydany = WERDYKT_WYDANY.includes(w.werdyktStatus ?? "");
  if (wydany && !POTWIERDZAJA_WERDYKT.includes(w.statusAllegro ?? "")) s.push("werdykt_niepotwierdzony");
  if (w.werdyktStatus === "send_failed") s.push("werdykt_nieudany");
  /* Uznana u nas, a stanowisko o towarze nie wyszło ani od nas, ani — sądząc
     po `returnRequired` — z Centrum Sprzedaży. Sygnał, nie kubełek: to jest
     drugi krok tej samej sprawy, a nie osobna kolejka. */
  if (wydany && (w.werdykt ?? "").startsWith("ACCEPTED") && !w.zwrotTowaru && w.zwrotWymagany === null) {
    s.push("towar_do_decyzji");
  }
  /* Ta sama reguła, co przy kubełku: po dwóch tygodniach milczenia w sprawie
     ROZSTRZYGNIĘTEJ plakietka kłamałaby tak samo jak kolejka. */
  if (klientCzeka(w, teraz)) s.push("klient_czeka");
  /* Doradca Allegro odpisał w 61 sprawach na 100 w sondzie — to jest przypadek
     typowy, nie brzegowy, i zmienia ton odpowiedzi: w rozmowie jest trzecia
     strona, która czyta wszystko. */
  if (w.ostatniaWiadomoscStatus === "ALLEGRO_ADVISOR_REPLIED") s.push("doradca");
  if (!w.czatAktywny) s.push("czat_zamkniety");
  if (w.zwrotWymagany === true) s.push("zwrot_wymagany");
  if (w.statusAllegro && !(STATUSY_ALLEGRO as readonly string[]).includes(w.statusAllegro)) {
    s.push("status_nieznany");
  }
  s.push(...sygnalyPaczki(w.paczka ?? null, !otwarta, teraz));
  return s;
}

/**
 * Kwota w grze — czysta funkcja, osobno od bazy.
 *
 * KOLEJNOŚĆ JEST TREŚCIĄ. Kwota, o którą prosi klient, wygrywa, bo o nią
 * toczy się spór. Bez niej liczy paragon: cena za sztukę razy liczba sztuk
 * w sprawie. Bez liczby sztuk paragon wystarcza tylko wtedy, gdy klient
 * kupił jedną — przy trzech sztukach „jedna" byłaby zgadywaniem, a „trzy"
 * przesadą. Ta sama odmowa zgadywania stoi w `sufitKwoty`.
 *
 * Zero w żądaniu czytamy jak brak żądania: Allegro nie prosi o zwrot zera.
 */
export function kwotaSprawy(w: {
  oczekiwanaKwotaGrosze: number | null;
  cenaParagonuGrosze: number | null;
  ilosc: number | null;
  iloscParagonu: number | null;
}): { grosze: number | null; zrodlo: "zadanie" | "paragon" | null } {
  if (w.oczekiwanaKwotaGrosze != null && w.oczekiwanaKwotaGrosze > 0) {
    return { grosze: w.oczekiwanaKwotaGrosze, zrodlo: "zadanie" };
  }
  const cena = w.cenaParagonuGrosze;
  if (cena == null || !Number.isFinite(cena)) return { grosze: null, zrodlo: null };
  if (w.ilosc != null && w.ilosc > 0) return { grosze: Math.round(cena * w.ilosc), zrodlo: "paragon" };
  if (w.iloscParagonu === 1) return { grosze: cena, zrodlo: "paragon" };
  return { grosze: null, zrodlo: null };
}

/**
 * Ile pełnych dni minęło od zakupu do zgłoszenia. `null` = nie mierzymy.
 *
 * `otwarto_at` to `openedDate`, czyli otwarcie ALBO ponowne otwarcie sprawy,
 * więc przy sprawie wznowionej liczba wychodzi zawyżona. Lepszej daty Allegro
 * nie daje, a zawyżenie działa na korzyść ostrożności: dłuższy czas używania
 * nie podsuwa uznania. Wynik ujemny znaczy złe dane, nie liczbę.
 */
export function dniZakupuDoZgloszenia(
  kupionoAt: string | null, otwartoAt: string | null,
): number | null {
  if (!kupionoAt || !otwartoAt) return null;
  const k = Date.parse(kupionoAt);
  const o = Date.parse(otwartoAt);
  if (!Number.isFinite(k) || !Number.isFinite(o) || o < k) return null;
  return Math.floor((o - k) / DZIEN_MS);
}

/** Po terminie decyzji: termin znany i już minął. Brak terminu to nie „po". */
export const poTerminieDni = (dni: number | null): boolean => dni !== null && dni < 0;
