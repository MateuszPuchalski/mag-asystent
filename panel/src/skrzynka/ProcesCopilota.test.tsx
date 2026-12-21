import { describe, expect, test } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ProcesCopilota, SprawdzPrzedWyslaniem } from "./ProcesCopilota";
import type { TwierdzenieCopilota } from "../api/typy";

/* ── Okno „Skąd to wiem" ─────────────────────────────────────────────────────
   Testy pilnują umowy, którą właściciel postawił, zdejmując zakaz wiedzy
   własnej: „pełna swoboda, ale niech przy tym załącza źródła".

   Z tej umowy wynikają trzy rzeczy sprawdzalne na ekranie. Twierdzenie ma
   widoczne ŹRÓDŁO. Twierdzenie spoza bazy staje w liście „Sprawdź”, bo agent ma je
   przeczytać przed wysłaniem. Szkic w całości z bazy nie zabiera agentowi
   ani jednego ruchu.                                                        */

const t = (n: Partial<TwierdzenieCopilota> = {}): TwierdzenieCopilota => ({
  teza: "Gaźnik W09-0211 jest dziś na stanie",
  zrodlo: "fakty", odwolanie: "F1", pewnosc: "pewne", obnizona: false, ...n,
});

describe("okno procesu Copilota", () => {
  test("bez twierdzeń nie ma czego pokazywać — okno nie istnieje", () => {
    const { container } = render(<ProcesCopilota twierdzenia={[]} />);
    expect(container.firstChild).toBeNull();
  });

  test("szkic w całości z bazy zwija się i nie woła agenta plakietką", () => {
    render(<ProcesCopilota twierdzenia={[t(), t({ teza: "Pasuje do LC170430140-0001", odwolanie: "F3" })]} />);
    const przelacznik = screen.getByRole("button", { name: /Skąd to wiem/ });
    expect(przelacznik.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/do sprawdzenia/)).toBeNull();
  });

  test("zdanie z wiedzy modelu nie otwiera okna — woła o nie lista „Sprawdź”", () => {
    render(<ProcesCopilota twierdzenia={[
      t(),
      t({ teza: "Ten gaźnik zwykle ma gwint M10", zrodlo: "model", odwolanie: null, pewnosc: "niepewne" }),
    ]} />);
    const przelacznik = screen.getByRole("button", { name: /Skąd to wiem/ });
    expect(przelacznik.getAttribute("aria-expanded")).toBe("false");
    expect(przelacznik).toHaveTextContent("1 spoza bazy");
    fireEvent.click(przelacznik);
    expect(screen.getByText("z wiedzy modelu")).toBeTruthy();
    expect(screen.getByText("Ten gaźnik zwykle ma gwint M10")).toBeTruthy();
  });

  test("opis oferty jest osobnym źródłem, nie bazą — bo bywa starszy od towaru", () => {
    render(<ProcesCopilota twierdzenia={[
      t({ teza: "Średnica 46 mm", zrodlo: "oferta", odwolanie: "F4", pewnosc: "prawdopodobne" }),
    ]} />);
    fireEvent.click(screen.getByRole("button", { name: /Skąd to wiem/ }));
    expect(screen.getByText("z opisu oferty F4")).toBeTruthy();
  });

  test("obniżenie pewności widać, bo mówi coś o modelu, nie o części", () => {
    render(<ProcesCopilota twierdzenia={[
      t({ teza: "Pasuje do 340", zrodlo: "model", odwolanie: null, pewnosc: "niepewne", obnizona: true }),
    ]} />);
    expect(screen.getByText(/pewność obniżona przez serwer/)).toBeTruthy();
  });

  test("agent otwiera i zwija okno jednym kliknięciem", () => {
    render(<ProcesCopilota twierdzenia={[t({ zrodlo: "model", odwolanie: null })]} />);
    const przelacznik = screen.getByRole("button", { name: /Skąd to wiem/ });
    fireEvent.click(przelacznik);
    expect(przelacznik.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(przelacznik);
    expect(przelacznik.getAttribute("aria-expanded")).toBe("false");
  });
});

/* ── Lista „Sprawdź przed wysłaniem” ─────────────────────────────────────────
   Jedyne miejsce, które woła agenta przy szkicu. Niesie braki zgłoszone przez
   model i twierdzenia spoza bazy, a twierdzeń z bazy nie powtarza.         */
describe("lista „Sprawdź przed wysłaniem”", () => {
  test("braki modelu i twierdzenia spoza bazy w jednej liście, ze źródłem", () => {
    render(<SprawdzPrzedWyslaniem zastrzezenia={["brak tabliczki"]} twierdzenia={[
      t(), t({ teza: "Średnica 46 mm", zrodlo: "oferta", odwolanie: "F4" })]} />);
    const lista = screen.getByRole("region", { name: "Do sprawdzenia przed wysłaniem" });
    expect(lista).toHaveTextContent("brak tabliczki");
    expect(lista).toHaveTextContent("Średnica 46 mm · z opisu oferty");
    expect(lista).not.toHaveTextContent("Gaźnik W09-0211");
  });

  test("szkic w całości z bazy nie rysuje niczego", () => {
    const { container } = render(<SprawdzPrzedWyslaniem zastrzezenia={[]} twierdzenia={[t()]} />);
    expect(container.firstChild).toBeNull();
  });

  test("pokazuje, czego agent potrzebuje, żeby być pewnym, także przy szkicu z samej bazy", () => {
    render(<SprawdzPrzedWyslaniem zastrzezenia={[]} twierdzenia={[t()]}
      potrzebne={["model silnika z tabliczki — od klienta"]} />);
    expect(screen.getByText("Żeby być pewnym, agent potrzebuje")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Czego agent potrzebuje" }))
      .toHaveTextContent("model silnika z tabliczki — od klienta");
  });
});
