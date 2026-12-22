import { config } from "../config.js";

/* ── Baza PIM: numery OEM, parametry i dopasowania do maszyn ────────────────
   CAŁY kontakt z PIM-em żyje w tym pliku. Czytamy wyłącznie `/api/v1`, bo
   tylko tam PIM obiecuje, że pole nie zniknie i nie zmieni nazwy. Adresy
   jego ekranów zmieniają się razem z ekranami.

   TYLKO ODCZYT. PIM ma własne przyjmowanie faktów z dowodem i własnych ludzi
   od sprawdzania. Asystent, który by tam pisał, obszedłby jedno i drugie.
   Konto zakłada `konto_ai.py` w PIM-ie i samo też nie ma prawa zapisu.

   PLIKU `pim.db` NIE OTWIERAMY, choć stoi na tej samej maszynie. Reguła „czy
   część pasuje” składa się tam z kilku dróg (lista maszyny, silnik, zamiennik,
   mocowanie) i zmienia się migracjami. API oddaje gotową odpowiedź.

   `null` znaczy „PIM nie zna tego towaru”, wyjątek „nie dało się zapytać”.
   Zlane w jedno zamieniłyby padnięty PIM w ciche „nic nie wiemy”.          */

export interface PimProdukt { id: number; sku: string; name: string; active: boolean }

export interface PimNumer {
  manufacturer: string; number: string; is_original: boolean;
  /** Wypełnione: numer części w środku zestawu, nie samego towaru. */
  kit_part: string | null;
  confidence: string | null;
}

export interface PimParametr {
  label: string; unit: string | null;
  value_num: number | null; value_text: string | null;
  confidence: string | null;
}

export interface PimKarta extends PimProdukt {
  category: string | null;
  interchange_skus: string[];
  oem_numbers: PimNumer[];
  attributes: PimParametr[];
}

export interface PimPasowanie {
  sku: string; product_active: boolean;
  machine: string | null;
  outcome: "fits" | "fits_if" | "no";
  condition: string | null;
  confidence: string | null;
  flagged: boolean;
  conflict: string | null;
  /** Reguła PIM-a „można powiedzieć klientowi”; to samo pokazuje sklep. */
  safe_to_show: boolean;
  /** Nazwa maszyny jest niejednoznaczna i trzeba numeru z tabliczki. */
  needs_identifier: boolean;
}

export interface PimMaszyna { id: number; label: string; machine_type: string }

/** Odczyt PIM-a. Wstrzykiwany, żeby testy szkicu nie potrzebowały serwera. */
export interface ZrodloPim {
  karta(symbol: string): Promise<PimKarta | null>;
  pasowania(produktId: number): Promise<PimPasowanie[]>;
  maszyny(zapytanie: string): Promise<{ maszyny: PimMaszyna[]; razem: number }>;
  czesciMaszyny(maszynaId: number): Promise<PimPasowanie[]>;
}

/**
 * Zdanie o niedziałającym PIM-ie, czytane przez `/api/health`. Bez niego
 * szkice byłyby po prostu uboższe i nikt nie skojarzyłby tego z zamkniętym
 * oknem PIM-a.
 */
export let brakDostepuDoPim: string | null = null;

/* Bezpiecznik jak przy usłudze tła: PIM bywa zamknięty na noc, a szkice
   układa też takt. Bez przerwy każdy z nich czekałby na limit czasu. */
const BLEDOW_DO_ODCIECIA = 3;
const PRZERWA_MS = 5 * 60_000;
let bledowZRzedu = 0;
let odciecieDo = 0;
let token: Promise<string> | null = null;

/** Komplet trzech ustawień. Połowa znaczy „wyłączone”, a start o tym mówi. */
export function pimWlaczony(): boolean {
  return Boolean(config.pim.url && config.pim.userId && config.pim.pin);
}

