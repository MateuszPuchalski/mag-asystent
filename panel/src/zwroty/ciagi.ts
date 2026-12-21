import { useState } from "react";
import type { Ocena, Zwrot } from "../api/typy";
import {
  useKosz, usePotwierdzKartoteke,
  type useKwota, type useOcena, type useOdmowPlatnosci, type useWerdykt,
} from "../api/zwroty";
import { POWOD_NIE_ODESLAL } from "./NieOdeslany";
import { pewnaPropozycja, szybkaSciezka } from "./regulaSzybkiej";

/* ── Kilka zapisów jednym ruchem ─────────────────────────────────────────────
   Każdy ciąg idzie PO KOLEI, z wersją oddaną przez poprzedni zapis, i staje
   na pierwszym błędzie.

   Mutacje przychodzą z ekranu, a nie powstają tutaj. Ekran gasi przyciski,
   dopóki którakolwiek z nich trwa, więc musi patrzeć na te same egzemplarze. */

type Mutacje = {
  werdykt: ReturnType<typeof useWerdykt>;
  ocena: ReturnType<typeof useOcena>;
  kwota: ReturnType<typeof useKwota>;
  odmowaPlatnosci: ReturnType<typeof useOdmowPlatnosci>;
};

export type CiagiZwrotu = ReturnType<typeof useCiagiZwrotu>;

