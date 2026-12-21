import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { najnowszeZamowienie } from "../profil/Sygnaly";
import { ProfilKlienta } from "./ProfilKlienta";
import type { DosylkaSprawy, ProfilKlienta as Profil, SprawaKlienta, WidokSellasist } from "../api/spoiwo";
import { dataLokalna } from "../ui";
import { pomylka } from "../test/pomylki";

/* ── PROFIL KLIENTA ──────────────────────────────────────────────────────────
   Pilnujemy: otwarcie niczego nie zapisuje; sygnał „źle" prowadzi do sprawy;
   zamówienie rozwija się do pozycji; notatka zapisuje się na kliknięcie,
   a cofnięcie idzie bez ciała (reguła klienta HTTP); nieznany login to
   zdanie, nie pusty profil.

   SPRAWA KLIENTA (S6) dokłada swoje: otwarcie z prowadzoną sprawą
   dalej wysyła same GET-y; karta bez sprawy to jedna linijka; gotowy termin
   zapisuje krok jednym kliknięciem; zakończenie niesie wersję i odcisk,
   a „Cofnij" — wersję i odcisk z ODPOWIEDZI; „Przejmij" widać tylko przy
   cudzej sprawie i niesie odcisk; konflikt świeżości zostawia wpisany krok,
   a ponowna próba idzie ze świeżą sprawą; przyciski czekają na świeży profil;
   obudzoną zakończoną kończy się znów bez paska; stan karty nie przechodzi
   na innego klienta; granice kalendarza trzymają ósmą rano. */

const PROFIL: Profil = {
  login: "Chrzanowski1234",
  liczby: { zamowien: 2, wydanoGrosze: 15000, waluta: "PLN", zwrotow: 1, reklamacji: 1,
    rozmow: 1, pierwszyZakup: "2026-08-15T10:00:00Z", ostatniZakup: "2026-09-19T10:00:00Z" },
  sygnaly: [{ ton: "zle", tekst: "Otwarta reklamacja, termin 30.09.2026", cel: "/obsluga/reklamacje/3" }],
  otwarte: [{ rodzaj: "rozmowa", id: 41, opis: "Czy pasuje?", od: "2026-09-23T10:00:00Z",
    stan: "czeka na nas", cel: "/obsluga/skrzynka/41" }],
  zamowienia: [{ id: "z-1", kupionoAt: "2026-09-19T10:00:00Z", status: "READY_FOR_PROCESSING",
    sumaGrosze: 5000, waluta: "PLN", przesylka: "w drodze do klienta", link: "https://allegro.pl/z-1",
    pozycje: [{ nazwa: "Nóż kosiarki HECHT 1803S", ilosc: 1, cenaGrosze: 5000 }] }],
  os: [], notatka: { tresc: "Prosi o fakturę", at: "2026-09-20T10:00:00Z", przez: "Ola", cofalna: true },
  /* Przewoźników serwer liczy tylko przy dosyłce albo propozycji — bez nich
     lista jest pusta. Testy dosyłki podają ją same (`Z_BAZY`). */
  sprawa: null, podpowiedzZakonczenia: false, podpowiedzPowod: null, propozycjaDosylki: null,
  przewoznicy: [],
};

/* Sprawę prowadzi Bartek (id 2); zalogowana jest Ola (id 1), chyba że test
   powie inaczej — tak widać „Przejmij". */
const SPRAWA: SprawaKlienta = {
  id: 5, login: "Chrzanowski1234", wersja: 3, stan: "w_toku",
  krok: "czekamy na zwrot", krokDo: "2026-09-25T06:00:00Z", dzis: false, poTerminie: true,
  prowadzi: "Bartek", prowadziId: 2, zakonczonoAt: null, zakonczyl: null,
  nowe: [{ rodzaj: "zwrot_dotarl", tekst: "Zwrot dotarł", at: null, cel: "/obsluga/zwroty/11" }],
  odcisk: "{\"m\":null,\"z\":1,\"d\":1}",
  dosylki: [],
};

/* Sprawa po cudzym ruchu i nowej wiadomości — inna wersja i inny odcisk niż
   na ekranie. Tak przychodzi w 409 i w odświeżonym profilu po nim. */
const SWIEZA: SprawaKlienta = {
  ...SPRAWA, wersja: 7, odcisk: "{\"m\":\"2026-09-26T12:00:00Z\",\"z\":1,\"d\":1}",
  nowe: [{ rodzaj: "rozmowa", tekst: "Klient napisał 26.09 14:00", at: null, cel: "/obsluga/skrzynka/41" }],
};

/* Droga ostatniego zamówienia, jak ją oddaje serwer po numerze zamówienia:
   zakup bez reklamacji, z jedną rozmową i jednym zwrotem. */
const DROGA = {
  orderId: "z-1", linkZamowienia: "https://allegro.pl/z-1", reklamacja: null, sprawy: [],
  zamowienie: { kupionoAt: "2026-09-19T10:00:00Z", platnoscAt: "2026-09-19T10:02:00Z", platnoscTyp: "ONLINE",
    sumaGrosze: 5000, waluta: "PLN" },
  przesylka: { waybill: null, przewoznik: null, status: null, dostarczonoAt: null, sprawdzonoAt: null },
  droga: [
    { rodzaj: "rozmowa", id: 41, at: "2026-09-23T10:00:00Z", opis: null },
    { rodzaj: "zwrot", id: 11, at: "2026-09-24T10:00:00Z", opis: null },
  ],
};

