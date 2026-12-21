import type { Zwrot } from "../api/typy";

/**
 * Kody, po których człowiek szuka zwrotu — wszystkie, jakie zwrot niesie.
 *
 * Numer zwrotu bywa doklejony na paczce, identyfikator z Allegro wpada
 * z odnośnika, numer zamówienia z rozmowy z klientem, numer korekty z Subiekta.
 * Numer listu też, bo szuka się po naklejce. Enter dalej pyta serwer — tamta
 * droga zna też numery paczek, których w modelu pracy nie ma.
 *
 * LOGIN KUPUJĄCEGO odpowiada na inne pytanie niż numery: nie „gdzie jest TA
 * paczka", tylko „co jeszcze mam od TEGO klienta". To pytanie pada przy
 * rozmowie, w której klient mówi o dwóch przesyłkach naraz.
 *
 * NAZWA ODBIORCY I PRZEWOŹNIK, bo paczki nakleja klient albo kurier, więc
 * numeru listu z WRACAJĄCEGO kartonu nasz system nie zna. Zostaje to, co na
 * naklejce widać: kto na niej stoi i czyim samochodem przyjechała.
 *
 * Przewoźnik ma też własną listę rozwijaną i to NIE jest dublowanie: lista
 * odpowiada na „pokaż wszystko od InPostu", a człon frazy zawęża trafienia po
 * kimś innym. Aliasy niżej biorą się stąd, że na naklejce stoi „Paczkomat",
 * a w danych `INPOST`.
 */
export const kody = (z: Zwrot) =>
  /* NOTATKA WCHODZI DO SZUKANIA. Numer sprawy z Allegro o zaginionej paczce
     nie ma własnego pola i ląduje w notatce biura. Notatka jest też jedynym
     miejscem, gdzie biuro pisze WŁASNYMI słowami; bez niej im lepiej ktoś
     opisał sprawę, tym trudniej ją znaleźć. */
  /* TOWAR WCHODZI DO SZUKANIA. Pytanie „gdzie jest zwrot z tym
     gaźnikiem" pada przy kartonie bez etykiety i przy telefonie od klienta.
     Nazwa, symbol kartoteki, SKU sprzedawcy i EAN — te same kody, które stoją
     przy pozycji na ekranie. Każde słowo trafia w KTÓREŚ pole, więc
     „kowalski gaźnik" zawęża do zwrotu tego klienta z tym towarem. */
  [z.numer, z.externalId, z.orderId, z.korektaNumer, z.kupujacyLogin, z.waybill,
    z.odbiorcaNazwa, z.przewoznik, z.notatka, ...aliasy(z.przewoznik),
    ...z.pozycje.flatMap((p) => [p.nazwa, p.twSymbol, p.sku, p.ean])]
    .filter((k): k is string => Boolean(k)).map((k) => k.toLowerCase());

/**
 * Jak operator NAZYWA przewoźnika, gdy patrzy na naklejkę.
 *
 * Kod z Allegro jest jeden, a słowo na pudle bywa inne — „paczkomat" to
 * InPost, „pocztex" to Poczta. Bez tego człon frazy przepisany z naklejki
 * wyglądałby na brak danych, a nie na inną nazwę tej samej firmy.
 */
const ALIASY: Record<string, string[]> = {
  INPOST: ["paczkomat", "inpost"],
  POCZTA: ["poczta", "pocztex"],
  DPD: ["dpd"],
  DHL: ["dhl"],
  UPS: ["ups"],
  GLS: ["gls"],
  FEDEX: ["fedex"],
};
const aliasy = (kod: string | null) => (kod ? ALIASY[kod.toUpperCase()] ?? [] : []);

/**
 * Uchwyty, które NAZYWAJĄ JEDEN ZWROT — i tylko po nich ekran otwiera sam.
 *
 * `kody` wyżej służy do zawężania listy i celowo bierze też rzeczy opisowe:
 * login, nazwę odbiorcy, przewoźnika. Żadna z nich nie jest identyfikatorem
 * paczki — login mówi, CZYJA to paczka, a nie KTÓRA, nazwa odbiorcy tak samo,
 * a przewoźnik opisuje setki naraz.
 *
 * Wpisanie „dpd" przy jednym zwrocie tej firmy nie może go OTWORZYĆ, jakby
 * ktoś podał numer. Otwarcie stawia na ekranie cudze pieniądze, więc lista
 * do otwierania musi być węższa niż lista do szukania.
 */
export const identyfikatory = (z: Zwrot) =>
  [z.numer, z.externalId, z.orderId, z.korektaNumer, z.waybill]
    .filter((k): k is string => Boolean(k)).map((k) => k.toLowerCase());
