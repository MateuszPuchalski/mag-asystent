import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Kosze } from "./Kosze";
import { KolejkaKoszy } from "../kosze/Kolejka";
import { Dowody } from "../zwroty/Dowody";
import type { Pominieta, SzczegolKosza, WierszKosza } from "../api/kosze";
import type { Zwrot } from "../api/typy";
import { _wyczyscPamiecZdjec } from "../towar/useZdjecie";

/* ── Kosze w zakładce Zwroty ───────────────────────────────────────────────
   Gwarancje:

   1. ZERO ZAPISU PRZY PATRZENIU — otwarcie ekranu i wejście w kosz to same
      odczyty (umowa z `CLAUDE.md`).
   2. WIĄZANIE KOSZ ↔ ZWROT W OBIE STRONY. Kosz prowadzi do swoich zwrotów,
      a karta zwrotu do swoich koszy — wiązanie jednostronne to wiązanie,
      którego nie ma.
   3. POMINIĘTE czekają na ZAŁATWIONE z notatką; pozycja zostaje pominięta.
   4. „W KTÓRYM KOSZU?" szuka SERWER, po snapshocie z kosza.
   5. PRZEŁĄCZNIK prowadzi między zwrotami a koszami w jednej zakładce. */

const kosz = (id: number, o: Partial<WierszKosza> = {}): WierszKosza => ({
  id, kod: `Z-${id}`, status: "zamkniety", pozycji: 3, odlozonych: 1, pominietych: 0, mmNumer: null,
  utworzonoAt: "2026-09-20T08:00:00.000Z", zamknietoAt: "2026-09-20T10:00:00.000Z", zamknietoPrzez: "Ala",
  rozlozonoAt: null, rozlozonoPrzez: null, rodzaj: "zwroty", anulowanoAt: null, anulowanoPrzez: null,
  zwrotow: 2, brakujeKorekt: 0, mmStan: "zamowiona", wirtualny: true, ...o,
});

const SZCZEGOL: SzczegolKosza = {
  id: 14, kod: "Z-14", status: "zamkniety", utworzonoAt: "2026-09-20T08:00:00.000Z",
  zamknietoAt: "2026-09-20T10:00:00.000Z", zamknietoPrzez: "Ala", rozlozonoAt: null, rozlozonoPrzez: null,
  odlozonych: 1, mmNumer: null, powrot: null, rodzaj: "zwroty", anulowanoAt: null, anulowanoPrzez: null,
  doEdycji: false,
  zwroty: [{ id: 501, numer: "ZW-501", korektaNumer: "KFS 7/2026" }, { id: 502, numer: "ZW-502", korektaNumer: null }],
  pozycje: [
    { id: 1, twId: 7, symbol: "HM-0410", nazwa: "Szarpak", ilosc: 1, status: "done", unit: "szt.",
      lokOczekiwana: "ZWR-1", lokFaktyczna: "ZWR-1", odlozonoPrzez: "j.wrona", odlozonoAt: "2026-09-21T09:00:00.000Z",
      zalatwioneAt: null, zalatwionePrzez: null, zalatwioneNotatka: null, powod: null, mmStatus: null, mmNumer: null },
    { id: 2, twId: 8, symbol: "HM-0520", nazwa: "Gaźnik", ilosc: 2, status: "skipped", unit: "szt.",
      lokOczekiwana: null, lokFaktyczna: null, odlozonoPrzez: null, odlozonoAt: null,
      zalatwioneAt: null, zalatwionePrzez: null, zalatwioneNotatka: null, powod: "brak w pudle", mmStatus: null, mmNumer: null },
  ],
};

const POMINIETE: Pominieta[] = [{ pozycjaId: 2, koszId: 14, kod: "Z-14", mmNumer: null, twId: 8,
  symbol: "HM-0520", nazwa: "Gaźnik", ilosc: 2, powod: "brak w pudle", at: "2026-09-21T09:00:00.000Z", dni: 1 }];

let wyslane: string[] = [];
let szukane: string[] = [];
/* Pierwsza odmowa ponowienia MM: `null` = serwer ponawia od razu. */
let odmowaPonowienia: string | null = null;
/* Adresy, które w danym teście odpowiadają awarią serwera (502). */
let awarie = new Set<string>();
/* Czy instalacja ma zdjęcia kartotek — tak mówi o tym `/api/health`. */
let zdjeciaWHealth = false;
/* Stan pozycji 2 w koszu 14: po zapisie załatwiona, potem pominięta ponownie. */
let zalatwienie14: "nie" | "tak" = "nie";
let ostatniQc: QueryClient | null = null;
/* Skróty idą przez nasłuch czytnika: klawisz gęstszy niż 300 ms liczy się
   jako seria skanu, a pierwszy znak czeka 40 ms. Test naciska więc jak człowiek. */
