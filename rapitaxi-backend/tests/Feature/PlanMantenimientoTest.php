<?php

namespace Tests\Feature;

use App\Models\ConfiguracionMantenimiento;
use App\Models\Mantenimiento;
use App\Models\Socio;
use App\Models\Vehiculo;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class PlanMantenimientoTest extends TestCase
{
    use CreaEscenarioApi, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
        Storage::fake('s3');
    }

    /** Un solo tipo configurado deja las aserciones legibles. */
    private function configurarTipoUnico(string $tipo = 'Cambio de Aceite', int $meses = 3, int $diasAviso = 15): void
    {
        ConfiguracionMantenimiento::query()->delete();
        ConfiguracionMantenimiento::create([
            'tipo_mantenimiento' => $tipo,
            'meses_frecuencia' => $meses,
            'dias_anticipacion' => $diasAviso,
        ]);
    }

    private function registrarTrabajo(Vehiculo $vehiculo, string $fecha, array $cambios = []): Mantenimiento
    {
        return Mantenimiento::create($cambios + [
            'vehiculo_id' => $vehiculo->id,
            'tipo_mantenimiento' => 'Cambio de Aceite',
            'fecha_mantenimiento' => $fecha,
            'kilometraje_actual' => 1000,
            'estado' => 'Completado',
            'revision_estado' => 'Aprobado',
        ]);
    }

    // ------------------------------------------------ calculo del estado

    public function test_una_unidad_sin_ningun_mantenimiento_aparece_como_sin_registro(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $this->crearVehiculo($socio);

        $this->api($this->tokenDe($usuario))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.resumen', 'Sin registro')
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Sin registro')
            ->assertJsonPath('unidades.0.mantenimientos.0.ultima_fecha', null);
    }

    public function test_el_estado_cambia_segun_la_frecuencia_configurada(): void
    {
        $this->configurarTipoUnico('Cambio de Aceite', 3, 15);
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $token = $this->tokenDe($usuario);

        // Hace 1 mes: faltan 2 meses, todavia no toca avisar.
        $trabajo = $this->registrarTrabajo($vehiculo, $this->enMeses(-1));
        $this->api($token)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Al día');

        // Hace 2 meses y 20 dias: entra en la ventana de aviso de 15 dias.
        $trabajo->update(['fecha_mantenimiento' => $this->hoyLocal()->subMonths(2)->subDays(20)->toDateString()]);
        $this->api($token)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Por vencer');

        // Hace 4 meses: ya se paso.
        $trabajo->update(['fecha_mantenimiento' => $this->enMeses(-4)]);
        $this->api($token)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Vencido');
    }

    public function test_cambiar_la_frecuencia_desde_administracion_cambia_el_aviso_del_socio(): void
    {
        $this->configurarTipoUnico('Cambio de Aceite', 12, 15);
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $this->registrarTrabajo($vehiculo, $this->enMeses(-5));

        // Con frecuencia de 12 meses, 5 meses atras esta al dia.
        $this->api($this->tokenDe($usuario))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Al día');

        $config = ConfiguracionMantenimiento::first();
        $this->api($this->tokenDe($this->crearUsuario('admin')))->putJson('/api/configuraciones-mantenimiento', [
            'configuraciones' => [['id' => $config->id, 'meses_frecuencia' => 3, 'dias_anticipacion' => 15]],
        ])->assertOk();

        // Con 3 meses, el mismo trabajo pasa a estar vencido.
        $this->api($this->tokenDe($usuario))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Vencido');
    }

    public function test_un_registro_pendiente_de_revision_no_pone_la_unidad_al_dia(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $this->registrarTrabajo($vehiculo, $this->enDias(0), ['revision_estado' => 'Pendiente', 'origen' => 'socio']);

        $this->api($this->tokenDe($usuario))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.resumen', 'Sin registro')
            ->assertJsonCount(1, 'unidades.0.pendientes_revision');
    }

    public function test_el_socio_ve_cada_unidad_por_separado_con_su_propio_estado(): void
    {
        $this->configurarTipoUnico('Cambio de Aceite', 3, 15);
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $alDia = $this->crearVehiculo($socio, ['numero_vehiculo' => '012-01', 'placa' => 'AAA-1111']);
        $this->crearVehiculo($socio, ['numero_vehiculo' => '012-02', 'placa' => 'BBB-2222']);
        $this->registrarTrabajo($alDia, $this->enDias(0));

        $respuesta = $this->api($this->tokenDe($usuario))->getJson('/api/mis-unidades')->assertOk();

        $respuesta->assertJsonCount(2, 'unidades');
        $respuesta->assertJsonPath('unidades.0.placa', 'AAA-1111')->assertJsonPath('unidades.0.resumen', 'Al día');
        $respuesta->assertJsonPath('unidades.1.placa', 'BBB-2222')->assertJsonPath('unidades.1.resumen', 'Sin registro');
    }

    public function test_un_socio_no_ve_las_unidades_de_otro(): void
    {
        $this->configurarTipoUnico();
        [, $usuarioA] = $this->crearSocioConCuenta();
        $socioB = Socio::create(['nombre' => 'Otro Socio', 'cedula' => $this->cedulaValida(2), 'estado' => 'Activo']);
        $this->crearVehiculo($socioB, ['numero_vehiculo' => '012-09', 'placa' => 'ZZZ-9999']);

        $this->api($this->tokenDe($usuarioA))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonCount(0, 'unidades');
    }

    public function test_el_socio_sigue_viendo_sus_unidades_aunque_no_haya_frecuencias_configuradas(): void
    {
        ConfiguracionMantenimiento::query()->delete();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $this->crearVehiculo($socio);

        $this->api($this->tokenDe($usuario))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonCount(1, 'unidades')
            ->assertJsonPath('unidades.0.placa', 'MBC-4650')
            ->assertJsonCount(0, 'unidades.0.mantenimientos');
    }

    public function test_el_seeder_deja_las_frecuencias_listas_sin_pisar_lo_que_el_admin_cambio(): void
    {
        ConfiguracionMantenimiento::query()->delete();

        $this->seed(\Database\Seeders\ConfiguracionMantenimientoSeeder::class);
        $this->assertSame(5, ConfiguracionMantenimiento::count());
        $this->assertSame(3, ConfiguracionMantenimiento::where('tipo_mantenimiento', 'Cambio de Aceite')->value('meses_frecuencia'));

        ConfiguracionMantenimiento::where('tipo_mantenimiento', 'Cambio de Aceite')->update(['meses_frecuencia' => 4]);
        $this->seed(\Database\Seeders\ConfiguracionMantenimientoSeeder::class);

        $this->assertSame(5, ConfiguracionMantenimiento::count());
        $this->assertSame(4, ConfiguracionMantenimiento::where('tipo_mantenimiento', 'Cambio de Aceite')->value('meses_frecuencia'));
    }

    // ------------------------------------- registro que sube el socio

    private function datosRegistro(array $cambios = []): array
    {
        return $cambios + [
            'tipo_mantenimiento' => 'Cambio de Aceite',
            'fecha_mantenimiento' => $this->enDias(0),
            'kilometraje_actual' => 60000,
            'naturaleza' => 'Preventivo',
            'observaciones' => 'Cambio de aceite y filtros en taller del barrio',
            'comprobante' => UploadedFile::fake()->create('factura.pdf', 100, 'application/pdf'),
        ];
    }

    public function test_el_socio_registra_su_mantenimiento_y_queda_pendiente_hasta_que_el_staff_lo_aprueba(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $tokenSocio = $this->tokenDe($usuario);

        $this->api($tokenSocio)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])
            ->assertStatus(201);

        $registro = Mantenimiento::first();
        $this->assertSame('Pendiente', $registro->revision_estado);
        $this->assertSame('socio', $registro->origen);
        $this->assertCount(1, Storage::disk('s3')->allFiles('comprobantes_mantenimiento'));

        // Mientras siga pendiente, la unidad no esta al dia.
        $this->api($tokenSocio)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.resumen', 'Sin registro');

        $this->api($this->tokenDe($this->crearUsuario('operador')))
            ->putJson("/api/mantenimientos/{$registro->id}/aprobar")->assertOk();

        $this->api($tokenSocio)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.resumen', 'Al día');
    }

    public function test_el_staff_rechaza_con_motivo_y_el_socio_lo_ve_y_puede_reenviar(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $tokenSocio = $this->tokenDe($usuario);
        $tokenStaff = $this->tokenDe($this->crearUsuario('operador'));

        $this->api($tokenSocio)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])->assertStatus(201);
        $registro = Mantenimiento::first();

        $this->api($tokenStaff)->putJson("/api/mantenimientos/{$registro->id}/rechazar", [])
            ->assertStatus(422)->assertJsonValidationErrors('motivo_rechazo');

        $this->api($tokenStaff)->putJson("/api/mantenimientos/{$registro->id}/rechazar", [
            'motivo_rechazo' => 'La factura no se lee, vuelve a subirla.',
        ])->assertOk();

        $this->api($tokenSocio)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.rechazados.0.motivo_rechazo', 'La factura no se lee, vuelve a subirla.');

        // Rechazado deja de bloquear: puede volver a enviarlo.
        $this->api($tokenSocio)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])
            ->assertStatus(201);
    }

    public function test_no_se_puede_enviar_dos_veces_el_mismo_tipo_mientras_este_pendiente(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $token = $this->tokenDe($usuario);

        $this->api($token)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])->assertStatus(201);
        $this->api($token)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])->assertStatus(422);
    }

    public function test_un_socio_no_puede_registrar_mantenimiento_en_una_unidad_ajena(): void
    {
        $this->configurarTipoUnico();
        [, $usuarioA] = $this->crearSocioConCuenta();
        $socioB = Socio::create(['nombre' => 'Otro Socio', 'cedula' => $this->cedulaValida(2), 'estado' => 'Activo']);
        $ajeno = $this->crearVehiculo($socioB, ['numero_vehiculo' => '012-09', 'placa' => 'ZZZ-9999']);

        $this->api($this->tokenDe($usuarioA))
            ->post("/api/mis-unidades/{$ajeno->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])
            ->assertStatus(404);
    }

    public function test_socio_y_staff_pueden_registrar_un_trabajo_fuera_del_plan(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $tipoSocio = 'Reparacion del radiador';

        $this->api($this->tokenDe($usuario))
            ->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro([
                'tipo_mantenimiento' => $tipoSocio,
            ]), ['Accept' => 'application/json'])
            ->assertStatus(201)
            ->assertJsonPath('mantenimiento.tipo_mantenimiento', $tipoSocio);

        $this->api($this->tokenDe($this->crearUsuario('operador')))
            ->post('/api/mantenimientos', [
                'vehiculo_id' => $vehiculo->id,
                'tipo_mantenimiento' => 'Cambio de parabrisas',
                'fecha_mantenimiento' => $this->enDias(2),
                'estado' => 'Programado',
                'naturaleza' => 'Correctivo',
            ], ['Accept' => 'application/json'])
            ->assertStatus(201)
            ->assertJsonPath('mantenimiento.tipo_mantenimiento', 'Cambio de parabrisas');

        $this->assertSame(2, Mantenimiento::where('vehiculo_id', $vehiculo->id)->count());
        $this->api($this->tokenDe($usuario))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.mantenimientos.0.tipo', 'Cambio de Aceite');
    }

    public function test_el_registro_del_socio_valida_fecha_tipo_y_respaldo(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $token = $this->tokenDe($usuario);
        $url = "/api/mis-unidades/{$vehiculo->id}/mantenimientos";
        $json = ['Accept' => 'application/json'];

        $this->api($token)->post($url, $this->datosRegistro(['fecha_mantenimiento' => $this->enDias(5)]), $json)
            ->assertStatus(422)->assertJsonValidationErrors('fecha_mantenimiento');

        $this->api($token)->post($url, $this->datosRegistro(['tipo_mantenimiento' => '']), $json)
            ->assertStatus(422)->assertJsonValidationErrors('tipo_mantenimiento');

        $this->api($token)->post($url, $this->datosRegistro(['tipo_mantenimiento' => str_repeat('a', 81)]), $json)
            ->assertStatus(422)->assertJsonValidationErrors('tipo_mantenimiento');

        $this->api($token)->post($url, $this->datosRegistro(['comprobante' => UploadedFile::fake()->create('virus.exe', 10)]), $json)
            ->assertStatus(422)->assertJsonValidationErrors('comprobante');
    }

    public function test_el_kilometraje_del_socio_no_puede_retroceder(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $this->registrarTrabajo($vehiculo, $this->enMeses(-4), ['kilometraje_actual' => 80000]);

        $this->api($this->tokenDe($usuario))
            ->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(['kilometraje_actual' => 50000]), ['Accept' => 'application/json'])
            ->assertStatus(422)->assertJsonValidationErrors('kilometraje_actual');
    }

    // ------------------------------------------------------- permisos

    public function test_solo_el_admin_configura_las_frecuencias(): void
    {
        $this->configurarTipoUnico();
        $config = ConfiguracionMantenimiento::first();
        $cuerpo = ['configuraciones' => [['id' => $config->id, 'meses_frecuencia' => 4, 'dias_anticipacion' => 10]]];

        $this->api($this->tokenDe($this->crearUsuario('operador')))
            ->putJson('/api/configuraciones-mantenimiento', $cuerpo)->assertStatus(403);

        [, $socio] = $this->crearSocioConCuenta();
        $this->api($this->tokenDe($socio))
            ->putJson('/api/configuraciones-mantenimiento', $cuerpo)->assertStatus(403);

        $this->api($this->tokenDe($this->crearUsuario('admin')))
            ->putJson('/api/configuraciones-mantenimiento', $cuerpo)->assertOk();
    }

    public function test_la_frecuencia_solo_acepta_valores_razonables(): void
    {
        $this->configurarTipoUnico();
        $config = ConfiguracionMantenimiento::first();
        $token = $this->tokenDe($this->crearUsuario('admin'));

        foreach ([0, -3, 120] as $meses) {
            $this->api($token)->putJson('/api/configuraciones-mantenimiento', [
                'configuraciones' => [['id' => $config->id, 'meses_frecuencia' => $meses, 'dias_anticipacion' => 15]],
            ])->assertStatus(422)->assertJsonValidationErrors('configuraciones.0.meses_frecuencia');
        }
    }

    public function test_un_socio_no_puede_aprobar_su_propio_mantenimiento(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $token = $this->tokenDe($usuario);

        $this->api($token)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])->assertStatus(201);
        $registro = Mantenimiento::first();

        $this->api($token)->putJson("/api/mantenimientos/{$registro->id}/aprobar")->assertStatus(403);
        $this->assertSame('Pendiente', $registro->fresh()->revision_estado);
    }

    public function test_un_mantenimiento_ya_revisado_no_se_revisa_de_nuevo(): void
    {
        $this->configurarTipoUnico();
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $this->api($this->tokenDe($usuario))->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro(), ['Accept' => 'application/json'])->assertStatus(201);
        $registro = Mantenimiento::first();
        $tokenStaff = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($tokenStaff)->putJson("/api/mantenimientos/{$registro->id}/aprobar")->assertOk();
        $this->api($tokenStaff)->putJson("/api/mantenimientos/{$registro->id}/aprobar")->assertStatus(422);
        $this->api($tokenStaff)->putJson("/api/mantenimientos/{$registro->id}/rechazar", ['motivo_rechazo' => 'Tarde'])->assertStatus(422);
    }

    public function test_lo_que_registra_el_staff_no_pasa_por_revision(): void
    {
        $this->configurarTipoUnico();
        [$socio] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);

        // Aunque intente mandar los campos de revision a mano, se ignoran.
        $this->api($this->tokenDe($this->crearUsuario('admin')))->post('/api/mantenimientos', [
            'vehiculo_id' => $vehiculo->id, 'fecha_mantenimiento' => $this->enDias(0),
            'tipo_mantenimiento' => 'Cambio de Aceite', 'estado' => 'Completado',
            'naturaleza' => 'Preventivo',
            'kilometraje_actual' => 50000, 'observaciones' => 'Cambio de aceite',
            'proximo_mantenimiento_km' => 55000,
            'comprobante' => UploadedFile::fake()->create('factura.pdf', 100, 'application/pdf'),
            'revision_estado' => 'Pendiente', 'origen' => 'socio',
        ], ['Accept' => 'application/json'])->assertStatus(201);

        $registro = Mantenimiento::first();
        $this->assertSame('Aprobado', $registro->revision_estado);
        $this->assertSame('staff', $registro->origen);
    }

    public function test_el_trabajo_del_admin_aparece_en_su_socio_y_refleja_cada_estado(): void
    {
        $this->configurarTipoUnico('Suspension', 12, 30);
        [$socio, $usuarioSocio] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        [$otroSocio, $otroUsuario] = $this->crearSocioConCuenta([
            'cedula' => $this->cedulaValida(2),
            'correo' => 'otro.socio@rapitaxi.test',
        ]);
        $this->crearVehiculo($otroSocio, ['numero_vehiculo' => '012-02', 'placa' => 'ABC-1234']);
        $admin = $this->tokenDe($this->crearUsuario('admin'));
        $socioToken = $this->tokenDe($usuarioSocio);

        $this->api($admin)->postJson('/api/mantenimientos', [
            'vehiculo_id' => $vehiculo->id,
            'fecha_mantenimiento' => $this->enDias(2),
            'tipo_mantenimiento' => 'Suspension',
            'estado' => 'Programado',
            'naturaleza' => 'Correctivo',
        ])->assertCreated();
        $id = Mantenimiento::firstOrFail()->id;

        $this->api($socioToken)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.trabajos_taller.0.id', $id)
            ->assertJsonPath('unidades.0.trabajos_taller.0.estado', 'Programado')
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Sin registro');
        $this->api($this->tokenDe($otroUsuario))->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonCount(1, 'unidades')
            ->assertJsonCount(0, 'unidades.0.trabajos_taller');

        $this->api($admin)->putJson("/api/mantenimientos/{$id}", ['estado' => 'En Proceso'])->assertOk();
        $this->api($socioToken)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.trabajos_taller.0.estado', 'En Proceso')
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Sin registro');

        $this->api($admin)->post("/api/mantenimientos/{$id}", [
            '_method' => 'PUT',
            'estado' => 'Completado',
            'kilometraje_actual' => 50000,
            'observaciones' => 'Trabajo terminado.',
            'comprobante' => UploadedFile::fake()->create('factura.pdf', 100, 'application/pdf'),
        ], ['Accept' => 'application/json'])->assertOk();
        $this->api($socioToken)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.trabajos_taller.0.estado', 'Completado')
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Al día');
    }

    public function test_el_listado_de_taller_filtra_por_estado_en_el_servidor(): void
    {
        [$socio] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        foreach (['Programado', 'En Proceso', 'Completado'] as $estado) {
            $this->registrarTrabajo($vehiculo, $this->enDias(0), ['estado' => $estado]);
        }
        $admin = $this->tokenDe($this->crearUsuario('admin'));

        foreach (['Programado', 'En Proceso', 'Completado'] as $estado) {
            $this->api($admin)->getJson('/api/mantenimientos?estado=' . rawurlencode($estado))
                ->assertOk()
                ->assertJsonPath('total', 1)
                ->assertJsonPath('data.0.estado', $estado);
        }
        $this->api($admin)->getJson('/api/mantenimientos')->assertOk()->assertJsonPath('total', 3);
    }

    public function test_el_socio_puede_avanzar_y_finalizar_un_trabajo_de_su_unidad_con_comprobante(): void
    {
        $this->configurarTipoUnico('Suspension', 12, 30);
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $trabajo = $this->registrarTrabajo($vehiculo, $this->enDias(3), [
            'tipo_mantenimiento' => 'Suspension', 'estado' => 'Programado',
            'origen' => 'staff', 'naturaleza' => 'Correctivo',
        ]);
        $socioToken = $this->tokenDe($usuario);
        $ruta = "/api/mis-unidades/{$vehiculo->id}/mantenimientos/{$trabajo->id}";

        $this->api($socioToken)->putJson($ruta, ['estado' => 'En Proceso'])->assertOk();
        $this->assertSame($this->enDias(0), $trabajo->fresh()->fecha_mantenimiento);
        $this->api($socioToken)->putJson($ruta, ['estado' => 'Completado'])
            ->assertStatus(422)->assertJsonValidationErrors(['kilometraje_actual', 'comprobante']);

        $this->api($socioToken)->post($ruta, [
            '_method' => 'PUT', 'estado' => 'Completado',
            'kilometraje_actual' => 50000,
            'comprobante' => UploadedFile::fake()->create('recibo.pdf', 100, 'application/pdf'),
        ], ['Accept' => 'application/json'])->assertOk()
            ->assertJsonPath('mantenimiento.revision_estado', 'Pendiente');
        $this->assertSame('Suspension', $trabajo->fresh()->observaciones);
        $this->api($socioToken)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.trabajos_taller.0.estado', 'Completado')
            ->assertJsonPath('unidades.0.trabajos_taller.0.revision_estado', 'Pendiente')
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Sin registro');
        $this->api($socioToken)->putJson($ruta, ['estado' => 'Completado'])->assertStatus(422);

        $admin = $this->tokenDe($this->crearUsuario('admin'));
        $this->api($admin)->putJson("/api/mantenimientos/{$trabajo->id}/aprobar")->assertOk();
        $this->api($socioToken)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.mantenimientos.0.estado', 'Al día');
    }

    public function test_el_socio_no_actualiza_un_trabajo_ajeno_y_puede_corregir_un_recibo_rechazado(): void
    {
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        [$otroSocio, $otroUsuario] = $this->crearSocioConCuenta([
            'cedula' => $this->cedulaValida(2), 'correo' => 'otro.socio@rapitaxi.test',
        ]);
        $otroVehiculo = $this->crearVehiculo($otroSocio, ['numero_vehiculo' => '012-02', 'placa' => 'ABC-1234']);
        $trabajo = $this->registrarTrabajo($vehiculo, $this->enDias(0), [
            'tipo_mantenimiento' => 'Suspension', 'estado' => 'En Proceso', 'origen' => 'staff',
        ]);
        $ruta = "/api/mis-unidades/{$vehiculo->id}/mantenimientos/{$trabajo->id}";
        $this->api($this->tokenDe($otroUsuario))->putJson($ruta, ['estado' => 'En Proceso'])->assertNotFound();
        $this->api($this->tokenDe($otroUsuario))->putJson(
            "/api/mis-unidades/{$otroVehiculo->id}/mantenimientos/{$trabajo->id}",
            ['estado' => 'En Proceso']
        )->assertNotFound();

        $socioToken = $this->tokenDe($usuario);
        $admin = $this->tokenDe($this->crearUsuario('admin'));
        $datos = [
            '_method' => 'PUT', 'estado' => 'Completado', 'kilometraje_actual' => 50000,
            'observaciones' => 'Trabajo terminado.',
            'comprobante' => UploadedFile::fake()->create('recibo.pdf', 100, 'application/pdf'),
        ];
        $this->api($socioToken)->post($ruta, $datos, ['Accept' => 'application/json'])->assertOk();
        $this->api($admin)->putJson("/api/mantenimientos/{$trabajo->id}/rechazar", [
            'motivo_rechazo' => 'Recibo ilegible.',
        ])->assertOk();
        $this->api($socioToken)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.trabajos_taller.0.motivo_rechazo', 'Recibo ilegible.');
        $datos['comprobante'] = UploadedFile::fake()->create('recibo-legible.pdf', 100, 'application/pdf');
        $this->api($socioToken)->post($ruta, $datos, ['Accept' => 'application/json'])->assertOk()
            ->assertJsonPath('mantenimiento.revision_estado', 'Pendiente');
        $this->assertNull($trabajo->fresh()->motivo_rechazo);
    }

    public function test_solo_programado_admite_fecha_futura_y_los_otros_estados_usan_hoy(): void
    {
        [$socio] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $admin = $this->tokenDe($this->crearUsuario('admin'));
        $base = [
            'vehiculo_id' => $vehiculo->id, 'tipo_mantenimiento' => 'Suspension',
            'naturaleza' => 'Correctivo',
        ];

        $this->api($admin)->postJson('/api/mantenimientos', $base + [
            'estado' => 'Programado', 'fecha_mantenimiento' => $this->enDias(0),
        ])->assertStatus(422)->assertJsonValidationErrors('fecha_mantenimiento');
        $this->api($admin)->postJson('/api/mantenimientos', $base + [
            'estado' => 'En Proceso', 'fecha_mantenimiento' => $this->enDias(2),
        ])->assertStatus(422)->assertJsonValidationErrors('fecha_mantenimiento');
        $this->api($admin)->postJson('/api/mantenimientos', $base + [
            'estado' => 'En Proceso',
        ])->assertCreated()->assertJsonPath('mantenimiento.fecha_mantenimiento', $this->enDias(0));
        $this->api($admin)->postJson('/api/mantenimientos', $base + [
            'estado' => 'Programado', 'fecha_mantenimiento' => $this->enDias(4),
        ])->assertCreated()->assertJsonPath('mantenimiento.fecha_mantenimiento', $this->enDias(4));
    }

    public function test_los_comprobantes_de_mantenimiento_no_pueden_superar_dos_mb(): void
    {
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $admin = $this->tokenDe($this->crearUsuario('admin'));
        $socioToken = $this->tokenDe($usuario);

        $this->api($admin)->post('/api/mantenimientos', [
            'vehiculo_id' => $vehiculo->id, 'tipo_mantenimiento' => 'Suspension',
            'estado' => 'Completado', 'naturaleza' => 'Correctivo',
            'kilometraje_actual' => 50000, 'observaciones' => 'Trabajo terminado.',
            'comprobante' => UploadedFile::fake()->create('recibo.pdf', 2049, 'application/pdf'),
        ], ['Accept' => 'application/json'])->assertStatus(422)->assertJsonValidationErrors('comprobante');

        $this->api($socioToken)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos", $this->datosRegistro([
            'comprobante' => UploadedFile::fake()->create('recibo.pdf', 2049, 'application/pdf'),
        ]), ['Accept' => 'application/json'])->assertStatus(422)->assertJsonValidationErrors('comprobante');

        $trabajo = $this->registrarTrabajo($vehiculo, $this->enDias(1), [
            'tipo_mantenimiento' => 'Suspension', 'estado' => 'Programado', 'origen' => 'staff',
        ]);
        $this->api($socioToken)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos/{$trabajo->id}", [
            '_method' => 'PUT', 'estado' => 'Completado', 'kilometraje_actual' => 50000,
            'observaciones' => 'Trabajo terminado.',
            'comprobante' => UploadedFile::fake()->create('recibo.pdf', 2049, 'application/pdf'),
        ], ['Accept' => 'application/json'])->assertStatus(422)->assertJsonValidationErrors('comprobante');

        $this->assertSame('Programado', $trabajo->fresh()->estado);
        $this->assertCount(0, Storage::disk('s3')->allFiles('comprobantes_mantenimiento'));
    }

    public function test_el_detalle_registrado_por_admin_se_conserva_al_finalizar_con_recibo(): void
    {
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $admin = $this->tokenDe($this->crearUsuario('admin'));
        $socioToken = $this->tokenDe($usuario);
        $this->api($admin)->postJson('/api/mantenimientos', [
            'vehiculo_id' => $vehiculo->id,
            'tipo_mantenimiento' => 'Cambio de Aceite',
            'fecha_mantenimiento' => $this->enDias(2),
            'estado' => 'Programado', 'naturaleza' => 'Preventivo',
            'kilometraje_actual' => 12000,
            'proximo_mantenimiento_km' => 17000,
            'observaciones' => 'Cambio de aceite y filtro.',
        ])->assertCreated();
        $trabajo = Mantenimiento::firstOrFail();

        $this->api($socioToken)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonPath('unidades.0.trabajos_taller.0.observaciones', 'Cambio de aceite y filtro.')
            ->assertJsonPath('unidades.0.trabajos_taller.0.kilometraje_actual', 12000)
            ->assertJsonPath('unidades.0.trabajos_taller.0.proximo_mantenimiento_km', 17000);

        $this->api($socioToken)->post("/api/mis-unidades/{$vehiculo->id}/mantenimientos/{$trabajo->id}", [
            '_method' => 'PUT', 'estado' => 'Completado',
            'kilometraje_actual' => 12000, 'proximo_mantenimiento_km' => 17000,
            'comprobante' => UploadedFile::fake()->create('recibo.pdf', 100, 'application/pdf'),
        ], ['Accept' => 'application/json'])->assertOk();

        $this->assertSame('Cambio de aceite y filtro.', $trabajo->fresh()->observaciones);
        $this->assertSame('Pendiente', $trabajo->fresh()->revision_estado);
    }

    public function test_dashboard_avisa_los_mantenimientos_que_esperan_aprobacion(): void
    {
        [$socio] = $this->crearSocioConCuenta();
        $vehiculo = $this->crearVehiculo($socio);
        $pendiente = $this->registrarTrabajo($vehiculo, $this->enDias(0), [
            'revision_estado' => 'Pendiente', 'origen' => 'socio',
        ]);
        $this->registrarTrabajo($vehiculo, $this->enDias(-1));
        $eliminado = $this->crearVehiculo($socio, [
            'numero_vehiculo' => '012-02', 'placa' => 'ABC-1234',
        ]);
        $this->registrarTrabajo($eliminado, $this->enDias(0), [
            'revision_estado' => 'Pendiente', 'origen' => 'socio',
        ]);
        $eliminado->delete();
        $admin = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($admin)->getJson('/api/dashboard/stats')->assertOk()
            ->assertJsonPath('mantenimientos_por_aprobar.total', 1)
            ->assertJsonCount(1, 'mantenimientos_por_aprobar.recientes')
            ->assertJsonPath('mantenimientos_por_aprobar.recientes.0.id', $pendiente->id)
            ->assertJsonPath('mantenimientos_por_aprobar.recientes.0.numero_vehiculo', '012-01')
            ->assertJsonMissingPath('mantenimientos_por_aprobar.recientes.0.comprobante_ruta');

        $this->api($admin)->putJson("/api/mantenimientos/{$pendiente->id}/aprobar")->assertOk();
        $this->api($admin)->getJson('/api/dashboard/stats')->assertOk()
            ->assertJsonPath('mantenimientos_por_aprobar.total', 0)
            ->assertJsonCount(0, 'mantenimientos_por_aprobar.recientes');
    }
}
