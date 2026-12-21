import { test } from "node:test";
import assert from "node:assert/strict";
import { bledyTrybow, czytajTryby, trybAgenta } from "./tryby-agenta.js";

/* Tryby agenta z `AGENT_TRYBY`. Najważniejsze: literówka nie może cicho
   znaczyć „cień" ani „sam", więc każda zła nazwa i tryb dają zdanie błędu. */

test("wpis z pliku czyta się jako mapa, puste części odpadają", () => {
  assert.deepEqual(czytajTryby(" RETURN=ty, INVOICE = TY ,,"), { RETURN: "ty", INVOICE: "ty" });
  assert.deepEqual(czytajTryby(""), {});
});

test("brak wpisu to cień, wpis ważny wygrywa", () => {
  const t = czytajTryby("RETURN=ty");
  assert.equal(trybAgenta(t, "RETURN"), "ty");
  assert.equal(trybAgenta(t, "ORDER_STATUS"), "cien");
});

test("„sam” kategorii daje PRZEPLYW_NA_ZYWO, nie ten klucz", () => {
  const t = czytajTryby("ORDER_STATUS=sam");
  assert.match(bledyTrybow(t).join(), /ORDER_STATUS=sam — dozwolone: ty, cien/);
  assert.equal(trybAgenta(t, "ORDER_STATUS"), "cien");
});

test("nieznana nazwa i pusty tryb to błędy startu", () => {
  const b = bledyTrybow(czytajTryby("RETRUN=ty,INVOICE"));
  assert.equal(b.length, 2);
  assert.match(b[0]!, /RETRUN/);
  assert.match(b[1]!, /INVOICE=/);
});
