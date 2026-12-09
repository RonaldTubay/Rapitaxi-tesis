<?php

namespace App\Http\Controllers\Api;

use App\Support\CadenaDeTraspasos;
use App\Support\Calendario;
use App\Http\Controllers\Controller;
use App\Models\Expediente;
use App\Models\Notificacion;
use App\Models\Socio;
use App\Models\Traspaso;
use App\Models\Vehiculo;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use App\Rules\CedulaEcuatoriana;
use App\Rules\NombreDePersona;
use Throwable;

/**
 * El historial de a quien pertenecio cada cupo.
 *
 * Registrar un traspaso es lo UNICO que cambia el dueño de una unidad: el
 * formulario de vehiculos ya no acepta `socio_id` en la edicion. Si lo
 * aceptara, se podria cambiar el dueño sin dejar rastro y el historial diria
 * una cosa mientras la unidad dice otra.
 */
class TraspasoController extends Controller
{
    /** El historial de una unidad, del traspaso mas reciente al mas antiguo. */
    public function index($vehiculoId)
    {
        $vehiculo = Vehiculo::with('socio:id,nombre,cedula')->find($vehiculoId);

        if (! $vehiculo) {
            return response()->json(['message' => 'Unidad no encontrada.'], 404);
        }

        $traspasos = Traspaso::where($vehiculo->cupo_id ? 'cupo_id' : 'vehiculo_id', $vehiculo->cupo_id ?: $vehiculo->id)
            ->with([
                'socioAnterior:id,nombre,cedula',
                'socioNuevo:id,nombre,cedula',
                'registradoPor:id,name',
                'expediente:id,nombre_documento,tipo_expediente',
            ])
            ->orderByDesc('fecha_traspaso')
            ->orderByDesc('id')
            ->get();

        // La pantalla del historial necesita saber si lo que muestra se sostiene:
        // al digitalizar carpetas viejas es facil que falte un eslabon, y sin
        // avisarlo la linea de tiempo parece completa cuando no lo esta.
        $problemas = CadenaDeTraspasos::problemas($traspasos, $vehiculo);

        return response()->json([
            'unidad' => [
                'id' => $vehiculo->id,
                'numero_vehiculo' => $vehiculo->numero_vehiculo,
                'placa' => $vehiculo->placa,
                'identificador' => $vehiculo->identificador,
                'socio_actual' => $vehiculo->socio,
            ],
            'traspasos' => $traspasos,
            'cadena_coherente' => $problemas === [],
            'problemas_de_la_cadena' => $problemas,
        ], 200);
    }

