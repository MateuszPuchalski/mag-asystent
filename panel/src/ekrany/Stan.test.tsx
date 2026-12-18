import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stan } from "./Stan";
import { NAZWA_ROZJAZDU, csvRozjazdow } from "../stan/Rekoncyliacja";
import { zdanieResyncu } from "../stan/Serwer";
import reconcileZrodlo from "../../../server/src/services/reconcile.ts?raw";

/* ── STAN SYSTEMU w panelu ──────────────────────────────────────────────
   Gwarancje (w nawiasach numery testów serwera, z których przyszły):

   1. ZERO ZAPISU PRZY PATRZENIU — i rekoncyliacja nie biegnie przy otwarciu.
   2. PONÓW bez pytania, ANULUJ za potwierdzeniem, oba bez ciała (974).
   3. Decyzja o kolizji idzie z rodzajem i notatką.
   4. PAROWANIE ALLEGRO: jedna pętla, rytm serwera, `brak` kończy, PRZERWIJ
      nie wysyła nic (953, 999).
   5. Arkusz lokalizacji stoi wyłącznie u administratora.
   6. Nazwy WSZYSTKICH rodzajów rozjazdu z unii serwera.
   7. `?karta=` przewija do karty.
   8. Rzadkie karty zwinięte do nagłówka; `?karta=` i błąd testu
      na żywo otwierają je same. Każdy fakt stoi w jednym miejscu. */

let wyslane: string[] = [];
let odczyty: string[] = [];
let rola = "admin";
let parowanie: Array<{ stan: string; nastepnyPollMs?: number }> = [];
let sondaBlad = true;
/* Odpowiedź `allegro/status`. Domyślnie kształt starszego serwera, bez
   `problemyZakupu` — ekran ma go czytać jak `null`. */
const ALLEGRO_NIEPOLACZONE = { stan: "niepolaczone", srodowisko: "produkcja", wygasa: null };
let allegro: Record<string, unknown> = ALLEGRO_NIEPOLACZONE;

const KOLEJKA = { summary: { pending: 1, error: 1, done: 3 }, items: [
  { id: 7, time: "12:00", status: "pending", label: "Lokalizacja RP-4120", detail: "P-01-3 → P-02-1", errMsg: null },
  { id: 9, time: "11:40", status: "error", label: "MM kosza K-010", detail: "ZWR", errMsg: "brak stanu" },
  { id: 11, time: "11:20", status: "done", label: "Lokalizacja RP-9", detail: "A01-01-01", errMsg: null },
] };