const klawisz = async (k: string) => {
  await new Promise((r) => setTimeout(r, 320));
  await userEvent.keyboard(k);
  await new Promise((r) => setTimeout(r, 60));
};

function odpowiedz(url: string, init?: RequestInit): unknown {
  const metoda = init?.method ?? "GET";
  if (metoda !== "GET") {
    wyslane.push(`${metoda} ${url} ${init?.body ?? ""}`);
    if (url === "/api/biuro/kosze/pominiete/2/zalatwione") zalatwienie14 = "tak";
    if (url.endsWith("/mm-usun")) return { zadan: 1, anulowanych: 0, ilosc: 2, magazyn: 3 };
    if (url.endsWith("/ponow-mm")) {
      const blad = odmowaPonowienia; odmowaPonowienia = null;
      return blad ? { __status: 409, error: blad } : { ponowione: 3 };
    }
    return { pominiete: [] };
  }
  if (url === "/api/health") return zdjeciaWHealth ? { zdjecia: { plikow: 3 } } : {};
  /* Jedna pozycja załatwiona, jedna czeka — i załatwiona stoi PIERWSZA,
     żeby test kolejności nie przeszedł na samym porządku z serwera. */
  if (url === "/api/biuro/kosze/19") return { kosz: { ...SZCZEGOL, id: 19, kod: "Z-19", pozycje: [
    { ...SZCZEGOL.pozycje[1], id: 31, symbol: "HM-ZAL", zalatwioneAt: "2026-09-22T10:00:00.000Z",
      zalatwionePrzez: "Anna", zalatwioneNotatka: "znalazło się" },
    { ...SZCZEGOL.pozycje[1], id: 32, symbol: "HM-CZEKA" },
    SZCZEGOL.pozycje[0],
  ] } };
  if (url === "/api/biuro/kosze/17") return { kosz: { ...SZCZEGOL, id: 17, kod: "Z-17", status: "rozlozony" } };
  /* Kosz jeszcze bez dokumentu — przeliczenie jest dozwolone. */
  if (url === "/api/biuro/kosze/18") return { kosz: { ...SZCZEGOL, id: 18, kod: "Z-18", status: "otwarty", doEdycji: true } };
  if (url === "/api/biuro/kosze/16") return { kosz: { ...SZCZEGOL, id: 16, kod: "Z-16", status: "otwarty",
    /* Kartoteka, która blokuje MM. */
    brakiMm: [{ twId: 8, symbol: "HM-0520", nazwa: "Gaźnik", magazyn: "ZWR",
      potrzeba: 2, stan: 2, rezerwacja: 1 }] } };
  if (url === "/api/biuro/kosze") return { kosze: [kosz(14, { pominietych: 1 }),
    /* Kłopoty z MM: rozłożony po odmowie i otwarty z błędem teraz. */
    kosz(15, { status: "rozlozony", problemMm: { prob: 1, ostatniBlad: "Brak towaru w magazynie",
      ostatnioAt: "2026-09-21T09:00:00.000Z", nierozwiazany: false } }),
    kosz(16, { status: "otwarty", problemMm: { prob: 3, ostatniBlad: "Kartoteka w edycji",
      ostatnioAt: "2026-09-22T09:00:00.000Z", nierozwiazany: true } }),
    /* Bez MM powrotnego: rozłożony, dokument bez znanego kierunku. */
    kosz(17, { status: "rozlozony", rozlozonoAt: "2026-09-20T09:00:00.000Z", bezPowrotu: "kierunek" })] };
  if (url === "/api/biuro/kosze/pominiete") return { pominiete: POMINIETE };
  if (url === "/api/biuro/kosze/14") return { kosz: zalatwienie14 === "nie" ? SZCZEGOL : { ...SZCZEGOL,
    pozycje: SZCZEGOL.pozycje.map((p) => p.id === 2 ? { ...p, zalatwioneAt: "2026-09-22T10:00:00.000Z",
      zalatwionePrzez: "Anna", zalatwioneNotatka: "znalazło się" } : p) } };
  if (url.startsWith("/api/biuro/kosze/szukaj?q=")) {
    szukane.push(decodeURIComponent(url.split("q=")[1]));
    if (url.endsWith("q=PADA")) return { __status: 500, error: "Serwer nie odpowiada" };
    return { znalezione: [{ koszId: 15, kod: "Z-15", mmNumer: null, koszStatus: "rozlozony", symbol: "HM-0410",
      nazwa: "Szarpak", ilosc: 1, status: "done", lokFaktyczna: "ZWR-2", powod: null, kiedy: null }] };
  }
  /* Pasek otwartego koszyka pyta o swoje — tu pusty, bo test nie jest o nim. */
  if (url === "/api/obsluga/zwroty/kosz") return { kosze: [] };
  throw new Error(`nieoczekiwany adres w teście: ${url}`);
}

