import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PokrycieRegalow, UsunieteAdresy, wiekRegalu } from "./LiczenieRegaly";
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

  it("regały w grupach po wieku, bez zapisu", async () => {
    const stan = pokaz(<PokrycieRegalow />);
    const nigdy = await screen.findByRole("list", { name: "Nigdy nie liczone" });
    expect(within(nigdy).getByText("A01-01-01")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Liczone ponad rok temu" })).getByText("C03-01-01")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Liczone w ostatnich 30 dniach" })).getByText("B02-01-01")).toBeTruthy();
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
