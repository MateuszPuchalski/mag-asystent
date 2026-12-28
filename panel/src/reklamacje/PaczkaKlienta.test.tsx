import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import type { PaczkaKlienta as Paczka } from "../api/typy";
import { PaczkaKlienta, stanPaczki } from "./PaczkaKlienta";

/* ── Karta „Paczka od klienta” ───────────────────────────────────────────────
   Pilnujemy tego, czego nie widać w serwisie: karta nie istnieje przy
   starszym serwerze, nic nie wysyła sama, liczba dni bez danych to kreska,
   a numer bez przewoźnika nie da się zapisać bez wyboru.                  */

const paczka = (n: Partial<Paczka> = {}): Paczka => ({
  dokad: "do_nas", uzgodnionoAt: "2026-12-10T10:00:00.000Z", uzgodnil: "A. Lewandowska",
  waybill: null, przewoznik: null, zrodlo: null, status: null,
  dostarczonoAt: null, sprawdzonoAt: null, dniBezNumeru: 2, ...n,
});

function pokaz(p: Paczka | null | undefined, blad = "") {
  const onDokad = vi.fn();
  const onNumer = vi.fn();
  const wynik = render(<PaczkaKlienta paczka={p} trwa={false} blad={blad}
    onDokad={onDokad} onNumer={onNumer} />);
  return { onDokad, onNumer, ...wynik };
}

const przycisk = (n: RegExp | string) => screen.getByRole("button", { name: n });

