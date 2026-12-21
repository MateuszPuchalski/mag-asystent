import type { FastifyInstance } from "fastify";
import { sesjaZadania } from "../context.js";
import { db } from "../db/db.js";
import { znajdzZwrotPoKodzie } from "../services/zwrot-skan.js";
import { przyjmijNieodebrana } from "../services/zwrot-nieodebrany.js";
import { pobierzZamowieniaKupujacego, wygladaNaLogin } from "../services/allegro-zamowienia-sync.js";
import { paczkiKlienta } from "../services/zamowienia.js";
import { powiazZaleglosci } from "../services/wiazania.js";
import { dociagnijZwrotPoLiscie } from "../services/allegro-zwroty-sync.js";
import { config } from "../config.js";
import { logEvent } from "../services/events.js";
import { konflikt, kto, odmowa } from "./zwroty-bramka.js";

/* Paczka w ręku: skan etykiety, szukanie klienta i przyjęcie nieodebranej. */
export async function zwrotyPaczkaRoutes(app: FastifyInstance) {
  /* ── Skan etykiety zwrotnej ─────────────────────────────────────
     TA TRASA JEST POST-em, CHOĆ NICZEGO NIE ZAPISUJE, i to jest świadome.
     Zeskanowany kod w adresie wylądowałby w logu żądań serwera — a numer listu
     przewozowego prowadzi w systemie kuriera do adresu odbiorcy (`ksztalt.ts`).
     Stałby się więc trwały tylnymi drzwiami, mimo że w bazie nie ma
     na niego kolumny. Ten sam argument stoi przy szynie zdarzeń panelu:
     „token lądowałby w logach żądań serwera" (`panel/src/api/zdarzenia.ts`).

     Z tego samego powodu nie ma tu `logEvent`: wpis z kodem w dzienniku byłby
     dokładnie tym zapisem, którego unikamy, a bez kodu nie niósłby nic. */
  app.post<{ Body: { kod?: string } }>("/api/obsluga/zwroty/skan", async (req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    const kod = (req.body?.kod ?? "").trim();
    if (!kod) return reply.code(400).send({ error: "Pusty kod" });
    return znajdzZwrotPoKodzie(kod, db());
  });

  /* Skan, który nie trafił w nic u nas. Paczka bywa w biurze szybciej, niż
     zwrot doleci synchronizacją, więc pytamy Allegro o TEN JEDEN numer listu
     zamiast kazać czekać na ticker.

     Ta trasa ZAPISUJE (dociąga zwrot), więc woła `logEvent` — bez kodu
     w danych zdarzenia, z tego samego powodu co wyżej. */
  app.post<{ Body: { kod?: string } }>("/api/obsluga/zwroty/skan/dociagnij",
    async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const kod = (req.body?.kod ?? "").trim();
      if (!kod) return reply.code(400).send({ error: "Pusty kod" });
      if (!config.allegro.clientId) {
        return reply.code(400).send({ error: "Konto Allegro nie jest sparowane" });
      }
      const s = sesjaZadania()!;
      try {
        const pobrano = await dociagnijZwrotPoLiscie(kod);
        logEvent("zwrot_skan_dociagniecie", s.user.name, null, { pobrano });
        return { pobrano, ...znajdzZwrotPoKodzie(kod, db()) };
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /* Co ten klient u nas kupił. Odpowiedź na zgłoszenie właściciela:
     „kupujący może mieć wiele paczek kupionych w historii sklepu, więc muszę
     mieć możliwość wybrania paczki". Rejestracja nieodebranej pytała o numer
     zamówienia jak o rzecz oczywistą, a to jedyna rzecz, której przy takiej
     paczce nie ma pod ręką.

     ODCZYT, nie dociąganie: trasa czyta wyłącznie to, co synchronizacja już
     przyniosła. Pytanie do Allegro ma tu własny przycisk i własny limit, a ta
     lista odświeża się po dopisaniu uchwytu, nie po każdym znaku.

     Konto bierzemy PIERWSZE, tak samo jak rejestracja niżej — dwie różne
     zasady dawałyby listę z jednego konta i wiersz zapisany na drugim.

     POST, CHOĆ NIC NIE ZAPISUJE — ta sama decyzja i to samo uzasadnienie
     co przy `/skan`. Uchwytem bywa NAZWISKO Z NAKLEJKI, a adres ląduje
     w logu żądań serwera, więc dana osobowa pojechałaby do pliku,
     którego polityka zwrotów nie obejmuje. Ciało żądania do loga nie wchodzi.

     ŚLAD ZOSTAJE, bo to odczyt cudzej danej osobowej — precedens `zwroty_eksport`
     niżej. W dzienniku stoi LICZBA trafień i rodzaj uchwytu, nigdy sam uchwyt:
     zdarzenie odpowiada na pytanie „kto i kiedy przeglądał", a nie „czego
     szukał". */
  app.post<{ Body: { szukane?: string } }>(
    "/api/obsluga/zwroty/paczki-klienta", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const szukane = String(req.body?.szukane ?? "").trim();
      const konto = db().prepare("SELECT id FROM channel_account ORDER BY id LIMIT 1")
        .get() as { id: number } | undefined;
      if (!konto || !szukane) return { paczki: [] };
      const paczki = paczkiKlienta(konto.id, szukane, db());
      logEvent("zwrot_paczki_klienta", kto().name, null,
        { trafien: paczki.length, dlugosc: szukane.length }, kto().id, db());
      return { paczki };
    });

  /* Zamówienia kupującego PROSTO Z ALLEGRO. Trasa wyżej czyta
     tylko naszą bazę, a ta nie zna zamówienia paczki nieodebranej: nic do
     niego nie prowadzi, bo klient niczego nie zgłosił. Do tego wydania biuro
     szukało takiej paczki na stronie Allegro i przepisywało numer.

     OSOBNA TRASA, nie flaga tamtej. Tamta jest odczytem (`useQuery`, może
     wrócić przy odświeżeniu okna), a ta zapisuje zamówienia i kosztuje
     żądanie do Allegro — więc idzie wyłącznie z ręki operatora, raz na uchwyt.

     W dzienniku liczba pobranych i długość uchwytu, nigdy sam login — ta
     sama zasada co przy `zwrot_paczki_klienta` wyżej. */
  app.post<{ Body: { login?: string } }>(
    "/api/obsluga/zwroty/paczki-klienta/allegro", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const login = String(req.body?.login ?? "").trim();
      if (!wygladaNaLogin(login)) {
        return reply.code(400).send({ error: "To nie wygląda na login Allegro — Allegro szuka tylko po loginie." });
      }
      if (!config.allegro.clientId) {
        return reply.code(400).send({ error: "Konto Allegro nie jest sparowane" });
      }
      try {
        const pobrano = await pobierzZamowieniaKupujacego(login);
        logEvent("zwrot_zamowienia_kupujacego", kto().name, null,
          { pobrano, dlugosc: login.length }, kto().id, db());
        return { pobrano };
      } catch (e) {
        /* Zdanie z adaptera mówi, co naprawić — token, uprawnienie, przerwę.
           Lista z naszej bazy stoi obok niezależnie, więc odmowa Allegro nie
           zabiera operatorowi tego, co już wiemy. */
        return reply.code(502).send({ error: (e as Error).message });
      }
    });

  /* ── PRZYJĘCIE PACZKI NIEODEBRANEJ ──────────────────────────
     Nie pyta o nic, przyjmuje zamówienie wskazane w wyniku szukania.
     Uzasadnienie i bramki stoją przy `przyjmijNieodebrana`.

     Numer listu idzie tylko wtedy, gdy panel ma go ze skanu, który chybił —
     to jest numer z naklejki tego kartonu. Następny skan tej samej naklejki
     otworzy już ten zwrot, zamiast drugi raz odsyłać do szukania klienta.

     Wiązania idą od razu, jak po dociągnięciu: kartoteki i paragon po numerze
     zamówienia. Bez tego zwrot czekałby na takt z pustymi kartotekami. */
  app.post<{ Body: { orderId?: string; waybill?: string | null } }>(
    "/api/obsluga/zwroty/przyjmij-nieodebrana", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        const wynik = przyjmijNieodebrana(db(), {
          orderId: String(req.body?.orderId ?? ""),
          waybill: req.body?.waybill ? String(req.body.waybill) : null,
        }, kto());
        powiazZaleglosci(db());
        return wynik;
      } catch (e) { return konflikt(reply, e); }
    });
}
