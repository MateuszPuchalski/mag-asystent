import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import {
  _ustawKlienta, nadawcaAnthropic, nadawcaKlasyfikacjiZ, nadawcaPytaniaAnthropic, nadawcaSzkicuAnthropic,
  PROMPT_DOPYTANIA, PROMPT_SZKICU, SUFIT_RUND_NARZEDZI, SUFIT_RUND_SZKICU, wspieraWysilek,
} from "./copilot.anthropic.js";
import type { KontekstPytania } from "../services/copilot-pytania.js";
import type { WynikNarzedzia, ZestawNarzedzi } from "../services/copilot-narzedzia.js";
import {
  BladKluczaCopilota, BladLacznosciCopilota, BladLimituCopilota,
  BladOdpowiedziCopilota, BladPrzeciazeniaCopilota,
} from "./copilot.js";
import type { TrescBezpieczna } from "../services/copilot-maskowanie.js";
import type { FaktyBezpieczne } from "../services/copilot-szkic.js";

/* ── Mapowanie błędów dostawcy (§14, etap F) ─────────────────────────────────
   Ten plik istnieje przez 529 z pierwszego kliknięcia na produkcji. Testy
   serwisu sprawdzają, co robi partia, gdy DOSTANIE daną klasę błędu — a to
   dowodzi wyłącznie poprawności własnej atrapy. Tutaj sprawdzamy krok
   wcześniej: czy prawdziwy błąd SDK w ogóle staje się tą klasą.

   Błędy budujemy fabryką SDK (`APIError.generate`), nie ręcznie, bo to ona
   wybiera podklasę i czyta `type` z ciała odpowiedzi. Ręcznie sklecony obiekt
   testowałby nasze wyobrażenie o SDK zamiast SDK.                            */

const TRESC = "Czy nóż pasuje?" as TrescBezpieczna;

/** Klient, którego jedyną umiejętnością jest wywrócić się tak, jak podano. */
function klientRzucajacy(e: unknown) {
  _ustawKlienta({ messages: {
    parse: async () => { throw e; }, create: async () => { throw e; },
  } } as unknown as Anthropic);
}

const odpowiedzDostawcy = (status: number, typ: string, komunikat: string) =>
  Anthropic.APIError.generate(
    status, { type: "error", error: { type: typ, message: komunikat } },
    undefined, new Headers({ "request-id": "req_011Ce" }));

test("529 overloaded_error staje się przeciążeniem, nie zwykłą odmową", async () => {
  klientRzucajacy(odpowiedzDostawcy(529, "overloaded_error", "Overloaded"));

  const e = await nadawcaAnthropic(TRESC).then(() => null, (b) => b);
  assert.ok(e instanceof BladPrzeciazeniaCopilota,
    `529 ma zatrzymać partię, a dostał klasę ${(e as Error)?.constructor.name}`);
  assert.equal((e as BladPrzeciazeniaCopilota).status, 529);
});

test("zdanie dla człowieka nie niesie surowej odpowiedzi dostawcy", async () => {
  klientRzucajacy(odpowiedzDostawcy(529, "overloaded_error", "Overloaded"));

  const e = await nadawcaAnthropic(TRESC).then(() => null, (b) => b) as Error;
  /* Agent czytający na ekranie zrzut JSON-a uczy się, że w tym miejscu nic dla niego nie ma. */
  assert.doesNotMatch(e.message, /[{}]/, "żadnego JSON-a w zdaniu na ekran");
  assert.doesNotMatch(e.message, /req_011Ce/, "identyfikator żądania należy do księgi");
  assert.match(e.message, /spróbuj za chwilę/i, "zdanie ma powiedzieć, CO ZROBIĆ");
  assert.match((e as BladPrzeciazeniaCopilota).slad, /overloaded_error 529 req_011Ce/,
    "ślad do księgi ma nieść typ, status i identyfikator żądania");
});

test("500 bez nazwanego typu też jest przeciążeniem — to nadal nie wina rozmowy", async () => {
  klientRzucajacy(odpowiedzDostawcy(500, "api_error", "boom"));

  const e = await nadawcaAnthropic(TRESC).then(() => null, (b) => b);
  assert.ok(e instanceof BladPrzeciazeniaCopilota,
    "awaria po tamtej stronie powtórzy się na następnej rozmowie tak samo");
});

test("400 zostaje zwykłą odmową i NIE zatrzymuje partii", async () => {
  klientRzucajacy(odpowiedzDostawcy(400, "invalid_request_error", "zła prośba"));

  const e = await nadawcaAnthropic(TRESC).then(() => null, (b) => b);
  /* Rozdział jest sednem poprawki: 4xx bywa winą JEDNEGO żądania, więc partia
     leci dalej. 5xx opisuje dostawcę, więc partia staje. */
  assert.ok(e instanceof BladOdpowiedziCopilota);
  assert.ok(!(e instanceof BladPrzeciazeniaCopilota));
  assert.equal((e as BladOdpowiedziCopilota).status, 400);
});

test("429 i 401 dalej mają swoje klasy — poprawka ich nie przykryła", async () => {
  klientRzucajacy(odpowiedzDostawcy(429, "rate_limit_error", "za szybko"));
  const limit = await nadawcaAnthropic(TRESC).then(() => null, (b) => b);
  assert.ok(limit instanceof BladLimituCopilota);

  klientRzucajacy(odpowiedzDostawcy(401, "authentication_error", "zły klucz"));
  const klucz = await nadawcaAnthropic(TRESC).then(() => null, (b) => b);
  assert.ok(klucz instanceof BladKluczaCopilota);
});

