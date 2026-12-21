import fs from "node:fs";
import { createHash } from "node:crypto";
import { bezMigracji, db } from "./db/db.js";
import { config } from "./config.js";
import { subiekt } from "./context.js";
import {
  INSTRUKCJA_SZKICU, MODEL_SEDZIEGO, nadawcaOcenySzkicuZ, nadawcaSzkicuZ, PROMPT_OCENY, PROMPT_SZKICU,
} from "./adapters/copilot.anthropic.js";
import { zestawNarzedzi } from "./services/copilot-narzedzia.js";
import {
  kalibracjaSedziego, ocenSzkice, paryOceny, porazkiNaukiEvalu, porownajEvale, raportEvalu,
  raportKalibracji, sprawyKalibracji, wycenaSedziego, wynikEvalu, zapiszEvalWDzienniku,
  type PrzebiegOceny, type SzkicDoOceny, type WynikEvalu,
} from "./services/copilot-sedzia.js";
import {
  opisPominietych, paryZestawu, podsumujZestaw, przebiegZestawu, raportZestawu, sprawyZestawu,
  wariantFaktow, wycenaZestawu, type Przebieg,
} from "./services/copilot-zestaw.js";

/* ── Zestaw testowy Copilota: polecenie ──────────────────────────────────────
   Puszcza zapisane wejścia szkiców jeszcze raz i porównuje wynik ze szkicem
   biura. Reguły pomiaru stoją w `services/copilot-zestaw.ts`.

   BEZ `--pusc` NIE WYDAJE ANI GROSZA. Samo polecenie pokazuje, ile spraw
   czeka i ile mniej więcej będzie kosztować powtórka. Wywołania modelu idą
   dopiero z `--pusc`, bo pomyłka w wierszu poleceń nie ma kosztować pieniędzy.

   URUCHAMIA SIĘ RĘCZNIE, NA SERWERZE Z BAZĄ. Taktu ani trasy nie ma: zestaw
   wydaje pieniądze i czyta treść rozmów, więc ma go puszczać człowiek, który
   wie, po co.

   ALLEGRO NIE PYTAMY. Narzędzie ofert odpowiada tu wyłącznie z kopii w bazie.
   Drugi proces odświeżający token Allegro obok serwera unieważniłby token
   serwerowi, a skrzynka stanęłaby do ponownego połączenia konta.

   Uruchomienie w `server/`:
     npm run copilot:zestaw                               (wycena, nic nie wysyła)
     npm run copilot:zestaw -- --pusc                     (bieżący model i instrukcja)
     npm run copilot:zestaw -- --pusc --model claude-sonnet-5-5
     npm run copilot:zestaw -- --pusc --instrukcja nowa.txt --pary pary.md
   Dalsze: --limit 20 (ile spraw, od najnowszej), --od 2026-11-01,
   --raport plik.md (raport do pliku zamiast na ekran).

   SĘDZIA (`services/copilot-sedzia.ts`) ocenia jakość szkicu drugim modelem:
     npm run copilot:zestaw -- --kalibracja --pusc         (sędzia kontra oceny biura)
     npm run copilot:zestaw -- --sedzia --pusc --powtorzen 2 --wynik a.json
     npm run copilot:zestaw -- --sedzia --pusc --powtorzen 2 --instrukcja nowa.txt \
       --wynik b.json --porownaj a.json --porazki porazki.md
   Najpierw kalibracja: wynikowi sędziego wierzymy dopiero, gdy zgadza się
   z biurem. Dalsze: --model-sedziego, --ziarno wertis (podział na naukę
   i sprawdzian), --oceny plik.md (uzasadnienia sędziego z nauki, treść).

   CZY LEKCJE BIURA POMAGAJĄ: te same sprawy z lekcjami i bez nich.
     npm run copilot:zestaw -- --sedzia --pusc --tylko-z-lekcjami --powtorzen 2 --wynik z.json
     npm run copilot:zestaw -- --sedzia --pusc --tylko-z-lekcjami --powtorzen 2 --bez-lekcji \
       --wynik bez.json --porownaj z.json
   Werdykt „regres” znaczy tu, że BEZ lekcji jest gorzej, czyli lekcje
   pomagają. `--bez-wskazowek` zdejmuje tak samo wskazówki właściciela.

   Tekst do poprawiania daje `--pokaz-instrukcje nowa.txt`: zapisuje bieżącą
   instrukcję szkicu do pliku i kończy, bez bazy i bez modelu. Do pliku, nie
   na ekran, bo przekierowanie ekranu dokleja nagłówek npm, a PowerShell
   zmienia przy nim kodowanie. Model dostałby wtedy inny tekst niż ten,
   który potem trafi do kodu.                                                */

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
  "--pusc", "--model", "--instrukcja", "--pary", "--raport", "--limit", "--od", "--pokaz-instrukcje",
  "--sedzia", "--kalibracja", "--model-sedziego", "--powtorzen", "--ziarno", "--wynik", "--porownaj",
  "--porazki", "--oceny", "--bez-lekcji", "--bez-wskazowek", "--tylko-z-lekcjami",
]);
const nieznane = process.argv.slice(2).filter((a) => a.startsWith("--") && !ZNANE.has(a));
if (nieznane.length) {
  /* Literówka w `--pusc` dałaby cichą wycenę zamiast przebiegu, a w `--model`
     przebieg na modelu biura. Obie pomyłki wyglądają jak wynik. */
  console.error(`Nieznane opcje: ${nieznane.join(", ")}`);
  process.exit(2);
}