function odnotujBlad(powod: string): Error {
  bledowZRzedu++;
  brakDostepuDoPim = `Nie da się czytać bazy PIM (${powod}). Szkice powstają bez niej. `
    + `Sprawdź, czy PIM działa pod ${config.pim.url}: DEPLOY.md, „Baza PIM”.`;
  if (bledowZRzedu >= BLEDOW_DO_ODCIECIA) odciecieDo = Date.now() + PRZERWA_MS;
  return new Error(brakDostepuDoPim);
}

async function zadanie(sciezka: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(new URL(sciezka, config.pim.url), {
      ...init, signal: AbortSignal.timeout(config.pim.timeoutMs),
    });
  } catch (e) {
    throw odnotujBlad((e as Error).name === "TimeoutError" ? "brak odpowiedzi na czas" : "brak połączenia");
  }
}

async function json<T>(odp: Response): Promise<T> {
  try {
    return (await odp.json()) as T;
  } catch {
    throw odnotujBlad("odpowiedź nie jest JSON-em");
  }
}

async function zaloguj(): Promise<string> {
  const odp = await zadanie("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user_id: Number(config.pim.userId), pin: config.pim.pin }),
  });
  if (odp.status === 401) throw odnotujBlad("PIM odrzucił PIM_USER_ID albo PIM_PIN");
  if (!odp.ok) throw odnotujBlad(`logowanie odpowiedziało ${odp.status}`);
  const t = (await json<{ token?: unknown }>(odp)).token;
  if (typeof t !== "string" || !t) throw odnotujBlad("logowanie nie oddało tokenu");
  return t;
}

/* Trzymamy obietnicę, nie napis, żeby dwa pytania naraz logowały się raz.
   Nieudane logowanie nie zostaje w pamięci. */
function wezToken(): Promise<string> {
  if (!token) {
    const p = zaloguj();
    token = p;
    p.catch(() => { if (token === p) token = null; });
  }
  return token;
}

/** GET pod `/api/v1`. 404 to `null`: PIM odpowiedział, że tego nie ma. */
async function czytaj<T>(sciezka: string): Promise<T | null> {
  if (Date.now() < odciecieDo) throw new Error(brakDostepuDoPim ?? "PIM chwilowo pominięty po serii błędów");
  for (let proba = 0; ; proba++) {
    const uzyty = wezToken();
    const odp = await zadanie(`/api/v1${sciezka}`, { headers: { authorization: `Bearer ${await uzyty}` } });
    /* Token żyje 30 dni, a zmiana klucza w PIM-ie unieważnia go wcześniej. */
    if (odp.status === 401 && proba === 0) {
      if (token === uzyty) token = null;
      continue;
    }
    if (odp.status !== 404 && !odp.ok) throw odnotujBlad(`PIM odpowiedział ${odp.status}`);
    const wynik = odp.status === 404 ? null : await json<T>(odp);
    bledowZRzedu = 0;
    brakDostepuDoPim = null;
    return wynik;
  }
}

export const pimHttp: ZrodloPim = {
  async karta(symbol) {
    /* `sku` w PIM-ie to symbol z Subiekta, zapisany tam nocną synchronizacją. */
    const lista = await czytaj<{ items: PimProdukt[] }>(`/products?limit=1&sku=${encodeURIComponent(symbol)}`);
    const p = lista?.items[0];
    return p ? czytaj<PimKarta>(`/products/${p.id}`) : null;
  },
  async pasowania(produktId) {
    return (await czytaj<PimPasowanie[]>(`/products/${produktId}/fits`)) ?? [];
  },
  async maszyny(zapytanie) {
    const s = await czytaj<{ items: PimMaszyna[]; total: number }>(
      `/machines?limit=50&q=${encodeURIComponent(zapytanie)}`);
    return { maszyny: s?.items ?? [], razem: s?.total ?? 0 };
  },
  async czesciMaszyny(maszynaId) {
    return (await czytaj<PimPasowanie[]>(`/machines/${maszynaId}/parts`)) ?? [];
  },
};

/** Wyłącznie dla testów: kasuje token i bezpiecznik między przypadkami. */
export function zresetujPim(): void {
  bledowZRzedu = 0;
  odciecieDo = 0;
  token = null;
  brakDostepuDoPim = null;
}
