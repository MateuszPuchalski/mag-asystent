import type { FastifyInstance, FastifyReply } from "fastify";
import { autorOperacji, sesjaZadania } from "../context.js";
import { ROLE_BIUROWE } from "../services/users.js";
import { cofnijLiczenie, zapiszLiczenie } from "../services/liczenie-zapis.js";
import { listaDoLiczenia, towarDoLiczenia } from "../services/liczenie.js";
import {
  listaRegalu, pokrycieRegalow, przyOkazji, towaryPolki,
} from "../services/liczenie-regal.js";
import { postepLiczenia } from "../services/liczenie-postep.js";
import { przywrocUsunietyAdres, usunieteAdresy } from "../services/liczenie-adresy.js";
import { rozliczRoznice, rozniceLiczenia, zlecPrzeliczenie } from "../services/liczenie-roznice.js";

/* Liczenie cykliczne. Liczy hala i biuro (kierownik też bywa przy półce),
   więc lista i zapis nie bramkują roli. Rozstrzyga wyłącznie biuro. */
const blad = (reply: FastifyReply, e: unknown) => reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
const odmowa = (reply: FastifyReply) => reply.code(403).send({ error: "Różnice z liczenia rozstrzyga biuro" });

export async function liczenieRoutes(app: FastifyInstance) {
  /* Nowy kolektor liczy regałami i tej listy nie woła. Trasa zostaje, bo
     kolektory w hali biorą wydanie osobno i stary APK pyta o nią dalej. */
  app.get<{ Querystring: { limit?: string } }>("/api/liczenie/lista", async (req) => {
    const s = sesjaZadania()!;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    return { pozycje: listaDoLiczenia({ limit: Number.isFinite(limit) ? limit : undefined, userId: s.user.userId }) };
  });

  app.get<{ Params: { kod: string } }>("/api/liczenie/regal/:kod", async (req, reply) => {
    /* Fastify dekoduje parametr ścieżki sam; drugie dekodowanie psułoby kod z „%”. */
    try { return listaRegalu(req.params.kod); } catch (e) { return blad(reply, e); }
  });

  /* Co już policzone, dla każdej roli: lista nie niesie sztuk ani stanów. */
  app.get("/api/liczenie/postep", async () => postepLiczenia());

  /* Liczenie od skanu towaru, bez etykiety regału. Kolektor zna towar ze
     skanu, a tu bierze adresy do obejścia, bez stanu. */
  app.get<{ Params: { twId: string } }>("/api/liczenie/towar/:twId", async (req, reply) => {
    const s = sesjaZadania()!;
    try { return towarDoLiczenia(Number(req.params.twId), s.user.userId); } catch (e) { return blad(reply, e); }
  });

  app.get<{ Querystring: { twId?: string; lokalizacja?: string } }>("/api/liczenie/przy-okazji", async (req) => {
    const s = sesjaZadania()!;
    return przyOkazji(Number(req.query.twId), req.query.lokalizacja ?? null, s.user.userId);
  });

  /* Autor z chwili LICZENIA, nie wysyłki: wynik z bufora bez Wi-Fi bywa
     wysłany już przez kolejną osobę na tym kolektorze (`autorOperacji`). */
  app.post<{ Body: { twId?: number; ilosc?: number; zadanieId?: number | null; lokalizacja?: string | null; liczonoAt?: string | null } }>("/api/liczenie", async (req, reply) => {
    const s = sesjaZadania()!;
    const a = autorOperacji(req);
    try {
      return zapiszLiczenie({ twId: Number(req.body?.twId), ilosc: req.body?.ilosc as number, zadanieId: req.body?.zadanieId ?? null,
        lokalizacja: req.body?.lokalizacja ?? null, liczonoAt: req.body?.liczonoAt ?? null },
        { id: a.ref ?? s.user.userId, name: a.nazwa });
    } catch (e) { return blad(reply, e); }
  });

  /* Cofnięcie tylko z tej samej sesji, bez bufora: kto cofa, stoi przy
     półce teraz, więc autorem jest zalogowany człowiek. */
  app.post<{ Body: { twId?: number; lokalizacja?: string | null } }>("/api/liczenie/cofnij", async (req, reply) => {
    const s = sesjaZadania()!;
    try {
      return cofnijLiczenie({ twId: Number(req.body?.twId), lokalizacja: req.body?.lokalizacja ?? null },
        { id: s.user.userId, name: s.user.name });
    } catch (e) { return blad(reply, e); }
  });

  app.get("/api/liczenie/usuniete-adresy", async (_req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    return { adresy: usunieteAdresy() };
  });

  app.post<{ Params: { czescId: string } }>("/api/liczenie/usuniete-adresy/:czescId/przywroc", async (req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    try { return przywrocUsunietyAdres(Number(req.params.czescId), { id: s.user.userId, name: s.user.name }); }
    catch (e) { return blad(reply, e); }
  });

  app.get("/api/liczenie/regaly", async (_req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    return { regaly: pokrycieRegalow() };
  });

  /* Półka z mapy regałów. Stan Subiekta w odpowiedzi, więc tylko biuro:
     kolektor liczy na ślepo. */
  app.get<{ Params: { kod: string } }>("/api/liczenie/polka/:kod", async (req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    try { return towaryPolki(req.params.kod); } catch (e) { return blad(reply, e); }
  });

  app.get("/api/liczenie/roznice", async (_req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    return rozniceLiczenia();
  });

  app.post<{ Params: { id: string }; Body: { uwaga?: string } }>("/api/liczenie/:id/rozlicz", async (req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    try {
      rozliczRoznice(Number(req.params.id), req.body?.uwaga ?? "", { id: s.user.userId, name: s.user.name });
      return { ok: true };
    } catch (e) { return blad(reply, e); }
  });

  app.post<{ Params: { id: string } }>("/api/liczenie/:id/przelicz", async (req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    try {
      return { zadanie: zlecPrzeliczenie(Number(req.params.id), { id: s.user.userId, name: s.user.name }) };
    } catch (e) { return blad(reply, e); }
  });
}
