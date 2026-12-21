import type { FastifyInstance } from "fastify";
import { sesjaZadania } from "../context.js";
import { autoryzuj } from "../services/auth.js";
import { db } from "../db/db.js";
import { RabatConflict, zlozWniosekORabat } from "../services/rabaty.js";
import { odmowZwrotuPieniedzy as wyslijOdmowe, zglosRabat, zwrocPlatnosc } from "../adapters/allegro.http.js";
import {
  cofnijPrzelew, odmowZwrotuPieniedzy, zapiszPrzelew, zwrocPieniadze, ZwrotPieniedzyConflict,
} from "../services/zwrot-pieniedzy.js";
import { otworzZwrotPoRecznymZamknieciu, zamknijZwrotRecznie } from "../services/zwrot-zamkniecie.js";
import {
  SprawdzenieZwrotuBlad, sprawdzWszystkieZwrotyPlatnosci, sprawdzZwrotPlatnosci,
} from "../services/allegro-zwroty-platnosci.js";
import { BladLimituAllegro } from "../adapters/allegro.js";
import { config } from "../config.js";
import { sledzDosylkeZwrotu, zalozDosylkeZOdmowy, type WynikDosylki } from "../services/dosylka.js";
import { jestKodemDosylki } from "../services/dosylka-opis.js";
import { BladSprawy, BrakKlienta } from "../services/prowadzenie-klienta.js";
import { konflikt, kto, odmowa } from "./zwroty-bramka.js";

