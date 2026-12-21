import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DoDecyzji } from "./DoDecyzji";
import type { PozycjaDecyzji } from "../api/decyzje";
import type { SprawaZTerminem } from "../api/typy";
import { atrapaZapisow } from "../test/zapisy";

/* ── DO DECYZJI ────────────────────────────────────────────────────────────
   Trzy gwarancje ekranu startowego biura:

   1. ZERO ZAPISU. To ekran, na który się WCHODZI — co rano i po każdej
      przerwie. Umowa „zero zapisu przy patrzeniu" obowiązuje go bardziej
      niż każdy inny.
   2. WIERSZ PROWADZI DO ŹRÓDŁA — adres panelu albo, dla ekranu biura,
      most z tokenem, żeby człowiek nie logował się drugi raz.
   3. KOLEJNOŚĆ JEST SERWERA. Panel jej nie przestawia — dwie reguły
      sortowania rozjechałyby się przy pierwszej poprawce jednej z nich.
      Sprawy tego samego pytania stoją w jednej grupie. Grupa
      staje tam, gdzie serwer postawił jej pierwszą sprawę — to podział
      listy, nie drugie sortowanie. */

const POZYCJE: PozycjaDecyzji[] = [
  { klucz: "zapis:1", obszar: "magazyn", zrodlo: "zapisy", pytanie: "Ponowić czy anulować zapis do Subiekta?",
    co: "RP-2201 → R-07-1 · brak stanu", od: "2026-09-21T10:00:00.000Z", pilne: true, cel: { panel: "/obsluga/stan?karta=kolejka" } },
  { klucz: "dostawa:802", obszar: "magazyn", zrodlo: "dostawy", pytanie: "Reklamować u dostawcy czy zamknąć wyjątki?",
    co: "FZ 802/MAG/09/2026 · Rosa-Pol · 2 wyjątki", od: "2026-09-20T10:00:00.000Z", pilne: false,
    cel: { panel: "/obsluga/dostawy/802" } },
  { klucz: "kolejka:reklamacje", obszar: "obsluga", zrodlo: "reklamacje", pytanie: "Uznać czy odrzucić?",
    co: "3 reklamacje czekają na werdykt", od: "2026-09-19T10:00:00.000Z", pilne: false,
    cel: { panel: "/obsluga/reklamacje" } },
];

let wyslane: string[] = [];
/* Pozycje „Do decyzji” — test wiersza dosyłki podmienia je na własne. */
let pozycje: PozycjaDecyzji[] = POZYCJE;
/* Ciało i typ treści żądań zapisu — reguła klienta HTTP z `CLAUDE.md`. */
let ciala: Array<{ body: unknown; typ: string | null }> = [];
/* Krok, który założenie dosyłki zastąpiło — odpowiedź serwera trasy zwrotu. */
let zastapil: string | null = null;
/* Odpowiedź trasy „Klient powiadomiony” — test konfliktu podmienia ją na 409. */
const KROK_BRAKU = { zalozona: true, login: "Ogrodnik_77", krokDo: "2026-10-21T06:00:00.000Z",
  krok: "Brak z kompletacji przy zamówieniu 29a1c2b0: czekamy na decyzję klienta", zastapil: null };
let odpowiedzBraku: { status: number; body: unknown } = { status: 200, body: KROK_BRAKU };
/* Sprawy z terminem — domyślnie pusto, więc sekcji „Terminy” nie ma. */
let terminy: SprawaZTerminem[] = [];

