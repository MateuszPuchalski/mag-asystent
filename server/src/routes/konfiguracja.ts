import type { FastifyInstance } from "fastify";
import { envFile } from "../config.js";
import { sesjaZadania } from "../context.js";
import { stanKonfiguracji } from "../services/konfiguracja.js";
import { autoryzuj, potwierdzHaslo } from "../services/auth.js";
import {
  BladZlecenia, sprawdzWydania, stanAktualizacji, zlecAktualizacje,
} from "../services/aktualizacja-serwera.js";
import { decyzjaTeraz, ustawieniaAuto } from "../services/aktualizacja-auto.js";
import { WERSJA } from "../wersja.js";
import { logEvent } from "../services/events.js";
import { BladZmiany, zmienKlucz, zmienKlucze } from "../services/konfiguracja-zapis.js";
import { zaplanujRestart } from "../services/restart.js";

/* ── Konfiguracja serwera w panelu ─────────────────────────────────
   Sam odczyt. Bramka: wyłącznie admin, bo lista pokazuje adres bazy firmy,
   login SQL i konta, z którymi rozmawia serwer. Biuro nie ma tu nic do
   zrobienia, a lista celów wystawiona szerzej niż trzeba jest ryzykiem bez
   korzyści — ten sam argument, co przy liście kont (DEPLOY §5a).

   BEZ `autoryzuj()`, choć to operacja admina. `autoryzuj` zapisuje wpis
   `privileged` do dziennika, a to jest zapis przy samym patrzeniu — reguła
   zero zapisu przy otwarciu ekranu obowiązuje także karty ustawień. */

/* Stan z decyzją automatu: panel pokazuje to samo zdanie, którym
   kieruje się takt. `decyzjaTeraz` nie pobiera niczego i niczego nie zleca. */
function zAutomatem() {
  const u = ustawieniaAuto();
  return { ...stanAktualizacji(), auto: { tryb: u.tryb, okno: u.okno, dojrzaloscGodz: u.dojrzaloscGodz,
    kanarek: u.kanarek || null, ...decyzjaTeraz() } };
}

