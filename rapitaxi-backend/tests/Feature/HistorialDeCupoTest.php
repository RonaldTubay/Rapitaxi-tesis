<?php

namespace Tests\Feature;

use App\Models\Expediente;
use App\Models\Socio;
use App\Models\Traspaso;
use App\Models\Vehiculo;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

/**
 * La carga de las cesiones anteriores a la digitalizacion.
 *
 * Un cupo se vende: la carpeta 012-53 del archivo fisico guarda la cesion de
 * Tito a Alvaro y la de Alvaro a Angel. El sistema sabia registrar el traspaso
 * SIGUIENTE, pero no los que ya habian ocurrido, porque tomaba siempre al dueño
 * actual como cedente y exigia fechas crecientes.
 *
 * Aqui se comprueba lo contrario: que la cadena se pueda escribir hacia atras,
 * que no mienta y que no toque al dueño actual de la unidad.
 */
class HistorialDeCupoTest extends TestCase
{
    use CreaEscenarioApi;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    private function historico(string $nombre, int $secuencia): Socio
    {
        return Socio::create([
            'nombre' => $nombre,
            'cedula' => $this->cedulaValida(800 + $secuencia),
            'estado' => 'Inactivo',
            'historico' => true,
        ]);
    }

    private function actaDe(Socio $socio): Expediente
    {
        return Expediente::create([
            'socio_id' => $socio->id,
            'nombre_documento' => 'Carta de cesión de ' . $socio->nombre,
            'tipo_documento' => 'pdf',
            'tipo_expediente' => 'cesion',
            'ruta_archivo' => 'expedientes/cesion-' . $socio->id . '.pdf',
        ]);
    }