beforeEach(() => {
  wyslane = [];
  pozycje = POZYCJE;
  ciala = [];
  zastapil = null;
  odpowiedzBraku = { status: 200, body: KROK_BRAKU };
  terminy = [];
  localStorage.clear();
  localStorage.setItem("wertis-panel-token", "tok-biura");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") !== "GET") {
      wyslane.push(`${init?.method} ${url}`);
      ciala.push({ body: init?.body ?? null, typ: new Headers(init?.headers).get("content-type") });
    }
    if (url === "/api/biuro/do-decyzji") {
      return new Response(JSON.stringify({ pozycje,
        liczniki: { wszystko: pozycje.length, magazyn: 2, obsluga: 1 } }));
    }
    if (url === "/api/obsluga/terminy") return new Response(JSON.stringify({ sprawy: terminy }));
    if (url === "/api/obsluga/zwroty/77/dosylka") {
      pozycje = POZYCJE;
      return new Response(JSON.stringify({ zalozona: true, login: "Kowalski_Jan",
        krokDo: "2026-10-01T06:00:00Z", krok: "Dosłać nowy towar (etykieta w Sellasist)", zastapil }));
    }
    if (url === "/api/obsluga/sellasist/braki/41/powiadomiony") {
      if (odpowiedzBraku.status === 200) pozycje = POZYCJE;
      return new Response(JSON.stringify(odpowiedzBraku.body), { status: odpowiedzBraku.status });
    }
    if (url === "/api/obsluga/ja") {
      return new Response(JSON.stringify({ user: { userId: 1, name: "Ola Biuro", role: "biuro" } }));
    }
    return new Response("{}", { status: 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function pokaz() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>
    <MemoryRouter initialEntries={["/obsluga/"]}><DoDecyzji /></MemoryRouter>
  </QueryClientProvider>);
}

describe("DO DECYZJI", () => {
  it("otwarcie ekranu niczego nie zapisuje", async () => {
    pokaz();
    await screen.findByText("Uznać czy odrzucić?");
    expect(wyslane).toEqual([]);
  });

  it("kolejność wierszy jest kolejnością serwera", async () => {
    pokaz();
    await screen.findByText("Uznać czy odrzucić?");
    const decyzje = screen.getByRole("region", { name: "Do decyzji biura" });
    const pytania = within(decyzje).getAllByRole("heading", { level: 4 }).map((h) => h.querySelector("b")?.textContent);
    expect(pytania).toEqual(POZYCJE.map((p) => p.pytanie));
  });

  /* Pytanie raz, sprawy pod nim. Druga sprawa pytania
     dołącza do grupy pierwszej, choć serwer postawił ją niżej — kolejność
     grup i spraw w grupie to dalej kolejność serwera. */
  it("sprawy jednego pytania stoją pod nim raz, w kolejności serwera", async () => {
    const druga: PozycjaDecyzji = { klucz: "dostawa:803", obszar: "magazyn", zrodlo: "dostawy",
      pytanie: "Reklamować u dostawcy czy zamknąć wyjątki?", co: "FZ 803/MAG/09/2026 · Hydro-Mat · 1 wyjątek",
      od: "2026-09-22T10:00:00.000Z", pilne: false, cel: { panel: "/obsluga/dostawy/803" } };
    pozycje = [...POZYCJE, druga];
    pokaz();
    await screen.findByText("Uznać czy odrzucić?");
    const decyzje = screen.getByRole("region", { name: "Do decyzji biura" });
    expect(within(decyzje).getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual([
      "Ponowić czy anulować zapis do Subiekta?Zapis do Subiekta · 1",
      "Reklamować u dostawcy czy zamknąć wyjątki?Dostawy · 2",
      "Uznać czy odrzucić?Reklamacje · 1",
    ]);
    const grupa = within(decyzje).getByText("Dostawy · 2").closest("li") as HTMLElement;
    expect(within(grupa).getAllByRole("link").map((a) => a.getAttribute("href")))
      .toEqual(["/obsluga/dostawy/802", "/obsluga/dostawy/803"]);
    /* Pytanie nie powtarza się w wierszu — stoi raz, w nagłówku grupy. */
    expect(within(decyzje).getAllByText("Reklamować u dostawcy czy zamknąć wyjątki?")).toHaveLength(1);
    expect(wyslane).toEqual([]);
  });

  it("wiek młodszy niż doba stoi w godzinach, bez minut", async () => {
    /* „22 g 27 min" w pastylce czyta się wolniej niż „22 godz." i nie zmienia
       decyzji. Pod godziną i od doby zostaje `wiek()`. */
    const teraz = Date.now();
    const odTemu = (ms: number) => new Date(teraz - ms).toISOString();
    const GODZ = 3_600_000;
    const wiersz = (klucz: string, od: string): PozycjaDecyzji => ({ klucz, obszar: "obsluga", zrodlo: "skrzynka",
      pytanie: `Pytanie ${klucz}`, co: `Sprawa ${klucz}`, od, pilne: false, cel: { panel: "/obsluga/skrzynka" } });
    pozycje = [
      wiersz("a", odTemu(22 * GODZ + 27 * 60_000)),
      wiersz("b", odTemu(40 * 60_000)),
      wiersz("c", odTemu(50 * GODZ)),
    ];
    pokaz();
    await screen.findByText("Sprawa a");
    const wiekW = (co: string) => within(screen.getByText(co).closest("a") as HTMLElement)
      .getByTitle("Od kiedy czeka").textContent;
    expect(wiekW("Sprawa a")).toBe("22 godz.");
    expect(wiekW("Sprawa b")).toBe("40 min");
    expect(wiekW("Sprawa c")).toBe("2 dni");
  });

  it("każdy wiersz prowadzi do ekranu panelu — zapis w błędzie wprost do karty kolejki (0.441.0)", async () => {
    /* Zapis w błędzie trafia wprost do karty stanu, na której rozstrzyga się
       jego sprawa. */
    pokaz();
    const dostawa = await screen.findByRole("link", { name: /Reklamować u dostawcy/ });
    expect(dostawa).toHaveAttribute("href", "/obsluga/dostawy/802");
    const zapis = screen.getByRole("link", { name: /Ponowić czy anulować/ });
    expect(zapis).toHaveAttribute("href", "/obsluga/stan?karta=kolejka");
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href") === "/biuro")).toEqual([]);
  });

  it("sito obszaru zawęża listę i niesie liczniki", async () => {
    pokaz();
    await screen.findByText("Uznać czy odrzucić?");
    await userEvent.click(screen.getByRole("button", { name: /Obsługa klienta/ }));
    expect(screen.queryByText("Reklamować u dostawcy czy zamknąć wyjątki?")).toBeNull();
    expect(screen.getByText("Uznać czy odrzucić?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Magazyn 2/ })).toBeInTheDocument();
    /* Suma stoi w nagłówku sekcji, więc „Wszystko" nie powtarza jej
       w pigułce — jeden fakt, jedno miejsce. */
    expect(screen.getByRole("heading", { name: "Do decyzji biura · 3" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Wszystko" })).toBeInTheDocument();
  });
});

/* ── Jedna lista „Do zrobienia" ──────────────────────────────────────────────
   Ekran niesie tylko decyzje biura: spraw prowadzonych i wzmianek nie ma,
   bo tę pracę przejmuje agent. */
describe("DO ZROBIENIA — sama lista decyzji", () => {
  it("jedna sekcja, bez zapytań o sprawy prowadzone i wzmianki", async () => {
    pokaz();
    await screen.findByText("Uznać czy odrzucić?");
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["Do decyzji biura"]);
    const pytania = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(pytania.filter((u) => u.includes("/moje") || u.includes("/wzmianki"))).toEqual([]);
    expect(wyslane).toEqual([]);
  });

  /* ── Odmowa z panelu Allegro ────────────────────────────────────────────
     Biuro odmawia w panelu Allegro. Wiersz „Śledzić dosyłkę?” ma jedyny
     przycisk tej listy — decyzja właściciela. Otwarcie dalej niczego nie
     zapisuje. */
  const DOSYLKA: PozycjaDecyzji = { klucz: "dosylka:77", obszar: "obsluga", zrodlo: "dosylki",
    pytanie: "Śledzić dosyłkę?", co: "Kowalski_Jan: odmowa „Wysłaliśmy nowy towar” przy zamówieniu 3f2a9c1e",
    od: "2026-09-27T09:00:00Z", pilne: false, cel: { panel: "/obsluga/zwroty/77" },
    akcja: { rodzaj: "sledz_dosylke", zwrotId: 77 } };

  it("odmowa z panelu Allegro: wiersz prowadzi do zwrotu, a otwarcie niczego nie zapisuje", async () => {
    pozycje = [DOSYLKA, ...POZYCJE];
    pokaz();
    const wiersz = await screen.findByRole("link", { name: /^Śledzić dosyłkę\? — Kowalski_Jan/ });
    expect(wiersz).toHaveAttribute("href", "/obsluga/zwroty/77");
    expect(screen.getByRole("button", { name: /^Śledź dosyłkę — Kowalski_Jan/ })).toBeInTheDocument();
    expect(wyslane).toEqual([]);
  });

  it("„Śledź dosyłkę” idzie bez ciała, a wiersz schodzi po odświeżeniu listy", async () => {
    pozycje = [DOSYLKA, ...POZYCJE];
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /^Śledź dosyłkę — / }));
    await vi.waitFor(() => expect(screen.queryByText("Śledzić dosyłkę?")).toBeNull());
    expect(wyslane).toEqual(["POST /api/obsluga/zwroty/77/dosylka"]);
    /* Reguła klienta HTTP: żądanie bez ciała nie deklaruje typu treści. */
    expect(ciala).toEqual([{ body: null, typ: null }]);
  });

  it("krok zastąpiony kliknięciem zostaje na ekranie, choć wiersz już zszedł", async () => {
    /* Sprawa klienta miała krok ustawiony ręką. Dziennik niesie tylko jego
       długość, więc to zdanie jest jedynym śladem, co się stało. */
    zastapil = "Oddzwonić w sprawie faktury";
    pozycje = [DOSYLKA, ...POZYCJE];
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /^Śledź dosyłkę — / }));
    await vi.waitFor(() => expect(screen.queryByText("Śledzić dosyłkę?")).toBeNull());
    const zdanie = await screen.findByText(
      "Krok sprawy klienta Kowalski_Jan: „Dosłać nowy towar (etykieta w Sellasist)” zamiast „Oddzwonić w sprawie faktury”");
    expect(within(zdanie.parentElement!).getByRole("link", { name: "profil klienta" }))
      .toHaveAttribute("href", "/obsluga/klient/Kowalski_Jan");
  });

  it("bez tytułu nad sekcją; licznik stoi po kropce w nagłówku", async () => {
    /* Bez tytułu „Do zrobienia", bo powtarzałby podświetloną zakładkę. */
    pokaz();
    await screen.findByText("Uznać czy odrzucić?");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent))
      .toEqual(["Do decyzji biura · 3"]);
  });
});

