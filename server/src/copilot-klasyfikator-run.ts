import fs from "node:fs";
import { createHash } from "node:crypto";
import { bezMigracji, db } from "./db/db.js";
import { config } from "./config.js";
import {
  INSTRUKCJA_KLASYFIKACJI, nadawcaKlasyfikacjiZ, PROMPT_KLASYFIKACJI, WYSILKI, wspieraWysilek,
  type Wysilek,
} from "./adapters/copilot.anthropic.js";
import {
  porazkiNauki, porownaj, przebiegKlasyfikatora, raportKlasyfikatora, sprawyKlasyfikatora,
  wycenaKlasyfikatora, wynikDoPliku, type WynikKlasyfikatora,
} from "./services/klasyfikator-zestaw.js";

/* ── Zestaw testowy klasyfikatora: polecenie ─────────────────────────────────
   Puszcza wiadomości z etykietą agenta jeszcze raz i mówi, czy wariant
   rozpoznaje lepiej. Reguły pomiaru stoją w `services/klasyfikator-zestaw.ts`,
   a pętla poprawek w `docs/obsluga-klienta.md`.

   BEZ `--pusc` NIE WYDAJE ANI GROSZA: pokazuje liczbę spraw i wycenę.
   URUCHAMIA SIĘ RĘCZNIE, NA SERWERZE Z BAZĄ. Niczego w biurze nie zmienia:
   decyzje rozmów zostają, jak były, a księga dostaje wiersze ze źródłem `eval`.

   Wariant to model z Anthropic, nawet gdy biuro rozpoznaje Jevem. Zestaw
   porównuje warianty Claude między sobą; Jeva z Claude porównuje pomiar biura.

   Uruchomienie w `server/`:
     npm run copilot:klasyfikator                                  (wycena)
     npm run copilot:klasyfikator -- --pusc --wynik bazowy.json    (wariant biura)
     npm run copilot:klasyfikator -- --pusc --model claude-haiku-5-5 --wysilek low \
       --wynik haiku.json --porownaj bazowy.json
     npm run copilot:klasyfikator -- --pusc --instrukcja k6.txt --porazki porazki.md
     npm run copilot:klasyfikator -- --porownaj bazowy.json --z haiku.json   (bez bazy)
   Dalsze: --powtorzen 3, --limit 300, --od 2026-11-01, --ziarno wertis,
   --rownolegle 4, --raport plik.md, --pokaz-instrukcje k6.txt.             */

const arg = (nazwa: string): string | null => {
  const i = process.argv.indexOf(nazwa);
  if (i < 0) return null;
  const v = process.argv[i + 1];
  if (!v || v.startsWith("--")) {
    console.error(`${nazwa} wymaga wartości.`);
    process.exit(2);
  }
  return v;
};

const ZNANE = new Set([
  "--pusc", "--model", "--wysilek", "--instrukcja", "--powtorzen", "--limit", "--od", "--ziarno",
  "--rownolegle", "--wynik", "--porownaj", "--z", "--porazki", "--raport", "--pokaz-instrukcje",
]);
const nieznane = process.argv.slice(2).filter((a) => a.startsWith("--") && !ZNANE.has(a));
if (nieznane.length) {
  /* Literówka w `--pusc` dałaby cichą wycenę, a w `--model` przebieg na
     modelu biura. Obie pomyłki wyglądają jak wynik. */
  console.error(`Nieznane opcje: ${nieznane.join(", ")}`);
  process.exit(2);
}

const liczba = (nazwa: string, domyslna: number, od: number, do_: number): number => {
  const v = Number(arg(nazwa) ?? domyslna);
  if (!Number.isInteger(v) || v < od || v > do_) {
    console.error(`${nazwa} oczekuje liczby od ${od} do ${do_}.`);
    process.exit(2);
  }
  return v;
};

const czytajWynik = (plik: string): WynikKlasyfikatora => {
  if (!fs.existsSync(plik)) {
    console.error(`Nie ma pliku wyniku: ${plik}`);
    process.exit(2);
  }
  return JSON.parse(fs.readFileSync(plik, "utf8")) as WynikKlasyfikatora;
};

const plikPokazu = arg("--pokaz-instrukcje");
if (plikPokazu) {
  /* Do pliku, nie na ekran: przekierowanie dokleja nagłówek npm, a
     PowerShell zmienia przy nim kodowanie. Model dostałby inny tekst. */
  fs.writeFileSync(plikPokazu, `${INSTRUKCJA_KLASYFIKACJI}\n`, "utf8");
  console.error(`Instrukcja klasyfikacji ${PROMPT_KLASYFIKACJI}: ${plikPokazu}`);
  process.exit(0);
}

const plikBazowy = arg("--porownaj");
const plikZ = arg("--z");
if (plikZ) {
  /* Samo porównanie dwóch plików: bez bazy, bez modelu, bez kosztu. */
  if (!plikBazowy) {
    console.error("--z wymaga --porownaj z plikiem bazowym.");
    process.exit(2);
  }
  const nowy = czytajWynik(plikZ);
  console.log(raportKlasyfikatora(nowy, porownaj(czytajWynik(plikBazowy), nowy)));
  process.exit(0);
}

