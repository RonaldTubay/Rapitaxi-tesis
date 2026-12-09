<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Cupo;
use App\Models\Expediente;
use App\Models\Traspaso;
use App\Models\Vehiculo;
use App\Support\Calendario;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class CupoController extends Controller
{
    public function index(Request $request)
    {
        $query = Cupo::with(['socio:id,nombre,cedula', 'vehiculo:id,cupo_id,placa,ramv,marca,anio_fabricacion']);
        if ($request->filled('search')) {
            $busqueda = '%' . mb_strtolower($request->search) . '%';
            $query->where(fn ($q) => $q->whereRaw('LOWER(numero) LIKE ?', [$busqueda])
                ->orWhereHas('socio', fn ($s) => $s->whereRaw('LOWER(nombre) LIKE ?', [$busqueda])));
        }

        if ($request->boolean('select')) {
            return response()->json($query->orderBy('numero')->get());
        }

        return response()->json($query->orderBy('numero')->paginate(min(100, max(1, $request->integer('per_page', 25)))));
    }

    public function store(Request $request)
    {
        $datos = $request->validate([
            'numero' => ['required', 'regex:/^[0-9]{3}-[0-9]{2}$/', Rule::unique('cupos', 'numero')],
            'socio_id' => ['required', Rule::exists('socios', 'id')->whereNull('deleted_at')
                ->where(fn ($q) => $q->where('historico', false))],
            'fecha_asignacion' => ['nullable', 'date', 'before_or_equal:' . Calendario::hoyString()],
        ]);

        $cupo = DB::transaction(function () use ($request, $datos) {
            $cupo = Cupo::create($datos);
            Traspaso::create([
                'cupo_id' => $cupo->id,
                'socio_anterior_id' => null,
                'socio_nuevo_id' => $cupo->socio_id,
                'fecha_traspaso' => $datos['fecha_asignacion'] ?? Calendario::hoyString(),
                'es_historico' => true,
                'observaciones' => 'Asignación inicial al registrar el cupo.',
                'registrado_por' => $request->user()->id,
            ]);
            return $cupo;
        });

        return response()->json(['message' => 'Cupo registrado.', 'cupo' => $cupo->load(['socio', 'vehiculo'])], 201);
    }

    public function historial(Cupo $cupo)
    {
        return response()->json([
            'cupo' => $cupo->load(['socio:id,nombre,cedula', 'vehiculo:id,cupo_id,placa,ramv']),
            'traspasos' => $cupo->traspasos()->with(['socioAnterior:id,nombre', 'socioNuevo:id,nombre'])
                ->orderByDesc('fecha_traspaso')->orderByDesc('id')->get(),
        ]);
    }

    public function traspasar(Request $request, Cupo $cupo)
    {
        $ultimo = $cupo->traspasos()->orderByDesc('fecha_traspaso')->orderByDesc('id')->first();
        $datos = $request->validate([
            'socio_nuevo_id' => ['required', Rule::exists('socios', 'id')->whereNull('deleted_at')
                ->where(fn ($q) => $q->where('historico', false)), Rule::notIn([$cupo->socio_id])],
            'fecha_traspaso' => ['required', 'date', 'before_or_equal:' . Calendario::hoyString(),
                ...($ultimo ? ['after_or_equal:' . $ultimo->fecha_traspaso->toDateString()] : [])],
            'numero_resolucion' => 'nullable|string|max:60',
            'expediente_id' => ['nullable', Rule::exists('expedientes', 'id')],
            'sin_acta' => 'sometimes|boolean',
            'observaciones' => 'nullable|string|max:500',
        ]);

        if ($request->boolean('sin_acta')) {
            if (! empty($datos['expediente_id']) || empty($datos['observaciones'])) {
                return response()->json(['message' => 'Si no hay acta, explica por qué falta y no adjuntes otra.'], 422);
            }
        } elseif (empty($datos['expediente_id'])) {
            return response()->json(['message' => 'Selecciona un acta de cesión o explica por qué no está digitalizada.'], 422);
        }

        if (! empty($datos['expediente_id'])) {
            $acta = Expediente::find($datos['expediente_id']);
            if (! $acta || ! in_array($acta->tipo_expediente, ['cambio_socio', 'cesion'], true)
                || ! in_array((int) $acta->socio_id, [(int) $cupo->socio_id, (int) $datos['socio_nuevo_id']], true)) {
                return response()->json(['message' => 'El acta debe pertenecer a quien entrega o recibe el cupo.'], 422);
            }
        }

        $titularAnterior = $cupo->socio_id;
        $traspaso = DB::transaction(function () use ($request, $cupo, $datos, $titularAnterior) {
            $cupo = Cupo::whereKey($cupo->id)->lockForUpdate()->firstOrFail();
            if ($cupo->socio_id !== $titularAnterior) {
                abort(409, 'El titular del cupo cambió. Recarga la página.');
            }
            if ($cupo->socio_id == $datos['socio_nuevo_id']) {
                abort(409, 'El cupo ya pertenece a ese socio.');
            }
            $ultimoActual = $cupo->traspasos()->orderByDesc('fecha_traspaso')->orderByDesc('id')->first();
            if ($ultimoActual && $datos['fecha_traspaso'] < $ultimoActual->fecha_traspaso->toDateString()) {
                abort(409, 'Ya existe un traspaso posterior. Recarga la página.');
            }
            $vehiculo = Vehiculo::where('cupo_id', $cupo->id)->first();
            $traspaso = Traspaso::create([
                'cupo_id' => $cupo->id,
                'vehiculo_id' => $vehiculo?->id,
                'socio_anterior_id' => $cupo->socio_id,
                'socio_nuevo_id' => $datos['socio_nuevo_id'],
                'fecha_traspaso' => $datos['fecha_traspaso'],
                'numero_resolucion' => $datos['numero_resolucion'] ?? null,
                'observaciones' => $datos['observaciones'] ?? null,
                'expediente_id' => $datos['expediente_id'] ?? null,
                'registrado_por' => $request->user()->id,
            ]);
            $cupo->update(['socio_id' => $datos['socio_nuevo_id']]);
            $vehiculo?->update(['socio_id' => $datos['socio_nuevo_id']]);
            return $traspaso;
        });

        return response()->json(['message' => 'Traspaso registrado.', 'traspaso' => $traspaso], 201);
    }
}
