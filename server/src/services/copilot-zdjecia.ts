import type { DatabaseSync } from "node:sqlite";
import {
  BladRozmiaruZalacznika, pobierzZalacznik, pobierzZalacznikWiadomosci,
} from "../adapters/allegro.http.js";
import { config } from "../config.js";
import { rozpoznajMime } from "../adapters/zdjecia.sgt.js";
import { typPodgladu } from "./typ-podgladu.js";

/* ── Zdjęcia sprawy dla Copilota ─────────────────────────────────────────────
   Zlecenie właściciela brzmiało wprost: „copilot powinien czytać zdjęcia".
   Karta, którą wkleił, prosiła agenta o zdjęcia, które w sprawie JUŻ BYŁY —
   sama się do nich odwoływała, cytując wiadomość sprzedawcy.

   ── CZEGO TEN MODUŁ NIE OBIECUJE, i to jest najważniejsze zdanie w pliku ──
   `TrescBezpieczna` obiecuje, że łańcuch przeszedł przez `zamaskuj()`.
   PIKSELI ZAMASKOWAĆ SIĘ NIE DA. Zdjęcie bywa paragonem z imieniem i adresem,
   ekranem telefonu z numerem, etykietą przesyłki. To wszystko wychodzi do
   dostawcy modelu w całości i nie ma tu żadnej bramki, która by temu
   zaradziła. Marka `ZdjecieZBramki` nie mówi więc „bezpieczne" — mówi
   dokładnie trzy rzeczy, i tylko je:

     1. bajty przyszły z załącznika TEJ sprawy albo z ręki agenta w TYM
        pytaniu, nie z dowolnego adresu (pole `zrodlo` mówi, z której drogi),
     2. są obrazem w typie, który dostawca przyjmuje — rozstrzygnięte po
        SYGNATURZE, nie po rozszerzeniu w nazwie,
     3. mieszczą się w suficie bajtów.

   Obie drogi przechodzą przez JEDNO sprawdzenie bajtów (`ocenBajty`). Różnią
   się tylko reakcją. Droga załączników pomija i liczy, bo potknięcie nie ma
   wywracać szkicu. Droga agenta odmawia zdaniem, bo agent wybrał plik sam
   i ma wiedzieć, czemu nie poszedł.

   Cena jest jawna i zapisana w polityce danych (`docs/obsluga-klienta.md`).
   Marka obiecująca więcej byłaby kłamstwem wbudowanym w typ, a takich w tym
   repo nie stawiamy.

   ── SUFITU SZTUK NIE MA I TO JEST DECYZJA WŁAŚCICIELA ──
   Pytany wprost, wybrał „wszystkie zdjęcia sprawy", znając koszt. Zostaje
   sufit BAJTÓW, bez którego żądanie po prostu nie przejdzie, i zdanie na
   karcie mówiące, ile zdjęć pominięto. Cicha utrata zdjęcia byłaby gorsza
   od braku funkcji.                                                         */

/** Typy, które przyjmuje i nasza bramka podglądu, i dostawca modelu. */
export const TYPY_MODELU = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type TypModelu = (typeof TYPY_MODELU)[number];

/**
 * Sufity bajtów.
 *
 * `naSztuke` stoi pod limitem dostawcy na jeden obraz: API Anthropic przyjmuje
 * 10 MB po zakodowaniu base64 (dokumentacja `vision`, sprawdzone 2026-10-19).
 * Base64 rozdyma bajty o jedną trzecią, więc 7 MB surowych to około 9,3 MB.
 * Niżej stawiać go nie wolno: zwykłe zdjęcie z aparatu telefonu waży 3–6 MB,
 * a przy niższym progu odpadało właśnie ono, czyli zdjęcie, które klient
 * zrobił maszynie. Rozdzielczości nie zmniejszamy sami, bo dostawca robi to
 * po swojej stronie.
 *
 * `lacznie` chroni całe żądanie, które u dostawcy ma sufit 32 MB: 20 MB
 * surowych to około 27 MB base64 plus tekst. Przy sprawie z kilkudziesięcioma
 * zdjęciami idą najnowsze, a karta mówi, ile zostało poza.
 */
