import { before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PimKarta, PimPasowanie, ZrodloPim } from "../adapters/pim.http.js";
import type { FaktyBezpieczne, KontekstSzkicu } from "./copilot-szkic.js";

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wertis-pim-")), "t.db");
process.env.SGT_MODE = "seeded";
process.env.LOG_LEVEL = "silent";
for (const k of ["PIM_URL", "PIM_USER_ID", "PIM_PIN"]) delete process.env[k];

/* ── Wiedza PIM-a w szkicu ──────────────────────────────────────────────────
   Pomyłka „pasuje” kończy się zwrotem, a pomyłka „nie pasuje” utraconą
   sprzedażą. Obie rodzą się przy tłumaczeniu pól na zdanie, więc tego
   tłumaczenia pilnują testy.                                               */

let P: typeof import("./pim.js");
let N: typeof import("./copilot-narzedzia.js");
let S: typeof import("./copilot-szkic.js");
let subiekt: typeof import("../context.js").subiekt;
let db: typeof import("../db/db.js").db;

before(async () => {
  ({ db } = await import("../db/db.js"));
  ({ subiekt } = await import("../context.js"));
  P = await import("./pim.js");
  N = await import("./copilot-narzedzia.js");
  S = await import("./copilot-szkic.js");
  const wstaw = db().prepare("INSERT INTO sgt_towar(tw_id,symbol,nazwa,ean,opis,lokalizacja) VALUES (?,?,?,?,?,?)");
  wstaw.run(801, "PIM-NOZ", "Nóż kosiarki 46 cm", "", "", "R-1");
  wstaw.run(802, "PIM-LAN", "Łańcuch do piły 3/8", "", "", "R-2");
});

const pas = (o: Partial<PimPasowanie>): PimPasowanie => ({
  sku: "PIM-NOZ", product_active: true, machine: "Husqvarna LC 140S", outcome: "fits", condition: null,
  confidence: "verified", flagged: false, conflict: null, safe_to_show: true, needs_identifier: false, ...o,
});
const karta: PimKarta = {
  id: 1, sku: "PIM-NOZ", name: "Nóż", active: true, category: "Noże", interchange_skus: ["PIM-NOZ2"],
  oem_numbers: [
    { manufacturer: "Husqvarna", number: "532 18 79-18", is_original: true, kit_part: null, confidence: "likely" },
    { manufacturer: "Zły", number: "999-ODRZUCONY", is_original: false, kit_part: null, confidence: "rejected" },
  ],
  attributes: [{ label: "Otwór", unit: "mm", value_num: 10.2, value_text: null, confidence: null }],
};
const zrodlo = (o: Partial<ZrodloPim> = {}): ZrodloPim => ({
  karta: async () => karta, pasowania: async () => [pas({})],
  maszyny: async () => ({ maszyny: [], razem: 0 }), czesciMaszyny: async () => [], ...o,
});

test("„pasuje” pada tylko, gdy PIM pozwala to pokazać i źródła się nie kłócą", () => {
  assert.match(P.werdykt(pas({})), /^PASUJE \(sprawdzone\)/);
  assert.match(P.werdykt(pas({ confidence: "likely" })), /^PRAWDOPODOBNIE PASUJE/);
  assert.match(P.werdykt(pas({ outcome: "fits_if", condition: "silnik X" })), /pod warunkiem: silnik X/);
  assert.match(P.werdykt(pas({ needs_identifier: true })), /numer z tabliczki/);
  assert.match(P.werdykt(pas({ outcome: "no", confidence: "rejected", safe_to_show: false })), /^NIE PASUJE/);
  assert.match(P.werdykt(pas({ confidence: "unverified", safe_to_show: false })), /^NIESPRAWDZONE/);
  assert.match(P.werdykt(pas({ flagged: true })), /^NIEROZSTRZYGNIĘTE/);
  assert.match(P.werdykt(pas({ conflict: "mount" })), /^NIEROZSTRZYGNIĘTE/);
});

test("maszynę poznajemy mimo spacji i myślnika, ale nie myli liter przed liczbą", () => {
  for (const t of ["mam Stihl MS 250", "piła ms250 stara", "MS-250?"]) assert.ok(P.maszynaWTekscie("Stihl MS 250", t), t);
  for (const t of ["Stihl FS 250", "MS 2500", "MS 250C", "pasek 250 mm"]) assert.ok(!P.maszynaWTekscie("Stihl MS 250", t), t);
  assert.ok(P.maszynaWTekscie("Husqvarna 325", "do husqvarny 325"));
  assert.ok(P.maszynaWTekscie("Husqvarna LC 353V (od 2019)", "kosiarka LC353V"), "lata w nawiasie nie są modelem");
  assert.ok(!P.maszynaWTekscie("Stiga Combi", "Stiga Combi"), "bez liczby nie zgadujemy");
});