beforeEach(() => {
  wyslane = []; odczyty = []; rola = "admin"; parowanie = []; sondaBlad = true; allegro = ALLEGRO_NIEPOLACZONE;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const metoda = init?.method ?? "GET";
    const odp = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
    if (metoda !== "GET") {
      wyslane.push(`${metoda} ${url}${init?.body !== undefined ? ` ${init.body}` : ""}`);
      if (url === "/api/biuro/allegro/parowanie") return odp({ userCode: "ABCD-EFGH", link: "https://allegro.pl/skojarz" });
      if (url === "/api/biuro/lokalizacje/arkusz") return odp({ wierszy: 1, doZmiany: [], bezZmian: 1, nieznane: [], odrzucone: [], wKolejce: 0, zakolejkowano: null });
      return odp({ ok: true });
    }
    odczyty.push(url);
    if (url === "/api/queue") return odp(KOLEJKA);
    if (url === "/api/ean-conflicts") return odp({ conflicts: [{ ean: "5901234567890", hits: 3, autoResolved: 0,
      twIds: [11, 12], lastSeen: "2026-09-22T12:00:00.000Z", rozstrzygniecie: null, trafienPoDecyzji: 0 }] });
    if (url.startsWith("/api/biuro/wymiana")) return odp({ wiersze: [] });
    if (url === "/api/biuro/alarm-wymiany") return odp({ dni: 30, minSpraw: 5, spoznionychRazem: 0, kanaly: [] });
    if (url === "/api/biuro/allegro/status") return odp(allegro);
    if (url === "/api/biuro/allegro/parowanie") return odp(parowanie.shift() ?? { stan: "czekam", nastepnyPollMs: 5000 });
    if (url === "/api/reconcile") return odp({ at: "2026-09-23T06:00:00.000Z", sprawdzono: { kartotek: 10, zadan: 4 },
      rozjazdy: [{ rodzaj: "zwrot_rozliczony_bez_korekty", klucz: "ZW-501", opis: "brak korekty", odKiedy: null }] });
    if (url === "/api/health") return odp({ wersja: "0.0.0", mode: "seeded", worker: { zyje: true, mode: "x", widziany: null },
      kopie: { nocna: "2026-09-24T00:30:00.000Z", przedAktualizacja: null, rekoncyliacja: null },
      allegroInbox: { status: "current", alarm: false, ostatniaProba: null, ostatniaUdanaSynchronizacja: null,
        kodOstatniegoBledu: null, tekstOstatniegoBledu: null, liczbaBledow: 0, watkiZBledem: 0, opoznienieMs: null,
        nastepnaProba: null, interwalMs: 60000 },
      obsluga: { rozmowyOczekujace: 0, zadaniaTerenowe: 0, najstarszeZadanieMs: null, kolejkaWysylek: "pusta", wysylkiDoSprawdzenia: 0 } });
    if (url === "/api/kolektory") return odp({ kolektory: [] });
    if (url === "/api/liczenie/regaly") return odp({ regaly: [] });
    if (url === "/api/liczenie/usuniete-adresy") return odp({ adresy: [] });
    if (url === "/api/liczenie/roznice") return odp({ roznice: [], podsumowanie: { wCyklu: 40, policzone30d: 12, zgodne30d: 11 } });
    if (url === "/api/biuro/sonda-rzeczywistosci") return odp({ przebieg: "2026-09-24T06:00:00.000Z", kroki: [
      { krok: "watki", wynik: "ok", szczegol: "20 wątków na pierwszej stronie", ms: 310 },
      { krok: "zdjecie_rozmowy", wynik: sondaBlad ? "blad" : "ok", szczegol: "1 z 1 zdjęć nie pobrało się: 403", ms: 820 },
      { krok: "zdjecia_copilota", wynik: "pominiety", szczegol: null, ms: 1 }] });
    if (url === "/api/auth/me") return odp({ user: { userId: 1, name: "Anna", role: rola } });
    throw new Error(`nieoczekiwany adres w teście: ${url}`);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function pokaz(adres = "/obsluga/stan") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[adres]}><Stan /></MemoryRouter></QueryClientProvider>);
}

/* Zwinięta karta: nagłówek z przyciskiem, który niesie `aria-expanded`. */
const rozwin = (tytul: string) => screen.getByRole("button", { name: tytul });
/* Kafelek tablicy: nazwa obszaru, spacja i jego stan jednym zdaniem. */
const kafelek = (nazwa: string) => screen.getByRole("button", { name: new RegExp(`^${nazwa} `) });

const kartaKolejki = () => screen.getByRole("heading", { name: "Zapisy do Subiekta" }).closest(".card") as HTMLElement;