export const SUFIT_ZDJEC = { naSztuke: 7_000_000, lacznie: 20_000_000 } as const;

/**
 * SUFIT SZTUK — ale WYŁĄCZNIE dla rozmowy ze skrzynki.
 *
 * Reklamacja sufitu sztuk nie ma i to jest decyzja właściciela zapisana wyżej:
 * tam o zdjęcia prosi CZŁOWIEK jednym kliknięciem i płaci za jedną sprawę.
 * Szkic w skrzynce chodzi TAKTEM, co kilka minut i bez kliknięcia.
 * Ta sama hojność na ścieżce bez hamulca znaczy rachunek, którego nikt nie
 * zamawiał: rozmowa z trzydziestoma zdjęciami kosztowałaby przy każdym
 * nieświeżym szkicu od nowa.
 *
 * Idą NAJNOWSZE, bo to one odpowiadają na ostatnie pytanie, a spis mówi
 * agentowi, ile zostało poza. Cicha utrata zdjęcia byłaby gorsza od limitu.
 */
export const SUFIT_SZTUK_ROZMOWY = 4;

interface ZdjecieZBramkiWspolne {
  readonly numer: string;
  readonly typ: TypModelu;
  readonly base64: string;
  readonly nazwa: string;
  readonly bajtow: number;
}

/** Zdjęcie z załącznika sprawy albo rozmowy. */
export interface ZdjecieZalacznika extends ZdjecieZBramkiWspolne {
  readonly zrodlo: "zalacznik";
  readonly zalacznikId: number;
}

/**
 * Zdjęcie, które agent dołączył do pytania. Dziś żadna droga go nie tworzy,
 * a typ zostaje, bo adapter modelu i wejście Copilota znają obie odmiany.
 *
 * `miniatura` NIE idzie do modelu. To JPEG zrobiony przez panel, który zostaje
 * przy wymianie na stałe, gdy bajty oryginału giną po tym jednym żądaniu
 * (decyzja właściciela).
 */
export interface ZdjecieAgenta extends ZdjecieZBramkiWspolne {
  readonly zrodlo: "agent";
  readonly miniatura: Buffer | null;
}

/**
 * Jedna marka na obie drogi, bo adapter modelu ma widzieć jeden rodzaj
 * obrazu. Pole `zrodlo` rozróżnia je tam, gdzie to ma znaczenie: karta
 * reklamacji zapisuje `zalacznikId`, zdjęcie agenta niosłoby miniaturę.
 */
export type ZdjecieZBramki = ZdjecieZalacznika | ZdjecieAgenta;

export interface WynikZdjec {
  zdjecia: ZdjecieZalacznika[];
  /** Załączniki, które nie są obrazem w przyjmowanym typie — z nazwami. */
  nieObrazy: string[];
  /** Ile obrazów nie zmieściło się w suficie bajtów. */
  pominieto: number;
  /**
   * Ile obrazów odpadło na suficie SZTUK (tylko rozmowa; patrz
   * `SUFIT_SZTUK_ROZMOWY`). Osobno od `pominieto`, bo to inny powód i inne
   * zdanie w spisie: „nie było miejsca" i „było ich więcej, niż bierzemy"
   * to nie to samo, a wspólny licznik kłamałby w jednym z tych dwóch
   * przypadków przy każdym odczycie.
   */
  ponadLimit: number;
  /** Ile pobrań padło. Rozpoznanie leci dalej — zdjęcie to dodatek. */
  bledow: number;
}

export type Pobieracz = (
  url: string, opcje?: { maksBajtow?: number },
) => Promise<ArrayBuffer>;

interface Kandydat {
  id: number;
  nazwa: string;
  url: string;
  /** Numer wiadomości, przy której wisi załącznik; `null` przy sprawie. */
  przyWiadomosci: string | null;
}

/**
 * Załączniki sprawy i rozmowy, od NAJNOWSZYCH.
 *
 * Kolejność ma znaczenie tylko przy suficie: gdy komplet się nie mieści,
 * zostają te, które klient przysłał ostatnio — a to one zwykle odpowiadają
 * na ostatnie pytanie biura.
 */