beforeEach(() => {
  wyslane = []; szukane = []; odmowaPonowienia = null; awarie = new Set(); zdjeciaWHealth = false;
  zalatwienie14 = "nie";
  _wyczyscPamiecZdjec();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (awarie.has(url)) return new Response(JSON.stringify({ error: "Serwer nie odpowiada" }), { status: 502 });
    if (/\/zdjecie$/.test(url)) return new Response("{}", { status: 404 });
    const tresc = odpowiedz(url, init) as { __status?: number };
    return new Response(JSON.stringify(tresc), { status: tresc.__status ?? 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function Adres() { return <span data-testid="adres">{useLocation().pathname}</span>; }

function pokaz(adres = "/obsluga/zwroty/kosze") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  ostatniQc = qc;
  return render(<QueryClientProvider client={qc}>
    <MemoryRouter initialEntries={[adres]}>
      <Routes>
        <Route path="/obsluga/zwroty/kosze" element={<Kosze />} />
        <Route path="/obsluga/zwroty/kosze/:id" element={<Kosze />} />
        <Route path="*" element={<Adres />} />
      </Routes>
      <Adres />
    </MemoryRouter>
  </QueryClientProvider>);
}

describe("Kosze w zakładce Zwroty", () => {
  it("otwarcie ekranu i wejście w kosz nie wysyłają ani jednego zapisu", async () => {
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /Z-14/ }));
    expect(await screen.findByRole("heading", { name: "Z-14" })).toBeInTheDocument();
    expect(wyslane).toEqual([]);
  });

  it("kubełek W PRACY niesie kosze w drodze, a rozłożone czekają we własnym", async () => {
    pokaz();
    expect(await screen.findByRole("button", { name: /Z-14/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Z-16/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Z-15/ })).toBeNull();
  });

  it("„Rozłożone” i „Anulowane” stoją pod „Więcej” i dalej się wybierają", async () => {
    /* Oba to „Tylko wgląd", więc stoją w liście, nie w pigułkach. */
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    expect(screen.queryByRole("button", { name: /^Rozłożone/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Anulowane/ })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Więcej kubełków"),
      screen.getByRole("option", { name: /^Rozłożone/ }));
    expect(await screen.findByRole("button", { name: /Z-15/ })).toBeInTheDocument();
  });

  it("kosze z kłopotem MM mają znacznik i własny kubełek z treścią odmowy (0.501.0)", async () => {
    /* Biuro sprawdza stany z Subiektem. */
    pokaz();
    const w16 = await screen.findByRole("button", { name: /Z-16/ });
    expect(within(w16).getByText("MM w błędzie")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /Z-14/ })).queryByText(/MM (w|po) błędzie/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Problem z MM/ }));
    const wiersze = screen.getAllByRole("button", { name: /Z-1[567]/ });
    /* Najświeższy kłopot na górze — przekrój przez kubełki, także rozłożone.
       Kosz bez MM powrotnego stoi po chwili rozłożenia. */
    expect(wiersze.map((w) => within(w).getByText(/^Z-/).textContent)).toEqual(["Z-16", "Z-15", "Z-17"]);
    expect(within(wiersze[2]).getByText(/MM powrotne nie powstało/)).toBeInTheDocument();
    expect(within(wiersze[2]).getByText("bez MM powrotnej")).toBeInTheDocument();
    expect(within(wiersze[1]).getByText(/Brak towaru w magazynie/)).toBeInTheDocument();
    expect(within(wiersze[1]).getByText("MM po błędzie")).toBeInTheDocument();
    expect(wyslane).toEqual([]);
  });

  it("karta nazywa kartotekę, która blokuje MM, i pozwala ją zdjąć po potwierdzeniu (0.530.0)", async () => {
    /* Karta mówi, o jaki towar chodzi, i pozwala zdjąć go z MM. */
    pokaz("/obsluga/zwroty/kosze/16");
    expect(await screen.findByText(/MM chce 2 szt\. z ZWR, a tam jest 2, z czego 1 zarezerwowane/)).toBeInTheDocument();
    expect(screen.getByText("blokuje MM — brak wolnego stanu")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Zdejmij z MM…" }));
    expect(wyslane).toEqual([]);
    expect(screen.getByText(/Zostanie na ZWR/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Zdejmij z MM" }));
    expect(wyslane).toEqual(['POST /api/biuro/kosze/16/mm-usun {"twId":8}']);
    expect(await screen.findByText(/Zdjęte z MM \(2 szt\.\)/)).toBeInTheDocument();
  });

  it("MM w błędzie ponawia się z karty kosza jednym przyciskiem (0.503.0)", async () => {
    /* MM w błędzie da się wywołać ponownie. */
    pokaz("/obsluga/zwroty/kosze/16");
    await userEvent.click(await screen.findByRole("button", { name: "Ponów MM" }));
    expect(wyslane).toEqual(['POST /api/biuro/kosze/16/ponow-mm {"sprawdzono":false}']);
    expect(await screen.findByText(/Ponowiono 3 MM/)).toBeInTheDocument();
  });

  it("MM przerwane w zapisie wymaga drugiego ruchu po sprawdzeniu w Subiekcie (0.503.0)", async () => {
    odmowaPonowienia = "Jedno MM przerwano w trakcie zapisu. Sprawdź w Subiekcie, czy dokument nie powstał.";
    pokaz("/obsluga/zwroty/kosze/16");
    await userEvent.click(await screen.findByRole("button", { name: "Ponów MM" }));
    expect(await screen.findByText(/Sprawdź w Subiekcie/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Sprawdziłem w Subiekcie/ }));
    expect(wyslane).toEqual([
      'POST /api/biuro/kosze/16/ponow-mm {"sprawdzono":false}',
      'POST /api/biuro/kosze/16/ponow-mm {"sprawdzono":true}',
    ]);
  });

  it("MM, które weszło po błędzie, nie ma przycisku — zostaje sprawdzenie stanów", async () => {
    pokaz("/obsluga/zwroty/kosze/14");
    expect(await screen.findByRole("heading", { name: "Z-14" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ponów MM/ })).toBeNull();
  });

  it("karta kosza bez MM powrotnego mówi, co zrobić — zależnie od przyczyny (0.505.0)", async () => {
    pokaz("/obsluga/zwroty/kosze/17");
    expect(await screen.findByText(/MM powrotne wystaw w Subiekcie/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ponów MM/ })).toBeNull();
    expect(wyslane).toEqual([]);
  });

  it("kosz prowadzi do swoich zwrotów — połowa wiązania od strony kosza", async () => {
    pokaz("/obsluga/zwroty/kosze/14");
    const link = await screen.findByRole("link", { name: "ZW-501" });
    expect(link).toHaveAttribute("href", "/obsluga/zwroty/501");
    expect(screen.getByRole("link", { name: "ZW-502" })).toHaveAttribute("href", "/obsluga/zwroty/502");
  });

  it("karta zwrotu prowadzi do swojego kosza — druga połowa wiązania", () => {
    /* Tylko to, co Dowody czytają poza sekcją koszy — reszta zwrotu jest
       tu nieistotna, a pełna fikstura przykryłaby, o co chodzi w teście. */
    const zwrot = { id: 501, utworzono: "2026-09-19T08:00:00.000Z", terminAt: null, dniDoTerminu: null,
      zamowienie: null, orderId: null, rozmowy: [], pozycje: [] } as unknown as Zwrot;
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><MemoryRouter>
      <Dowody zwrot={zwrot} kosze={[{ id: 14, kod: "Z-14", status: "zamkniety" }]} />
    </MemoryRouter></QueryClientProvider>);
    expect(screen.getByRole("link", { name: "Z-14" })).toHaveAttribute("href", "/obsluga/zwroty/kosze/14");
    expect(screen.getByText("na hali")).toBeInTheDocument();
  });

  it("pominięte otwierają swój kosz, a ZAŁATWIONE wysyła notatkę — i tylko to", async () => {
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /Pominięte/ }));
    await userEvent.click(await screen.findByRole("button", { name: /HM-0520/ }));
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/14");
    /* Dwa napisy na dwa kroki: pierwszy otwiera pole i nic nie wysyła. */
    await userEvent.click(await screen.findByRole("button", { name: "Oznacz jako załatwione" }));
    expect(wyslane).toEqual([]);
    await userEvent.type(screen.getByLabelText("Jak załatwiono"), "znalazło się");
    await userEvent.click(screen.getByRole("button", { name: "Załatwione" }));
    await waitFor(() => expect(wyslane).toEqual(
      ['POST /api/biuro/kosze/pominiete/2/zalatwione {"notatka":"znalazło się"}']));
  });

  it("„w którym koszu?” pyta SERWER i prowadzi do znalezionego kosza", async () => {
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    await userEvent.type(screen.getByLabelText("Szukaj towaru w koszach"), "HM");
    await waitFor(() => expect(szukane).toContain("HM"));
    await userEvent.click(await screen.findByRole("button", { name: /Szarpak/ }));
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/15");
  });

  it("błąd listy stoi nad listą, nie w przewijanej części kolumny", async () => {
    /* Pod długim kubełkiem błąd zjechałby poza okno, a lista wyglądałaby na
       aktualną. Kolumna przewija wyłącznie listę. */
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    await userEvent.type(screen.getByLabelText("Szukaj towaru w koszach"), "PADA");
    const blad = await screen.findByText("Serwer nie odpowiada");
    const kolumna = screen.getByRole("region", { name: "Kolejka koszy" });
    expect(kolumna).toContainElement(blad);
    expect(blad.closest(".overflow-y-auto")).toBeNull();
  });

  it("kolejka nie powtarza tytułem wybranej zakładki przełącznika (0.525.0)", async () => {
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    /* Nazwa „Kosze" stoi raz — w przełączniku, który mówi, gdzie jesteśmy. */
    expect(screen.queryByText("Kosze", { selector: "b" })).toBeNull();
  });

  it("wyjaśnienie przeliczenia siedzi w podpowiedzi przycisku, nie w akapicie (0.525.0)", async () => {
    pokaz("/obsluga/zwroty/kosze/18");
    const przycisk = await screen.findByRole("button", { name: "Przelicz ze zwrotów" });
    expect(przycisk).toHaveAttribute("title", expect.stringMatching(/Dokumentu jeszcze nie ma/));
    /* Tekst nie stoi drugi raz jako akapit pod nagłówkiem kosza. */
    expect(screen.queryByText(/Dokumentu jeszcze nie ma/)).toBeNull();
    expect(wyslane).toEqual([]);
  });

  it("przełącznik prowadzi z koszy z powrotem do zwrotów", async () => {
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /^Zwroty/ }));
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent(/^\/obsluga\/zwroty$/);
  });
});

