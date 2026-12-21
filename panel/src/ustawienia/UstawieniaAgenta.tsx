import React, { useEffect, useMemo, useState } from "react";
import {
  useUstawieniaAgenta, useUsunLekcje, useZapiszUstawieniaAgenta,
  type TrybAgenta, type UstawieniaAgenta as Dane, type ZnacznikLekcji,
} from "../api/agent";
import type { Kategoria } from "../api/typy";
import { NAZWA_KATEGORII } from "../skrzynka/statusy";
import { Blad, Pole, Przycisk, czas, kiedy } from "../ui";
import { KartaWgladu, NaglowekKolumny } from "../ui/wglad";

/* ── Ustawienia agenta ───────────────────────────────────────────────────────
   Makieta zatwierdzona przez właściciela: obsługa idzie „agent pierwszy,
   człowiek drugi", więc człowiek potrzebuje jednego miejsca, w którym widać,
   komu oddał którą kategorię, gdzie agent się zatrzymuje i czego się nauczył.

   ZAPIS JEDNYM PRZYCISKIEM, NIE PRZY KAŻDYM KLIKNIĘCIU. Każdy zapis to klucz
   w `wertis.env`, próba startu i restart serwera. Przełącznik, który
   restartuje serwer po każdym kliknięciu, uczyłby bać się go dotykać.
   Zmiany zbierają się na ekranie, a „Zapisz” wysyła je razem.

   PATRZY BIURO, ZMIENIA ADMINISTRATOR. Tryby tłumaczą agentowi, czemu
   automat zrobił to, co zrobił, więc widzi je każdy w biurze. Lekcje usuwa
   biuro, bo to jego własne uwagi.

   OTWARCIE NICZEGO NIE ZAPISUJE — sam odczyt `GET /api/obsluga/agent`. */

const TRYBY: Array<{ t: TrybAgenta; etykieta: string }> = [
  { t: "ty", etykieta: "Ty" }, { t: "cien", etykieta: "Cień" }, { t: "sam", etykieta: "Sam" },
];

const ZNACZNIK: Record<ZnacznikLekcji, string> = {
  okazja: "Pominął okazję do sprzedaży.", fakty: "Błąd w faktach.", ton: "Zły ton.",
};

/** Próg podpowiedzi „Sam”: tyle ocenionych odpowiedzi i taka zgodność. */
const SAM_OD_OCENIONYCH = 50;
const SAM_OD_ZGODNOSCI = 0.9;
// Jedno zdanie pod tabelą zamiast powtórki w każdym wierszu: przy dziewięciu
// zablokowanych kategoriach powtórka zasłaniała to, co w tabeli ważne.
const NIE_SAM = "„Sam” da się włączyć tylko tam, gdzie ktoś przejrzał w kodzie, co agent wysyła.";

interface Szkic {
  tryby: Record<string, TrybAgenta>;
  naGodzine: string;
  uznanie: string;
  sufit: string;
  wada: string;
  proponuj: boolean;
  potrzebne: boolean;
  wskazowki: string;
}

const zDanych = (d: Dane): Szkic => ({
  tryby: Object.fromEntries(d.kategorie.map((k) => [k.kategoria, k.tryb])),
  naGodzine: String(d.naGodzine),
  uznanie: String(d.werdykt.uznanieDoZl),
  sufit: String(d.werdykt.sufitZl),
  wada: String(d.werdykt.znanaWadaUznanych),
  proponuj: d.styl.proponujTowar,
  potrzebne: d.styl.potrzebne,
  wskazowki: d.styl.wskazowki,
});

/**
 * Szkic ekranu jako klucze pliku. „Sam” idzie do `PRZEPLYW_NA_ZYWO`, „Ty” do
 * `AGENT_TRYBY`, a „Cień” nie zapisuje się nigdzie, bo jest domyślny.
 * Pusta lista to `null`, czyli powrót do wartości domyślnej.
 */
export function kluczeZeSzkicu(s: Szkic): Record<string, string | null> {
  const z = (t: TrybAgenta) => Object.keys(s.tryby).filter((k) => s.tryby[k] === t).sort();
  const lista = (l: string[]) => (l.length ? l.join(",") : null);
  return {
    PRZEPLYW_NA_ZYWO: lista(z("sam")),
    AGENT_TRYBY: lista(z("ty").map((k) => `${k}=ty`)),
    PRZEPLYW_NA_ZYWO_NA_GODZINE: s.naGodzine.trim(),
    WERDYKT_UZNANIE_DO_ZL: s.uznanie.trim().replace(",", "."),
    WERDYKT_SUFIT_ZL: s.sufit.trim().replace(",", "."),
    WERDYKT_ZNANA_WADA_UZNANYCH: s.wada.trim(),
    AGENT_PROPONUJ_TOWAR: s.proponuj ? "1" : "0",
    AGENT_POTRZEBNE: s.potrzebne ? "1" : "0",
    AGENT_WSKAZOWKI: s.wskazowki.replace(/\s+/g, " ").trim() || null,
  };
}