export function kandydaci(database: DatabaseSync, reklamacjaId: number): Kandydat[] {
  return (database.prepare(`SELECT z.id, z.nazwa, z.url, w.external_id AS wiadomosc
    FROM reklamacja_zalacznik z
    LEFT JOIN reklamacja_wiadomosc w ON w.id = z.wiadomosc_id
   WHERE z.reklamacja_id = ?
   ORDER BY w.utworzono_at IS NULL DESC, w.utworzono_at DESC, z.id DESC`)
    .all(reklamacjaId) as Array<Record<string, unknown>>)
    .map((r) => ({
      id: Number(r.id),
      nazwa: String(r.nazwa ?? ""),
      url: String(r.url ?? ""),
      przyWiadomosci: r.wiadomosc == null ? null : String(r.wiadomosc),
    }))
    .filter((k) => k.url !== "");
}

/**
 * Załączniki ROZMOWY ze skrzynki, od NAJNOWSZYCH.
 *
 * Osobne zapytanie od `kandydaci`, bo to inna tabela i inna populacja:
 * `message_attachment` wisi na wiadomościach Centrum Wiadomości, a
 * `reklamacja_zalacznik` na sprawie. Jedno zapytanie z `UNION` udawałoby, że
 * to jedna rzecz — a rozmowa bywa bez sprawy i sprawa bywa bez rozmowy.
 *
 * DWA ZAWĘŻENIA, oba świadome:
 *
 * `status='SAFE'` — ta sama reguła, którą oś rozmowy stosuje do podglądu
 * (`rozmowa-os.ts`). `UNSAFE` znaczy, że Allegro uznało plik za niebezpieczny;
 * wysłanie go dostawcy modelu byłoby wpuszczeniem pliku tylnymi drzwiami
 * dokładnie tam, gdzie front go nie wpuszcza.
 *
 * `direction='incoming'` — czytamy zdjęcia KLIENTA, nie własne. Zdjęcie, które
 * sami wysłaliśmy, niczego modelowi nie mówi o maszynie klienta, a kosztuje
 * tyle samo co każde inne.
 */
export function kandydaciRozmowy(database: DatabaseSync, conversationId: number): Kandydat[] {
  return (database.prepare(`SELECT a.id, a.file_name AS nazwa, a.url
    FROM message_attachment a
    JOIN message m ON m.id = a.message_id
   WHERE m.conversation_id = ?
     AND m.direction = 'incoming'
     AND a.status = 'SAFE'
     AND a.url IS NOT NULL
   ORDER BY m.sent_at DESC, m.id DESC, a.id DESC`)
    .all(conversationId) as Array<Record<string, unknown>>)
    .map((r) => ({
      id: Number(r.id),
      nazwa: String(r.nazwa ?? ""),
      url: String(r.url ?? ""),
      /* Wątek szkicu nie numeruje wiadomości (linie `KLIENT:` / `MY:`), więc
         nie ma numeru, którym dałoby się tu uczciwie podpisać załącznik. */
      przyWiadomosci: null,
    }))
    .filter((k) => k.url !== "");
}

/**
 * Wspólne sprawdzenie bajtów obu dróg: typ po SYGNATURZE i sufit na sztukę.
 *
 * Jedno miejsce, bo dwie kopie tej samej bramki rozjeżdżają się przy
 * pierwszej zmianie listy typów. Wołający decyduje, co zrobić z odmową.
 */
export type OcenaBajtow =
  | { ok: true; typ: TypModelu }
  | { ok: false; powod: "nie_obraz" | "za_duze" };

export function ocenBajty(bajty: Buffer): OcenaBajtow {
  const typ = typPodgladu(rozpoznajMime(bajty));
  if (!typ || !(TYPY_MODELU as readonly string[]).includes(typ)) return { ok: false, powod: "nie_obraz" };
  /* Droga załączników ma ten sam próg już w pobieraczu (`maksBajtow`), ale
     pobieracz da się podmienić. Bramka nie polega na tym, kto ją woła. */
  if (bajty.byteLength > SUFIT_ZDJEC.naSztuke) return { ok: false, powod: "za_duze" };
  return { ok: true, typ: typ as TypModelu };
}