test("brak sieci mówi o SIECI, choć SDK opakowuje go w APIError", async () => {
  klientRzucajacy(new Anthropic.APIConnectionError({ message: "getaddrinfo ENOTFOUND" }));

  const e = await nadawcaAnthropic(TRESC).then(() => null, (b) => b) as Error;
  /* `APIConnectionError` DZIEDZICZY po `APIError`, więc gałąź o braku
     internetu stojąca niżej byłaby martwa. Ten test pilnuje
     KOLEJNOŚCI `instanceof`, która jest tu logiką, nie stylem. */
  assert.ok(e instanceof BladLacznosciCopilota,
    `zerwana sieć dostała klasę ${e?.constructor.name}`);
  assert.ok(!(e instanceof BladPrzeciazeniaCopilota),
    "reakcja jest inna: przy przeciążeniu się czeka, tu ktoś idzie do serwera");
  assert.match(e.message, /internet i zaporę na serwerze/);
  assert.match((e as BladLacznosciCopilota).slad, /ENOTFOUND/,
    "przyczyna techniczna należy do księgi, nie do zdania na ekranie");
});

/* ── Odpowiedź, której nie da się odczytać ───────────────────────────────────
   Zdanie „Copilot wywrócił się przed wysyłką" ma mówić, co się stało i co
   zrobić.

   Mechanizm: `lib/parser.js` rzuca GOŁYM `AnthropicError`, gdy tekst modelu
   nie daje się sparsować. `APIError` dziedziczy po `AnthropicError`, więc
   sprawdzenie musi iść w tę stronę, a nie odwrotnie — i to jest cała pułapka
   tej poprawki.

   Przyczyną po tamtej stronie był sufit `max_tokens` zderzony z nową listą
   `twierdzenia` z 0.253.0: JSON urywał się w połowie.                       */

const FAKTY = "F1: Gaźnik W09-0211 dostępny dziś" as FaktyBezpieczne;

test("nieodczytana odpowiedź modelu mówi o LIMICIE, nie o usterce bez wskazówki", async () => {
  klientRzucajacy(new Anthropic.AnthropicError(
    "Failed to parse structured output: SyntaxError: Unexpected end of JSON input"));

  const e = await nadawcaSzkicuAnthropic(TRESC, FAKTY).then(() => null, (b) => b);
  assert.ok(e instanceof BladOdpowiedziCopilota,
    `dostał klasę ${(e as Error)?.constructor.name}`);
  const b = e as BladOdpowiedziCopilota;
  assert.match(b.message, /nie zmieścił się w limicie/);
  assert.equal(/usterka po naszej stronie/.test(b.message), false,
    "wróciło zdanie bez wskazówki, czyli blizna 0.253.1 od nowa");
  /* Surowy tekst do KSIĘGI, nie na ekran — tam się szuka przyczyny. */
  assert.match(b.slad, /^parsowanie: Failed to parse structured output/);
});

test("błąd SDK ze statusem dalej idzie swoją gałęzią, mimo wspólnego przodka", async () => {
  /* `APIError` też jest `AnthropicError`. Gdyby nowa gałąź stała bez wyjątku
     na `APIError`, przykryłaby wszystkie odmowy dostawcy naraz. */
  klientRzucajacy(odpowiedzDostawcy(529, "overloaded_error", "Overloaded"));
  const e = await nadawcaSzkicuAnthropic(TRESC, FAKTY).then(() => null, (b) => b);
  assert.ok(e instanceof BladPrzeciazeniaCopilota,
    `529 przykryte przez gałąź parsowania: ${(e as Error)?.constructor.name}`);
});

/* ── Model klasyfikacji i parametr wysiłku ───────────────
   Klasyfikacja idzie WŁASNYM modelem. Haiku 4.5 i Sonnet 4.5 odrzucają
   `effort` błędem 400 wg dokumentacji Anthropic — żądanie do nich idzie bez
   niego, reszta modeli dostaje wysiłek jak dotąd. */
test("wysiłek idzie tylko do modeli, które go przyjmują", () => {
  assert.equal(wspieraWysilek("claude-opus-5"), true);
  assert.equal(wspieraWysilek("claude-sonnet-5"), true);
  assert.equal(wspieraWysilek("claude-haiku-4-5"), false);
  assert.equal(wspieraWysilek("claude-sonnet-4-5"), false);
  assert.equal(wspieraWysilek("claude-haiku-4-5-20251001"), false, "wersja z datą to dalej Haiku 4.5");
  /* Haiku 5.5 wysiłek przyjmuje, a bez niego chodzi na domyślnym `medium`
     zamiast zamówionego `low`. */
  assert.equal(wspieraWysilek("claude-haiku-5-5"), true);
});

test("klasyfikacja wysyła model z modelKlasyfikacji i oddaje go w odpowiedzi", async () => {
  const { config } = await import("../config.js");
  const bylo = config.copilot.modelKlasyfikacji;
  (config.copilot as { modelKlasyfikacji: string }).modelKlasyfikacji = "claude-haiku-4-5";
  let wyslane: Record<string, unknown> = {};
  _ustawKlienta({ messages: { parse: async (p: Record<string, unknown>) => {
    wyslane = p;
    return { parsed_output: { kategoria: "OTHER" }, model: undefined, stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 } };
  } } } as unknown as Anthropic);
  try {
    const odp = await nadawcaAnthropic(TRESC);
    assert.equal(wyslane.model, "claude-haiku-4-5");
    assert.equal("effort" in (wyslane.output_config as object), false, "Haiku 4.5 odrzuca effort");
    assert.equal(odp.model, "claude-haiku-4-5", "księga ma zapisać model, którym naprawdę liczono");
  } finally {
    (config.copilot as { modelKlasyfikacji: string }).modelKlasyfikacji = bylo;
    _ustawKlienta(null);
  }
});