let zadania: Array<{ metoda: string; url: string; body: string | null }> = [];
let odpowiedz404 = false;
let konflikt = false;
let profil: Profil = PROFIL;
/* Profile po loginie — dla przejścia między dwoma klientami. */
let profile: Record<string, Profil> = {};
/* Wstrzymuje odczyt profilu: tak widać, co karta robi, zanim świeży dojdzie. */
let wstrzymanie: Promise<void> | null = null;
let jaId = 1;
/* Sellasist domyślnie wyłączony — tak stoi każdy test sprzed integracji. */
const BEZ_SELLASIST: WidokSellasist = { wlaczony: false, zamowienie: null, notatki: [], notatkiBlad: null };
let sellasist: WidokSellasist = BEZ_SELLASIST;
/* Zdanie błędu, którym serwer odpowie na notatkę; `null` — notatka przechodzi. */
let bladNotatki: string | null = null;
beforeEach(() => {
  zadania = []; odpowiedz404 = false; konflikt = false; profil = PROFIL; profile = {}; wstrzymanie = null; jaId = 1;
  sellasist = BEZ_SELLASIST; bladNotatki = null;
  localStorage.setItem("wertis-panel-token", "t");
  /* Atrapa ROZDZIELA po adresie: karta sprawy pyta o zalogowanego
     (`/api/auth/me`), a zapisy sprawy oddają `{ sprawa }` z nową wersją
     i nowym odciskiem — i tę sprawę oddaje potem odświeżony profil, jak
     prawdziwy serwer. Konflikt oddaje SWIEZA raz, a profil przejmuje ją. */
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const metoda = init?.method ?? "GET";
    zadania.push({ metoda, url, body: (init?.body as string) ?? null });
    if (odpowiedz404) return new Response(JSON.stringify({ error: "Nie znamy klienta o takim loginie" }), { status: 404 });
    if (url === "/api/auth/me") {
      return new Response(JSON.stringify({ user: { userId: jaId, name: jaId === 1 ? "Ola" : "Bartek", role: "biuro" } }));
    }
    /* Notatka wraca jak z serwera: odświeżony widok z podpisem autora w treści. */
    if (url.startsWith("/api/obsluga/sellasist/zamowienie/")) {
      if (metoda !== "POST") return new Response(JSON.stringify(sellasist));
      if (bladNotatki) return new Response(JSON.stringify({ error: bladNotatki }), { status: 502 });
      const { tekst } = JSON.parse(init?.body as string) as { tekst: string };
      sellasist = { ...sellasist, notatki: [...sellasist.notatki, { data: "2026-10-13T08:00:00Z", tekst: `${tekst}\n(Ola, WERTIS)` }] };
      return new Response(JSON.stringify(sellasist));
    }
    const sprawa = /\/sprawa\/(krok|zakoncz|wznow|przejmij|dosylka|dosylka\/numer)$/.exec(url)?.[1];
    if (sprawa && konflikt) {
      konflikt = false;
      /* Dosyłki zostają: cudzy ruch zmienia wersję i „nowe”, nie paczkę. */
      profil = { ...profil, sprawa: { ...SWIEZA, dosylki: profil.sprawa?.dosylki ?? [] } };
      return new Response(JSON.stringify({ error: "Klient dopisał coś po otwarciu ekranu", sprawa: SWIEZA }),
        { status: 409 });
    }
    if (sprawa) {
      const cialo = JSON.parse((init?.body as string) ?? "{}") as { wersja: number };
      const po: SprawaKlienta = { ...(profil.sprawa ?? SPRAWA), wersja: cialo.wersja + 1,
        odcisk: `odcisk-${cialo.wersja + 1}`, nowe: [], stan: sprawa === "zakoncz" ? "zakonczona" : "w_toku",
        ...(sprawa === "przejmij" ? { prowadzi: "Ola", prowadziId: 1 } : {}),
        /* Zakończona sprawa przychodzi bez dosyłek — tak liczy serwer. */
        ...(sprawa === "zakoncz" ? { dosylki: [] } : {}) };
      profil = { ...profil, sprawa: po };
      return new Response(JSON.stringify({ sprawa: po }));
    }
    if (metoda === "POST" && url === "/api/pomylki") {
      return new Response(JSON.stringify({ pomylka: pomylka({ id: 5, zgloszono: "2026-10-19" }) }), { status: 201 });
    }
    if (metoda !== "GET") return new Response(JSON.stringify({ ok: true }));
    if (url === "/api/obsluga/droga/z-1") return new Response(JSON.stringify(DROGA));
    if (wstrzymanie) await wstrzymanie;
    const login = /\/api\/obsluga\/klient\/([^/?]+)$/.exec(url)?.[1]?.toLowerCase() ?? "";
    return new Response(JSON.stringify(profile[login] ?? profil));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

/* Ekran pomyłek w teście mówi tylko, dokąd przyszło przejście. */
function Polozenie() {
  const l = useLocation();
  return <p>ekran pomyłek {l.search}</p>;
}

/* Przyciski przejścia poza trasą — jak pasek przeglądarki: do klienta A i wstecz. */
function Nawigacja() {
  const idz = useNavigate();
  return <>
    <button type="button" onClick={() => idz("/obsluga/klient/chrzanowski1234")}>do A</button>
    <button type="button" onClick={() => idz(-1)}>wstecz</button>
  </>;
}

function pokaz(login = "chrzanowski1234") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/obsluga/klient/${login}`]}>
    <Nawigacja />
    <Routes><Route path="/obsluga/klient/:login" element={<ProfilKlienta />} />
      <Route path="/obsluga/pomylki" element={<Polozenie />} /></Routes>
  </MemoryRouter></QueryClientProvider>);
}

const zapisy = () => zadania.filter((z) => z.metoda !== "GET");
const odczytyProfilu = () => zadania.filter((z) => z.metoda === "GET" && z.url === "/api/obsluga/klient/chrzanowski1234");
const karta = () => screen.getByRole("region", { name: "Sprawa klienta" });
/** Dzień kalendarza `n` dni po `od`, w strefie przeglądarki — tak liczy formularz. */
const dzienPo = (od: Date, n: number) => { const d = new Date(od); d.setDate(d.getDate() + n); return dataLokalna(d.toISOString()); };

describe("PROFIL KLIENTA", () => {
  it("otwarcie niczego nie zapisuje i pokazuje całego klienta", async () => {
    pokaz();
    expect(await screen.findByText("Chrzanowski1234")).toBeTruthy();
    expect(zadania.every((z) => z.metoda === "GET")).toBe(true);
    expect(zadania[0].url).toBe("/api/obsluga/klient/chrzanowski1234");
    /* Droga ostatniego zamówienia to jeden odczyt po numerze zamówienia. */
    const droga = await screen.findByRole("list", { name: "Droga sprawy" });
    expect(zadania.filter((z) => z.url === "/api/obsluga/droga/z-1")).toEqual(
      [{ metoda: "GET", url: "/api/obsluga/droga/z-1", body: null }]);
    expect(zadania.every((z) => z.metoda === "GET")).toBe(true);
    /* Przystanki prowadzą do kolejek: profil wiąże się z nimi w obie strony. */
    expect(within(droga).getByRole("link", { name: /Pytanie z .* — otwórz rozmowę/ }))
      .toHaveAttribute("href", "/obsluga/skrzynka/41");
    expect(within(droga).getByRole("link", { name: /Zwrot z .* — otwórz zwrot/ }))
      .toHaveAttribute("href", "/obsluga/zwroty/11");
    expect(screen.getByRole("link", { name: /Otwarta reklamacja/ })).toHaveAttribute("href", "/obsluga/reklamacje/3");
    /* „Otwarte w kolejkach", nie „Otwarte sprawy": słowo „sprawa" znaczy na
       tym ekranie tylko sprawę klienta. */
    expect(within(screen.getByRole("region", { name: "Otwarte w kolejkach" })).getByText("czeka na nas")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Otwarte sprawy" })).toBeNull();
  });

  it("zamówienie rozwija się do pozycji i linku do Allegro", async () => {
    pokaz();
    const z = await screen.findByRole("button", { name: /Nóż kosiarki HECHT 1803S/ });
    await userEvent.click(z);
    expect(screen.getByText("1×")).toBeTruthy();
    expect(screen.getByRole("link", { name: /zamówienie z-1 w Allegro/ })).toBeTruthy();
  });

  it("„Zła paczka” przy zamówieniu: rozwinięcie nic nie zapisuje, klik zakłada pomyłkę i prowadzi do jej wiersza", async () => {
    /* Konto kanału jedzie z zamówieniem: numer jest unikalny tylko na koncie. */
    profil = { ...PROFIL, zamowienia: PROFIL.zamowienia.map((z) => (z.id === "z-1" ? { ...z, konto: 2 } : z)) };
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /Nóż kosiarki HECHT 1803S/ }));
    const przycisk = screen.getByRole("button", { name: "Zła paczka" });
    expect(zapisy()).toEqual([]);
    await userEvent.click(przycisk);
    expect(await screen.findByText("ekran pomyłek ?id=5&miesiac=2026-10")).toBeTruthy();
    expect(zapisy().map((z) => [z.metoda, z.url, JSON.parse(z.body!)])).toEqual(
      [["POST", "/api/pomylki", { login: "Chrzanowski1234", zamowienie: "z-1", konto: 2 }]]);
  });

  it("pomyłki klienta prowadzą do swojego wiersza w rejestrze — wiązanie zwrotne", async () => {
    profil = { ...PROFIL, pomylki: [pomylka({ id: 8, zgloszono: "2026-09-30", opis: "Dostał nóż 40 cm zamiast 46 cm" })] };
    pokaz();
    const sekcja = await screen.findByRole("region", { name: "Pomyłki wysyłkowe" });
    expect(within(sekcja).getByRole("link", { name: /Dostał nóż 40 cm zamiast 46 cm/ }))
      .toHaveAttribute("href", "/obsluga/pomylki?id=8&miesiac=2026-09");
    expect(zapisy()).toEqual([]);
  });

  it("bez pomyłek sekcji nie ma", async () => {
    pokaz();
    await screen.findByText("Chrzanowski1234");
    expect(screen.queryByRole("region", { name: "Pomyłki wysyłkowe" })).toBeNull();
  });

  it("notatka zapisuje się na kliknięcie, a cofnięcie idzie bez ciała", async () => {
    pokaz();
    const pole = await screen.findByLabelText("Notatka o kliencie", { selector: "textarea" });
    expect(screen.getByRole("button", { name: "ZAPISZ" })).toBeDisabled();
    await userEvent.clear(pole);
    await userEvent.type(pole, "Prosi o fakturę na firmę");
    await userEvent.click(screen.getByRole("button", { name: "ZAPISZ" }));
    const zapis = zadania.find((z) => z.metoda === "POST" && z.url.endsWith("/notatka"));
    expect(JSON.parse(zapis!.body!)).toEqual({ tresc: "Prosi o fakturę na firmę" });
    await userEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    const cofniecie = zadania.find((z) => z.url.endsWith("/notatka/cofnij"));
    expect(cofniecie?.body).toBeNull();
  });

  it("nieznany login mówi to zdaniem", async () => {
    odpowiedz404 = true;
    pokaz("nikt");
    expect(await screen.findByText(/Nie znamy klienta/)).toBeTruthy();
  });
});

describe("SPRAWA KLIENTA na profilu", () => {
  it("otwarcie z prowadzoną sprawą dalej wysyła same GET-y", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    /* „Przejmij" zależy od `/api/auth/me` — czekamy na nie, żeby policzyć
       żądania PO ostatnim odczycie, który otwarcie wywołuje. */
    expect(await screen.findByRole("button", { name: "Przejmij" })).toBeInTheDocument();
    expect(zadania.map((z) => z.url)).toContain("/api/auth/me");
    expect(zapisy()).toEqual([]);
  });

  it("bez sprawy karta jest jedną linijką, a formularz rozwija się dopiero na kliknięcie", async () => {
    pokaz();
    expect(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByText("Brak sprawy klienta")).toBeInTheDocument();
    expect(screen.queryByLabelText("Następny krok", { selector: "input" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Zakończ sprawę" })).toBeNull();

    await userEvent.click(within(karta()).getByRole("button", { name: "Ustaw krok" }));
    const pole = screen.getByLabelText("Następny krok", { selector: "input" });
    expect(pole).toHaveFocus();
    expect(pole).toHaveAttribute("maxLength", "200");
  });

  it("podpowiedź wypełnia pole, a gotowy termin ZAPISUJE krok jednym kliknięciem", async () => {
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("button", { name: "Ustaw krok" }));
    /* Pusty krok nie ma czego zapisać — gotowe terminy czekają na tekst. */
    const jutro = screen.getByRole("button", { name: /następny dzień roboczy/ });
    expect(jutro).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "dosłać" }));
    expect(screen.getByLabelText("Następny krok", { selector: "input" })).toHaveValue("dosłać");
    expect(zapisy()).toEqual([]);

    await userEvent.click(jutro);
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    const [zapis] = zapisy();
    expect(zapis.metoda).toBe("POST");
    expect(zapis.url).toBe("/api/obsluga/klient/Chrzanowski1234/sprawa/krok");
    const cialo = JSON.parse(zapis.body!);
    /* `wersja: 0` — wiersza jeszcze nie ma; odcisk jedzie zawsze, bo trasa
       wymaga każdego klucza. */
    expect(cialo).toEqual({ krok: "dosłać", krokDo: expect.any(String), wersja: 0, odcisk: "" });
    expect(Date.parse(cialo.krokDo)).toBeGreaterThan(Date.now());
    expect(new Date(cialo.krokDo).getHours()).toBe(8);
  });

  it("kalendarz zapisuje dopiero dzień z dozwolonego okna", async () => {
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("button", { name: "Ustaw krok" }));
    await userEvent.type(screen.getByLabelText("Następny krok", { selector: "input" }), "czekamy na dostawcę");
    const zapisz = screen.getByRole("button", { name: "Zapisz krok" });
    const kalendarz = screen.getByLabelText("Termin kroku");
    expect(zapisz).toBeDisabled();

    /* Dziewięćdziesiąt dni to już nie krok — serwer i tak by odmówił. */
    const zaDaleko = new Date(); zaDaleko.setDate(zaDaleko.getDate() + 90);
    fireEvent.change(kalendarz, { target: { value: dataLokalna(zaDaleko.toISOString()) } });
    expect(zapisz).toBeDisabled();

    const zaDziesiec = new Date(); zaDziesiec.setDate(zaDziesiec.getDate() + 10);
    const dzien = dataLokalna(zaDziesiec.toISOString());
    fireEvent.change(kalendarz, { target: { value: dzien } });
    await userEvent.click(zapisz);
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    const cialo = JSON.parse(zapisy()[0].body!);
    expect(cialo.krok).toBe("czekamy na dostawcę");
    expect(dataLokalna(cialo.krokDo)).toBe(dzien);
  });

  it("sprawa w toku mówi krok, termin, kto prowadzi i co klient dopisał", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA, podpowiedzZakonczenia: true };
    pokaz();
    const k = await screen.findByRole("region", { name: "Sprawa klienta" });
    expect(within(k).getByText("czekamy na zwrot")).toBeInTheDocument();
    expect(within(k).getByText("po terminie")).toBeInTheDocument();
    expect(within(k).getByText(/prowadzi Bartek/)).toBeInTheDocument();
    expect(within(k).getByRole("link", { name: "Zwrot dotarł" })).toHaveAttribute("href", "/obsluga/zwroty/11");
    expect(within(k).getByText(/Nic nie czeka w kolejkach, a termin kroku „czekamy na zwrot” minął/))
      .toBeInTheDocument();
    /* Formularz zwinięty; „Zmień krok" rozwija go z bieżącym krokiem. */
    expect(screen.queryByLabelText("Następny krok", { selector: "input" })).toBeNull();
    await userEvent.click(within(k).getByRole("button", { name: "Zmień krok" }));
    expect(screen.getByLabelText("Następny krok", { selector: "input" })).toHaveValue("czekamy na zwrot");
  });

  it("„Zakończ sprawę” niesie wersję i odcisk, a „Cofnij” — wersję z odpowiedzi", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("button", { name: "Zakończ sprawę" }));
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    expect(zapisy()[0].url).toBe("/api/obsluga/klient/Chrzanowski1234/sprawa/zakoncz");
    expect(JSON.parse(zapisy()[0].body!)).toEqual({ wersja: 3, odcisk: SPRAWA.odcisk });

    /* Pasek „Cofnij" — ten sam co w skrzynce; notatka ma swoje „Cofnij",
       więc szukamy w pasku, nie na całym ekranie. */
    const pasek = await screen.findByRole("status");
    expect(within(pasek).getByText("Sprawa zakończona")).toBeInTheDocument();
    await userEvent.click(within(pasek).getByRole("button", { name: "Cofnij" }));
    await waitFor(() => expect(zapisy()).toHaveLength(2));
    expect(zapisy()[1].url).toBe("/api/obsluga/klient/Chrzanowski1234/sprawa/wznow");
    /* Odcisk też z odpowiedzi: wiadomość z tych ośmiu sekund da 409. */
    expect(JSON.parse(zapisy()[1].body!)).toEqual({ wersja: 4, odcisk: "odcisk-4" });
  });

  it("„Przejmij” przejmuje cudzą sprawę z jej wersją", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: "Przejmij" }));
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    expect(zapisy()[0].url).toBe("/api/obsluga/klient/Chrzanowski1234/sprawa/przejmij");
    expect(JSON.parse(zapisy()[0].body!)).toEqual({ wersja: 3, odcisk: SPRAWA.odcisk });
  });

  it("po zapisie przyciski czekają na świeży profil — drugi klik nie idzie ze starą wersją", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    const przejmij = await screen.findByRole("button", { name: "Przejmij" });
    let pusc = () => {};
    wstrzymanie = new Promise<void>((r) => { pusc = r; });
    await userEvent.click(przejmij);
    await waitFor(() => expect(odczytyProfilu()).toHaveLength(2));
    /* Zapis przeszedł, profil jeszcze nie doszedł: karta rysuje starą sprawę,
       więc jej przyciski nie mają prawa być czynne. */
    expect(przejmij).toBeDisabled();
    expect(within(karta()).getByRole("button", { name: "Zakończ sprawę" })).toBeDisabled();
    pusc();
    await waitFor(() => expect(within(karta()).queryByRole("button", { name: "Przejmij" })).toBeNull());
    expect(within(karta()).getByText(/prowadzisz/)).toBeInTheDocument();
    expect(zapisy()).toHaveLength(1);
  });

  it("własnej sprawy nie da się przejąć — karta mówi „prowadzisz”", async () => {
    jaId = 2;
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    const k = await screen.findByRole("region", { name: "Sprawa klienta" });
    expect(await within(k).findByText(/prowadzisz/)).toBeInTheDocument();
    expect(within(k).queryByRole("button", { name: "Przejmij" })).toBeNull();
  });

  it("konflikt świeżości mówi, co się stało, zostawia krok, a ponowna próba niesie świeżą sprawę", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    konflikt = true;
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("button", { name: "Zmień krok" }));
    const pole = screen.getByLabelText("Następny krok", { selector: "input" });
    await userEvent.clear(pole);
    await userEvent.type(pole, "dosłać sprężynę");
    await userEvent.click(screen.getByRole("button", { name: /następny dzień roboczy/ }));
    expect(await screen.findByText("Klient dopisał coś po otwarciu ekranu")).toBeInTheDocument();
    /* Zdanie staje DOPIERO po świeżym profilu: agent widzi, co klient dopisał,
       zanim spróbuje znowu. */
    expect(odczytyProfilu()).toHaveLength(2);
    expect(within(karta()).getByRole("link", { name: "Klient napisał 26.09 14:00" })).toBeInTheDocument();
    expect(screen.getByLabelText("Następny krok", { selector: "input" })).toHaveValue("dosłać sprężynę");

    await userEvent.click(screen.getByRole("button", { name: /następny dzień roboczy/ }));
    await waitFor(() => expect(zapisy()).toHaveLength(2));
    expect(JSON.parse(zapisy()[1].body!)).toMatchObject(
      { krok: "dosłać sprężynę", wersja: SWIEZA.wersja, odcisk: SWIEZA.odcisk });
  });

  it("zakończona sprawa pozwala ustawić krok od nowa, z ostatnim krokiem w polu", async () => {
    profil = { ...PROFIL, sprawa: { ...SPRAWA, stan: "zakonczona", poTerminie: false, nowe: [],
      zakonczonoAt: "2026-09-24T12:00:00Z", zakonczyl: "Bartek" } };
    pokaz();
    const k = await screen.findByRole("region", { name: "Sprawa klienta" });
    expect(within(k).getByText(/Sprawa zakończona/)).toBeInTheDocument();
    expect(within(k).queryByRole("button", { name: "Zakończ sprawę" })).toBeNull();
    expect(within(k).queryByRole("button", { name: "Przejmij" })).toBeNull();
    await userEvent.click(within(k).getByRole("button", { name: "Ustaw krok" }));
    expect(screen.getByLabelText("Następny krok", { selector: "input" })).toHaveValue("czekamy na zwrot");
  });

  it("obudzoną zakończoną kończy się znów jednym kliknięciem, bez paska „Cofnij”", async () => {
    /* SPRAWA niesie „Zwrot dotarł" — zakończona sprawa jest obudzona. */
    profil = { ...PROFIL, sprawa: { ...SPRAWA, stan: "zakonczona", poTerminie: false,
      zakonczonoAt: "2026-09-24T12:00:00Z", zakonczyl: "Bartek" } };
    pokaz();
    const k = await screen.findByRole("region", { name: "Sprawa klienta" });
    expect(within(k).getByRole("button", { name: "Ustaw krok" })).toBeInTheDocument();
    await userEvent.click(within(k).getByRole("button", { name: "Zakończ sprawę" }));
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    expect(zapisy()[0].url).toBe("/api/obsluga/klient/Chrzanowski1234/sprawa/zakoncz");
    expect(JSON.parse(zapisy()[0].body!)).toEqual({ wersja: 3, odcisk: SPRAWA.odcisk });
    await waitFor(() => expect(within(k).queryByRole("button", { name: "Zakończ sprawę" })).toBeNull());
    /* Cofnięcie otworzyłoby sprawę z krokiem po terminie — paska nie ma. */
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("nowy krok zdejmuje pasek „Cofnij” — jego wersja jest już stara", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("button", { name: "Zakończ sprawę" }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
    await userEvent.click(await within(karta()).findByRole("button", { name: "Ustaw krok" }));
    await userEvent.click(screen.getByRole("button", { name: /następny dzień roboczy/ }));
    await waitFor(() => expect(zapisy()).toHaveLength(2));
    expect(zapisy()[1].url).toMatch(/\/sprawa\/krok$/);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("przejście na innego klienta nie przenosi stanu karty: ani formularza, ani paska „Cofnij”", async () => {
    const B: Profil = { ...PROFIL, login: "Kowalski_B",
      sprawa: { ...SPRAWA, id: 9, login: "Kowalski_B", stan: "zakonczona", nowe: [], poTerminie: false,
        zakonczonoAt: "2026-09-24T12:00:00Z", zakonczyl: "Bartek" } };
    profile = { kowalski_b: B, chrzanowski1234: { ...PROFIL, sprawa: { ...SPRAWA, wersja: 2 } } };
    pokaz("kowalski_b");
    expect(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByText(/Sprawa zakończona/)).toBeInTheDocument();

    /* Formularz otwarty u A nie otwiera się u B z krokiem A w polu. */
    await userEvent.click(screen.getByRole("button", { name: "do A" }));
    await userEvent.click(await within(karta()).findByRole("button", { name: "Zmień krok" }));
    await userEvent.clear(screen.getByLabelText("Następny krok", { selector: "input" }));
    await userEvent.type(screen.getByLabelText("Następny krok", { selector: "input" }), "krok A");
    await userEvent.click(screen.getByRole("button", { name: "wstecz" }));
    expect(await within(karta()).findByText(/Sprawa zakończona/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Następny krok", { selector: "input" })).toBeNull();

    /* Pasek „Cofnij" zakończenia A nie zostaje nad profilem B. */
    await userEvent.click(screen.getByRole("button", { name: "do A" }));
    await userEvent.click(await within(karta()).findByRole("button", { name: "Zakończ sprawę" }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "wstecz" }));
    expect(await within(karta()).findByText(/Sprawa zakończona/)).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(zapisy().map((z) => z.url)).toEqual(["/api/obsluga/klient/Chrzanowski1234/sprawa/zakoncz"]);
  });

  it("gotowe terminy stoją w grupie „Zapisz z terminem”, a fokus wraca na przycisk karty", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("button", { name: "Zmień krok" }));
    /* Nazwa grupy mówi czytnikowi ekranu, że te przyciski ZAPISUJĄ. */
    const grupa = screen.getByRole("group", { name: "Zapisz z terminem:" });
    expect(within(grupa).getByRole("button", { name: /następny dzień roboczy/ })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Podpowiedzi kroku" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(within(karta()).getByRole("button", { name: "Zmień krok" })).toHaveFocus();

    await userEvent.click(within(karta()).getByRole("button", { name: "Zmień krok" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Zapisz z terminem:" }))
      .getByRole("button", { name: /następny dzień roboczy/ }));
    await waitFor(() => expect(within(karta()).getByRole("button", { name: "Zmień krok" })).toHaveFocus());
  });
});

/* ── Granice kalendarza kroku ──────────────────────────────────────────────
   Serwer odrzuca termin dalszy niż sześćdziesiąt dni od TERAZ, co do
   milisekundy, a kalendarz daje dzień na 8:00. Przed ósmą rano 8:00
   sześćdziesiątego dnia leży więc już za sufitem. Czas udajemy SAM Date:
   zegary React Query i userEvent zostają prawdziwe. Czerwiec, bo przez
   następne sześćdziesiąt dni żadna popularna strefa nie zmienia czasu. */
describe("granice kalendarza kroku", () => {
  it.each([
    { godzina: 7, ostatni: 59 },
    { godzina: 8, ostatni: 60 },
  ])("o $godzina:30 ostatnim dniem jest dzień $ostatni", async ({ godzina, ostatni }) => {
    const teraz = new Date(2026, 5, 1, godzina, 30);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(teraz);
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("button", { name: "Ustaw krok" }));
    await userEvent.type(screen.getByLabelText("Następny krok", { selector: "input" }), "czekamy na dostawcę");
    const kalendarz = screen.getByLabelText("Termin kroku");
    const zapisz = screen.getByRole("button", { name: "Zapisz krok" });
    expect(kalendarz).toHaveAttribute("max", dzienPo(teraz, ostatni));

    fireEvent.change(kalendarz, { target: { value: dzienPo(teraz, 60) } });
    if (ostatni === 60) expect(zapisz).toBeEnabled(); else expect(zapisz).toBeDisabled();
    fireEvent.change(kalendarz, { target: { value: dzienPo(teraz, 59) } });
    expect(zapisz).toBeEnabled();
  });
});

/* ── DOSYŁKA na karcie sprawy ────────────────────────────────────────────────
   Pilnujemy: otwarcie z dosyłkami i propozycją dalej wysyła same GET-y;
   dosyłka to linijka z barwą tonu i numerem do skopiowania bez serwera;
   wpisany numer idzie przycięty, z przewoźnikiem domyślnym, wersją i odciskiem
   narysowanej sprawy; propozycja wysyła numer zwrotu z wersją i odciskiem
   (albo `wersja: 0`, gdy sprawy nie ma); podpowiedź doręczonej dosyłki mówi
   datę i nie dubluje jej linijką „nowe”. */

const dosylka = (n: Partial<DosylkaSprawy> = {}): DosylkaSprawy => ({
  zamowienie: "z-1", zwrotId: null, waybill: null, przewoznik: null, przewoznikZamowienia: "DPD", zrodlo: null,
  status: null, dostarczonoAt: null, sprawdzonoAt: null, zalozonoAt: "2026-09-24T10:00:00Z",
  bezNumeru: false, opis: "Czekamy na numer dosyłki z Allegro", ton: null, ...n,
});

const W_DRODZE = dosylka({ zamowienie: "z-2", waybill: "620111222333444", przewoznik: "INPOST",
  zrodlo: "allegro", status: "IN_TRANSIT", sprawdzonoAt: "2026-09-27T12:10:00Z",
  opis: "Dosyłka w drodze (stan z 14:10)" });
const BEZ_NUMERU = dosylka({ bezNumeru: true, ton: "uwaga",
  opis: "Allegro nie ma numeru dosyłki od 2 dni roboczych — wpisz go z Sellasist" });
/* Lista przewoźników z bazy tak, jak ją oddaje serwer przy dosyłce: bez
   `UNKNOWN`, zawsze z `OTHER`. */
const Z_BAZY = ["DPD", "INPOST", "OTHER"];
const DOSLAC: SprawaKlienta = { ...SPRAWA, krok: "dosłać", poTerminie: false, nowe: [], dosylki: [W_DRODZE, BEZ_NUMERU] };
const listaDosylek = () => screen.getByRole("list", { name: "Dosyłki" });

describe("DOSYŁKA na karcie sprawy", () => {
  it("otwarcie z dosyłkami i propozycją dalej wysyła same GET-y", async () => {
    profil = { ...PROFIL, przewoznicy: Z_BAZY, sprawa: DOSLAC,
      propozycjaDosylki: { zwrotId: 11, zamowienie: "z-3", kod: "MISSING_PART_SENT", odmowaAt: null } };
    pokaz();
    expect(await screen.findByRole("button", { name: "Przejmij" })).toBeInTheDocument();
    expect(screen.getByText("Dosyłka w drodze (stan z 14:10)")).toBeInTheDocument();
    expect(zapisy()).toEqual([]);
  });

  it("każda dosyłka to linijka z barwą tonu; numer kopiuje się bez serwera", async () => {
    const pisz = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: pisz } });
    profil = { ...PROFIL, przewoznicy: Z_BAZY, sprawa: DOSLAC };
    pokaz();
    await screen.findByRole("list", { name: "Dosyłki" });
    const [wDrodze, bezNumeru] = within(listaDosylek()).getAllByRole("listitem");
    expect(within(wDrodze).getByText("620111222333444")).toBeInTheDocument();
    expect(within(bezNumeru).getByText(/wpisz go z Sellasist/).className).toContain("text-ranga-uwaga");
    /* Znany numer — „popraw”, brak numeru — „wpisz”. Kopiowanie tylko przy numerze.
       Nazwa niesie zamówienie: dwa „wpisz numer” obok siebie czytnik ekranu
       czytał bez znaku, przy której paczce stoją. */
    expect(within(wDrodze).getByRole("button", { name: "popraw numer dosyłki zamówienia z-2" }))
      .toHaveTextContent(/^popraw numer$/);
    expect(within(bezNumeru).getByRole("button", { name: "wpisz numer dosyłki zamówienia z-1" }))
      .toHaveTextContent(/^wpisz numer$/);
    expect(within(bezNumeru).queryByRole("button", { name: "Kopiuj" })).toBeNull();

    await userEvent.click(within(wDrodze).getByRole("button", { name: "Kopiuj" }));
    await waitFor(() => expect(pisz).toHaveBeenCalledWith("620111222333444"));
    expect(zapisy()).toEqual([]);
  });

  it("wpisany numer idzie przycięty, z przewoźnikiem pierwszej paczki, wersją i odciskiem", async () => {
    profil = { ...PROFIL, przewoznicy: Z_BAZY, sprawa: DOSLAC };
    pokaz();
    await screen.findByRole("list", { name: "Dosyłki" });
    const [, bezNumeru] = within(listaDosylek()).getAllByRole("listitem");
    await userEvent.click(within(bezNumeru).getByRole("button", { name: /^wpisz numer/ }));
    /* Formularz mówi, co robi: wpisanie, nie poprawkę — numeru jeszcze nie było. */
    expect(screen.getByRole("form", { name: "Wpisz numer dosyłki" })).toBeInTheDocument();
    const pole = screen.getByLabelText("Numer dosyłki");
    expect(pole).toHaveFocus();
    expect(pole).toHaveAttribute("maxLength", "64");
    /* Przewoźnik dosyłki nieznany — domyślny jest przewoźnik PIERWSZEJ paczki. */
    expect(screen.getByLabelText("Przewoźnik")).toHaveValue("DPD");
    const zapisz = screen.getByRole("button", { name: "Zapisz" });
    await userEvent.type(pole, "   ");
    expect(zapisz).toBeDisabled();

    await userEvent.type(pole, "620999888777 ");
    await userEvent.click(zapisz);
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    expect(zapisy()[0].url).toBe("/api/obsluga/klient/Chrzanowski1234/sprawa/dosylka/numer");
    expect(JSON.parse(zapisy()[0].body!)).toEqual({ zamowienie: "z-1", waybill: "620999888777",
      przewoznik: "DPD", wersja: 3, odcisk: SPRAWA.odcisk });
    /* Po zapisie formularz się zamyka, a fokus wraca na odnośnik. */
    await waitFor(() => expect(screen.queryByLabelText("Numer dosyłki")).toBeNull());
    await waitFor(() => expect(within(bezNumeru).getByRole("button", { name: /^wpisz numer/ })).toHaveFocus());
  });

  it("poprawka zaczyna od zapisanego numeru i przewoźnika dosyłki; lista zna przewoźników z bazy", async () => {
    profil = { ...PROFIL, sprawa: DOSLAC, przewoznicy: ["DPD", "GLS", "OTHER"] };
    pokaz();
    await screen.findByRole("list", { name: "Dosyłki" });
    const [wDrodze] = within(listaDosylek()).getAllByRole("listitem");
    await userEvent.click(within(wDrodze).getByRole("button", { name: /^popraw numer/ }));
    expect(screen.getByRole("form", { name: "Popraw numer dosyłki" })).toBeInTheDocument();
    expect(screen.getByLabelText("Numer dosyłki")).toHaveValue("620111222333444");
    /* INPOST spoza listy z bazy dalej jest domyślny — lista go nie podmienia.
       Przewoźnik pierwszej paczki (DPD) stoi raz, „inny” zawsze na końcu. */
    const przewoznik = screen.getByLabelText("Przewoźnik");
    expect(przewoznik).toHaveValue("INPOST");
    expect(within(przewoznik).getAllByRole("option").map((o) => o.getAttribute("value")))
      .toEqual(["INPOST", "DPD", "GLS", "OTHER"]);
    await userEvent.selectOptions(przewoznik, "GLS");
    await userEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(screen.queryByLabelText("Numer dosyłki")).toBeNull();
    expect(within(wDrodze).getByRole("button", { name: /^popraw numer/ })).toHaveFocus();
    expect(zapisy()).toEqual([]);
  });

  it("konflikt świeżości przy numerze mówi zdanie i zostawia wpisany numer", async () => {
    profil = { ...PROFIL, przewoznicy: Z_BAZY, sprawa: DOSLAC };
    konflikt = true;
    pokaz();
    await screen.findByRole("list", { name: "Dosyłki" });
    const [, bezNumeru] = within(listaDosylek()).getAllByRole("listitem");
    await userEvent.click(within(bezNumeru).getByRole("button", { name: /^wpisz numer/ }));
    await userEvent.type(screen.getByLabelText("Numer dosyłki"), "620999888777");
    await userEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    expect(await screen.findByText("Klient dopisał coś po otwarciu ekranu")).toBeInTheDocument();
    expect(screen.getByLabelText("Numer dosyłki")).toHaveValue("620999888777");
    /* Ponowna próba idzie ze świeżą sprawą — tą, którą przyniósł profil. */
    await userEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(zapisy()).toHaveLength(2));
    expect(JSON.parse(zapisy()[1].body!)).toMatchObject({ wersja: SWIEZA.wersja, odcisk: SWIEZA.odcisk });
  });

  /* SONDA PRZEGLĄDU: bez znanego przewoźnika lista podsuwała pierwszego
     z alfabetu i zapis przechodził jednym kliknięciem z przewoźnikiem, którego
     nikt nie wybrał. `UNKNOWN` przychodzi jako przewoźnik pierwszej paczki
     (sonda Allegro) i nie nazywa nikogo — nie jest ani domyślny, ani opcją. */
  it("bez znanego przewoźnika lista zaczyna od pustego wyboru i nie zna `UNKNOWN`", async () => {
    const nieznany = dosylka({ przewoznikZamowienia: "UNKNOWN", bezNumeru: true, ton: "uwaga",
      opis: "Allegro nie ma numeru dosyłki od 2 dni roboczych — wpisz go z Sellasist" });
    profil = { ...PROFIL, przewoznicy: ["ALLEGRO", "DPD", "INPOST", "OTHER"],
      sprawa: { ...DOSLAC, dosylki: [nieznany] } };
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /^wpisz numer/ }));
    await userEvent.type(screen.getByLabelText("Numer dosyłki"), "620999888777");
    const przewoznik = screen.getByLabelText("Przewoźnik");
    expect(przewoznik).toHaveValue("");
    expect(within(przewoznik).getAllByRole("option").map((o) => [o.getAttribute("value"), o.textContent]))
      .toEqual([["", "— wybierz przewoźnika —"], ["ALLEGRO", "Allegro"], ["DPD", "DPD"],
        ["INPOST", "InPost"], ["OTHER", "inny (nie śledzimy)"]]);
    const zapisz = screen.getByRole("button", { name: "Zapisz" });
    expect(zapisz).toBeDisabled();
    await userEvent.selectOptions(przewoznik, "OTHER");
    await userEvent.click(zapisz);
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    expect(JSON.parse(zapisy()[0].body!)).toMatchObject({ waybill: "620999888777", przewoznik: "OTHER" });
  });

  /* Serwer dokłada `OTHER` sam, ale formularz na tym nie polega: bez „inny”
     przewoźnika spoza Allegro nie dałoby się wpisać wcale. */
  it("lista z bazy bez „inny” dalej go dostaje — przewoźnik spoza Allegro to też odpowiedź", async () => {
    profil = { ...PROFIL, przewoznicy: [],
      sprawa: { ...DOSLAC, dosylki: [dosylka({ przewoznikZamowienia: null })] } };
    pokaz();
    await userEvent.click(await screen.findByRole("button", { name: /^wpisz numer/ }));
    expect(within(screen.getByLabelText("Przewoźnik")).getAllByRole("option").map((o) => o.getAttribute("value")))
      .toEqual(["", "OTHER"]);
  });

  /* Wiązanie w obie strony (`CLAUDE.md`): ekran zwrotu prowadzi na profil,
     linijka dosyłki prowadzi z powrotem do zwrotu, z którego odmowy wyszła. */
  it("linijka dosyłki mówi, którego zamówienia dotyczy, i prowadzi do zwrotu", async () => {
    const zOdmowy = dosylka({ zamowienie: "8f3c2a10-5b7e-11ef-a1b2-0242ac120002", zwrotId: 11 });
    const recznie = dosylka({ zamowienie: "c0ffee00-1111-2222-3333-444455556666", zwrotId: null });
    profil = { ...PROFIL, przewoznicy: Z_BAZY, sprawa: { ...DOSLAC, dosylki: [zOdmowy, recznie] } };
    pokaz();
    await screen.findByRole("list", { name: "Dosyłki" });
    const [pierwsza, druga] = within(listaDosylek()).getAllByRole("listitem");
    const zamowienie = within(pierwsza).getByText("zamówienie 8f3c2a10…");
    expect(zamowienie).toHaveAttribute("title", "8f3c2a10-5b7e-11ef-a1b2-0242ac120002");
    expect(within(pierwsza).getByRole("link", { name: "zwrot zamówienia 8f3c2a10" }))
      .toHaveAttribute("href", "/obsluga/zwroty/11");
    expect(within(pierwsza).getByRole("button", { name: "wpisz numer dosyłki zamówienia 8f3c2a10" }))
      .toBeInTheDocument();
    /* Numer wpisany ręcznie, bez odmowy — zwrotu nie ma, odnośnika też nie. */
    expect(within(druga).getByText("zamówienie c0ffee00…")).toBeInTheDocument();
    expect(within(druga).queryByRole("link")).toBeNull();
    expect(zapisy()).toEqual([]);
  });

  it("propozycja pyta słowami kodu, a „Śledź dosyłkę” niesie zwrot, wersję i odcisk", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA,
      propozycjaDosylki: { zwrotId: 11, zamowienie: "z-1", kod: "NEW_ITEM_SENT", odmowaAt: "2026-09-26T10:00:00Z" } };
    pokaz();
    expect(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByText("Odmówiono wypłaty: „Wysłaliśmy nowy towar”. Śledzić dosyłkę?")).toBeInTheDocument();
    await userEvent.click(within(karta()).getByRole("button", { name: "Śledź dosyłkę" }));
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    expect(zapisy()[0].url).toBe("/api/obsluga/klient/Chrzanowski1234/sprawa/dosylka");
    expect(JSON.parse(zapisy()[0].body!)).toEqual({ zwrotId: 11, wersja: 3, odcisk: SPRAWA.odcisk });
  });

  it("propozycja bez sprawy zakłada ją jak pierwszy krok — `wersja: 0`", async () => {
    profil = { ...PROFIL, sprawa: null,
      propozycjaDosylki: { zwrotId: 12, zamowienie: "z-1", kod: "MISSING_PART_SENT", odmowaAt: null } };
    pokaz();
    expect(await screen.findByText("Odmówiono wypłaty: „Wysłaliśmy brakującą część”. Śledzić dosyłkę?"))
      .toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Śledź dosyłkę" }));
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    expect(JSON.parse(zapisy()[0].body!)).toEqual({ zwrotId: 12, wersja: 0, odcisk: "" });
  });

  it("podpowiedź doręczonej dosyłki mówi datę i nie powtarza jej linijką „nowe”", async () => {
    const doreczona = dosylka({ waybill: "620111222333444", przewoznik: "DPD", status: "DELIVERED",
      dostarczonoAt: "2026-09-30T10:00:00Z", opis: "Dosyłka doręczona 30.09", ton: "ok" });
    profil = { ...PROFIL, podpowiedzZakonczenia: true, podpowiedzPowod: "dosylka",
      sprawa: { ...DOSLAC, dosylki: [doreczona],
        nowe: [{ rodzaj: "dosylka_doreczona", tekst: "Dosyłka doręczona 30.09", at: null, cel: null }] } };
    pokaz();
    const k = await screen.findByRole("region", { name: "Sprawa klienta" });
    expect(within(k).getByText("Dosyłka doręczona 30.09. Zakończ sprawę?")).toBeInTheDocument();
    expect(within(k).queryByRole("list", { name: "Nowe od klienta" })).toBeNull();
    expect(within(k).queryByText(/Nic nie czeka w kolejkach/)).toBeNull();
    expect(within(k).getByText("Dosyłka doręczona 30.09").className).toContain("text-ranga-ok");
    expect(within(k).getByRole("button", { name: "Zakończ sprawę" }).className).toContain("btn-primary");
  });

  it("inne „nowe” zostają obok podpowiedzi — klient mógł w tym czasie napisać", async () => {
    const doreczona = dosylka({ dostarczonoAt: "2026-09-30T10:00:00Z", opis: "Dosyłka doręczona 30.09", ton: "ok",
      waybill: "620111222333444" });
    profil = { ...PROFIL, podpowiedzZakonczenia: true, podpowiedzPowod: "dosylka",
      sprawa: { ...DOSLAC, dosylki: [doreczona], nowe: [
        { rodzaj: "dosylka_doreczona", tekst: "Dosyłka doręczona 30.09", at: null, cel: null },
        { rodzaj: "rozmowa", tekst: "Klient napisał 30.09 12:00", at: null, cel: "/obsluga/skrzynka/41" },
      ] } };
    pokaz();
    const nowe = await screen.findByRole("list", { name: "Nowe od klienta" });
    expect(within(nowe).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Klient napisał 30.09 12:00"]);
  });

  it("podpowiedź z powodu terminu mówi dalej o terminie", async () => {
    profil = { ...PROFIL, podpowiedzZakonczenia: true, podpowiedzPowod: "termin", sprawa: SPRAWA };
    pokaz();
    expect(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByText(/Nic nie czeka w kolejkach, a termin kroku „czekamy na zwrot” minął/)).toBeInTheDocument();
  });
});

/* ── SELLASIST przy zamówieniu ───────────────────────────────────────────────
   Pilnujemy: otwarcie profilu nie pyta Sellasist, dopiero rozwinięcie
   zamówienia — jednym GET-em i bez zapisu; bez integracji sekcji nie ma;
   nieznane zamówienie to jedno zdanie; braki stoją na górze; notatka idzie
   jako `{ tekst }` przycięty i rysuje widok z odpowiedzi, bez drugiego odczytu;
   błąd notatek nie udaje „brak notatek”. */

const W_SELLASIST: WidokSellasist = {
  wlaczony: true,
  zamowienie: {
    id: 48211, wLustrze: true, status: "Czeka na towar", statusAt: "2026-10-12T07:30:00Z",
    zebranoAt: "2026-10-12T08:00:00Z", spakowanoAt: null, termin: "2026-10-14",
    przesylki: [{ waybill: "6201112223334", usluga: "InPost Paczkomaty", utworzonoAt: "2026-10-12T09:00:00Z" }],
    braki: [{ nazwa: "Pasek klinowy 13x1000", potrzeba: 2, jest: 1 }],
    kopie: [48300, 48301],
  },
  notatki: [{ data: "2026-10-12T07:45:00Z", tekst: "Klient prosi o dwa paski" }],
  notatkiBlad: null,
};

const odczytySellasist = () => zadania.filter((z) => z.url.startsWith("/api/obsluga/sellasist/"));
const rozwin = async () => userEvent.click(await screen.findByRole("button", { name: /Nóż kosiarki HECHT 1803S/ }));

describe("SELLASIST przy zamówieniu", () => {
  it("otwarcie profilu nie pyta Sellasist; rozwinięcie pyta raz i niczego nie zapisuje", async () => {
    sellasist = W_SELLASIST;
    pokaz();
    await screen.findByText("Chrzanowski1234");
    expect(odczytySellasist()).toEqual([]);
    await rozwin();
    const sekcja = await screen.findByRole("region", { name: "Sellasist" });
    expect(within(sekcja).getByText("Czeka na towar")).toBeInTheDocument();
    expect(odczytySellasist()).toEqual([{ metoda: "GET", url: "/api/obsluga/sellasist/zamowienie/z-1", body: null }]);
    expect(zapisy()).toEqual([]);
  });

  it("bez integracji sekcji nie ma wcale", async () => {
    pokaz();
    await rozwin();
    await waitFor(() => expect(odczytySellasist()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/Sprawdzam zamówienie w Sellasist/)).toBeNull());
    expect(screen.queryByRole("region", { name: "Sellasist" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Dodaj notatkę do Sellasist" })).toBeNull();
  });

  it("nieznane zamówienie to jedno zdanie, bez formularza notatki", async () => {
    sellasist = { ...BEZ_SELLASIST, wlaczony: true };
    pokaz();
    await rozwin();
    const sekcja = await screen.findByRole("region", { name: "Sellasist" });
    expect(within(sekcja).getByText("nie zna tego zamówienia.")).toBeInTheDocument();
    expect(within(sekcja).queryByRole("textbox")).toBeNull();
  });

  it("pokazuje braki, stan magazynu, termin, etykiety, kopie i notatki", async () => {
    sellasist = W_SELLASIST;
    pokaz();
    await rozwin();
    const sekcja = await screen.findByRole("region", { name: "Sellasist" });
    const braki = within(sekcja).getByRole("list", { name: "Braki do spakowania" });
    expect(within(braki).getByText("Pasek klinowy 13x1000")).toBeInTheDocument();
    expect(within(braki).getByText("jest 1 z 2")).toBeInTheDocument();
    expect(within(sekcja).getByText(/^zebrano .*, jeszcze bez etykiety$/)).toBeInTheDocument();
    expect(within(sekcja).getByText("14 października 2026")).toBeInTheDocument();
    expect(within(sekcja).getByText("6201112223334")).toBeInTheDocument();
    expect(within(sekcja).getByText("InPost Paczkomaty")).toBeInTheDocument();
    expect(within(sekcja).getByText("2 (nr 48300, 48301) — zwykle dosyłki")).toBeInTheDocument();
    const notatki = within(sekcja).getByRole("list", { name: "Notatki w Sellasist" });
    expect(within(notatki).getByText("Klient prosi o dwa paski")).toBeInTheDocument();
  });

  it("notatka idzie jako { tekst } przycięty i rysuje notatki z odpowiedzi", async () => {
    sellasist = W_SELLASIST;
    pokaz();
    await rozwin();
    const sekcja = await screen.findByRole("region", { name: "Sellasist" });
    const przycisk = within(sekcja).getByRole("button", { name: "Dodaj notatkę do Sellasist" });
    expect(przycisk).toBeDisabled();
    const pole = within(sekcja).getByLabelText("Notatka dla magazynu");
    expect(pole).toHaveAttribute("maxLength", "1000");
    await userEvent.type(pole, "  Dołożyć drugi pasek  ");
    await userEvent.click(przycisk);
    expect(await within(sekcja).findByText(/Dołożyć drugi pasek\s+\(Ola, WERTIS\)/)).toBeInTheDocument();
    expect(zapisy()).toEqual([{ metoda: "POST", url: "/api/obsluga/sellasist/zamowienie/z-1/notatka",
      body: JSON.stringify({ tekst: "Dołożyć drugi pasek" }) }]);
    /* Widok z odpowiedzi wystarcza — drugiego odczytu Sellasist nie ma. */
    expect(odczytySellasist().filter((z) => z.metoda === "GET")).toHaveLength(1);
    expect(pole).toHaveValue("");
  });

  it("odmowa notatki mówi zdanie serwera i zostawia wpisany tekst", async () => {
    sellasist = W_SELLASIST;
    bladNotatki = "Sellasist nie odpowiedział.";
    pokaz();
    await rozwin();
    const sekcja = await screen.findByRole("region", { name: "Sellasist" });
    const pole = within(sekcja).getByLabelText("Notatka dla magazynu");
    await userEvent.type(pole, "Pilne");
    await userEvent.click(within(sekcja).getByRole("button", { name: "Dodaj notatkę do Sellasist" }));
    expect(await within(sekcja).findByText("Sellasist nie odpowiedział.")).toBeInTheDocument();
    expect(pole).toHaveValue("Pilne");
  });

  it("zamówienie spoza lustra: stan nieznany, bez „jeszcze nie zebrano”; notatki i formularz zostają", async () => {
    sellasist = { ...W_SELLASIST, zamowienie: { ...W_SELLASIST.zamowienie!, wLustrze: false, status: null,
      statusAt: null, zebranoAt: null, spakowanoAt: null, termin: null, przesylki: [], braki: [], kopie: [] } };
    pokaz();
    await rozwin();
    const sekcja = await screen.findByRole("region", { name: "Sellasist" });
    expect(within(sekcja).getByText("stan zamówienia jeszcze nie dotarł z Sellasist.")).toBeInTheDocument();
    expect(within(sekcja).queryByText("jeszcze nie zebrano")).toBeNull();
    expect(within(sekcja).queryByText("bez statusu")).toBeNull();
    expect(within(sekcja).getByText("Klient prosi o dwa paski")).toBeInTheDocument();
    expect(within(sekcja).getByRole("button", { name: "Dodaj notatkę do Sellasist" })).toBeInTheDocument();
  });

  it("błąd odczytu notatek nie udaje braku notatek; stan zamówienia zostaje", async () => {
    sellasist = { ...W_SELLASIST, notatki: [], notatkiBlad: "Sellasist prosi o przerwę." };
    pokaz();
    await rozwin();
    const sekcja = await screen.findByRole("region", { name: "Sellasist" });
    expect(within(sekcja).getByText("Sellasist prosi o przerwę.")).toBeInTheDocument();
    expect(within(sekcja).queryByText("Brak notatek.")).toBeNull();
    expect(within(sekcja).getByText("Czeka na towar")).toBeInTheDocument();
  });
});

describe("źródło numeru dosyłki", () => {
  it("numer mówi, skąd go znamy — także z etykiety w Sellasist", async () => {
    const Z_SELLASIST = dosylka({ zamowienie: "z-5", waybill: "SEL-777", przewoznik: "DPD", zrodlo: "sellasist",
      opis: "Dosyłka nadana" });
    const RECZNA = dosylka({ zamowienie: "z-6", waybill: "R-1", przewoznik: "DPD", zrodlo: "recznie", opis: "Dosyłka w drodze" });
    profil = { ...PROFIL, przewoznicy: Z_BAZY, sprawa: { ...DOSLAC, dosylki: [W_DRODZE, Z_SELLASIST, RECZNA, BEZ_NUMERU] } };
    pokaz();
    await screen.findByRole("list", { name: "Dosyłki" });
    const [allegro, sellasistowa, reczna, bez] = within(listaDosylek()).getAllByRole("listitem");
    expect(within(allegro).getByText("numer z Allegro")).toBeInTheDocument();
    expect(within(sellasistowa).getByText("numer z etykiety w Sellasist")).toBeInTheDocument();
    expect(within(reczna).getByText("numer wpisany ręcznie")).toBeInTheDocument();
    expect(within(bez).queryByText(/^numer /)).toBeNull();
    expect(zapisy()).toEqual([]);
  });
});

describe("Najnowsze zamówienie na pasku drogi", () => {
  const z = (id: string, kupionoAt: string | null) => ({ ...PROFIL.zamowienia[0], id, kupionoAt });

  it("wybiera po dacie zakupu, nie po miejscu na liście", () => {
    expect(najnowszeZamowienie([z("stare", "2026-08-01T10:00:00Z"), z("nowe", "2026-09-30T10:00:00Z"),
      z("srodek", "2026-09-01T10:00:00Z")])?.id).toBe("nowe");
  });

  it("zamówienie bez daty przegrywa z każdym z datą, a pusta lista nie ma zamówienia", () => {
    expect(najnowszeZamowienie([z("bez", null), z("z-data", "2026-08-01T10:00:00Z")])?.id).toBe("z-data");
    expect(najnowszeZamowienie([])).toBeNull();
  });
});

/* ── AUTOMAT W CIENIU na karcie sprawy ───────────────────────────────────────
   Pilnujemy: propozycja przy otwarciu nie zapisuje niczego; „Weź ten krok”
   wypełnia opis i dzień kroku BEZ zapisu, a zapis robi człowiek swoim
   przyciskiem; „zakończ” nie ma własnego przycisku, tylko robi z „Zakończ
   sprawę” akcję główną i nie klika jej; „brak” to jedno zdanie. */
describe("AUTOMAT W CIENIU na karcie sprawy", () => {
  /* Termin za pięć dni, na 15:00 czasu przeglądarki — mieści się w kalendarzu. */
  const zaPiecDni = () => { const d = new Date(); d.setDate(d.getDate() + 5); d.setHours(15, 0, 0, 0); return d; };

  it("propozycja kroku: opis, termin, powód i odnośnik — otwarcie bez zapisu", async () => {
    const kiedy = zaPiecDni();
    profil = { ...PROFIL, sprawa: SPRAWA, krokAutomatu: { rodzaj: "paczka_klienta",
      opis: "sprawdzić, czy klient nadał paczkę do serwisu", termin: kiedy.toISOString(),
      powod: "Klient zgodził się odesłać towar 3 dni temu", link: "/obsluga/reklamacje/3" } };
    pokaz();
    const p = await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByRole("region", { name: "Propozycja automatu" });
    expect(within(p).getByText("sprawdzić, czy klient nadał paczkę do serwisu")).toBeInTheDocument();
    expect(within(p).getByText(/^· do /)).toBeInTheDocument();
    expect(within(p).getByText("Klient zgodził się odesłać towar 3 dni temu")).toBeInTheDocument();
    expect(within(p).getByRole("link", { name: "Otwórz" })).toHaveAttribute("href", "/obsluga/reklamacje/3");
    expect(within(p).queryByText(/Copilot/)).toBeNull();
    await screen.findByRole("button", { name: "Przejmij" });
    expect(zapisy()).toEqual([]);
  });

  it("„Weź ten krok” wypełnia formularz bez zapisu; zapisuje dopiero człowiek", async () => {
    const kiedy = zaPiecDni();
    profil = { ...PROFIL, sprawa: SPRAWA, krokAutomatu: { rodzaj: "dosylka",
      opis: "dosłać nóż kosiarki", termin: kiedy.toISOString(), powod: "Odmowa z kodem dosyłki", link: null } };
    pokaz();
    const p = await screen.findByRole("region", { name: "Propozycja automatu" });
    expect(within(p).queryByRole("link", { name: "Otwórz" })).toBeNull();
    await userEvent.click(within(p).getByRole("button", { name: "Weź ten krok" }));
    expect(screen.getByLabelText("Następny krok", { selector: "input" })).toHaveValue("dosłać nóż kosiarki");
    expect(screen.getByLabelText("Termin kroku")).toHaveValue(dataLokalna(kiedy.toISOString()));
    expect(zapisy()).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Zapisz krok" }));
    await waitFor(() => expect(zapisy()).toHaveLength(1));
    const cialo = JSON.parse(zapisy()[0].body!);
    expect(cialo.krok).toBe("dosłać nóż kosiarki");
    /* Dzień automatu, godzina kalendarza: ósma rano jak każdy krok. */
    expect(dataLokalna(cialo.krokDo)).toBe(dataLokalna(kiedy.toISOString()));
    expect(new Date(cialo.krokDo).getHours()).toBe(8);
  });

  it("termin poza kalendarzem zostawia dzień pusty — człowiek wybiera sam", async () => {
    profil = { ...PROFIL, krokAutomatu: { rodzaj: "odpowiedz", opis: "odpowiedzieć na pytanie o dobór",
      termin: new Date().toISOString(), powod: "Klient czeka od rana", link: "/obsluga/skrzynka/41" } };
    pokaz();
    await userEvent.click(await within(await screen.findByRole("region", { name: "Propozycja automatu" }))
      .findByRole("button", { name: "Weź ten krok" }));
    expect(screen.getByLabelText("Następny krok", { selector: "input" })).toHaveValue("odpowiedzieć na pytanie o dobór");
    expect(screen.getByLabelText("Termin kroku")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Zapisz krok" })).toBeDisabled();
    expect(zapisy()).toEqual([]);
  });

  it("„zakończ” nie klika niczego: bez własnego przycisku, „Zakończ sprawę” staje się główną akcją", async () => {
    profil = { ...PROFIL, sprawa: { ...SPRAWA, poTerminie: false, nowe: [] }, krokAutomatu: { rodzaj: "zakoncz",
      opis: "pieniądze wróciły, klient nie dopisał", termin: null, powod: "Zwrot pieniędzy 12.10", link: null } };
    pokaz();
    const p = await screen.findByRole("region", { name: "Propozycja automatu" });
    expect(within(p).getByText("Automat proponuje zakończyć sprawę:")).toBeInTheDocument();
    expect(within(p).queryByRole("button")).toBeNull();
    const zakoncz = within(karta()).getByRole("button", { name: "Zakończ sprawę" });
    /* Akcja główna ma inną klasę niż drugorzędna — porównanie z „Zmień krok”. */
    expect(zakoncz.className).not.toBe(within(karta()).getByRole("button", { name: "Zmień krok" }).className);
    await screen.findByRole("button", { name: "Przejmij" });
    expect(zapisy()).toEqual([]);
  });

  it("„brak” to jedno zdanie bez przycisku", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA, krokAutomatu: { rodzaj: "brak", opis: "", termin: null, powod: "", link: null } };
    pokaz();
    expect(await within(await screen.findByRole("region", { name: "Sprawa klienta" }))
      .findByText("Automat: nic do zrobienia")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Propozycja automatu" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Weź ten krok" })).toBeNull();
  });

  it("bez pola (starszy serwer) karta wygląda jak dotąd", async () => {
    profil = { ...PROFIL, sprawa: SPRAWA };
    pokaz();
    await screen.findByRole("button", { name: "Przejmij" });
    expect(screen.queryByText(/Automat/)).toBeNull();
  });
});