/**
 * Pobierz i przepuść przez bramkę.
 *
 * ŻADNE POTKNIĘCIE NIE WYWRACA ROZPOZNANIA. Plik spoza typu jest pomijany
 * i wymieniany z nazwy; pobranie, które padło, jest liczone. Karta bez zdjęć
 * jest gorsza od karty bez rozpoznania tylko o tyle, o ile mniej wie — a brak
 * karty nie mówi agentowi nic.
 *
 * Numery nadajemy PO bramce i chronologicznie od najstarszego, żeby `Z1` na
 * ekranie znaczyło to samo co `Z1` w karcie.
 */
async function przezBramke(
  lista: Kandydat[], pobierz: Pobieracz, sufitSztuk: number | null, sufitBajtow: number,
): Promise<WynikZdjec> {
  const wynik: WynikZdjec = { zdjecia: [], nieObrazy: [], pominieto: 0, ponadLimit: 0, bledow: 0 };
  let bajtow = 0;

  const zebrane: Array<Omit<ZdjecieZalacznika, "numer">> = [];
  for (const k of lista) {
    /* Sufit SZTUK sprawdzamy PRZED pobraniem, inaczej byłby sufitem na to,
       co model zobaczy, a nie na to, za co płacimy transferem. Sufit BAJTÓW
       sprawdzić przed pobraniem się nie da — wagę zna dopiero odpowiedź. */
    if (sufitSztuk !== null && zebrane.length >= sufitSztuk) {
      wynik.ponadLimit += 1;
      continue;
    }
    let dane: ArrayBuffer;
    try {
      dane = await pobierz(k.url, { maksBajtow: SUFIT_ZDJEC.naSztuke });
    } catch (e) {
      /* Za duży plik to nie błąd pobrania. Liczony jako błąd, kazał modelowi
         pisać „nie udało się pobrać", a dziennik pokazywał awarię Allegro
         tam, gdzie stał nasz próg. */
      if (e instanceof BladRozmiaruZalacznika) {
        wynik.pominieto += 1;
        continue;
      }
      /* Powodu nie zapisujemy przy zdjęciu: idzie do dziennika jako liczba,
         a treść odmowy Allegro bywa z adresem pliku. */
      wynik.bledow += 1;
      continue;
    }
    /* `Buffer`, nie `Uint8Array`: `rozpoznajMime` czyta sygnaturę z bufora,
       a i tak potrzebujemy go do base64. Jedna kopia zamiast dwóch. */
    const bajty = Buffer.from(dane);
    const ocena = ocenBajty(bajty);
    if (!ocena.ok) {
      /* Za duży plik to brak miejsca, tak samo jak odmowa pobieracza wyżej. */
      if (ocena.powod === "za_duze") wynik.pominieto += 1;
      else wynik.nieObrazy.push(k.nazwa);
      continue;
    }
    if (bajtow + bajty.byteLength > sufitBajtow) {
      wynik.pominieto += 1;
      continue;
    }
    bajtow += bajty.byteLength;
    zebrane.push({
      zrodlo: "zalacznik",
      typ: ocena.typ,
      base64: bajty.toString("base64"),
      zalacznikId: k.id,
      nazwa: k.nazwa,
      bajtow: bajty.byteLength,
    });
  }

  wynik.zdjecia = zebrane.reverse().map((z, i) => ({ ...z, numer: `Z${i + 1}` }));
  return wynik;
}

/**
 * Pobierz i przepuść przez bramkę — ZDJĘCIA SPRAWY.
 *
 * ŻADNE POTKNIĘCIE NIE WYWRACA ROZPOZNANIA. Plik spoza typu jest pomijany
 * i wymieniany z nazwy; pobranie, które padło, jest liczone. Karta bez zdjęć
 * jest gorsza od karty bez rozpoznania tylko o tyle, o ile mniej wie — a brak
 * karty nie mówi agentowi nic.
 *
 * Numery nadajemy PO bramce i chronologicznie od najstarszego, żeby `Z1` na
 * ekranie znaczyło to samo co `Z1` w karcie.
 */