/* Ten sam warunek przy pozostałych zadaniach: `COPILOT_MODEL` na Haiku 4.5
   dawał 400 na każdym szkicu, dopytaniu i karcie reklamacyjnej. */
test("szkic też nie wysyła wysiłku do Haiku 4.5", async () => {
  const { config } = await import("../config.js");
  const bylo = config.copilot.model;
  (config.copilot as { model: string }).model = "claude-haiku-4-5";
  const wyslane: Record<string, unknown>[] = [];
  _ustawKlienta({ messages: { create: async (p: Record<string, unknown>) => {
    wyslane.push(p);
    return { content: [], model: undefined, stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 } };
  } } } as unknown as Anthropic);
  try {
    await nadawcaSzkicuAnthropic(TRESC, FAKTY).catch(() => null);
    assert.equal(wyslane.length, 1);
    for (const p of wyslane) {
      assert.equal("effort" in (p.output_config as object), false, "Haiku 4.5 odrzuca effort");
    }
  } finally {
    (config.copilot as { model: string }).model = bylo;
    _ustawKlienta(null);
  }
});

/* Szkic pisze tekst i rachunek źródeł, nic więcej. Pole, którego serwis już
   nie czyta, model i tak by wypełniał, płacąc tokenami za nic. */
test("schemat i instrukcja szkicu nie znają danych doboru ani pasowania", async () => {
  let wyslane: Record<string, unknown> | null = null;
  _ustawKlienta({ messages: { create: async (p: Record<string, unknown>) => {
    wyslane = p;
    return { content: [], model: undefined, stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 } };
  } } } as unknown as Anthropic);
  try {
    await nadawcaSzkicuAnthropic(TRESC, FAKTY).catch(() => null);
    const p = wyslane as unknown as { system: Array<{ text: string }>; output_config: { format: { schema: unknown } } };
    const schemat = JSON.stringify(p.output_config.format.schema);
    assert.deepEqual(Object.keys((p.output_config.format.schema as { properties: object }).properties).sort(),
      ["odczytZeZdjec", "potrzebne", "tresc", "twierdzenia", "uzyteFakty", "zastrzezenia"]);
    assert.doesNotMatch(schemat, /daneDoboru|pasowanie/);
    assert.doesNotMatch(p.system[0]!.text, /daneDoboru|`pasowanie`|kandydat/i);
  } finally {
    _ustawKlienta(null);
  }
});

/* ── Pętla narzędzi dopytania ─────────────────────────────────────
   Atrapa klienta oddaje CIĄG odpowiedzi, jak dostawca w kolejnych rundach.
   Sprawdzamy to, czego nie sprawdzi test serwisu z atrapą nadawcy: że wyniki
   narzędzi wracają do modelu w jednej wiadomości, że zdanie wstępu przed
   wywołaniem nie wywraca parsowania, że tokeny sumują się po rundach i że
   sufit rund kończy pętlę wymuszoną odpowiedzią.                          */

const ODPOWIEDZ = JSON.stringify({ odpowiedz: "Pasuje do MS 230.", twierdzenia: [], szkic: null });
const zuzycieRundy = { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 50 };

function kontekstPytania(narzedzia: ZestawNarzedzi | null): KontekstPytania {
  return {
    watek: TRESC, fakty: FAKTY, zdjecia: [], szkic: null, historia: [],
    pytanie: "Pasuje do MS 230?", narzedzia,
  };
}

function atrapaNarzedzi() {
  const wywolania: Array<{ nazwa: string; wejscie: unknown }> = [];
  const zestaw: ZestawNarzedzi = {
    definicje: [{
      name: "karta_towaru", description: "karta", strict: true,
      input_schema: { type: "object", properties: { zapytanie: { type: "string", description: "s" } },
        required: ["zapytanie"], additionalProperties: false },
    }],
    async wykonaj(nazwa, wejscie) {
      wywolania.push({ nazwa, wejscie });
      return { wynik: "Kartoteka GAZ-1: gaźnik" as WynikNarzedzia, blad: false };
    },
  };
  return { zestaw, wywolania };
}

/** Klient oddający kolejne odpowiedzi; zapamiętuje KOPIE żądań. */
function klientSekwencja(odpowiedzi: Array<(p: Record<string, unknown>) => Record<string, unknown>>) {
  const zadania: Array<Record<string, unknown>> = [];
  _ustawKlienta({ messages: { create: async (p: Record<string, unknown>) => {
    zadania.push(structuredClone({ ...p, output_config: { ...(p.output_config as object), format: "zod" } }));
    const nast = odpowiedzi[Math.min(zadania.length - 1, odpowiedzi.length - 1)]!;
    return nast(p);
  } } } as unknown as Anthropic);
  return zadania;
}