export async function konfiguracjaRoutes(app: FastifyInstance) {
  app.get("/api/biuro/konfiguracja", async (_req, reply) => {
    const s = sesjaZadania();
    if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
    if (s.user.role !== "admin") {
      return reply.code(403).send({ error: "Konfigurację serwera ogląda administrator" });
    }
    return stanKonfiguracji(envFile);
  });

  /* ── Zmiana jednego klucza ────────────────────────────────────
     Jeden klucz na żądanie, nie formularz całości. Każda zmiana przechodzi
     osobno przez próbę startu i zostawia osobny wpis w dzienniku, więc
     „kto przestawił próg skrzynki" ma jedną odpowiedź, a nie paczkę.

     Po zapisie serwer kończy się sam i NSSM podnosi go z nowym plikiem;
     worker robi to samo po wpisie `konfiguracja_zmieniona`. Poza usługą
     restart zostaje człowiekowi i odpowiedź mówi to wprost. */
  app.post<{ Body: { klucz?: string; wartosc?: string | null } }>(
    "/api/biuro/konfiguracja",
    async (req, reply) => {
      const s = sesjaZadania();
      if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
      const a = autoryzuj(s.user, "konfiguracja_serwera");
      if (!a.ok) return reply.code(403).send({ error: a.powod });

      const klucz = req.body?.klucz ?? "";
      const wartosc = req.body?.wartosc;
      if (wartosc !== null && typeof wartosc !== "string") {
        return reply.code(400).send({ error: "Podaj wartość albo null, żeby wrócić do domyślnej." });
      }
      try {
        const w = await zmienKlucz(envFile, klucz, wartosc);
        logEvent("konfiguracja_zmieniona", s.user.name, null, w);
        return { ok: true, klucz, restart: zaplanujRestart() };
      } catch (e) {
        if (e instanceof BladZmiany) return reply.code(e.kod).send({ error: e.message });
        throw e;
      }
    },
  );

  /* ── Kilka kluczy naraz ───────────────────────────────────────
     Dla ekranu „Agent": tryby, progi i styl zapisuje się razem, bo każdy
     zapis to restart. Te same sprawdzenia co przy jednym kluczu, jedna próba
     startu na całość i wpis w dzienniku na każdy klucz. */
  app.post<{ Body: { zmiany?: Array<{ klucz?: unknown; wartosc?: unknown }> } }>(
    "/api/biuro/konfiguracja/zbiorczo",
    async (req, reply) => {
      const s = sesjaZadania();
      if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
      const a = autoryzuj(s.user, "konfiguracja_serwera");
      if (!a.ok) return reply.code(403).send({ error: a.powod });

      const surowe = Array.isArray(req.body?.zmiany) ? req.body.zmiany : [];
      if (surowe.some((z) => typeof z?.klucz !== "string"
        || (z.wartosc !== null && typeof z.wartosc !== "string"))) {
        return reply.code(400).send({ error: "Każda zmiana to klucz i wartość albo null." });
      }
      const zmiany = surowe as Array<{ klucz: string; wartosc: string | null }>;
      try {
        const wyniki = await zmienKlucze(envFile, zmiany);
        for (const w of wyniki) logEvent("konfiguracja_zmieniona", s.user.name, null, w);
        return { ok: true, klucze: wyniki.map((w) => w.klucz), restart: zaplanujRestart() };
      } catch (e) {
        if (e instanceof BladZmiany) return reply.code(e.kod).send({ error: e.message });
        throw e;
      }
    },
  );

  /* ── Aktualizacja serwera ─────────────────────────────────────
     Odczyt jak przy konfiguracji: sam admin, bez `autoryzuj`, bo patrzenie
     nie zostawia śladu. Lista wydań pochodzi z pamięci, którą odświeża takt
     w `main()` albo przycisk „Sprawdź teraz" — samo otwarcie karty nie
     wychodzi do sieci. */
  const tylkoAdmin = () => {
    const s = sesjaZadania();
    if (!s) return { kod: 401, error: "Brak sesji — zaloguj się" };
    if (s.user.role !== "admin") return { kod: 403, error: "Aktualizacją serwera zajmuje się administrator" };
    return null;
  };

  app.get("/api/biuro/aktualizacja", async (_req, reply) => {
    const o = tylkoAdmin();
    if (o) return reply.code(o.kod).send({ error: o.error });
    return zAutomatem();
  });

  /* Bez ciała — reguła klienta HTTP z CLAUDE.md. Zapisu w bazie nie ma, więc
     bez `autoryzuj`; zapytanie idzie do GitHuba, nie do danych firmy. */
  app.post("/api/biuro/aktualizacja/sprawdz", async (_req, reply) => {
    const o = tylkoAdmin();
    if (o) return reply.code(o.kod).send({ error: o.error });
    await sprawdzWydania();
    return zAutomatem();
  });

  /* Zlecenie: rola, ślad `privileged`, ponowne hasło — w tej kolejności.
     Hasło po roli, bo biuro i hala nie mają tu czego zgadywać. */
  app.post<{ Body: { wersja?: string; haslo?: string } }>("/api/biuro/aktualizacja", async (req, reply) => {
    const s = sesjaZadania();
    if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
    const a = autoryzuj(s.user, "aktualizacja_serwera");
    if (!a.ok) return reply.code(403).send({ error: a.powod });
    if (!potwierdzHaslo(s.user, req.body?.haslo ?? "")) {
      return reply.code(403).send({ error: "Błędne hasło. Po pięciu próbach formularz odpoczywa minutę." });
    }
    const wersja = req.body?.wersja ?? "";
    try {
      await zlecAktualizacje(wersja, s.user.name);
    } catch (e) {
      if (e instanceof BladZlecenia) return reply.code(e.kod).send({ error: e.message });
      throw e;
    }
    logEvent("aktualizacja_zlecona", s.user.name, null, { z: WERSJA, na: wersja });
    return { ok: true, wersja };
  });
}