describe("Bez uzgodnienia", () => {
  it("starszy serwer (pole nieobecne) — karty nie ma", () => {
    const { container } = pokaz(undefined);
    expect(container).toBeEmptyDOMElement();
  });

  it("jeden wiersz, a trzy cele na żądanie; klik wybiera cel, a samo pokazanie nic nie woła", async () => {
    const { onDokad, onNumer } = pokaz(null);
    expect(screen.getByRole("heading", { name: "Paczka od klienta" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Klient odsyła:" })).not.toBeInTheDocument();
    await userEvent.click(przycisk("Klient odsyła…"));
    expect(screen.getByRole("group", { name: "Klient odsyła:" })).toBeInTheDocument();
    for (const n of ["do nas", "do serwisu", "do producenta"]) expect(przycisk(n)).toBeInTheDocument();
    expect(onDokad).not.toHaveBeenCalled();
    expect(onNumer).not.toHaveBeenCalled();
    await userEvent.click(przycisk("do producenta"));
    expect(onDokad).toHaveBeenCalledWith("producent");
  });
});

describe("Czekamy na numer", () => {
  it("mówi, że automat szuka, kto uzgodnił i od ilu dni", () => {
    pokaz(paczka({ uzgodnil: "automat" }));
    expect(screen.getByText("Klient odsyła towar do nas")).toBeInTheDocument();
    expect(screen.getByText(/· automat/)).toBeInTheDocument();
    expect(screen.getByText(/szukam go w wiadomościach klienta/)).toHaveTextContent("2 dni");
  });

  it("od pięciu dni ton uwagi, wcześniej spokojny", () => {
    const { rerender } = pokaz(paczka({ dniBezNumeru: 4 }));
    const zdanie = () => screen.getByText(/Czekamy na numer nadania/).closest("p")!;
    expect(zdanie().className).not.toContain("text-ranga-uwaga");
    rerender(<PaczkaKlienta paczka={paczka({ dniBezNumeru: 5 })} trwa={false} blad=""
      onDokad={() => {}} onNumer={() => {}} />);
    expect(zdanie().className).toContain("text-ranga-uwaga");
  });

  it("nieznana liczba dni to kreska, nie zero", () => {
    pokaz(paczka({ dniBezNumeru: null }));
    expect(screen.getByText(/Bez numeru od: —/)).toBeInTheDocument();
    expect(screen.queryByText(/0 dni/)).not.toBeInTheDocument();
  });

  it("ręczny numer: formularz na żądanie, zapis martwy bez przewoźnika", async () => {
    const { onNumer } = pokaz(paczka());
    expect(screen.queryByLabelText("Numer nadania")).not.toBeInTheDocument();
    await userEvent.click(przycisk("Wpisz numer ręcznie"));
    await userEvent.type(screen.getByLabelText("Numer nadania"), " 6200123 ");
    expect(przycisk("Zapisz numer")).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText("Przewoźnik"), "INPOST");
    await userEvent.click(przycisk("Zapisz numer"));
    expect(onNumer).toHaveBeenCalledWith({ waybill: "6200123", przewoznik: "INPOST" }, expect.any(Function));
  });

  it("lista przewoźników ma wszystkie kody Allegro i „Inny — nie śledzimy”", async () => {
    pokaz(paczka());
    await userEvent.click(przycisk("Wpisz numer ręcznie"));
    const kody = [...(screen.getByLabelText("Przewoźnik") as HTMLSelectElement).options]
      .map((o) => o.value).filter(Boolean).sort();
    expect(kody).toEqual(["ALLEGRO", "DB_SCHENKER", "DHL", "DPD", "DPD_SK", "INPOST",
      "ORLEN", "OTHER", "POCZTA_POLSKA", "SUUS", "UPS"]);
    expect(screen.getByRole("option", { name: "Inny — nie śledzimy" })).toBeInTheDocument();
  });
});

describe("Numer bez przewoźnika — wyjątek dla człowieka", () => {
  it("pokazuje numer i każe wskazać przewoźnika; zapis niesie ten sam numer", async () => {
    const { onNumer } = pokaz(paczka({ waybill: "AB123", zrodlo: "wiadomosc", dniBezNumeru: null }));
    expect(screen.getByText("AB123")).toBeInTheDocument();
    expect(screen.getByText(/Nie rozpoznałem przewoźnika/)).toBeInTheDocument();
    expect(przycisk("Zapisz przewoźnika")).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText("Przewoźnik"), "DPD");
    await userEvent.click(przycisk("Zapisz przewoźnika"));
    expect(onNumer).toHaveBeenCalledWith({ waybill: "AB123", przewoznik: "DPD" }, expect.any(Function));
  });
});

describe("Paczka śledzona", () => {
  const sledzona = (n: Partial<Paczka> = {}) => paczka({
    waybill: "AB123", przewoznik: "INPOST", zrodlo: "wiadomosc", dniBezNumeru: null, ...n,
  });

  it("numer z kopiowaniem, przewoźnik, stan i źródło", () => {
    pokaz(sledzona({ status: "IN_TRANSIT", sprawdzonoAt: "2026-12-12T09:00:00.000Z" }));
    expect(screen.getByText("AB123")).toBeInTheDocument();
    expect(przycisk(/Kopiuj/)).toBeInTheDocument();
    expect(screen.getByText("InPost")).toBeInTheDocument();
    expect(screen.getByText("W drodze")).toBeInTheDocument();
    expect(screen.getByText(/Numer z wiadomości klienta/)).toBeInTheDocument();
  });

  it("numer wpisany ręcznie mówi o tym", () => {
    pokaz(sledzona({ zrodlo: "recznie" }));
    expect(screen.getByText(/Numer wpisany ręcznie/)).toBeInTheDocument();
    expect(screen.getByText("Jeszcze nie sprawdzona")).toBeInTheDocument();
  });

  it("stan słowem: doręczona z datą, awizo, problem i zwrot na czerwono", () => {
    expect(stanPaczki(sledzona({ status: "DELIVERED", dostarczonoAt: "2026-12-15T12:00:00.000Z" })))
      .toEqual({ slowo: expect.stringMatching(/^Doręczona 15 grudnia 2026/), ranga: "ok" });
    expect(stanPaczki(sledzona({ status: "NOTICE_LEFT" })).slowo).toBe("Awizo");
    expect(stanPaczki(sledzona({ status: "ISSUE" })).ranga).toBe("zle");
    expect(stanPaczki(sledzona({ status: "RETURNED" })).ranga).toBe("zle");
    expect(stanPaczki(sledzona({ status: null })).slowo).toBe("Jeszcze nie sprawdzona");
    expect(stanPaczki(sledzona({ przewoznik: "OTHER", status: null })).slowo).toMatch(/Nie śledzimy/);
  });

  it("problem z przesyłką stoi czerwienią na karcie", () => {
    pokaz(sledzona({ status: "RETURNED" }));
    expect(screen.getByText("Wraca do nadawcy").className).toContain("text-ranga-zle");
  });
});

describe("Zmiana celu", () => {
  it("„Zmień” odsłania pozostałe cele; wybór woła zapis, bez zmian nic", async () => {
    const { onDokad } = pokaz(paczka());
    expect(screen.queryByRole("group", { name: "Klient odsyła:" })).not.toBeInTheDocument();
    await userEvent.click(przycisk("Zmień"));
    expect(screen.queryByRole("button", { name: "do nas" })).not.toBeInTheDocument();
    await userEvent.click(przycisk("Zostaw bez zmian"));
    expect(onDokad).not.toHaveBeenCalled();
    await userEvent.click(przycisk("Zmień"));
    await userEvent.click(przycisk("do serwisu"));
    expect(onDokad).toHaveBeenCalledWith("serwis");
  });

  it("zdanie z serwera stoi pod kartą", () => {
    pokaz(paczka(), "Sprawę zmienił ktoś inny — odśwież");
    expect(screen.getByText("Sprawę zmienił ktoś inny — odśwież")).toBeInTheDocument();
  });
});
