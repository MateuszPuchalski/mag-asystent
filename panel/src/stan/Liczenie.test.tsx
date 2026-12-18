import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LiczenieCykliczne, PostepCyklu, csvRoznic, rozpisOczekiwanego, tempoWystarcza, wskazowki } from "./Liczenie";
import type { PostepLiczenia, RoznicaLiczenia } from "../api/stan";
import { atrapaZapisow } from "../test/zapisy";

/* ── Liczenie cykliczne na ekranie inwentaryzacji ──────────────────────
   Gwarancje:
   1. Otwarcie sekcji to sam odczyt różnic, zero zapisu.
   2. Przeliczenie idzie bez ciała, rozliczenie wyłącznie z uwagą.
   3. Otwarte zadanie zastępuje przycisk swoim statusem.
   4. Wskazówki: rezerwacja przy braku i ruch stanu od liczenia. */

const WIERSZ: RoznicaLiczenia = {
  id: 5, twId: 77, symbol: "RP-4120", nazwa: "Róża pnąca", unit: "szt.", lokalizacja: "A01-02-03",
  policzono: 7, oczekiwano: 10, stanSgt: 12, rezSgt: 3, wKolejce: -2, zebraneNiewydane: 0, roznica: -3, stanTeraz: 9,
  at: "2026-12-14T09:00:00.000Z", przez: "Marek", zadanieId: null, zadanieStatus: null,
};
const ZLECONY: RoznicaLiczenia = { ...WIERSZ, id: 6, symbol: "RP-9", policzono: 4, oczekiwano: 2, stanSgt: 2,
  rezSgt: 0, wKolejce: 0, roznica: 2, stanTeraz: 2, zadanieId: 31, zadanieStatus: "w_toku" };

let roznice: RoznicaLiczenia[] = [WIERSZ, ZLECONY];
const POSTEP: PostepLiczenia = { wCyklu: 40, policzone30d: 12, zgodne30d: 10, pokryte: 10, nigdy: 30,
  cyklOd: "2026-12-01T09:00:00.000Z", termin: "2028-11-30T09:00:00.000Z", tempo: 0.4, potrzeba: 1 };
function pokaz(el: React.ReactElement = <LiczenieCykliczne />) {
  const stan = atrapaZapisow((url) => /^\/api\/products\/\d+\/zdjecie$/.test(url) ? {} : url === "/api/liczenie/roznice"
    ? { roznice, podsumowanie: POSTEP } : undefined);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>{el}</QueryClientProvider>);
  return stan;
}
afterEach(() => { vi.unstubAllGlobals(); roznice = [WIERSZ, ZLECONY]; });

const wiersz = (symbol: string) => screen.getByText(symbol).closest("tr") as HTMLElement;

