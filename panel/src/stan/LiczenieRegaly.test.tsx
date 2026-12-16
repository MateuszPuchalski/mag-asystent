import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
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
   3. Regały grupują się po wieku słowem, nie samą barwą. */

const TERAZ = Date.parse("2026-12-16T09:00:00.000Z");
const ADRES: UsunietyAdres = { czescId: 9, twId: 5, symbol: "DON-30", nazwa: "Donica 30 cm", lokalizacja: "B02-01-01",
  at: "2026-12-16T08:00:00.000Z", przez: "Marek", status: "pending" };

function pokaz(el: React.ReactElement) {
  const stan = atrapaZapisow((url) => {
    if (url === "/api/liczenie/usuniete-adresy") return { adresy: [ADRES] };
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
afterEach(() => { vi.unstubAllGlobals(); });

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
    expect(within(mapa).getByRole("img", { name: "A01-01-01: nigdy nie liczona" })).toBeTruthy();
    expect(within(mapa).getByRole("img", { name: /^B02-01-01: liczona / })).toBeTruthy();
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
});