    /**
     * Reemplaza de una sola vez toda la historia digitalizada de un cupo.
     *
     * Se guarda la carpeta entera, no un eslabon cada vez, porque la cadena
     * solo tiene sentido completa: mientras se transcribe la carpeta 012-53
     * (Tito -> Alvaro -> Angel) cualquier estado intermedio esta roto, y una
     * validacion que corriera eslabon a eslabon impediria llegar al final.
     *
     * Los traspasos ocurridos bajo el sistema (`es_historico = false`) no se
     * tocan: siguen siendo inmutables, participan en la validacion y la cadena
     * nueva tiene que encajar con ellos.
     */
    public function reemplazarHistorial(Request $request, $vehiculoId)
    {
        $vehiculo = Vehiculo::find($vehiculoId);

        if (! $vehiculo) {
            return response()->json(['message' => 'Unidad no encontrada.'], 404);
        }

        $validados = $request->validate([
            'traspasos' => 'present|array|max:30',
            'traspasos.*.socio_anterior_id' => ['nullable', Rule::exists('socios', 'id')->whereNull('deleted_at')],
            'traspasos.*.socio_nuevo_id' => ['required', Rule::exists('socios', 'id')->whereNull('deleted_at')],
            'traspasos.*.fecha_traspaso' => ['required', 'date', 'before_or_equal:' . Calendario::hoyString()],
            'traspasos.*.numero_resolucion' => 'nullable|string|max:60',
            'traspasos.*.sin_acta' => 'sometimes|boolean',
            'traspasos.*.expediente_id' => ['nullable', Rule::exists('expedientes', 'id')],
            'traspasos.*.observaciones' => 'nullable|string|max:500',
        ], [
            'traspasos.*.fecha_traspaso.before_or_equal' => 'Ninguna cesión puede tener fecha futura.',
        ]);

        $filas = $validados['traspasos'];

        // Las mismas dos exigencias que el traspaso corriente, fila por fila:
        // un acta o la explicacion de por que falta, y que el acta sea de
        // alguno de los dos implicados en ESE eslabon.
        foreach ($filas as $i => $fila) {
            $posicion = 'Cesión ' . ($i + 1) . ' (' . $fila['fecha_traspaso'] . ')';
            $sinActa = (bool) ($fila['sin_acta'] ?? false);
            $expedienteId = $fila['expediente_id'] ?? null;

            if (! $sinActa && ! $expedienteId) {
                return response()->json([
                    'message' => $posicion . ': adjunta la carta de cesión, o marca que no está digitalizada.',
                ], 422);
            }

            if ($sinActa && empty($fila['observaciones'])) {
                return response()->json([
                    'message' => $posicion . ': si no hay acta, explica por qué queda sin respaldo.',
                ], 422);
            }

            if ($expedienteId) {
                $expediente = Expediente::find($expedienteId);
                $implicados = array_filter([
                    $fila['socio_anterior_id'] ?? null,
                    (int) $fila['socio_nuevo_id'],
                ]);

                if (! $expediente || ! in_array((int) $expediente->socio_id, $implicados, true)) {
                    return response()->json([
                        'message' => $posicion . ': el documento debe pertenecer al socio que entrega o al que recibe.',
                    ], 422);
                }
            }
        }

        // La cadena se arma en memoria —los historicos nuevos mas los traspasos
        // reales que se conservan— y se valida entera antes de escribir nada.
        $conservados = Traspaso::where($vehiculo->cupo_id ? 'cupo_id' : 'vehiculo_id', $vehiculo->cupo_id ?: $vehiculo->id)
            ->where('es_historico', false)
            ->get();

        $propuestos = collect($filas)->map(fn (array $fila) => new Traspaso([
            'vehiculo_id' => $vehiculo->id,
            'cupo_id' => $vehiculo->cupo_id,
            'socio_anterior_id' => $fila['socio_anterior_id'] ?? null,
            'socio_nuevo_id' => $fila['socio_nuevo_id'],
            'fecha_traspaso' => $fila['fecha_traspaso'],
            'es_historico' => true,
            'numero_resolucion' => $fila['numero_resolucion'] ?? null,
            'observaciones' => $fila['observaciones'] ?? null,
            'expediente_id' => ($fila['sin_acta'] ?? false) ? null : ($fila['expediente_id'] ?? null),
            'registrado_por' => $request->user()?->id,
        ]));

        $problemas = CadenaDeTraspasos::problemas($conservados->concat($propuestos), $vehiculo);

        if ($problemas !== []) {
            return response()->json([
                'message' => 'El historial no forma una cadena coherente.',
                'problemas' => $problemas,
            ], 422);
        }

        DB::transaction(function () use ($vehiculo, $propuestos) {
            // Se van los historicos anteriores, incluida la asignacion inicial
            // que el alta de la unidad escribio como punto de partida: cuando
            // llega la carpeta real, esa suposicion sobra.
            Traspaso::where($vehiculo->cupo_id ? 'cupo_id' : 'vehiculo_id', $vehiculo->cupo_id ?: $vehiculo->id)
                ->where('es_historico', true)
                ->delete();

            $propuestos->each->save();
        });

        return response()->json([
            'message' => 'Historial de la unidad actualizado: ' . $propuestos->count() . ' cesión(es) registrada(s).',
        ], 200);
    }