describe("Liczenie cykliczne", () => {
  it("CSV różnic: BOM, średniki i liczby z przecinkiem, tak czyta je Excel PL", () => {
    const csv = csvRoznic([{ ...WIERSZ, nazwa: 'Róża "Flammentanz"', policzono: 2.5 }, ZLECONY]);
    const linie = csv.split("\r\n");
    expect(linie[0]).toBe("\uFEFFsymbol;nazwa;lokalizacja;jednostka;policzono;oczekiwano;roznica;stan_subiekt;"
      + "mm_w_kolejce;zebrane_bez_dokumentu;rezerwacja;stan_teraz;liczyl;kiedy;przeliczenie");
    expect(linie[1]).toContain('"RP-4120";"Róża ""Flammentanz""";"A01-02-03";"szt.";2,5;10;-3;12;-2;0;3;9;"Marek";');
    expect(linie[2].endsWith('"hala przelicza"')).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("przycisk CSV pobiera plik bez żadnego zapisu", async () => {
    const stan = pokaz();
    const klik = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    await userEvent.click(await screen.findByRole("button", { name: /CSV/ }));
    expect(klik).toHaveBeenCalledTimes(1);
    expect(stan.wyslane).toEqual([]);
    klik.mockRestore();
  });

  it("bez różnic nie ma przycisku CSV", async () => {
    roznice = [];
    pokaz();
    await screen.findByText("Brak różnic do rozliczenia.");
    expect(screen.queryByRole("button", { name: /CSV/ })).toBeNull();
  });

  it("otwarcie czyta różnice i niczego nie zapisuje", async () => {
    const stan = pokaz();
    expect(await screen.findByText("RP-4120")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Różnice z liczenia (2)" })).toBeInTheDocument();
    expect(stan.wyslane).toEqual([]);
    expect(stan.nieznane).toEqual([]);
  });

  it("wiersz rozpisuje oczekiwane, różnicę ze znakiem i wskazówki", async () => {
    pokaz();
    const w = within(await screen.findByText("RP-4120").then(() => wiersz("RP-4120")));
    expect(w.getByText("7 / 10 szt.")).toBeInTheDocument();
    expect(w.getByText("Subiekt 12 −2 MM w kolejce")).toBeInTheDocument();
    expect(w.getByText("−3 szt.")).toBeInTheDocument();
    expect(w.getByText(/towar zebrany do zamówienia/)).toBeInTheDocument();
    expect(w.getByText("Stan od liczenia zmienił się na 9 szt.")).toBeInTheDocument();
    expect(w.getByText("Marek")).toBeInTheDocument();
  });

  it("postęp mówi pokrycie, termin i ostrzega, gdy tempo nie zdąży", async () => {
    pokaz(<PostepCyklu />);
    expect(await screen.findByRole("progressbar", { name: "Pokrycie cyklu dwóch lat" })).toHaveAttribute("aria-valuetext", "25%");
    expect(screen.getByText(/Pierwszy cykl trzeba zamknąć do 2028-11-30/)).toBeInTheDocument();
    expect(screen.getByText(/Przy tym tempie cykl nie zdąży/)).toBeInTheDocument();
    expect(screen.getByText(/W 30 dniach policzono 12, zgodnych: 10/)).toBeInTheDocument();
    expect(tempoWystarcza({ ...POSTEP, tempo: 1 })).toBe(true);
    expect(tempoWystarcza({ ...POSTEP, pokryte: 40, potrzeba: 0, tempo: 0 })).toBe(true);
  });

  it("nadwyżka i niezmieniony stan nie podsuwają wskazówek", () => {
    expect(wskazowki(ZLECONY)).toEqual([]);
    expect(wskazowki({ ...WIERSZ, rezSgt: 2 })).toEqual(["Stan od liczenia zmienił się na 9 szt."]);
    expect(rozpisOczekiwanego(ZLECONY)).toBe("Subiekt 2");
    expect(rozpisOczekiwanego({ ...WIERSZ, zebraneNiewydane: 3 })).toBe("Subiekt 12 −2 MM w kolejce −3 zebrane bez dokumentu");
  });

  it("otwarte zadanie pokazuje status zamiast drugiego zlecenia", async () => {
    pokaz();
    await screen.findByText("RP-9");
    const w = within(wiersz("RP-9"));
    expect(w.getByText("hala przelicza")).toBeInTheDocument();
    expect(w.queryByRole("button", { name: "Zleć przeliczenie" })).toBeNull();
    expect(w.getByRole("button", { name: "Rozlicz" })).toBeInTheDocument();
  });

  it("przeliczenie idzie bez ciała i bez typu treści", async () => {
    const wywolania: RequestInit[] = [];
    const stan = pokaz();
    await screen.findByText("RP-4120");
    const fetchAtrapa = globalThis.fetch as ReturnType<typeof vi.fn>;
    await userEvent.click(within(wiersz("RP-4120")).getByRole("button", { name: "Zleć przeliczenie" }));
    await waitFor(() => expect(stan.wyslane).toEqual(["POST /api/liczenie/5/przelicz"]));
    for (const [, init] of fetchAtrapa.mock.calls) if (init?.method === "POST") wywolania.push(init);
    expect(wywolania[0].body).toBeUndefined();
    expect(new Headers(wywolania[0].headers).has("content-type")).toBe(false);
  });

  it("rozliczenie bez uwagi nie wychodzi, z uwagą idzie jednym zapisem", async () => {
    const stan = pokaz();
    await screen.findByText("RP-4120");
    await userEvent.click(within(wiersz("RP-4120")).getByRole("button", { name: "Rozlicz" }));
    await userEvent.click(screen.getByRole("button", { name: "Zapisz rozliczenie" }));
    expect(await screen.findByText("Napisz, jak rozliczono różnicę.")).toBeInTheDocument();
    expect(stan.wyslane).toEqual([]);
    await userEvent.type(screen.getByLabelText("Jak rozliczono różnicę RP-4120"), "korekta PW 12/2026");
    await userEvent.click(screen.getByRole("button", { name: "Zapisz rozliczenie" }));
    await waitFor(() => expect(stan.wyslane).toEqual(["POST /api/liczenie/5/rozlicz"]));
    const fetchAtrapa = globalThis.fetch as ReturnType<typeof vi.fn>;
    const post = fetchAtrapa.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(post[1].body as string)).toEqual({ uwaga: "korekta PW 12/2026" });
  });

  it("brak danych to błąd, nie zdanie z zerami", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Różnice z liczenia rozstrzyga biuro" }), { status: 403 })));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><LiczenieCykliczne /></QueryClientProvider>);
    expect(await screen.findByText(/rozstrzyga biuro/)).toBeInTheDocument();
    expect(screen.queryByText(/W 30 dniach/)).toBeNull();
  });
});
