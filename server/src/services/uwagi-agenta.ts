import type { DatabaseSync } from "node:sqlite";
import { logEvent } from "./events.js";
import { zamaskuj, zostalyDaneOsobowe } from "./copilot-maskowanie.js";

/* ── Uwagi biura dla agenta ─────────────────────────────────────────────────
   Obsługa klienta idzie „agent pierwszy, człowiek drugi”: człowiek sprawdza
   szkic i mówi, co było nie tak. Sama ocena „wstawiony / odrzucony” mówi,
   CZY szkic był dobry, ale nie mówi DLACZEGO, więc agent nie ma się z czego
   poprawić. Ta uwaga niesie powód w trzech znacznikach i jednym zdaniu.

   Właściciel chce wprost znacznika „pominięta okazja do sprzedaży”: szkic,
   który odpowiada poprawnie, a nie proponuje pasującego towaru, zostawia
   pieniądze na stole. Usług nie sprzedajemy, więc okazja znaczy towar.

   LEKCJA TO WSKAZÓWKA, NIE FAKT. Uwagi wchodzą do kolejnych szkiców tej samej
   kategorii jako fakt rodzaju „lekcja”. Twierdzenie oparte na nim schodzi do
   „niepewne” jak przy rozpoznaniu (`zRozpoznaniaNiepewne`), a numery z
   komentarza są zamazane. Powód: numer z lekcji stałby się „numerem z faktów”
   i przeszedłby sito szkicu w rozmowie o innej maszynie. Towar do propozycji
   ma przyjść z faktów tej rozmowy, nie z cudzej uwagi.                      */

export const ZNACZNIKI_UWAGI = ["okazja", "fakty", "ton"] as const;
export type ZnacznikUwagi = (typeof ZNACZNIKI_UWAGI)[number];

/** Sufit komentarza: lekcja ma być zdaniem, nie wypracowaniem, bo idzie do każdego szkicu kategorii. */
export const SUFIT_KOMENTARZA = 300;

/** Ile uwag jednej kategorii trafia do szkicu. Więcej rozmyłoby wzorzec odpowiedzi. */
export const LEKCJI_W_SZKICU = 5;

/** Jak daleko wstecz sięgają lekcje. Starsza uwaga mówi zwykle o stanie, który już poprawiono. */
export const DNI_LEKCJI = 90;

/**
 * Początek zdania faktu „lekcja”. Stoi raz, bo po nim zestaw testowy poznaje
 * ten fakt w tekście, który poszedł do dostawcy (`faktyZTekstu`).
 */
export const WSTEP_LEKCJI = "Uwagi biura do wcześniejszych szkiców w tej kategorii (wskazówki, jak pisać; "
  + "nie fakty o towarze i nie podstawa twierdzeń): ";

const OPIS_ZNACZNIKA: Record<ZnacznikUwagi, string> = {
  okazja: "szkic pominął okazję do zaproponowania towaru; gdy fakty tej rozmowy pokazują pasujący "
    + "towar albo część eksploatacyjną, zaproponuj go jednym zdaniem, wyłącznie z faktów",
  fakty: "szkic pomylił fakty; trzymaj się faktów i nie dopowiadaj",
  ton: "biuro poprawiło ton szkicu",
};

export interface UwagaAgenta {
  id: number;
  tagi: ZnacznikUwagi[];
  komentarz: string;
  at: string;
  przez: string;
}

export class BladUwagi extends Error {}

/** Kategoria, pod którą stoi szkic rozmowy, a bez szkicu ostatnia aktywna decyzja klasyfikatora. */
function kategoriaRozmowy(d: DatabaseSync, conversationId: number): string | null {
  const zeSzkicu = d.prepare(`SELECT k.kategoria FROM szkic_copilota s
      JOIN decyzja_klasyfikacji k ON k.id = s.decyzja_id WHERE s.conversation_id=?`)
    .get(conversationId) as { kategoria: string | null } | undefined;
  if (zeSzkicu?.kategoria) return zeSzkicu.kategoria;
  const ostatnia = d.prepare(`SELECT k.kategoria FROM decyzja_klasyfikacji k
      JOIN message m ON m.id = k.message_id
      WHERE m.conversation_id=? AND k.aktywna=1 ORDER BY m.sent_at DESC, m.id DESC LIMIT 1`)
    .get(conversationId) as { kategoria: string | null } | undefined;
  return ostatnia?.kategoria ?? null;
}

/** Zapis uwagi. Pusta uwaga odpada, bo nie uczy niczego, a liczyłaby się jak ocena. */
export function zapiszUwage(
  d: DatabaseSync, conversationId: number,
  wejscie: { tagi?: unknown; komentarz?: unknown },
  kto: { id: number; name: string }, teraz = new Date(),
): UwagaAgenta {
  const surowe = Array.isArray(wejscie.tagi) ? wejscie.tagi : [];
  if (surowe.some((t) => !(ZNACZNIKI_UWAGI as readonly unknown[]).includes(t))) {
    throw new BladUwagi("Znacznik uwagi to „okazja”, „fakty” albo „ton”.");
  }
  const tagi = ZNACZNIKI_UWAGI.filter((z) => surowe.includes(z));
  const komentarz = typeof wejscie.komentarz === "string" ? wejscie.komentarz.replace(/\s+/g, " ").trim() : "";
  if (komentarz.length > SUFIT_KOMENTARZA) {
    throw new BladUwagi(`Komentarz ma najwyżej ${SUFIT_KOMENTARZA} znaków.`);
  }
  if (tagi.length === 0 && komentarz === "") {
    throw new BladUwagi("Zaznacz, co było nie tak, albo dopisz zdanie.");
  }
  const jest = d.prepare("SELECT 1 FROM conversation WHERE id=?").get(conversationId);
  if (!jest) throw new BladUwagi("Nie ma takiej rozmowy.");
  const at = teraz.toISOString();
  const id = Number(d.prepare(`INSERT INTO uwaga_agenta(conversation_id, kategoria, tagi, komentarz, at, przez, przez_user_id)
      VALUES (?,?,?,?,?,?,?)`)
    .run(conversationId, kategoriaRozmowy(d, conversationId), JSON.stringify(tagi), komentarz, at, kto.name, kto.id)
    .lastInsertRowid);
  /* Dziennik niesie znaczniki i DŁUGOŚĆ komentarza, nigdy treść (§19). */
  logEvent("copilot_szkic_uwaga", kto.name, null,
    { conversationId, tagi, znakow: komentarz.length }, kto.id, d);
  return { id, tagi, komentarz, at, przez: kto.name };
}