    public function store(Request $request, $vehiculoId)
    {
        $vehiculo = Vehiculo::find($vehiculoId);

        if (! $vehiculo) {
            return response()->json(['message' => 'Unidad no encontrada.'], 404);
        }

        $ultimo = Traspaso::where($vehiculo->cupo_id ? 'cupo_id' : 'vehiculo_id', $vehiculo->cupo_id ?: $vehiculo->id)
            ->orderByDesc('fecha_traspaso')
            ->orderByDesc('id')
            ->first();

        $validados = $request->validate([
            'socio_nuevo' => 'nullable|array:nombre,cedula,correo,telefono,direccion',
            'socio_nuevo.nombre' => [Rule::requiredIf($request->has('socio_nuevo')), 'string', new NombreDePersona],
            'socio_nuevo.cedula' => [Rule::requiredIf($request->has('socio_nuevo')), 'digits:10', new CedulaEcuatoriana, Rule::unique('socios', 'cedula')->whereNull('deleted_at')],
            'socio_nuevo.correo' => [Rule::requiredIf($request->has('socio_nuevo')), 'email', 'max:100'],
            'socio_nuevo.telefono' => 'nullable|regex:/^0[0-9]{9}$/',
            'socio_nuevo.direccion' => 'nullable|string|max:150',
            'socio_nuevo_id' => [
                Rule::requiredIf(! $request->has('socio_nuevo')),
                'nullable',
                // Un historico no puede recibir un cupo hoy: existe solo para
                // constar en cesiones pasadas. Si la persona volvio a la
                // compañia, primero hay que devolverla a socio operativo.
                // El callback es necesario: ->where('historico', false) compila
                // el false a cadena vacia y en PostgreSQL no coincide.
                Rule::exists('socios', 'id')->whereNull('deleted_at')->where(fn ($q) => $q->where('historico', false)),
                // Traspasar un cupo al mismo socio que ya lo tiene no es un
                // traspaso: es un registro que ensucia el historial.
                Rule::notIn([$vehiculo->socio_id]),
            ],
            // No puede ser anterior al traspaso previo: el historial de un cupo
            // es una linea de tiempo, y dos fechas cruzadas lo vuelven ilegible.
            'fecha_traspaso' => [
                'required', 'date', 'before_or_equal:' . Calendario::hoyString(),
                ...($ultimo ? ['after_or_equal:' . $ultimo->fecha_traspaso->toDateString()] : []),
            ],
            'numero_resolucion' => 'nullable|string|max:60',
            // Un cupo no cambia de dueño de palabra: el acta es la prueba. Pero
            // de las 66 carpetas no todas tienen el documento digitalizado, y un
            // campo obligatorio a secas obligaria a inventar datos para avanzar.
            // Por eso se puede declarar que no hay acta, diciendo por que.
            'sin_acta' => 'sometimes|boolean',
            'expediente_id' => ['nullable', Rule::exists('expedientes', 'id')],
            'archivo_acta' => [
                Rule::requiredIf(! $request->boolean('sin_acta') && ! $request->filled('expediente_id')),
                'nullable', 'file', 'mimes:pdf,jpg,jpeg,png', 'max:5120',
            ],
            'observaciones' => [
                Rule::requiredIf($request->boolean('sin_acta')),
                'nullable', 'string', 'max:500',
            ],
        ], [
            'socio_nuevo_id.not_in' => 'Esa unidad ya pertenece a ese socio.',
            'fecha_traspaso.after_or_equal' => 'La fecha no puede ser anterior al último traspaso registrado.',
            'fecha_traspaso.before_or_equal' => 'La fecha del traspaso no puede ser futura.',
            'archivo_acta.required' => 'Sube el acta de cambio de socio, selecciona una existente o marca que no está digitalizada.',
            'observaciones.required' => 'Si el traspaso no tiene acta, explica por qué queda sin respaldo.',
        ]);

        if ($request->has('socio_nuevo') && $request->filled('socio_nuevo_id')) {
            return response()->json(['message' => 'Elige un socio existente o registra uno nuevo, no ambos.'], 422);
        }
        if ($request->boolean('sin_acta') && ($request->hasFile('archivo_acta') || $request->filled('expediente_id'))) {
            return response()->json(['message' => 'No marques sin acta cuando adjuntas un documento.'], 422);
        }
        if ($request->hasFile('archivo_acta') && $request->filled('expediente_id')) {
            return response()->json(['message' => 'Adjunta un acta nueva o selecciona una existente, no ambas.'], 422);
        }

        // La carta de cesion tiene que ser del socio que entrega o del que
        // recibe; si no, se estaria adjuntando el documento de otra persona.
        if (! empty($validados['expediente_id'])) {
            $expediente = Expediente::find($validados['expediente_id']);
            $duenos = array_filter([$vehiculo->socio_id, (int) ($validados['socio_nuevo_id'] ?? 0)]);

            if (! $expediente || ! in_array($expediente->tipo_expediente, ['cambio_socio', 'cesion'], true)
                || ! in_array((int) $expediente->socio_id, $duenos, true)) {
                return response()->json([
                    'message' => 'Selecciona un acta de cambio de socio o cesión del socio que entrega o recibe la unidad.',
                ], 422);
            }
        }

        $rutaActa = null;
        if ($request->hasFile('archivo_acta')) {
            $rutaActa = $request->file('archivo_acta')->store('expedientes', 's3');
            if (! $rutaActa) {
                return response()->json(['message' => 'No se pudo guardar el acta. Intenta nuevamente.'], 500);
            }
        }

        try {
            $traspaso = DB::transaction(function () use ($request, $vehiculo, $validados, $rutaActa) {
            $socioNuevoId = $validados['socio_nuevo_id'] ?? null;
            if (isset($validados['socio_nuevo'])) {
                $socio = Socio::create([
                    ...$validados['socio_nuevo'],
                    'estado' => 'Activo',
                    'historico' => false,
                ]);
                $socioNuevoId = $socio->id;
                Notificacion::create([
                    'tipo' => 'info', 'titulo' => 'Socio registrado',
                    'mensaje' => "Se registró el socio {$socio->nombre}.", 'leida' => false,
                ]);
            }

            $expedienteId = $validados['expediente_id'] ?? null;
            if ($rutaActa) {
                $expedienteId = Expediente::create([
                    'socio_id' => $socioNuevoId,
                    'nombre_documento' => 'Acta de cambio de socio - Unidad ' . $vehiculo->numero_vehiculo,
                    'tipo_documento' => strtolower($request->file('archivo_acta')->extension()),
                    'tipo_expediente' => 'cambio_socio',
                    'fecha_emision' => $validados['fecha_traspaso'],
                    'ruta_archivo' => $rutaActa,
                ])->id;
            }
            $traspaso = Traspaso::create([
                'vehiculo_id' => $vehiculo->id,
                'cupo_id' => $vehiculo->cupo_id,
                'socio_anterior_id' => $vehiculo->socio_id,
                'socio_nuevo_id' => $socioNuevoId,
                'fecha_traspaso' => $validados['fecha_traspaso'],
                'numero_resolucion' => $validados['numero_resolucion'] ?? null,
                'observaciones' => $validados['observaciones'] ?? null,
                'expediente_id' => $expedienteId,
                'registrado_por' => $request->user()?->id,
            ]);

            // El cupo cambia de manos en la misma transaccion: si una de las dos
            // escrituras fallara, quedaria un historial que no coincide con el
            // dueño de la unidad.
            $vehiculo->socio_id = $socioNuevoId;
            $vehiculo->save();
            $vehiculo->cupo?->update(['socio_id' => $socioNuevoId]);

            return $traspaso;
            });
        } catch (Throwable $error) {
            if ($rutaActa) Storage::disk('s3')->delete($rutaActa);
            throw $error;
        }

        $traspaso->load(['socioAnterior:id,nombre,cedula', 'socioNuevo:id,nombre,cedula']);

        return response()->json([
            'message' => 'Traspaso registrado. La unidad quedó a nombre de ' . $traspaso->socioNuevo->nombre . '.',
            'traspaso' => $traspaso,
        ], 201);
    }

