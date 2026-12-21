import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wertis-sedzia-")), "t.db");
process.env.SGT_MODE = "seeded";
process.env.LOG_LEVEL = "silent";

/* ── Sędzia szkiców ──────────────────────────────────────────────────────────
   Pilnujemy pięciu rzeczy: szkic odrzucony sitem nie idzie do sędziego,
   każde wywołanie sędziego zostawia wiersz w księdze, kalibracja liczy
   zgodność tylko na jasnych werdyktach biura, porównanie wariantów odmawia
   przy innej mierze, a raporty nie niosą treści szkicu ani uzasadnienia. */

let db: typeof import("../db/db.js").db;
let J: typeof import("./copilot-sedzia.js");
let K: typeof import("./klasyfikator-zestaw.js");
let Z: typeof import("./copilot-zestaw.js");
let S: typeof import("./copilot-szkic.js");
let U: typeof import("./uwagi-agenta.js");
let BladLimituCopilota: typeof import("../adapters/copilot.js").BladLimituCopilota;

type Sprawa = import("./copilot-zestaw.js").SprawaZestawu;
type Los = import("./copilot-zestaw.js").LosSzkicu;
type Ocena = import("./copilot-sedzia.js").OcenaSedziego;
type Nadawca = import("./copilot-sedzia.js").NadawcaOceny;
type Wariant = import("./copilot-sedzia.js").WynikEvalu["wariant"];

const TAJNE_UZASADNIENIE = "Klient pisał o gaźniku w kosiarce sąsiada";
const TRESC_SZKICU = "Dzień dobry, gaźnik jest dostępny.";

before(async () => {
  ({ db } = await import("../db/db.js"));
  ({ BladLimituCopilota } = await import("../adapters/copilot.js"));
  J = await import("./copilot-sedzia.js");
  K = await import("./klasyfikator-zestaw.js");
  Z = await import("./copilot-zestaw.js");
  S = await import("./copilot-szkic.js");
  U = await import("./uwagi-agenta.js");
});

beforeEach(() => {
  for (const t of ["copilot_wywolanie", "events"]) db().prepare(`DELETE FROM ${t}`).run();
});

function sprawa(id: number, los: Los, stan: "ok" | "sito" = "ok"): Sprawa {
  return {
    wejscie: {
      id, wywolanieId: null, conversationId: null, messageId: null, zadanie: "szkic",
      at: "2026-12-01T10:00:00Z", model: "claude-opus-5-5", wersjaInstrukcji: "s2",
      watek: "KLIENT: [zamaskowane]" as never, fakty: "F1: Gaźnik W09-0211" as never,
      zdjecia: [], wynikiNarzedzi: [], wyjscie: null, wynikSit: "ok",
    },
    bazowy: {
      ...(stan === "ok" ? { stan: "ok" as const } : { stan: "sito" as const, kod: "numer" }),
      tresc: TRESC_SZKICU, model: "claude-opus-5-5",
      zuzycie: { wej: 2000, wyj: 300, cacheZapis: 0, cacheOdczyt: 0 }, ms: 900,
    },
    kategoria: "PRODUCT_QUESTION", los, wyslane: null, pominieta: null,
  };
}

const ocena = (doPoprawy: boolean, n: Partial<Ocena> = {}): Ocena => ({
  fakty: "zgodne", ton: "dobry", okazja: "brak", doPoprawy, uzasadnienie: TAJNE_UZASADNIENIE, ...n,
});

/** Sędzia, który zna werdykt z góry, i licznik jego wywołań. */
function sedzia(werdykt: (i: number) => Ocena | Error) {
  let wolan = 0;
  const ocen: Nadawca = async () => {
    const w = werdykt(wolan);
    wolan += 1;
    if (w instanceof Error) throw w;
    return {
      ocena: w, model: "claude-sonnet-5-5", wersja: "o1", ms: 400,
      zuzycie: { wej: 3000, wyj: 200, cacheZapis: 0, cacheOdczyt: 0 },
    };
  };
  return { ocen, wolan: () => wolan };
}

const doOceny = (s: Sprawa) => ({ wejscie: s.wejscie, tresc: s.bazowy.tresc, stan: s.bazowy, kategoria: s.kategoria });

