import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Eraser, Lock, MessageSquare, Send, Undo2 } from "lucide-react";
import { Przycisk } from "../ui";
import { obrazZeSchowka, PrzyciskZalacznika, ZalacznikiWysylki } from "./ZalacznikiWysylki";
import { KartaSzkicu, PasekSzkicu, PrzyciskSzkicu,
  type PropsSzkicuCopilota } from "./SzkicCopilota";
import type { ZalacznikSzkicu } from "../api/rozmowy";
import { doSprawdzenia, SprawdzPrzedWyslaniem } from "./ProcesCopilota";
import { wersjaWPolu, wersjeSzkicu } from "./wersjeSzkicu";
import { useOkienko } from "./MenuRozmowy";
import { zakresyWNowym } from "./roznica";
import { LustroPoprawki, opisPoprawki } from "./PoprawkaWPolu";
import { klawiszZajety, useSkrotyDzialaja } from "../nawigacja/fokus";

/**
 * Ms od otwarcia rozmowy, przed którymi Ctrl+Enter SPOZA POLA milczy.
 * Po wysyłce ekran przechodzi dalej, a następna rozmowa ma zwykle szkic
 * Copilota w polu — podwójne Ctrl+Enter wysłałoby go bez jednego spojrzenia.
 * Sekunda to mniej, niż trwa przeczytanie pytania, i więcej niż odbicie palca.
 */
export const ZWLOKA_KLAWISZA_MS = 1000;

/**
 * Edytor odpowiedzi (§10.4).
 *
 * DWA TRYBY, DWA POLA, DWA PRZYCISKI — i to jest tu najważniejsza decyzja.
 * §10.4 żąda, żeby przycisk komentarza i przycisk wysyłki do klienta były
 * jednoznacznie rozdzielone; §6.4 dodaje, że komentarz „nie może przypadkiem
 * trafić do klienta", a §25 stawia to wśród kryteriów gotowości.
 *
 * Rozdzielamy najmocniej, jak się da: w trybie komentarza przycisk wysyłki
 * NIE ISTNIEJE W DRZEWIE. Wyłączony przycisk da się kliknąć, gdy tryb zmieni
 * się o ułamek sekundy za późno albo gdy stan się rozjedzie — przycisku,
 * którego nie ma, nie da się kliknąć nigdy.
 *
 * Pola też są osobne. Gdyby oba tryby dzieliły jeden tekst, notatka „klient
 * bywa trudny" zostawałaby w szkicu po przełączeniu z powrotem i czekała na
 * kliknięcie WYŚLIJ.
 *
 * ── OSTATNIA WYPOWIEDŹ W WĄTKU, NIE PAS POD NIM ───────────────────────────
 * Zgłoszenie właściciela ze zrzutem: „za dużo odstępów w środkowej kolumnie,
 * miejsce pracy jest ściśnięte". Dwa pasy o sztywnym podziale odejmowałyby
 * rozmowie każdy piksel edytora.
 *
 * Decyzja właściciela („A + B"), dwie zmiany naraz:
 * A — szkic Copilota stoi W POLU, jako zwykły tekst do poprawiania;
 * B — edytor jest ostatnią wypowiedzią osi, z jednym przewijaniem na całość.
 * Komponent zwraca podpis i dymek z działaniami w środku. Wołający wstawia
 * je na koniec listy wypowiedzi.
 *
 * ── WĄTEK PIERWSZY: PUSTY EDYTOR TO JEDNA LINIJKA ─────────────────────────
 * Decyzja właściciela. Pusty edytor z zakładkami i polem na pięć linii
 * zabierałby wątek, zanim agent napisze choć słowo. Pusty edytor to więc
 * jeden przyklejony rząd z polem i „Wyślij” w środku. Rozwija się
 * sam, gdy jest co pokazać: pierwsza litera, szkic zespołu albo Copilota,
 * notatka, załącznik, cofnięcie wyczyszczenia. Pole jest przez cały czas TYM
 * SAMYM elementem w tym samym rodzicu, więc przy rozwinięciu nie traci
 * fokusu w pół słowa. Notatkę otwiera N z tła strony albo przycisk w rzędzie.
 *
 * ── JEDEN EDYTOR DWÓCH KOLEJEK ───────────────────────────────────────────
 * Decyzja właściciela: reklamacje odpowiadają tym samym edytorem, w tym
 * samym miejscu wątku. Osobny edytor sprawy rozjeżdżałby się z tym przy
 * każdej zmianie. To, co w sprawie
 * Allegro jest naprawdę inne, wchodzi ustawieniem, nie kopią:
 * - notatka z wzmiankami istnieje tylko w skrzynce, więc zakładki, przycisk
 *   „Notatka” i klawisz N żyją tylko przy `onDodajKomentarz`. W sprawach
 *   N znaczy „niczyje” i ten edytor nie ma prawa go przechwycić;
 * - etykieta wysyłki, bo w sprawie odbiorcą bywa doradca Allegro;
 * - sufit znaków (2000 w Centrum Wiadomości, 20 000 w sprawie);
 * - zamknięty czat, przy którym pola nie ma wcale.
 * Ustawienia sprawy trzyma adapter `reklamacje/Edytor.tsx`.
 */
