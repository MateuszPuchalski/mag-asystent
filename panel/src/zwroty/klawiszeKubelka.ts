import type { MutableRefObject } from "react";
import type { Kubelek, Ocena, Zwrot } from "../api/typy";
import type { CiagiZwrotu } from "./ciagi";
import type { AkcjeKlawiszy } from "./klawisze";
import type { SzybkaSciezka } from "./regulaSzybkiej";

/* ── Klawisze kubełka: tabela, pasek i obsługa ───────────────────────────────
   Nasłuch zostaje na ekranie (`ekrany/Zwroty.tsx`), bo dzieli klawiaturę
   z czytnikiem. Tutaj stoi tylko to, co klawisz robi przy otwartym zwrocie. */

/**
 * Co robi klawisz w danym kubełku — jedna tabela dla paska i dla doktryny.
 *
 * Stoi przy obsłudze klawiszy, a nie przy `KUBELKI`: tamte opisują kolejkę,
 * którą czyta także `Kolejka.tsx`. Zmiana klawisza i paska to jeden plik.
 */
export const KLAWISZE_KUBELKA: Record<string, ReadonlyArray<readonly [string, string]>> = {
  decyzja: [["P", "przyjmij"], ["S", "przyjmij i na stan"], ["U", "przyjmij i utylizacja"],
    ["O", "odrzuć"]],
  ocena: [["S", "na stan"], ["U", "utylizacja"], ["O", "na outlet"],
    ["Shift+S", "wszystkie na stan"], ["-", "wróciło mniej"]],
  zwrot: [["Enter", "zapisz kwotę"], ["D", "potrącenie"], ["-", "wróciło mniej"]],
  korekta: [["Enter", "wpisz numer korekty"]],
  /* `R` doklejany ze stanu — zamknięty bez korekty go nie ma. */
  zamkniety: [],
};

/* ── KLAWISZE, KTÓRE NAPRAWDĘ DZIAŁAJĄ ─────────────────────────────────
   Tabela kubełków mówi, co klawisz robi w typowym zwrocie; stan zwrotu
   potrafi to wyłączyć. Z kwotą w DO ZWROTU (czeka na pieniądze) Enter, `D`
   i `-` milczą, bo wycena się skończyła. `-` milczy też bez pozycji
   z kilkoma sztukami do przeliczenia. Pasek bez tych wyjątków obiecywałby
   martwe klawisze. */
function klawiszeTeraz(
  zwrot: Zwrot | null, kubelek: Kubelek | null,
): ReadonlyArray<readonly [string, string]> {
  return (KLAWISZE_KUBELKA[zwrot?.kubelek ?? kubelek ?? "wszystkie"] ?? [])
    .filter(([k]) => {
      if (!zwrot) return true;
      if (zwrot.kubelek === "zwrot" && zwrot.kwotaGrosze !== null) return false;
      if (k === "-") return zwrot.pozycje.some((p) => p.ilosc > 1 && p.iloscZwrocona == null);
      return true;
    })
    /* `N` doklejany przy sygnale „nie odesłał" — tak jak `R`. */
    .concat(zwrot?.kubelek === "decyzja" && zwrot.sygnaly.includes("nie_odeslany")
      ? [["N", "nie odesłał — odmów"] as const] : []);
}

/**
 * Klawisze na pasek pomocy: tylko te, które przy tym zwrocie coś zrobią.
 *
 * Liczą się dla OTWARTEGO zwrotu, gdy jest. Po `P` zwrot stoi już w DO OCENY,
 * a lista dalej w DO DECYZJI — pasek kubełka pokazywałby P/O, choć działają S/U.
 */
