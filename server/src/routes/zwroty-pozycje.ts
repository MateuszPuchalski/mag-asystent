import type { FastifyInstance } from "fastify";
import { sesjaZadania } from "../context.js";
import { transaction, db } from "../db/db.js";
import { WyborKoszyka } from "../services/kosze-zwrotow.js";
import { zaznaczSkladnik, skladnikNaOutlet } from "../services/koszyk-sklad.js";
import { zapiszPotracenie } from "../services/zwrot-kwota.js";
import { ocenPozycje } from "../services/zwrot-decyzja.js";
import {
  potwierdzKartoteke, zapiszIloscZwrocona, zapiszPomylonyTowar, dopiszPozycje, usunDopisanaPozycje, wskazSklad,
} from "../services/zwrot-pozycje.js";
import { konflikt, kto, odmowa } from "./zwroty-bramka.js";

/* Pozycje zwrotu: kartoteka, ocena, skład, ilość i potrącenie. */
export async function zwrotyPozycjeRoutes(app: FastifyInstance) {
  /* Potwierdzenie kartoteki. `twId: null` ZDEJMUJE powiązanie i to jest droga
     wyjścia z błędnego potwierdzenia, a nie brak funkcji.

     Bez `autoryzuj()`: to nie jest operacja uprzywilejowana, tylko zwykła
     praca biura, a `autoryzuj` pisałoby `privileged` przy każdym kliknięciu
     (ten sam argument co przy odczycie dokumentu w `routes/biuro.ts`). */
  app.post<{ Params: { id: string }; Body: { twId?: number | null; zrodlo?: string } }>(
    "/api/obsluga/zwroty/pozycje/:id/kartoteka", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const s = sesjaZadania()!;
      const zrodlo = req.body?.zrodlo === "sku" ? "sku" : "reczne";
      const twId = req.body?.twId == null ? null : Number(req.body.twId);
      if (twId !== null && !Number.isInteger(twId)) {
        return reply.code(400).send({ error: "twId musi być liczbą całkowitą albo null" });
      }
      try {
        return transaction(db(), () => potwierdzKartoteke(
          db(), Number(req.params.id), twId, zrodlo,
          { id: s.user.userId, name: s.user.name },
        ))();
      } catch (e) {
        /* Nieznana pozycja i nieznany towar to decyzje wołającego, nie awaria
           serwera — ten sam wzorzec co przy domknięciu dostawy. */
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  app.post<{
    Params: { id: string };
    Body: { ocena?: string | null; wersja?: number; koszId?: number };
  }>(
    "/api/obsluga/zwroty/pozycje/:id/ocena", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const o = req.body?.ocena ?? null;
      /* Panel ze starą listą ocen ma dostać 400 z wymienionymi ocenami, a nie
         cichy zapis
         wartości, której `CHECK` tabeli i tak nie przyjmie. */
      if (o !== null && !["stan", "utylizacja", "outlet"].includes(o)) {
        return reply.code(400)
          .send({ error: "Ocena to `stan`, `utylizacja`, `outlet` albo brak." });
      }
      try {
        return ocenPozycje(db(), Number(req.params.id), o as never,
          Number(req.body?.wersja), kto(), new Date(), req.body?.koszId ?? null);
      } catch (e) {
        /* WYBÓR PUDŁA WRACA STRUKTURALNIE, nie zdaniem. Ekran ma
           narysować przyciski z kodami koszyków, a nie kazać człowiekowi
           przepisywać kod z komunikatu o błędzie. */
        if (e instanceof WyborKoszyka) {
          return reply.code(409).send({ error: e.message, kosze: e.kosze });
        }
        return konflikt(reply, e);
      }
    });

  /* Ręczne wskazanie składu kompletu. Zgłoszenie właściciela:
     „rozwiąż «nie weszła do koszyka» — nie wiem, gdzie to wskazać".

     Automat sam odsyłał do tej drogi zdaniem „wskaż skład ręcznie", a drogi
     nie było: odejmowanie z paragonu wymaga, żeby każda POZOSTAŁA oferta
     zamówienia miała kartotekę, a te wypełniają się dopiero przy zwrocie.

     Bramka ta sama co przy ocenie i kartotece: samo `odmowa()`. To praca
     biura nad własnym magazynem, nie operacja wysyłająca cokolwiek na
     zewnątrz. */
  app.post<{
    Params: { id: string };
    Body: { skladniki?: Array<{ twId?: number; naKomplet?: number }> };
  }>("/api/obsluga/zwroty/pozycje/:id/sklad", async (req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    const skladniki = (req.body?.skladniki ?? []).map((s) => ({
      twId: Number(s?.twId), naKomplet: Number(s?.naKomplet),
    }));
    try {
      return wskazSklad(db(), Number(req.params.id), skladniki, kto());
    } catch (e) {
      /* Odmowa serwisu jest ZDANIEM dla człowieka („kartoteki 77 nie ma
         w kopii Subiekta"), a nie kodem — panel pokazuje ją wprost. */
      return reply.code(400).send({ error: (e as Error).message });
    }
  });

  /* Ptaszek przy składniku kompletu. Zgłoszenie właściciela:
     „powinno rozbijać na komponenty do zaznaczania, które idą do MM".

     JEDNA TRASA NA OBA KIERUNKI, bo to przełącznik — dwie kazałyby panelowi
     wiedzieć, co dziś stoi w koszyku, zanim kliknie. Ciało niesie `wKoszyku`,
     czyli stan DOCELOWY, a nie czynność.

     Bramka ta sama co przy ocenie: samo `odmowa()`, bez `autoryzuj()`.
     Przesunięcie towaru między własnymi magazynami to codzienna praca biura,
     a nie operacja, po której coś opuszcza firmę. */
  app.post<{ Params: { id: string }; Body: { twId?: number; wKoszyku?: boolean } }>(
    "/api/obsluga/zwroty/pozycje/:id/skladnik", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const twId = Number(req.body?.twId);
      if (!Number.isFinite(twId) || twId <= 0) {
        return reply.code(400).send({ error: "Brak numeru kartoteki (`twId`)." });
      }
      try {
        return {
          sklad: zaznaczSkladnik(db(), Number(req.params.id), twId,
            req.body?.wKoszyku === true, kto()),
        };
      } catch (e) {
        /* Odmowa serwisu jest ZDANIEM dla człowieka („koszyk Z-3 ma już
           dokument"), a nie kodem — panel pokazuje ją wprost. */
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /* Składnik kompletu na outlet zamiast do koszyka. Zgłoszenie właściciela:
     z zestawu jedna część wraca w porządku, druga jest używana.

     Przełącznik jak ptaszek obok, z tego samego powodu: ciało niesie stan
     DOCELOWY (`naOutlet`), więc panel nie musi wiedzieć, co dziś stoi.
     Bramka też ta sama, samo `odmowa()`: to przesunięcie towaru we własnym
     magazynie, a pieniędzy klienta nie rusza. */
  app.post<{ Params: { id: string }; Body: { twId?: number; naOutlet?: boolean } }>(
    "/api/obsluga/zwroty/pozycje/:id/skladnik/outlet", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const twId = Number(req.body?.twId);
      if (!Number.isFinite(twId) || twId <= 0) {
        return reply.code(400).send({ error: "Brak numeru kartoteki (`twId`)." });
      }
      if (typeof req.body?.naOutlet !== "boolean") {
        return reply.code(400).send({ error: "Brak stanu docelowego (`naOutlet`)." });
      }
      try {
        return {
          sklad: skladnikNaOutlet(db(), Number(req.params.id), twId, req.body.naOutlet, kto()),
        };
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /* Potrącenie za utratę wartości. To JEDYNA liczba o pieniądzach,
     jaką panel wolno mu przysłać — i dlatego jest walidowana w widełkach
     `0…wartość pozycji`, wymaga powodu i wisi przy POZYCJI, a nie przy sumie.
     Sumę dalej składa serwer z zaznaczenia. */
  /* Dopisanie produktu, którego klient nie zgłosił. Panel przysyła
     identyfikator POZYCJI ZAMÓWIENIA, nigdy nazwy ani ceny: klient może odesłać
     wyłącznie to, co kupił, a cena ma pochodzić z faktu, nie z pola tekstowego
     (§25a.3 — kwotę składa serwer). */
  app.post<{ Params: { id: string }; Body: { zamPozycjaId?: number; wersja?: number } }>(
    "/api/obsluga/zwroty/:id/pozycje", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const zam = Number(req.body?.zamPozycjaId);
      if (!Number.isInteger(zam)) {
        return reply.code(400).send({ error: "Wskaż pozycję zamówienia do dopisania." });
      }
      try {
        return dopiszPozycje(db(), Number(req.params.id), zam, Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* Zdjęcie pozycji dopisanej przez biuro. Pozycji ze zgłoszenia klienta
     serwis nie odda — usunięta u nas wróciłaby przy najbliższym takcie. */
  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/pozycje/:id/zdejmij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return usunDopisanaPozycje(db(), Number(req.params.id), Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* Ile sztuk NAPRAWDĘ wróciło. Liczy biuro przy rozpakowaniu —
     decyzja właściciela. Widełki i bramkę „najpierw przyjmij" zna serwis:
     zależą od deklaracji klienta i od stanu zwrotu, a trasa żadnego z nich
     nie zna. */
  app.post<{ Params: { id: string }; Body: { ilosc?: number | null; wersja?: number } }>(
    "/api/obsluga/zwroty/pozycje/:id/ilosc", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const i = req.body?.ilosc;
      if (i !== null && i !== undefined && typeof i !== "number") {
        return reply.code(400).send({ error: "Liczba sztuk to liczba albo brak." });
      }
      try {
        return zapiszIloscZwrocona(db(), Number(req.params.id), i ?? null,
          Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* Pomylony towar w kartonie: flaga i krótki opis. Bramkę „najpierw
     przyjmij" zna serwis, jak przy liczeniu sztuk. */
  app.post<{ Params: { id: string }; Body: { pomylony?: boolean; opis?: string; wersja?: number } }>(
    "/api/obsluga/zwroty/pozycje/:id/pomylony", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      if (typeof req.body?.pomylony !== "boolean") {
        return reply.code(400).send({ error: "Pomylony towar to tak albo nie." });
      }
      try {
        return zapiszPomylonyTowar(db(), Number(req.params.id), req.body.pomylony,
          String(req.body?.opis ?? ""), Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  app.post<{ Params: { id: string }; Body: { grosze?: number | null; powod?: string; wersja?: number } }>(
    "/api/obsluga/zwroty/pozycje/:id/potracenie", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const g = req.body?.grosze;
      if (g !== null && g !== undefined && typeof g !== "number") {
        return reply.code(400).send({ error: "Potrącenie to liczba groszy albo brak." });
      }
      try {
        return zapiszPotracenie(db(), Number(req.params.id), g ?? null,
          String(req.body?.powod ?? ""), Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });
}