/** Tylko klucze, które różnią się od stanu z serwera. */
export function zmianyKluczy(dane: Dane, s: Szkic): Array<{ klucz: string; wartosc: string | null }> {
  const przed = kluczeZeSzkicu(zDanych(dane));
  return Object.entries(kluczeZeSzkicu(s))
    .filter(([k, v]) => v !== przed[k])
    .map(([klucz, wartosc]) => ({ klucz, wartosc }));
}

const nazwa = (k: string | null) => (k ? NAZWA_KATEGORII[k as Kategoria] ?? k : "Bez kategorii");

export function UstawieniaAgenta({ admin }: { admin: boolean }) {
  const q = useUstawieniaAgenta();
  const zapis = useZapiszUstawieniaAgenta();
  const usun = useUsunLekcje();
  const [s, setS] = useState<Szkic | null>(null);
  const [wynik, setWynik] = useState("");

  useEffect(() => { if (q.data) setS(zDanych(q.data)); }, [q.data]);
  const zmiany = useMemo(() => (q.data && s ? zmianyKluczy(q.data, s) : []), [q.data, s]);

  if (q.error) return <Blad>{(q.error as Error).message}</Blad>;
  if (!q.data || !s) return <p className="text-sm text-slate-600">Wczytuję ustawienia agenta…</p>;
  const d = q.data;
  const ustaw = (z: Partial<Szkic>) => { setS({ ...s, ...z }); setWynik(""); };
  const zapisz = () => zapis.mutate(zmiany, {
    onSuccess: (r) => setWynik(r.restart === "sam"
      ? "Zapisane. Serwer wstaje ponownie z nowymi ustawieniami — ekran odświeży się za chwilę."
      : "Zapisane w pliku. Zadziała po restarcie usług wertis-api i wertis-worker."),
  });

  return <div className="space-y-4">
    <KartaWgladu id="karta-agent-tryby" tytul="Kto odpowiada"
      opis={<>Ty: agent tylko podsuwa szkic. Cień: agent zapisuje, co by zrobił, a Ty zatwierdzasz.
        Sam: agent wysyła sam, a Ty sprawdzasz próbkę.</>}>
      <div className="-m-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-slate-600">
            {["Kategoria", "Tryb", "Zgodność", "Ocenione"].map((n) => <NaglowekKolumny key={n} n={n} />)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {d.kategorie.map((k) => {
              const zg = k.ocenionych ? k.zgodnych / k.ocenionych : null;
              return <tr key={k.kategoria}>
                <td className="px-4 py-2">
                  <div className="font-semibold">{nazwa(k.kategoria)}</div>
                </td>
                <td className="px-4 py-2">
                  <div role="radiogroup" aria-label={`Kto odpowiada: ${nazwa(k.kategoria)}`}
                    className="inline-flex overflow-hidden rounded border border-slate-300">
                    {TRYBY.map(({ t, etykieta }) => {
                      const wybrany = s.tryby[k.kategoria] === t;
                      const zablokowany = !admin || (t === "sam" && !k.samMozliwe);
                      return <button key={t} type="button" role="radio" aria-checked={wybrany}
                        disabled={zablokowany}
                        title={t === "sam" && !k.samMozliwe ? NIE_SAM : undefined}
                        onClick={() => ustaw({ tryby: { ...s.tryby, [k.kategoria]: t } })}
                        className={`min-h-9 min-w-14 border-l border-slate-300 px-3 text-xs font-semibold first:border-l-0 ${
                          wybrany ? "bg-wertis-ink text-white"
                            : "bg-white text-slate-800 hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-600"}`}>
                        {etykieta}</button>;
                    })}
                  </div>
                </td>
                <td className={`px-4 py-2 tabular-nums ${zg !== null && zg < 0.8 ? "font-semibold text-ranga-zle" : ""}`}>
                  {zg === null ? "—" : `${Math.round(zg * 100)}%`}</td>
                <td className="px-4 py-2 tabular-nums text-slate-700">{k.ocenionych}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-8 text-sm text-slate-600">
        {NIE_SAM} „Sam” proponujemy przy co najmniej {SAM_OD_OCENIONYCH} ocenionych odpowiedziach ze zgodnością
        {" "}{Math.round(SAM_OD_ZGODNOSCI * 100)}%.</p>
    </KartaWgladu>

    <KartaWgladu id="karta-agent-granice" tytul="Granice"
      opis="Zawsze człowiek: odmowa reklamacji i sprawa, w której klient pisze o sądzie, urzędzie albo prawniku.
        Werdykt reklamacji automat dziś tylko proponuje.">
      <div className="grid gap-3 sm:grid-cols-2">
        <Liczba etykieta="Najwięcej wysłanych samodzielnie na godzinę" wartosc={s.naGodzine} admin={admin}
          onZmien={(v) => ustaw({ naGodzine: v })} />
        <Liczba etykieta="Reklamacja: automat proponuje uznanie do kwoty" jednostka="zł" wartosc={s.uznanie}
          admin={admin} onZmien={(v) => ustaw({ uznanie: v })} />
        <Liczba etykieta="Reklamacja: nigdy powyżej" jednostka="zł" wartosc={s.sufit} admin={admin}
          onZmien={(v) => ustaw({ sufit: v })} />
        <Liczba etykieta="Znana wada po tylu uznanych reklamacjach" wartosc={s.wada} admin={admin}
          onZmien={(v) => ustaw({ wada: v })} />
      </div>
    </KartaWgladu>

    <KartaWgladu id="karta-agent-styl" tytul="Sprzedaż i styl">
      <div className="space-y-3 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={s.proponuj} disabled={!admin}
            onChange={(e) => ustaw({ proponuj: e.target.checked })} />
          Proponuj pasujący towar z naszej oferty, gdy jest okazja</label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={s.potrzebne} disabled={!admin}
            onChange={(e) => ustaw({ potrzebne: e.target.checked })} />
          Pisz, czego brakuje do pewnej odpowiedzi</label>
        <label className="block">
          <span className="font-semibold">Wskazówki dla agenta</span>
          <span className="text-slate-600"> (stoją w każdym szkicu)</span>
          <textarea className="field mt-1 min-h-20 w-full" maxLength={d.sufitWskazowek} disabled={!admin}
            placeholder="Piszemy krótko i konkretnie. Zwracamy się przez „Państwo”."
            value={s.wskazowki} onChange={(e) => ustaw({ wskazowki: e.target.value })} />
          <span className="text-xs text-slate-600">{s.wskazowki.length} z {d.sufitWskazowek} znaków</span>
        </label>
      </div>
    </KartaWgladu>

    {admin
      ? <div className="flex flex-wrap items-center gap-3">
          <Przycisk wariant="glowny" disabled={!zmiany.length || zapis.isPending} onClick={zapisz}>
            {zmiany.length ? `Zapisz zmiany (${zmiany.length})` : "Bez zmian"}</Przycisk>
          {zmiany.length > 0 && !zapis.isPending
            && <Przycisk onClick={() => { setS(zDanych(d)); setWynik(""); }}>Cofnij zmiany</Przycisk>}
          {zapis.isPending && <span className="text-sm text-slate-600">Sprawdzam, czy serwer wstanie z tymi ustawieniami…</span>}
          {wynik && <span role="status" className="text-sm text-ranga-ok">{wynik}</span>}
          <Blad>{(zapis.error as Error | null)?.message}</Blad>
        </div>
      : <p className="text-sm text-slate-600">Tryby, granice i styl zmienia administrator.</p>}

    <KartaWgladu id="karta-agent-lekcje" tytul="Czego agent się nauczył"
      opis="Wasze oceny szkiców. Pięć najnowszych z kategorii idzie do każdego nowego szkicu przez 90 dni."
      pusta={d.lekcje.length ? null : "Nikt jeszcze nie ocenił szkicu. Ocenę dodaje się pod szkicem w skrzynce."}>
      <ul aria-label="Lekcje agenta" className="-m-4 divide-y divide-slate-100">
        {d.lekcje.map((l) => <li key={l.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-600">{nazwa(l.kategoria)}</div>
            <p>{l.tagi.map((t) => ZNACZNIK[t]).join(" ")} {l.komentarz}</p>
            <div className="text-xs text-slate-600" title={czas(l.at)}>{l.przez} · {kiedy(l.at)}</div>
          </div>
          <Przycisk className="!px-2.5 !py-1 !text-xs" disabled={usun.isPending}
            onClick={() => usun.mutate(l.id)}>Usuń</Przycisk>
        </li>)}
      </ul>
      <Blad>{(usun.error as Error | null)?.message}</Blad>
    </KartaWgladu>
  </div>;
}

function Liczba({ etykieta, jednostka, wartosc, admin, onZmien }: {
  etykieta: string; jednostka?: string; wartosc: string; admin: boolean; onZmien: (v: string) => void;
}) {
  return <label className="block text-sm">
    <span>{etykieta}</span>
    <span className="mt-1 flex items-center gap-2">
      <Pole className="w-28" inputMode="decimal" value={wartosc} disabled={!admin}
        onChange={(e) => onZmien(e.target.value)} />
      {jednostka && <span className="text-slate-600">{jednostka}</span>}
    </span>
  </label>;
}