export function Edytor({
  szkic, cudza = false, wlasciciel = null, zapisuje = false, wysyla, onZmiana, onZapisz, onWyslij,
  onWyslijIZakoncz,
  komentarz = "", onKomentarz, onDodajKomentarz, komentuje = false, agenci = [], wzmianki = [], onWzmianki,
  doNotatki, zalaczniki, dodajeZalacznik, bladZalacznika, onDodajZalacznik, onUsunZalacznik, copilot,
  etykietaWyslij = "Wyślij do klienta", limitZnakow = LIMIT_ALLEGRO, etykietaPola = "Szkic odpowiedzi",
  podpowiedz = "Szkic odpowiedzi — współdzielony z zespołem",
  podpowiedzZwinieta = "Odpowiedz klientowi…", blad = "", zamkniete = null,
  podpis = "Twoja odpowiedź · szkic, widzi go zespół",
}: {
  szkic: string;
  /** Rozmowę prowadzi ktoś inny — szkic zapisze tylko on. Tylko skrzynka. */
  cudza?: boolean;
  wlasciciel?: string | null;
  zapisuje?: boolean;
  wysyla: boolean;
  onZmiana: (v: string) => void;
  /** „Zapisz szkic” — tylko tam, gdzie szkic stoi na serwerze (skrzynka). */
  onZapisz?: () => void;
  onWyslij: () => void;
  /** „Wyślij i zakończ" — większość spraw kończy się ostatnią odpowiedzią. */
  onWyslijIZakoncz?: () => void;
  /* Notatka zespołu — cała grupa albo nic. Bez `onDodajKomentarz` nie ma
     zakładek: przełącznik z jedną pozycją niczego nie wybiera. */
  komentarz?: string;
  onKomentarz?: (v: string) => void;
  /** Licznik zmian z ekranu: każda przełącza tryb na notatkę (prośba o przekazanie). */
  doNotatki?: number;
  onDodajKomentarz?: () => void;
  komentuje?: boolean;
  agenci?: Array<{ userId: number; name: string }>;
  wzmianki?: number[];
  onWzmianki?: (v: number[]) => void;
  /* Załączniki — TYLKO w trybie odpowiedzi. Komentarz wewnętrzny
     nigdzie nie wychodzi, więc dołączanie do niego pliku nie miałoby dokąd
     pójść, a przycisk obok notatki sugerowałby, że ma. Bez obsługi pliku
     spinacza nie ma: czego nie da się zrobić, tego nie ma na ekranie. */
  zalaczniki: ZalacznikSzkicu[];
  dodajeZalacznik: boolean;
  bladZalacznika: string;
  onDodajZalacznik?: (plik: File) => void;
  onUsunZalacznik?: (id: number) => void;
  /* Szkic z Copilota — TYLKO w trybie odpowiedzi: propozycja jest
     dla klienta, a w komentarzu nie ma czego układać. Opcjonalny, bo sprawy
     Allegro i testy komentarza nie mają Copilota wcale. */
  copilot?: PropsSzkicuCopilota;
  /** Napis wysyłki. W sprawie „Wyślij odpowiedź”, bo odbiorcą bywa doradca Allegro. */
  etykietaWyslij?: string;
  /** Sufit treści u odbiorcy; powyżej wysyłka jest martwa, także z klawiatury. */
  limitZnakow?: number;
  /** Nazwa pola dla czytnika ekranu. */
  etykietaPola?: string;
  /** Podpowiedź w pustym rozwiniętym polu; dopisek o Enterze edytor dokleja sam. */
  podpowiedz?: string;
  /** Podpowiedź w zwiniętym rzędzie — krótka, bo dzieli rząd z przyciskami. */
  podpowiedzZwinieta?: string;
  /** Zdanie o nieudanej wysyłce, pod polem. */
  blad?: string;
  /** Zdanie, gdy odbiorca nie przyjmie już wiadomości. Pola odpowiedzi wtedy
      nie ma; notatka zespołu, jeśli edytor ją niesie, zostaje. */
  zamkniete?: string | null;
  /** Podpis nad dymkiem: kto pisze i kto zobaczy szkic, przed pierwszym „ · ” pogrubiony. */
  podpis?: string;
}) {
  const [tryb, setTryb] = useState<"odpowiedz" | "komentarz">("odpowiedz");
  const zNotatka = onDodajKomentarz !== undefined;
  const wKomentarzu = zNotatka && tryb === "komentarz";
  /* Ten sam warunek dla przycisku i obu skrótów: pusta treść, sufit znaków,
     cudza rozmowa, trwająca wysyłka i zamknięty czat blokują każdą drogę tak
     samo. Zamknięty czat liczy się osobno, bo szkic sprawy przeżywa w sesji
     przeglądarki, a Ctrl+Enter z tła strony nie patrzy, czy pole istnieje. */
  const zaDlugo = szkic.length > limitZnakow;
  const mozeWyslac = !zamkniete && !cudza && !wysyla && !zaDlugo && szkic.trim() !== "";
  /* Prośba o przekazanie pisze do notatki — edytor ma wtedy
     stać na notatce, żeby agent widział, gdzie leży tekst. Porównanie
     z wartością z montowania, bo ekran montuje edytor od nowa przy każdej
     rozmowie, a stary licznik nie jest nową prośbą. */
  const doNotatkiNaStart = useRef(doNotatki);
  useEffect(() => {
    if (doNotatki !== undefined && doNotatki !== doNotatkiNaStart.current) setTryb("komentarz");
  }, [doNotatki]);

  /* ── KLAWIATURA OD LISTY DO WYSYŁKI ────────────────────────────────────
     Ctrl+Enter wysyłał tylko z pola, a po przejściu do następnej rozmowy
     fokus stoi na tle strony (i tak ma być — pole z autofokusem zabiłoby
     j/k, `zwroty/klawisze.ts`). Każda rozmowa kosztowała więc ruch ręki do
     myszy, nawet gdy szkic w polu był gotowy. Dwa klawisze to zamykają:

     ENTER — do pola, kursor na końcu. Tylko z tła strony albo z wybranego
     wiersza kolejki; na przycisku Enter dalej go naciska.
     CTRL+ENTER (i Ctrl+Shift+Enter) — wysyłka także spoza pola, tym samym
     warunkiem co przycisk. Nie w trybie notatki: tam przycisku wysyłki nie
     ma w drzewie (§10.4) i skrót nie może go udawać.

     Oba klawisze działają spoza pola TYLKO z tła, z wybranego wiersza albo
     z wnętrza edytora. Obok odpowiedzi w sprawie stoją werdykt i prośba
     o zakończenie: Ctrl+Enter z fokusem na ich przycisku wysyłał szkic,
     którego agent w tej chwili nie wysyłał. */
  const pole = useRef<HTMLTextAreaElement>(null);
  const dymek = useRef<HTMLElement>(null);
  const pasek = useRef<HTMLDivElement>(null);
  const poleNotatki = useRef<HTMLTextAreaElement>(null);
  /* Notatka otwarta klawiszem dostaje fokus od razu: N z tła strony ma
     kończyć się w polu, w którym pisze się dalej, nie na przełączniku. */
  const [fokusNotatki, setFokusNotatki] = useState(false);
  useEffect(() => {
    if (fokusNotatki && wKomentarzu) { poleNotatki.current?.focus(); setFokusNotatki(false); }
  }, [fokusNotatki, wKomentarzu]);
  const zamontowany = useRef(Date.now());
  const skrotyDzialaja = useSkrotyDzialaja();
  const klawisz = useRef<(e: KeyboardEvent) => void>(() => {});
  klawisz.current = (e: KeyboardEvent) => {
    /* N — NOTATKA. Pusty edytor chowa przełącznik zakładek, więc
       notatka potrzebuje drogi z klawiatury. N nie jest zajęte w skrzynce.
       W reklamacjach znaczy „niczyje”, a tam notatki w edytorze
       nie ma, więc warunek `zNotatka` oddaje klawisz ekranowi. */
    if ((e.key === "n" || e.key === "N") && zNotatka && !wKomentarzu && !e.ctrlKey && !e.metaKey && !e.altKey
      && !e.isComposing && !klawiszZajety(e.target)) {
      e.preventDefault();
      setTryb("komentarz");
      setFokusNotatki(true);
      return;
    }
    if (e.key !== "Enter" || wKomentarzu || e.altKey || e.isComposing || klawiszZajety(e.target)) return;
    const cel = e.target as HTMLElement | null;
    /* Tylko z WYBRANEGO wiersza: na innym wierszu, do którego agent doszedł
       Tabem, Enter ma go otworzyć, a nie pisać w sprawie, która już stoi. */
    const wiersz = cel?.closest("[data-wiersz-kolejki]");
    const zTla = !cel || cel === document.body || wiersz?.getAttribute("aria-current") === "true";
    const wEdytorze = !!cel && (!!dymek.current?.contains(cel) || !!pasek.current?.contains(cel));
    if (e.ctrlKey || e.metaKey) {
      if (!zTla && !wEdytorze) return;
      e.preventDefault();
      if (Date.now() - zamontowany.current < ZWLOKA_KLAWISZA_MS) return;
      if (mozeWyslac) {
        if (e.shiftKey && onWyslijIZakoncz) onWyslijIZakoncz(); else onWyslij();
      }
      return;
    }
    if (e.shiftKey || cudza || !zTla) return;
    e.preventDefault();
    const el = pole.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => klawisz.current(e);
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);

  /* ── SZKIC W POLU: ZWYKŁY TEKST DO POPRAWIANIA ───────────────────────────
     Szkic wstawia do pola ekran, jako zwykły tekst — powód
     i granice przy `szkicNaStart` w `SzkicCopilota.tsx`. Edytor wie tylko,
     że pole trzyma szkic, i mówi to nad nim. */
  const wPolu = !wKomentarzu && Boolean(copilot?.wPolu) && szkic !== "";
  /* ── POPRAWKA Z DOPYTANIA PODŚWIETLONA W POLU ────────────────────────────
     Powód i technika w `PoprawkaWPolu.tsx`. Podświetlenie trwa, dopóki pole
     jest DOKŁADNIE wersją Copilota. Pierwsza litera agenta czyni tekst jego
     i od tej chwili zielone tło kłamałoby, kto co napisał. */
  const poprawka = wPolu && copilot?.poprawka && copilot.poprawka.po === szkic ? copilot.poprawka : null;
  const miejsca = useMemo(() => poprawka ? zakresyWNowym(poprawka.przed, poprawka.po) : [],
    [poprawka?.przed, poprawka?.po]);
  const podswietlone = miejsca.length > 0;
  const lustro = useRef<HTMLDivElement>(null);
  const idOpisu = useId();
  /* Pole bez `field-sizing` przewija się samo, a lustro nie ma własnego
     przewijania: idzie za polem co do piksela i zwęża się o jego pasek
     przewijania, inaczej zawijałoby szerzej niż pole. */
  const zrownajLustro = () => {
    const el = pole.current;
    const l = lustro.current;
    if (!el || !l) return;
    l.scrollTop = el.scrollTop;
    l.style.right = `${Math.max(0, el.offsetWidth - el.clientWidth)}px`;
  };
  useLayoutEffect(zrownajLustro, [podswietlone, szkic]);
  /* ── „WYCZYŚĆ WSZYSTKO" Z COFNIĘCIEM ───────────────────────────────────
     Druga połowa zgłoszenia: „z opcją wyczyszczenia wszystkiego". Kasowanie
     pięciuset znaków zaznaczaniem to ruch na kilka sekund i łatwy do
     pomylenia. Czyszczenie niczego nie zapisuje, więc do pomyłki potrzebne
     jest cofnięcie — trzymane, dopóki agent nie zacznie pisać od nowa. */
  const [wyczyszczone, setWyczyszczone] = useState<string | null>(null);
  /* ── TARCIE PRZY WYSYŁCE NIETKNIĘTEGO SZKICU ───────────────────────────
     Szkic stoi w polu gotowy do wysłania, więc przyjęcie go bez czytania
     kosztuje jedno kliknięcie. Randomizowane badanie z 2025 (NEJM AI):
     lekarze po dwudziestu godzinach szkolenia z AI wypadali o 18 punktów
     procentowych gorzej, gdy model podsuwał błąd — szkolenie nie chroni.

     Stąd tarcie w interfejsie, ale WĄSKIE: tylko szkic nietknięty i tylko
     z twierdzeniami spoza naszej bazy. Buçinca i in. (CSCW 2021) pokazali,
     że wymuszanie namysłu zmniejsza nadmierne zaufanie, ale ludzie oceniają
     je najgorzej — więc bez okna dialogowego (klikane z przyzwyczajenia,
     Anderson i in., CHI 2015). Przycisk mówi, co się stanie, a twierdzenia
     stoją obok. Porównanie po zwinięciu białych znaków (`zwin`).

     Nietknięta jest KAŻDA wersja Copilota, nie tylko oryginał. Poprawka
     z dopytania to dalej tekst modelu, którego agent nie przeczytał słowo
     po słowie. Twierdzenia bierze się z tej wersji, która stoi w polu. */
  const wersjaPola = !wKomentarzu && copilot
    ? wersjaWPolu(wersjeSzkicu(copilot.szkic, copilot.dopytanie?.wymiany ?? []), szkic) : null;
  const niesprawdzone = wersjaPola ? wersjaPola.twierdzenia.filter(doSprawdzenia) : [];
  const wyczysc = () => { setWyczyszczone(szkic); onZmiana(""); };
  /* Uwagi modelu PRZEŻYWAJĄ przyjęcie — patrz `SprawdzPrzedWyslaniem`. Znikają razem
     z tekstem agenta i przy nieświeżym szkicu, bo wtedy mówią o innym tekście.
     Pole równe wersji z dopytania niesie uwagi tej wersji. */
  const uwagiPoPrzyjeciu = !wKomentarzu && !wPolu && copilot?.szkic && szkic.trim() !== "" && !copilot.nieswiezy
    && (copilot.szkic.ocena === "wstawiony" || copilot.szkic.ocena === "zastapiony")
    ? (wersjaPola ?? copilot.szkic).zastrzezenia : [];

  /* ZWINIĘTY = NIC DO POKAZANIA POZA POLEM. Karta Copilota liczy się tym
     samym warunkiem, którym `KartaSzkicu` decyduje, czy się rysuje. */
  const kartaSzkicu = Boolean(copilot?.szkic && (copilot.szkic.ocena === null
    || (wPolu && copilot.szkic.ocena !== "odrzucony")));
  /* Wgrywany plik, błąd załącznika i błąd wysyłki też rozwijają: jedyne
     miejsce, które je mówi, stoi w rozwiniętym dymku. Zwinięty rząd
     zostawiał po odmowie serwera ciszę. */
  const zwiniety = !wKomentarzu && szkic === "" && !cudza && zalaczniki.length === 0
    && !dodajeZalacznik && !bladZalacznika && !blad
    && wyczyszczone === null && !kartaSzkicu && niesprawdzone.length === 0;

  const przelacz = (id: number) => onWzmianki?.(
    wzmianki.includes(id) ? wzmianki.filter((x) => x !== id) : [...wzmianki, id]);

  /* Ten sam przycisk w zwiniętym rzędzie i przy zamkniętej rozmowie, żeby
     notatka miała jedno miejsce i jeden wygląd, niezależnie od stanu wątku. */
  const przyciskNotatki = zNotatka && <button type="button"
    onClick={() => { setTryb("komentarz"); setFokusNotatki(true); }}
    aria-keyshortcuts="N" aria-label="Notatka wewnętrzna"
    title="Notatka wewnętrzna — zobaczy ją tylko zespół (N)"
    className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
    <MessageSquare size={15} />Notatka
    {/* Znaczek klawisza tylko wtedy, gdy klawisz działa. */}
    {skrotyDzialaja && <kbd aria-hidden="true" className="rounded border border-slate-300 px-1 font-sans text-podpis text-slate-600">N</kbd>}
  </button>;

  /* ZAMKNIĘTEJ ROZMOWY NIE DA SIĘ NAPISAĆ, więc edytora NIE MA — nie jest
     wyłączony, tylko go nie ma w drzewie. Pole, w które wolno pisać, a którego
     nie da się wysłać, jest obietnicą bez pokrycia. Warunek stoi po hakach,
     bo te muszą biec przy każdym rysowaniu.

     Notatka zespołu nie idzie do Allegro, więc zamknięcie jej nie dotyczy.
     W skrzynce zamknięty Problem z zakupem dalej bywa tematem zespołu.
     Zdanie zajmuje więc miejsce pola, a obok stoi „Notatka”, jak w zwiniętym
     rzędzie. Tryb notatki rysuje się zwyczajnie, bez wysyłki w drzewie. */
  if (zamkniete && !wKomentarzu) {
    if (!przyciskNotatki) {
      return <p className="ml-auto w-[86%] max-w-[75ch] rounded-xl rounded-br border border-dashed border-slate-300 px-3.5 py-2 text-xs text-slate-600">
        {zamkniete}</p>;
    }
    return <div className="ml-auto flex w-[86%] max-w-[75ch] items-center gap-2 rounded-xl rounded-br border border-dashed border-slate-300 py-1 pl-3.5 pr-1">
      <p className="min-w-0 flex-1 py-1 text-xs text-slate-600">{zamkniete}</p>
      {przyciskNotatki}
    </div>;
  }

  /* ── DYMEK PO NASZEJ STRONIE, DZIAŁANIA W ŚRODKU ─────────────────────────
     Edytor jest następną naszą wypowiedzią, więc stoi
     dymkiem po prawej, jak nasze odpowiedzi, z tym samym „ogonkiem” w rogu.
     Pełna ramka i błękitna poświata mówią, że to miejsce pisania, a podpis
     nad dymkiem, kto zobaczy szkic. Pasek działań stoi w dymku, pod treścią,
     bo należy do tej jednej wiadomości. Pasek obok pola czytałby się jak
     osobny element ekranu.

     Wysoki szkic wydłuża przewijanie, zamiast ściskać rozmowę: dymek i wątek
     przewijają się razem. Szerokość 86% jak dymki rozmowy, z progiem 75ch,
     bo dłuższy wiersz czyta się gorzej. */
  const [kto, ...reszta] = (wKomentarzu ? "Twoja notatka · zobaczy ją tylko zespół" : podpis).split(" · ");
  /* „Wyczyść wszystko” przy nietkniętym szkicu Copilota robiłoby to samo co
     „Odrzuć szkic” obok. Dwa przyciski o jednym skutku to decyzja, której
     agent nie musi podejmować, więc czyszczenie staje dopiero po zmianie. */
  const nietkniety = wPolu && wersjaPola !== null;
  const narzedzia = !wKomentarzu
    && (Boolean(copilot) || (szkic !== "" && !cudza) || (szkic === "" && wyczyszczone !== null));
  const ramka = wKomentarzu ? "border-amber-300 bg-amber-50 ring-amber-100"
    : wPolu ? "border-violet-300 bg-white ring-violet-50" : "border-blue-300 bg-white ring-blue-50";
  /* Licznik stoi dopiero przy progu, bo dopiero tam zmienia decyzję. Przez
     resztę czasu „206 / 2000” był szóstą rzeczą do przeczytania w dymku.
     Próg rośnie z sufitem, ale najwyżej do 500 znaków przed nim. */
  const blisko = szkic.length >= limitZnakow - Math.min(500, limitZnakow / 5);
  /* OPAKOWANIE STOI ZAWSZE, bo pole nie ma prawa zmienić rodziców przy
     pierwszej literze. Zwinięte przykleja się do dolnej krawędzi. */
  return <div className={zwiniety ? "sticky bottom-2 z-10 ml-auto w-[86%] max-w-[75ch]"
    : "ml-auto flex w-[86%] max-w-[75ch] flex-col gap-1"}>
  <article ref={dymek} aria-label={wKomentarzu ? "Twoja notatka" : "Twoja odpowiedź"}
    className={zwiniety
      /* `focus-within`: pole w rzędzie nie ma własnej ramki, więc fokus
         pokazuje rama rzędu (WCAG 2.4.7). */
      ? "rounded-xl rounded-br border border-blue-300 bg-white py-1.5 pl-3.5 pr-1.5 shadow-lg ring-[3px] ring-blue-50 focus-within:border-blue-600"
      : `flex flex-col rounded-xl rounded-br border ring-[3px] focus-within:border-blue-600 ${ramka}`}>
    {/* ── JEDNA LINIA NAD POLEM ZAMIAST TRZECH ───────────────────────────────
        Właściciel: „musimy ekstremalnie uprościć, dzieje się za dużo”. Nad
        polem stały trzy rzędy: podpis nad dymkiem, przełącznik dwóch zakładek
        i pasek szkicu z „Odrzuć”. Wszystkie mówiły o tym samym polu.

        Teraz jest jeden rząd. Z lewej, czym jest tekst w polu: szkicem
        Copilota albo odpowiedzią agenta, z tym, kto ją widzi. Z prawej
        czynności na całym polu, a na końcu wejście do notatki. Notatka jest
        wyjątkiem, więc zamiast zakładki o równej wadze dostaje cichy przycisk.
        W trybie notatki ten sam rząd prowadzi z powrotem do odpowiedzi. */}
    {!zwiniety && <div className="flex min-h-10 flex-wrap items-center gap-2 px-3.5 pt-2">
      {wPolu && copilot && !wKomentarzu
        ? <div className="min-w-0 flex-1"><PasekSzkicu p={copilot} wPolu miejsca={podswietlone ? miejsca : undefined} /></div>
        : <span className="min-w-0 flex-1 text-xs text-slate-600">
            <b className="font-semibold text-wertis-ink">{kto}</b>{reszta.length > 0 && ` · ${reszta.join(" · ")}`}</span>}
      {/* Copilot w tym samym rzędzie co czyszczenie: `PrzyciskSzkicu` nie
          zajmuje więcej niż jednej linii. */}
      {narzedzia && <div className="flex min-w-0 items-center justify-end gap-2">
        {/* Tylko jako czynność. Zdanie o wyłączonym Copilocie łamało rząd
            na trzy linie, a nic się z nim nie zrobi. */}
        {copilot?.stan?.wlaczony && <PrzyciskSzkicu p={copilot} />}
        {szkic !== "" && !cudza && !nietkniety && <button type="button" onClick={wyczysc}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900">
          <Eraser size={13} />Wyczyść wszystko</button>}
        {szkic === "" && wyczyszczone !== null && <button type="button"
          onClick={() => { onZmiana(wyczyszczone); setWyczyszczone(null); }}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-sky-800 hover:bg-sky-50">
          <Undo2 size={13} />Cofnij wyczyszczenie</button>}
      </div>}
      {zNotatka && (wKomentarzu
        ? <button type="button" onClick={() => setTryb("odpowiedz")}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-slate-700 hover:bg-amber-100">
            <ArrowLeft size={13} />Odpowiedź do klienta</button>
        : przyciskNotatki)}
    </div>}

    {wKomentarzu
      ? <div className="px-3.5 pt-2.5">
          <textarea ref={poleNotatki}
            className="block min-h-[88px] w-full resize-y bg-transparent py-1 text-tresc text-wertis-ink outline-none [field-sizing:content]"
            value={komentarz}
            aria-label="Notatka wewnętrzna — zobaczy ją tylko zespół"
            onChange={(e) => onKomentarz?.(e.target.value)}
            placeholder="Notatka dla zespołu — klient tego nie zobaczy" />
          {agenci.length > 0 && <fieldset className="mt-2">
            <legend className="text-xs font-bold text-slate-600">Wzmianki</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {agenci.map((a) => <label key={a.userId} className="flex items-center gap-1 text-xs">
                <input type="checkbox" checked={wzmianki.includes(a.userId)}
                  onChange={() => przelacz(a.userId)} />
                {a.name}
              </label>)}
            </div>
          </fieldset>}
        </div>
      : <>
          {cudza && <p className="flex items-center gap-2 px-3.5 pt-2.5 text-xs text-slate-500">
            <Lock size={13} />Rozmowę prowadzi {wlasciciel} — szkic zapisze tylko właściciel.</p>}
          {/* ── POLE ROŚNIE Z TREŚCIĄ ────────────────────────────────────────
              Pole stoi w tym samym przewijaniu co rozmowa i niczego jej nie
              odejmuje. `field-sizing: content` rośnie z tekstem od progu
              120 px, bez skryptu mierzącego wysokość. Przeglądarka bez tej
              własności dostaje próg i `resize-y`. Ramki pole nie ma, bo
              ramką jest dymek. */}
          {/* STAŁY RODZIC POLA: zwinięty rząd i rozwinięty dymek różnią się
              klasami, a nie drzewem. Inny rodzic przemontowałby pole
              i zabrał mu fokus przy pierwszej literze. */}
          <div className={zwiniety ? "flex items-center gap-2" : "relative"}>
          {/* Lustro leży POD polem, więc pole ma przezroczyste tło, a fiolet
              szkicu niesie lustro. Odstępy i pismo te same co w polu niżej. */}
          {!zwiniety && podswietlone && <LustroPoprawki ref={lustro} tekst={szkic} miejsca={miejsca}
            className="bg-violet-50 px-3.5 pb-1.5 pt-3 text-tresc" />}
          <textarea ref={pole} className={zwiniety
            /* Stała wysokość jednej linii, bez `field-sizing`: puste pole
               mierzyło się podpowiedzią i zawijało rząd na dwie linie.
               Zwinięte pole jest zawsze puste, bo pierwsza litera je rozwija. */
            ? "h-10 min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-2 text-tresc outline-none"
            : `relative block min-h-[7.5rem] w-full resize-y px-3.5 pb-1.5 pt-3 text-tresc text-wertis-ink outline-none [field-sizing:content] ${
              wPolu && !podswietlone ? "bg-violet-50" : "bg-transparent"}`}
            rows={zwiniety ? 1 : undefined} value={szkic}
            aria-label={etykietaPola} aria-keyshortcuts="Control+Enter"
            aria-describedby={podswietlone ? idOpisu : undefined}
            onScroll={podswietlone ? zrownajLustro : undefined}
            onChange={(e) => { if (e.target.value !== "") setWyczyszczone(null); onZmiana(e.target.value); }}
            /* CTRL+ENTER WYSYŁA. Ten sam warunek co przycisk niżej — skrót
               nie ma prawa ominąć blokady cudzej rozmowy. Sam Enter zostaje
               nową linią, bo odpowiedź ma akapity. */
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
              e.preventDefault();
              /* Ctrl+Shift+Enter — „Wyślij i zakończ”. */
              if (mozeWyslac) {
                if (e.shiftKey && onWyslijIZakoncz) onWyslijIZakoncz(); else onWyslij();
              }
            }}
            /* Obraz ze schowka idzie tą samą drogą co plik ze spinacza i pod
               tą samą blokadą: cudza rozmowa, wysyłka i trwające wgrywanie. */
            onPaste={(e) => {
              if (!onDodajZalacznik) return;
              const plik = obrazZeSchowka(e.clipboardData);
              if (!plik) return;
              e.preventDefault();
              if (!cudza && !wysyla && !dodajeZalacznik) onDodajZalacznik(plik);
            }}
            /* Podpowiedź Entera tylko wtedy, gdy Enter prowadzi do pola —
               w samym polu robi nową linię (dekalog p. 2, `nawigacja/fokus.ts`). */
            placeholder={zwiniety
              /* Klawisz notatki stoi na jej przycisku, nie tu: podpowiedź
                 z oboma klawiszami zawijała się i ucinała przy 1180 px. */
              ? (skrotyDzialaja ? `${podpowiedzZwinieta} (Enter)` : podpowiedzZwinieta)
              : skrotyDzialaja && !cudza ? `${podpowiedz} · Enter, żeby pisać` : podpowiedz} />
          {podswietlone && <p id={idOpisu} className="sr-only">{opisPoprawki(szkic, miejsca)}</p>}
          {zwiniety && <>
            {/* Copilot w rzędzie tylko jako czynność. Zdanie o wyłączonym
                Copilocie zjadłoby rząd, a nic się z nim nie zrobi. */}
            {copilot?.stan?.wlaczony && <PrzyciskSzkicu p={copilot} />}
            {przyciskNotatki}
            {onDodajZalacznik && <PrzyciskZalacznika dodaje={dodajeZalacznik}
              onDodaj={onDodajZalacznik} wylaczone={cudza || wysyla} />}
            {/* Martwa, dopóki pole jest puste. Stoi, żeby było widać, gdzie
                wysyłka będzie, zanim padnie pierwsze słowo. „Wyślij”, nie
                pełna nazwa: rząd dzieli szerokość z polem. Pełna nazwa
                zostaje dla czytnika i zawiera widoczne słowo. */}
            <Przycisk wariant="glowny" disabled aria-label={etykietaWyslij} className="shrink-0 whitespace-nowrap">
              <Send size={16} />Wyślij</Przycisk>
          </>}
          </div>
          {!zwiniety && <div className="flex flex-col px-3.5">
          {/* Błąd wysyłki PRZY POLU, nie w rogu ekranu: tu agent patrzy,
              gdy wysyłka nie wyszła, i tu poprawia treść. */}
          {blad && <p role="alert" className="mt-2 text-xs text-red-700">{blad}</p>}
          {uwagiPoPrzyjeciu.length > 0 && <div className="mt-2"><SprawdzPrzedWyslaniem zastrzezenia={uwagiPoPrzyjeciu} twierdzenia={[]} /></div>}
          {/* Po „Wyczyść wszystko" karta stoi zwinięta: pusty znaczy pusty,
              a szkic wraca jednym kliknięciem „Wstaw do odpowiedzi". */}
          {copilot && <KartaSzkicu p={copilot} wPolu={wPolu} zwinieta={wyczyszczone !== null} />}
          {/* Lista dołożonych plików stoi POD treścią: należy do komponowanej
              wiadomości, a spinacz jedzie w pasku działań.
              W trakcie wysyłki lista i spinacz stoją: serwer bierze pliki
              na początku wysyłki i czyści listę po niej, więc plik dodany
              w tym oknie wgrałby się do Allegro i zniknął bez słowa. */}
          {onUsunZalacznik && <ZalacznikiWysylki lista={zalaczniki} blad={bladZalacznika}
            onUsun={onUsunZalacznik} wylaczone={cudza || wysyla} />}
          </div>}
        </>}

    {!zwiniety && <div ref={pasek} role="group" aria-label={wKomentarzu ? "Działania notatki" : "Działania odpowiedzi"}
      className={`mt-2 flex flex-wrap items-center gap-2 border-t py-2 pl-3.5 pr-2.5 ${
        wKomentarzu ? "border-amber-200" : "border-blue-50"}`}>
      {wKomentarzu
        ? <>
            {/* Notatka nie ma limitu znaków, bo serwer żadnego nie trzyma,
                więc licznik nie miałby progu, przy którym coś znaczy.
                Komentowanie NIE wymaga prowadzenia rozmowy: kolega ma prawo
                dopisać „to ten sam klient co wczoraj” bez przejmowania. */}
            <Przycisk wariant="glowny" disabled={komentuje || !komentarz.trim()}
              title="Widoczna tylko dla zespołu — klient jej nie zobaczy"
              onClick={() => onDodajKomentarz?.()} className="ml-auto whitespace-nowrap">
              <MessageSquare size={16} />{komentuje ? "Zapisuję…" : "Dodaj notatkę"}
            </Przycisk>
          </>
        : <>
            {onDodajZalacznik && <PrzyciskZalacznika dodaje={dodajeZalacznik}
              onDodaj={onDodajZalacznik} wylaczone={cudza || wysyla} />}
            {/* Licznik tylko przy progu, za sufitem mówi, ile skrócić, bo wysyłka
                jest wtedy martwa. Daleko od sufitu był szóstą rzeczą do
                przeczytania w dymku, a niczego nie zmieniał. */}
            {blisko
              ? <span className={`ml-auto whitespace-nowrap text-xs tabular-nums font-semibold ${
                  zaDlugo ? "text-ranga-zle" : "text-ranga-uwaga"}`}>
                  {LICZBA.format(szkic.length)} / {LICZBA.format(limitZnakow)}
                  {zaDlugo ? ` — o ${LICZBA.format(szkic.length - limitZnakow)} za dużo` : ""}</span>
              : <span className="ml-auto" />}
            {/* ── SKRÓT WIDAĆ OBOK, NIE NA PRZYCISKU ───────────────────────
                Rozpoznanie jest tańsze od pamiętania (dekalog, punkt 2), więc
                skrót stoi cichym napisem przed wysyłką. Poniżej `sm` znika, bo
                wąski rząd łamałby się pod wysyłkę. Czytnik dostaje skrót z
                `aria-keyshortcuts`, więc napis jest dla niego ukryty. */}
            <span aria-hidden="true"
              className="hidden whitespace-nowrap text-xs text-slate-600 sm:inline">Ctrl+Enter</span>
            {/* ── JEDNO DZIAŁANIE MA BYĆ NAJGŁOŚNIEJSZE ─────────────────────
                Wysyłka jest jedyną drogą, którą treść wychodzi z WERTIS na
                zewnątrz, i idzie WYŁĄCZNIE na kliknięcie człowieka. Stoi na
                prawym końcu dymka, tam, gdzie kończy się czytanie odpowiedzi. */}
            <Przycisk wariant="glowny" onClick={onWyslij} disabled={!mozeWyslac}
              aria-keyshortcuts="Control+Enter" title="Ctrl+Enter wysyła także spoza pola"
              className="whitespace-nowrap shadow-sm">
              {/* Przy tarciu napis mówi, co się stanie. Lista tego, co sprawdzić,
                  stoi tuż nad paskiem, więc liczba na przycisku powtarzałaby ją. */}
              <Send size={16} />{wysyla ? "Wysyłam…" : niesprawdzone.length ? "Wyślij bez zmian" : etykietaWyslij}
            </Przycisk>
            {/* Strzałka tylko wtedy, gdy ma co pokazać: pusta lista pod
                przyciskiem to obietnica bez pokrycia. */}
            {(onZapisz || onWyslijIZakoncz) && <InneWysylki onZapisz={onZapisz} zapisuje={zapisuje}
              cudza={cudza} onWyslijIZakoncz={onWyslijIZakoncz} mozeWyslac={mozeWyslac} />}
          </>}
    </div>}
  </article>
  </div>;
}