    public function test_carga_la_cadena_de_un_cupo_vendido_dos_veces_sin_tocar_al_dueno_actual(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $tito = $this->historico('Tito Zambrano', 1);
        $alvaro = $this->historico('Alvaro Piloso', 2);
        $angel = $this->crearSocio(['nombre' => 'Angel Moreira']);
        $unidad = $this->crearVehiculo($angel, ['numero_vehiculo' => '012-53']);

        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $tito->id,
                    'fecha_traspaso' => $this->enAnios(-12),
                    'sin_acta' => true,
                    'observaciones' => 'Primer dueño según el libro de la compañía.',
                ],
                [
                    'socio_anterior_id' => $tito->id,
                    'socio_nuevo_id' => $alvaro->id,
                    'fecha_traspaso' => $this->enAnios(-8),
                    'expediente_id' => $this->actaDe($tito)->id,
                    'numero_resolucion' => 'RES-2018-014',
                ],
                [
                    'socio_anterior_id' => $alvaro->id,
                    'socio_nuevo_id' => $angel->id,
                    'fecha_traspaso' => $this->enAnios(-4),
                    'expediente_id' => $this->actaDe($alvaro)->id,
                ],
            ],
        ])->assertOk();

        $this->assertSame(3, Traspaso::where('vehiculo_id', $unidad->id)->count());

        // Lo esencial: cargar historia NO mueve el cupo. La unidad sigue siendo
        // de quien ya era, y la cadena simplemente explica como llego ahi.
        $this->assertSame($angel->id, $unidad->fresh()->socio_id);

        $historial = $this->api($token)->getJson("/api/vehiculos/{$unidad->id}/traspasos")->assertOk();
        $historial->assertJsonPath('cadena_coherente', true);
    }

    public function test_rechaza_una_cadena_rota(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $tito = $this->historico('Tito Zambrano', 3);
        $alvaro = $this->historico('Alvaro Piloso', 4);
        $angel = $this->crearSocio(['nombre' => 'Angel Moreira']);
        $unidad = $this->crearVehiculo($angel);

        // Falta el eslabon que explica como Alvaro recibio el cupo de Tito.
        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $tito->id,
                    'fecha_traspaso' => $this->enAnios(-10),
                    'sin_acta' => true,
                    'observaciones' => 'Primer dueño.',
                ],
                [
                    'socio_anterior_id' => $alvaro->id,
                    'socio_nuevo_id' => $angel->id,
                    'fecha_traspaso' => $this->enAnios(-3),
                    'sin_acta' => true,
                    'observaciones' => 'Acta no digitalizada.',
                ],
            ],
        ])->assertStatus(422)->assertJsonFragment(['message' => 'El historial no forma una cadena coherente.']);

        $this->assertSame(0, Traspaso::count(), 'una cadena rota no deja nada escrito');
    }

    public function test_rechaza_una_cadena_que_no_termina_en_el_dueno_actual(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $tito = $this->historico('Tito Zambrano', 5);
        $alvaro = $this->historico('Alvaro Piloso', 6);
        $angel = $this->crearSocio(['nombre' => 'Angel Moreira']);
        $unidad = $this->crearVehiculo($angel);

        // La cadena deja el cupo en manos de Alvaro, pero la unidad es de Angel.
        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $tito->id,
                    'fecha_traspaso' => $this->enAnios(-10),
                    'sin_acta' => true,
                    'observaciones' => 'Primer dueño.',
                ],
                [
                    'socio_anterior_id' => $tito->id,
                    'socio_nuevo_id' => $alvaro->id,
                    'fecha_traspaso' => $this->enAnios(-5),
                    'sin_acta' => true,
                    'observaciones' => 'Acta no digitalizada.',
                ],
            ],
        ])->assertStatus(422);

        $this->assertSame(0, Traspaso::count());
    }

    public function test_la_asignacion_inicial_cede_el_sitio_a_la_cadena_real(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $alvaro = $this->historico('Alvaro Piloso', 7);
        $angel = $this->crearSocio(['nombre' => 'Angel Moreira']);

        // Al registrar la unidad, el sistema escribe un punto de partida: que
        // la unidad es de Angel desde la fecha declarada.
        $this->api($token)->postJson('/api/vehiculos', [
            'socio_id' => $angel->id,
            'numero_vehiculo' => '012-53',
            'placa' => 'XYZ-9876',
            'marca' => 'KIA',
            'tipo_vehiculo' => 'Sedán',
            'combustible' => 'Gasolina',
            'anio_fabricacion' => 2019,
            'fecha_ingreso' => $this->enAnios(-4),
        ])->assertCreated();

        $unidad = Vehiculo::firstOrFail();
        $inicial = Traspaso::firstOrFail();

        $this->assertTrue($inicial->es_historico, 'el punto de partida es una suposicion, no un traspaso presenciado');
        $this->assertSame($this->enAnios(-4), $inicial->fecha_traspaso->toDateString());

        // Cuando aparece la carpeta con la cesion real, esa suposicion sobra.
        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $alvaro->id,
                    'fecha_traspaso' => $this->enAnios(-9),
                    'sin_acta' => true,
                    'observaciones' => 'Primer dueño según el libro.',
                ],
                [
                    'socio_anterior_id' => $alvaro->id,
                    'socio_nuevo_id' => $angel->id,
                    'fecha_traspaso' => $this->enAnios(-4),
                    'expediente_id' => $this->actaDe($alvaro)->id,
                ],
            ],
        ])->assertOk();

        $this->assertSame(2, Traspaso::count(), 'la asignacion inicial fue reemplazada, no sumada');
        $this->assertNull(Traspaso::find($inicial->id));
    }

    public function test_los_traspasos_ocurridos_bajo_el_sistema_no_se_borran(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $alvaro = $this->historico('Alvaro Piloso', 8);
        $angel = $this->crearSocio(['nombre' => 'Angel Moreira']);
        $nuevo = $this->crearSocio(['nombre' => 'Dueño Nuevo']);
        $unidad = $this->crearVehiculo($angel);

        // Un traspaso real, registrado el dia que ocurrio: la unidad pasa a Nuevo.
        $this->api($token)->postJson("/api/vehiculos/{$unidad->id}/traspasos", [
            'socio_nuevo_id' => $nuevo->id,
            'fecha_traspaso' => $this->enDias(0),
            'sin_acta' => true,
            'observaciones' => 'Acta pendiente de digitalizar.',
        ])->assertCreated();

        $real = Traspaso::where('es_historico', false)->firstOrFail();

        // Ahora se carga la historia previa, que debe encajar con ese traspaso.
        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $alvaro->id,
                    'fecha_traspaso' => $this->enAnios(-9),
                    'sin_acta' => true,
                    'observaciones' => 'Primer dueño según el libro.',
                ],
                [
                    'socio_anterior_id' => $alvaro->id,
                    'socio_nuevo_id' => $angel->id,
                    'fecha_traspaso' => $this->enAnios(-4),
                    'expediente_id' => $this->actaDe($alvaro)->id,
                ],
            ],
        ])->assertOk();

        $this->assertNotNull($real->fresh(), 'lo ocurrido bajo el sistema es inmutable');
        $this->assertSame(3, Traspaso::count());
        $this->assertSame($nuevo->id, $unidad->fresh()->socio_id);
    }

    public function test_un_socio_historico_se_registra_sin_correo_y_no_cuenta_como_moroso(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        // De quien cedio su cupo en 2014 se tiene la cedula, no el correo.
        $this->api($token)->postJson('/api/socios', [
            'nombre' => 'Tito Zambrano',
            'cedula' => $this->cedulaValida(900),
            'estado' => 'Inactivo',
            'historico' => true,
        ])->assertCreated();

        $tito = Socio::where('nombre', 'Tito Zambrano')->firstOrFail();

        $this->assertTrue($tito->historico);
        $this->assertSame('No aplica', $tito->estado_pago_actual);

        // Y no estorba en la pantalla de socios.
        $listado = $this->api($token)->getJson('/api/socios')->assertOk();
        $this->assertNotContains('Tito Zambrano', array_column($listado->json('data'), 'nombre'));

        // Salvo que se pidan a proposito, que es lo que hara la pantalla del
        // historial para poder nombrar a quien cedio el cupo.
        $conHistoricos = $this->api($token)->getJson('/api/socios?incluir_historicos=1')->assertOk();
        $this->assertContains('Tito Zambrano', array_column($conHistoricos->json('data'), 'nombre'));
    }

    public function test_un_socio_historico_no_puede_ser_dueno_de_una_unidad(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $tito = $this->historico('Tito Zambrano', 9);

        $this->api($token)->postJson('/api/vehiculos', [
            'socio_id' => $tito->id,
            'numero_vehiculo' => '012-53',
            'placa' => 'XYZ-9876',
            'marca' => 'KIA',
            'tipo_vehiculo' => 'Sedán',
            'combustible' => 'Gasolina',
            'anio_fabricacion' => 2019,
        ])->assertStatus(422)->assertJsonValidationErrors('socio_id');

        // Ni recibirla en un traspaso de hoy.
        $angel = $this->crearSocio();
        $unidad = $this->crearVehiculo($angel);

        $this->api($token)->postJson("/api/vehiculos/{$unidad->id}/traspasos", [
            'socio_nuevo_id' => $tito->id,
            'fecha_traspaso' => $this->enDias(0),
            'sin_acta' => true,
            'observaciones' => 'Acta pendiente.',
        ])->assertStatus(422)->assertJsonValidationErrors('socio_nuevo_id');
    }

    public function test_solo_el_admin_reescribe_el_historial(): void
    {
        $token = $this->tokenDe($this->crearUsuario('operador'));
        $angel = $this->crearSocio();
        $unidad = $this->crearVehiculo($angel);

        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [],
        ])->assertStatus(403);
    }

    public function test_ninguna_cesion_puede_tener_fecha_futura(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $angel = $this->crearSocio();
        $unidad = $this->crearVehiculo($angel);

        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $angel->id,
                    'fecha_traspaso' => $this->enDias(1),
                    'sin_acta' => true,
                    'observaciones' => 'Acta pendiente.',
                ],
            ],
        ])->assertStatus(422)->assertJsonValidationErrors('traspasos.0.fecha_traspaso');
    }

    public function test_cada_cesion_exige_acta_o_explicacion_de_su_ausencia(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $angel = $this->crearSocio();
        $unidad = $this->crearVehiculo($angel);

        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $angel->id,
                    'fecha_traspaso' => $this->enAnios(-2),
                ],
            ],
        ])->assertStatus(422);

        $this->assertSame(0, Traspaso::count());
    }

    // El acta tiene que poder acreditar con que resolucion llego el cupo a
    // manos de su dueño actual. El dato estaba en la tabla desde el principio,
    // pero el cuadro maestro no lo traia.
    public function test_el_cuadro_maestro_cita_la_resolucion_del_traspaso_vigente(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $alvaro = $this->historico('Alvaro Piloso', 10);
        $angel = $this->crearSocio(['nombre' => 'Angel Moreira']);
        $unidad = $this->crearVehiculo($angel, ['numero_vehiculo' => '012-53']);

        $this->api($token)->putJson("/api/vehiculos/{$unidad->id}/historial", [
            'traspasos' => [
                [
                    'socio_anterior_id' => null,
                    'socio_nuevo_id' => $alvaro->id,
                    'fecha_traspaso' => $this->enAnios(-9),
                    'numero_resolucion' => 'RES-VIEJA-001',
                    'sin_acta' => true,
                    'observaciones' => 'Primer dueño.',
                ],
                [
                    'socio_anterior_id' => $alvaro->id,
                    'socio_nuevo_id' => $angel->id,
                    'fecha_traspaso' => $this->enAnios(-2),
                    'numero_resolucion' => 'RES-2024-077',
                    'expediente_id' => $this->actaDe($alvaro)->id,
                ],
            ],
        ])->assertOk();

        $fila = collect($this->api($token)->getJson('/api/reportes/cuadro-maestro')->assertOk()->json())
            ->firstWhere('numero_vehiculo', '012-53');

        // La vigente es la ultima, no la primera que se registro.
        $this->assertSame('RES-2024-077', $fila['resolucion_traspaso']);
    }

    public function test_una_unidad_sin_traspasos_no_rompe_el_cuadro_maestro(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $angel = $this->crearSocio();
        $this->crearVehiculo($angel, ['numero_vehiculo' => '012-07']);

        $fila = collect($this->api($token)->getJson('/api/reportes/cuadro-maestro')->assertOk()->json())
            ->firstWhere('numero_vehiculo', '012-07');

        $this->assertNull($fila['resolucion_traspaso']);
    }

    // No toda carpeta guarda copia de la cedula del cedente: en la 012-53 esta
    // la de Angel y la de Fatima, pero de Tito solo hay la carta de cesion.
    // Exigirla dejaria carpetas enteras sin poder digitalizar.
    public function test_un_historico_se_registra_sin_cedula(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($token)->postJson('/api/socios', [
            'nombre' => 'Tito Zambrano',
            'estado' => 'Inactivo',
            'historico' => true,
        ])->assertCreated();

        $this->assertDatabaseHas('socios', ['nombre' => 'Tito Zambrano', 'cedula' => null]);
    }

    public function test_la_cedula_de_un_historico_si_viene_se_valida(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($token)->postJson('/api/socios', [
            'nombre' => 'Tito Zambrano',
            'cedula' => '1234567890',
            'estado' => 'Inactivo',
            'historico' => true,
        ])->assertStatus(422)->assertJsonValidationErrors('cedula');
    }

    // Al socio operativo se le sigue exigiendo: es quien aporta y quien firma.
    public function test_un_socio_normal_sigue_necesitando_cedula(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($token)->postJson('/api/socios', [
            'nombre' => 'Socio Nuevo',
            'correo' => 'nuevo@rapitaxi.test',
            'estado' => 'Activo',
        ])->assertStatus(422)->assertJsonValidationErrors('cedula');
    }
}
