package pl.wertis.kolektor.core.net

import java.net.ConnectException
import java.net.SocketTimeoutException
import java.util.concurrent.CancellationException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ZdanieBleduTest {
    @Test
    fun `zdanie serwera wygrywa`() {
        assertEquals("Karton zamknięty", zdanieBledu(ApiError(409, "Karton zamknięty"), "Błąd zapisu"))
    }

    @Test
    fun `wyjatek sieci nie pokazuje angielskiej tresci systemu`() {
        assertEquals(BRAK_POLACZENIA, zdanieBledu(ConnectException("Failed to connect to /192.168.1.5"), "Błąd zapisu"))
        assertEquals(BRAK_POLACZENIA, zdanieBledu(SocketTimeoutException("timeout"), "Błąd zapisu"))
    }

    @Test
    fun `nieznany wyjatek daje zdanie ekranu`() {
        assertEquals("Błąd zapisu", zdanieBledu(IllegalStateException("Unexpected JSON token"), "Błąd zapisu"))
    }

    @Test
    fun `anulowanie leci dalej, bo wyjscie z ekranu to nie blad`() {
        assertThrows(CancellationException::class.java) { zdanieBledu(CancellationException("left"), "Błąd zapisu") }
    }
}
