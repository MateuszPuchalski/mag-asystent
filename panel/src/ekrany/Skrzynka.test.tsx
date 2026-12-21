import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Skrzynka } from "./Skrzynka";

/* ── EKRAN SKRZYNKI ─────────────────────────────────────────────────────────
   Test EKRANU, nie klocków: pętla pracy (wysyłka → następna rozmowa →
   pisanie) żyje na styku klocków.

   1. ZERO ZAPISU. Otwarcie ekranu i otwarcie rozmowy nie wysyłają nic
      poza GET.
   2. WYSYŁKA POPRZEDNIEJ NIE BLOKUJE BIEŻĄCEJ.
   3. TEKST ZOSTAJE PRZY SWOJEJ ROZMOWIE. j/k nie kasują niezapisanej
      odpowiedzi, a notatka nie przechodzi do następnej rozmowy.
   4. KLAWIATURA OD LISTY DO WYSYŁKI. Enter do pola, Ctrl+Enter spoza pola,
      podwójne Ctrl+Enter nie wysyła następnej rozmowy.
   5. NASTĘPNA ROZMOWA CZEKA W PAMIĘCI, zanim agent do niej przejdzie. */

/* Prawa kolumna ma własne testy i własne zapytania; tu pytamy o pętlę pracy. */
vi.mock("../skrzynka/Kontekst", () => ({ Kontekst: () => null }));

const wiersz = (id: number, n: Record<string, unknown> = {}) => ({
  id, klient: `klient${id}`, ostatniaWiadomosc: `Pytanie ${id}`,
  ostatniaWiadomoscAt: "2026-09-26T08:00:00.000Z", ostatniaOdKlienta: true,
  nieprzeczytana: false, wlascicielId: null, wlasciciel: null, wersja: 1,
  status: "waiting_for_us", priorytet: "normalny", reklamacyjna: false,
  czekaOdMs: (10 - id) * 60_000, nowychOdOdpowiedzi: 1, zadanieWToku: false,
  odlozoneDo: null, poTerminie: false, podziekowal: false,
  zakonczenie: null, kopilot: null, ...n,
});

const szczegoly = (id: number, n: Record<string, unknown> = {}) => ({
  rozmowa: wiersz(id),
  os: [{ id: `msg-${id}`, rodzaj: "wiadomosc", messageId: id * 10, autor: `klient${id}`,
    odKlienta: true, tresc: `Pytanie ${id}`, at: "2026-09-26T08:00:00.000Z",
    ofertaId: null, nazwaOferty: null, zamowienieId: null }],
  szkic: null, ofertaWskazana: null, zamowienie: null, oferta: null,
  kandydaciZamowien: [], zwroty: [], sprawy: [], droga: [],
  szkicCopilota: null, przeplyw: [], ...n,
});

const SZKIC = (id: number) => ({
  tresc: `Dzień dobry, odpowiedź ${id}.`, zastrzezenia: [], uzyteFakty: [], messageId: id * 10,
  model: "m", at: "2026-09-26T08:01:00.000Z", przez: "Copilot", ocena: null,
  twierdzenia: [], odczytZeZdjec: [],
});

let zadania: Array<{ metoda: string; url: string; body: string | null }> = [];
let rozmowy = [wiersz(1), wiersz(2), wiersz(3)];
let dane: Record<number, ReturnType<typeof szczegoly>> = {};
/* Wysyłka, która nie wraca — tak wygląda chwila, w której Allegro odpowiada. */
let wysylkaWisi = false;
/* „Ułóż odpowiedź”: Copilot włączony i model, który pisze, dopóki test go nie
   zwolni — pustym wywołaniem ze szkicem albo zdaniem błędu. */
let copilotWlaczony = false;
let wstrzymajSzkic = false;
let zwolnijSzkic: Array<(blad?: string) => void> = [];

function odpowiedzSzkicu(body: string | null, json: (v: unknown) => Response): Response {
  const { rozmowaId } = JSON.parse(body ?? "{}") as { rozmowaId: number };
  const gotowa = (blad?: string) => blad
    ? new Response(JSON.stringify({ error: blad }), { status: 422 })
    : json({ szkic: SZKIC(rozmowaId) });
  if (!wstrzymajSzkic) return gotowa();
  return new Promise<Response>((r) => { zwolnijSzkic.push((blad) => r(gotowa(blad))); }) as never;
}