test("szkic odrzucony sitem nie idzie do sędziego i liczy się jako zły", async () => {
  const s = sedzia(() => ocena(false));
  const p = await J.ocenSzkice(db(), [doOceny(sprawa(1, "bez_zmian")), doOceny(sprawa(2, "bez_zmian", "sito"))],
    { ocen: s.ocen, rubryka: "o1" });
  assert.equal(s.wolan(), 1);
  assert.equal(J.wynikOceny(p.oceny[0]!), 1);
  assert.equal(J.wynikOceny(p.oceny[1]!), 0);
});

test("każde wywołanie sędziego zostawia wiersz w księdze jako eval, z rubryką", async () => {
  const s = sedzia((i) => (i === 1 ? new Error("dziwne") : ocena(true)));
  await J.ocenSzkice(db(), [doOceny(sprawa(1, "odrzucony")), doOceny(sprawa(2, "odrzucony"))], { ocen: s.ocen, rubryka: "o1" });
  const wiersze = db().prepare("SELECT zadanie, zrodlo, wynik, wersja_instrukcji FROM copilot_wywolanie ORDER BY id")
    .all() as Array<Record<string, string | null>>;
  assert.deepEqual(wiersze.map((w) => [w.zadanie, w.zrodlo, w.wynik]),
    [["szkic_sedzia", "eval", "ok"], ["szkic_sedzia", "eval", "blad"]]);
  /* Także wiersz błędu: inaczej porażki sędziego nie dałoby się przypisać do rubryki. */
  assert.deepEqual(wiersze.map((w) => w.wersja_instrukcji), ["o1", "o1"]);
});

test("limit dostawcy przerywa ocenę, a reszta zostaje bez oceny", async () => {
  const s = sedzia((i) => (i === 0 ? new BladLimituCopilota("limit", null) : ocena(false)));
  const p = await J.ocenSzkice(db(), [1, 2, 3].map((i) => doOceny(sprawa(i, "bez_zmian"))), { ocen: s.ocen, rubryka: "o1" });
  assert.equal(p.przerwano, "limit");
  assert.equal(s.wolan(), 1);
  assert.deepEqual(p.oceny.map((o) => J.wynikOceny(o)), [null, null, null]);
});

test("kalibracja liczy zgodność na wysłanych bez zmian i odrzuconych, poprawione osobno", async () => {
  const sprawy = [
    sprawa(1, "bez_zmian"), sprawa(2, "bez_zmian"), sprawa(3, "odrzucony"),
    sprawa(4, "odrzucony"), sprawa(5, "poprawiony"), sprawa(6, "bez_odpowiedzi"),
    sprawa(7, "bez_zmian", "sito"),
  ];
  const doKalibracji = J.sprawyKalibracji(sprawy);
  assert.deepEqual(doKalibracji.map((s) => s.wejscie.id), [1, 2, 3, 4, 5]);
  /* Sędzia: 1 dobry (zgodnie), 2 do poprawy (niezgodnie), 3 i 4 do poprawy (zgodnie), 5 do poprawy. */
  const doPoprawy = [false, true, true, true, true];
  const s = sedzia((i) => ocena(doPoprawy[i]!, { fakty: "blad" }));
  const p = await J.ocenSzkice(db(), doKalibracji.map(doOceny), { ocen: s.ocen, rubryka: "o1" });
  const k = J.kalibracjaSedziego(doKalibracji, p);
  assert.equal(k.zgodnosc?.k, 3);
  assert.equal(k.zgodnosc?.n, 4);
  assert.equal(k.wykrywaZle?.k, 2);
  assert.equal(k.przepuszczaDobre?.k, 1);
  assert.deepEqual(k.tabela.find((t) => t.los === "poprawiony"),
    { los: "poprawiony", bezPoprawek: 0, doPoprawy: 1, bezOceny: 0 });
  assert.equal(k.znaczniki.faktyBlad, 5);
});

/** Wynik evala z gotowych wyników spraw: id → wynik każdej próby. */
function wynik(wyniki: Map<number, number[]>, n: Partial<Wariant> = {}) {
  return {
    rodzaj: "eval_szkicow" as const, ziarno: "wertis", powtorzen: 1, at: "2026-12-21T00:00:00Z", usd: 0,
    wariant: { model: "claude-opus-5-5", instrukcja: "s2", sedzia: "claude-sonnet-5-5", rubryka: "o1", ...n },
    sprawy: [...wyniki].map(([id, w]) => ({
      wejscieId: id, czesc: K.czescSprawy(id, "wertis"), kategoria: null, los: "bez_zmian" as const,
      proby: w.map((x) => ({
        wynik: x as number | null, fakty: "zgodne" as const, ton: "dobry" as const,
        okazja: "brak" as const, kod: null as string | null,
      })),
    })),
  };
}