test("dopytanie: wynik narzędzia wraca do modelu, a wstęp przed wywołaniem nie wywraca parsowania", async () => {
  const { zestaw, wywolania } = atrapaNarzedzi();
  const zadania = klientSekwencja([
    () => ({
      stop_reason: "tool_use", model: "claude-opus-5", usage: zuzycieRundy,
      content: [
        { type: "text", text: "Sprawdzę kartotekę." },
        { type: "tool_use", id: "tu_1", name: "karta_towaru", input: { zapytanie: "GAZ-1" } },
      ],
    }),
    () => ({ stop_reason: "end_turn", model: "claude-opus-5", usage: zuzycieRundy,
      content: [{ type: "text", text: ODPOWIEDZ }] }),
  ]);
  try {
    const o = await nadawcaPytaniaAnthropic(kontekstPytania(zestaw));
    assert.equal(o.tresc, "Pasuje do MS 230.");
    assert.deepEqual(wywolania, [{ nazwa: "karta_towaru", wejscie: { zapytanie: "GAZ-1" } }]);
    assert.deepEqual(o.narzedzia, [{ nazwa: "karta_towaru", argument: "GAZ-1", znakow: 23 }]);
    assert.deepEqual([o.zuzycie.wej, o.zuzycie.wyj, o.zuzycie.cacheOdczyt], [200, 20, 100], "suma z obu rund");

    assert.equal(zadania.length, 2);
    const druga = zadania[1]!.messages as Array<{ role: string; content: unknown }>;
    assert.equal(druga.length, 3, "pytanie, tura modelu, wyniki narzędzi");
    assert.equal(druga[1]!.role, "assistant");
    const wyniki = druga[2]!.content as Array<Record<string, unknown>>;
    assert.deepEqual(wyniki.map((w) => [w.type, w.tool_use_id, w.is_error]), [["tool_result", "tu_1", false]]);
    assert.ok(Array.isArray(zadania[0]!.tools), "pierwsza runda niesie narzędzia");
    assert.equal(zadania[0]!.tool_choice, undefined, "model sam decyduje, czy sięgnąć");
  } finally {
    _ustawKlienta(null);
  }
});

/* Narzędzie z odczytem Allegro odpowiada dopiero po żądaniu. Pętla bez
   `await` wysłałaby modelowi obietnicę zamiast treści, a numery N# rozjechałyby
   się z kolejnością wywołań. */
test("dopytanie: wynik narzędzia asynchronicznego trafia do następnej rundy, po kolei", async () => {
  const kolejnosc: string[] = [];
  const zestaw: ZestawNarzedzi = {
    definicje: atrapaNarzedzi().zestaw.definicje,
    async wykonaj(_nazwa, wejscie) {
      const q = String((wejscie as { zapytanie: string }).zapytanie);
      /* Pierwsze wywołanie wolniejsze: równoległe wykonanie odwróciłoby kolejność. */
      await new Promise((r) => setTimeout(r, q === "A" ? 30 : 1));
      kolejnosc.push(q);
      return { wynik: `Oferta ${q}: https://allegro.pl/oferta/1${q === "A" ? 1 : 2}` as WynikNarzedzia, blad: false };
    },
  };
  const zadania = klientSekwencja([
    () => ({
      stop_reason: "tool_use", model: "claude-opus-5", usage: zuzycieRundy,
      content: [
        { type: "tool_use", id: "tu_a", name: "karta_towaru", input: { zapytanie: "A" } },
        { type: "tool_use", id: "tu_b", name: "karta_towaru", input: { zapytanie: "B" } },
      ],
    }),
    () => ({ stop_reason: "end_turn", model: "claude-opus-5", usage: zuzycieRundy,
      content: [{ type: "text", text: ODPOWIEDZ }] }),
  ]);
  try {
    await nadawcaPytaniaAnthropic(kontekstPytania(zestaw));
    assert.deepEqual(kolejnosc, ["A", "B"], "wywołania idą po kolei, nie naraz");
    const druga = zadania[1]!.messages as Array<{ role: string; content: unknown }>;
    const wyniki = druga[2]!.content as Array<Record<string, unknown>>;
    assert.deepEqual(wyniki.map((w) => [w.tool_use_id, typeof w.content]), [["tu_a", "string"], ["tu_b", "string"]]);
    assert.ok(String(wyniki[0]!.content).includes("https://allegro.pl/oferta/11"), String(wyniki[0]!.content));
    assert.ok(String(wyniki[1]!.content).includes("https://allegro.pl/oferta/12"), String(wyniki[1]!.content));
  } finally {
    _ustawKlienta(null);
  }
});

test("dopytanie: sufit rund kończy pętlę rundą bez narzędzi", async () => {
  const { zestaw, wywolania } = atrapaNarzedzi();
  const zadania = klientSekwencja([(p) => (p.tool_choice
    ? { stop_reason: "end_turn", model: "m", usage: zuzycieRundy, content: [{ type: "text", text: ODPOWIEDZ }] }
    : { stop_reason: "tool_use", model: "m", usage: zuzycieRundy,
      content: [{ type: "tool_use", id: `tu_${Math.random()}`, name: "karta_towaru", input: { zapytanie: "X" } }] })]);
  try {
    const o = await nadawcaPytaniaAnthropic(kontekstPytania(zestaw));
    assert.equal(o.tresc, "Pasuje do MS 230.");
    assert.equal(wywolania.length, SUFIT_RUND_NARZEDZI, "tyle rund z narzędziami, ani jednej więcej");
    assert.equal(zadania.length, SUFIT_RUND_NARZEDZI + 1);
    assert.deepEqual(zadania.at(-1)!.tool_choice, { type: "none" });
  } finally {
    _ustawKlienta(null);
  }
});

test("dopytanie bez zestawu nie dostaje żadnych narzędzi, także sieci", async () => {
  const zadania = klientSekwencja([() => ({ stop_reason: "end_turn", model: "m", usage: zuzycieRundy,
    content: [{ type: "text", text: ODPOWIEDZ }] })]);
  try {
    await nadawcaPytaniaAnthropic(kontekstPytania(null));
    assert.equal(zadania[0]!.tools, undefined);
  } finally {
    _ustawKlienta(null);
  }
});

