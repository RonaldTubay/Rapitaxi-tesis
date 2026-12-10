<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Notificacion;
use App\Models\Cupo;
use App\Models\Traspaso;
use App\Models\Vehiculo;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Support\Facades\DB;
use App\Http\Concerns\ListadoDeTabla;
use App\Support\Calendario;

class VehiculoController extends Controller
{
    use ListadoDeTabla;

    // Igual a como la ANT/GAD clasifica "TIPO" en la resolucion de habilitacion.
    private const TIPOS_VEHICULO = ['Sedán', 'Hatchback', 'SUV', 'Station Wagon', 'Furgoneta', 'Pickup', 'Van'];

    private const COMBUSTIBLES = ['Gasolina', 'Diesel', 'GLP', 'Eléctrico', 'Híbrido'];

    /**
     * Lo que imprime la matricula, traducido a la lista del sistema.
     *
     * El transito ecuatoriano abrevia la tecnologia del motor, y una de esas
     * abreviaturas es una trampa: **GAS significa gasolina**, no gas. Quien
     * transcribe ve "GAS" y lo natural es elegir GLP, que es justo lo
     * contrario. Aceptar la abreviatura tal como viene en el papel evita que la
     * decision dependa de que alguien lo recuerde.
     *
     * Las claves van sin tildes y en mayusculas: la comparacion normaliza
     * antes de buscar, porque el papel escribe tanto ELECTRICO como ELÉCTRICO.
     */
    private const ABREVIATURAS = [
        'GAS' => 'Gasolina',
        'GASOLINA' => 'Gasolina',
        'DIE' => 'Diesel',
        'DIESEL' => 'Diesel',
        'MET' => 'GLP',
        'GAS MET' => 'GLP',
        'GLP' => 'GLP',
        'GNV' => 'GLP',
        'ELE' => 'Eléctrico',
        'ELECTRICO' => 'Eléctrico',
        'HIB' => 'Híbrido',
        'HIBRIDO' => 'Híbrido',
    ];

    /**
     * Devuelve el valor de la lista que corresponde a lo escrito, o el texto
     * original si no se reconoce (para que la validacion lo rechace y diga
     * cuales son los valores admitidos).
     */
    private function combustibleNormalizado(?string $valor): ?string
    {
        $texto = trim((string) $valor);

        if ($texto === '') {
            return null;
        }

        $clave = mb_strtoupper(strtr($texto, [
            'Á' => 'A', 'É' => 'E', 'Í' => 'I', 'Ó' => 'O', 'Ú' => 'U',
            'á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u',
        ]));

        $clave = preg_replace('/\s+/', ' ', $clave);

        return self::ABREVIATURAS[$clave] ?? $texto;
    }

    /**
     * Lo que trae la matricula y la resolucion de habilitacion en papel.
     *
     * Todos opcionales: las carpetas de la cooperativa no estan completas por
     * igual y exigirlos impediria registrar una unidad cuyo papel no llego.
     */
    /**
     * De la matricula y la habilitacion solo se transcriben las fechas.
     *
     * El resto de lo que traen esos papeles (chasis, motor, clase, cilindraje,
     * pasajeros, disco, capacidad de carga, segundo color, propietario y numero
     * de resolucion) se capturaba y no lo leia nadie: ni el cuadro maestro, ni
     * los avisos, ni ninguna pantalla. Para dejar constancia de esos datos esta
     * el PDF subido al expediente, que ademas es la prueba.
     *
     * Las fechas son la excepcion porque mueven cosas: el estado Vigente/Por
     * vencer/Vencida de la flota, el comando vencimientos:avisar y el plan de
     * mantenimiento. Viven en la unidad y no en el documento para que un cupo
     * del que todavia no hay PDF escaneado siga avisando de su caducidad.
     */
    private const CAMPOS_DE_PAPELES = [
        'color',
        'fecha_matricula', 'fecha_caducidad_matricula',
        'fecha_resolucion_habilitacion', 'fecha_caducidad_habilitacion',
    ];