const plikPokazu = arg("--pokaz-instrukcje");
if (plikPokazu) {
  /* Przed otwarciem bazy: punkt wyjścia do poprawek ma dać się wziąć także
     tam, gdzie bazy nie ma. */
  fs.writeFileSync(plikPokazu, `${INSTRUKCJA_SZKICU}\n`, "utf8");
  console.error(`Instrukcja szkicu ${PROMPT_SZKICU}: ${plikPokazu}`);
  process.exit(0);
}

const pusc = process.argv.includes("--pusc");
const model = arg("--model") ?? config.copilot.model;
const plikInstrukcji = arg("--instrukcja");
const plikPar = arg("--pary");
const plikRaportu = arg("--raport");
const od = arg("--od");
const limit = Number(arg("--limit") ?? 20);
if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
  /* Bez cichej poprawki: `--limit 2OO` puszczone jako 20 wyglądałoby jak
     wynik z dwustu spraw. */
  console.error("--limit oczekuje liczby od 1 do 200.");
  process.exit(2);
}

if (od && !/^\d{4}-\d{2}-\d{2}/.test(od)) {
  console.error("--od oczekuje daty, np. 2026-11-01.");
  process.exit(2);
}

const sedzia = process.argv.includes("--sedzia");
const kalibracja = process.argv.includes("--kalibracja");
const modelSedziego = arg("--model-sedziego") ?? MODEL_SEDZIEGO;
const ziarno = arg("--ziarno") ?? "wertis";
const powtorzen = Number(arg("--powtorzen") ?? 1);
const plikWyniku = arg("--wynik");
const plikBazowy = arg("--porownaj");
const plikPorazek = arg("--porazki");
const plikOcen = arg("--oceny");
const bezFaktow = new Set<string>([
  ...(process.argv.includes("--bez-lekcji") ? ["lekcja"] : []),
  ...(process.argv.includes("--bez-wskazowek") ? ["wskazowka"] : []),
]);
const tylkoZ = new Set<string>(process.argv.includes("--tylko-z-lekcjami") ? ["lekcja"] : []);
/* Etykieta wariantu faktów do wyniku i raportu; `undefined` = pełne fakty. */
const opisFaktow = bezFaktow.size
  ? [...bezFaktow].map((r) => (r === "lekcja" ? "bez lekcji" : "bez wskazówek")).join(", ")
  : undefined;