test("dopytanie bez zestawu nie wysyła narzędzi, a ucięta odpowiedź niesie koszt rund", async () => {
  const zadania = klientSekwencja([() => ({
    stop_reason: "max_tokens", model: "m", usage: zuzycieRundy, content: [{ type: "text", text: "{\"tre" }],
  })]);
  try {
    const e = await nadawcaPytaniaAnthropic(kontekstPytania(null)).then(() => null, (x: unknown) => x);
    assert.ok(e instanceof BladOdpowiedziCopilota);
    assert.equal((e as { zuzycie?: { wej: number } }).zuzycie?.wej, 100, "koszt uciętej rundy idzie do księgi");
    assert.equal("tools" in zadania[0]!, false);
  } finally {
    _ustawKlienta(null);
  }
});

/* ── Pętla narzędzi szkicu ──────────────────────────────────────────────────
   Szkic idzie tą samą pętlą co dopytanie, z niższym sufitem rund, bo układa
   go też takt. Bez zestawu ma być dokładnie jedno żądanie bez `tools`, czyli
   to, co szkic wysyłał przed narzędziami. */

const SZKIC = JSON.stringify({
  tresc: "Pasuje (N1).", uzyteFakty: ["N1"], zastrzezenia: [], twierdzenia: [], odczytZeZdjec: [], potrzebne: [],
});

test("szkic: sufit rund kończy pętlę rundą bez narzędzi, a koszt to suma rund", async () => {
  const { zestaw, wywolania } = atrapaNarzedzi();
  let nr = 0;
  const zadania = klientSekwencja([(p) => (p.tool_choice
    ? { stop_reason: "end_turn", model: "m", usage: zuzycieRundy, content: [{ type: "text", text: SZKIC }] }
    : { stop_reason: "tool_use", model: "m", usage: zuzycieRundy,
      content: [{ type: "tool_use", id: `tu_${++nr}`, name: "karta_towaru", input: { zapytanie: "X" } }] })]);
  try {
    const o = await nadawcaSzkicuAnthropic(TRESC, FAKTY, [], zestaw);
    assert.equal(o.tresc, "Pasuje (N1).");
    assert.equal(wywolania.length, SUFIT_RUND_SZKICU);
    assert.equal(zadania.length, SUFIT_RUND_SZKICU + 1);
    assert.deepEqual(zadania.at(-1)!.tool_choice, { type: "none" });
    assert.equal(o.zuzycie.wej, 100 * (SUFIT_RUND_SZKICU + 1), "tokeny ze wszystkich rund");
    assert.equal(o.rund, SUFIT_RUND_SZKICU + 1);
    assert.deepEqual(o.wynikiNarzedzi!.map((w) => w.id), ["N1", "N2", "N3"]);
    const wyniki = (zadania[1]!.messages as Array<{ content: unknown }>)[2]!.content as Array<{ content: string }>;
    assert.ok(wyniki[0]!.content.startsWith("[N1] "), "model widzi numer, na który ma się powołać");
    assert.ok(!o.wynikiNarzedzi![0]!.tresc.startsWith("["), "serwis dostaje czystą treść wyniku");
  } finally {
    _ustawKlienta(null);
  }
});

test("szkic: błąd po rundzie narzędzi niesie wyniki narzędzi do wejścia porażki", async () => {
  /* Wejście porażki trafia do zestawu testowego. Bez wyników powtórka sprawy
     nie miałaby tego, co model przeczytał, zanim się wyłożył. */
  const { zestaw } = atrapaNarzedzi();
  klientSekwencja([
    () => ({ stop_reason: "tool_use", model: "m", usage: zuzycieRundy,
      content: [{ type: "tool_use", id: "tu_1", name: "karta_towaru", input: { zapytanie: "GAZ-1" } }] }),
    () => ({ stop_reason: "max_tokens", model: "m", usage: zuzycieRundy, content: [{ type: "text", text: "{\"tre" }] }),
  ]);
  try {
    const e = await nadawcaSzkicuAnthropic(TRESC, FAKTY, [], zestaw).then(() => null, (x: unknown) => x);
    assert.ok(e instanceof BladOdpowiedziCopilota);
    assert.deepEqual((e as { wynikiNarzedzi?: unknown }).wynikiNarzedzi,
      [{ id: "N1", nazwa: "karta_towaru", argument: "GAZ-1", tresc: "Kartoteka GAZ-1: gaźnik" }]);
    assert.equal((e as { rund?: number }).rund, 2);
  } finally {
    _ustawKlienta(null);
  }
});

test("szkic bez narzędzi: jedno żądanie bez tools i bez cache całości", async () => {
  const zadania = klientSekwencja([() => ({ stop_reason: "end_turn", model: "m", usage: zuzycieRundy,
    content: [{ type: "text", text: SZKIC }] })]);
  try {
    const o = await nadawcaSzkicuAnthropic(TRESC, FAKTY);
    assert.equal(zadania.length, 1);
    assert.equal("tools" in zadania[0]!, false);
    assert.equal("cache_control" in zadania[0]!, false);
    assert.equal(zadania[0]!.max_tokens, 4500);
    assert.deepEqual(o.wynikiNarzedzi, []);
  } finally {
    _ustawKlienta(null);
  }
});

/* Poprawka szkicu z dopytania przechodzi przez sita szkicu, a sito faktów
   zna wyniki narzędzi tylko po numerze. Bez numeru model nie miałby czego
   wpisać do `uzyteFakty`, a wersja oparta na kartotece wywracałaby się. */
