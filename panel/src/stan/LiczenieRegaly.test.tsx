import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PokrycieRegalow, UsunieteAdresy, ukladRegalow, wiekRegalu } from "./LiczenieRegaly";
import type { UsunietyAdres } from "../api/stan";
import { atrapaZapisow } from "../test/zapisy";

/* ── Regały w cyklu i adresy zdjęte zerem ──────────────────────────────
   Gwarancje:
   1. Otwarcie obu sekcji to sam odczyt, zero zapisu.
   2. Przywrócenie adresu to jeden POST bez ciała na właściwy wiersz.
   3. Regały grupują się po wieku słowem, nie samą barwą.
   4. Klik półki czyta jej towary jednym GET-em, bez zapisu.
   5. Pusta lista zdjętych adresów to jedna linia bez tabeli. */

const TERAZ = Date.parse("2026-12-16T09:00:00.000Z");
const ADRES: UsunietyAdres = { czescId: 9, twId: 5, symbol: "DON-30", nazwa: "Donica 30 cm", lokalizacja: "B02-01-01",
  at: "2026-12-16T08:00:00.000Z", przez: "Marek", status: "pending" };

let adresy: UsunietyAdres[] = [ADRES];

function pokaz(el: React.ReactElement) {
  const stan = atrapaZapisow((url) => {
    if (url === "/api/liczenie/usuniete-adresy") return { adresy };
    if (/^\/api\/products\/\d+\/zdjecie$/.test(url)) return {};
    if (url === "/api/liczenie/polka/B02-01-01") return { kod: "B02-01-01", towary: [
      { twId: 5, symbol: "DON-30", nazwa: "Donica 30 cm", unit: "szt.", stanSgt: 6,
        tu: { ilosc: 4, at: "2026-12-16T08:00:00.000Z", przez: "Marek" },
        porownanie: { policzono: 4, oczekiwano: 6, at: "2026-12-16T08:00:00.000Z" } },
      { twId: 6, symbol: "DON-40", nazwa: "Donica 40 cm", unit: "szt.", stanSgt: 2, tu: null, porownanie: null },
    ] };
    if (url === "/api/liczenie/regaly") return { regaly: [
      { kod: "A01-01-01", ostatnio: null },
      { kod: "C03-01-01", ostatnio: "2025-01-10T09:00:00.000Z" },
      { kod: "B02-01-01", ostatnio: new Date(Date.now() - 86_400_000).toISOString() },
    ] };
    return undefined;
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>{el}</QueryClientProvider>);
  return stan;
}
afterEach(() => { vi.unstubAllGlobals(); adresy = [ADRES]; });

describe("Liczenie regałami w panelu", () => {
  it("wiek regału: nigdy, ponad rok, w roku, świeży", () => {
    expect(wiekRegalu({ kod: "X", ostatnio: null }, TERAZ)).toBe("nigdy");
    expect(wiekRegalu({ kod: "X", ostatnio: "2025-10-01T09:00:00.000Z" }, TERAZ)).toBe("ponad_rok");
    expect(wiekRegalu({ kod: "X", ostatnio: "2026-09-01T09:00:00.000Z" }, TERAZ)).toBe("w_roku");
    expect(wiekRegalu({ kod: "X", ostatnio: "2026-12-10T09:00:00.000Z" }, TERAZ)).toBe("swiezy");
  });

  it("układ: regał → sekcja → półka, śmieciowe kody osobno, liczby wieku", () => {
    const u = ukladRegalow([
      { kod: "A01-02-01", ostatnio: null },
      { kod: "A01-01-02", ostatnio: "2026-12-10T09:00:00.000Z" },
      { kod: "A01-01-01", ostatnio: null },
      { kod: "A10-01-01", ostatnio: "2025-01-01T09:00:00.000Z" },
      { kod: "A2-01-01", ostatnio: null },
      { kod: "PAL-042", ostatnio: null },
      { kod: "16,8", ostatnio: null }, { kod: "0", ostatnio: null }, { kod: "A", ostatnio: null },
    ], TERAZ);
    expect(u.rzedy.map((r) => r.regal)).toEqual(["A01", "A2", "A10", "PAL"]);
    expect(u.rzedy[0].sekcje.map((s) => [s.sekcja, s.polki.map((p) => p.kod)])).toEqual([
      ["01", ["A01-01-01", "A01-01-02"]], ["02", ["A01-02-01"]]]);
    expect([u.rzedy[0].policzone, u.rzedy[0].wszystkich]).toEqual([1, 3]);
    expect(u.inne.map((r) => r.kod)).toEqual(["0", "16,8", "A"]);
    expect(u.liczby).toEqual({ swiezy: 1, w_roku: 0, ponad_rok: 1, nigdy: 4 });
    expect(u.strefy.map((s) => [s.strefa, s.rzedy.map((r) => r.regal)])).toEqual([
      ["A", ["A01", "A2", "A10"]], ["PAL", ["PAL"]]]);
    expect(u.strefy[0].liczby).toEqual({ swiezy: 1, w_roku: 0, ponad_rok: 1, nigdy: 3 });
  });

  it("mapa: strefa rozwija regały, regał rozwija półki, bez zapisu", async () => {
    const stan = pokaz(<PokrycieRegalow />);
    const mapa = await screen.findByRole("list", { name: "Mapa regałów" });
    expect(within(mapa).getAllByText(/^Strefa /).map((e) => e.textContent)).toEqual(["Strefa A", "Strefa B", "Strefa C"]);
    expect(within(mapa).getAllByText(/% liczone/)[0].textContent).toBe("0% liczone · 1 nigdy z 1");
    await userEvent.click(within(mapa).getByText("Strefa B"));
    await userEvent.click(within(mapa).getByText("B02"));
    expect(within(mapa).getByRole("button", { name: "A01-01-01: nigdy nie liczona" })).toBeTruthy();
    expect(within(mapa).getByRole("button", { name: /^B02-01-01: liczona / })).toHaveTextContent("01-01");
    expect(screen.getByText(/Liczone nigdy/).textContent).toContain("1");
    expect(stan.wyslane).toEqual([]);
    expect(stan.nieznane).toEqual([]);
  });

  it("przywrócenie adresu to jeden POST bez ciała", async () => {
    const stan = pokaz(<UsunieteAdresy />);
    expect(await screen.findByText("DON-30")).toBeTruthy();
    expect(screen.getByText("czeka na Subiekta")).toBeTruthy();
    expect(stan.wyslane).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Przywróć adres" }));
    expect(stan.wyslane).toEqual(["POST /api/liczenie/usuniete-adresy/9/przywroc"]);
  });

  it("klik półki pokazuje jej towary: liczba stąd, stan i różnica towaru, zero zapisu", async () => {
    const stan = pokaz(<PokrycieRegalow />);
    const mapa = await screen.findByRole("list", { name: "Mapa regałów" });
    await userEvent.click(within(mapa).getByText("Strefa B"));
    await userEvent.click(within(mapa).getByText("B02"));
    const polka = within(mapa).getByRole("button", { name: /^B02-01-01: liczona / });
    expect(polka).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(polka);
    expect(polka).toHaveAttribute("aria-pressed", "true");
    const wiersz = (await within(mapa).findByText("DON-30")).closest("tr") as HTMLElement;
    expect(wiersz).toHaveTextContent("4 szt.");
    expect(wiersz).toHaveTextContent("Marek");
    expect(wiersz).toHaveTextContent("−2 szt.");
    await waitFor(() => expect(within(wiersz).getByRole("img", { name: "Donica 30 cm" })).toBeTruthy());
    const pusty = within(mapa).getByText("DON-40").closest("tr") as HTMLElement;
    expect(pusty).toHaveTextContent("nigdy");
    expect(pusty).toHaveTextContent("jeszcze nie porównano");
    expect(stan.wyslane).toEqual([]);
    expect(stan.nieznane).toEqual([]);
    await userEvent.click(polka);
    expect(within(mapa).queryByText("DON-30")).toBeNull();
  });

  it("pusta lista zdjętych adresów to jedna linia, bez tabeli i opisu", async () => {
    adresy = [];
    pokaz(<UsunieteAdresy />);
    expect(await screen.findByText(/żadne zero nie zdjęło adresu/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/Przywrócenie dopisuje regał/)).toBeNull();
  });
});
