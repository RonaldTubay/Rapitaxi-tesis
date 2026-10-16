<?php

namespace App\Support;

use App\Models\Traspaso;
use App\Models\Vehiculo;
use Illuminate\Support\Collection;

/**
 * La linea de tiempo de a quien pertenecio un cupo.
 *
 * Un cupo pasa de mano en mano y el historial tiene que leerse como una cadena:
 * ordenados por fecha, quien RECIBE en un eslabon es quien ENTREGA en el
 * siguiente, y el ultimo en recibir es el dueño actual de la unidad.
 *
 *   (nadie) -> Tito  |  Tito -> Alvaro  |  Alvaro -> Angel     unidad: Angel
 *
 * Mientras los traspasos solo se podian añadir al final, la cadena se mantenia
 * sola: el controlador tomaba el dueño actual como cedente. Al permitir cargar
 * cesiones viejas se puede insertar en el medio, y entonces un eslabon mal
 * digitado parte la cadena sin que nada lo note:
 *
 *   (nadie) -> Tito  |  Alvaro -> Angel        <- quien le dio el cupo a Alvaro?
 *
 * Esta clase es la que no deja que eso se guarde. Vive aparte del controlador
 * porque la necesitan el alta historica, la edicion y el borrado: las tres
 * tienen que comprobar como queda la cadena DESPUES del cambio, no antes.
 */
class CadenaDeTraspasos
{
    /**
     * Los problemas de la cadena que resultaria de aplicar un cambio.
     *
     * Devuelve mensajes listos para el usuario; vacio significa que la cadena
     * es coherente. Se trabaja sobre la coleccion ya modificada en memoria, sin
     * tocar la base: asi la validacion corre antes de escribir nada.
     *
     * @param  Collection<int, Traspaso>  $traspasos
     * @return array<int, string>
     */
    public static function problemas(Collection $traspasos, Vehiculo $vehiculo): array
    {
        $ordenados = self::ordenar($traspasos);

        if ($ordenados->isEmpty()) {
            return [];
        }

        $problemas = [];
        $anterior = null;

        foreach ($ordenados as $traspaso) {
            $entrega = $traspaso->socio_anterior_id;
            $recibe = $traspaso->socio_nuevo_id;

            if ($entrega !== null && $entrega === $recibe) {
                $problemas[] = self::fecha($traspaso)
                    . ': el mismo socio aparece entregando y recibiendo la unidad.';
            }

            if ($anterior === null) {
                // El primer eslabon es el origen del cupo. Puede venir de nadie
                // (la unidad se registro a nombre de su primer dueño) o de
                // alguien anterior al archivo, pero no hay con que contrastarlo.
                $anterior = $traspaso;
                continue;
            }

            if ($entrega !== $anterior->socio_nuevo_id) {
                $problemas[] = self::fecha($traspaso)
                    . ': quien entrega la unidad no es quien la recibio en el traspaso anterior ('
                    . self::fecha($anterior) . '). La cadena queda rota.';
            }

            $anterior = $traspaso;
        }

        // El final de la cadena manda sobre la unidad: si el ultimo en recibir
        // no es el dueño registrado, el historial y el vehiculo se contradicen
        // y no hay forma de saber cual de los dos miente.
        $ultimo = $ordenados->last();

        if ($ultimo->socio_nuevo_id !== $vehiculo->socio_id) {
            $problemas[] = 'El ultimo traspaso (' . self::fecha($ultimo)
                . ') deja la unidad en manos de otro socio, pero la unidad figura a nombre de alguien distinto.';
        }

        return $problemas;
    }

    /**
     * La cadena tal como quedaria si se añadiera o reemplazara un eslabon.
     *
     * `$reemplaza` es el id de un traspaso que desaparece del calculo: sirve
     * tanto para editar (sale el viejo, entra el nuevo) como para borrar
     * (pasando `$nuevo` nulo).
     *
     * @param  Collection<int, Traspaso>  $existentes
     * @return Collection<int, Traspaso>
     */
    public static function simular(Collection $existentes, ?Traspaso $nuevo, ?int $reemplaza = null): Collection
    {
        $cadena = $existentes->reject(fn (Traspaso $t) => $reemplaza !== null && $t->id === $reemplaza);

        return $nuevo ? $cadena->concat([$nuevo]) : $cadena->values();
    }

    /**
     * Por fecha, y a igualdad de fecha por id.
     *
     * El desempate importa: al cargar una carpeta entera es normal que dos
     * cesiones compartan fecha porque el acta solo dice el mes, y sin un
     * criterio estable la cadena se leeria distinta en cada consulta.
     *
     * Las filas nuevas todavia no tienen id; van al final de su fecha, que es
     * donde el usuario las esta colocando.
     *
     * @param  Collection<int, Traspaso>  $traspasos
     * @return Collection<int, Traspaso>
     */
    public static function ordenar(Collection $traspasos): Collection
    {
        // Una sola clave compuesta, no un array de closures: sortBy() con array
        // trata cada closure como COMPARADOR ($a, $b) y no como extractor de
        // valor, y el orden sale arbitrario. Las fechas van en Y-m-d, asi que
        // ordenarlas como texto es ordenarlas cronologicamente, y el id va
        // rellenado con ceros para que compare por numero y no por digito.
        return $traspasos
            ->sortBy(fn (Traspaso $t) => sprintf('%s|%020d', self::fecha($t), $t->id ?? PHP_INT_MAX))
            ->values();
    }

    private static function fecha(Traspaso $traspaso): string
    {
        $fecha = $traspaso->fecha_traspaso;

        return is_string($fecha) ? $fecha : $fecha->toDateString();
    }
}