export function klawiszeNaPasku({ zwrot, kubelek, jestDokument, moznaZwrocic, szybka }: {
  zwrot: Zwrot | null;
  kubelek: Kubelek | null;
  /** Czeka podsunięty dokument sprzedaży — Enter przyjmie jego. */
  jestDokument: boolean;
  moznaZwrocic: boolean;
  szybka: SzybkaSciezka;
}): ReadonlyArray<readonly [string, string]> {
  return [
    /* Pasek mówi, co Enter zrobi TERAZ — przy podsuniętym dokumencie
       przyjmie go, a nie postawi kursora w numerze korekty. */
    ...(jestDokument ? [["Enter", "przyjmij dokument sprzedaży"] as const]
      : klawiszeTeraz(zwrot, kubelek)),
    /* `Z` DOPISUJE SIĘ ZE STANU, nie z tabeli kubełków: należność
       przechodzi przez trzy kubełki i gaśnie w środku każdego z nich.
       Wpisany do `KLAWISZE_KUBELKA` stałby w pasku także po wypłacie —
       czyli byłby dokładnie tym martwym klawiszem, przeciw któremu
       powstał `SkrotyKlawiszy`. */
    ...(moznaZwrocic ? [["Z", "oddaj pieniądze"] as const] : []),
    /* `W` tylko wtedy, gdy przycisk naprawdę puści ciąg — przy
       przeszkodzie klawisz milczałby, a pasek kłamał. */
    ...(szybka.pokaz && !szybka.przeszkoda
      ? [["W", "wszystko OK — na półkę i wypłata"] as const] : []),
    /* `R` ZE STANU, nie z kubełka: klawisz działa przy
       każdym zwrocie z numerem korekty — także w DO ZWROTU, gdzie
       czeka na pieniądze — a w ZAMKNIĘTYCH bez korekty (rozliczonych
       przez Allegro) milczy. */
    ...(zwrot?.korektaNumer ? [["R", "cofnij korektę"] as const] : []),
  ];
}

export interface StanKlawiszy {
  zwrot: Zwrot | null;
  /** Zapis w toku: klawisze milczą, żeby drugi nie poszedł ze starą wersją. */
  trwa: boolean;
  akcje: MutableRefObject<AkcjeKlawiszy>;
  ciagi: CiagiZwrotu;
  onPrzyjmij: () => void;
  onOcena: (pozycjaId: number, ocena: Ocena, koszId?: number) => void;
  /** Przyjęcie podsuniętego dokumentu sprzedaży; `null`, gdy nic nie czeka. */
  onDokument: (() => void) | null;
  onCofnijKorekte: () => void;
}

/**
 * Klawisze KUBEŁKA — tabela §25a.2. Typowy zwrot to jeden klawisz (§25a.3).
 *
 * Klawisz NIE JEST skrótem do wszystkiego: `O` otwiera pole powodu zamiast
 * zapisywać odmowę, bo odmowa jest nieodwracalna (§25a.5). Utylizacja nie ma
 * wariantu hurtowego z tego samego powodu.
 */