test("porównanie evali: poprawa na nauce i sprawdzianie zostaje, inna rubryka odmawia", () => {
  const ids = Array.from({ length: 60 }, (_, i) => i + 1);
  const baza = wynik(new Map(ids.map((id) => [id, [id % 3 === 0 ? 1 : 0]])));
  const lepszy = wynik(new Map(ids.map((id) => [id, [id % 10 === 0 ? 0 : 1]])));
  assert.equal(J.porownajEvale(baza, lepszy).werdykt, "zostaw");
  assert.equal(J.porownajEvale(baza, baza).werdykt, "szum");
  assert.equal(J.porownajEvale(lepszy, baza).werdykt, "regres");
  assert.throws(() => J.porownajEvale(baza, wynik(new Map(), { rubryka: "o2" })), /rubryka/);
  assert.throws(() => J.porownajEvale(baza, { ...wynik(new Map()), ziarno: "inne" }), /ziarna/);
});

test("wynik sprawy to średnia prób, a próba bez oceny nie liczy się jako zero", () => {
  const w = wynik(new Map([[1, [1, 0]]]));
  w.sprawy[0]!.proby.push({ wynik: null, fakty: "zgodne", ton: "dobry", okazja: "brak", kod: "limit" });
  assert.equal(J.wynikSprawyEvalu(w.sprawy[0]!), 0.5);
});

test("raporty i porażki niosą liczby i numery, nie treść szkicu ani uzasadnienie", async () => {
  const sprawy = Array.from({ length: 12 }, (_, i) => sprawa(i + 1, i % 2 ? "odrzucony" : "bez_zmian"));
  const s = sedzia(() => ocena(true, { ton: "do_poprawy" }));
  const p = await J.ocenSzkice(db(), sprawy.map(doOceny), { ocen: s.ocen, rubryka: "o1" });
  const raporty = [
    J.raportKalibracji(J.kalibracjaSedziego(sprawy, p), { sedzia: "claude-sonnet-5-5", rubryka: "o1" }),
    J.raportEvalu(wynik(new Map([[1, [0]]]))),
    J.porazkiNaukiEvalu(wynik(new Map(sprawy.map((x) => [x.wejscie.id, [0]])))),
  ];
  for (const r of raporty) {
    assert.ok(!r.includes(TAJNE_UZASADNIENIE));
    assert.ok(!r.includes(TRESC_SZKICU));
  }
  /* Plik ocen niesie treść, ale tylko z nauki: sprawdzianu nikt nie czyta. */
  const pary = J.paryOceny(sprawy.map(doOceny), p, "wertis");
  for (const x of sprawy) {
    const wNauce = K.czescSprawy(x.wejscie.id, "wertis") === "nauka";
    assert.equal(pary.includes(`## Wejście ${x.wejscie.id}\n`), wNauce);
  }
});

test("porażki z nauki pomijają sprawdzian", () => {
  const ids = Array.from({ length: 30 }, (_, i) => i + 1);
  const tekst = J.porazkiNaukiEvalu(wynik(new Map(ids.map((id) => [id, [0]]))));
  for (const id of ids) {
    assert.equal(new RegExp(`^\\| ${id} \\|`, "m").test(tekst), K.czescSprawy(id, "wertis") === "nauka");
  }
});