if (!Number.isInteger(powtorzen) || powtorzen < 1 || powtorzen > 5) {
  console.error("--powtorzen oczekuje liczby od 1 do 5.");
  process.exit(2);
}
if (sedzia && kalibracja) {
  /* Kalibracja ocenia szkice zapisane, eval szkice nowe. Razem dałyby jeden
     raport z dwóch różnych miar. */
  console.error("--sedzia i --kalibracja to dwa osobne przebiegi. Wybierz jeden.");
  process.exit(2);
}
const tylkoZSedzia = ["--powtorzen", "--wynik", "--porownaj", "--porazki"]
  .filter((o) => process.argv.includes(o));
if (!sedzia && tylkoZSedzia.length) {
  /* Bez sędziego te opcje nic by nie zrobiły, a cisza wyglądałaby jak wynik. */
  console.error(`${tylkoZSedzia.join(", ")} działa tylko z --sedzia.`);
  process.exit(2);
}
if (kalibracja && bezFaktow.size) {
  /* Kalibracja ocenia szkice zapisane, które powstały z pełnymi faktami.
     Sędzia z obciętymi faktami oceniałby je wobec innego wejścia. */
  console.error("--bez-lekcji i --bez-wskazowek nie mają sensu przy --kalibracja.");
  process.exit(2);
}
const zKazdymSedzia = ["--oceny", "--model-sedziego", "--ziarno", "--bez-lekcji", "--bez-wskazowek",
  "--tylko-z-lekcjami"].filter((o) => process.argv.includes(o));
if (!sedzia && !kalibracja && zKazdymSedzia.length) {
  console.error(`${zKazdymSedzia.join(", ")} działa tylko z --sedzia albo --kalibracja.`);
  process.exit(2);
}
let bazowy: WynikEvalu | null = null;
if (plikBazowy) {
  if (!fs.existsSync(plikBazowy)) {
    console.error(`Nie ma pliku bazowego: ${plikBazowy}`);
    process.exit(2);
  }
  bazowy = JSON.parse(fs.readFileSync(plikBazowy, "utf8")) as WynikEvalu;
  if (bazowy.rodzaj !== "eval_szkicow") {
    console.error(`${plikBazowy} nie jest wynikiem evala szkiców.`);
    process.exit(2);
  }
  /* Przed wydaniem grosza: inne ziarno albo sędzia dałyby porównanie bez sensu. */
  if (bazowy.ziarno !== ziarno || bazowy.wariant.sedzia !== modelSedziego
    || bazowy.wariant.rubryka !== PROMPT_OCENY) {
    console.error(`Plik bazowy ma ziarno ${bazowy.ziarno}, sędziego ${bazowy.wariant.sedzia} `
      + `i rubrykę ${bazowy.wariant.rubryka}. Ten przebieg: ${ziarno}, ${modelSedziego}, ${PROMPT_OCENY}.`);
    process.exit(2);
  }
}

if (plikInstrukcji && !fs.existsSync(plikInstrukcji)) {
  console.error(`Nie ma pliku instrukcji: ${plikInstrukcji}`);
  process.exit(2);
}
const instrukcja = plikInstrukcji ? fs.readFileSync(plikInstrukcji, "utf8").trim() : undefined;
if (instrukcja === "") {
  console.error(`Plik instrukcji jest pusty: ${plikInstrukcji}`);
  process.exit(2);
}
/* Etykieta własnej instrukcji to skrót jej tekstu. Dwa przebiegi tego samego
   pliku liczą się w księdze razem, a poprawiony plik dostaje nową etykietę. */
const wersja = instrukcja === undefined ? PROMPT_SZKICU
  : `plik:${createHash("sha256").update(instrukcja).digest("hex").slice(0, 8)}`;

/* Schemat zakłada wyłącznie serwer API, a to polecenie chodzi obok niego. */
bezMigracji();

