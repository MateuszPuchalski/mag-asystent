---
rodzaj: minor
tytul: zero na regale usuwa adres towaru
---

**Zero przy regale usuwa ten adres z lokalizacji towaru.** Gdy magazynier
liczy regał i zapisze zero, serwer kolejkuje usunięcie tego regału z pola
lokalizacji w Subiekcie. Inne adresy towaru zostają.

COFNIJ i przeliczenie tego regału z liczbą większą od zera odwołują
usunięcie. Czekające zadanie znika, a wykonane wraca dopisaniem adresu.
Usunięcie nie rusza adresu, który już czeka na inną zmianę.
Ślad zostaje w historii towaru jako zmiana lokalizacji ze źródłem „liczenie”.
