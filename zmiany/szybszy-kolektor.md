---
rodzaj: minor
tytul: kolektor szybciej pokazuje zdjęcia i długie listy
---

**Zdjęcia towarów i loga dostawców na kolektorze pokazują się od razu.** Obraz
zapisany w kolektorze nie czeka już na pobranie innych ani na odpowiedź serwera.
Świeżość potwierdza się w tle. Nowsze zdjęcie zobaczysz przy następnym wejściu.

**Lista dostaw i zawartość regału otwierają się lżej.** Kolektor rysuje tylko
wiersze widoczne na ekranie i tylko o ich zdjęcia pyta.

Zdjęcia i loga mają jedną wspólną pamięć (`core/product/PamiecObrazow.kt`)
z testami. Spis obrazów zapisuje się poza wątkiem rysującym, raz na serię.