export function useCiagiZwrotu(
  zwrot: Zwrot | null, { werdykt, ocena, kwota, odmowaPlatnosci }: Mutacje,
) {
  /* ── PUDŁO TEGO ZWROTU PRZY KILKU OTWARTYCH ─────────────────────────────
     Pudła NIE zgadujemy. Wybieramy wyłącznie to, do którego człowiek sam
     włożył już towar TEGO zwrotu — to ten sam karton, który ma przed sobą.
     Dzięki temu klawisz `S` działa przy dwóch otwartych pudłach.

     Bez takiego pudła albo przy dwóch naraz serwer pyta, a przyciski
     z kodami pudeł stoją przy pozycji. */
  const pudla = useKosz().data?.kosze ?? [];
  const pudloTegoZwrotu = (rodzajOceny: Ocena): number | undefined => {
    if (!zwrot || rodzajOceny === "outlet") return undefined;
    const rodzaj = rodzajOceny === "utylizacja" ? "odpad" : "zwroty";
    const tegoRodzaju = pudla.filter((k) => k.rodzaj === rodzaj);
    if (tegoRodzaju.length < 2) return undefined;
    const zTymZwrotem = tegoRodzaju.filter((k) => k.pozycje.some((p) => p.zwrotId === zwrot.id));
    return zTymZwrotem.length === 1 ? zTymZwrotem[0].id : undefined;
  };

  /**
   * Wszystkie nieocenione pozycje „na stan" — jednym ruchem.
   *
   * PO KOLEI, NIE RÓWNOLEGLE, i z wersją oddaną przez poprzedni zapis: każda
   * ocena podnosi wersję zwrotu, więc pięć żądań wysłanych naraz odbiłoby się
   * od blokady optymistycznej i zostawiło zwrot oceniony w połowie. Błąd
   * zatrzymuje pętlę i pokazuje się tą samą drogą co przy ocenie pojedynczej.
   */
  const wszystkieNaStan = async () => {
    if (!zwrot) return;
    let wersja = zwrot.wersja;
    const koszId = pudloTegoZwrotu("stan");
    for (const p of zwrot.pozycje.filter((x) => !x.ocena)) {
      const w = await ocena.mutateAsync({ pozycjaId: p.id, ocena: "stan", wersja, koszId });
      wersja = w.wersja;
    }
  };

  /**
   * Przyjęcie i ocena jednym klawiszem — powód przy klawiszach DO DECYZJI.
   *
   * `hurt` ocenia wszystkie pozycje bez oceny, inaczej tylko pierwszą.
   */
  const przyjmijIOcen = async (jak: Ocena, hurt: boolean) => {
    if (!zwrot) return;
    const pozycje = zwrot.pozycje.filter((x) => !x.ocena);
    const koszId = pudloTegoZwrotu(jak);
    let wersja = (await werdykt.mutateAsync(
      { id: zwrot.id, decyzja: "przyjety", powod: null, wersja: zwrot.wersja })).wersja;
    for (const p of hurt ? pozycje : pozycje.slice(0, 1)) {
      wersja = (await ocena.mutateAsync({ pozycjaId: p.id, ocena: jak, wersja, koszId })).wersja;
    }
  };

  /* ── SZYBKA ŚCIEŻKA — reguła w `zwroty/regulaSzybkiej.ts` ─────────────────
     Cały ciąg typowego zwrotu jednym ruchem: przyjęcie, pewne kartoteki,
     ocena „na stan", pełna kwota, a na końcu zwrot w Allegro do wypłaty.

     PO KOLEI, z wersją oddaną przez poprzedni zapis — ta sama zasada co przy
     ocenie hurtem. Pierwszy błąd zatrzymuje ciąg; to, co już się zapisało,
     zostaje i widać to na osi, a reszta czeka na zwykłe przyciski.

     KARTA ALLEGRO OTWIERA SIĘ OD RAZU, PUSTA. Przeglądarka pozwala otworzyć
     okno tylko w chwili kliknięcia — po czterech żądaniach blokada okienek
     już by je zdjęła. Adres dostaje dopiero po udanym zapisie kwoty, a przy
     błędzie karta się zamyka: wypłata nie może wyprzedzić zapisu u nas. */
  const stanSzybkiej = zwrot ? szybkaSciezka(zwrot, pudla) : { pokaz: false as const };
  const potwierdzKartoteke = usePotwierdzKartoteke();
  const [szybka, setSzybka] = useState<{ trwa: boolean; blad: string }>({ trwa: false, blad: "" });
  const puscSzybka = () => {
    if (!zwrot || !stanSzybkiej.pokaz || stanSzybkiej.przeszkoda || szybka.trwa) return;
    const z = zwrot;
    const okno = window.open("", "_blank");
    setSzybka({ trwa: true, blad: "" });
    void (async () => {
      let wersja = z.wersja;
      if (z.werdykt !== "przyjety") {
        wersja = (await werdykt.mutateAsync(
          { id: z.id, decyzja: "przyjety", powod: null, wersja })).wersja;
      }
      for (const p of z.pozycje.filter((x) => x.twId === null && pewnaPropozycja(x))) {
        await potwierdzKartoteke.mutateAsync(
          { pozycjaId: p.id, twId: p.propozycja!.twId, zrodlo: "sku" });
      }
      const koszId = pudloTegoZwrotu("stan");
      for (const p of z.pozycje.filter((x) => x.ocena === null)) {
        const w = await ocena.mutateAsync({ pozycjaId: p.id, ocena: "stan", wersja, koszId });
        wersja = w.wersja;
        /* POZYCJA POZA PUDŁEM ZATRZYMUJE CIĄG. Serwer zapisuje
           ocenę także wtedy, gdy do pudła jej nie dołożył, i mówi to
           `koszyk: null`. Iść dalej znaczyłoby oddać pieniądze za towar,
           którego nie ma na MM — a zakładka Allegro zasłoniłaby napis przy
           pozycji. Kwota zostaje niezapisana, więc zwrot czeka w DO ZWROTU. */
        if (w.koszyk === null) {
          throw new Error(`„${p.nazwa}” nie weszła do pudła — powód stoi przy pozycji. Kwoty nie zapisałem.`);
        }
      }
      /* BEZ KOSZTU DOSTAWY — decyzja właściciela. Ekran ręczny ma swój
         haczyk i tam człowiek decyduje; szybka ścieżka nie pyta, więc nie
         dokłada pieniędzy, o które nikt nie zdecydował. */
      await kwota.mutateAsync({ id: z.id, pozycjeIds: z.pozycje.map((p) => p.id),
        dostawa: false, wersja });
    })().then(() => {
      setSzybka({ trwa: false, blad: "" });
      if (okno) { okno.opener = null; okno.location.href = z.linkZwrotu!; }
    }, (e: Error) => {
      okno?.close();
      setSzybka({ trwa: false, blad: `Zatrzymałem się: ${e.message}` });
    });
  };

  /* ── KLIENT NIE ODESŁAŁ: ODMOWA JEDNYM RUCHEM ───────────────────────
     Najpierw odmowa w Allegro, potem werdykt u nas. Odwrotnie zwrot stałby
     u nas jako odrzucony, a w Allegro dalej czekałby na wypłatę — i nic by
     o tym nie przypominało. Odmowa, która nie przejdzie, nie zmienia niczego. */
  const [nieOdeslany, setNieOdeslany] = useState<{ trwa: boolean; blad: string }>({ trwa: false, blad: "" });
  const odmowNieOdeslanemu = () => {
    if (!zwrot || !zwrot.sygnaly.includes("nie_odeslany") || nieOdeslany.trwa) return;
    const z = zwrot;
    setNieOdeslany({ trwa: true, blad: "" });
    let odmowionoWAllegro = false;
    void (async () => {
      const o = await odmowaPlatnosci.mutateAsync(
        { id: z.id, kod: "REFUND_REJECTED", powod: POWOD_NIE_ODESLAL, wersja: z.wersja });
      odmowionoWAllegro = true;
      await werdykt.mutateAsync(
        { id: z.id, decyzja: "odrzucony", powod: POWOD_NIE_ODESLAL, wersja: o.wersja });
    })().then(() => setNieOdeslany({ trwa: false, blad: "" }), (e: Error) => setNieOdeslany({
      trwa: false,
      blad: odmowionoWAllegro
        ? `Odmowa poszła do Allegro, ale werdykt się nie zapisał: ${e.message} Odrzuć ręcznie (O).`
        : `Allegro nie przyjęło odmowy: ${e.message}`,
    }));
  };

  return {
    pudloTegoZwrotu, wszystkieNaStan, przyjmijIOcen,
    szybka: { ...szybka, stan: stanSzybkiej, pusc: puscSzybka },
    nieOdeslany: { ...nieOdeslany, odmow: odmowNieOdeslanemu },
  };
}