export function klawiszKubelka(e: KeyboardEvent, {
  zwrot, trwa, akcje, ciagi, onPrzyjmij, onOcena, onDokument, onCofnijKorekte,
}: StanKlawiszy): void {
  if (!zwrot || trwa) return;
  /* PIENIĄDZE STOJĄ PRZED KUBEŁKAMI, bo należność nie siedzi w jednym.
     Przycisk ODDAJ PIENIĄDZE bywa na ekranie w DO ZWROTU, w DO KOREKTY
     i na zwrocie ZAMKNIĘTYM — bramka serwera nie patrzy na zamknięcie
     (`zwrot-pieniedzy.ts`). Gałąź w każdym kubełku z osobna rozjechałaby
     się z tą bramką przy pierwszej zmianie drabiny. */
  if (e.key === "z" || e.key === "Z") {
    e.preventDefault();
    akcje.current.oddajPieniadze?.();
    return;
  }
  /* `W` — szybka ścieżka, w każdym kubełku, w którym przycisk stoi.
     Klawisz jest gestem użytkownika, więc karta Allegro się otworzy. */
  if ((e.key === "w" || e.key === "W") && ciagi.szybka.stan.pokaz) {
    e.preventDefault();
    ciagi.szybka.pusc();
    return;
  }
  /* WYJĄTKI Z KLAWIATURY: `-` otwiera „wróciło mniej", `D`
     potrącenie. Gdzie formularza nie ma, akcja w `Pozycje.tsx` milczy. */
  if (e.key === "-" && (zwrot.kubelek === "ocena" || zwrot.kubelek === "zwrot")) {
    e.preventDefault();
    akcje.current.ilosc?.();
    return;
  }
  if ((e.key === "d" || e.key === "D") && zwrot.kubelek === "zwrot") {
    e.preventDefault();
    akcje.current.potracenie?.();
    return;
  }
  if (zwrot.kubelek === "decyzja") {
    /* `N` — gotowa odmowa, tylko przy sygnale „nie odesłał". */
    if ((e.key === "n" || e.key === "N") && zwrot.sygnaly.includes("nie_odeslany")) {
      e.preventDefault();
      ciagi.nieOdeslany.odmow();
      return;
    }
    if (e.key === "p" || e.key === "P") {
      e.preventDefault();
      onPrzyjmij();
    } else if (e.key === "s" || e.key === "S" || e.key === "u" || e.key === "U") {
      /* ── OCENA JEST PRZYJĘCIEM ──────────────────────────────────────
         `P` i zaraz `S` to byłyby dwa klawisze na
         jedną decyzję. Kto ocenia towar „na stan", ten zwrot przyjął — więc
         klawisz oceny w DO DECYZJI robi jedno i drugie. Odmowa zostaje
         osobną, świadomą drogą pod `O`, bo idzie do klienta.

         `Shift+S` przyjmuje i ocenia wszystko na stan. */
      e.preventDefault();
      void ciagi.przyjmijIOcen(
        e.key === "s" || e.key === "S" ? "stan" : "utylizacja", e.key === "S").catch(() => {});
    } else if (e.key === "o" || e.key === "O") {
      e.preventDefault();
      akcje.current.odmow?.();
    }
    return;
  }
  if (zwrot.kubelek === "ocena") {
    /* WIELKA LITERA TO HURT — czyli `Shift+S`. Osobnego sprawdzania modyfikatora
       nie ma po co pisać: przeglądarka oddaje tu gotowy znak. */
    if (e.key === "S") { e.preventDefault(); void ciagi.wszystkieNaStan().catch(() => {}); return; }
    /* `o` to OUTLET, i nie zderza się z „odmów" z kubełka DO DECYZJI: tamta
       gałąź kończy się `return` nad tym miejscem, więc w kubełku DO OCENY
       klawisz jest wolny. Litera bierze się z nazwy, a nie z kolejności. */
    const ocena: Ocena | null = e.key === "s" ? "stan"
      : e.key === "u" || e.key === "U" ? "utylizacja"
        : e.key === "o" || e.key === "O" ? "outlet" : null;
    if (!ocena) return;
    /* PIERWSZA NIEOCENIONA, potem następna — kolejność z ekranu, więc klawisz
       idzie tą samą drogą, którą wędruje wzrok. Przy zwrocie jednopozycyjnym
       to dokładnie jeden klawisz, tak jak mówi §25a.3. */
    const pozycja = zwrot.pozycje.find((x) => !x.ocena);
    if (!pozycja) return;
    e.preventDefault();
    onOcena(pozycja.id, ocena, ciagi.pudloTegoZwrotu(ocena));
    return;
  }
  /* Enter zapisuje kwotę tylko wtedy, gdy jej jeszcze nie ma.
     Zwrot czekający na pieniądze stoi w tym kubełku z kwotą i korektą. */
  if (zwrot.kubelek === "zwrot" && zwrot.kwotaGrosze === null && e.key === "Enter") {
    e.preventDefault();
    akcje.current.zapiszKwote?.();
    return;
  }
  if (zwrot.kubelek === "korekta" && e.key === "Enter") {
    /* Numer korekty wpisuje człowiek, więc ten Enter niczego nie zapisuje —
       stawia kursor w polu. Drugi Enter, już w polu, zapisuje numer. */
    e.preventDefault();
    if (onDokument) {
      onDokument();
      return;
    }
    akcje.current.korekta?.();
    return;
  }
  /* `R` stoi przy numerze korekty, czyli na zwrocie ZAMKNIĘTYM
     (`Decyzje.tsx`). */
  if (zwrot.korektaNumer && (e.key === "r" || e.key === "R")) {
    e.preventDefault();
    onCofnijKorekte();
  }
}