    /** @return array<string, mixed> */
    private function reglasDeLosPapeles(Request $request): array
    {
        return [
            // La matricula trae COLOR 1 y COLOR 2. El color estaba fijo en
            // "Amarillo" dentro del codigo, asi que el acta decia dos y el
            // sistema uno inventado.
            'color' => ['nullable', 'string', 'max:30'],
            'fecha_matricula' => ['nullable', 'date', 'before_or_equal:' . Calendario::hoyString()],
            // Una matricula puede estar caducada: por eso no se exige futura.
            'fecha_caducidad_matricula' => ['nullable', 'date', Rule::when($request->filled('fecha_matricula'), ['after:fecha_matricula'])],
            'fecha_resolucion_habilitacion' => ['nullable', 'date', 'before_or_equal:' . Calendario::hoyString()],
            'fecha_caducidad_habilitacion' => ['nullable', 'date', Rule::when($request->filled('fecha_resolucion_habilitacion'), ['after:fecha_resolucion_habilitacion'])],
        ];
    }

    // 1. Listar todos los vehículos con los datos de su dueño
    /** Columnas por las que la tabla puede ordenar: nombre publico => columna real. */
    private const COLUMNAS_ORDENABLES = [
        'id' => 'id',
        'numero_vehiculo' => 'numero_vehiculo',
        'placa' => 'placa',
        'marca' => 'marca',
        'tipo_vehiculo' => 'tipo_vehiculo',
        'anio_fabricacion' => 'anio_fabricacion',
        'fecha_caducidad_matricula' => 'fecha_caducidad_matricula',
        'fecha_caducidad_habilitacion' => 'fecha_caducidad_habilitacion',
    ];

    public function index(Request $request)
    {
        $query = Vehiculo::query();

        if ($request->filled('search')) {
            $busqueda = '%' . mb_strtolower($request->search) . '%';
            $query->where(function ($q) use ($busqueda) {
                $q->whereRaw('LOWER(numero_vehiculo) LIKE ?', [$busqueda])
                    ->orWhereRaw('LOWER(placa) LIKE ?', [$busqueda])
                    ->orWhereRaw('LOWER(ramv) LIKE ?', [$busqueda])
                    ->orWhereRaw('LOWER(marca) LIKE ?', [$busqueda])
                    ->orWhereHas('socio', fn ($socio) => $socio->whereRaw('LOWER(nombre) LIKE ?', [$busqueda]));
            });
        }

        // Los selectores de mantenimiento y revisiones piden la lista completa.
        if ($request->boolean('select')) {
            $lista = $query->with('socio:id,nombre')
                ->orderBy('numero_vehiculo')
                ->get(['id', 'numero_vehiculo', 'placa', 'ramv', 'socio_id']);

            // Sin la columna de caducidad seleccionada, el accesor diria
            // "Sin registrar" aunque la unidad si tenga fecha.
            $lista->each->makeHidden([
                'estado_matricula', 'dias_para_vencer_matricula',
                'estado_habilitacion', 'dias_para_vencer_habilitacion',
            ]);

            return response()->json($lista, 200);
        }

        $this->ordenar($query, $request, self::COLUMNAS_ORDENABLES, 'id');

        return response()->json(
            $query->with('socio')->paginate($this->porPagina($request)),
            200
        );
    }

