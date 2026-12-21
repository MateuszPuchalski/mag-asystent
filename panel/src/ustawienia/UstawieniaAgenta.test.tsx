import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UstawieniaAgenta as Dane } from "../api/agent";
import { atrapaZapisow } from "../test/zapisy";
import { naruszeniaWcag } from "../test/dostepnosc";
import { UstawieniaAgenta, kluczeZeSzkicu } from "./UstawieniaAgenta";

/* ── Ustawienia agenta ───────────────────────────────────────────────────────
   Pilnujemy czterech rzeczy: otwarcie nic nie zapisuje, zmiany idą razem
   jednym zapisem i tylko te, które się różnią, „Sam” stoi tylko przy
   kategorii przejrzanej w kodzie, a biuro patrzy, ale nie przełącza. */

const DANE: Dane = {
  kategorie: [
    { kategoria: "ORDER_STATUS", tryb: "sam", samMozliwe: true, ocenionych: 212, zgodnych: 204 },
    { kategoria: "RETURN", tryb: "cien", samMozliwe: true, ocenionych: 37, zgodnych: 22 },
    { kategoria: "COMPLAINT", tryb: "cien", samMozliwe: false, ocenionych: 0, zgodnych: 0 },
    { kategoria: "INVOICE", tryb: "ty", samMozliwe: false, ocenionych: 0, zgodnych: 0 },
  ],
  naGodzine: 10,
  werdykt: { uznanieDoZl: 50, sufitZl: 300, znanaWadaUznanych: 3 },
  styl: { proponujTowar: true, potrzebne: true, wskazowki: "" },
  sufitWskazowek: 500,
  lekcje: [{ id: 7, kategoria: "PRODUCT_QUESTION", tagi: ["okazja"], komentarz: "Zaproponuj pilnik.",
    at: "2026-12-21T13:02:00Z", przez: "Mateusz" }],
};

function pokaz(admin: boolean) {
  const stan = atrapaZapisow((url) => (url === "/api/obsluga/agent" ? DANE : undefined),
    (url) => (url.endsWith("/zbiorczo")
      ? { status: 200, cialo: { ok: true, klucze: [], restart: "reczny" } } : undefined));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><UstawieniaAgenta admin={admin} /></QueryClientProvider>);
  return stan;
}

const grupa = (n: string) => screen.getByRole("radiogroup", { name: `Kto odpowiada: ${n}` });

describe("Ustawienia agenta", () => {
  it("otwarcie nic nie zapisuje, a tryby stoją jak na serwerze", async () => {
    const stan = pokaz(true);
    await screen.findByRole("heading", { name: "Kto odpowiada" });
    expect(within(grupa("Status zamówienia")).getByRole("radio", { name: "Sam" })).toHaveAttribute("aria-checked", "true");
    expect(within(grupa("Faktura")).getByRole("radio", { name: "Ty" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Bez zmian" })).toBeDisabled();
    expect(stan.wyslane).toEqual([]);
    expect(stan.nieznane).toEqual([]);
    expect(await naruszeniaWcag()).toBe("");
  });

  it("„Sam” tylko przy kategorii przejrzanej w kodzie; zgodność poniżej 80% świeci", async () => {
    pokaz(true);
    await screen.findByRole("heading", { name: "Kto odpowiada" });
    expect(within(grupa("Reklamacja")).getByRole("radio", { name: "Sam" })).toBeDisabled();
    expect(within(grupa("Zwrot")).getByRole("radio", { name: "Sam" })).toBeEnabled();
    expect(screen.getByText("59%")).toHaveClass("text-ranga-zle");
    expect(screen.getByText("96%")).not.toHaveClass("text-ranga-zle");
  });

  it("zmiany idą razem, jednym zapisem, tylko te, które się różnią", async () => {
    const stan = pokaz(true);
    await screen.findByRole("heading", { name: "Kto odpowiada" });
    await userEvent.click(within(grupa("Zwrot")).getByRole("radio", { name: "Ty" }));
    await userEvent.click(within(grupa("Status zamówienia")).getByRole("radio", { name: "Cień" }));
    await userEvent.clear(screen.getByRole("textbox", { name: /nigdy powyżej/ }));
    await userEvent.type(screen.getByRole("textbox", { name: /nigdy powyżej/ }), "250");
    await userEvent.click(screen.getByRole("button", { name: "Zapisz zmiany (3)" }));
    await waitFor(() => expect(stan.wyslane).toEqual(["POST /api/biuro/konfiguracja/zbiorczo"]));
    const wywolanie = (fetch as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls
      .find(([u]) => u.endsWith("/zbiorczo"))!;
    expect(JSON.parse(String(wywolanie[1].body)).zmiany).toEqual([
      { klucz: "PRZEPLYW_NA_ZYWO", wartosc: null },
      { klucz: "AGENT_TRYBY", wartosc: "INVOICE=ty,RETURN=ty" },
      { klucz: "WERDYKT_SUFIT_ZL", wartosc: "250" },
    ]);
    expect(await screen.findByRole("status")).toHaveTextContent(/Zapisane w pliku/);
  });

  it("biuro patrzy, ale nie przełącza; lekcję usuwa", async () => {
    const stan = pokaz(false);
    await screen.findByRole("heading", { name: "Kto odpowiada" });
    expect(within(grupa("Zwrot")).getByRole("radio", { name: "Ty" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Zapisz/ })).toBeNull();
    expect(screen.getByText(/zmienia administrator/)).toBeInTheDocument();
    const lekcja = within(screen.getByRole("list", { name: "Lekcje agenta" })).getByRole("listitem");
    expect(lekcja).toHaveTextContent("Pominął okazję do sprzedaży. Zaproponuj pilnik.");
    await userEvent.click(within(lekcja).getByRole("button", { name: "Usuń" }));
    await waitFor(() => expect(stan.wyslane).toEqual(["DELETE /api/obsluga/agent/lekcje/7"]));
  });
});

describe("klucze ze szkicu", () => {
  it("cień nie zapisuje się nigdzie, pusta lista wraca do domyślnej", () => {
    const k = kluczeZeSzkicu({ tryby: { A: "cien" }, naGodzine: "10", uznanie: "50,5", sufit: "300", wada: "3",
      proponuj: false, potrzebne: true, wskazowki: "  krótko \n i  konkretnie " });
    expect(k.PRZEPLYW_NA_ZYWO).toBeNull();
    expect(k.AGENT_TRYBY).toBeNull();
    expect(k.WERDYKT_UZNANIE_DO_ZL).toBe("50.5");
    expect(k.AGENT_PROPONUJ_TOWAR).toBe("0");
    expect(k.AGENT_WSKAZOWKI).toBe("krótko i konkretnie");
  });
});