/** Limit treści `NewMessageInThread` w Allegro — ten sam, którego pilnuje serwer (`LIMIT_ZNAKOW`). */
const LIMIT_ALLEGRO = 2000;

/* Licznik po polsku: „20 000”, nie „20000”. Polska norma grupuje dopiero od
   pięciu cyfr, więc sufit skrzynki stoi jako „2000”. */
const LICZBA = new Intl.NumberFormat("pl-PL");

/* ── „▾" OBOK WYSYŁKI ───────────────────────────────────────────────────────
   Najgłośniejsza w pasku jest jedna rzecz — wysyłka. Dwie rzadsze drogi
   stoją pod strzałką, a „Wyślij i zakończ" chodzi z klawiatury Ctrl+Shift+Enter.
   Okienko otwiera się W GÓRĘ, bo dymek edytora stoi na dole osi rozmowy. */
function InneWysylki({ onZapisz, zapisuje, cudza, onWyslijIZakoncz, mozeWyslac }: {
  onZapisz?: () => void; zapisuje: boolean; cudza: boolean;
  onWyslijIZakoncz?: () => void; mozeWyslac: boolean;
}) {
  const { otwarte, setOtwarte, ramka } = useOkienko<HTMLDivElement>();
  return <div ref={ramka} className="relative">
    <button type="button" aria-label="Inne sposoby wysłania" aria-expanded={otwarte}
      title="Wyślij i zakończ · Zapisz szkic" onClick={() => setOtwarte((o) => !o)}
      className="inline-flex h-10 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50">
      <ChevronDown size={17} /></button>
    {otwarte && <div role="group" aria-label="Inne sposoby wysłania"
      className="absolute bottom-full right-0 z-30 mb-2 flex w-64 flex-col gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
      {/* Zakończenie jedzie z wysyłką w tej samej transakcji:
          nieudana wysyłka niczego nie kończy. */}
      {onWyslijIZakoncz && <button type="button" disabled={!mozeWyslac}
        aria-keyshortcuts="Control+Shift+Enter" title="Ctrl+Shift+Enter"
        onClick={() => { setOtwarte(false); onWyslijIZakoncz(); }}
        className="flex items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50">
        Wyślij i zakończ<span className="text-podpis font-normal text-slate-600">Ctrl+Shift+Enter</span></button>}
      {onZapisz && <button type="button" disabled={cudza || zapisuje}
        onClick={() => { setOtwarte(false); onZapisz(); }}
        className="rounded-lg px-3 py-2 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
        {zapisuje ? "Zapisuję…" : "Zapisz szkic"}</button>}
    </div>}
  </div>;
}