test("dopytanie: wynik narzędzia wraca z numerem N#, jak przy szkicu", async () => {
  const { zestaw } = atrapaNarzedzi();
  const zadania = klientSekwencja([
    () => ({ stop_reason: "tool_use", model: "m", usage: zuzycieRundy,
      content: [{ type: "tool_use", id: "tu_1", name: "karta_towaru", input: { zapytanie: "GAZ-1" } }] }),
    () => ({ stop_reason: "end_turn", model: "m", usage: zuzycieRundy, content: [{ type: "text", text: ODPOWIEDZ }] }),
  ]);
  try {
    const o = await nadawcaPytaniaAnthropic(kontekstPytania(zestaw));
    const wyniki = (zadania[1]!.messages as Array<{ content: unknown }>)[2]!.content as Array<{ content: string }>;
    assert.equal(wyniki[0]!.content, "[N1] Kartoteka GAZ-1: gaźnik");
    assert.deepEqual(o.wynikiNarzedzi!.map((w) => [w.id, w.tresc]), [["N1", "Kartoteka GAZ-1: gaźnik"]],
      "serwis dostaje czystą treść wyniku z numerem do sit");
  } finally {
    _ustawKlienta(null);
  }
});

/* ── Poprawka szkicu w dopytaniu ─────────────────────────────────────────────
   Model sam rozpoznaje pytanie i polecenie. Przy poleceniu oddaje CAŁĄ nową
   wersję w `szkic`, przy pytaniu `null`. Instrukcja szkicu wchodzi bajt
   w bajt, bo te same reguły formy obowiązują w tekście dla klienta. */

/** Jedno żądanie dopytania z pełnym `output_config`, bez klonowania formatu. */
async function zadanieDopytania(k: KontekstPytania, odpowiedz = ODPOWIEDZ) {
  let wyslane: Record<string, unknown> | null = null;
  _ustawKlienta({ messages: { create: async (p: Record<string, unknown>) => {
    wyslane = p;
    return { stop_reason: "end_turn", model: "m", usage: zuzycieRundy, content: [{ type: "text", text: odpowiedz }] };
  } } } as unknown as Anthropic);
  try {
    const o = await nadawcaPytaniaAnthropic(k);
    return { o, p: wyslane! as unknown as {
      system: Array<{ text: string }>; max_tokens: number;
      output_config: { format: { schema: { properties: Record<string, { anyOf?: Array<{ type?: string }> }> } } };
      messages: Array<{ content: string }>;
    } };
  } finally {
    _ustawKlienta(null);
  }
}

test("dopytanie: schemat ma notkę, jej twierdzenia i szkic, który bywa null", async () => {
  const { p } = await zadanieDopytania(kontekstPytania(null));
  const pola = p.output_config.format.schema.properties;
  assert.deepEqual(Object.keys(pola).sort(), ["odpowiedz", "szkic", "twierdzenia"]);
  assert.ok(pola.szkic!.anyOf?.some((w) => w.type === "null"), "czyste pytanie nie ma wersji");
  assert.equal(p.max_tokens, 10000,
    "wyjście niesie cały szkic z odczytem do ośmiu zdjęć, a myślenie liczy się do sufitu");
});

test("dopytanie: instrukcja poprawia szkic i niesie instrukcję szkicu bajt w bajt", async () => {
  const { p } = await zadanieDopytania(kontekstPytania(null));
  const system = p.system[0]!.text;
  assert.doesNotMatch(system, /NIE PRZEPISUJ SZKICU/);
  assert.match(system, /wpisz do `szkic` CAŁĄ nową wersję/);

  /* Instrukcję szkicu bierzemy z żądania szkicu, nie z kopii w teście. */
  const zadania = klientSekwencja([() => ({ stop_reason: "end_turn", model: "m", usage: zuzycieRundy,
    content: [{ type: "text", text: SZKIC }] })]);
  try {
    await nadawcaSzkicuAnthropic(TRESC, FAKTY);
  } finally {
    _ustawKlienta(null);
  }
  const instrukcjaSzkicu = (zadania[0]!.system as Array<{ text: string }>)[0]!.text;
  assert.ok(system.endsWith(instrukcjaSzkicu), "reguły szkicu na końcu, bez przeróbek");
  assert.doesNotMatch(system.slice(0, system.length - instrukcjaSzkicu.length), /[–—]/,
    "zdania instrukcji dopytania bez półpauzy i pauzy");
});

test("dopytanie: tekst z pola idzie we własnej sekcji, a bez niego sekcja mówi, że go nie ma", async () => {
  const z = await zadanieDopytania({ ...kontekstPytania(null), szkic: "Dzień dobry [login]." as TrescBezpieczna });
  assert.match(z.p.messages[0]!.content, /SZKIC W POLU AGENTA \(to poprawiasz\):\nDzień dobry \[login\]\./);
  assert.doesNotMatch(z.p.messages[0]!.content, /AKTUALNY SZKIC/);
  const bez = await zadanieDopytania(kontekstPytania(null));
  assert.match(bez.p.messages[0]!.content, /SZKIC W POLU AGENTA \(to poprawiasz\): \(jeszcze go nie ma\)/);
});