/**
 * Komentarz gotowy do faktu: dane osobowe zamaskowane, a ciągi trzech i więcej
 * cyfr zamazane (powód w nagłówku pliku). Komentarz, w którym po masce dalej
 * stoi dana osobowa, wypada w całości.
 */
export function komentarzDoLekcji(komentarz: string): string | null {
  /* Cyfry rozdzielone spacją liczą się razem („532 197”), myślnik dzieli numer na człony. */
  const bezNumerow = zamaskuj(komentarz, null).replace(/\d(?:[\d ]*\d)?/g, (m) =>
    m.replace(/\D/g, "").length >= 3 ? "[numer]" : m);
  return zostalyDaneOsobowe(bezNumerow) ? null : bezNumerow;
}

/**
 * Zdanie faktu „lekcja” dla kategorii. `null`, gdy w ostatnich 90 dniach
 * nikt nic nie zgłosił: cisza jest lepsza niż pusty nagłówek.
 */
export function zdanieLekcji(d: DatabaseSync, kategoria: string, teraz = new Date()): string | null {
  const od = new Date(teraz.getTime() - DNI_LEKCJI * 86_400_000).toISOString();
  const wiersze = d.prepare(`SELECT tagi, komentarz FROM uwaga_agenta
      WHERE kategoria=? AND at>=? ORDER BY at DESC, id DESC LIMIT ?`)
    .all(kategoria, od, LEKCJI_W_SZKICU) as Array<{ tagi: string; komentarz: string }>;
  const czesci: string[] = [];
  for (const w of wiersze) {
    const tagi = JSON.parse(w.tagi) as ZnacznikUwagi[];
    const kom = w.komentarz ? komentarzDoLekcji(w.komentarz) : null;
    const opis = tagi.map((t) => OPIS_ZNACZNIKA[t]).join("; ");
    const zdanie = [opis, kom ? `komentarz biura: „${kom}”` : ""].filter(Boolean).join("; ");
    if (zdanie) czesci.push(zdanie);
  }
  if (czesci.length === 0) return null;
  return WSTEP_LEKCJI + czesci.map((c, i) => `(${i + 1}) ${c}`).join(" ");
}

/* ── Czego agent się nauczył (Ustawienia → Agent) ───────────────────────────
   Lista tego, co faktycznie wchodzi do szkiców: uwagi z okna lekcji, od
   najnowszej. Biuro widzi tu własne słowa, więc komentarz stoi w całości;
   maska działa dopiero w drodze do modelu (`komentarzDoLekcji`).          */

export interface LekcjaAgenta extends UwagaAgenta { kategoria: string | null }

/** Ile lekcji pokazuje ekran. Szkic bierze pięć na kategorię, więc to zapas. */
const LEKCJI_NA_EKRANIE = 100;

export function lekcjeAgenta(d: DatabaseSync, teraz = new Date()): LekcjaAgenta[] {
  const od = new Date(teraz.getTime() - DNI_LEKCJI * 86_400_000).toISOString();
  const wiersze = d.prepare(`SELECT id, kategoria, tagi, komentarz, at, przez FROM uwaga_agenta
      WHERE at>=? ORDER BY at DESC, id DESC LIMIT ?`).all(od, LEKCJI_NA_EKRANIE) as Array<Record<string, unknown>>;
  return wiersze.map((w) => ({
    id: Number(w.id), kategoria: w.kategoria == null ? null : String(w.kategoria),
    tagi: JSON.parse(String(w.tagi)) as ZnacznikUwagi[], komentarz: String(w.komentarz ?? ""),
    at: String(w.at), przez: String(w.przez),
  }));
}

/**
 * Usunięcie lekcji. Zła uwaga uczyłaby agenta przez 90 dni, a jedyną drogą
 * do jej cofnięcia była baza. Usunięcie jest twarde: lekcja nie ma historii,
 * której ktoś by potrzebował, a dziennik mówi, kto i którą usunął.
 */
export function usunLekcje(d: DatabaseSync, id: number, kto: { id: number; name: string }): void {
  const w = d.prepare("SELECT kategoria FROM uwaga_agenta WHERE id=?").get(id) as
    { kategoria: string | null } | undefined;
  if (!w) throw new BladUwagi("Nie ma takiej lekcji. Ktoś mógł ją już usunąć.");
  d.prepare("DELETE FROM uwaga_agenta WHERE id=?").run(id);
  logEvent("agent_lekcja_usunieta", kto.name, null, { id, kategoria: w.kategoria }, kto.id, d);
}
