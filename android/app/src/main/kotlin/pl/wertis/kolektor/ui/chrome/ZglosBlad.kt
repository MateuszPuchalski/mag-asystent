package pl.wertis.kolektor.ui.chrome

import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.net.zdanieBledu

/**
 * Nieudana czynność: błąd SŁYCHAĆ i widać, zawsze razem.
 *
 * Jedno miejsce, bo sam toast znika po niecałych trzech sekundach, a człowiek
 * z kartonem patrzy wtedy na półkę. Czynność odrzucona po cichu wygląda dla
 * niego jak zapisana. Pilnuje tego `tools/ergonomia_check.py`.
 *
 * Wyjście z ekranu w trakcie żądania nie piszczy — patrz `zdanieBledu`.
 */
fun AppGraph.zglosBlad(e: Exception, zapas: String) {
    val zdanie = zdanieBledu(e, zapas)
    feedback.beep(false)
    effects.toast(zdanie)
}
