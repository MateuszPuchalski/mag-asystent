import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { atrapaZapisow } from "../test/zapisy";
import { Inwentaryzacja } from "./Inwentaryzacja";

/* ── Ekran „Inwentaryzacja” ─────────────────────────────────────────────
   Gwarancje:
   1. Otwarcie to trzy odczyty i zero zapisu.
   2. Postęp i mapa stoją na górze, żeby nie trzeba było do nich przewijać.
   Zachowanie samych sekcji testują `stan/Liczenie.test.tsx`
   i `stan/LiczenieRegaly.test.tsx`. */

function pokaz() {
  const stan = atrapaZapisow((url) => {
    if (/^\/api\/products\/\d+\/zdjecie$/.test(url)) return {};
    if (url === "/api/liczenie/roznice") return { roznice: [], podsumowanie: {
      wCyklu: 0, policzone30d: 0, zgodne30d: 0, pokryte: 0, nigdy: 0,
      cyklOd: "2026-12-01T09:00:00.000Z", termin: "2028-11-30T09:00:00.000Z", tempo: 0, potrzeba: 0 } };
    if (url === "/api/liczenie/usuniete-adresy") return { adresy: [] };
    if (url === "/api/liczenie/regaly") return { regaly: [{ kod: "A01-01-01", ostatnio: null }] };
    return undefined;
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><MemoryRouter><Inwentaryzacja /></MemoryRouter></QueryClientProvider>);
  return stan;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("Inwentaryzacja", () => {
  it("otwarcie ekranu to sam odczyt: zero zapisu i żadnego nieznanego adresu", async () => {
    const stan = pokaz();
    expect(await screen.findByText("Brak różnic do rozliczenia.")).toBeInTheDocument();
    expect(await screen.findByText(/żadne zero nie zdjęło adresu/)).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Mapa regałów" })).toBeInTheDocument();
    expect(stan.wyslane).toEqual([]);
    expect(stan.nieznane).toEqual([]);
  });

  it("postęp i mapa regałów na górze, różnice i zdjęte adresy pod nimi", async () => {
    pokaz();
    expect(screen.getByRole("heading", { level: 1, name: "Inwentaryzacja" })).toBeInTheDocument();
    await screen.findByRole("progressbar", { name: "Pokrycie cyklu dwóch lat" });
    const sekcje = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(sekcje).toEqual(["Postęp cyklu", "Regały w cyklu", "Różnice z liczenia (0)", "Adresy zdjęte zerem przy liczeniu"]);
  });
});
