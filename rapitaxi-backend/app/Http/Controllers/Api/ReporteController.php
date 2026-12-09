<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Support\Facades\DB;
use App\Models\Aportacion;
use App\Support\Calendario;
use Carbon\Carbon;

class ReporteController extends Controller
{
    public function cuadroMaestro()
    {
        try {
            $hoy = Calendario::hoy();
            $mesActual = $hoy->month;
            $anioActual = $hoy->year;

            // El traspaso vigente de cada unidad: con que resolucion llego a manos
            // de su dueño actual. Es lo que la compañia necesita citar cuando el
            // acta tiene que acreditar quien es el accionista de un cupo.
            //
            // Se toma el de fecha mas alta, desempatando por id: al digitalizar
            // una carpeta es normal que dos cesiones compartan fecha porque el
            // acta solo dice el mes.
            $ultimoTraspaso = DB::table('traspasos as t1')
                ->select('t1.vehiculo_id', 't1.numero_resolucion', 't1.fecha_traspaso')
                ->whereRaw('t1.id = (
                    select t2.id from traspasos t2
                    where t2.vehiculo_id = t1.vehiculo_id
                    order by t2.fecha_traspaso desc, t2.id desc
                    limit 1
                )');
            $ultimoTraspasoCupo = DB::table('traspasos as t1')
                ->select('t1.cupo_id', 't1.numero_resolucion', 't1.fecha_traspaso')
                ->whereNotNull('t1.cupo_id')
                ->whereRaw('t1.id = (
                    select t2.id from traspasos t2
                    where t2.cupo_id = t1.cupo_id
                    order by t2.fecha_traspaso desc, t2.id desc
                    limit 1
                )');

            $revisiones = DB::table('revisiones')
                ->select('vehiculo_id')
                ->selectRaw('MAX(fecha_revision) as ultima_fecha')
                ->where('estado', 'Aprobada')
                ->groupBy('vehiculo_id');

            // DB::table no aplica SoftDeletes: excluir pagos eliminados evita
            // imprimir "Al dia" para una aportacion anulada.
            $aportaciones = DB::table((new Aportacion)->getTable())
                ->select('socio_id')
                ->selectRaw('COUNT(*) as pagos_mes')
                ->whereNull('deleted_at')
                ->where('mes_pagado', $mesActual)
                ->where('anio_pagado', $anioActual)
                ->where('estado', 'Aprobado')
                ->groupBy('socio_id');

            $reporte = DB::table('socios as s')
                ->leftJoin('cupos as c', 's.id', '=', 'c.socio_id')
                ->leftJoin('vehiculos as v', function ($join) {
                    $join->whereNull('v.deleted_at')->where(function ($q) {
                        $q->on('v.cupo_id', '=', 'c.id')
                            ->orOn(function ($legacy) {
                                $legacy->on('v.socio_id', '=', 's.id')
                                    ->whereNull('c.id')->whereNull('v.cupo_id');
                            });
                    });
                })
                ->leftJoinSub($revisiones, 'r', 'v.id', '=', 'r.vehiculo_id')
                ->leftJoinSub($aportaciones, 'a', 's.id', '=', 'a.socio_id')
                ->leftJoinSub($ultimoTraspaso, 'tr', 'v.id', '=', 'tr.vehiculo_id')
                ->leftJoinSub($ultimoTraspasoCupo, 'tc', 'c.id', '=', 'tc.cupo_id')
                // Esta consulta es SQL crudo (no Eloquent), asi que el borrado
                // suave no se aplica solo: hay que excluirlo a mano.
                ->whereNull('s.deleted_at')
                ->select(
                    DB::raw('COALESCE(c.numero, v.numero_vehiculo) as numero_vehiculo'),
                    'v.placa',
                    'v.ramv',
                    DB::raw('CASE WHEN c.id IS NOT NULL AND v.id IS NULL THEN 1 ELSE 0 END as sin_vehiculo'),
                    's.nombre as accionista',
                    'v.anio_fabricacion as anio_model',
                    'r.ultima_fecha as fecha_ult_revision',
                    DB::raw('COALESCE(tc.numero_resolucion, tr.numero_resolucion) as resolucion_traspaso'),
                    DB::raw('COALESCE(tc.fecha_traspaso, tr.fecha_traspaso) as fecha_traspaso'),
                    's.observaciones',
                    // Corrección específica para motor PostgreSQL
                    DB::raw("CASE WHEN COALESCE(a.pagos_mes, 0) > 0 THEN 'Al día' ELSE 'En mora' END as estado_aportacion")
                )
                ->orderBy('numero_vehiculo', 'asc')
                ->get();

            return response()->json($reporte, 200);

        } catch (\Exception $e) {
            report($e);
            return response()->json([
                'message' => 'No se pudo generar el cuadro maestro. Revisa que las tablas y migraciones esten actualizadas.',
            ], 500);
        }
    }
}
