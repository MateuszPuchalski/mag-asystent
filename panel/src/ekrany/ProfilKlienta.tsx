import React from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useProfilKlienta } from "../api/spoiwo";
import { Pusto, Karta } from "../ui";
import { UserRound } from "lucide-react";
import { Naglowek } from "../profil/Naglowek";
import { Sygnaly } from "../profil/Sygnaly";
import { KartaSprawy } from "../profil/KartaSprawy";
import { Otwarte, PomylkiKlienta } from "../profil/Kolejki";
import { Zamowienia } from "../profil/Zamowienia";
import { Notatka } from "../profil/Notatka";
import { WidokHistorii } from "../skrzynka/Klient";

/* ── PROFIL KLIENTA ──────────────────────────────────────────────────────────
   Wszystko, co związane z klientem, w jednym widoku. Prowadzi tu szukanie
   i każda historia.

   KOLEJNOŚĆ TO KOLEJNOŚĆ PYTAŃ agenta, który otwiera profil przed odpowiedzią:
   „czy coś się pali" (sygnały), „co jest otwarte", „co kupił", „kim jest"
   (notatka, cała oś). Liczby w nagłówku odpowiadają na „jak duży to
   klient" jednym spojrzeniem.

   EKRAN JEST ODCZYTEM, poza notatką, sprawą klienta (S6) i notatką do
   Sellasist — każdy zapis idzie wyłącznie na kliknięcie, otwarcie nie mutuje
   niczego. Sprawy z kolejek załatwia się na ich ekranach; tu każdy wiersz do
   nich prowadzi.
   Sprawa klienta mieszka TUTAJ, bo jej kluczem jest login, a login ma
   dokładnie jeden ekran. */

export function ProfilKlienta() {
  const { login = "" } = useParams();
  const p = useProfilKlienta(login);
  const nawiguj = useNavigate();

  if (p.isLoading) return <Pusto waga="lista">Wczytuję profil…</Pusto>;
  if (p.error || !p.data) {
    return <Karta className="p-4"><Pusto waga="lista" ikona={UserRound}>
      {(p.error as Error | null)?.message ?? "Nie znamy klienta o takim loginie."}</Pusto></Karta>;
  }
  const d = p.data;

  /* Własny scroller — rama panelu nie przewija za ekrany. */
  return <div className="space-y-4 lg:h-full lg:overflow-y-auto">
    <Naglowek d={d} />
    {d.sygnaly.length > 0 && <Sygnaly d={d} />}
    {/* Pod sygnałami, nad kolejkami: odpowiada na „co ja z tym klientem
        robię", czyli pytanie, z którym prowadzący otwiera profil.
        KLUCZ PO LOGINIE: przejście z profilu A na zapamiętany profil B nie
        odmontowuje karty, a z nią zostawały jej stan i pasek „Cofnij".
        Cofnięcie z karty A wysłało wtedy wersję A pod adres B. */}
    <KartaSprawy key={d.login.toLowerCase()} d={d} />
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-4">
        <Otwarte d={d} />
        {d.pomylki && d.pomylki.length > 0 && <PomylkiKlienta pomylki={d.pomylki} />}
        <Zamowienia d={d} />
      </div>
      <div className="space-y-4">
        {/* Ten sam klucz z tego samego powodu: szkic notatki A nie ma prawa
            przejść na klienta B. */}
        <Notatka key={d.login.toLowerCase()} login={d.login} notatka={d.notatka} />
        {/* Oś w tym samym widoku co zakładka KLIENT i szuflada —
            klienta czyta się tak samo, skądkolwiek się przyszło. */}
        <Karta className="p-0">
          <WidokHistorii historia={{ login: d.login, wpisy: d.os }}
            bezProfilu onOtworzRozmowe={(r) => nawiguj(`/obsluga/skrzynka/${r}`)} />
        </Karta>
      </div>
    </div>
  </div>;
}