const pusc = process.argv.includes("--pusc");
const model = arg("--model") ?? config.copilot.modelKlasyfikacji;
const wysilekArg = arg("--wysilek") ?? "low";
if (!(WYSILKI as readonly string[]).includes(wysilekArg)) {
  console.error(`--wysilek oczekuje jednego z: ${WYSILKI.join(", ")}.`);
  process.exit(2);
}
const wysilek = wysilekArg as Wysilek;
/* Model bez parametru wysiłku dostaje żądanie bez niego, więc wynik
   nie może twierdzić, że liczono go na podanym wysiłku. */
const wysilekOpis = wspieraWysilek(model) ? wysilek : "brak (model go nie przyjmuje)";
const powtorzen = liczba("--powtorzen", 3, 1, 10);
const limit = liczba("--limit", 300, 1, 2000);
const rownolegle = liczba("--rownolegle", 4, 1, 8);
const ziarno = arg("--ziarno") ?? "wertis";
const od = arg("--od");
if (od && !/^\d{4}-\d{2}-\d{2}/.test(od)) {
  console.error("--od oczekuje daty, np. 2026-11-01.");
  process.exit(2);
}
const plikInstrukcji = arg("--instrukcja");
if (plikInstrukcji && !fs.existsSync(plikInstrukcji)) {
  console.error(`Nie ma pliku instrukcji: ${plikInstrukcji}`);
  process.exit(2);
}
const instrukcja = plikInstrukcji ? fs.readFileSync(plikInstrukcji, "utf8").trim() : undefined;
if (instrukcja === "") {
  console.error(`Plik instrukcji jest pusty: ${plikInstrukcji}`);
  process.exit(2);
}
/* Etykieta własnej instrukcji to skrót jej tekstu: poprawiony plik dostaje
   nową etykietę, a dwa przebiegi tego samego pliku liczą się razem. */
const wersja = instrukcja === undefined ? PROMPT_KLASYFIKACJI
  : `plik:${createHash("sha256").update(instrukcja).digest("hex").slice(0, 8)}`;
const plikWyniku = arg("--wynik");
const plikPorazek = arg("--porazki");
const plikRaportu = arg("--raport");
const bazowy = plikBazowy ? czytajWynik(plikBazowy) : null;
if (bazowy && bazowy.ziarno !== ziarno) {
  console.error(`Plik bazowy ma ziarno ${bazowy.ziarno}, a ten przebieg ${ziarno}. Sprawdziany by się różniły.`);
  process.exit(2);
}

/* Schemat zakłada wyłącznie serwer API, a to polecenie chodzi obok niego. */
bezMigracji();

async function main(): Promise<void> {
  const sprawy = sprawyKlasyfikatora(db(), { ziarno, od, limit });
  const nauka = sprawy.filter((s) => s.czesc === "nauka").length;
  const usd = wycenaKlasyfikatora(db(), model, sprawy.length * powtorzen);
  console.error(`Spraw z etykietą: ${sprawy.length} (nauka ${nauka}, sprawdzian ${sprawy.length - nauka}).`);
  console.error(`Model: ${model}, wysiłek ${wysilekOpis}, instrukcja ${wersja}, powtórzeń ${powtorzen}.`);
  console.error(usd === null ? "Szacunku kosztu nie ma: księga nie ma jeszcze rozpoznań."
    : `Szacunek kosztu: ${usd.toFixed(4)} USD. Liczony ze średnich tokenów biura, więc zgrubny.`);
  if (sprawy.length === 0) {
    console.error("Nie ma czego puszczać. Etykietą jest „potwierdź” albo „popraw” przy kategorii rozmowy.");
    return;
  }
  if (!pusc) {
    console.error("To była wycena. Dodaj --pusc, żeby puścić sprawy przez model.");
    return;
  }
  if (!config.copilot.klucz) {
    console.error("Nie ma klucza Anthropic (ANTHROPIC_API_KEY).");
    process.exitCode = 1;
    return;
  }
  /* Pliki zakładamy PRZED przebiegiem: zła ścieżka po zapłaconych
     wywołaniach zgubiłaby wynik. */
  for (const plik of [plikWyniku, plikPorazek, plikRaportu]) if (plik) fs.writeFileSync(plik, "");

  const przebieg = await przebiegKlasyfikatora(db(), sprawy, {
    nadaj: nadawcaKlasyfikacjiZ({
      model, wysilek, instrukcja, wersja: instrukcja === undefined ? undefined : wersja,
    }),
    powtorzen, rownolegle, wariant: { model, wersja },
    postep: (z, n) => { if (z % 20 === 0 || z === n) console.error(`  ${z}/${n}`); },
  });
  const wynik = wynikDoPliku(przebieg, {
    wariant: { model, wysilek: wysilekOpis, wersja }, ziarno, powtorzen, at: new Date(),
  });
  const raport = raportKlasyfikatora(wynik, bazowy ? porownaj(bazowy, wynik) : null);
  if (plikRaportu) {
    fs.writeFileSync(plikRaportu, raport);
    console.error(`Raport: ${plikRaportu}`);
  } else {
    console.log(raport);
  }
  if (plikWyniku) {
    fs.writeFileSync(plikWyniku, `${JSON.stringify(wynik, null, 1)}\n`);
    console.error(`Wynik (numery i kategorie, bez treści): ${plikWyniku}`);
  }
  if (plikPorazek) {
    fs.writeFileSync(plikPorazek, porazkiNauki(przebieg));
    console.error(`Porażki nauki: ${plikPorazek}. To treść rozmów — skasuj plik po przeczytaniu.`);
  }
  if (przebieg.przerwano) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`Zestaw się wywrócił: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