/* Trasy pieniędzy: rabat, wypłata, odmowa, przelew i zamknięcie ręczne. */
export async function zwrotyPieniadzeRoutes(app: FastifyInstance) {
  /* RABAT TRANSAKCYJNY — WYCHODZI do Allegro. Stąd osobna ostrożność:
     strażnik przed dubletem stoi w serwisie, PRZED siecią, bo końcówka
     Allegro nie ma idempotencji. */
  app.post<{ Params: { id: string } }>("/api/obsluga/zwroty/pozycje/:id/rabat",
    async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return await zlozWniosekORabat(db(), Number(req.params.id), kto(),
          (lineItemId, ilosc) => zglosRabat(config.allegro.apiUrl, lineItemId, ilosc));
      } catch (e) {
        /* Dublet to 409, nie 400: to nie jest zła prośba, tylko praca już
           wykonana — a ekran ma powiedzieć, KTÓRY wniosek już istnieje. */
        if (e instanceof RabatConflict) return reply.code(409).send({ error: e.message });
        return konflikt(reply, e);
      }
    });

  /* Zdanie błędu dosyłki dla ekranu — STAŁE. Błąd sprawy i nieznany klient
     mają własne stałe zdania; każdy inny bywa błędem SQL-a z treścią wiersza,
     więc na ekran idzie zdanie z rodziny, a szczegół tylko do logu serwera. */
  const zdanieBleduDosylki = (e: unknown, coDalej: string): string => {
    if (e instanceof BladSprawy || e instanceof BrakKlienta) return e.message;
    console.error("[dosylka] zapis dosyłki przy zwrocie nie doszedł:", e);
    return `Zapis się nie udał — ${coDalej}`;
  };

  /* ── ZWROT PIENIĘDZY I ODMOWA ────────────────────────────────
     Te dwie trasy wychodzą do Allegro i ruszają PIENIĄDZE. Stąd dwie różnice względem reszty:

     `autoryzuj()` obok `odmowa()`: oddanie cudzych pieniędzy to operacja
     uprzywilejowana, a nie zwykła praca biura jak wskazanie kartoteki.

     Kwoty NIE MA W CIELE ŻĄDANIA i to jest ta sama decyzja, co przy
     `zapiszKwote`: gdyby panel podawał liczbę, dałoby się oddać
     dowolną kwotę żądaniem z pominięciem ekranu. Serwer bierze tę, którą sam
     policzył z zaznaczenia. */
  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/:id/pieniadze", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const w = autoryzuj(sesjaZadania()!.user, "zwrot_pieniedzy");
      if (!w.ok) return reply.code(403).send({ error: w.powod });
      try {
        return await zwrocPieniadze(db(), Number(req.params.id), Number(req.body?.wersja),
          kto(), (ciało) => zwrocPlatnosc(config.allegro.apiUrl, ciało));
      } catch (e) {
        if (e instanceof ZwrotPieniedzyConflict) {
          return reply.code(409).send({ error: e.message });
        }
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /* DOSYŁKA W TYM SAMYM RUCHU. Odmowa z kodem „Wysłaliśmy nowy
     towar” albo „Wysłaliśmy brakującą część” zakłada śledzenie dosyłki
     i krok „dosłać” w sprawie klienta. Trasa SKŁADA dwa serwisy, bo
     `zwrot-pieniedzy.ts` nie ma prawa importować `dosylka.ts` (cykl przez
     sprawę klienta).

     Porażka drugiego NIGDY nie zamienia odpowiedzi w błąd: odmowa w Allegro
     już poszła i jest nieodwracalna. Ekran z błędem kazałby odmówić drugi
     raz, a Allegro odpowiedziałoby odmową. Wynik dosyłki jedzie obok, ze
     stałym zdaniem, a ponowienie daje „Śledź dosyłkę” niżej. */
  app.post<{ Params: { id: string }; Body: { kod?: string; powod?: string; wersja?: number } }>(
    "/api/obsluga/zwroty/:id/odmowa-platnosci", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const w = autoryzuj(sesjaZadania()!.user, "zwrot_pieniedzy");
      if (!w.ok) return reply.code(403).send({ error: w.powod });
      let wynik: { kod: string; wersja: number };
      try {
        wynik = await odmowZwrotuPieniedzy(db(), Number(req.params.id), req.body?.kod ?? "",
          req.body?.powod ?? null, Number(req.body?.wersja), kto(),
          (zwrotId, kod, powod) => wyslijOdmowe(config.allegro.apiUrl, zwrotId, kod, powod));
      } catch (e) {
        if (e instanceof ZwrotPieniedzyConflict) {
          return reply.code(409).send({ error: e.message });
        }
        return reply.code(400).send({ error: (e as Error).message });
      }
      if (!jestKodemDosylki(wynik.kod)) return wynik;
      let dosylka: WynikDosylki;
      try {
        dosylka = zalozDosylkeZOdmowy(db(), Number(req.params.id), kto());
      } catch (e) {
        dosylka = { zalozona: false, blad: zdanieBleduDosylki(e, "kliknij „Śledź dosyłkę” przy zwrocie") };
      }
      return { ...wynik, dosylka };
    });

  /* „Śledź dosyłkę” przy zwrocie — ponowienie, gdy odmowa przeszła, a dosyłka
     nie; albo odmowa złożona w panelu Allegro. BEZ CIAŁA: trasa niczego z niego
     nie czyta, a pusty JSON z typem treści to `FST_ERR_CTP_EMPTY_JSON_BODY`.
     Samo `odmowa()` bez `autoryzuj()`: pieniądze się tu nie ruszają, więc
     wpis `privileged` zrównywałby ją z przelewem.

     KAŻDA porażka to 400 ze stałym zdaniem, jak przy odmowie wyżej. Domyślne
     500 Fastify pokazałoby na ekranie treść wyjątku, a ta bywa wierszem bazy. */
  app.post<{ Params: { id: string } }>(
    "/api/obsluga/zwroty/:id/dosylka", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return sledzDosylkeZwrotu(db(), Number(req.params.id), kto());
      } catch (e) {
        return reply.code(400).send({ error: zdanieBleduDosylki(e, "spróbuj jeszcze raz za chwilę") });
      }
    });

  /* ── Przelew oddany poza Allegro ─────────────────────────────────
     Przy pobraniu Allegro nie trzymało pieniędzy, więc trasa wyżej jest
     zamknięta z definicji, a zwrot zamykał się bez śladu po wypłacie. Te dwie
     trasy zapisują NOTATKĘ o przelewie i ją cofają.

     BEZ `autoryzuj()`, inaczej niż zwrot przez Allegro. Tamta trasa RUSZA
     cudze pieniądze; ta zapisuje, że ruszył je człowiek w banku. Bramka roli
     zostaje, bo to dane sprawy klienta — ale wpis `privileged` przy notatce
     zrównywałby ją z przelewem i nauczyłby przewijać dziennik. */
  app.post<{ Params: { id: string }; Body: { wersja?: number; referencja?: string } }>(
    "/api/obsluga/zwroty/:id/przelew", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return zapiszPrzelew(db(), Number(req.params.id), Number(req.body?.wersja),
          kto(), req.body?.referencja ?? null);
      } catch (e) {
        if (e instanceof ZwrotPieniedzyConflict) {
          return reply.code(409).send({ error: e.message });
        }
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/:id/przelew/cofnij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return cofnijPrzelew(db(), Number(req.params.id), Number(req.body?.wersja), kto());
      } catch (e) {
        if (e instanceof ZwrotPieniedzyConflict) {
          return reply.code(409).send({ error: e.message });
        }
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /* RĘCZNE ZAMKNIĘCIE ZWROTU. Tylko u nas: nic nie wychodzi do Allegro ani do
     Subiekta, więc bez `autoryzuj()` — zamknięcie da się cofnąć jednym ruchem
     (druga trasa), a nazwisko i powód zostają w dzienniku. Bramka roli stoi,
     bo zwrot niesie dane sprawy klienta. */
  app.post<{ Params: { id: string }; Body: { wersja?: number; powod?: string } }>(
    "/api/obsluga/zwroty/:id/zamkniecie-reczne", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return zamknijZwrotRecznie(db(), Number(req.params.id), Number(req.body?.wersja),
          req.body?.powod ?? null, kto());
      } catch (e) { return konflikt(reply, e); }
    });

  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/:id/zamkniecie-reczne/cofnij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return otworzZwrotPoRecznymZamknieciu(db(), Number(req.params.id),
          Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* MASOWE SPRAWDZENIE: te same zasady co przy jednym zwrocie, ale lista konta
     od najstarszego zwrotu w pracy zamiast jednego zamówienia. Stoi PRZED trasą
     z `:id`, żeby „sprawdz-wszystkie" nie wpadło pod parametr. */
  app.post("/api/obsluga/zwroty/platnosci/sprawdz-wszystkie", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    if (!config.allegro.clientId) {
      return reply.code(400).send({ error: "Konto Allegro nie jest sparowane" });
    }
    try {
      return await sprawdzWszystkieZwrotyPlatnosci(db(), kto());
    } catch (e) {
      if (e instanceof BladLimituAllegro) {
        return reply.code(429).send({ error: "Allegro prosi o chwilę przerwy — spróbuj za minutę." });
      }
      return reply.code(502).send({
        error: `Allegro nie odpowiedziało: ${(e as Error).message}. Spróbuj jeszcze raz za chwilę.`,
      });
    }
  });

  /* SPRAWDZENIE ZWROTU PŁATNOŚCI NA ŻĄDANIE. POST, bo klik zapisuje wynik
     w lustrze i w dzienniku — nie jest patrzeniem, więc nie łamie umowy, że
     otwarcie ekranu niczego nie mutuje. Bez `autoryzuj()`: trasa tylko CZYTA
     z Allegro i zapisuje to, co Allegro powiedziało, nie rusza pieniędzy. */
  app.post<{ Params: { id: string } }>(
    "/api/obsluga/zwroty/:id/platnosci/sprawdz", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      if (!config.allegro.clientId) {
        return reply.code(400).send({ error: "Konto Allegro nie jest sparowane" });
      }
      try {
        return await sprawdzZwrotPlatnosci(db(), Number(req.params.id), kto());
      } catch (e) {
        if (e instanceof SprawdzenieZwrotuBlad) return reply.code(400).send({ error: e.message });
        if (e instanceof BladLimituAllegro) {
          return reply.code(429).send({ error: "Allegro prosi o chwilę przerwy — spróbuj za minutę." });
        }
        return reply.code(502).send({
          error: `Allegro nie odpowiedziało: ${(e as Error).message}. Spróbuj jeszcze raz za chwilę.`,
        });
      }
    });
}
