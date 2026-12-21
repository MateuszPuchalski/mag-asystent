import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { MojaSprawa } from "../api/typy";

/* ── Jedno „Moje" ponad kolejkami (S4 spoiwa) ───────────────────────────────
   Ekran jest ODCZYTEM z trzech kolejek i testy pilnują trzech rzeczy:

   1. SPRAWA Z TERMINEM STOI NAD RESZTĄ — kolejność bierze zegar, a zegar ma
      wyłącznie część spraw.
   2. WIERSZ PROWADZI DO WŁAŚCIWEJ KOLEJKI, bo tam stoją bramki sprawy.
   3. NIE MA TU ANI JEDNEGO PRZYCISKU PRACY. Ekran roboczy nad kolejkami
      byłby nakładką ze wspólnym statusem.

   Sprawa klienta (S6) dokłada wiersz `klient`: prowadzi do źródła
   zdarzenia albo do profilu, mówi o kroku jednym zdaniem i dalej nie ma
   przycisku — krok i zakończenie stoją na profilu.                         */

const moje = vi.fn();
vi.mock("../api/rozmowy", () => ({ useMojeSprawy: () => moje() }));

const { Moje } = await import("./Moje");

const sprawa = (n: Partial<MojaSprawa> = {}): MojaSprawa => ({
  kolejka: "reklamacja", id: 7, opis: "Nie działa",
  at: "2026-09-10T08:00:00Z", terminDo: null, ...n,
});

beforeEach(() => moje.mockReset());