test("dopytanie: historia mówi o zdjęciach agenta, których w tym żądaniu nie ma", async () => {
  /* Historia niesie sam tekst. Bez dopisku model wziąłby stare Z9 za obraz
     z tego żądania, a sita odrzuciłyby wersję, która się na nie powoła. */
  const { p } = await zadanieDopytania({
    ...kontekstPytania(null),
    historia: [
      { pytanie: "Co na kartce?", odpowiedz: "Wymiar 42 mm.", zdjecAgenta: 2 },
      { pytanie: "A filtr?", odpowiedz: "Nie wiem.", zdjecAgenta: 0 },
    ],
  });
  const tekst = p.messages[0]!.content;
  assert.match(tekst, /\[D1\] AGENT \(dołączył zdjęcia: 2, w tym pytaniu ich nie ma\): Co na kartce\?/);
  assert.match(tekst, /\[D2\] AGENT: A filtr\?/, "wymiana bez zdjęć bez dopisku");
  assert.match(p.system[0]!.text, /ZDJĘCIA OD AGENTA/);
});

test("dopytanie: zdjęcie agenta idzie obrazem jak każde, a miniatura nie wychodzi", async () => {
  const miniatura = Buffer.from("MINIATURA-TYLKO-U-NAS");
  const { p } = await zadanieDopytania({
    ...kontekstPytania(null),
    zdjecia: [{
      numer: "Z1", zrodlo: "agent", typ: "image/jpeg", base64: "/9j/AAAA", nazwa: "kartka.jpg", bajtow: 6, miniatura,
    }],
  });
  const tresc = (p.messages[0] as unknown as { content: Array<Record<string, unknown>> }).content;
  assert.deepEqual(tresc.map((b) => b.type), ["image", "text"]);
  const wyslane = JSON.stringify(p.messages);
  assert.ok(wyslane.includes("/9j/AAAA"), "do modelu idzie oryginał");
  assert.ok(!wyslane.includes(miniatura.toString("base64")) && !wyslane.includes("\"Buffer\""),
    "miniatura zostaje u nas");
});

test("dopytanie: wersja z odpowiedzi trafia do `szkic`, notka do `tresc`", async () => {
  const { o } = await zadanieDopytania(kontekstPytania(null), JSON.stringify({
    odpowiedz: "Dodałem numer.", twierdzenia: [],
    szkic: {
      tresc: "Pasuje (F1).", uzyteFakty: ["F1"], zastrzezenia: [], twierdzenia: [],
      odczytZeZdjec: [{ zdjecie: " Z1 ", tekst: " HONDA GX160 " }, { zdjecie: "Z2", tekst: "  " }], potrzebne: [],
    },
  }));
  assert.equal(o.tresc, "Dodałem numer.");
  assert.equal(o.szkic!.tresc, "Pasuje (F1).");
  assert.deepEqual(o.szkic!.odczytZeZdjec, [{ zdjecie: "Z1", tekst: "HONDA GX160" }],
    "ten sam odsiew kształtu co przy szkicu na kliknięcie");
  const pytanie = await zadanieDopytania(kontekstPytania(null));
  assert.equal(pytanie.o.szkic, null);
});

test("instrukcja szkicu: cena klientowi tylko z oferty, cennik kartoteki do zastrzeżeń", async () => {
  const zadania = klientSekwencja([() => ({ stop_reason: "end_turn", model: "m", usage: zuzycieRundy,
    content: [{ type: "text", text: SZKIC }] })]);
  try {
    await nadawcaSzkicuAnthropic(TRESC, FAKTY);
    const tekst = (zadania[0]!.system as Array<{ text: string }>)[0]!.text;
    assert.match(tekst, /Cenę podajesz klientowi WYŁĄCZNIE z wyniku naszej oferty/);
    assert.match(tekst, /ceny z cennika kartoteki NIE PISZ klientowi[\s\S]*`zastrzezenia`/);
  } finally {
    _ustawKlienta(null);
  }
});

/* ── Kody i znaczniki do księgi ──────────────────────────────────────────────
   Pomiar dzieli porażki po kodzie, a wyniki po wersji instrukcji. Kod ucięcia
   i odmowy zna tylko adapter, bo tylko on widzi `stop_reason`. Wersja i rundy
   wracają także z błędem, bo za porażkę po rundach też się płaci. */

test("ucięcie i odmowa przy szkicu niosą własny kod, wersję i liczbę rund", async () => {
  for (const [stop, kod] of [["max_tokens", "uciety"], ["refusal", "odmowa"]] as const) {
    klientSekwencja([() => ({
      stop_reason: stop, model: "m", usage: zuzycieRundy, content: [{ type: "text", text: "{\"tre" }],
    })]);
    try {
      const e = await nadawcaSzkicuAnthropic(TRESC, FAKTY).then(() => null, (x: unknown) => x);
      assert.ok(e instanceof BladOdpowiedziCopilota);
      assert.equal((e as BladOdpowiedziCopilota).kod, kod);
      const slad = e as unknown as { rund: number; narzedzi: number; wersjaInstrukcji: string };
      assert.equal(slad.rund, 1);
      assert.equal(slad.narzedzi, 0);
      assert.equal(slad.wersjaInstrukcji, PROMPT_SZKICU);
    } finally {
      _ustawKlienta(null);
    }
  }
});

test("klasyfikacja bez rozstrzygnięcia przy max_tokens to ucięcie, nie inny", async () => {
  _ustawKlienta({ messages: { parse: async () => ({
    parsed_output: null, model: "m", stop_reason: "max_tokens", usage: { input_tokens: 1, output_tokens: 1 },
  }) } } as unknown as Anthropic);
  try {
    const e = await nadawcaAnthropic(TRESC).then(() => null, (x: unknown) => x);
    assert.equal((e as BladOdpowiedziCopilota).kod, "uciety");
  } finally {
    _ustawKlienta(null);
  }
});

