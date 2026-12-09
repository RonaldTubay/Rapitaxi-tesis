<?php

namespace Tests\Feature;

use App\Models\Vehiculo;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

/**
 * Las abreviaturas con que la matricula imprime el combustible.
 *
 * El transito ecuatoriano abrevia la tecnologia del motor, y una de esas
 * abreviaturas es una trampa: **GAS significa gasolina**, no gas. Quien
 * transcribe ve "GAS" y lo natural es elegir GLP, que es justo lo contrario.
 */
class CombustibleDeLaMatriculaTest extends TestCase
{
    use CreaEscenarioApi;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    /** @return array<string, mixed> */
    private function datos(int $socioId, string $combustible, string $unidad = '012-01'): array
    {
        return [
            'socio_id' => $socioId,
            'numero_vehiculo' => $unidad,
            'placa' => 'MBC-46' . substr($unidad, -2),
            'marca' => 'KIA',
            'tipo_vehiculo' => 'Sedán',
            'combustible' => $combustible,
            'anio_fabricacion' => 2020,
        ];
    }

    /**
     * @return array<string, array{0: string, 1: string}>
     */
    public static function abreviaturas(): array
    {
        return [
            'GAS es gasolina, no gas' => ['GAS', 'Gasolina'],
            'DIE' => ['DIE', 'Diesel'],
            'DIESEL' => ['DIESEL', 'Diesel'],
            'MET' => ['MET', 'GLP'],
            'GAS MET' => ['GAS MET', 'GLP'],
            'ELE' => ['ELE', 'Eléctrico'],
            'sin tilde' => ['ELECTRICO', 'Eléctrico'],
            'con tilde' => ['ELÉCTRICO', 'Eléctrico'],
            'HIBRIDO' => ['HIBRIDO', 'Híbrido'],
            'minusculas' => ['gas', 'Gasolina'],
            'con espacios' => ['  diesel  ', 'Diesel'],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('abreviaturas')]
    public function test_la_abreviatura_del_papel_se_guarda_como_el_valor_del_sistema(string $escrito, string $esperado): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datos($socio->id, $escrito))
            ->assertCreated();

        $this->assertSame($esperado, Vehiculo::firstOrFail()->combustible);
    }

    // El valor completo sigue funcionando: quien escribe "Gasolina" a mano no
    // debe notar ningun cambio.
    public function test_el_nombre_completo_sigue_valiendo(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datos($socio->id, 'Gasolina'))
            ->assertCreated();

        $this->assertSame('Gasolina', Vehiculo::firstOrFail()->combustible);
    }

    public function test_un_combustible_que_no_existe_se_sigue_rechazando(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $this->api($token)->postJson('/api/vehiculos', $this->datos($socio->id, 'Vapor'))
            ->assertStatus(422)->assertJsonValidationErrors('combustible');

        $this->assertSame(0, Vehiculo::count());
    }

    public function test_tambien_al_editar(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $socio = $this->crearSocio();

        $id = $this->api($token)->postJson('/api/vehiculos', $this->datos($socio->id, 'Gasolina'))
            ->assertCreated()->json('vehiculo.id');

        $this->api($token)->putJson("/api/vehiculos/{$id}", $this->datos($socio->id, 'MET'))
            ->assertOk();

        $this->assertSame('GLP', Vehiculo::findOrFail($id)->combustible);
    }
}