describe("Ekran Moje", () => {
  it("składa kolejki w jedną listę i prowadzi do właściwej", () => {
    moje.mockReturnValue({ data: { sprawy: [
      sprawa({ kolejka: "reklamacja", id: 7 }),
      sprawa({ kolejka: "rozmowa", id: 11, opis: "Czy pasuje" }),
    ] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href")))
      .toEqual(["/obsluga/reklamacje/7", "/obsluga/skrzynka/11"]);
  });

  it("dyskusja ze starej bazy nie ma ekranu, więc nie trafia na listę", () => {
    moje.mockReturnValue({ data: { sprawy: [
      sprawa({ kolejka: "dyskusja" as never, id: 9, opis: "Gdzie paczka" }),
      sprawa({ kolejka: "reklamacja", id: 7 }),
    ] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/obsluga/reklamacje/7"]);
  });

  it("sprawa z terminem mówi o nim wprost, reszta mówi o ostatnim ruchu", () => {
    moje.mockReturnValue({ data: { sprawy: [
      sprawa({ id: 7, terminDo: "2026-09-20T00:00:00Z" }),
      sprawa({ kolejka: "rozmowa", id: 9, terminDo: null }),
    ] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    expect(screen.getAllByText(/^termin /).length).toBe(1);
    expect(screen.getAllByText(/^ostatni ruch /).length).toBe(1);
    /* Liczniki stoją w nagłówku po kropce, jednym wzorem
       z pozostałymi sekcjami „Do zrobienia". */
    expect(screen.getByRole("heading", { name: "Moje sprawy · 2 · 1 z terminem" })).toBeInTheDocument();
  });

  it("nic nie prowadzę to zdanie, nie pusty ekran", () => {
    moje.mockReturnValue({ data: { sprawy: [] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    expect(screen.getByText(/Nic nie prowadzisz/)).toBeInTheDocument();
  });

  it("sprawa klienta prowadzi do źródła zdarzenia albo do profilu, bez przycisku", () => {
    moje.mockReturnValue({ data: { sprawy: [
      sprawa({ kolejka: "klient", id: 5, opis: "Chrzanowski1234: czekamy na zwrot", login: "Chrzanowski1234",
        terminDo: "2026-09-25T06:00:00Z", cel: "/obsluga/zwroty/11", nowe: "Zwrot dotarł" }),
      sprawa({ kolejka: "klient", id: 6, opis: "ogrodnik_7: dosłać", login: "ogrodnik_7",
        terminDo: "2026-09-24T06:00:00Z", poTerminie: true, cel: "/obsluga/klient/ogrodnik_7" }),
      sprawa({ kolejka: "klient", id: 8, opis: "zielony: czekamy na dostawcę", login: "zielony",
        terminDo: "2026-10-05T06:00:00Z", czeka: true }),
    ] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    /* Trzeci wiersz nie ma `cel` (starszy serwer) — idzie do profilu po loginie. */
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href")))
      .toEqual(["/obsluga/zwroty/11", "/obsluga/klient/ogrodnik_7", "/obsluga/klient/zielony"]);
    expect(screen.getByText("Zwrot dotarł")).toBeInTheDocument();
    /* Czerwień wyłącznie po terminie; czekający krok jest wyciszony. */
    expect(screen.getByText(/^po terminie/).className).toContain("text-ranga-zle");
    expect(screen.getByText(/^czeka do /).className).not.toContain("text-ranga-zle");
    /* Krok czekający na swój dzień nie jest „z terminem" — licznik mówi
       o pracy na dziś, a nie o każdej dacie w kalendarzu. */
    expect(screen.getByRole("heading", { name: "Moje sprawy · 3 · 1 z terminem" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("czyta scaloną `lista`, a wiersz nieznanego rodzaju pomija, zamiast wywrócić ekran", () => {
    /* `sprawy` to same kolejki. Ta karta czyta `lista`, a rodzaj dołożony
       przez przyszły serwer po prostu pomija, zamiast się wywracać. */
    moje.mockReturnValue({ data: {
      sprawy: [sprawa({ kolejka: "rozmowa", id: 11 })],
      lista: [
        sprawa({ kolejka: "klient", id: 5, login: "zielony", cel: "/obsluga/klient/zielony" }),
        { ...sprawa({ id: 12 }), kolejka: "przyszla" as MojaSprawa["kolejka"] },
        sprawa({ kolejka: "rozmowa", id: 11 }),
      ],
    }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href")))
      .toEqual(["/obsluga/klient/zielony", "/obsluga/skrzynka/11"]);
  });

  /* Dosyłka stoi po prawej ZAMIAST „dziś” i „czeka do”, a nie
     doklejona do opisu: opis jest ucięty i dopisek znikałby przy długim
     kroku. Obudzona i po terminie dalej wygrywają — to one każą działać. */
  it("wiersz sprawy z dosyłką mówi o paczce, nie o dacie", () => {
    moje.mockReturnValue({ data: { lista: [
      sprawa({ kolejka: "klient", id: 5, opis: "zielony: dosłać", login: "zielony",
        terminDo: "2026-10-05T06:00:00Z", czeka: true, dosylka: "Dosyłka w drodze (stan z 14:10)" }),
      sprawa({ kolejka: "klient", id: 6, opis: "ogrodnik_7: dosłać", login: "ogrodnik_7", terminDo: null, dzis: true,
        dosylka: "Allegro nie ma numeru dosyłki od 2 dni roboczych — wpisz go z Sellasist" }),
      sprawa({ kolejka: "klient", id: 7, opis: "kosiarz: dosłać", login: "kosiarz", nowe: "Klient napisał 27.09 10:00",
        dosylka: "Dosyłka w drodze (stan z 14:10)" }),
    ] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    const [czeka, naDzis, obudzona] = screen.getAllByRole("listitem");
    expect(czeka).toHaveTextContent("Dosyłka w drodze (stan z 14:10)");
    expect(czeka).not.toHaveTextContent(/czeka do/);
    /* Opis zostaje sam: dosyłka nie wchodzi do uciętego pola. */
    expect(screen.getByText("zielony: dosłać").textContent).toBe("zielony: dosłać");
    /* Serwer postawił wiersz „na dziś” — pogrubienie, zamiast gołego „dziś”. */
    const pilna = screen.getByText(/wpisz go z Sellasist/);
    expect(pilna.className).toContain("font-semibold");
    expect(naDzis).not.toHaveTextContent(/dziś$/);
    expect(obudzona).toHaveTextContent("Klient napisał 27.09 10:00");
    expect(obudzona).not.toHaveTextContent("Dosyłka w drodze");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  /* Automat w cieniu: jedna linijka przy wierszu sprawy klienta, bez
     przycisku (S4). „Nic do zrobienia” nie stoi, bo byłby szumem. */
  it("wiersz sprawy klienta mówi krok automatu jedną linijką, bez przycisku", () => {
    moje.mockReturnValue({ data: { lista: [
      sprawa({ kolejka: "klient", id: 5, opis: "zielony: czekamy na zwrot", login: "zielony",
        krokAutomatu: { rodzaj: "paczka_klienta", opis: "sprawdzić nadanie paczki", termin: null,
          powod: "Uzgodniono odesłanie", link: null } }),
      sprawa({ kolejka: "klient", id: 6, opis: "kosiarz: dosłać", login: "kosiarz",
        krokAutomatu: { rodzaj: "brak", opis: "nic", termin: null, powod: "", link: null } }),
      sprawa({ kolejka: "klient", id: 7, opis: "ogrodnik_7: dosłać", login: "ogrodnik_7" }),
    ] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    const [zKrokiem, brak, bezPola] = screen.getAllByRole("listitem");
    expect(zKrokiem).toHaveTextContent("Automat: sprawdzić nadanie paczki");
    expect(brak).not.toHaveTextContent("Automat");
    expect(bezPola).not.toHaveTextContent("Automat");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("nie ma tu ani jednego przycisku pracy — to odczyt, nie piąta kolejka", () => {
    moje.mockReturnValue({ data: { sprawy: [sprawa()] }, isLoading: false });

    render(<MemoryRouter><Moje /></MemoryRouter>);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