    /** Los cupos que un socio recibio o entrego, para su expediente. */
    public function porSocio($socioId)
    {
        $socio = Socio::find($socioId);

        if (! $socio) {
            return response()->json(['message' => 'Socio no encontrado.'], 404);
        }

        $traspasos = Traspaso::where('socio_nuevo_id', $socio->id)
            ->orWhere('socio_anterior_id', $socio->id)
            ->with([
                'vehiculo:id,numero_vehiculo,placa,ramv',
                'cupo:id,numero',
                'socioAnterior:id,nombre',
                'socioNuevo:id,nombre',
            ])
            ->orderByDesc('fecha_traspaso')
            ->orderByDesc('id')
            ->get()
            ->map(fn (Traspaso $t) => [
                'id' => $t->id,
                'fecha_traspaso' => $t->fecha_traspaso?->toDateString(),
                'numero_resolucion' => $t->numero_resolucion,
                'unidad' => $t->vehiculo ?: ($t->cupo ? ['numero_vehiculo' => $t->cupo->numero, 'placa' => null, 'ramv' => null] : null),
                'direccion' => $t->socio_nuevo_id === $socio->id ? 'Recibió' : 'Entregó',
                'contraparte' => $t->socio_nuevo_id === $socio->id
                    ? $t->socioAnterior?->nombre
                    : $t->socioNuevo?->nombre,
            ]);

        return response()->json($traspasos, 200);
    }
}
