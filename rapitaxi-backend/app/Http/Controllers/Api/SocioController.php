<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Notificacion;
use App\Models\Socio;
use App\Support\Calendario;
use App\Rules\CedulaEcuatoriana;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use App\Http\Concerns\ListadoDeTabla;
use App\Rules\NombreDePersona;

class SocioController extends Controller
{
    use ListadoDeTabla;

    /** Columnas por las que la tabla puede ordenar: nombre publico => columna real. */
    private const COLUMNAS_ORDENABLES = [
        'id' => 'id',
        'nombre' => 'nombre',
        'cedula' => 'cedula',
        'estado' => 'estado',
        'created_at' => 'created_at',
    ];

    // Telefono ecuatoriano: 10 digitos, siempre empieza en 0.
    private const REGEX_TELEFONO = '/^0[0-9]{9}$/';

    // 1. Obtener todos los socios (Con soporte para el buscador de la interfaz)
    public function index(Request $request)
    {
        $query = Socio::query();

        // Quien solo consta en el historial de cupos no es parte de la operacion
        // diaria: fuera del listado, de los selectores y de la mora, salvo que
        // se pidan a proposito (la pantalla del historial de la unidad los
        // necesita para poder nombrar a quien cedio el cupo).
        if (! $request->boolean('incluir_historicos')) {
            $query->operativos();
        }

        // Si el usuario escribe algo en el buscador del frontend, filtramos la consulta.
        // LOWER() en ambos lados para que la busqueda no distinga mayusculas/minusculas
        // (en PostgreSQL, a diferencia de MySQL, LIKE por defecto SI distingue).
        if ($request->filled('search')) {
            $search = '%' . mb_strtolower($request->search) . '%';
            $query->where(function ($q) use ($search) {
                $q->whereRaw('LOWER(nombre) LIKE ?', [$search])
                  ->orWhereRaw('LOWER(cedula) LIKE ?', [$search])
                  ->orWhereHas('vehiculos', function ($vehiculosQuery) use ($search) {
                      $vehiculosQuery->whereRaw('LOWER(numero_vehiculo) LIKE ?', [$search])
                          ->orWhereRaw('LOWER(placa) LIKE ?', [$search]);
                  })
                  ->orWhereHas('cupos', fn ($cupos) => $cupos->whereRaw('LOWER(numero) LIKE ?', [$search]));
            });
        }

        // De las aportaciones solo se precarga la del mes en curso, que es la
        // unica que mira el accessor estado_pago_actual. Antes se traia el
        // historial completo de cada socio: con dos años de datos eran miles de
        // filas que nadie muestra, y la respuesta pasaba del megabyte.
        // Los desplegables de otras pantallas (aportaciones, expedientes,
        // vehiculos) necesitan TODOS los socios, no una pagina. Se les da una
        // lista minima: sin relaciones y sin atributos calculados, que es lo
        // que costaba consultas de mas para llenar un <select>.
        if ($request->boolean('select')) {
            $lista = $query->reorder('nombre')
                ->with(['user:id,is_active', 'vehiculos:id,socio_id,numero_vehiculo,placa,ramv'])
                ->get(['id', 'nombre', 'cedula', 'user_id']);

            // Solo cuenta_activa: los otros calculados (estado de pago, numero de
            // unidad) obligarian a traer aportaciones y no los usa ningun selector.
            $lista->each->append('cuenta_activa');
            $lista->each->makeHidden('user');

            return response()->json($lista, 200);
        }

        $this->ordenar($query, $request, self::COLUMNAS_ORDENABLES, 'id');

        $hoy = Calendario::hoy();

        // La tabla de Socios solo necesita la ficha editable, los numeros de
        // cupo y dos estados. Los subselects EXISTS aprovechan los indices de
        // usuario y aportaciones; evitan traer usuarios, pagos y vehiculos
        // completos para cada pagina. La respuesta habitual se conserva para
        // clientes anteriores que no manden ?tabla=1.
        if ($request->boolean('tabla')) {
            $tabla = $query->select([
                'id', 'nombre', 'cedula', 'telefono', 'correo', 'direccion',
                'estado', 'observaciones', 'user_id', 'historico',
            ])->with('cupos:id,socio_id,numero')
                ->withExists([
                    'user as usuario_activo' => fn ($q) => $q->where('is_active', true),
                    'aportaciones as pago_actual_aprobado' => fn ($q) => $q
                        ->where('mes_pagado', $hoy->month)
                        ->where('anio_pagado', $hoy->year)
                        ->where('estado', 'Aprobado'),
                ])
                ->paginate($this->porPagina($request));

            $tabla->through(fn (Socio $socio) => [
                'id' => $socio->id,
                'nombre' => $socio->nombre,
                'cedula' => $socio->cedula,
                'telefono' => $socio->telefono,
                'correo' => $socio->correo,
                'direccion' => $socio->direccion,
                'estado' => $socio->estado,
                'observaciones' => $socio->observaciones,
                'user_id' => $socio->user_id,
                'cuenta_activa' => $socio->user_id ? (bool) $socio->usuario_activo : null,
                'estado_pago_actual' => $socio->historico ? 'No aplica' : ($socio->pago_actual_aprobado ? 'Al día' : 'En mora'),
                'cupos' => $socio->cupos->map(fn ($cupo) => ['id' => $cupo->id, 'numero' => $cupo->numero]),
            ]);

            return response()->json($tabla, 200);
        }

        $socios = $query->with([
            'vehiculos',
            'cupos',
            'user',
            'aportaciones' => fn ($q) => $q
                ->where('mes_pagado', $hoy->month)
                ->where('anio_pagado', $hoy->year),
        ])->paginate($this->porPagina($request));

        $socios->getCollection()->each->append(Socio::ATRIBUTOS_CALCULADOS);

        return response()->json($socios, 200);
    }