test("opis podaje pytaną maszynę z werdyktem, a niesprawdzone przy innych pomija", async () => {
  const pim = zrodlo({ pasowania: async () => [
    pas({ machine: "Stiga Combi 48", confidence: "unverified", safe_to_show: false }),
    pas({ machine: "MTD Smart 46", confidence: "unverified", safe_to_show: false }), pas({}),
  ] });
  const t = (await P.opisTowaruPim(pim, "PIM-NOZ", "czy pasuje do Stiga Combi 48?"))!.join("\n");
  assert.match(t, /Stiga Combi 48: NIESPRAWDZONE/);
  assert.ok(!t.includes("MTD Smart 46"), t);
  assert.match(t, /PASUJE \(sprawdzone\): Husqvarna LC 140S/);
  assert.match(t, /Otwór: 10,2 mm/);
  assert.match(t, /532 18 79-18/);
  assert.ok(!t.includes("ODRZUCONY"));
  assert.match(t, /spoza tej listy: PIM nie wie/);
});

test("narzędzia PIM są tylko przy podłączonym PIM-ie", async () => {
  const nazwy = (pim: ZrodloPim | null | undefined) => N.zestawNarzedzi(subiekt, db(), { pim }).definicje.map((d) => d.name);
  assert.ok(!nazwy(undefined).includes("pim_towar"), "bez konfiguracji");
  assert.ok(!nazwy(null).includes("pim_towar"));
  assert.deepEqual(nazwy(zrodlo()).slice(-2), ["pim_towar", "pim_maszyna"]);
  const bez = await N.zestawNarzedzi(subiekt, db(), { pim: null }).wykonaj("pim_towar", { zapytanie: "X" });
  assert.equal(bez.blad, true);
});

test("części do maszyny: nasze, sprzedawalne i przefiltrowane rodzajem", async () => {
  const pytania: string[] = [];
  const pim = zrodlo({
    maszyny: async (q) => {
      pytania.push(q);
      return q === "MS 250" ? { maszyny: [{ id: 3, label: "Stihl MS 250", machine_type: "pilarka" },
        { id: 4, label: "Stihl MS 250 C", machine_type: "pilarka" }].slice(0, 1), razem: 1 } : { maszyny: [], razem: 0 };
    },
    czesciMaszyny: async () => [pas({ sku: "PIM-NOZ" }), pas({ sku: "PIM-LAN" }), pas({ sku: "OBCY" }),
      pas({ sku: "PIM-LAN", conflict: "mount" })],
  });
  const w = await N.zestawNarzedzi(subiekt, db(), { pim }).wykonaj("pim_maszyna", { zapytanie: "MS250 | łańcuchy" });
  const t = String(w.wynik);
  assert.deepEqual(pytania, ["MS250", "MS 250"]);
  assert.match(t, /PIM-LAN — Łańcuch do piły 3\/8 — PASUJE/);
  assert.ok(!t.includes("PIM-NOZ") && !t.includes("OBCY"), t);
  assert.equal(t.match(/PIM-LAN/g)?.length, 1);
  const inne = async (q: string) => String((await N.zestawNarzedzi(subiekt, db(), { pim })
    .wykonaj("pim_maszyna", { zapytanie: q })).wynik);
  const noze = await inne("MS 250 | noże");
  assert.ok(noze.includes("PIM-NOZ") && !noze.includes("PIM-LAN"), noze);
  assert.match(await inne("MS 250 | karburator"), /Żadna nazwa nie zawiera „karburator”[\s\S]*PIM-NOZ/);
});

test("fakt z PIM-a dostaje kolejny numer, a do PIM-a idzie sam symbol", async () => {
  const k = {
    fakty: [{ id: "F1", rodzaj: "kartoteka", zdanie: "Kartoteka PIM-NOZ" }], tekstFaktow: "F1: Kartoteka PIM-NOZ" as FaktyBezpieczne,
    watek: "KLIENT: czy pasuje do LC 140S?", ostatniaWiadomoscId: 1, decyzjaId: null,
    kartoteki: new Map([["PIMNOZ", { twId: 801, symbol: "PIM-NOZ", nazwa: "Nóż" }]]),
  } as unknown as KontekstSzkicu;
  const pytane: string[] = [];
  const po = await S.dopiszPim(k, zrodlo({ karta: async (s) => { pytane.push(s); return karta; } }));
  assert.deepEqual(pytane, ["PIM-NOZ"]);
  assert.equal(po.fakty[1]?.id, "F2");
  assert.equal(po.fakty[1]?.rodzaj, "pim");
  assert.match(String(po.tekstFaktow), /\nF2: Baza PIM o kartotece PIM-NOZ: .*Husqvarna LC 140S: PASUJE/);

  assert.equal(await S.dopiszPim(k, null), k, "bez PIM-a nic się nie zmienia");
  const awaria = await S.dopiszPim(k, zrodlo({ karta: async () => { throw new Error("padł"); } }));
  assert.equal(awaria, k, "padnięty PIM nie przerywa szkicu");
});