/* ── Praca na koszu ────────────────────────────────────────────────────────
   Pominięte stoją przy zawartości kosza i tam się je załatwia. Po koszach
   chodzi się tymi samymi klawiszami co po pozostałych kolejkach. Zapytanie,
   które padło, nie udaje pustej listy. */
describe("pominięte w koszu, klawisze i stany bez danych", () => {
  it("pominięte stoją nad tabelą, czekające przed załatwionymi, a tabela ich nie powtarza", async () => {
    pokaz("/obsluga/zwroty/kosze/19");
    const naglowek = await screen.findByRole("heading", { name: /Pominięte przez halę · 1 do załatwienia · 1 załatwiona/ });
    const sekcja = naglowek.parentElement!;
    expect(within(sekcja).getAllByText(/^HM-(CZEKA|ZAL)$/).map((e) => e.textContent)).toEqual(["HM-CZEKA", "HM-ZAL"]);
    /* Załatwiona mówi, kto, kiedy i jak — i nie ma już przycisku. */
    expect(within(sekcja).getByText(/^Załatwione: Anna · /)).toHaveTextContent("znalazło się");
    expect(within(sekcja).getAllByRole("button", { name: "Oznacz jako załatwione" })).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Pozostała zawartość · 1" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /HM-0410/ })).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /HM-CZEKA|HM-ZAL/ })).toBeNull();
    /* Nagłówek kosza liczy to samo co sekcja. */
    expect(screen.getByText(/hala pominęła 2 poz\. — 1 czeka na biuro/)).toBeInTheDocument();
  });

  it("Escape wycofuje się z załatwiania, oddaje fokus przyciskowi i niczego nie wysyła", async () => {
    pokaz("/obsluga/zwroty/kosze/14");
    await userEvent.click(await screen.findByRole("button", { name: "Oznacz jako załatwione" }));
    await userEvent.type(screen.getByLabelText("Jak załatwiono"), "znalazło{Escape}");
    expect(screen.queryByLabelText("Jak załatwiono")).toBeNull();
    expect(screen.getByRole("button", { name: "Oznacz jako załatwione" })).toHaveFocus();
    expect(wyslane).toEqual([]);
  });

  it("tabela ma adres ze stanem w jednej kolumnie, a zdjęcia tylko gdy instalacja je ma", async () => {
    pokaz("/obsluga/zwroty/kosze/14");
    expect(await screen.findByRole("columnheader", { name: "Adres · stan" })).toBeInTheDocument();
    const wiersz = screen.getByRole("row", { name: /HM-0410/ });
    expect(within(wiersz).getByText("ZWR-1")).toBeInTheDocument();
    expect(within(wiersz).getByText("odłożona")).toBeInTheDocument();
    expect(within(wiersz).getByText(/j\.wrona · /)).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Zdjęcie" })).toBeNull();
  });

  it("instalacja ze zdjęciami: pozycje kosza dostają kolumnę zdjęć", async () => {
    zdjeciaWHealth = true;
    pokaz("/obsluga/zwroty/kosze/14");
    expect(await screen.findByRole("columnheader", { name: "Zdjęcie" })).toBeInTheDocument();
  });

  it("`j` i `k` chodzą po koszach, cyfra zmienia kubełek, a w polu to zwykłe znaki", async () => {
    pokaz("/obsluga/zwroty/kosze/14");
    await screen.findByRole("heading", { name: "Z-14" });
    /* Przejście czeka na `waitFor`, nie na stałe 60 ms z `klawisz`: pod
       obciążeniem CI nawigacja trwała dłużej i test padał bez zmiany ekranu. */
    await klawisz("j");
    await waitFor(() => expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/16"));
    await klawisz("k");
    await waitFor(() => expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/14"));
    /* Cyfra poza polem zmienia kubełek; kosz zostaje otwarty. */
    await klawisz("3");
    expect(screen.getByRole("button", { name: /Problem z MM/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/14");
    /* W polu szukania cyfra jest frazą. */
    await userEvent.type(screen.getByLabelText("Szukaj towaru w koszach"), "1");
    expect(screen.getByRole("button", { name: /Problem z MM/ })).toHaveAttribute("aria-pressed", "true");
    expect(wyslane).toEqual([]);
  });

  it("bez otwartego kosza `j` otwiera pierwszy wiersz kubełka", async () => {
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    await klawisz("j");
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/14");
  });

  it("po zmianie kubełka przy otwartym koszu `j` otwiera pierwszy wiersz nowej listy", async () => {
    /* Z-16 stoi w „W pracy" jako drugi; „Rozłożone" to Z-17 i Z-15 i go nie zawiera.
       Miejsce zapamiętane na tamtej liście otworzyłoby tu drugi wiersz. */
    pokaz("/obsluga/zwroty/kosze/16");
    await screen.findByRole("heading", { name: "Z-16" });
    await klawisz("4");
    await screen.findByRole("button", { name: /Z-17/ });
    await klawisz("j");
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/17");
  });

  it("skan kodu poza polem nie przerzuca kubełków", async () => {
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    /* Seria cyfr z Enterem, klawisz po klawiszu bez przerwy — tak pisze czytnik. */
    await userEvent.keyboard("5901234123457{Enter}");
    await new Promise((r) => setTimeout(r, 80));
    expect(screen.getByRole("button", { name: /^W pracy/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent(/^\/obsluga\/zwroty\/kosze$/);
  });

  it("w wynikach szukania widać, na którym koszu stoi kursor", async () => {
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    await userEvent.type(screen.getByLabelText("Szukaj towaru w koszach"), "HM");
    const wynik = await screen.findByRole("button", { name: /Szarpak/ });
    expect(wynik).not.toHaveAttribute("aria-current");
    (document.activeElement as HTMLElement).blur();
    await klawisz("j");
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent("/obsluga/zwroty/kosze/15");
    expect(screen.getByRole("button", { name: /Szarpak/ })).toHaveAttribute("aria-current", "true");
  });

  it("załatwiona pozycja zamyka formularz na dobre — ponowne pominięcie nie otwiera go z dawną notatką", async () => {
    pokaz("/obsluga/zwroty/kosze/14");
    await userEvent.click(await screen.findByRole("button", { name: "Oznacz jako załatwione" }));
    await userEvent.type(screen.getByLabelText("Jak załatwiono"), "znalazło się");
    await userEvent.click(screen.getByRole("button", { name: "Załatwione" }));
    expect(await screen.findByText(/^Załatwione: Anna · /)).toBeInTheDocument();
    /* Hala pomija pozycję drugi raz: serwer zeruje załatwienie. */
    zalatwienie14 = "nie";
    await ostatniQc!.invalidateQueries();
    expect(await screen.findByRole("button", { name: "Oznacz jako załatwione" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Jak załatwiono")).toBeNull();
    /* Enter nie ma czego wysłać: zapis został jeden, ten zamierzony. */
    await userEvent.keyboard("{Enter}");
    expect(wyslane).toEqual(['POST /api/biuro/kosze/pominiete/2/zalatwione {"notatka":"znalazło się"}']);
  });

  it("potwierdzenie zdjęcia z MM nie przechodzi na następnie otwarty kosz", async () => {
    pokaz("/obsluga/zwroty/kosze/16");
    await userEvent.click(await screen.findByRole("button", { name: "Zdejmij z MM…" }));
    expect(screen.getByRole("button", { name: "Zdejmij z MM" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Z-14/ }));
    await screen.findByRole("heading", { name: "Z-14" });
    await userEvent.click(screen.getByRole("button", { name: /Z-16/ }));
    await screen.findByRole("heading", { name: "Z-16" });
    expect(screen.queryByRole("button", { name: "Zdejmij z MM" })).toBeNull();
    expect(wyslane).toEqual([]);
  });

  it("Pominięte: błąd zamiast „hala niczego nie pominęła”, bez zera w liczniku", async () => {
    awarie.add("/api/biuro/kosze/pominiete");
    pokaz("/obsluga/zwroty/kosze?kubelek=pominiete");
    expect(await screen.findByText("Serwer nie odpowiada")).toBeInTheDocument();
    expect(screen.queryByText(/Hala niczego nie pominęła/)).toBeNull();
    expect(screen.getByRole("button", { name: /^Pominięte/ }).textContent).not.toMatch(/\d/);
    /* Klawisz nie ma po czym chodzić. */
    await klawisz("j");
    expect(screen.getAllByTestId("adres")[0]).toHaveTextContent(/^\/obsluga\/zwroty\/kosze$/);
  });

  it("MM w błędzie stoi w wierszu listy raz, nie dwiema plakietkami", () => {
    /* Kosz na hali z zadaniem MM w błędzie niesie oba sygnały serwera naraz. */
    render(<KolejkaKoszy wybrany={null} onWybierz={() => {}} kosze={[kosz(21, { mmStan: "blad",
      problemMm: { prob: 2, ostatniBlad: "Brak towaru", ostatnioAt: "2026-09-22T09:00:00.000Z", nierozwiazany: true } }),
      /* Bez zapisanego kłopotu zostaje zdanie o kolejce — jedyny sygnał. */
      kosz(22, { mmStan: "blad" })]} />);
    expect(within(screen.getByRole("button", { name: /Z-21/ })).getAllByText(/MM w błędzie/)).toHaveLength(1);
    expect(within(screen.getByRole("button", { name: /Z-22/ })).getByText("MM w błędzie — sprawdź kolejkę")).toBeInTheDocument();
  });

  it("szukanie, które padło, nie mówi „nic nie pasuje”", async () => {
    awarie.add("/api/biuro/kosze/szukaj?q=HM");
    pokaz();
    await screen.findByRole("button", { name: /Z-14/ });
    await userEvent.type(screen.getByLabelText("Szukaj towaru w koszach"), "HM");
    expect(await screen.findByText("Serwer nie odpowiada")).toBeInTheDocument();
    expect(screen.queryByText(/Nic w koszach nie pasuje/)).toBeNull();
  });
});