test("udany szkic i udane dopytanie oddają swoją wersję instrukcji i rundy", async () => {
  klientSekwencja([() => ({ stop_reason: "end_turn", model: "m", usage: zuzycieRundy,
    content: [{ type: "text", text: SZKIC }] })]);
  try {
    const s = await nadawcaSzkicuAnthropic(TRESC, FAKTY);
    assert.equal(s.wersjaInstrukcji, PROMPT_SZKICU);
    assert.equal(s.rund, 1);
  } finally {
    _ustawKlienta(null);
  }
  klientSekwencja([() => ({ stop_reason: "end_turn", model: "m", usage: zuzycieRundy,
    content: [{ type: "text", text: ODPOWIEDZ }] })]);
  try {
    const o = await nadawcaPytaniaAnthropic(kontekstPytania(null));
    assert.equal(o.wersjaInstrukcji, PROMPT_DOPYTANIA);
    assert.equal(o.rund, 1);
  } finally {
    _ustawKlienta(null);
  }
});

/* ── Wariant szkicu dla zestawu testowego ────────────────────────────────────
   Zestaw puszcza zapisane sprawy innym modelem albo inną instrukcją. Reszta
   żądania ma zostać ta sama, a księga ma wiedzieć, czym liczono. */
test("wariant szkicu podmienia model i instrukcję, a wersja idzie do odpowiedzi", async () => {
  const { nadawcaSzkicuZ } = await import("./copilot.anthropic.js");
  let wyslane: Record<string, unknown> | null = null;
  _ustawKlienta({ messages: { create: async (p: Record<string, unknown>) => {
    wyslane = p;
    return {
      content: [{ type: "text", text: JSON.stringify({
        tresc: "Dzień dobry.", uzyteFakty: [], zastrzezenia: [], twierdzenia: [], odczytZeZdjec: [], potrzebne: [],
      }) }],
      model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 },
    };
  } } } as unknown as Anthropic);
  try {
    const odp = await nadawcaSzkicuZ({
      model: "claude-sonnet-5-5", instrukcja: "Pisz krótko.", wersja: "plik:abcd1234",
    })(TRESC, FAKTY);
    const p = wyslane as unknown as { model: string; system: Array<{ text: string }> };
    assert.equal(p.model, "claude-sonnet-5-5");
    assert.equal(p.system[0]!.text, "Pisz krótko.");
    assert.equal(odp.wersjaInstrukcji, "plik:abcd1234");
    assert.equal(odp.model, "claude-sonnet-5-5");
  } finally {
    _ustawKlienta(null);
  }
});

test("własna instrukcja bez etykiety nie wychodzi do dostawcy", async () => {
  const { nadawcaSzkicuZ } = await import("./copilot.anthropic.js");
  let wyslanych = 0;
  _ustawKlienta({ messages: { create: async () => {
    wyslanych += 1;
    throw new Error("nie powinno dojść do żądania");
  } } } as unknown as Anthropic);
  try {
    await assert.rejects(nadawcaSzkicuZ({ instrukcja: "Pisz krótko." })(TRESC, FAKTY), /etykiety wersji/);
    assert.equal(wyslanych, 0, "pod numerem instrukcji z kodu stanąłby obcy tekst");
  } finally {
    _ustawKlienta(null);
  }
});

test("nadawca biura bierze model z konfiguracji i instrukcję z kodu", async () => {
  const { config } = await import("../config.js");
  const { INSTRUKCJA_SZKICU } = await import("./copilot.anthropic.js");
  let wyslane: Record<string, unknown> | null = null;
  _ustawKlienta({ messages: { create: async (p: Record<string, unknown>) => {
    wyslane = p;
    return { content: [], model: undefined, stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 } };
  } } } as unknown as Anthropic);
  try {
    await nadawcaSzkicuAnthropic(TRESC, FAKTY).catch(() => null);
    const p = wyslane as unknown as { model: string; system: Array<{ text: string }> };
    assert.equal(p.model, config.copilot.model);
    assert.equal(p.system[0]!.text, INSTRUKCJA_SZKICU);
  } finally {
    _ustawKlienta(null);
  }
});

test("wariant klasyfikacji podmienia model, wysiłek i instrukcję, a biuro zostaje przy swoich", async () => {
  const wyslane: Array<Record<string, any>> = [];
  _ustawKlienta({ messages: { parse: async (p: Record<string, any>) => {
    wyslane.push(p);
    return { parsed_output: { kategoria: "OTHER" }, model: p.model, stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 } };
  } } } as unknown as Anthropic);
  try {
    const odp = await nadawcaKlasyfikacjiZ({
      model: "claude-haiku-5-5", wysilek: "medium", instrukcja: "Nowa instrukcja.", wersja: "plik:abcd",
    })(TRESC);
    assert.equal(wyslane[0]!.model, "claude-haiku-5-5");
    assert.equal(wyslane[0]!.output_config.effort, "medium");
    assert.equal(wyslane[0]!.system[0].text, "Nowa instrukcja.");
    assert.equal(odp.promptWersja, "plik:abcd", "własna instrukcja nie udaje wersji z kodu");

    await nadawcaAnthropic(TRESC);
    assert.equal(wyslane[1]!.output_config.effort, "low", "biuro rozpoznaje na najniższym wysiłku");
    assert.notEqual(wyslane[1]!.system[0].text, "Nowa instrukcja.");

    await assert.rejects(nadawcaKlasyfikacjiZ({ instrukcja: "x" })(TRESC), /etykiety wersji/);
  } finally {
    _ustawKlienta(null);
  }
});