/* ── Brak z kompletacji po godzinie granicznej ───────────────────────────────
   Magazyn nie znalazł towaru, a kurier odjeżdża. Biuro pisze do klienta
   w Allegro, bo WERTIS nie zakłada tam wątku, i odhacza list przyciskiem.
   Wiersz prowadzi na profil klienta, bo ekran obsługi wiąże się z profilem.
   Otwarcie dalej niczego nie zapisuje; zapisuje dopiero kliknięcie. */
describe("BRAK Z KOMPLETACJI", () => {
  const PYTANIE = "Towaru nie znaleziono — napisać do klienta?";
  const ALLEGRO = "https://salescenter.allegro.com/orders/29a1c2b0-5f1e-11ef-9b6a-0242ac120002";
  const BRAK: PozycjaDecyzji = { klucz: "brak:41:2026-10-20T08:15:00.000Z", obszar: "obsluga", zrodlo: "braki",
    pytanie: PYTANIE, co: "Ogrodnik_77: brak Pasek klinowy (potrzeba 2, jest 0) przy zamówieniu 29a1c2b0",
    szczegol: "W zamówieniu też: Nóż do kosiarki ×1, Szpula ×2",
    od: "2026-10-20T10:00:00.000Z", pilne: true, cel: { panel: "/obsluga/klient/Ogrodnik_77" },
    akcja: { rodzaj: "brak_powiadomiony", zamowienieId: 41, statusAt: "2026-10-20T08:15:00.000Z", allegro: ALLEGRO } };
  /* Bez konfiguracji adresu Allegro serwer daje `allegro: null`. */
  const BRAK_BEZ_ADRESU: PozycjaDecyzji = { ...BRAK, klucz: "brak:42:2026-10-20T09:40:00.000Z",
    co: "Zielony_Ogrod: brak Sekator (potrzeba 1, jest 0) przy zamówieniu 7c3d1e90",
    szczegol: "Innych pozycji w zamówieniu nie ma", cel: { panel: "/obsluga/klient/Zielony_Ogrod" },
    akcja: { rodzaj: "brak_powiadomiony", zamowienieId: 42, statusAt: "2026-10-20T09:40:00.000Z", allegro: null } };

  it("wiersz prowadzi na profil klienta i niesie resztę zamówienia; otwarcie niczego nie zapisuje", async () => {
    pozycje = [BRAK, BRAK_BEZ_ADRESU, ...POZYCJE];
    pokaz();
    const profil = await screen.findByRole("link", { name: `${PYTANIE} — ${BRAK.co}` });
    expect(profil).toHaveAttribute("href", "/obsluga/klient/Ogrodnik_77");
    expect(screen.getByRole("link", { name: `${PYTANIE} — ${BRAK_BEZ_ADRESU.co}` }))
      .toHaveAttribute("href", "/obsluga/klient/Zielony_Ogrod");
    /* Reszta zamówienia stoi POZA odnośnikiem: jego nazwa jej nie niesie,
       a czytnik ekranu ma ją przeczytać. */
    const reszta = screen.getByText("W zamówieniu też: Nóż do kosiarki ×1, Szpula ×2");
    expect(reszta.closest("a")).toBeNull();
    expect(screen.getByText("Innych pozycji w zamówieniu nie ma")).toBeInTheDocument();
    expect(wyslane).toEqual([]);
  });

  it("podpowiedź trzech dróg stoi raz na grupę, pod jej nagłówkiem", async () => {
    pozycje = [BRAK, BRAK_BEZ_ADRESU, ...POZYCJE];
    pokaz();
    await screen.findByText(BRAK.co);
    const decyzje = screen.getByRole("region", { name: "Do decyzji biura" });
    expect(within(decyzje).getAllByRole("heading", { level: 4 })[0]).toHaveTextContent(
      `${PYTANIE}Brak z kompletacji · 2`);
    const podpowiedzi = within(decyzje).getAllByText(/^Do wyboru: anulować zamówienie/);
    expect(podpowiedzi).toHaveLength(1);
    expect(podpowiedzi[0]).toHaveTextContent("zapytać o wysyłkę niepełnej paczki");
    expect(podpowiedzi[0]).toHaveTextContent("zwrócić za niego pieniądze");
    /* Inne grupy podpowiedzi nie dostają. */
    const reklamacje = within(decyzje).getByText("Reklamacje · 1").closest("li") as HTMLElement;
    expect(within(reklamacje).queryByText(/^Do wyboru:/)).toBeNull();
  });

  it("zamówienie w Allegro otwiera się w nowej karcie i tylko wtedy, gdy jest adres", async () => {
    pozycje = [BRAK, BRAK_BEZ_ADRESU, ...POZYCJE];
    pokaz();
    const allegro = await screen.findByRole("link", { name: `Zamówienie w Allegro — ${BRAK.co}` });
    expect(allegro).toHaveAttribute("href", ALLEGRO);
    expect(allegro).toHaveAttribute("target", "_blank");
    expect(allegro).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByRole("link", { name: /^Zamówienie w Allegro — Zielony_Ogrod/ })).toBeNull();
    /* Przycisk stoi przy obu, bo list da się wysłać i bez naszego odnośnika. */
    expect(screen.getByRole("button", { name: `Klient powiadomiony — ${BRAK.co}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Klient powiadomiony — ${BRAK_BEZ_ADRESU.co}` })).toBeInTheDocument();
    expect(wyslane).toEqual([]);
  });

  it("„Klient powiadomiony” wysyła jeden POST z wejściem w status, a wiersz schodzi", async () => {
    pozycje = [BRAK, ...POZYCJE];
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: `Klient powiadomiony — ${BRAK.co}` }));
    await vi.waitFor(() => expect(screen.queryByText(PYTANIE)).toBeNull());
    expect(wyslane).toEqual(["POST /api/obsluga/sellasist/braki/41/powiadomiony"]);
    /* Wejście w status wraca bez zmian: po nim serwer poznaje, o który brak chodzi. */
    expect(ciala).toHaveLength(1);
    expect(JSON.parse(String(ciala[0]!.body))).toEqual({ statusAt: "2026-10-20T08:15:00.000Z" });
    expect(ciala[0]!.typ).toBe("application/json");
  });

  it("krok braku, który zastąpił krok ustawiony ręką, zostaje zdaniem po zejściu wiersza", async () => {
    odpowiedzBraku = { status: 200, body: { ...KROK_BRAKU, zastapil: "Oddzwonić w sprawie faktury" } };
    pozycje = [BRAK, ...POZYCJE];
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: `Klient powiadomiony — ${BRAK.co}` }));
    expect(await screen.findByText(
      `Krok sprawy klienta Ogrodnik_77: „${KROK_BRAKU.krok}” zamiast „Oddzwonić w sprawie faktury”`)).toBeInTheDocument();
  });

  it("409 mówi w wierszu, czemu nie zapisano, a wiersz zostaje", async () => {
    odpowiedzBraku = { status: 409,
      body: { error: "Zamówienie zmieniło status w Sellasist — lista pokaże stan bieżący" } };
    pozycje = [BRAK, ...POZYCJE];
    pokaz();
    const przycisk = await screen.findByRole("button", { name: `Klient powiadomiony — ${BRAK.co}` });
    await userEvent.click(przycisk);
    const alarm = await screen.findByRole("alert");
    expect(alarm).toHaveTextContent(
      "Powiadomienia nie zapisano — Zamówienie zmieniło status w Sellasist — lista pokaże stan bieżący");
    expect(alarm.closest("li")).toBe(przycisk.closest("li"));
    expect(screen.getByText(BRAK.co)).toBeInTheDocument();
    expect(przycisk).toBeEnabled();
    expect(wyslane).toEqual(["POST /api/obsluga/sellasist/braki/41/powiadomiony"]);
  });

  it("szczegół stoi też pod zwykłym wierszem, a wiersz bez niego się nie zmienia", async () => {
    const zSzczegolem: PozycjaDecyzji = { ...POZYCJE[2]!, szczegol: "Najstarsza czeka od piątku" };
    pozycje = [POZYCJE[0]!, POZYCJE[1]!, zSzczegolem];
    pokaz();
    const szczegol = await screen.findByText("Najstarsza czeka od piątku");
    expect(szczegol.closest("a")).toBeNull();
    expect(szczegol.closest("li")).toBe(screen.getByRole("link", { name: /^Uznać czy odrzucić\?/ }).closest("li"));
    const zapis = screen.getByRole("link", { name: /^Ponowić czy anulować/ }).closest("li") as HTMLElement;
    expect(zapis.querySelectorAll("p")).toHaveLength(0);
    expect(wyslane).toEqual([]);
  });
});