function odpowiedz(url: string, metoda: string, body: string | null = null): Response {
  const json = (v: unknown) => new Response(JSON.stringify(v));
  if (url === "/api/conversations/events") return new Response(new ReadableStream({ start() {} }));
  if (metoda !== "GET") {
    if (url.endsWith("/send")) {
      return wysylkaWisi ? (new Promise<never>(() => {}) as never) : json({ status: "sent" });
    }
    if (url === "/api/obsluga/copilot/szkic") return odpowiedzSzkicu(body, json);
    return json({ ok: true });
  }
  if (url === "/api/auth/me") return json({ user: { userId: 7, name: "A. Lewandowska", role: "biuro" } });
  if (url === "/api/obsluga/rozmowy") return json({ rozmowy, stan: { ostatniaSynchronizacja: null, bledy: 0 } });
  const m = /^\/api\/obsluga\/rozmowy\/(\d+)$/.exec(url);
  if (m) return json(dane[Number(m[1])] ?? szczegoly(Number(m[1])));
  const droga = /^\/api\/obsluga\/droga\/(.+)$/.exec(url)?.[1];
  if (droga) {
    return json({ orderId: droga, linkZamowienia: null, reklamacja: null, sprawy: [],
      zamowienie: { kupionoAt: "2026-09-20T10:00:00.000Z", platnoscAt: "2026-09-20T10:02:00.000Z",
        platnoscTyp: "ONLINE", sumaGrosze: 4999, waluta: "PLN" },
      przesylka: { waybill: null, przewoznik: null, status: null, dostarczonoAt: null, sprawdzonoAt: null },
      droga: [{ rodzaj: "rozmowa", id: 1, at: "2026-09-26T08:00:00.000Z", opis: null },
        { rodzaj: "zwrot", id: 9, at: "2026-09-27T08:00:00.000Z", opis: null }] });
  }
  if (url === "/api/obsluga/copilot") {
    return json(copilotWlaczony
      ? { wlaczony: true, powod: null, model: "m", modelKlasyfikacji: "m", maxPartia: 10,
        autoKlasyfikacja: false, autoSzkic: false }
      : { wlaczony: false, powod: "wyłączony" });
  }
  if (url === "/api/health") return json({ allegroInbox: { status: "current", alarm: false } });
  if (url === "/api/users") return json({ users: [] });
  if (url.endsWith("/zalaczniki")) return json({ zalaczniki: [] });
  return json({});
}

beforeEach(() => {
  zadania = []; wysylkaWisi = false;
  rozmowy = [wiersz(1), wiersz(2), wiersz(3)];
  dane = {};
  copilotWlaczony = false; wstrzymajSzkic = false; zwolnijSzkic = [];
  localStorage.setItem("wertis-panel-token", "t");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const metoda = init?.method ?? "GET";
    const body = (init?.body as string) ?? null;
    zadania.push({ metoda, url, body });
    return odpowiedz(url, metoda, body);
  }));
});
/* Sprzątanie PRZED zdjęciem atrapy `fetch`: odmontowanie ekranu zgłasza
   pominięcie z odroczeniem o jeden obrót pętli (powód w `usePominiecieRozmowy.ts`),
   a bez tego raport trafiałby do atrapy NASTĘPNEGO testu. */
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await new Promise((r) => setTimeout(r, 0));
  vi.unstubAllGlobals();
});

function Adres() {
  return <output aria-label="adres">{useLocation().pathname}</output>;
}

function pokaz(sciezka = "/obsluga/skrzynka") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[sciezka]}>
    <Routes>
      <Route path="/obsluga/skrzynka" element={<><Skrzynka /><Adres /></>} />
      <Route path="/obsluga/skrzynka/:id" element={<><Skrzynka /><Adres /></>} />
    </Routes>
  </MemoryRouter></QueryClientProvider>);
}

const adres = () => screen.getByLabelText("adres").textContent;
const nieGet = () => zadania.filter((z) => z.metoda !== "GET");
const pole = () => screen.findByRole("textbox", { name: "Szkic odpowiedzi" }) as Promise<HTMLTextAreaElement>;

