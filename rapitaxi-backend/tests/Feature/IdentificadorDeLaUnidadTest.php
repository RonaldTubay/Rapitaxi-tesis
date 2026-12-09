<?php

namespace Tests\Feature;

use App\Models\Vehiculo;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

/**
 * Una unidad se identifica por su placa O por su RAMV.
 *
 * La resolucion de habilitacion encabeza esa casilla como "PLACA O RAMV": un
 * vehiculo recien comprado todavia no esta matriculado y no tiene placa, solo
 * el RAMV. En el archivo de la compania hay al menos una unidad asi: la 012-02,
 * un KIA 2026 con RAMV T03416489 y las dos fechas de matricula en blanco.
 */
class IdentificadorDeLaUnidadTest extends TestCase
{
    use CreaEscenarioApi;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    /** @return array<string, mixed> */
    private function datosBase(int $socioId): array
    {
        return [
            'socio_id' => $socioId,
            'numero_vehiculo' => '012-02',
            'marca' => 'KIA',
            'tipo_vehiculo' => 'Sedán',
            'combustible' => 'Gasolina',
            'anio_fabricacion' => 2026,
        ];
    }

    public function test_una_unidad_sin_matricular_se_registra_con_su_ramv(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($socio->id) + [
            'ramv' => 'T03416489',
        ])->assertCreated();

        $this->assertDatabaseHas('vehiculos', [
            'numero_vehiculo' => '012-02',
            'placa' => null,
            'ramv' => 'T03416489',
        ]);

        // Sin matricula, su vigencia no es "vencida" sino que no existe.
        $unidad = Vehiculo::firstOrFail();
        $this->assertSame(Vehiculo::MATRICULA_SIN_REGISTRAR, $unidad->estado_matricula);
        $this->assertSame('T03416489', $unidad->identificador);
    }

    public function test_la_unidad_con_placa_sigue_registrandose_igual(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($socio->id) + [
            'placa' => 'MBC-4650',
        ])->assertCreated();

        $this->assertSame('MBC-4650', Vehiculo::firstOrFail()->identificador);
    }

    public function test_hace_falta_la_placa_o_el_ramv(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($socio->id))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['placa', 'ramv']);

        $this->assertSame(0, Vehiculo::count());
    }

    public function test_el_ramv_no_se_repite_entre_unidades_vivas(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $uno = $this->crearSocio();
        $otro = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($uno->id) + [
            'ramv' => 'T03416489',
        ])->assertCreated();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($otro->id) + [
            'numero_vehiculo' => '012-03',
            'ramv' => 'T03416489',
        ])->assertStatus(422)->assertJsonValidationErrors('ramv');
    }

    // Al matricularse, la unidad recibe su placa y conserva el RAMV: es el
    // numero con el que figura en la resolucion de habilitacion ya emitida.
    public function test_al_matricularse_recibe_la_placa_y_conserva_el_ramv(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $id = $this->api($token)->postJson('/api/vehiculos', $this->datosBase($socio->id) + [
            'ramv' => 'T03416489',
        ])->assertCreated()->json('vehiculo.id');

        $this->api($token)->putJson("/api/vehiculos/{$id}", $this->datosBase($socio->id) + [
            'ramv' => 'T03416489',
            'placa' => 'MBC-4650',
            'fecha_matricula' => $this->enDias(-10),
            'fecha_caducidad_matricula' => $this->enAnios(1),
        ])->assertOk();

        $unidad = Vehiculo::findOrFail($id);

        $this->assertSame('MBC-4650', $unidad->placa);
        $this->assertSame('T03416489', $unidad->ramv, 'el RAMV no se borra al matricular');
        // Con placa, la unidad se nombra por su placa.
        $this->assertSame('MBC-4650', $unidad->identificador);
    }

    public function test_el_buscador_encuentra_por_ramv(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($socio->id) + [
            'ramv' => 'T03416489',
        ])->assertCreated();

        $resultado = $this->api($token)->getJson('/api/vehiculos?search=T034164')->assertOk();

        $this->assertCount(1, $resultado->json('data'));
    }

    public function test_el_ramv_se_guarda_en_mayusculas(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($socio->id) + [
            'ramv' => '  t03416489 ',
        ])->assertCreated();

        $this->assertDatabaseHas('vehiculos', ['ramv' => 'T03416489']);
    }

    public function test_el_acta_imprime_el_ramv_cuando_no_hay_placa(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datosBase($socio->id) + [
            'ramv' => 'T03416489',
        ])->assertCreated();

        $fila = collect($this->api($token)->getJson('/api/reportes/cuadro-maestro')->assertOk()->json())
            ->firstWhere('numero_vehiculo', '012-02');

        $this->assertNull($fila['placa']);
        $this->assertSame('T03416489', $fila['ramv']);
    }
}