export async function przygotujZdjecia(
  database: DatabaseSync, reklamacjaId: number, pobierz: Pobieracz = pobierzZalacznik,
): Promise<WynikZdjec> {
  return przezBramke(kandydaci(database, reklamacjaId), pobierz, null, SUFIT_ZDJEC.lacznie);
}

/**
 * Pobieracz zdjęć ROZMOWY — ta sama droga, którą idzie podgląd w panelu.
 *
 * Zapisany adres Centrum Wiadomości leży na `upload.allegro.pl`, który
 * odpowiada 403 na brzegu. Dlatego końcówka API przez
 * `pobierzZalacznikWiadomosci`. Testy tego modułu wstrzykują pobieracz,
 * więc drogi domyślnej pilnuje `allegro-zalacznik.test.ts`.
 */
export const pobierzZdjecieRozmowy: Pobieracz = async (url, opcje) =>
  (await pobierzZalacznikWiadomosci(config.allegro.apiUrl, url, opcje)).bajty;

/**
 * To samo dla ROZMOWY ze skrzynki (szkic odpowiedzi).
 *
 * Różnice od ścieżki sprawy są dwie i obie stoją wyżej przy swoich stałych:
 * inne źródło załączników (`kandydaciRozmowy`) i sufit sztuk, bo tę ścieżkę
 * potrafi uruchomić takt bez udziału człowieka. Domyślny sufit jest więc
 * sufitem szkicu.
 *
 * Tak samo jak tam: potknięcie nie wywraca szkicu, który idzie wtedy bez
 * zdjęć. Szkicu nie ma dopiero wtedy, gdy padnie model.
 */
export async function przygotujZdjeciaRozmowy(
  database: DatabaseSync, conversationId: number, pobierz: Pobieracz = pobierzZdjecieRozmowy,
  sufitSztuk: number = SUFIT_SZTUK_ROZMOWY, sufitBajtow: number = SUFIT_ZDJEC.lacznie,
): Promise<WynikZdjec> {
  return przezBramke(kandydaciRozmowy(database, conversationId), pobierz, sufitSztuk, sufitBajtow);
}

/**
 * Spis zdjęć doklejany do TEKSTU.
 *
 * Bez spisu model widzi obrazy, ale nie wie, który jest którym `Z` — a bez
 * tego cytat w karcie przestaje być sprawdzalny. Wiersz o plikach pominiętych
 * jest równie potrzebny: to on pozwala modelowi napisać w `brakuje`
 * „czytelne zdjęcie zamiast dokumentu".
 */
export function spisZdjec(w: WynikZdjec): string {
  if (!w.zdjecia.length && !w.nieObrazy.length && !w.pominieto
    && !w.ponadLimit && !w.bledow) return "";
  const linie = ["ZDJĘCIA (obrazy stoją PRZED tym tekstem, w tej kolejności):"];
  for (const z of w.zdjecia) linie.push(`[${z.numer}] plik: ${z.nazwa}`);
  if (w.nieObrazy.length) {
    linie.push(`Nie pokazano, bo nie są obrazem: ${w.nieObrazy.join(", ")}`);
  }
  if (w.pominieto) linie.push(`Nie pokazano z braku miejsca: ${w.pominieto}`);
  if (w.ponadLimit) linie.push(`Starszych zdjęć nie pokazano: ${w.ponadLimit}`);
  /* Wiersz o nieudanym pobraniu. Bez niego model nie wie, że
     klient zdjęcie PRZYSŁAŁ, i prosi go o nie drugi raz. Klient, który
     zdjęcie już wysłał, czyta taką prośbę jako znak, że nikt go nie słucha. */
  if (w.bledow) linie.push(`Klient przysłał, ale nie udało się pobrać: ${w.bledow}`);
  return linie.join("\n");
}