    // 2. Registrar las especificaciones de un vehículo
    public function store(Request $request)
    {
        $request->merge([
            'placa' => strtoupper(trim((string) $request->placa)) ?: null,
            'ramv' => strtoupper(trim((string) $request->ramv)) ?: null,
            'combustible' => $this->combustibleNormalizado($request->combustible),
        ]);
        $cupo = $request->filled('cupo_id') ? Cupo::find($request->cupo_id) : null;
        // Un formulario anterior puede enviar el numero sin cupo_id. Si ese
        // cupo ya pertenece al socio y no tiene auto, vincularlo en vez de
        // intentar crear otro con el mismo numero.
        if (! $cupo && ! $request->filled('cupo_id')
            && $request->filled('socio_id') && $request->filled('numero_vehiculo')) {
            $cupo = Cupo::where('numero', $request->numero_vehiculo)
                ->where('socio_id', $request->socio_id)
                ->whereDoesntHave('vehiculo')->first();
        }
        // Dentro de tus métodos store y update:
        $request->validate([
            // Un historico no puede ser dueño de una unidad: existe solo para
            // constar en el historial de cupos de otros.
            //
            // El filtro va como callback y no como ->where('historico', false):
            // esa forma compila el false a la cadena vacia ('exists:socios,id,
            // historico,""') y en PostgreSQL no coincide con un booleano.
            'cupo_id'          => ['nullable', Rule::exists('cupos', 'id'), Rule::unique('vehiculos', 'cupo_id')->whereNull('deleted_at')],
            'socio_id'         => [$cupo ? 'nullable' : 'required', Rule::exists('socios', 'id')->whereNull('deleted_at')->where(fn ($q) => $q->where('historico', false))],
            'numero_vehiculo'  => [$cupo ? 'nullable' : 'required', 'regex:/^[0-9]{3}-[0-9]{2}$/', Rule::unique('vehiculos', 'numero_vehiculo')->whereNull('deleted_at'), Rule::when(! $cupo, [Rule::unique('cupos', 'numero')])],
            'placa'            => ['nullable', 'required_without:ramv', 'regex:/^[A-Z]{3}-[0-9]{4}$/', Rule::unique('vehiculos', 'placa')->whereNull('deleted_at')],
            // Una unidad recien comprada todavia no tiene placa: la resolucion
            // de habilitacion la identifica por su RAMV. El formato se deja
            // ancho a proposito (letras, numeros y guion) porque de este dato
            // solo se tiene una muestra del archivo real.
            'ramv'             => ['nullable', 'required_without:placa', 'regex:/^[A-Z0-9-]{6,20}$/', Rule::unique('vehiculos', 'ramv')->whereNull('deleted_at')],
            'marca'            => 'required|string|max:50',
            'tipo_vehiculo'    => ['required', Rule::in(self::TIPOS_VEHICULO)],
            'combustible'      => ['required', Rule::in(self::COMBUSTIBLES)],
            'anio_fabricacion' => 'required|integer|min:1980|max:' . (date('Y') + 1),
            // Desde cuando la unidad es de este socio. Casi nunca es hoy: al
            // cargar el archivo lo normal es que lleve años a su nombre, y la
            // fecha real esta en la ultima carta de cesion de la carpeta.
            'fecha_ingreso'    => ['nullable', 'date', 'before_or_equal:' . Calendario::hoyString()],
        ] + $this->reglasDeLosPapeles($request), [
            'fecha_ingreso.before_or_equal' => 'La fecha de ingreso del socio no puede ser futura.',
            'socio_id.exists' => 'Ese socio no puede ser dueño de una unidad.',
        ]);

        // Lista explicita en vez de $request->all(): asi nada que venga en el
        // cuerpo de la peticion llega al modelo sin estar previsto aqui.
        $datos = $request->only([
            'socio_id', 'numero_vehiculo', 'placa', 'ramv', 'marca', 'tipo_vehiculo',
            'combustible', 'anio_fabricacion',
            ...self::CAMPOS_DE_PAPELES,
        ]);
        // Amarillo por defecto, que es el color de un taxi, pero ya no fijo:
        // el que manda es el de la matricula.
        $datos['color'] = ($datos['color'] ?? null) ?: 'Amarillo';

        $vehiculo = DB::transaction(function () use ($request, $datos, $cupo) {
            $nuevoCupo = ! $cupo;
            if ($nuevoCupo) {
                $cupo = Cupo::create([
                    'numero' => $datos['numero_vehiculo'],
                    'socio_id' => $datos['socio_id'],
                    'fecha_asignacion' => $request->input('fecha_ingreso'),
                ]);
            }
            $datos['cupo_id'] = $cupo->id;
            $datos['numero_vehiculo'] = $cupo->numero;
            $datos['socio_id'] = $cupo->socio_id;
            $vehiculo = Vehiculo::create($datos);

            if ($nuevoCupo) {
                Traspaso::create([
                    'cupo_id' => $cupo->id,
                    'vehiculo_id' => $vehiculo->id,
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $cupo->socio_id,
                    'fecha_traspaso' => $request->input('fecha_ingreso') ?: Calendario::hoyString(),
                    'es_historico' => true,
                    'observaciones' => 'Asignación inicial al registrar la unidad.',
                    'registrado_por' => $request->user()?->id,
                ]);
            }
            return $vehiculo;
        });

        $vehiculo->load('socio');

        Notificacion::create([
            'tipo' => 'info',
            'titulo' => 'Vehiculo registrado',
            'mensaje' => "Se registró el vehículo unidad {$vehiculo->numero_vehiculo} ({$vehiculo->identificador}).",
            'leida' => false
        ]);

        return response()->json([
            'message' => 'Vehículo registrado con éxito.',
            'vehiculo' => $vehiculo
        ], 201);
    }