describe("EKRAN SKRZYNKI: zero zapisu przy patrzeniu", () => {
  it("otwarcie ekranu wysyła wyłącznie GET", async () => {
    pokaz();
    expect(await screen.findByText("Pytanie 1")).toBeInTheDocument();
    expect(nieGet()).toEqual([]);
  });

  it("otwarcie rozmowy z zakupem czyta drogę klienta jednym GET-em i nic nie zapisuje", async () => {
    dane[1] = szczegoly(1, { zamowienie: { externalId: "ORD-1", link: null, przesylka: null,
      pobrane: { externalId: "ORD-1", status: "READY_FOR_PROCESSING", platnoscTyp: "ONLINE",
        platnoscAt: "2026-09-20T10:02:00.000Z", kupionoAt: "2026-09-20T10:00:00.000Z",
        sumaGrosze: 4999, waluta: "PLN", pozycje: [] } } });
    pokaz("/obsluga/skrzynka/1");
    const pasek = await screen.findByRole("list", { name: "Droga sprawy" });
    /* Ta rozmowa stoi na drodze jako „tu jesteś”, zwrot jest łączem. */
    expect(pasek.querySelector('[aria-current="location"]')).toHaveAttribute("data-przystanek", "rozmowa");
    expect(pasek.querySelector('a[href="/obsluga/zwroty/9"]')).not.toBeNull();
    expect(zadania.filter((z) => z.url === "/api/obsluga/droga/ORD-1").map((z) => z.metoda)).toEqual(["GET"]);
    expect(nieGet()).toEqual([]);
  });

  it("otwarcie rozmowy nie wysyła nic poza GET", async () => {
    pokaz("/obsluga/skrzynka/1");
    await pole();
    expect(nieGet()).toEqual([]);
  });
});

