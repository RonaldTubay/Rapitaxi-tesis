<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password as PasswordBroker;
use Spatie\Activitylog\Models\Activity;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class RestablecerContrasenaSocioAdminTest extends TestCase
{
    use CreaEscenarioApi, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    public function test_el_admin_cambia_la_clave_de_un_socio_y_cierra_sus_sesiones(): void
    {
        $admin = $this->crearUsuario('admin');
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $usuario->update(['password' => 'ContrasenaAnterior.2026']);
        $tokenSocio = $this->tokenDe($usuario);
        $tokenAdmin = $this->tokenDe($admin);
        $enlaceAnterior = PasswordBroker::broker()->createToken($usuario);
        $this->assertTrue(PasswordBroker::broker()->tokenExists($usuario, $enlaceAnterior));
        $this->api($tokenSocio)->getJson('/api/mi-perfil')->assertOk();

        $respuesta = $this->api($tokenAdmin)->withHeader('User-Agent', 'RapiTaxiAdminTest')
            ->putJson("/api/socios/{$socio->id}/cuenta/contrasena", [
                'password' => 'ContrasenaNueva.2026',
                'password_confirmation' => 'ContrasenaNueva.2026',
            ])->assertOk();

        $this->assertTrue(Hash::check('ContrasenaNueva.2026', $usuario->fresh()->password));
        $this->assertFalse(Hash::check('ContrasenaAnterior.2026', $usuario->fresh()->password));
        $this->assertSame(0, $usuario->tokens()->count());
        $this->assertFalse(PasswordBroker::broker()->tokenExists($usuario, $enlaceAnterior));
        $this->api($tokenSocio)->getJson('/api/mi-perfil')->assertUnauthorized();
        $this->api($tokenAdmin)->getJson('/api/socios')->assertOk();
        $this->api()->postJson('/api/login', [
            'email' => $usuario->email, 'password' => 'ContrasenaAnterior.2026',
        ])->assertUnprocessable();
        $this->api()->postJson('/api/login', [
            'email' => $usuario->email, 'password' => 'ContrasenaNueva.2026',
        ])->assertOk();
        $this->assertStringNotContainsString('ContrasenaNueva.2026', $respuesta->getContent());
        $this->assertStringNotContainsString('password', $respuesta->getContent());

        $actividad = Activity::where('log_name', 'usuarios')
            ->where('description', 'Contraseña de socio restablecida por administrador')
            ->firstOrFail();
        $this->assertSame($admin->id, $actividad->causer_id);
        $this->assertSame($usuario->id, $actividad->subject_id);
        $this->assertSame($socio->id, $actividad->properties->get('socio_id'));
        $this->assertSame('127.0.0.1', $actividad->properties->get('ip'));
        $this->assertSame('RapiTaxiAdminTest', $actividad->properties->get('user_agent'));
        $this->assertStringNotContainsString('ContrasenaNueva.2026', $actividad->properties->toJson());
    }

    public function test_operador_y_socio_no_pueden_cambiar_la_clave_de_otro_socio(): void
    {
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $claveOriginal = $usuario->password;
        $datos = ['password' => 'ContrasenaNueva.2026', 'password_confirmation' => 'ContrasenaNueva.2026'];

        $this->api()->putJson("/api/socios/{$socio->id}/cuenta/contrasena", $datos)->assertUnauthorized();
        $this->api($this->tokenDe($this->crearUsuario('operador')))
            ->putJson("/api/socios/{$socio->id}/cuenta/contrasena", $datos)->assertForbidden();
        $this->api($this->tokenDe($usuario))
            ->putJson("/api/socios/{$socio->id}/cuenta/contrasena", $datos)->assertForbidden();

        $this->assertSame($claveOriginal, $usuario->fresh()->password);
    }

    public function test_la_clave_nueva_debe_ser_solida_y_confirmada(): void
    {
        [$socio, $usuario] = $this->crearSocioConCuenta();
        $tokenAdmin = $this->tokenDe($this->crearUsuario('admin'));
        $claveOriginal = $usuario->password;

        $this->api($tokenAdmin)->putJson("/api/socios/{$socio->id}/cuenta/contrasena", [
            'password' => 'solo-letras', 'password_confirmation' => 'solo-letras',
        ])->assertUnprocessable()->assertJsonValidationErrors('password');
        $this->api($tokenAdmin)->putJson("/api/socios/{$socio->id}/cuenta/contrasena", [
            'password' => 'ContrasenaNueva.2026', 'password_confirmation' => 'otra-clave',
        ])->assertUnprocessable()->assertJsonValidationErrors('password');

        $this->assertSame($claveOriginal, $usuario->fresh()->password);
        $this->assertSame(0, Activity::where('description', 'Contraseña de socio restablecida por administrador')->count());
    }

    public function test_no_se_puede_cambiar_la_clave_de_un_socio_sin_cuenta(): void
    {
        $socio = $this->crearSocio();
        $tokenAdmin = $this->tokenDe($this->crearUsuario('admin'));

        $this->api($tokenAdmin)->putJson("/api/socios/{$socio->id}/cuenta/contrasena", [
            'password' => 'ContrasenaNueva.2026',
            'password_confirmation' => 'ContrasenaNueva.2026',
        ])->assertUnprocessable()->assertJsonPath('message', 'Este socio no tiene una cuenta de acceso.');
    }
}
