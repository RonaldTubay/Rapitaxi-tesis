<?php

namespace Tests\Feature;

use App\Models\Cupo;
use App\Models\Traspaso;
use App\Models\Vehiculo;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class CupoSinVehiculoTest extends TestCase
{
    use CreaEscenarioApi, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    public function test_un_socio_puede_tener_varios_cupos_sin_crear_vehiculos(): void
    {
        $token = $this->tokenDe($this->crearUsuario('operador'));
        $socio = $this->crearSocio();

        foreach (['012-44', '012-45'] as $numero) {
            $this->api($token)->postJson('/api/cupos', [
                'numero' => $numero, 'socio_id' => $socio->id, 'fecha_asignacion' => $this->enDias(-30),
            ])->assertCreated()->assertJsonPath('cupo.vehiculo', null);
        }

        $this->assertSame(2, Cupo::where('socio_id', $socio->id)->count());
        $this->assertSame(0, Vehiculo::count());
        $this->api($token)->getJson('/api/dashboard/stats')->assertOk()->assertJsonPath('kpis.flota_total', 0);
        $cuadro = $this->api($token)->getJson('/api/reportes/cuadro-maestro')->assertOk()->json();
        $this->assertSame(['012-44', '012-45'], array_column($cuadro, 'numero_vehiculo'));
        $this->assertNull($cuadro[0]['placa']);
    }

    public function test_el_portal_muestra_los_cupos_sin_auto_sin_exigir_mantenimiento(): void
    {
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $tokenSocio = $this->tokenDe($usuario);
        $tokenAdmin = $this->tokenDe($this->crearUsuario('admin'));
        foreach (['012-44', '012-45'] as $numero) {
            $this->api($tokenAdmin)->postJson('/api/cupos', [
                'numero' => $numero, 'socio_id' => $socio->id,
            ])->assertCreated();
        }

        $this->api($tokenSocio)->getJson('/api/mi-perfil')->assertOk()
            ->assertJsonCount(2, 'cupos')->assertJsonCount(0, 'vehiculos');
        $this->api($tokenSocio)->getJson('/api/mis-unidades')->assertOk()
            ->assertJsonCount(2, 'cupos_sin_vehiculo')->assertJsonCount(0, 'unidades');
    }

    public function test_el_vehiculo_se_vincula_a_un_cupo_existente_sin_crear_otro(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();
        $cupo = $this->api($token)->postJson('/api/cupos', [
            'numero' => '012-44', 'socio_id' => $socio->id,
        ])->assertCreated()->json('cupo');

        $this->api($token)->postJson('/api/vehiculos', [
            'cupo_id' => $cupo['id'], 'placa' => 'MBC-4650', 'marca' => 'KIA',
            'tipo_vehiculo' => 'Sedán', 'combustible' => 'Gasolina', 'anio_fabricacion' => 2020,
        ])->assertCreated()->assertJsonPath('vehiculo.numero_vehiculo', '012-44')
            ->assertJsonPath('vehiculo.socio_id', $socio->id);

        $this->assertSame(1, Cupo::count());
        $this->assertSame(1, Vehiculo::count());
        $this->assertSame(1, Traspaso::where('cupo_id', $cupo['id'])->count());
    }

    public function test_un_formulario_que_envia_socio_y_numero_reutiliza_su_cupo_sin_auto(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();
        $cupo = $this->api($token)->postJson('/api/cupos', [
            'numero' => '012-65', 'socio_id' => $socio->id,
        ])->assertCreated()->json('cupo');

        $this->api($token)->postJson('/api/vehiculos', [
            'socio_id' => $socio->id, 'numero_vehiculo' => '012-65',
            'placa' => 'GSE-4690', 'marca' => 'NISSAN',
            'tipo_vehiculo' => 'Sedán', 'combustible' => 'Gasolina', 'anio_fabricacion' => 2012,
        ])->assertCreated()->assertJsonPath('vehiculo.cupo_id', $cupo['id']);

        $this->assertSame(1, Cupo::count());
        $this->assertSame(1, Vehiculo::count());
        $this->assertSame(1, Traspaso::where('cupo_id', $cupo['id'])->count());
    }

    public function test_el_traspaso_del_cupo_sin_auto_conserva_historia_y_no_cambia_la_flota(): void
    {
        $token = $this->tokenDe($this->crearUsuario('operador'));
        $saliente = $this->crearSocio();
        $entrante = $this->crearSocio();
        $cupo = $this->api($token)->postJson('/api/cupos', [
            'numero' => '012-44', 'socio_id' => $saliente->id, 'fecha_asignacion' => $this->enDias(-30),
        ])->assertCreated()->json('cupo');

        $this->api($token)->postJson("/api/cupos/{$cupo['id']}/traspasos", [
            'socio_nuevo_id' => $entrante->id, 'fecha_traspaso' => $this->enDias(0),
            'sin_acta' => true, 'observaciones' => 'La carta todavía no está digitalizada.',
        ])->assertCreated();

        $this->assertSame($entrante->id, Cupo::find($cupo['id'])->socio_id);
        $this->assertSame(2, Traspaso::where('cupo_id', $cupo['id'])->count());
        $this->assertSame(0, Vehiculo::count());
        $this->api($token)->getJson("/api/cupos/{$cupo['id']}/traspasos")
            ->assertOk()->assertJsonPath('traspasos.0.socio_nuevo_id', $entrante->id);
    }

    public function test_un_numero_de_cupo_no_se_repite(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();
        $datos = ['numero' => '012-44', 'socio_id' => $socio->id];
        $this->api($token)->postJson('/api/cupos', $datos)->assertCreated();
        $this->api($token)->postJson('/api/cupos', $datos)->assertUnprocessable()
            ->assertJsonValidationErrors('numero');
    }

    public function test_traspasar_un_cupo_con_auto_actualiza_ambos_titulares(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $saliente = $this->crearSocio();
        $entrante = $this->crearSocio();
        $cupo = $this->api($token)->postJson('/api/cupos', [
            'numero' => '012-44', 'socio_id' => $saliente->id,
        ])->assertCreated()->json('cupo');
        $vehiculo = $this->api($token)->postJson('/api/vehiculos', [
            'cupo_id' => $cupo['id'], 'placa' => 'MBC-4650', 'marca' => 'KIA',
            'tipo_vehiculo' => 'Sedán', 'combustible' => 'Gasolina', 'anio_fabricacion' => 2020,
        ])->assertCreated()->json('vehiculo');

        $this->api($token)->postJson("/api/cupos/{$cupo['id']}/traspasos", [
            'socio_nuevo_id' => $entrante->id, 'fecha_traspaso' => $this->enDias(0),
            'sin_acta' => true, 'observaciones' => 'Carta pendiente de digitalizar.',
        ])->assertCreated();

        $this->assertSame($entrante->id, Cupo::find($cupo['id'])->socio_id);
        $this->assertSame($entrante->id, Vehiculo::find($vehiculo['id'])->socio_id);
        $this->api($token)->getJson("/api/vehiculos/{$vehiculo['id']}/traspasos")
            ->assertOk()->assertJsonCount(2, 'traspasos');
    }
}