async function main(): Promise<void> {
  const sprawy = wariantFaktow(sprawyZestawu(db(), { od, limit }), { bez: bezFaktow, tylkoZ });
  if (tylkoZ.size) console.error(`Spraw z lekcjami biura w faktach: ${sprawy.length}.`);
  if (opisFaktow) console.error(`Fakty: ${opisFaktow}.`);
  if (kalibracja) {
    await przebiegKalibracji(sprawyKalibracji(sprawy));
    return;
  }
  const w = wycenaZestawu(sprawy, model);
  console.error(`Spraw do powtórki: ${w.spraw}. ${opisPominietych(sprawy.filter((s) => s.pominieta))}`);
  console.error(`Model: ${model}. Instrukcja: ${wersja}.`);
  const usdSedziego = sedzia ? wycenaSedziego(sprawy.filter((s) => !s.pominieta), modelSedziego) : 0;
  console.error(`Szacunek kosztu: ${((w.usd + usdSedziego) * powtorzen).toFixed(4)} USD`
    + (sedzia ? ` (szkice i sędzia ${modelSedziego}, powtórzeń ${powtorzen})` : "")
    + (w.bezRachunku ? ` (bez ${w.bezRachunku} spraw, których szkic biura nie ma rachunku)` : "")
    + ". Liczony z tokenów szkiców biura, więc zgrubny.");
  if (w.spraw === 0) {
    console.error("Nie ma czego puszczać. Zapis wejść włącza COPILOT_ZAPIS_WEJSCIA, a trzyma je 90 dni.");
    return;
  }
  if (!pusc) {
    console.error("To była wycena. Dodaj --pusc, żeby puścić sprawy przez model.");
    return;
  }
  if (!copilotGotowy()) return;

  /* Pliki wyniku zakładamy PRZED przebiegiem. Zła ścieżka wywróciłaby
     polecenie dopiero po zapłaconych wywołaniach i wynik by przepadł. */
  for (const plik of [plikRaportu, plikPar, plikWyniku, plikPorazek, plikOcen]) if (plik) fs.writeFileSync(plik, "");

  const powtorzenia: Array<{ przebieg: Przebieg; oceny: PrzebiegOceny }> = [];
  let ostatnie: { szkice: SzkicDoOceny[]; oceny: PrzebiegOceny } | null = null;
  for (let r = 1; r <= powtorzen; r += 1) {
    if (powtorzen > 1) console.error(`Powtórzenie ${r}/${powtorzen}`);
    const przebieg = await przebiegZestawu(db(), sprawy, {
      nadaj: nadawcaSzkicuZ({
        model, instrukcja, wersja: instrukcja === undefined ? undefined : wersja,
      }),
      model,
      zNarzedziami: config.copilot.szkicNarzedzia,
      narzedziaNaZywo: zestawNarzedzi(subiekt, db(), { ofertyPoSygnaturze: async () => new Map() }),
      postep: (zrobione, wszystkich) => console.error(`  ${zrobione}/${wszystkich}`),
    });
    if (r === powtorzen || przebieg.przerwano) {
      const raport = raportZestawu(przebieg, { model, wersja, od });
      if (plikRaportu) fs.writeFileSync(plikRaportu, raport);
      else if (!sedzia) console.log(raport);
      if (plikPar) fs.writeFileSync(plikPar, paryZestawu(przebieg));
    }
    if (sedzia) {
      const szkice: SzkicDoOceny[] = przebieg.wyniki.map((x) => ({
        wejscie: x.sprawa.wejscie, tresc: x.tresc, stan: x.nowy, kategoria: x.sprawa.kategoria,
      }));
      console.error(`  sędzia ${modelSedziego}:`);
      const oceny = await ocenSzkice(db(), szkice, {
        ocen: nadawcaOcenySzkicuZ({ model: modelSedziego }), rubryka: PROMPT_OCENY,
        postep: (zrobione, wszystkich) => console.error(`  ${zrobione}/${wszystkich}`),
      });
      powtorzenia.push({ przebieg, oceny });
      ostatnie = { szkice, oceny };
      if (oceny.przerwano) {
        console.error(`Sędzia przerwał (${oceny.przerwano}).`);
        process.exitCode = 1;
        break;
      }
    }
    if (przebieg.przerwano) {
      process.exitCode = 1;
      break;
    }
  }
  if (plikRaportu) console.error(`Raport zestawu: ${plikRaportu}`);
  if (plikPar) console.error(`Pary szkiców: ${plikPar}. To treść rozmów — skasuj plik po przeczytaniu.`);
  if (!sedzia || powtorzenia.length === 0) return;

  const wynik = wynikEvalu(powtorzenia, {
    ziarno, at: new Date(),
    wariant: {
      model, instrukcja: wersja, sedzia: modelSedziego, rubryka: PROMPT_OCENY,
      ...(opisFaktow ? { fakty: opisFaktow } : {}),
    },
    usdSzkicow: powtorzenia.reduce((s, p) => s + podsumujZestaw(p.przebieg).usdPrzebiegu, 0),
  });
  zapiszEvalWDzienniku(db(), wynik);
  const porownanie = bazowy ? porownajEvale(bazowy, wynik) : null;
  console.log(raportEvalu(wynik, porownanie));
  if (plikWyniku) {
    fs.writeFileSync(plikWyniku, JSON.stringify(wynik, null, 2));
    console.error(`Wynik evala: ${plikWyniku}. Podaj go jako --porownaj przy następnym wariancie.`);
  }
  if (plikPorazek) {
    fs.writeFileSync(plikPorazek, porazkiNaukiEvalu(wynik));
    console.error(`Porażki z nauki: ${plikPorazek}.`);
  }
  if (plikOcen && ostatnie) {
    fs.writeFileSync(plikOcen, paryOceny(ostatnie.szkice, ostatnie.oceny, ziarno));
    console.error(`Oceny sędziego: ${plikOcen}. To treść rozmów — skasuj plik po przeczytaniu.`);
  }
}