describe("Stan systemu w panelu", () => {
  it("otwarcie to same odczyty — i rekoncyliacja NIE biegnie sama", async () => {
    pokaz();
    await screen.findByText("MM kosza K-010");
    await screen.findByText("5901234567890");
    expect(wyslane).toEqual([]);
    expect(odczyty).not.toContain("/api/reconcile");
  });

  it("PONÓW bez pytania i bez ciała; ANULUJ dopiero po potwierdzeniu", async () => {
    pokaz();
    await screen.findByText("MM kosza K-010");
    await userEvent.click(within(kartaKolejki()).getByRole("button", { name: /Ponów/ }));
    await waitFor(() => expect(wyslane).toEqual(["POST /api/queue/9/retry"]));
    await userEvent.click(within(kartaKolejki()).getByRole("button", { name: "Anuluj" }));
    /* Pierwszy klik tylko pyta — zapisu jeszcze nie ma. */
    expect(wyslane).toEqual(["POST /api/queue/9/retry"]);
    await userEvent.click(within(kartaKolejki()).getByRole("button", { name: "Anuluj zadanie" }));
    await waitFor(() => expect(wyslane).toEqual(["POST /api/queue/9/retry", "POST /api/queue/7/cancel"]));
  });

  it("decyzja o kolizji idzie z rodzajem i notatką", async () => {
    pokaz();
    await screen.findByText("5901234567890");
    await userEvent.click(screen.getByRole("button", { name: "Dopuszczone" }));
    await userEvent.type(screen.getByLabelText("Notatka do decyzji"), "dwa rozmiary");
    await userEvent.click(screen.getByRole("button", { name: "Zapisz dopuszczone" }));
    await waitFor(() => expect(wyslane).toEqual([
      `POST /api/ean-conflicts/5901234567890/rozstrzygnij ${JSON.stringify({ rodzaj: "dopuszczone", notatka: "dwa rozmiary" })}`]));
  });

  /* Test na żywym Allegro: otwarcie karty CZYTA ostatni przebieg,
     nowy biegnie wyłącznie na kliknięcie — POST bez ciała. */
  it("test na żywo: wynik ostatniego przebiegu, a nowy tylko na kliknięcie", async () => {
    pokaz();
    await screen.findByText("Test na żywym Allegro");
    /* Karta jest zwinięta, ale krok „nie działa" otwiera ją sama —
       awaria ma być widać bez szukania. */
    expect(await screen.findByText("nie działa")).toBeInTheDocument();
    expect(rozwin("Test na żywym Allegro")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("zdjęcie z rozmowy")).toBeInTheDocument();
    expect(screen.getByText("pominięty")).toBeInTheDocument();
    expect(wyslane.filter((w) => w.includes("sonda"))).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: /Przetestuj teraz/ }));
    await waitFor(() => expect(wyslane).toContain("POST /api/biuro/sonda-rzeczywistosci"));
  });

  it("zdrowe i rzadkie obszary stoją kafelkiem, a klik otwiera kartę bez zapisu", async () => {
    /* Rzadkie karty nie stoją nawet zwinięte — ich nagłówkiem jest kafelek.
       Otwarcie karty to dalej samo patrzenie. */
    sondaBlad = false;
    pokaz();
    await screen.findByText("MM kosza K-010");
    for (const tytul of ["Masowa zmiana lokalizacji", "Rekoncyliacja", "Test na żywym Allegro"]) {
      expect(screen.queryByRole("heading", { name: tytul })).toBeNull();
      expect(kafelek(tytul)).toHaveAttribute("aria-expanded", "false");
    }
    await userEvent.click(kafelek("Rekoncyliacja"));
    expect(kafelek("Rekoncyliacja")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /Sprawdź teraz/ })).toBeInTheDocument();
    /* Rozwinięcie to też patrzenie: bez zapisu i bez przebiegu rekoncyliacji.
       Liczenie cykliczne ma własną zakładkę, więc karta go nie czyta. */
    expect(await screen.findByText(/Nie sprawdzano w tym otwarciu ekranu/)).toBeInTheDocument();
    expect(odczyty).not.toContain("/api/liczenie/roznice");
    expect(wyslane).toEqual([]);
    expect(odczyty).not.toContain("/api/reconcile");
  });

  it("na wejściu otwarte są wyłącznie karty obszarów, które czegoś chcą", async () => {
    /* W danych testu: zadanie w błędzie, nierozstrzygnięta kolizja, konto
       niepołączone i krok testu na żywo „nie działa". Reszta jest zdrowa. */
    pokaz();
    await screen.findByText("MM kosza K-010");
    await screen.findByText("5901234567890");
    for (const tytul of ["Zapisy do Subiekta", "Kody kreskowe", "Konto Allegro", "Test na żywym Allegro"]) {
      expect(await screen.findByRole("heading", { name: tytul })).toBeInTheDocument();
    }
    for (const tytul of ["Serwer", "Stan integracji", "Zgubiony kolektor", "Ile trwa wymiana z halą"]) {
      expect(screen.queryByRole("heading", { name: tytul })).toBeNull();
    }
    expect(kafelek("Kody kreskowe")).toHaveTextContent("1 do decyzji");
    expect(kafelek("Zapisy do Subiekta")).toHaveTextContent("1 w błędzie");
  });

  it("kafelek zamyka i otwiera kartę także obszaru do uwagi", async () => {
    pokaz();
    await screen.findByText("5901234567890");
    await userEvent.click(kafelek("Kody kreskowe"));
    expect(screen.queryByRole("heading", { name: "Kody kreskowe" })).toBeNull();
    await userEvent.click(kafelek("Kody kreskowe"));
    expect(await screen.findByText("5901234567890")).toBeInTheDocument();
    expect(wyslane).toEqual([]);
  });

  it("kolejka chowa „zapisane” pod przyciskiem — ruchu wymagają błąd i oczekujące", async () => {
    pokaz();
    await screen.findByText("MM kosza K-010");
    expect(screen.queryByText("Lokalizacja RP-9")).toBeNull();
    await userEvent.click(within(kartaKolejki()).getByRole("button", { name: "Pokaż zapisane (1)" }));
    expect(screen.getByText("Lokalizacja RP-9")).toBeInTheDocument();
    expect(wyslane).toEqual([]);
  });

  it("?karta= otwiera kartę obszaru — DO DECYZJI nie prowadzi do samego kafelka", async () => {
    /* Sonda bez błędu jest zdrowa i stoi samym kafelkiem; wiersz DO DECYZJI
       o teście na żywo (`?karta=sonda`) ma zastać jej kartę otwartą. */
    sondaBlad = false;
    pokaz("/obsluga/stan?karta=sonda");
    expect(await screen.findByRole("button", { name: /Przetestuj teraz/ })).toBeInTheDocument();
    expect(rozwin("Test na żywym Allegro")).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("heading", { name: "Rekoncyliacja" })).toBeNull();
    const skok = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(skok).toHaveBeenCalled());
    expect(new Set(skok.mock.contexts.map((c) => (c as HTMLElement).id))).toEqual(new Set(["karta-sonda"]));
  });

  it("rekoncyliacja biegnie na żądanie i nazywa rodzaj słowem, nie kluczem", async () => {
    pokaz("/obsluga/stan?karta=rekoncyliacja");
    await userEvent.click(await screen.findByRole("button", { name: /Sprawdź teraz/ }));
    expect(await screen.findByText("zwrot rozliczony bez korekty")).toBeInTheDocument();
    expect(screen.queryByText("zwrot_rozliczony_bez_korekty")).toBeNull();
  });

  it("słownik rozjazdów zna KAŻDY rodzaj z unii serwera", () => {
    /* Biuro znało cztery z dziewięciu i resztę pokazywało surowym kluczem.
       Test czyta unię wprost z `services/reconcile.ts`, więc dziesiąty rodzaj
       dopisany na serwerze bez nazwy tutaj wywróci ten test. */
    const unia = reconcileZrodlo.slice(reconcileZrodlo.indexOf("rodzaj:"), reconcileZrodlo.indexOf(";", reconcileZrodlo.indexOf("rodzaj:")));
    const rodzaje = [...unia.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    expect(rodzaje.length).toBeGreaterThanOrEqual(9);
    expect(Object.keys(NAZWA_ROZJAZDU).sort()).toEqual([...rodzaje].sort());
  });

  it("CSV rozjazdów ma BOM i średniki — tak czyta go Excel PL", () => {
    const csv = csvRozjazdow({ at: "2026-09-23T06:00:00.000Z", sprawdzono: { kartotek: 1, zadan: 1 },
      rozjazdy: [{ rodzaj: "lokalizacja", klucz: "RP-1", opis: 'adres "A"', odKiedy: null }] });
    expect(csv.startsWith("\uFEFFrodzaj;klucz;opis;od_kiedy\r\n")).toBe(true);
    expect(csv).toContain('"adres ""A"""');
  });

  it("karta serwera pokazuje, że kopie bazy powstają (0.487.0)", async () => {
    /* Kopie robi serwer bez udziału człowieka, więc to jedyne miejsce w panelu,
       gdzie widać, że je robi. Data lokalna: 00:30Z to 2:30 w Warszawie. */
    pokaz();
    /* Zdrowy serwer stoi kafelkiem — karta jest jedno kliknięcie dalej. */
    await screen.findByText("MM kosza K-010");
    await userEvent.click(kafelek("Serwer"));
    expect(await screen.findByText("nocna 2026-09-24 · przed aktualizacją —")).toBeInTheDocument();
  });

  it("każdy fakt stanu raz: bez pliku konfiguracji, bez połączenia i workera w tabeli integracji", async () => {
    /* Plik konfiguracji mówi karta konfiguracji za zębatką; połączenie —
       karta konta Allegro; worker — karta serwera. Wersja zostaje, bo karta
       aktualizacji jest wyłącznie adminowa. */
    pokaz();
    await screen.findByText("MM kosza K-010");
    await userEvent.click(kafelek("Stan integracji"));
    await userEvent.click(kafelek("Serwer"));
    await screen.findByRole("heading", { name: "Stan integracji" });
    expect(await screen.findByText("wersja serwera")).toBeInTheDocument();
    expect(screen.queryByText("plik konfiguracji")).toBeNull();
    expect(screen.queryByText("Połączenie Allegro")).toBeNull();
    expect(screen.queryByText("Subiekt GT")).toBeNull();
    expect(screen.getAllByText("worker Sfery")).toHaveLength(1);
    expect(screen.queryByText(/api\/health/)).toBeNull();
    expect(screen.queryByText(/ta sama trasa/)).toBeNull();
  });

  it("wynik resyncu mówi zdaniem, ile wczytano — nie zrzutem JSON-a", () => {
    expect(zdanieResyncu({ towary: 1203, stany: 9, dokumenty: 22, pozycje: 90 }))
      .toBe("Resync zakończony: wczytano 1203 kartoteki i 22 dokumenty.");
    expect(zdanieResyncu({ towary: 1, dokumenty: 5 })).toBe("Resync zakończony: wczytano 1 kartotekę i 5 dokumentów.");
    expect(zdanieResyncu(undefined)).toBe("Resync zakończony.");
  });

  it("arkusz lokalizacji stoi wyłącznie u administratora", async () => {
    rola = "biuro";
    pokaz();
    await screen.findByText("MM kosza K-010");
    expect(screen.queryByRole("heading", { name: "Masowa zmiana lokalizacji" })).toBeNull();
    /* Połączenie konta też jest adminowe — biuro dostaje zdanie, nie przycisk. */
    expect(await screen.findByText("Parowanie wykonuje administrator.")).toBeInTheDocument();
  });

  it("?karta= przewija do karty — wiersz DO DECYZJI trafia tam, gdzie jego sprawa", async () => {
    pokaz("/obsluga/stan?karta=kody");
    await screen.findByText("MM kosza K-010");
    /* Ostatni skok przychodzi PO odczytach — karty nad celem rosną, kiedy
       dochodzą ich dane — i każdy skok celuje w tę samą kartę. */
    await screen.findByText("5901234567890");
    const skok = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(skok.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(new Set(skok.mock.contexts.map((c) => (c as HTMLElement).id))).toEqual(new Set(["karta-kody"]));
    /* Po skoku po odczytach — cisza, choć karty dalej się odświeżają. */
    const ile = skok.mock.calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(skok.mock.calls.length).toBe(ile);
  });
});

