---
rodzaj: minor
tytul: przesunięcie towaru na odpad z powodem
---

**Towar na odpad prosto z kolektora.** Karta towaru ma przycisk NA ODPAD.
Podajesz ilość i piszesz, dlaczego towar tam idzie. Bez powodu przesunięcie
nie wyjdzie, a powód widać w kolejce, w historii towaru i w dzienniku.

Przycisk bierze towar z hali. Z innego magazynu odpad wybiera się w arkuszu
przesunięcia. Odłożenie z dostawy na odpad nie idzie, bo uszkodzenie zgłasza
się dostawcy przyciskiem PROBLEM. Starsza wersja kolektora nie ma pola na
powód, więc serwer odmówi jej przesunięcia na odpad.

**[wymaga działania]** Przycisk pojawi się dopiero po wpisaniu `MAG_ID_ODP`
(numer magazynu odpadu z Subiekta) do `wertis.env` i restarcie serwera. Ten sam
wpis włącza koszyk odpadu przy zwrotach z oceną „utylizacja".