/* ── Terminy ─────────────────────────────────────────────────────────────────
   Ekran „Moje” odszedł, więc sprawy z terminem dziś albo po terminie stoją
   tu, dla całego biura. Pusta lista nie rysuje nic, błąd rysuje się zawsze,
   a otwarcie dalej niczego nie zapisuje. */
describe("TERMINY", () => {
  const teraz = Date.now();
  const PO_TERMINIE: SprawaZTerminem = { kolejka: "reklamacja", id: 12,
    opis: "Kowalski_Jan: pęknięta donica, odpowiedź do kupującego",
    terminDo: new Date(teraz - 26 * 3_600_000).toISOString(), poTerminie: true,
    prowadzi: "Ola Biuro", cel: "/obsluga/reklamacje/12" };
  const DZIS: SprawaZTerminem = { kolejka: "klient", id: 5, opis: "Ogrodnik_77: oddzwonić w sprawie faktury",
    terminDo: new Date(teraz).toISOString(), poTerminie: false, prowadzi: null,
    cel: "/obsluga/klient/Ogrodnik_77" };

  it("otwarcie ekranu z terminami niczego nie zapisuje i nie pyta o nieznane adresy", async () => {
    const stan = atrapaZapisow((url) => {
      if (url === "/api/biuro/do-decyzji") return { pozycje: POZYCJE, liczniki: { wszystko: 3, magazyn: 2, obsluga: 1 } };
      if (url === "/api/obsluga/terminy") return { sprawy: [PO_TERMINIE, DZIS] };
      return undefined;
    });
    pokaz();
    await screen.findByText(PO_TERMINIE.opis);
    await screen.findByText("Uznać czy odrzucić?");
    expect(stan.wyslane).toEqual([]);
    expect(stan.nieznane).toEqual([]);
  });

  it("sekcja stoi nad decyzjami, w kolejności serwera, z tym, kto prowadzi", async () => {
    terminy = [PO_TERMINIE, DZIS];
    pokaz();
    const sekcja = await screen.findByRole("region", { name: "Terminy" });
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label")))
      .toEqual(["Terminy", "Do decyzji biura"]);
    expect(within(sekcja).getByRole("heading", { level: 3 })).toHaveTextContent("Terminy · 2");
    const linki = within(sekcja).getAllByRole("link");
    expect(linki.map((a) => a.textContent?.split("Reklamacja")[0]?.split("Sprawa klienta")[0]))
      .toEqual([PO_TERMINIE.opis, DZIS.opis]);
    expect(linki[0]).toHaveTextContent("Reklamacja · prowadzi Ola Biuro");
    expect(linki[1]).toHaveTextContent("Sprawa klienta · nikt nie prowadzi");
    expect(wyslane).toEqual([]);
  });

  it("po terminie jest wyróżnione słowem i czerwienią, dziś zostaje zwykłe", async () => {
    terminy = [PO_TERMINIE, DZIS];
    pokaz();
    const sekcja = await screen.findByRole("region", { name: "Terminy" });
    const po = within(sekcja).getByText(/^po terminie · /);
    expect(po).toHaveClass("text-ranga-zle");
    const dzis = within(sekcja).getByText(/^dziś /);
    expect(dzis).not.toHaveClass("text-ranga-zle");
    expect(dzis).toHaveClass("text-slate-600");
  });

  it("klik w wiersz prowadzi do celu sprawy", async () => {
    terminy = [PO_TERMINIE, DZIS];
    pokaz();
    const sekcja = await screen.findByRole("region", { name: "Terminy" });
    const [reklamacja, klient] = within(sekcja).getAllByRole("link");
    expect(reklamacja).toHaveAttribute("href", "/obsluga/reklamacje/12");
    expect(klient).toHaveAttribute("href", "/obsluga/klient/Ogrodnik_77");
    await userEvent.click(reklamacja!);
    expect(wyslane).toEqual([]);
  });

  it("pusta lista nie rysuje sekcji wcale", async () => {
    pokaz();
    await screen.findByText("Uznać czy odrzucić?");
    expect(screen.queryByRole("region", { name: "Terminy" })).toBeNull();
    expect(screen.queryByText(/^Terminy/)).toBeNull();
  });

  it("błąd zapytania mówi o sobie, zamiast udawać, że nic nie mija", async () => {
    const stan = atrapaZapisow((url) => url === "/api/biuro/do-decyzji"
      ? { pozycje: POZYCJE, liczniki: { wszystko: 3, magazyn: 2, obsluga: 1 } } : undefined);
    pokaz();
    const sekcja = await screen.findByRole("region", { name: "Terminy" });
    expect(sekcja).toHaveTextContent(/^Terminów nie wczytano/);
    expect(stan.nieznane).toEqual(["/api/obsluga/terminy"]);
    expect(stan.wyslane).toEqual([]);
  });
});
