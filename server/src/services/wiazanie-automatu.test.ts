import { test } from "node:test";
import assert from "node:assert/strict";
import { propozycjaWiazania, SWIEZY_ZAKUP_DNI, WIAZANIE_WERSJA } from "./wiazanie-automatu.js";
import type { KandydatZamowienia } from "./zamowienia-kandydaci.js";

/* ── Zamówienie rozmowy według automatu ──────────────────────────────────────
   Testy pilnują, że automat proponuje WYŁĄCZNIE jednoznaczny wybór. Cicha
   pomyłka otwiera agentowi cudzą paczkę, a milczenie kosztuje jedno
   kliknięcie człowieka. */

const TERAZ = Date.parse("2026-12-21T12:00:00.000Z");
const dniTemu = (n: number) => new Date(TERAZ - n * 86_400_000).toISOString();

function k(externalId: string, kupionoAt: string | null, maTeOferte = false): KandydatZamowienia {
  return { externalId, link: null, status: null, kupionoAt, sumaGrosze: 5500, waluta: "PLN",
    pozycje: "Filtr", maTeOferte };
}

test("jedyny zakup z ofertą z rozmowy wygrywa, choćby zakupów było więcej", () => {
  const p = propozycjaWiazania([k("a", dniTemu(400), true), k("b", dniTemu(2))], TERAZ);
  assert.deepEqual(p, { wersja: WIAZANIE_WERSJA, externalId: "a", powod: "ta_oferta" });
});

test("dwa zakupy z tą samą ofertą to brak propozycji", () => {
  assert.equal(propozycjaWiazania([k("a", dniTemu(3), true), k("b", dniTemu(9), true)], TERAZ), null);
});

test("jedyny świeży zakup bez oferty w rozmowie dostaje propozycję", () => {
  const p = propozycjaWiazania([k("a", dniTemu(5))], TERAZ);
  assert.equal(p?.externalId, "a");
  assert.equal(p?.powod, "jedyny_zakup");
});

test("jedyny STARY zakup nie dostaje propozycji, bo to może być pytanie przed zakupem", () => {
  assert.equal(propozycjaWiazania([k("a", dniTemu(SWIEZY_ZAKUP_DNI + 1))], TERAZ), null);
});

test("zakup bez daty nie dostaje propozycji", () => {
  assert.equal(propozycjaWiazania([k("a", null)], TERAZ), null);
});

test("kilka zakupów bez oferty i pusta lista to brak propozycji", () => {
  assert.equal(propozycjaWiazania([k("a", dniTemu(1)), k("b", dniTemu(2))], TERAZ), null);
  assert.equal(propozycjaWiazania([], TERAZ), null);
});
