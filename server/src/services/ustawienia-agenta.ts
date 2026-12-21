import type { DatabaseSync } from "node:sqlite";
import { config, SUFIT_WSKAZOWEK, type Config } from "../config.js";
import { KATEGORIE } from "./klasyfikacja-slownik.js";
import { kategorieNaZywo, NA_ZYWO_MOZLIWE, PRZEPLYWY, pomiarPrzeplywu } from "./przeplyw-kategorii.js";
import { trybAgenta, type TrybAgenta } from "./tryby-agenta.js";
import { lekcjeAgenta, type LekcjaAgenta } from "./uwagi-agenta.js";

/* ── Ustawienia agenta: jeden odczyt dla ekranu ─────────────────────────────
   Ekran „Agent" w Ustawieniach (makieta zatwierdzona przez właściciela)
   pokazuje, kto odpowiada w każdej kategorii, granice, styl i lekcje.

   SAM ODCZYT. Zapis idzie przez `POST /api/biuro/konfiguracja/zbiorczo`,
   czyli tę samą drogę co każdy klucz `wertis.env`: próba startu, dziennik
   i restart. Lekcje usuwa osobna trasa, bo mieszkają w bazie.

   Liczby zgodności biorą pomiar przepływu (`pomiarPrzeplywu`), więc ekran
   i karta pomiaru Copilota mówią to samo.                                   */

export interface KategoriaAgenta {
  kategoria: string;
  tryb: TrybAgenta;
  /** Czy „sam” wolno włączyć: wysyłka tej kategorii jest przejrzana w kodzie. */
  samMozliwe: boolean;
  /** Propozycje z werdyktem człowieka i te, z którymi się zgodził. */
  ocenionych: number;
  zgodnych: number;
}

export interface UstawieniaAgenta {
  kategorie: KategoriaAgenta[];
  naGodzine: number;
  werdykt: { uznanieDoZl: number; sufitZl: number; znanaWadaUznanych: number };
  styl: { proponujTowar: boolean; potrzebne: boolean; wskazowki: string };
  sufitWskazowek: number;
  lekcje: LekcjaAgenta[];
}

export function ustawieniaAgenta(d: DatabaseSync, c: Config = config, teraz = new Date()): UstawieniaAgenta {
  const naZywo = new Set<string>(kategorieNaZywo(c.przeplyw.naZywo));
  const pomiar = pomiarPrzeplywu(d);
  const kategorie = KATEGORIE.map((k): KategoriaAgenta => {
    const wiersze = pomiar.filter((w) => w.kategoria === k);
    const zgodnych = wiersze.reduce((s, w) => s + w.zgod, 0);
    return {
      kategoria: k,
      tryb: naZywo.has(k) ? "sam" : trybAgenta(c.agent.tryby, k),
      samMozliwe: (NA_ZYWO_MOZLIWE as readonly string[]).includes(k) && PRZEPLYWY[k].wysylka,
      ocenionych: zgodnych + wiersze.reduce((s, w) => s + w.sprzeciwow, 0),
      zgodnych,
    };
  });
  return {
    kategorie,
    naGodzine: c.przeplyw.naZywoNaGodzine,
    werdykt: {
      uznanieDoZl: c.werdykt.uznanieDoGroszy / 100,
      sufitZl: c.werdykt.sufitGroszy / 100,
      znanaWadaUznanych: c.werdykt.znanaWadaUznanych,
    },
    styl: { proponujTowar: c.agent.proponujTowar, potrzebne: c.agent.potrzebne, wskazowki: c.agent.wskazowki },
    sufitWskazowek: SUFIT_WSKAZOWEK,
    lekcje: lekcjeAgenta(d, teraz),
  };
}
