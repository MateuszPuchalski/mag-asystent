import type { FastifyInstance, FastifyReply } from "fastify";
import { sesjaZadania } from "../context.js";
import {
  listaPrzyjec,
  otworzPrzyjecie,
  oznaczRozlozonePozaAplikacja,
} from "../services/przyjecia.js";
import {
  BladKosza, jestKoszemWirtualnym, koszPoKodzie, odmowaKoszaWirtualnego,
} from "../services/kosz-wspolne.js";
import { cofnijPozycje, cofnijZakonczenie } from "../services/kosz-cofanie.js";
import { koszeDlaKolektora, listaKoszy, szczegolKosza } from "../services/kosze.js";
import {
  odlozPozycje, POTWIERDZENIA, type Potwierdzenie, pominPozycjeKosza, przesunNaKoniec,
  skanTowaruKosza, zakonczKosz,
} from "../services/kosz-rozkladanie.js";
import { pominietePozycje, szukajWKoszach, zalatwPominiecie } from "../services/kosz-wglad.js";
import { ponowMmKosza, usunZMmKosza } from "../services/kosz-mm.js";
import { przeliczKosz } from "../services/kosze-zwrotow.js";
import { db } from "../db/db.js";
import { ROLE_BIUROWE } from "../services/users.js";

/* ── Kosze zwrotowe — trasy ──────────────────────────────────────────────────
   Dwie publiczności jednej tabeli:

     /api/biuro/…  — przypinanie zwrotów i zamykanie koszy; rola biuro|admin,
                     jak reszta zwrotów (pieniądze klienta i dokumenty).
     /api/kosze/…  — praca hali: lista zamkniętych, skan towaru, odkładanie,
                     zakończenie. KAŻDA zalogowana rola, bo rozkłada magazynier
                     — bramka globalna z context.ts i tak wymaga sesji.       */

const ORZEKAJACY = ROLE_BIUROWE;