    // 3. Mostrar un vehículo específico
    public function show($id)
    {
        $vehiculo = Vehiculo::with('socio')->find($id);

        if (!$vehiculo) {
            return response()->json(['message' => 'Vehículo no encontrado.'], 404);
        }

        return response()->json($vehiculo, 200);
    }

    // 4. Actualizar datos técnicos del auto
    public function update(Request $request, $id)
    {
        $request->merge([
            'placa' => strtoupper(trim((string) $request->placa)) ?: null,
            'ramv' => strtoupper(trim((string) $request->ramv)) ?: null,
            'combustible' => $this->combustibleNormalizado($request->combustible),
        ]);
        $vehiculo = Vehiculo::find($id);

        if (!$vehiculo) {
            return response()->json(['message' => 'Vehículo no encontrado.'], 404);
        }

        // socio_id NO esta aqui a proposito: el dueño de un cupo solo cambia
        // registrando un traspaso, que deja constancia de la fecha del acta, el
        // numero de resolucion y la carta de cesion. Si este formulario lo
        // aceptara, se podria cambiar el dueño sin dejar rastro y el historial
        // de la unidad diria una cosa mientras la unidad dice otra.
        $request->validate([
            'numero_vehiculo'  => ['required', 'regex:/^[0-9]{3}-[0-9]{2}$/', Rule::unique('vehiculos', 'numero_vehiculo')->whereNull('deleted_at')->ignore($id), ...($vehiculo->cupo_id ? [Rule::in([$vehiculo->cupo->numero])] : [])],
            'placa'            => ['nullable', 'required_without:ramv', 'regex:/^[A-Z]{3}-[0-9]{4}$/', Rule::unique('vehiculos', 'placa')->whereNull('deleted_at')->ignore($id)],
            // Al matricularse, la unidad recibe su placa y conserva el RAMV con
            // el que figura en la resolucion de habilitacion ya emitida.
            'ramv'             => ['nullable', 'required_without:placa', 'regex:/^[A-Z0-9-]{6,20}$/', Rule::unique('vehiculos', 'ramv')->whereNull('deleted_at')->ignore($id)],
            'marca'            => 'required|string|max:50',
            'tipo_vehiculo'    => ['required', Rule::in(self::TIPOS_VEHICULO)],
            'combustible'      => ['required', Rule::in(self::COMBUSTIBLES)],
            'anio_fabricacion' => 'required|integer|min:1980|max:' . (date('Y') + 1),
        ] + $this->reglasDeLosPapeles($request));

        // Lista explicita en vez de $request->all(): asi un socio_id que venga
        // en el cuerpo de la peticion no llega al modelo ni por descuido.
        $datos = $request->only([
            'numero_vehiculo', 'placa', 'ramv', 'marca', 'tipo_vehiculo',
            'combustible', 'anio_fabricacion',
            ...self::CAMPOS_DE_PAPELES,
        ]);
        // Si un cliente antiguo no envia color al editar, conservar el que ya
        // figura en la matricula en vez de reemplazarlo silenciosamente.
        if (array_key_exists('color', $datos)) {
            $datos['color'] = $datos['color'] ?: 'Amarillo';
        }

        $vehiculo->update($datos);
        $vehiculo->load('socio');

        return response()->json([
            'message' => 'Vehículo actualizado con éxito.',
            'vehiculo' => $vehiculo
        ], 200);
    }

    // 5. Eliminar un vehículo de la flota
    public function destroy($id)
    {
        $vehiculo = Vehiculo::find($id);

        if (!$vehiculo) {
            return response()->json(['message' => 'Vehículo no encontrado.'], 404);
        }

        $vehiculo->delete();
        return response()->json(['message' => 'Vehículo eliminado con éxito.'], 200);
    }
}