function copilotGotowy(): boolean {
  if (config.copilot.mode !== "anthropic" || !config.copilot.klucz) {
    console.error("Copilot jest wyłączony albo nie ma klucza (COPILOT_MODE, ANTHROPIC_API_KEY).");
    process.exitCode = 1;
    return false;
  }
  return true;
}

/**
 * Kalibracja: sędzia ocenia szkice ZAPISANE, które biuro już oceniło, i liczy
 * zgodność. Szkiców nie pisze od nowa, więc kosztuje tylko sędzia.
 */
async function przebiegKalibracji(sprawy: ReturnType<typeof sprawyKalibracji>): Promise<void> {
  const usd = wycenaSedziego(sprawy, modelSedziego);
  console.error(`Szkiców z werdyktem biura: ${sprawy.length}. Sędzia: ${modelSedziego}, rubryka ${PROMPT_OCENY}.`);
  console.error(`Szacunek kosztu: ${usd.toFixed(4)} USD. Zgrubny.`);
  if (sprawy.length === 0) {
    console.error("Nie ma szkiców z werdyktem biura w zapisanych wejściach.");
    return;
  }
  if (!pusc) {
    console.error("To była wycena. Dodaj --pusc, żeby puścić sędziego.");
    return;
  }
  if (!copilotGotowy()) return;
  for (const plik of [plikRaportu, plikOcen]) if (plik) fs.writeFileSync(plik, "");
  const szkice: SzkicDoOceny[] = sprawy.map((s) => ({
    wejscie: s.wejscie, tresc: s.bazowy.tresc, stan: s.bazowy, kategoria: s.kategoria,
  }));
  const oceny = await ocenSzkice(db(), szkice, {
    ocen: nadawcaOcenySzkicuZ({ model: modelSedziego }), rubryka: PROMPT_OCENY,
    postep: (zrobione, wszystkich) => console.error(`  ${zrobione}/${wszystkich}`),
  });
  const raport = raportKalibracji(kalibracjaSedziego(sprawy, oceny), { sedzia: modelSedziego, rubryka: PROMPT_OCENY });
  if (plikRaportu) {
    fs.writeFileSync(plikRaportu, raport);
    console.error(`Raport: ${plikRaportu}`);
  } else {
    console.log(raport);
  }
  if (plikOcen) {
    fs.writeFileSync(plikOcen, paryOceny(szkice, oceny, ziarno));
    console.error(`Oceny sędziego: ${plikOcen}. To treść rozmów — skasuj plik po przeczytaniu.`);
  }
  if (oceny.przerwano) process.exitCode = 1;
}

main().catch((e) => {
  /* Sam komunikat: stos i obiekt błędu dostawcy bywają długie i nic nie
     mówią człowiekowi przy konsoli. */
  console.error(`Zestaw się wywrócił: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