    // 2. Almacenar un nuevo socio: nombre, cedula y correo son obligatorios
    // (son los datos minimos para identificar y contactar a un socio real de
    // la cooperativa). El telefono es opcional porque la compañia todavia no
    // tiene ese dato de todos los socios; cuando se envia, sigue teniendo que
    // cumplir el formato ecuatoriano de 10 digitos.
    //
    // De un socio historico (el que vendio su accion y solo consta en el
    // historial de cupos) se exige menos: correo y cedula son opcionales. De
    // alguien que cedio su cupo en 2014 casi nunca se tiene el correo, y no
    // toda carpeta guarda copia de su cedula: en la 012-53 esta la de Angel
    // Moreira y la de Fatima Carrillon, pero de Tito Zambrano solo hay la carta
    // de cesion. Exigirla dejaria carpetas enteras sin poder digitalizar.
    //
    // Cuando la cedula viene, se valida y se exige unica igual que siempre: es
    // lo que permite reconocer que la misma persona vendio un cupo y compro
    // otro. Sin ella, dos fichas con el mismo nombre son dos personas para el
    // sistema; por eso la pantalla avisa de ello al crearlas.
    public function store(Request $request)
    {
        $esHistorico = $request->boolean('historico');

        $request->validate([
            'nombre'          => ['required', 'string', new NombreDePersona],
            'cedula'          => [$esHistorico ? 'nullable' : 'required', 'digits:10', new CedulaEcuatoriana, Rule::unique('socios', 'cedula')->whereNull('deleted_at')],
            'telefono'        => ['nullable', 'regex:' . self::REGEX_TELEFONO],
            'correo'          => [$esHistorico ? 'nullable' : 'required', 'email', 'max:100'],
            'direccion'       => 'nullable|string|max:150',
            'estado'          => 'required|in:Activo,Inactivo',
            'historico'       => 'sometimes|boolean',
            'observaciones'   => 'nullable|string|max:500',
        ]);

        $socio = Socio::create($request->only(['nombre', 'cedula', 'telefono', 'correo', 'direccion', 'estado', 'historico', 'observaciones']));

        // Un historico no es un alta de la compañia: es una ficha que se abre
        // para poder nombrar a alguien en una cesion de hace años. Anunciarlo
        // como "socio registrado" llenaria el panel de avisos falsos mientras
        // se digitaliza el archivo.
        if (! $socio->historico) {
            Notificacion::create([
                'tipo' => 'info',
                'titulo' => 'Socio registrado',
                'mensaje' => "Se registró el socio {$socio->nombre}.",
                'leida' => false
            ]);
        }

        return response()->json([
            'message' => 'Socio registrado con éxito.',
            'socio' => $socio->append(Socio::ATRIBUTOS_CALCULADOS),
        ], 201);
    }

    // 3. Mostrar un socio específico por su ID
    public function show($id)
    {
        $socio = Socio::find($id);

        if (!$socio) {
            return response()->json(['message' => 'Socio no encontrado.'], 404);
        }

        return response()->json($socio->append(Socio::ATRIBUTOS_CALCULADOS), 200);
    }

