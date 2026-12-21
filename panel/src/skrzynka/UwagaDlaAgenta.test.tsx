import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UwagaDlaAgenta } from "./UwagaDlaAgenta";

/* ── Uwaga dla agenta pod szkicem ───────────────────────────────────────────
   Pilnujemy: otwarcie niczego nie zapisuje, pusta uwaga nie ma przycisku
   zapisu, a zapis niesie znaczniki i komentarz do trasy uwagi.            */

let zapisy: Array<{ url: string; metoda: string; cialo: unknown }> = [];
beforeEach(() => {
  zapisy = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    zapisy.push({ url, metoda: init?.method ?? "GET", cialo: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ uwaga: { id: 1 } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const pokaz = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <UwagaDlaAgenta rozmowaId={7} /></QueryClientProvider>);

describe("uwaga dla agenta", () => {
  it("sam komentarz, bez znacznika, też jest uwagą", async () => {
    pokaz();
    fireEvent.click(screen.getByRole("button", { name: /Ocena dla agenta/ }));
    fireEvent.change(screen.getByLabelText("Komentarz dla agenta"), { target: { value: "dobra odpowiedź" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz uwagę" }));
    await waitFor(() => expect(zapisy).toHaveLength(1));
    expect(zapisy[0]!.cialo).toEqual({ tagi: [], komentarz: "dobra odpowiedź" });
  });

  it("otwarcie niczego nie zapisuje, a pusta uwaga nie daje się zapisać", () => {
    pokaz();
    fireEvent.click(screen.getByRole("button", { name: /Ocena dla agenta/ }));
    expect(screen.getByRole("button", { name: "Zapisz uwagę" })).toBeDisabled();
    expect(zapisy).toEqual([]);
  });

  it("pominięta okazja zmienia pytanie i idzie do trasy razem z komentarzem", async () => {
    pokaz();
    fireEvent.click(screen.getByRole("button", { name: /Ocena dla agenta/ }));
    const okazja = screen.getByRole("button", { name: "Pominął okazję do sprzedaży" });
    fireEvent.click(okazja);
    expect(okazja).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByLabelText("Komentarz dla agenta"),
      { target: { value: "filtr powietrza" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz uwagę" }));
    await waitFor(() => expect(zapisy).toHaveLength(1));
    expect(zapisy[0]).toEqual({ url: "/api/obsluga/copilot/szkic/7/uwaga", metoda: "POST",
      cialo: { tagi: ["okazja"], komentarz: "filtr powietrza" } });
    expect(await screen.findByRole("status")).toHaveTextContent(/Zapisane/);
  });
});
