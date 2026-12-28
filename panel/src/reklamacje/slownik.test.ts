import { describe, expect, it } from "vitest";
import { liniaPowodu, rozliczenieWerdyktu, zyczenieKlienta } from "./slownik";

/* ── Słownik reklamacji ──────────────────────────────────────────────────────
   1. LINIA ZGŁOSZENIA TO JEDYNY DOM powodu i tytułu prawnego, a żądanie
      z kwotą mówi karta Decyzja (`zyczenieKlienta`).
   2. KOD SPOZA SŁOWNIKA ZOSTAJE KODEM — zgadnięte słowo byłoby nieprawdą. */

const r = (p: Partial<Parameters<typeof liniaPowodu>[0]> = {}) => ({
  powodTyp: "NOT_AS_DESCRIBED", prawo: "COMPLAINT", ...p,
});
const z = (p: Partial<Parameters<typeof zyczenieKlienta>[0]> = {}) => ({
  oczekiwanie: "REFUND", oczekiwanaKwotaGrosze: null, waluta: "PLN", ...p,
});

describe("zyczenieKlienta", () => {
  it("jedno zdanie, a kwota stoi przy żądaniu", () => {
    expect(zyczenieKlienta(z())).toBe("Klient chce zwrotu pieniędzy");
    expect(zyczenieKlienta(z({ oczekiwanie: "PARTIAL_REFUND", oczekiwanaKwotaGrosze: 4000 })))
      .toBe("Klient chce częściowego zwrotu 40,00 PLN");
  });

  it("kod spoza słownika zostaje kodem, a brak oczekiwania milczy", () => {
    expect(zyczenieKlienta(z({ oczekiwanie: "NOWE" }))).toBe("Klient chce NOWE");
    expect(zyczenieKlienta(z({ oczekiwanie: null }))).toBeNull();
  });
});

describe("liniaPowodu", () => {
  it("powód i tytuł prawny w jednej linii", () => {
    expect(liniaPowodu(r())).toBe("Powód: niezgodny z opisem · rękojmia");
  });

  it("kody spoza słownika zostają kodami", () => {
    expect(liniaPowodu(r({ powodTyp: "NOWY_POWOD", prawo: "NOWE_PRAWO" })))
      .toBe("Powód: NOWY_POWOD · NOWE_PRAWO");
  });

  it("brak wszystkiego to brak linii, nie pusty napis", () => {
    expect(liniaPowodu(r({ powodTyp: null, prawo: null }))).toBeNull();
  });
});

describe("rozliczenieWerdyktu", () => {
  it("uznanie mówi, co rozliczyć, a odrzucenie i nieznany kod — nic", () => {
    expect(rozliczenieWerdyktu("ACCEPTED_PARTIAL_REFUND")).toBe("częściowy zwrot");
    expect(rozliczenieWerdyktu("ACCEPTED_EXCHANGE")).toBe("wymiana");
    expect(rozliczenieWerdyktu("REJECTED_OTHER")).toBeNull();
    expect(rozliczenieWerdyktu(null)).toBeNull();
  });
});
