import React, { useState } from "react";
import { usePokrycieRegalow, usePrzywrocAdres, useUsunieteAdresy, type PokrycieRegalu, type UsunietyAdres } from "../api/stan";
import { Blad, Przycisk, czas, dataLokalna } from "../ui";
import { Tabela, Td } from "../ui/wglad";

/* ── Adresy zdjęte zerem ────────────────────────────────────────────────
   Zero przy regale usuwa ten adres z lokalizacji towaru od razu (decyzja
   właściciela). Biuro widzi tu skutki zer z dwóch tygodni i odwołuje
   pomyłkę jednym przyciskiem, zamiast szukać jej po kartach towarów. */

const NAZWA_STATUSU: Record<string, string> = {
  pending: "czeka na Subiekta",
  processing: "idzie do Subiekta",
  done: "usunięty w Subiekcie",
  error: "błąd zapisu, ponów w kolejce",
};

function Przywroc({ a }: { a: UsunietyAdres }) {
  const przywroc = usePrzywrocAdres();
  const [blad, setBlad] = useState("");
  return <div className="space-y-1">
    <Przycisk className="!px-2.5 !py-1 !text-xs" disabled={przywroc.isPending}
      onClick={() => { setBlad(""); przywroc.mutate(a.czescId, { onError: (e) => setBlad(e.message) }); }}>
      Przywróć adres</Przycisk>
    <Blad>{blad}</Blad>
  </div>;
}

export function UsunieteAdresy() {
  const q = useUsunieteAdresy();
  return <section aria-labelledby="usuniete-adresy" className="mt-6">
    <h3 id="usuniete-adresy" className="font-bold">Adresy zdjęte zerem przy liczeniu</h3>
    <p className="mb-2 text-sm text-slate-600">
      Ostatnie dwa tygodnie. Przywrócenie dopisuje regał z powrotem do lokalizacji towaru.
    </p>
    <Blad>{q.error?.message}</Blad>
    {q.data && <Tabela naglowki={["Towar", "Regał", "Kto i kiedy", "W Subiekcie", { ukryty: "Działania" }]}
      pusto="Żadne zero nie zdjęło adresu.">
      {q.data.adresy.map((a) => <tr key={a.czescId}>
        <Td><div className="font-semibold">{a.symbol}</div><div className="text-xs text-slate-600">{a.nazwa}</div></Td>
        <Td className="whitespace-nowrap font-semibold">{a.lokalizacja}</Td>
        <Td className="text-slate-600"><div>{a.przez}</div><div className="whitespace-nowrap text-xs">{czas(a.at)}</div></Td>
        <Td className={a.status === "error" ? "text-ranga-zle" : "text-slate-600"}>{NAZWA_STATUSU[a.status] ?? a.status}</Td>
        <Td><Przywroc a={a} /></Td>
      </tr>)}
    </Tabela>}
  </section>;
}

/* ── Pokrycie cyklu po regałach ─────────────────────────────────────────
   Hala liczy regałami, więc dziura w cyklu to regał, którego dawno nikt
   nie dotknął. Grupa mówi wiek słowem, barwa tylko go wzmacnia. Progi:
   rok to połowa cyklu dwóch lat, a 30 dni to okno tempa z karty wyżej. */

export type WiekRegalu = "nigdy" | "ponad_rok" | "w_roku" | "swiezy";

export function wiekRegalu(r: PokrycieRegalu, teraz = Date.now()): WiekRegalu {
  if (!r.ostatnio) return "nigdy";
  const dni = (teraz - Date.parse(r.ostatnio)) / 86_400_000;
  if (dni > 365) return "ponad_rok";
  return dni > 30 ? "w_roku" : "swiezy";
}

const WYGLAD: Record<WiekRegalu, { nazwa: string; klasa: string }> = {
  nigdy: { nazwa: "Nigdy nie liczone", klasa: "border-ranga-zle text-ranga-zle" },
  ponad_rok: { nazwa: "Liczone ponad rok temu", klasa: "border-ranga-uwaga text-ranga-uwaga" },
  w_roku: { nazwa: "Liczone w ostatnim roku", klasa: "border-slate-300 text-slate-700" },
  swiezy: { nazwa: "Liczone w ostatnich 30 dniach", klasa: "border-ranga-ok text-ranga-ok" },
};
const KOLEJNOSC: WiekRegalu[] = ["nigdy", "ponad_rok", "w_roku", "swiezy"];

export function PokrycieRegalow() {
  const q = usePokrycieRegalow();
  const regaly = q.data?.regaly ?? [];
  const grupy = KOLEJNOSC.map((w) => ({ w, lista: regaly.filter((r) => wiekRegalu(r) === w) }));
  return <section aria-labelledby="pokrycie-regalow" className="mt-6">
    <h3 id="pokrycie-regalow" className="font-bold">Regały w cyklu</h3>
    <p className="mb-2 text-sm text-slate-600">
      Kiedy hala ostatnio liczyła każdy regał z kartoteki. Najpierw te, których nie liczono nigdy albo dawno.
    </p>
    <Blad>{q.error?.message}</Blad>
    {q.data && (regaly.length === 0
      ? <p className="text-sm text-slate-600">Kartoteka nie zna jeszcze żadnego regału.</p>
      : <div className="space-y-3">
        {grupy.filter((g) => g.lista.length > 0).map((g) => <div key={g.w}>
          <h4 className="mb-1 text-sm font-semibold">{WYGLAD[g.w].nazwa}: {g.lista.length}</h4>
          <ul className="flex flex-wrap gap-1.5" aria-label={WYGLAD[g.w].nazwa}>
            {g.lista.map((r) => <li key={r.kod} title={r.ostatnio ? `liczony ${dataLokalna(r.ostatnio)}` : "nigdy nie liczony"}
              className={`rounded border px-1.5 py-0.5 text-xs font-semibold tabular-nums ${WYGLAD[g.w].klasa}`}>{r.kod}</li>)}
          </ul>
        </div>)}
      </div>)}
  </section>;
}