describe("EKRAN SKRZYNKI: pętla pracy", () => {
  it("następna rozmowa jest wczytana, zanim agent do niej przejdzie", async () => {
    pokaz("/obsluga/skrzynka/1");
    await pole();
    await waitFor(() => expect(zadania.some((z) => z.url === "/api/obsluga/rozmowy/2")).toBe(true));
  });

  it("wysyłka przechodzi dalej, a wysyłka POPRZEDNIEJ nie gasi przycisku bieżącej", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    wysylkaWisi = true;
    pokaz("/obsluga/skrzynka/1");
    await u.type(await pole(), "Już wysyłamy.");
    await u.click(screen.getByRole("button", { name: /Wyślij do klienta/ }));
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/2"));
    /* Dziesięć sekund mija — odpowiedź do klienta 1 idzie do Allegro i wisi. */
    await act(async () => { vi.advanceTimersByTime(10_500); });
    expect(await screen.findByText(/Wysyłam do/)).toBeInTheDocument();
    await u.type(await pole(), "Druga odpowiedź.");
    const przycisk = screen.getByRole("button", { name: /Wyślij do klienta/ });
    expect(przycisk).toBeEnabled();
    expect(przycisk).not.toHaveTextContent("Wysyłam");
  });

  it("niezapisana odpowiedź wraca z rozmową, a notatka nie przechodzi do następnej", async () => {
    const u = userEvent.setup();
    pokaz("/obsluga/skrzynka/1");
    await u.type(await pole(), "Pół odpowiedzi");
    await u.click(screen.getByRole("button", { name: /Notatka wewnętrzna/ }));
    await u.type(screen.getByRole("textbox", { name: /Notatka wewnętrzna/ }), "klient trudny");
    /* Fokus z pola na tło, żeby j chodziło po liście, a nie pisało. */
    (document.activeElement as HTMLElement).blur();
    await u.keyboard("j");
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/2"));
    expect(await pole()).toHaveValue("");
    await u.click(screen.getByRole("button", { name: /Notatka wewnętrzna/ }));
    expect(screen.getByRole("textbox", { name: /Notatka wewnętrzna/ })).toHaveValue("");
    (document.activeElement as HTMLElement).blur();
    await u.keyboard("k");
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/1"));
    expect(await pole()).toHaveValue("Pół odpowiedzi");
  });

  it("Enter prowadzi do pola, Ctrl+Enter spoza pola wysyła — ale nie w pierwszej sekundzie", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    dane[1] = szczegoly(1, { szkicCopilota: SZKIC(1) });
    dane[2] = szczegoly(2, { szkicCopilota: SZKIC(2) });
    pokaz("/obsluga/skrzynka/1");
    expect(await pole()).toHaveValue("Dzień dobry, odpowiedź 1.");
    /* Ctrl+Enter w pierwszej sekundzie milczy: to może być odbicie palca
       po wysyłce poprzedniej rozmowy. */
    await u.keyboard("{Control>}{Enter}{/Control}");
    expect(adres()).toBe("/obsluga/skrzynka/1");
    await act(async () => { vi.advanceTimersByTime(1100); });
    await u.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/2"));
    /* Następna ma szkic w polu — podwójne Ctrl+Enter go NIE wysyła. */
    expect(await pole()).toHaveValue("Dzień dobry, odpowiedź 2.");
    await u.keyboard("{Control>}{Enter}{/Control}");
    expect(adres()).toBe("/obsluga/skrzynka/2");
    expect(document.activeElement).toBe(document.body);
    await u.keyboard("{Enter}");
    expect(document.activeElement).toBe(await pole());
  });

  it("E nie kasuje poprawionego szkicu, który już stoi w polu", async () => {
    const u = userEvent.setup();
    dane[1] = szczegoly(1, { szkicCopilota: SZKIC(1) });
    pokaz("/obsluga/skrzynka/1");
    const p = await pole();
    await u.type(p, " Poprawka.");
    p.blur();
    await u.keyboard("e");
    expect(p).toHaveValue("Dzień dobry, odpowiedź 1. Poprawka.");
    expect(nieGet().some((z) => z.url.includes("/szkic/") && z.url.endsWith("/ocena"))).toBe(false);
  });

  it("rozmowę prowadzoną przez kogoś innego da się odpowiedzieć bez przejmowania", async () => {
    /* Obsługę prowadzi agent z Copilotem, a człowiek wchodzi tam, gdzie jest
       potrzebny. Bramka „prowadzi ktoś inny” odbijałaby właśnie jego. */
    const u = userEvent.setup();
    const cudza = { wlascicielId: 9, wlasciciel: "M. Wójcik" };
    rozmowy = [wiersz(1, cudza), wiersz(2)];
    dane[1] = szczegoly(1, { rozmowa: wiersz(1, cudza) });
    pokaz("/obsluga/skrzynka/1");
    await u.type(await pole(), "Odpowiedź");
    expect(screen.queryByText(/szkic zapisze tylko właściciel/)).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: /Wyślij do klienta/ }));
    /* Odpowiedź czeka w oknie cofnięcia, jak każda inna wysyłka. */
    expect(await screen.findByText(/wyjdzie za/)).toBeInTheDocument();
  });

  it("„Cofnij” po wysyłce wraca do rozmowy z całą treścią", async () => {
    const u = userEvent.setup();
    pokaz("/obsluga/skrzynka/1");
    await u.type(await pole(), "Moja odpowiedź");
    await u.click(screen.getByRole("button", { name: /Wyślij do klienta/ }));
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/2"));
    await u.click(await screen.findByRole("button", { name: "Cofnij" }));
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/1"));
    expect(await pole()).toHaveValue("Moja odpowiedź");
    expect(nieGet().some((z) => z.url.endsWith("/send"))).toBe(false);
  });

  /* ── Pominięcie i cofnięcie ───────────────────────────────────────────── */
  it("wyjście z rozmowy bez ruchu zgłasza jedno pominięcie — z kategorią, nigdy przy otwarciu", async () => {
    const u = userEvent.setup();
    /* Pełny kształt rozpoznania — ten sam, co w `skrzynka/Copilot.test.tsx`. */
    const kopilot = { kategoria: "RETURN", dodatkowe: [], akcja: "CHECK_STOCK", akcjaModelu: null,
      wymagaCzlowieka: false, brakDanychZamowienia: false, brakDanychProduktu: false,
      pewnosc: "wysoka", zrodlo: "MODEL", status: "SUCCESS", kody: [], uzasadnienie: null,
      nieaktualna: false, kategoriaCzlowieka: null, kategoriaModelu: "RETURN" };
    rozmowy = [wiersz(1, { kopilot }), wiersz(2), wiersz(3)];
    dane[1] = szczegoly(1, { rozmowa: wiersz(1, { kopilot }) });
    pokaz("/obsluga/skrzynka/1");
    await pole();
    expect(zadania.some((z) => z.url === "/api/obsluga/pominiecie")).toBe(false);
    (document.activeElement as HTMLElement).blur();
    await u.keyboard("j");
    await waitFor(() => expect(zadania.filter((z) => z.url === "/api/obsluga/pominiecie")).toHaveLength(1));
    expect(JSON.parse(zadania.find((z) => z.url === "/api/obsluga/pominiecie")!.body!)).toEqual({ kategoria: "RETURN" });
  });

  it("wysyłka to ruch — przejście dalej po niej nie jest pominięciem, a „Cofnij” niesie czas", async () => {
    const u = userEvent.setup();
    pokaz("/obsluga/skrzynka/1");
    await u.type(await pole(), "Odpowiedź");
    await u.click(screen.getByRole("button", { name: /Wyślij do klienta/ }));
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/2"));
    await u.click(await screen.findByRole("button", { name: "Cofnij" }));
    const cofniecie = await waitFor(() => {
      const z = zadania.find((x) => x.url === "/api/conversations/1/wysylka-cofnieta");
      expect(z).toBeTruthy();
      return z!;
    });
    const { msOdKolejki } = JSON.parse(cofniecie.body!) as { msOdKolejki: number };
    expect(msOdKolejki).toBeGreaterThanOrEqual(0);
    expect(msOdKolejki).toBeLessThan(10_000);
    /* Z rozmowy 1 odeszło się wysyłką — pominięcia nie ma. Rozmowa 2, z której
       „Cofnij” zawróciło bez ruchu, jest pominięciem i tak ma być liczona. */
    await waitFor(() => expect(adres()).toBe("/obsluga/skrzynka/1"));
    await waitFor(() => expect(zadania.filter((z) => z.url === "/api/obsluga/pominiecie")).toHaveLength(1));
  });
});