describe("parowanie Allegro — jedna pętla (z biura 0.106.0 i 0.114.0)", () => {
  const ilePytan = () => odczyty.filter((u) => u === "/api/biuro/allegro/parowanie").length;

  it("rytm dyktuje serwer, a `brak` kończy pętlę i oddaje przycisk", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    parowanie = [{ stan: "czekam", nastepnyPollMs: 7000 }, { stan: "brak" }];
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /Połącz z Allegro/ }));
    expect(await screen.findByText("ABCD-EFGH")).toBeInTheDocument();
    await waitFor(() => expect(ilePytan()).toBe(1));
    /* Przed upływem rytmu serwera — ani jednego pytania więcej. */
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(ilePytan()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await waitFor(() => expect(ilePytan()).toBe(2));
    expect(await screen.findByText("sesja parowania przepadła")).toBeInTheDocument();
    /* `brak` kończy — żadnych dalszych pytań i przycisk wraca. */
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(ilePytan()).toBe(2);
    expect(screen.getByRole("button", { name: /Połącz z Allegro/ })).toBeInTheDocument();
    expect(wyslane).toEqual(["POST /api/biuro/allegro/parowanie"]);
  });

  it("PRZERWIJ zatrzymuje pętlę bez żadnego żądania", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /Połącz z Allegro/ }));
    await screen.findByText("ABCD-EFGH");
    await waitFor(() => expect(ilePytan()).toBe(1));
    await userEvent.click(screen.getByRole("button", { name: "Przerwij" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(ilePytan()).toBe(1);
    expect(wyslane).toEqual(["POST /api/biuro/allegro/parowanie"]);
  });
});

