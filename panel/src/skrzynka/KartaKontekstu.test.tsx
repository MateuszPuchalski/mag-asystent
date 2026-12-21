import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { KartaKontekstu } from "./KartaKontekstu";
import { ustawKadr } from "../test/kadr";
import type { HistoriaKlienta, OsRozmowy } from "../api/typy";

/* ── Karta zakupu i klienta nad rozmową ─────────────────────────────────────
   Pilnujemy: karta pokazuje to, co mamy, nie udaje tego, czego nie mamy
   (przesyłka niesprawdzona), nie stoi pustą ramką, zwija się do jednej linii
   z zapamiętanym wyborem i nie wywraca rozmowy przy złym ładunku historii.
   Karta niczego nie pobiera: żaden zapis ani zapytanie do przewoźnika. */

const pozycja = (n: Record<string, unknown> = {}) => ({
  offerId: "oferta-1", nazwa: "NÓŻ TRAKTORKA KOSIARKI DO MTD 54cm", sku: "W27-1310", ilosc: 1,
  cenaGrosze: 8999, waluta: "PLN", zwracana: false, wracaIlosc: 0, twId: null, twSymbol: null,
  twZrodlo: null, ofertaZdjecie: "brak", ...n,
});

const dane = (n: Record<string, unknown> = {}): OsRozmowy => ({
  rozmowa: { id: 10 }, os: [], droga: [], oferta: null,
  zamowienie: {
    externalId: "17147703077", link: "https://allegro.example/zam", przesylka: null,
    pobrane: { externalId: "17147703077", status: "READY_FOR_PROCESSING", platnoscTyp: "ONLINE",
      platnoscAt: "2026-10-02T14:12:00.000Z", kupionoAt: "2026-10-02T14:10:00.000Z",
      sumaGrosze: 8999, waluta: "PLN", pozycje: [pozycja()] },
  },
  ...n,
} as unknown as OsRozmowy);

const historia = (n: Partial<HistoriaKlienta> = {}): HistoriaKlienta =>
  ({ login: "k", wpisy: [], ...n } as HistoriaKlienta);

/* Droga klienta, jak ją odda serwer dla tego zamówienia: zakup bez reklamacji,
   z rozmową tej karty i z jedną inną sprawą. */
const droga = (n: Record<string, unknown> = {}) => ({
  orderId: "17147703077", linkZamowienia: null, reklamacja: null, sprawy: [],
  zamowienie: { kupionoAt: "2026-10-02T14:10:00.000Z", platnoscAt: "2026-10-02T14:12:00.000Z",
    platnoscTyp: "ONLINE", sumaGrosze: 8999, waluta: "PLN" },
  przesylka: { waybill: null, przewoznik: null, status: null, dostarczonoAt: null, sprawdzonoAt: null },
  droga: [
    { rodzaj: "rozmowa", id: 10, at: "2026-10-03T08:00:00.000Z", opis: null },
    { rodzaj: "zwrot", id: 77, at: "2026-10-04T08:00:00.000Z", opis: null },
  ],
  ...n,
});

