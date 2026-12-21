import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PrzypomnienieAutomatu } from "../api/typy";
import { PrzypomnieniaAutomatu, wstawDoOdpowiedzi } from "./PrzypomnieniaAutomatu";

/* ── Przypomnienia automatu w cieniu ─────────────────────────────────────────
   Gwarancje: automat niczego nie wysyła, wstawienie nie zjada tekstu agenta,
   a uwaga dla biura nie ma przycisku, bo nie ma czego wstawić. */

const DO_KLIENTA: PrzypomnienieAutomatu = {
  rodzaj: "dowody", do: "klient", tresc: "Prosimy o zdjęcie uszkodzenia.",
  powod: "Klient nie dołączył zdjęć.",
};
const DO_BIURA: PrzypomnienieAutomatu = {
  rodzaj: "termin", do: "biuro", tresc: null, powod: "Na decyzję został 1 dzień.",
};

const pokaz = (p: Partial<React.ComponentProps<typeof PrzypomnieniaAutomatu>> = {}) => {
  const onWstaw = vi.fn();
  render(<PrzypomnieniaAutomatu przypomnienia={[DO_KLIENTA, DO_BIURA]} szkic=""
    czatAktywny onWstaw={onWstaw} {...p} />);
  return onWstaw;
};

describe("PrzypomnieniaAutomatu", () => {
  it("do klienta: powód, treść i przycisk, który podaje tekst do pola", async () => {
    const onWstaw = pokaz();
    expect(screen.getByText("Automat napisałby teraz")).toBeInTheDocument();
    expect(screen.getByText(/Klient nie dołączył zdjęć/)).toBeInTheDocument();
    expect(screen.getByText("Prosimy o zdjęcie uszkodzenia.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Wstaw do odpowiedzi" }));
    expect(onWstaw).toHaveBeenCalledWith("Prosimy o zdjęcie uszkodzenia.");
  });

  it("wstawienie dokleja pod tekst agenta, nie zastępuje go", async () => {
    const onWstaw = pokaz({ szkic: "Dzień dobry,\n" });
    await userEvent.click(screen.getByRole("button", { name: "Wstaw do odpowiedzi" }));
    expect(onWstaw).toHaveBeenCalledWith("Dzień dobry,\n\nProsimy o zdjęcie uszkodzenia.");
    expect(wstawDoOdpowiedzi("  ", "X")).toBe("X");
  });

  it("treść już w polu — przycisk znika, żeby nie dokleić jej drugi raz", () => {
    pokaz({ szkic: "Dzień dobry. Prosimy o zdjęcie uszkodzenia. Pozdrawiamy" });
    expect(screen.queryByRole("button", { name: "Wstaw do odpowiedzi" })).not.toBeInTheDocument();
    expect(screen.getByText("Ten tekst stoi już w odpowiedzi.")).toBeInTheDocument();
  });

  it("do biura: samo zdanie uwagi, bez przycisku", () => {
    pokaz({ przypomnienia: [DO_BIURA] });
    expect(screen.getByText(/Na decyzję został 1 dzień/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText("Automat napisałby teraz")).not.toBeInTheDocument();
  });

  it("zamknięta rozmowa: tekstu do klienta nie ma dokąd wstawić, uwaga zostaje", () => {
    pokaz({ czatAktywny: false });
    expect(screen.queryByText("Automat napisałby teraz")).not.toBeInTheDocument();
    expect(screen.getByText(/Na decyzję został 1 dzień/)).toBeInTheDocument();
  });

  it("brak pola i pusta lista nie rysują niczego", () => {
    const { container } = render(<PrzypomnieniaAutomatu szkic="" czatAktywny onWstaw={() => {}} />);
    expect(container).toBeEmptyDOMElement();
    const pusta = render(<PrzypomnieniaAutomatu przypomnienia={[]} szkic="" czatAktywny onWstaw={() => {}} />);
    expect(pusta.container).toBeEmptyDOMElement();
  });

  it("nie mówi o Copilocie — to reguły automatu, nie model", () => {
    pokaz();
    expect(screen.queryByText(/Copilot/)).not.toBeInTheDocument();
  });
});