/* ── Problemy z zakupem nie dochodzą ────────────────────────────────────────
   Połączone konto bez Problemów z zakupem czeka na biuro: kupujący pisze,
   a skrzynka tego nie pokaże. Kafelek mówi to bursztynem, więc karta
   z przyczyną stoi otwarta od wejścia, bez szukania jej pod zielenią. */
describe("Problemy z zakupem w stanie systemu", () => {
  const POLACZONE = { stan: "polaczone", srodowisko: "produkcja", wygasa: null };

  it("wstrzymana beta: kafelek do uwagi, karta otwarta z przyczyną, zero zapisu", async () => {
    allegro = { ...POLACZONE, problemyZakupu: { przyczyna: "wstrzymana",
      doKiedy: "2026-10-07T12:30:00.000Z", szczegol: "Access to beta resource denied" } };
    pokaz();
    const karta = (await screen.findByRole("heading", { name: "Konto Allegro" })).closest(".card") as HTMLElement;
    expect(await within(karta).findByText(/Allegro odmówiło beta\.v1, następna próba/)).toBeInTheDocument();
    expect(kafelek("Konto Allegro")).toHaveTextContent("Problemy z zakupem nie dochodzą");
    expect(kafelek("Konto Allegro").querySelector(".text-ranga-uwaga")).not.toBeNull();
    expect(wyslane).toEqual([]);
  });

  it("`null`: połączone konto zostaje zielone, a jego karta zwinięta", async () => {
    allegro = { ...POLACZONE, problemyZakupu: null };
    pokaz();
    await waitFor(() => expect(kafelek("Konto Allegro")).toHaveTextContent("połączone · produkcja"));
    expect(screen.queryByRole("heading", { name: "Konto Allegro" })).toBeNull();
  });
});
