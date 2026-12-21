import { useRef, useState } from "react";
import { Konflikt } from "../api/klient";
import {
  szukajTowaruDoKosza, useDociagnijPoSkanie, useDolozTowar, usePaczkiKlienta,
  usePrzyjmijNieodebrana, useSkanZwrotu, useSynchronizujZwroty, useZamowieniaZAllegro,
  wygladaNaLogin, type TowarDoKosza, type WynikSkanu,
} from "../api/zwroty";
import { wygladaNaEan } from "./rodzajKodu";

/**
 * Pole szukania i czytnik na ekranie zwrotów.
 *
 * Stan mieszka tutaj, a nie w `Szukanie`, bo fraza zawęża kolejkę, a skan
 * przychodzi także z nasłuchu całego ekranu.
 */
export function useSzukanieZwrotow(otworz: (zwrotId: number) => void) {
  const skan = useSkanZwrotu();
  const dociagnij = useDociagnijPoSkanie();
  const synchronizuj = useSynchronizujZwroty();
  const [bladSync, setBladSync] = useState("");
  const [kod, setKod] = useState("");
  const [fraza, setFraza] = useState("");
  /* Login, o którego PACZKI pytamy — osobno od tego, co operator
     wpisuje, bo pytanie idzie po Enterze i po wyjściu z pola, a nie po każdym
     znaku. Pusty nie pyta wcale. */
  const [loginPaczek, setLoginPaczek] = useState("");
  const paczkiKlienta = usePaczkiKlienta(loginPaczek);
  /* Uchwyt, o który Allegro JUŻ zapytaliśmy. Enter i wyjście
     z pola wołają `onLogin` oba, a drugi strzał do Allegro o ten sam login
     niczego by nie dodał — kosztowałby tylko żądanie. */
  const zAllegro = useZamowieniaZAllegro();
  const przyjmijNieodebrana = usePrzyjmijNieodebrana();
  const pytanyLogin = useRef("");
  const [wynikSkanu, setWynikSkanu] = useState<WynikSkanu | null>(null);
  const [bladSkanu, setBladSkanu] = useState("");

  /* Trafienie otwiera zwrot od razu — po to jest ten skan. Adres jest tu
     źródłem prawdy i sam dociąga kubełek, więc zwrot otwiera się także wtedy,
     gdy stoi w innym kubełku niż oglądany. */
  const przyjmij = (w: WynikSkanu) => {
    setWynikSkanu(w);
    setBladSkanu("");
    if (!w.zwrotId) return;
    /* TRAFIENIE ZDEJMUJE KURSOR Z POLA. Czytnik pisze w pole, gdy ono ma
       kursor, a skróty w polu milkną. Po otwarciu zwrotu następnym ruchem
       jest `P` albo `S`, nie dopisanie znaku. */
    (document.activeElement as HTMLElement | null)?.blur();
    otworz(w.zwrotId);
  };
  const szukaj = (v: string) => {
    setKod(v);
    setFraza(v);
    skan.mutate(v, { onSuccess: przyjmij, onError: (e) => setBladSkanu((e as Error).message) });
  };

  /* ── SKAN: ETYKIETA ALBO TOWAR ───────────────────────────────────────────
     Zakładka cały czas nasłuchuje skanu etykiety zwrotowej i odróżnia ją od
     EAN-u towaru. EAN idzie DO KOSZYKA — tak jak pole „Skanuj towar" przy
     pudle, tylko bez klikania w nie.

     Kształt EAN-u to podejrzenie, rozstrzyga kartoteka. Jedno dokładne
     trafienie idzie do koszyka. Brak trafienia albo odmowa serwera wraca do
     szukania zwrotu, bo cyfrowa etykieta bywa przypadkiem podobna do EAN-u.
     Skan towaru NIE rusza frazy: lista kolejki zostaje taka, jaka była. */
  const dolozTowar = useDolozTowar();
  const [skanTowaru, setSkanTowaru] = useState<{ tekst: string; blad: boolean } | null>(null);
  /* Kod, który przyszedł Z CZYTNIKA. Pole szukania woła tę samą
     drogę Enterem, więc wpisane „kowalski" też chybia i otwiera szukanie
     klienta. Bez tego rozróżnienia przycisk „Przyjmij jako nieodebraną"
     zapisałby nazwisko jako numer listu, a potem wpisane nazwisko otwierałoby
     ten zwrot jak skan naklejki. */
  const kodZCzytnika = useRef("");
  const naSkan = async (v: string) => {
    kodZCzytnika.current = v;
    setSkanTowaru(null);
    if (wygladaNaEan(v)) {
      let towar: TowarDoKosza | null = null;
      try {
        const w = await szukajTowaruDoKosza(v);
        if (w.dokladne && w.towary.length === 1) towar = w.towary[0];
      } catch {
        /* Kartoteka nie odpowiedziała — kod idzie do szukania zwrotu, które
           powie „nie znam", zamiast zgubić skan w ciszy. */
      }
      if (towar) {
        const t = towar;
        dolozTowar.mutate({ twId: t.twId, ilosc: 1, rodzaj: "zwroty" }, {
          onSuccess: (w) => {
            setSkanTowaru({ tekst: `${t.symbol} → koszyk ${w.kod}: ${w.ilosc} szt.`, blad: false });
            /* EAN zeskanowany w polu szukania stoi w nim po podmianie serii.
               Zostawiony filtrowałby kolejkę po kodzie towaru do zera. */
            setFraza((f) => (f === v ? "" : f));
          },
          onError: (e) => setSkanTowaru({ tekst: (e as Error).message, blad: true }),
        });
        return;
      }
    }
    szukaj(v);
  };

  return {
    fraza,
    zmienFraze: (v: string) => { setFraza(v); if (!v) setWynikSkanu(null); },
    /** Zdejmuje sam filtr; wynik ostatniego skanu zostaje. */
    zdejmijFraze: () => setFraza(""),
    wyczysc: () => { setFraza(""); setWynikSkanu(null); },
    naSkan,
    /** Własności `Szukanie`, które nie zależą od kolejki. */
    pola: {
      wynik: wynikSkanu, kod, fraza,
      szuka: skan.isPending, dociaga: dociagnij.isPending, blad: bladSkanu,
      onSzukaj: (v: string) => { kodZCzytnika.current = ""; szukaj(v); },
      onSkan: (v: string) => { void naSkan(v); },
      towar: skanTowaru,
      onDociagnij: (v: string) => dociagnij.mutate(v, {
        onSuccess: przyjmij, onError: (e) => setBladSkanu((e as Error).message) }),
      onWybierz: (x: number) => { setWynikSkanu(null); otworz(x); },
      paczki: loginPaczek ? paczkiKlienta.data?.paczki ?? null : null,
      szukaPaczek: paczkiKlienta.isFetching,
      /* LOGIN IDZIE TEŻ DO ALLEGRO. Lista wyżej czyta naszą
         bazę, a ta nie zna zamówienia paczki nieodebranej — nic do niego nie
         prowadzi. Bez tego biuro szukałoby takiej paczki na stronie Allegro.
         Pobrane zamówienia serwer zapisuje, a mutacja odświeża listę, więc
         wynik pokazuje ta sama lista, w tym samym miejscu. */
      onLogin: (v: string) => {
        setLoginPaczek(v);
        const klucz = v.trim().toLowerCase();
        if (!wygladaNaLogin(v) || pytanyLogin.current === klucz) return;
        pytanyLogin.current = klucz;
        zAllegro.reset();
        zAllegro.mutate(v, {
          /* Odmowa nie zapamiętuje uchwytu: następny Enter ma prawo spytać
             jeszcze raz, bo przerwa Allegro mija, a login zostaje ten sam. */
          onError: () => { pytanyLogin.current = ""; },
        });
      },
      /* PRZYJĘCIE PACZKI NIEODEBRANEJ. Numer z naklejki idzie
         tylko po skanie, który CHYBIŁ — to numer tego kartonu. Trafiony skan
         albo EAN towaru nie mają z tą paczką nic wspólnego, a fraza wpisana
         ręką numerem listu nie jest. Po sukcesie
         otwiera się nowy zwrot, bo następnym ruchem jest ocena pozycji.
         Odmowa „ma już zwrot" niesie jego numer i też go otwiera. */
      onPrzyjmij: (orderId: string) => {
        przyjmijNieodebrana.mutate(
          { orderId, waybill: wynikSkanu?.trafienie === null && kod
              && kod === kodZCzytnika.current ? kod : null },
          {
            onSuccess: (w) => { setWynikSkanu(null); otworz(w.zwrotId); },
            onError: (e) => {
              const juz = e instanceof Konflikt ? Number(e.szczegoly.zwrotId) : NaN;
              if (Number.isInteger(juz) && juz > 0) otworz(juz);
            },
          });
      },
      przyjmuje: przyjmijNieodebrana.isPending
        ? przyjmijNieodebrana.variables?.orderId ?? null : null,
      bladPrzyjecia: przyjmijNieodebrana.error ? (przyjmijNieodebrana.error as Error).message : "",
      pytaAllegro: zAllegro.isPending,
      bladAllegro: zAllegro.error ? (zAllegro.error as Error).message : "",
      synchronizuje: synchronizuj.isPending,
      bladSync,
      onSynchronizuj: () => { setBladSync(""); synchronizuj.mutate(undefined,
        { onError: (e) => setBladSync((e as Error).message) }); },
    },
  };
}