    // 4. Actualizar los datos de un socio existente
    public function update(Request $request, $id)
    {
        $socio = Socio::find($id);

        if (!$socio) {
            return response()->json(['message' => 'Socio no encontrado.'], 404);
        }

        // Si el formulario no manda `historico`, vale el que ya tiene: el
        // formulario de socios no conoce ese campo y sin esto cada edicion
        // convertiria al historico en socio operativo sin que nadie lo pida.
        $esHistorico = $request->boolean('historico', $socio->historico);

        // Validamos la cédula asegurando que ignore el ID actual para permitir la actualización
        $request->validate([
            'nombre'          => ['required', 'string', new NombreDePersona],
            'cedula'          => [$esHistorico ? 'nullable' : 'required', 'digits:10', new CedulaEcuatoriana, Rule::unique('socios', 'cedula')->whereNull('deleted_at')->ignore($id)],
            'telefono'        => ['nullable', 'regex:' . self::REGEX_TELEFONO],
            'correo'          => [$esHistorico ? 'nullable' : 'required', 'email', 'max:100'],
            'direccion'       => 'nullable|string|max:150',
            'estado'          => 'required|in:Activo,Inactivo',
            'historico'       => 'sometimes|boolean',
            'observaciones'   => 'nullable|string|max:500',
        ]);

        $datos = $request->only(['nombre', 'cedula', 'telefono', 'correo', 'direccion', 'estado', 'observaciones']);

        // Un historico puede volver: quien vendio un cupo en 2014 pudo comprar
        // otro despues. Al pasarlo a operativo se le exige correo como a
        // cualquiera, cosa que la regla de arriba ya hizo.
        if ($request->has('historico')) {
            $datos['historico'] = $esHistorico;
        }

        // Pasar a Inactivo es una decision con peso (deja de aparecer como
        // socio operativo): exigimos que quede por que, junto con quien y
        // cuando lo hizo (eso ya lo cubre la auditoria).
        if ($socio->estado === 'Activo' && $datos['estado'] === 'Inactivo') {
            $request->validate(['motivo_baja' => 'required|string|max:300']);
            $datos['observaciones'] = $this->conMotivoBaja($request->motivo_baja, $datos['observaciones'] ?? null);
        }

        $seDaDeBaja = $socio->estado === 'Activo' && $datos['estado'] === 'Inactivo';

        $socio->update($datos);

        if ($seDaDeBaja) {
            $this->desactivarCuenta($socio);
        }

        return response()->json([
            'message' => 'Socio actualizado con éxito.',
            'socio' => $socio->append(Socio::ATRIBUTOS_CALCULADOS),
        ], 200);
    }

    // 5. Eliminar un socio del sistema (borrado suave: se puede reactivar despues)
    public function destroy(Request $request, $id)
    {
        $socio = Socio::find($id);

        if (!$socio) {
            return response()->json(['message' => 'Socio no encontrado.'], 404);
        }

        $request->validate(['motivo_baja' => 'required|string|max:300']);

        $socio->observaciones = $this->conMotivoBaja($request->motivo_baja, $socio->observaciones);
        $socio->save();

        $socio->delete();
        $this->desactivarCuenta($socio);

        return response()->json(['message' => 'Socio eliminado con éxito.'], 200);
    }

    // Un socio dado de baja no debe seguir entrando al portal ni con una
    // sesion que ya tenia abierta. Al reactivar al socio, el admin decide
    // por separado si vuelve a habilitar su cuenta.
    private function desactivarCuenta(Socio $socio): void
    {
        $cuenta = $socio->user;

        if ($cuenta) {
            $cuenta->update(['is_active' => false]);
            $cuenta->tokens()->delete();
        }
    }

    // Antepone el motivo (con fecha) a las observaciones existentes, sin
    // perder lo que ya hubiera escrito antes.
    private function conMotivoBaja(string $motivo, ?string $observacionesActuales): string
    {
        $nota = '[' . now()->format('d/m/Y H:i') . '] ' . $motivo;

        return $observacionesActuales ? "{$nota}\n\n{$observacionesActuales}" : $nota;
    }

    // 6. Listar socios dados de baja, para poder reactivarlos
    public function eliminados(Request $request)
    {
        $query = Socio::onlyTrashed()->orderBy('deleted_at', 'desc');

        if ($request->filled('search')) {
            $search = '%' . mb_strtolower($request->search) . '%';
            $query->where(function ($q) use ($search) {
                $q->whereRaw('LOWER(nombre) LIKE ?', [$search])
                  ->orWhereRaw('LOWER(cedula) LIKE ?', [$search]);
            });
        }

        // La pantalla muestra el estado de la cuenta de cada socio dado de baja,
        // asi que se precarga la relacion en vez de consultarla uno por uno.
        $eliminados = $query->with(['vehiculos', 'user'])->paginate($this->porPagina($request));
        $eliminados->getCollection()->each->append(Socio::ATRIBUTOS_CALCULADOS);

        return response()->json($eliminados, 200);
    }

    // 7. Reactivar un socio dado de baja, con todo su historial intacto
    public function restaurar($id)
    {
        $socio = Socio::onlyTrashed()->find($id);

        if (!$socio) {
            return response()->json(['message' => 'Socio eliminado no encontrado.'], 404);
        }

        // Si en el tiempo que estuvo dado de baja alguien mas tomo su cedula,
        // no lo dejamos reactivar hasta resolver ese choque.
        if ($socio->cedula && Socio::where('cedula', $socio->cedula)->whereNull('deleted_at')->exists()) {
            return response()->json([
                'message' => 'No se puede reactivar: ya existe otro socio activo con esta misma cedula.',
            ], 422);
        }

        $socio->restore();
        $socio->load([
            'vehiculos',
            'user',
            'aportaciones' => fn ($q) => $q
                ->where('mes_pagado', now()->month)
                ->where('anio_pagado', now()->year),
        ]);

        return response()->json([
            'message' => 'Socio reactivado con éxito.',
            'socio' => $socio->append(Socio::ATRIBUTOS_CALCULADOS),
        ], 200);
    }
}