export async function koszeRoutes(app: FastifyInstance) {
  function odmowaBiuro(): { kod: number; error: string } | null {
    const s = sesjaZadania();
    if (!s) return { kod: 401, error: "Brak sesji — zaloguj się" };
    if (!ORZEKAJACY.includes(s.user.role)) {
      return { kod: 403, error: "Kosze zamyka i przypina biuro" };
    }
    return null;
  }

  const autor = (): string => sesjaZadania()?.user.name ?? "?";

  function zBledem<T>(reply: FastifyReply, fn: () => T): T | FastifyReply {
    try {
      return fn();
    } catch (e) {
      if (e instanceof BladKosza) return reply.code(e.kod).send({ error: e.message });
      throw e;
    }
  }

  // ── Biuro: podgląd koszy ──────────────────────────────────────────────────

  app.get("/api/biuro/kosze", async (_req, reply) => {
    const nie = odmowaBiuro();
    if (nie) return reply.code(nie.kod).send({ error: nie.error });
    return { kosze: listaKoszy() };
  });

  /**
   * Przeliczenie zawartości zamkniętego koszyka ze zwrotów.
   *
   * Zgłoszenie właściciela: „dodałem zestaw, a powinienem rozbić go przed
   * dodaniem do MM". Serwis odmawia, gdy dokument już wyszedł — trasa nie
   * powtarza tej reguły, tylko podaje jej zdanie dalej.
   *
   * BRAMKA BIURA, bo to zmiana treści dokumentu, który za chwilę powstanie.
   */
  app.post<{ Params: { id: string } }>(
    "/api/biuro/kosze/:id/przelicz", async (req, reply) => {
      const nie = odmowaBiuro();
      if (nie) return reply.code(nie.kod).send({ error: nie.error });
      /* Bramka wyżej odmówiła już żądaniu bez sesji — tu sesja JEST. */
      const s = sesjaZadania()!;
      try {
        return przeliczKosz(db(), Number(req.params.id),
          { id: s.user.userId, name: s.user.name });
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /* Ponowienie MM kosza stojących w błędzie. Bramka BIURA, bo to
     drugi zapis do bazy firmy — uzasadnienie i wyjątek przerwanych przy
     `ponowMmKosza`. */
  app.post<{ Params: { id: string }; Body: { sprawdzono?: boolean } }>(
    "/api/biuro/kosze/:id/ponow-mm", async (req, reply) => {
      const nie = odmowaBiuro();
      if (nie) return reply.code(nie.kod).send({ error: nie.error });
      return zBledem(reply, () =>
        ponowMmKosza(db(), Number(req.params.id), autor(), req.body?.sprawdzono === true));
    });

  /* Zdjęcie kartoteki z MM kosza, które nie weszło. Bramka BIURA:
     to zmiana treści dokumentu w bazie firmy. Uzasadnienie przy `usunZMmKosza`. */
  app.post<{ Params: { id: string }; Body: { twId?: number } }>(
    "/api/biuro/kosze/:id/mm-usun", async (req, reply) => {
      const nie = odmowaBiuro();
      if (nie) return reply.code(nie.kod).send({ error: nie.error });
      const twId = Number(req.body?.twId);
      if (!Number.isInteger(twId) || twId <= 0) {
        return reply.code(400).send({ error: "Wskaż kartotekę do zdjęcia z MM." });
      }
      return zBledem(reply, () => usunZMmKosza(db(), Number(req.params.id), twId, autor()));
    });

  /* Pominięte pozycje ze wszystkich koszy — lista pracy biura, nie historia.
     Stoi PRZED `/:id` świadomie: router i tak przedkłada segment stały nad
     parametr, ale czytelnik nie ma obowiązku tego wiedzieć. */
  app.get("/api/biuro/kosze/pominiete", async (_req, reply) => {
    const nie = odmowaBiuro();
    if (nie) return reply.code(nie.kod).send({ error: nie.error });
    return { pominiete: pominietePozycje() };
  });

  /* Zamknięcie sprawy pominięcia — bramka BIURA, bo to decyzja o tym, że
     sprawa jest wyjaśniona, a nie o tym, co leży w koszu. */
  app.post<{ Params: { id: string }; Body: { notatka?: string } }>(
    "/api/biuro/kosze/pominiete/:id/zalatwione",
    async (req, reply) => {
      const nie = odmowaBiuro();
      if (nie) return reply.code(nie.kod).send({ error: nie.error });
      return zBledem(reply, () => {
        zalatwPominiecie(Number(req.params.id), autor(), req.body?.notatka ?? "");
        return { pominiete: pominietePozycje() };
      });
    }
  );

  app.get<{ Querystring: { q?: string } }>("/api/biuro/kosze/szukaj", async (req, reply) => {
    const nie = odmowaBiuro();
    if (nie) return reply.code(nie.kod).send({ error: nie.error });
    return zBledem(reply, () => ({ znalezione: szukajWKoszach(req.query?.q ?? "") }));
  });

  app.get<{ Params: { id: string } }>("/api/biuro/kosze/:id", async (req, reply) => {
    const nie = odmowaBiuro();
    if (nie) return reply.code(nie.kod).send({ error: nie.error });
    return zBledem(reply, () => ({ kosz: szczegolKosza(Number(req.params.id)) }));
  });

  // ── Hala: rozkładanie z kosza na kolektorze ───────────────────────────────

  app.get("/api/kosze", async () => ({ kosze: koszeDlaKolektora() }));

  app.get<{ Params: { id: string } }>("/api/kosze/:id", async (req, reply) =>
    zBledem(reply, () => ({ kosz: szczegolKosza(Number(req.params.id)) }))
  );

  /* Skan ETYKIETY KOSZA — magazynier podchodzi z koszem, nie z listą. Kod
     zamiast id, bo id nie ma na fizycznej etykiecie. */
  app.get<{ Params: { kod: string } }>("/api/kosze/kod/:kod", async (req, reply) => {
    const kosz = koszPoKodzie(decodeURIComponent(req.params.kod));
    /* Etykieta koszyka wirtualnego odsyła do dokumentu MM, zamiast
       otwierać drugi kosz na ten sam towar. */
    if (kosz && jestKoszemWirtualnym(kosz)) {
      return reply.code(404).send({ error: odmowaKoszaWirtualnego(kosz.kod) });
    }
    if (!kosz || kosz.status !== "zamkniety") {
      return reply.code(404).send({ error: "Brak zamkniętego kosza o tym kodzie" });
    }
    return { kosz: szczegolKosza(kosz.id) };
  });

  app.post<{ Params: { id: string }; Body: { code?: string } }>(
    "/api/kosze/:id/skan",
    async (req, reply) => {
      const code = (req.body?.code ?? "").trim();
      if (!code) return reply.code(400).send({ error: "Pusty kod" });
      return zBledem(reply, () => skanTowaruKosza(Number(req.params.id), code));
    }
  );

  /* `potwierdzenie` mówi, CZYM adres został potwierdzony. Starszy
     APK go nie zna i wysyła samo `recznie` — wtedy wyprowadzamy je z tamtej
     flagi, bo do 0.189.0 istniały tylko dwie drogi: skan półki i wpis.

     Wartość spoza trójki to 400, a nie ciche podstawienie „polka": nieznane
     potwierdzenie udające zweryfikowany skan półki zakłamywałoby dziennik
     dokładnie tam, gdzie się do niego zagląda. Kierunek zgodności jest zresztą
     jeden — serwer u klienta rusza `git pull`-em, APK dopiero po nim. */
  app.post<{
    Params: { id: string };
    Body: { lokalizacja?: string; recznie?: boolean; potwierdzenie?: string };
  }>("/api/kosze/pozycje/:id/odloz", async (req, reply) => {
    const podane = req.body?.potwierdzenie;
    const potwierdzenie = podane ?? (req.body?.recznie ? "wpis" : "polka");
    if (!POTWIERDZENIA.includes(potwierdzenie as Potwierdzenie)) {
      return reply.code(400).send({ error: `Nieznane potwierdzenie: ${podane}` });
    }
    return zBledem(reply, () =>
      odlozPozycje(
        Number(req.params.id),
        req.body?.lokalizacja ?? "",
        autor(),
        potwierdzenie as Potwierdzenie
      )
    );
  });

  /* Pominięcie pozycji, której w koszu nie ma. Ta sama bramka co odkładanie —
     to decyzja magazyniera stojącego przy koszu, nie biura. */
  app.post<{ Params: { id: string }; Body: { powod?: string } }>(
    "/api/kosze/pozycje/:id/pomin",
    async (req, reply) =>
      zBledem(reply, () => pominPozycjeKosza(Number(req.params.id), req.body?.powod ?? "", autor()))
  );

  /* Cofanie pomyłek. Bez bramki roli — tak samo jak korekta ilości przy
     dostawie: to poprawianie WŁASNEJ pracy w jej trakcie, a nie orzeczenie.
     Jedna trasa na pozycję, bo magazynier nie ma obowiązku pamiętać, czy
     pomylił się przy odkładaniu, czy przy pomijaniu — serwer to widzi. */
  /* „Wrócę do tego" — regał zastawiony albo towar na dnie kosza. Pozycja
     zjeżdża na koniec listy i nadal czeka; to NIE jest pominięcie. */
  app.post<{ Params: { id: string } }>("/api/kosze/pozycje/:id/pozniej", async (req, reply) =>
    zBledem(reply, () => ({ kosz: przesunNaKoniec(Number(req.params.id), autor()) }))
  );

  app.post<{ Params: { id: string } }>("/api/kosze/pozycje/:id/cofnij", async (req, reply) =>
    zBledem(reply, () => ({ kosz: cofnijPozycje(Number(req.params.id), autor()) }))
  );

  app.post<{ Params: { id: string } }>("/api/kosze/:id/cofnij-zakonczenie", async (req, reply) =>
    zBledem(reply, () => ({ kosz: cofnijZakonczenie(Number(req.params.id), autor()) }))
  );

  app.post<{ Params: { id: string } }>("/api/kosze/:id/zakoncz", async (req, reply) =>
    zBledem(reply, () => ({ kosz: zakonczKosz(Number(req.params.id), autor()) }))
  );

  // ── Przyjęcia na regał zwrotów (kosze z dokumentu MM) ─────────────────────

  app.get("/api/przyjecia", async () => ({ przyjecia: listaPrzyjec() }));

  /* Otwarcie kosza NUMEREM Z KARTKI — magazynier podchodzi z koszem i czyta
     to, co ktoś napisał długopisem. Numer, nie id: id nie ma na kartce. */
  app.post<{ Body: { numer?: string } }>("/api/przyjecia/otworz", async (req, reply) =>
    zBledem(reply, () => ({ kosz: otworzPrzyjecie(req.body?.numer ?? "", autor()) }))
  );

  /* „Już rozłożony" — tylko admin. To jedyny sposób zdjęcia z listy pracy,
     której aplikacja nie widziała (dokumenty sprzed wdrożenia), więc nie ma
     prawa być dostępny przy każdym kolektorze. */
  app.post<{ Params: { dokId: string } }>(
    "/api/przyjecia/:dokId/poza-aplikacja",
    async (req, reply) => {
      const s = sesjaZadania();
      if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
      if (s.user.role !== "admin") {
        return reply.code(403).send({ error: "Zdjęcie przyjęcia z listy wykonuje admin" });
      }
      return zBledem(reply, () => {
        oznaczRozlozonePozaAplikacja(Number(req.params.dokId), autor());
        return { przyjecia: listaPrzyjec() };
      });
    }
  );
}
