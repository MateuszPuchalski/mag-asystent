package pl.wertis.kolektor.core.net

import kotlinx.serialization.Serializable

/* ── DTO liczenia cyklicznego — lustro `server/src/services/liczenie.ts` ────
   LICZENIE NA ŚLEPO: żadne z tych pól nie niesie stanu ani oczekiwanej
   liczby. Ich tu nie ma celowo. Pole dopisane „na wszelki wypadek" trafi
   kiedyś na ekran, a magazynier, który widzi „powinno być 12", liczy do
   dwunastu i przestaje.                                                    */

/** Pozycja listy na dziś. */
@Serializable
data class PozycjaDoLiczenia(
    val twId: Long,
    val symbol: String,
    val nazwa: String = "",
    val ean: String? = null,
    val unit: String = "",
    /** Adresy półek rozdzielone spacją; pusty = towar bez adresu. */
    val lokalizacja: String = "",
    /** Ostatnie liczenie; `null` = nie liczony nigdy. */
    val ostatnioAt: String? = null,
    /** Przeliczenie zlecone przez biuro; takie stoją na początku listy. */
    val zadanieId: Long? = null,
)

@Serializable
data class ListaDoLiczenia(val pozycje: List<PozycjaDoLiczenia> = emptyList())

/**
 * Zapis liczenia. `zadanieId` jedzie zawsze, także jako `null`: serwer
 * czyta brak i `null` tak samo, a jedno ciało jest prostsze od dwóch.
 */
@Serializable
data class LiczenieBody(val twId: Long, val ilosc: Double, val zadanieId: Long? = null)

/** Odpowiedź na zapis. Ani stanu, ani różnicy w sztukach — patrz nagłówek. */
@Serializable
data class WynikLiczenia(
    val id: Long,
    val twId: Long,
    val zgodne: Boolean,
    val przelicz: Boolean = false,
)
