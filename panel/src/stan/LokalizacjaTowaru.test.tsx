import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LokalizacjaTowaru } from "./LokalizacjaTowaru";
import { atrapaZapisow } from "../test/zapisy";

/* ── Zmiana lokalizacji z inwentaryzacji ───────────────────────────────
   Gwarancje:
   1. Zamknięty przycisk nie czyta karty i niczego nie zapisuje.
   2. Każda akcja to jeden POST z akcją serwera: add, replace, remove, promote.
   3. „Przenieś tylko tu” w formularzu nie wysyła dopisania.
   4. Zmiana w kolejce blokuje następną i mówi, co czeka. */

let karta: Record<string, unknown> = {};
const KARTA = { id: 5, sym: "DON-30", name: "Donica 30 cm", ean: null, unit: "szt.", locs: ["A01-01-01", "B02-01-01"],
  mag: { stan: 3, rez: 0, avail: 3 }, magazyny: [], pendingLocs: [] };

function pokaz() {
  const stan = atrapaZapisow((url) => (url === "/api/products/5" ? karta : undefined),
    (url) => (url === "/api/products/5/location" ? { status: 200, cialo: { queueId: 7 } } : undefined));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><LokalizacjaTowaru twId={5} symbol="DON-30" /></QueryClientProvider>);
  return stan;
}
const cialo = () => vi.mocked(fetch).mock.calls.filter(([, i]) => i?.method === "POST").map(([, i]) => JSON.parse(String(i!.body)));
afterEach(() => { vi.unstubAllGlobals(); karta = KARTA; });
karta = KARTA;

describe("Lokalizacja towaru z inwentaryzacji", () => {
  it("zamknięte otwarcie nie czyta karty i nie robi zapisu", () => {
    const stan = pokaz();
    expect(screen.getByRole("button", { name: "Lokalizacja" })).toHaveAttribute("aria-expanded", "false");
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(stan.wyslane).toEqual([]);
  });

  it("dopisanie, przeniesienie, usunięcie i podstawowa to po jednym POST-cie z właściwą akcją", async () => {
    const stan = pokaz();
    await userEvent.click(screen.getByRole("button", { name: "Lokalizacja" }));
    expect(await screen.findByText("A01-01-01")).toBeInTheDocument();
    expect(stan.wyslane).toEqual([]);

    await userEvent.type(screen.getByRole("textbox", { name: "Nowy adres DON-30" }), "c01-01-01{Enter}");
    expect(await screen.findByText("Zmiana poszła do kolejki Subiekta.")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Nowy adres DON-30" }), "c02-01-01");
    await userEvent.click(screen.getByRole("button", { name: "Przenieś tylko tu" }));
    await screen.findByText("Zmiana poszła do kolejki Subiekta.");
    await userEvent.click(screen.getByRole("button", { name: "Usuń: A01-01-01" }));
    await userEvent.click(screen.getByRole("button", { name: "Ustaw jako podstawową: B02-01-01" }));

    expect(stan.wyslane).toEqual(Array(4).fill("POST /api/products/5/location"));
    expect(cialo()).toEqual([
      { action: "add", value: "C01-01-01" },
      { action: "replace", value: "C02-01-01" },
      { action: "remove", value: "A01-01-01" },
      { action: "promote", value: "B02-01-01" },
    ]);
  });

  it("zmiana w kolejce blokuje następną i mówi, co czeka", async () => {
    karta = { ...KARTA, pendingLocs: [{ code: "C01-01-01", kind: "add", status: "pending" }] };
    pokaz();
    await userEvent.click(screen.getByRole("button", { name: "Lokalizacja" }));
    expect(await screen.findByText(/W kolejce do Subiekta: \+C01-01-01/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usuń: A01-01-01" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Nowy adres DON-30" })).toBeDisabled();
  });
});