let zapisy: string[] = [];
let drogaSerwera: unknown = droga();
beforeEach(() => {
  zapisy = [];
  drogaSerwera = droga();
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    zapisy.push(`${init?.method ?? "GET"} ${url}`);
    return new Response(JSON.stringify(url.includes("/api/obsluga/droga/") ? drogaSerwera : {}));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const pokaz = (d: OsRozmowy, h?: HistoriaKlienta) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><KartaKontekstu dane={d} historia={h} /></MemoryRouter></QueryClientProvider>);

describe("KartaKontekstu", () => {
  it("pokazuje towar, SKU, ilość z ceną, numer zamówienia i sumę", () => {
    pokaz(dane(), historia({ wpisy: [{ rodzaj: "zwrot" } as never] }));
    const karta = screen.getByRole("region", { name: "Kontekst zakupu" });
    expect(karta).toHaveTextContent("NÓŻ TRAKTORKA KOSIARKI DO MTD 54cm");
    expect(karta).toHaveTextContent("W27-1310");
    expect(karta).toHaveTextContent("1 × 89,99 PLN");
    expect(karta).toHaveTextContent("17147703077");
    expect(screen.getByRole("link", { name: "Otwórz zamówienie w Allegro" })).toHaveAttribute("href", "https://allegro.example/zam");
  });

  it("pasek drogi: zakup i doręczono bez zmyślonego „nie”, a ta rozmowa stoi jako „tu jesteś”", async () => {
    pokaz(dane());
    const pasek = await screen.findByRole("list", { name: "Droga sprawy" });
    expect(pasek).toHaveTextContent("Zakup");
    expect(pasek).toHaveTextContent("02.10");
    /* Przesyłki nie sprawdzano — pasek mówi to, zamiast datą doręczenia. */
    expect(pasek).toHaveTextContent("Doręczono");
    expect(pasek).toHaveTextContent("nie sprawdzono");
    expect(pasek).not.toHaveTextContent("Zgłoszenie");
    const tu = pasek.querySelector('[aria-current="location"]');
    expect(tu).toHaveAttribute("data-przystanek", "rozmowa");
    expect(tu?.querySelector("a")).toBeNull();
    expect(screen.getByRole("link", { name: /Zwrot z .* — otwórz zwrot/ })).toHaveAttribute("href", "/obsluga/zwroty/77");
    /* Numer stoi w nagłówku karty, nie drugi raz w pasku. */
    expect(pasek).not.toHaveTextContent("17147703077");
  });

  it("po sprawdzeniu przesyłki pasek mówi, co wiemy o doręczeniu", async () => {
    drogaSerwera = droga({ przesylka: { waybill: "JJD1", przewoznik: "DPD", status: "IN_TRANSIT",
      dostarczonoAt: null, sprawdzonoAt: "2026-10-03T08:00:00.000Z" } });
    pokaz(dane());
    const pasek = await screen.findByRole("list", { name: "Droga sprawy" });
    expect(pasek).toHaveTextContent("w drodze do klienta · DPD");
    expect(pasek).not.toHaveTextContent("nie sprawdzono");
    /* Numeru listu pasek tu nie powtarza: ma go blok „Paczka zamówienia”. */
    expect(pasek).not.toHaveTextContent("JJD1");
  });

  it("anulowane zamówienie jest nazwane, a pasek drogi zostaje: anulowany zakup też ma sprawy", async () => {
    const d = dane();
    ((d.zamowienie as never as { pobrane: { status: string } }).pobrane).status = "CANCELLED";
    pokaz(d);
    expect(screen.getByText("anulowane")).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Droga sprawy" })).toBeInTheDocument();
  });

  it("zamówienie powiązane, ale niepobrane, też ma pasek drogi", async () => {
    const d = dane();
    (d.zamowienie as never as { pobrane: unknown }).pobrane = null;
    pokaz(d);
    expect(await screen.findByRole("list", { name: "Droga sprawy" })).toBeInTheDocument();
  });

  it("nie stoi pustą ramką, gdy nie ma ani zakupu, ani historii", () => {
    /* Bez loginu nie wiemy, KTO pisze, więc „nowy klient” byłby kłamstwem. */
    const { container } = pokaz(dane({ zamowienie: null, oferta: null }), historia({ login: null }));
    expect(container.querySelector("section")).toBeNull();
  });

  it("bez zamówienia nie powtarza oferty, którą pokazuje kolumna obok", () => {
    /* Ta sama oferta stała trzy razy: w karcie, w kolumnie i w paśmie
       odpowiedzi. Bez zakupu i bez historii karta nie ma nic własnego. */
    const { container } = pokaz(dane({ zamowienie: null, oferta: { externalId: "o-9", pobrana: {
      nazwa: "Kosiarka testowa", sku: "KT-1", cenaGrosze: 1000, waluta: "PLN", zdjecie: "brak" } } }),
    historia({ login: null }));
    expect(container.querySelector("section")).toBeNull();
    expect(screen.queryByText("Kosiarka testowa")).toBeNull();
  });

  it("bez zamówienia karta nazywa się „Klient”, nie „Zakup”", () => {
    pokaz(dane({ zamowienie: null, oferta: null }), historia());
    const karta = screen.getByRole("region", { name: "Kontekst zakupu" });
    expect(karta).toHaveTextContent("Klient");
    expect(karta).not.toHaveTextContent("Zakup");
  });

  it("pasek klienta: nowy klient, gdy login znany, a historii brak", () => {
    pokaz(dane(), historia());
    expect(screen.getByText("Nowy klient")).toBeInTheDocument();
  });

  /* Wiersz „Klient" w kolumnie nie staje przy pierwszym zakupie, a tylko na
     profilu zakłada się sprawę klienta. Karta jest domem klienta, więc to
     ona prowadzi na profil — i robi to także wtedy, gdy klient ma historię. */
  it("linia klienta prowadzi na profil — przy pierwszym zakupie też", () => {
    pokaz(dane(), historia({ wpisy: [{ rodzaj: "zakup", zamowienieId: "17147703077" } as never] }));
    expect(screen.getByText("Nowy klient")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Profil klienta" })).toHaveAttribute("href", "/obsluga/klient/k");
  });

  it("bez loginu odnośnika do profilu nie ma — nie wiemy, czyj to profil", () => {
    pokaz(dane(), historia({ login: null, wpisy: [{ rodzaj: "zakup", zamowienieId: "inne" } as never] }));
    expect(screen.getByText(/Wcześniej u nas: 1 zakup/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Profil klienta" })).toBeNull();
  });

  /* Serwer podaje numer i odnośnik od razu, a treść dojeżdża synchronizacją.
     Kolumna numeru nie powtarza, więc w tym oknie karta jest jedynym miejscem,
     skąd agent poda klientowi numer i otworzy zamówienie w Allegro. */
  it("numer, kopiowanie i Allegro stoją, zanim przyjedzie treść zamówienia", () => {
    const d = dane();
    (d.zamowienie as never as { pobrane: unknown }).pobrane = null;
    pokaz(d);
    const karta = screen.getByRole("region", { name: "Kontekst zakupu" });
    expect(karta).toHaveTextContent("17147703077");
    expect(screen.getByTitle("Kopiuj numer zamówienia")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Otwórz zamówienie w Allegro" }))
      .toHaveAttribute("href", "https://allegro.example/zam");
  });

  it("przy samej ofercie i niepobranym zamówieniu nie twierdzi, że zamówienia nie powiązano", () => {
    const d = dane({ oferta: { externalId: "o-9", pobrana: {
      nazwa: "Kosiarka testowa", sku: "KT-1", cenaGrosze: 1000, waluta: "PLN", zdjecie: "brak" } } });
    (d.zamowienie as never as { pobrane: unknown }).pobrane = null;
    pokaz(d);
    const karta = screen.getByRole("region", { name: "Kontekst zakupu" });
    expect(karta).toHaveTextContent("treść zamówienia jeszcze nie pobrana");
    expect(karta).not.toHaveTextContent("zamówienia jeszcze nie powiązano");
    expect(karta).toHaveTextContent("17147703077");
    /* Obok numeru miejsce sumy czyta się jak suma zamówienia. Cena oferty
       stoi więc przy ofercie, podpisana, i tylko tam. */
    expect(karta).toHaveTextContent("cena w ofercie 10,00");
    expect(karta.textContent?.match(/10,00/g) ?? []).toHaveLength(1);
  });

  it("pasek klienta: wcześniejsze sprawy słowem, bez „nowy klient”", () => {
    pokaz(dane(), historia({ wpisy: [{ rodzaj: "zwrot" } as never, { rodzaj: "zwrot" } as never] }));
    expect(screen.getByText(/Wcześniej u nas: 2 zwroty/)).toBeInTheDocument();
    expect(screen.queryByText("Nowy klient")).toBeNull();
  });

  /* Serwer oddaje historię razem z tym zakupem. „Wcześniej" znaczy przed nim,
     więc zakup rozmowy i jego sprawy nie liczą się jako wcześniejsze. */
  it("nie liczy bieżącego zakupu jako „wcześniej”", () => {
    pokaz(dane(), historia({ wpisy: [{ rodzaj: "zakup", zamowienieId: "17147703077" } as never] }));
    expect(screen.getByText("Nowy klient")).toBeInTheDocument();
    expect(screen.queryByText(/Wcześniej u nas/)).toBeNull();
  });

  it("zwrot tego zakupu też nie robi z klienta stałego", () => {
    pokaz(dane(), historia({ wpisy: [{ rodzaj: "zwrot", zamowienieId: "17147703077" } as never] }));
    expect(screen.getByText("Nowy klient")).toBeInTheDocument();
  });

  it("inny zakup to historia", () => {
    pokaz(dane(), historia({ wpisy: [{ rodzaj: "zakup", zamowienieId: "inne" } as never] }));
    expect(screen.getByText(/Wcześniej u nas: 1 zakup/)).toBeInTheDocument();
    expect(screen.queryByText("Nowy klient")).toBeNull();
  });

  /* Linijki „Nowy klient" nie ma w kolumnie obok. Przy 1366 px karta bywa
     poza kadrem i zwinięta, więc fakt musi stać także w jednej linii. */
  it("„Nowy klient” stoi w karcie zwiniętej i w pasku nad osią", async () => {
    const { unmount } = pokaz(dane(), historia());
    await userEvent.click(screen.getByRole("button", { name: "Zwiń kartę zakupu" }));
    expect(screen.getByRole("button", { name: /rozwiń/ })).toHaveTextContent("Nowy klient");
    unmount();
    window.localStorage.clear();
    pokaz(dane(), historia());
    act(() => ustawKadr(false));
    expect(screen.getByRole("button", { name: /Pokaż kartę zakupu/ })).toHaveTextContent("Nowy klient");
  });

  it("pozycja, o którą pyta klient, stoi pierwsza", () => {
    const d = dane({ oferta: { externalId: "o3", pobrana: null } });
    ((d.zamowienie as never as { pobrane: { pozycje: unknown[] } }).pobrane).pozycje =
      [pozycja(), pozycja({ offerId: "o2", nazwa: "Drugi" }), pozycja({ offerId: "o3", nazwa: "Trzeci" })];
    pokaz(d);
    const lista = screen.getByText("Trzeci").closest("ul")!;
    expect(lista.firstElementChild).toHaveTextContent("Trzeci");
    expect(lista).toHaveTextContent("+ 1 pozycja");
  });

  it("kilka pozycji bez oferty: karta mówi ich liczbę, nie zgaduje towaru", async () => {
    const d = dane({ oferta: null });
    ((d.zamowienie as never as { pobrane: { pozycje: unknown[] } }).pobrane).pozycje =
      [pozycja(), pozycja({ offerId: "o2", nazwa: "Drugi" }), pozycja({ offerId: "o3", nazwa: "Trzeci" })];
    pokaz(d);
    await userEvent.click(screen.getByRole("button", { name: "Zwiń kartę zakupu" }));
    const zwinieta = screen.getByRole("button", { name: /rozwiń/ });
    expect(zwinieta).toHaveTextContent("3 pozycje");
    expect(zwinieta).not.toHaveTextContent("NÓŻ TRAKTORKA");
  });

  it("zły ładunek historii nie wywraca karty", () => {
    expect(() => pokaz(dane(), {} as never)).not.toThrow();
    expect(screen.getByRole("region", { name: "Kontekst zakupu" })).toBeInTheDocument();
    expect(screen.queryByText("Nowy klient")).toBeNull();
  });

  it("zwija się do jednej linii z nazwą i sumą, a wybór zostaje w przeglądarce", async () => {
    const { unmount } = pokaz(dane());
    await userEvent.click(screen.getByRole("button", { name: "Zwiń kartę zakupu" }));
    const zwinieta = screen.getByRole("button", { name: /rozwiń/ });
    expect(zwinieta).toHaveTextContent("NÓŻ TRAKTORKA KOSIARKI DO MTD 54cm");
    expect(zwinieta).toHaveTextContent("89,99 PLN");
    expect(screen.queryByRole("list", { name: "Droga sprawy" })).toBeNull();
    unmount();
    pokaz(dane());
    expect(screen.getByRole("button", { name: /rozwiń/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /rozwiń/ }));
    expect(await screen.findByRole("list", { name: "Droga sprawy" })).toBeInTheDocument();
  });

  it("pokazuje dwie pozycje i liczy resztę, zamiast rozpychać oś", () => {
    const d = dane();
    ((d.zamowienie as never as { pobrane: { pozycje: unknown[] } }).pobrane).pozycje =
      [pozycja(), pozycja({ offerId: "o2", nazwa: "Drugi" }), pozycja({ offerId: "o3", nazwa: "Trzeci" }),
        pozycja({ offerId: "o4", nazwa: "Czwarty" })];
    pokaz(d);
    expect(screen.getByText("Drugi")).toBeInTheDocument();
    expect(screen.queryByText("Trzeci")).toBeNull();
    expect(screen.getByText(/\+ 2 pozycje w zamówieniu/)).toBeInTheDocument();
  });

  it.each([[3, "+ 1 pozycja"], [4, "+ 2 pozycje"], [7, "+ 5 pozycji"], [13, "+ 11 pozycji"], [14, "+ 12 pozycji"]])(
    "resztę pozycji odmienia w trzech formach: %i pozycji → „%s”", (razem, oczekiwane) => {
      const d = dane();
      ((d.zamowienie as never as { pobrane: { pozycje: unknown[] } }).pobrane).pozycje =
        Array.from({ length: razem }, (_, i) => pozycja({ offerId: `o${i}`, nazwa: `Towar ${i}` }));
      pokaz(d);
      expect(screen.getByText(new RegExp(`^${oczekiwane.replace("+", "\\+")} w zamówieniu`))).toBeInTheDocument();
    });

  it("niczego nie zapisuje i nie pyta serwera o przesyłkę", () => {
    pokaz(dane(), historia());
    /* „Zła paczka” stoi przy numerze zamówienia, a sama obecność nic nie wysyła. */
    expect(screen.getByRole("button", { name: "Zła paczka" })).toBeInTheDocument();
    expect(zapisy.filter((z) => !z.startsWith("GET "))).toEqual([]);
    expect(zapisy.some((z) => /przesylk/i.test(z))).toBe(false);
  });

  describe("streszczenie przypięte, gdy karty nie widać", () => {
    /* Oś zjeżdża na dół przy otwarciu i chowa kartę za górną krawędzią. Pasek
       ma istnieć WYŁĄCZNIE wtedy; w kadrze dublowałby kartę o linię wyżej. */
    const przypiety = () => screen.queryByRole("button", { name: /Pokaż kartę zakupu/ });

    it("karta w kadrze — paska nie ma", () => {
      pokaz(dane());
      expect(przypiety()).toBeNull();
    });

    it("karta poza kadrem — pasek niesie towar i cenę, a kliknięcie przewija do karty", async () => {
      pokaz(dane());
      act(() => ustawKadr(false));
      const pasek = przypiety();
      expect(pasek).not.toBeNull();
      expect(pasek).toHaveTextContent("NÓŻ TRAKTORKA KOSIARKI DO MTD 54cm");
      expect(pasek).toHaveTextContent("89,99 PLN");
      /* Przewija listę, nie stronę: `scrollIntoView` wypychał nagłówek ekranu. */
      const przewin = vi.fn();
      const wstrzyknieto = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo");
      Element.prototype.scrollTo = przewin as unknown as typeof Element.prototype.scrollTo;
      const skokStrony = vi.spyOn(Element.prototype, "scrollIntoView");
      skokStrony.mockClear();
      await userEvent.click(pasek!);
      if (wstrzyknieto) Object.defineProperty(Element.prototype, "scrollTo", wstrzyknieto);
      else delete (Element.prototype as unknown as Record<string, unknown>).scrollTo;
      expect(przewin).toHaveBeenCalledTimes(1);
      expect(przewin.mock.calls[0][0]).toMatchObject({ behavior: "smooth" });
      expect(skokStrony).not.toHaveBeenCalled();
    });

    it("powrót karty do kadru zdejmuje pasek", () => {
      pokaz(dane());
      act(() => ustawKadr(false));
      expect(przypiety()).not.toBeNull();
      act(() => ustawKadr(true));
      expect(przypiety()).toBeNull();
    });

    it("zwinięta karta poza kadrem też ma pasek", () => {
      window.localStorage.setItem("wertis.skrzynka.karta.zwinieta", "1");
      pokaz(dane());
      act(() => ustawKadr(false));
      expect(przypiety()).not.toBeNull();
    });

    it("pasek nie zabiera miejsca w układzie osi", () => {
      /* `space-y-3` osi doliczyłby odstęp każdemu dziecku; wrapper musi go mieć
         wyzerowanego i zerową wysokość, inaczej pasek przesuwa wypowiedzi. */
      const { container } = pokaz(dane());
      const wrapper = container.querySelector(".sticky");
      expect(wrapper).not.toBeNull();
      expect(wrapper!.className).toMatch(/!mt-0/);
      expect(wrapper!.className).toMatch(/\bh-0\b/);
    });

    it("rozmowa bez zakupu i historii nie ma ani karty, ani paska", () => {
      pokaz(dane({ zamowienie: null, oferta: null }));
      act(() => ustawKadr(false));
      expect(przypiety()).toBeNull();
      expect(screen.queryByRole("region", { name: "Kontekst zakupu" })).toBeNull();
    });
  });
});
