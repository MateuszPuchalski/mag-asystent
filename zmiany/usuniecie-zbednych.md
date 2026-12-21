---
rodzaj: minor
tytul: mniej w panelu — usunięte funkcje pracy ręcznej, które przejmuje agent
---

**Ekran startowy bez „Moje" i „Wzmianek", za to z „Terminami".** Na górze
stoją sprawy klientów i reklamacje, którym dziś mija albo minął termin,
niezależnie od prowadzącego. Obsługę prowadzi agent, a człowiek zatwierdza,
więc z panelu znikają też obecność przy rozmowie, znak prowadzącego i dialog
przejęcia rozmowy.

**Odpowiedź w cudzej rozmowie przechodzi.** Wysyłka nie odbija się już od
tego, że rozmowę prowadzi ktoś inny. Konflikt świeżości zostaje.

**Bez „Dopytaj Copilota".** Szkic agenta poprawia się w polu albo oceną dla
agenta.

Automat wysyłki na żywo traci dwa warunki pominięcia: „ktoś siedzi przy
rozmowie" i „dopytanie nowsze niż szkic". Pierwszego nikt już nie melduje,
drugiego nie ma. Zapisany szkic człowieka dalej wstrzymuje automat.

Pomiar tarcia zostaje, bo liczy gotowość kategorii do autowysyłki. Tabele
usuniętych funkcji zostają w bazie. Z repo schodzą jednorazowe skrypty
(inwentarz sprzed cięcia obsługi, pomiar identyfikatorów) i makiety
`docs/projekt-widokow/`.
