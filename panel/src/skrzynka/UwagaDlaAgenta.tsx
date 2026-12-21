import React from "react";
import { Przycisk } from "../ui";
import { Zwijka } from "./Zwijka";
import { useUwagaDlaAgenta, type ZnacznikUwagi } from "../api/copilot";

/* ── UWAGA DLA AGENTA ────────────────────────────────────────────────────────
   Obsługa idzie „agent pierwszy, człowiek drugi”: człowiek sprawdza szkic
   i mówi agentowi, CO było nie tak. Serwer podaje te uwagi kolejnym szkicom
   tej samej kategorii jako lekcję. Właściciel chciał wprost znacznika
   pominiętej okazji do sprzedaży: odpowiedź poprawna, która nie proponuje
   pasującego towaru, zostawia pieniądze na stole.

   Cichy odnośnik w rzędzie źródeł i dopytania, nie stały blok. Uwaga jest
   wyjątkiem, nie krokiem każdej odpowiedzi, więc nie zabiera miejsca szkicowi
   (dekalog, punkt 2). Zapis to jawne kliknięcie, nigdy skutek otwarcia. */

const ZNACZNIKI: Array<{ z: ZnacznikUwagi; etykieta: string }> = [
  { z: "okazja", etykieta: "Pominął okazję do sprzedaży" },
  { z: "fakty", etykieta: "Błąd w faktach" },
  { z: "ton", etykieta: "Zły ton" },
];

const SUFIT = 300;

export function UwagaDlaAgenta({ rozmowaId }: { rozmowaId: number }) {
  const [tagi, setTagi] = React.useState<ZnacznikUwagi[]>([]);
  const [komentarz, setKomentarz] = React.useState("");
  const zapis = useUwagaDlaAgenta();
  const pusta = tagi.length === 0 && komentarz.trim() === "";
  const przelacz = (z: ZnacznikUwagi) =>
    setTagi((t) => (t.includes(z) ? t.filter((x) => x !== z) : [...t, z]));
  const zapisz = () => zapis.mutate({ rozmowaId, tagi, komentarz: komentarz.trim() }, {
    onSuccess: () => { setTagi([]); setKomentarz(""); },
  });
  return <Zwijka cicha tytul="Ocena dla agenta"
    podpis={zapis.isSuccess && pusta ? "zapisana" : undefined}>
    <div className="flex flex-col gap-2 p-2">
      <p className="text-xs text-slate-600">Oceń szkic. Kolejne szkice w tej kategorii dostaną tę uwagę.</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Co było nie tak">
        {ZNACZNIKI.map(({ z, etykieta }) =>
          <Przycisk key={z} type="button" aria-pressed={tagi.includes(z)} onClick={() => przelacz(z)}
            /* Wciśnięty znacznik obrysem, nie bursztynem: bursztyn znaczy akcję i ostrzeżenie. */
            className={tagi.includes(z) ? "border-slate-800 ring-2 ring-slate-800" : ""}>
            {etykieta}</Przycisk>)}
      </div>
      {/* ZWYKŁE POLE, ZAWSZE WIDOCZNE. Właściciel: „zwykłe pole tekstowe, które
          człowiek może wpisać dla agenta”. Sam komentarz bez znacznika też
          jest uwagą, bo nie każdy błąd mieści się w trzech przyciskach. */}
      <label className="text-xs text-slate-600" htmlFor={`uwaga-${rozmowaId}`}>Komentarz dla agenta</label>
      <textarea id={`uwaga-${rozmowaId}`} rows={3} maxLength={SUFIT} value={komentarz}
        onChange={(e) => setKomentarz(e.target.value)}
        placeholder={tagi.includes("okazja") ? "Co powinien był zaproponować? np. filtr powietrza do tego silnika"
          : "Co było dobrze albo źle i jak ma odpowiadać następnym razem"}
        className="field resize-y text-sm" />
      <div className="flex items-center gap-3">
        <Przycisk type="button" wariant="glowny" disabled={pusta || zapis.isPending} onClick={zapisz}>
          {zapis.isPending ? "Zapisuję…" : "Zapisz uwagę"}</Przycisk>
        {zapis.isError && <span role="alert" className="text-xs text-red-700">{zapis.error.message}</span>}
        {zapis.isSuccess && pusta && <span role="status" className="text-xs text-slate-700">Zapisane. Agent dostanie ją przy kolejnych szkicach.</span>}
      </div>
    </div>
  </Zwijka>;
}