/* ── Praca Copilota należy do JEDNEJ rozmowy ─────────────────────────────────
   Mutacja „Ułóż” jest jedna na ekran, a rozmów wiele.
   Gdy stan brał samo `isPending`, kliknięcie w rozmowie A stawiało „Układam
   szkic z faktów…” w każdej rozmowie, do której agent przeszedł, a błąd
   z A lądował pod przyciskiem B. Agent czytał to jako pracę nad B.         */
describe("EKRAN SKRZYNKI: praca Copilota nie przechodzi do innej rozmowy", () => {
  /** Fokus na tło, żeby j/k chodziły po liście, a nie pisały w polu. */
  async function przejdz(u: ReturnType<typeof userEvent.setup>, klawisz: "j" | "k", cel: string) {
    (document.activeElement as HTMLElement | null)?.blur();
    await u.keyboard(klawisz);
    await waitFor(() => expect(adres()).toBe(cel));
    await pole();
  }

  const przyciskiUloz = () => screen.findAllByRole("button", { name: /Ułóż odpowiedź/ });

  it("„Układam szkic” zostaje przy rozmowie, dla której poszło żądanie", async () => {
    const u = userEvent.setup();
    copilotWlaczony = true; wstrzymajSzkic = true;
    pokaz("/obsluga/skrzynka/1");
    await pole();
    await u.click((await przyciskiUloz())[0]);
    await waitFor(() => expect(zwolnijSzkic).toHaveLength(1));
    expect(screen.getAllByText(/Układam szkic z faktów/).length).toBeGreaterThan(0);

    await przejdz(u, "j", "/obsluga/skrzynka/2");
    const wB = await przyciskiUloz();
    expect(screen.queryByText(/Układam szkic z faktów/)).not.toBeInTheDocument();
    wB.forEach((p) => expect(p).toBeEnabled());

    await przejdz(u, "k", "/obsluga/skrzynka/1");
    expect((await screen.findAllByText(/Układam szkic z faktów/)).length).toBeGreaterThan(0);
    await act(async () => { zwolnijSzkic[0](); });
  });

  it("błąd szkicu z rozmowy A, który przychodzi w B, nie staje pod przyciskiem B", async () => {
    const u = userEvent.setup();
    copilotWlaczony = true; wstrzymajSzkic = true;
    pokaz("/obsluga/skrzynka/1");
    await pole();
    await u.click((await przyciskiUloz())[0]);
    await waitFor(() => expect(zwolnijSzkic).toHaveLength(1));

    await przejdz(u, "j", "/obsluga/skrzynka/2");
    await przyciskiUloz();
    await act(async () => { zwolnijSzkic[0]("Model nie odpowiedział"); });
    /* Kilka obrotów pętli: odpowiedź, odczyt JSON-u, `onError` mutacji. */
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByText("Model nie odpowiedział")).not.toBeInTheDocument();
    expect(screen.queryByText(/Układam szkic z faktów/)).not.toBeInTheDocument();
  });
});
