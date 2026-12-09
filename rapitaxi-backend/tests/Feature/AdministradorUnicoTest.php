<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\AdminUserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class AdministradorUnicoTest extends TestCase
{
    use CreaEscenarioApi, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    public function test_no_se_puede_crear_otro_admin_ni_cambiar_roles_desde_la_edicion(): void
    {
        $admin = $this->crearUsuario('admin');
        $secretaria = $this->crearUsuario('operador');
        $token = $this->tokenDe($admin);

        $this->api($token)->postJson('/api/usuarios', [
            'name' => 'Segundo Administrador', 'email' => 'segundo@rapitaxi.test',
            'password' => 'ClaveSegura123', 'role' => 'admin',
        ])->assertStatus(422)->assertJsonValidationErrors('role');

        $this->api($token)->putJson("/api/usuarios/{$secretaria->id}", [
            'name' => $secretaria->name, 'email' => $secretaria->email, 'role' => 'admin',
        ])->assertStatus(422);
        $this->api($token)->putJson("/api/usuarios/{$admin->id}", [
            'name' => $admin->name, 'email' => $admin->email, 'role' => 'operador',
        ])->assertStatus(422);

        $this->assertSame(1, User::role('admin')->count());
    }

    public function test_transferir_admin_revoca_sesiones_y_permite_eliminar_al_anterior(): void
    {
        $admin = $this->crearUsuario('admin');
        $secretaria = $this->crearUsuario('operador');
        $tokenAdmin = $this->tokenDe($admin);
        $tokenSecretaria = $this->tokenDe($secretaria);

        $this->api($tokenAdmin)->deleteJson("/api/usuarios/{$admin->id}")->assertStatus(422);
        $this->api($tokenAdmin)->putJson("/api/usuarios/{$secretaria->id}/administrador", [])->assertOk();

        $this->assertTrue($admin->fresh()->hasRole('operador'));
        $this->assertTrue($secretaria->fresh()->hasRole('admin'));
        $this->assertSame(1, User::role('admin')->count());
        $this->api($tokenAdmin)->getJson('/api/usuarios')->assertUnauthorized();
        $this->api($tokenSecretaria)->getJson('/api/usuarios')->assertUnauthorized();

        $this->api($this->tokenDe($secretaria))->deleteJson("/api/usuarios/{$admin->id}")->assertOk();
        $this->assertSame(1, User::role('admin')->count());
    }

    public function test_transferencia_rechaza_destinos_invalidos_y_a_secretaria(): void
    {
        $admin = $this->crearUsuario('admin');
        $secretaria = $this->crearUsuario('operador');
        $inactiva = $this->crearUsuario('operador', ['is_active' => false]);
        $socio = $this->crearUsuario('socio');
        $token = $this->tokenDe($admin);

        foreach ([$admin, $inactiva, $socio] as $destino) {
            $this->api($token)->putJson("/api/usuarios/{$destino->id}/administrador", [])->assertStatus(422);
        }
        $this->api($this->tokenDe($secretaria))
            ->putJson("/api/usuarios/{$secretaria->id}/administrador", [])->assertForbidden();
        $this->assertTrue($admin->fresh()->hasRole('admin'));
    }

    public function test_solo_el_admin_recibe_candidatos_activos_para_la_transferencia(): void
    {
        $admin = $this->crearUsuario('admin');
        $secretaria = $this->crearUsuario('operador');
        $this->crearUsuario('operador', ['is_active' => false]);

        $this->api($this->tokenDe($admin))
            ->getJson('/api/usuarios/candidatos-administrador')->assertOk()
            ->assertJsonCount(1)->assertJsonPath('0.id', $secretaria->id);
        $this->api($this->tokenDe($secretaria))
            ->getJson('/api/usuarios/candidatos-administrador')->assertForbidden();
    }

    public function test_el_seeder_no_crea_otro_admin_si_cambio_el_correo_inicial(): void
    {
        $this->crearUsuario('admin');
        $anteriorEmail = $_ENV['ADMIN_EMAIL'] ?? null;
        $anteriorPassword = $_ENV['ADMIN_PASSWORD'] ?? null;
        try {
            $_ENV['ADMIN_EMAIL'] = 'inicial@rapitaxi.test';
            $_ENV['ADMIN_PASSWORD'] = 'ClaveInicial123';
            $this->seed(AdminUserSeeder::class);
            $this->assertSame(1, User::role('admin')->count());
            $this->assertDatabaseMissing('users', ['email' => 'inicial@rapitaxi.test']);
        } finally {
            if ($anteriorEmail === null) unset($_ENV['ADMIN_EMAIL']);
            else $_ENV['ADMIN_EMAIL'] = $anteriorEmail;
            if ($anteriorPassword === null) unset($_ENV['ADMIN_PASSWORD']);
            else $_ENV['ADMIN_PASSWORD'] = $anteriorPassword;
        }
    }

    public function test_una_instalacion_con_dos_admins_puede_eliminar_uno_pero_no_el_ultimo(): void
    {
        $primero = $this->crearUsuario('admin');
        $segundo = $this->crearUsuario('admin');
        $token = $this->tokenDe($primero);

        $this->api($token)->deleteJson("/api/usuarios/{$segundo->id}")->assertOk();
        $this->assertSame(1, User::role('admin')->count());
        $this->api($token)->putJson("/api/usuarios/{$primero->id}/administrador", [])->assertStatus(422);
    }
}