test("wynik evala i dziennik niosą oceny przypięte do właściwej sprawy, bez treści", async () => {
  const sprawy = [sprawa(11, "bez_zmian"), sprawa(12, "odrzucony", "sito"), sprawa(13, "bez_zmian")];
  /* Przebieg zestawu w kształcie, który oddaje `przebiegZestawu`: nowy szkic z treścią. */
  const przebieg = {
    wyniki: sprawy.map((x) => ({
      sprawa: x, nowy: x.bazowy.stan === "ok" ? { stan: "ok" as const } : { stan: "sito" as const, kod: "numer" },
      surowy: null, tresc: TRESC_SZKICU, model: "claude-opus-5-5", zuzycie: null, ms: null,
      narzedzia: { zapis: 0, zywo: 0, brak: 0 }, bliskoscBazowa: null, bliskoscNowa: null,
    })),
    pominiete: [], przerwano: null, niepuszczonych: 0,
  };
  /* Sędzia gani tylko trzecią sprawę; druga odpada na sicie i do niego nie idzie. */
  const s = sedzia((i) => ocena(i === 1, { ton: i === 1 ? "do_poprawy" : "dobry" }));
  const oceny = await J.ocenSzkice(db(), przebieg.wyniki.map((w) => ({
    wejscie: w.sprawa.wejscie, tresc: w.tresc, stan: w.nowy, kategoria: w.sprawa.kategoria,
  })), { ocen: s.ocen, rubryka: "o1" });
  const w = J.wynikEvalu([{ przebieg, oceny }], {
    ziarno: "wertis", at: new Date("2026-12-21T12:00:00Z"), usdSzkicow: 0,
    wariant: { model: "claude-opus-5-5", instrukcja: "s2", sedzia: "claude-sonnet-5-5", rubryka: "o1" },
  });
  assert.deepEqual(w.sprawy.map((x) => [x.wejscieId, x.proby[0]!.wynik, x.proby[0]!.kod, x.proby[0]!.ton]),
    [[11, 1, null, "dobry"], [12, 0, "numer", null], [13, 0, null, "do_poprawy"]]);
  J.zapiszEvalWDzienniku(db(), w);
  const dziennik = (db().prepare("SELECT payload FROM events WHERE type='copilot_eval'").get() as { payload: string }).payload;
  for (const tekst of [JSON.stringify(w), dziennik]) {
    assert.ok(!tekst.includes(TAJNE_UZASADNIENIE));
    assert.ok(!tekst.includes(TRESC_SZKICU));
  }
});

test("wariant bez lekcji zdejmuje sam fakt lekcji, reszta faktów trzyma numery", () => {
  const zLekcja = sprawa(21, "bez_zmian");
  zLekcja.wejscie.fakty = [
    "F1: Gaźnik W09-0211",
    `F2: ${U.WSTEP_LEKCJI}(1) zaproponuj filtr powietrza`,
    `F3: ${S.WSTEP_WSKAZOWEK}Pisz krótko.`,
  ].join("\n") as never;
  const bezLekcji = sprawa(22, "bez_zmian");
  const pelne = Z.wariantFaktow([zLekcja, bezLekcji], { bez: new Set(), tylkoZ: new Set(["lekcja"]) });
  /* Tylko sprawa z lekcją, w obu wariantach ta sama: pary muszą się zgadzać. */
  assert.deepEqual(pelne.map((s) => s.wejscie.id), [21]);
  assert.equal(String(pelne[0]!.wejscie.fakty), String(zLekcja.wejscie.fakty));
  const bez = Z.wariantFaktow([zLekcja, bezLekcji], { bez: new Set(["lekcja"]), tylkoZ: new Set(["lekcja"]) });
  assert.deepEqual(bez.map((s) => s.wejscie.id), [21]);
  assert.deepEqual(S.faktyZTekstu(String(bez[0]!.wejscie.fakty)).map((f) => [f.id, f.rodzaj]),
    [["F1", "nieznany"], ["F3", "wskazowka"]]);
  const bezWskazowek = Z.wariantFaktow([zLekcja, bezLekcji], { bez: new Set(["wskazowka"]), tylkoZ: new Set() });
  assert.deepEqual(bezWskazowek.map((s) => s.wejscie.id), [21, 22]);
  assert.deepEqual(S.faktyZTekstu(String(bezWskazowek[0]!.wejscie.fakty)).map((f) => f.id), ["F1", "F2"]);
  /* Zapisane wejście zostaje nietknięte: wariant to kopia. */
  assert.ok(String(zLekcja.wejscie.fakty).includes(U.WSTEP_LEKCJI));
});

test("raport evala mówi, które fakty zdjęto", () => {
  const w = wynik(new Map([[1, [1]]]), { fakty: "bez lekcji" });
  assert.match(J.raportEvalu(w), /Fakty: bez lekcji\./);
  assert.match(J.raportEvalu(wynik(new Map([[1, [1]]]))), /Fakty: pełne\./);
});
