<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class MensajesDeValidacionTest extends TestCase
{
    use CreaEscenarioApi;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    public function test_la_regla_de_contrasena_devuelve_su_error_en_espanol(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($token)->postJson('/api/usuarios', [
            'name' => 'Secretaria de Prueba',
            'email' => 'secretaria@rapitaxi.test',
            'password' => '12345678',
            'role' => 'operador',
        ])->assertStatus(422)
            ->assertJsonPath('errors.password.0', 'Debes incluir al menos una letra en la contraseña.');
    }

    public function test_un_campo_obligatorio_tambien_se_informa_en_espanol(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($token)->postJson('/api/usuarios', [
            'name' => 'Secretaria de Prueba',
            'email' => 'secretaria@rapitaxi.test',
            'role' => 'operador',
        ])->assertStatus(422)
            ->assertJsonPath('errors.password.0', 'Debes completar la contraseña.');
    }
}
