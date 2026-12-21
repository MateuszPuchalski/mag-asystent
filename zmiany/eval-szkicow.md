---
rodzaj: patch
tytul: eval szkiców Copilota z sędzią-modelem
---

Zestaw testowy szkiców dostaje ocenę jakości. Sędzia-model (Claude Sonnet 5.5)
ocenia szkic według tych samych znaczników co biuro: fakty, ton i okazja do
sprzedaży. `--kalibracja` liczy zgodność sędziego z ocenami biura na szkicach
już ocenionych. `--sedzia` ocenia nowe szkice, dzieli sprawy na naukę
i sprawdzian i porównuje dwa warianty instrukcji albo modelu. Zestaw puszcza się
ręcznie na serwerze; agent przy kliencie działa bez zmian.
