<?php

namespace Tests\Feature;

use App\Models\User;
use App\Notifications\RestablecerContrasena;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

/**
 * Recuperar la contrasena sin depender de nadie.
 *
 * Antes, quien la olvidaba tenia que pedirle al administrador que se la
 * cambiara; si quien la olvidaba era el unico administrador, no habia salida
 * dentro de la aplicacion.
 */
class RecuperarContrasenaTest extends TestCase
{
    use CreaEscenarioApi;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    private function tokenDelCorreo(User $usuario): string
    {
        $capturado = null;

        Notification::assertSentTo($usuario, RestablecerContrasena::class, function ($notificacion) use (&$capturado) {
            $capturado = (new \ReflectionClass($notificacion))
                ->getProperty('token')->getValue($notificacion);

            return true;
        });

        return $capturado;
    }

    public function test_el_enlace_llega_y_permite_elegir_una_contrasena_nueva(): void
    {
        Notification::fake();

        $usuario = $this->crearUsuario('admin');

        $this->postJson('/api/password/olvide', ['email' => $usuario->email])->assertOk();

        Notification::assertSentTo($usuario, RestablecerContrasena::class);

        $this->postJson('/api/password/restablecer', [
            'token' => $this->tokenDelCorreo($usuario),
            'email' => $usuario->email,
            'password' => 'ContrasenaNueva.2026',
            'password_confirmation' => 'ContrasenaNueva.2026',
        ])->assertOk();

        $this->assertTrue(Hash::check('ContrasenaNueva.2026', $usuario->fresh()->password));

        // Y sirve para entrar de verdad.
        $this->postJson('/api/login', [
            'email' => $usuario->email,
            'password' => 'ContrasenaNueva.2026',
        ])->assertOk()->assertJsonStructure(['token']);
    }

    // Si alguien entro con la contrasena vieja, al recuperarla pierde el acceso.
    public function test_cambiar_la_contrasena_cierra_las_sesiones_abiertas(): void
    {
        Notification::fake();

        $usuario = $this->crearUsuario('admin');
        $token = $this->tokenDe($usuario);

        $this->api($token)->getJson('/api/user')->assertOk();

        $this->postJson('/api/password/olvide', ['email' => $usuario->email])->assertOk();
        $this->postJson('/api/password/restablecer', [
            'token' => $this->tokenDelCorreo($usuario),
            'email' => $usuario->email,
            'password' => 'ContrasenaNueva.2026',
            'password_confirmation' => 'ContrasenaNueva.2026',
        ])->assertOk();

        $this->api($token)->getJson('/api/user')->assertStatus(401);
    }

    // Decir "ese correo no esta registrado" permitiria averiguar quien tiene
    // cuenta en el sistema probando direcciones.
    public function test_un_correo_desconocido_responde_igual_que_uno_valido(): void
    {
        Notification::fake();

        $conocido = $this->crearUsuario('admin');

        $uno = $this->postJson('/api/password/olvide', ['email' => $conocido->email])->assertOk();
        $otro = $this->postJson('/api/password/olvide', ['email' => 'nadie@rapitaxi.test'])->assertOk();

        $this->assertSame($uno->json('message'), $otro->json('message'));
        Notification::assertSentTimes(RestablecerContrasena::class, 1);
    }

    // Una cuenta desactivada no puede entrar aunque cambie su contrasena.
    public function test_una_cuenta_desactivada_no_recibe_el_enlace(): void
    {
        Notification::fake();

        $usuario = $this->crearUsuario('operador');
        $usuario->forceFill(['is_active' => false])->save();

        $this->postJson('/api/password/olvide', ['email' => $usuario->email])->assertOk();

        Notification::assertNothingSent();
    }

    public function test_un_token_invalido_no_cambia_nada(): void
    {
        Notification::fake();

        $usuario = $this->crearUsuario('admin');
        $antes = $usuario->password;

        $this->postJson('/api/password/restablecer', [
            'token' => 'token-inventado',
            'email' => $usuario->email,
            'password' => 'ContrasenaNueva.2026',
            'password_confirmation' => 'ContrasenaNueva.2026',
        ])->assertStatus(422);

        $this->assertSame($antes, $usuario->fresh()->password);
    }

    public function test_el_token_solo_sirve_una_vez(): void
    {
        Notification::fake();

        $usuario = $this->crearUsuario('admin');
        $this->postJson('/api/password/olvide', ['email' => $usuario->email])->assertOk();
        $token = $this->tokenDelCorreo($usuario);

        $cuerpo = [
            'token' => $token,
            'email' => $usuario->email,
            'password' => 'ContrasenaNueva.2026',
            'password_confirmation' => 'ContrasenaNueva.2026',
        ];

        $this->postJson('/api/password/restablecer', $cuerpo)->assertOk();
        $this->postJson('/api/password/restablecer', $cuerpo)->assertStatus(422);
    }

    public function test_la_contrasena_nueva_debe_confirmarse_y_ser_solida(): void
    {
        Notification::fake();

        $usuario = $this->crearUsuario('admin');
        $this->postJson('/api/password/olvide', ['email' => $usuario->email])->assertOk();
        $token = $this->tokenDelCorreo($usuario);

        $this->postJson('/api/password/restablecer', [
            'token' => $token, 'email' => $usuario->email,
            'password' => 'abc', 'password_confirmation' => 'abc',
        ])->assertStatus(422)->assertJsonValidationErrors('password');

        $this->postJson('/api/password/restablecer', [
            'token' => $token, 'email' => $usuario->email,
            'password' => 'ContrasenaNueva.2026', 'password_confirmation' => 'otra-cosa',
        ])->assertStatus(422)->assertJsonValidationErrors('password');
    }

    // El enlace tiene que apuntar al frontend, no a una ruta web de este
    // backend: aqui no hay ninguna pantalla donde escribir la contrasena.
    public function test_el_enlace_apunta_al_frontend_y_lleva_token_y_correo(): void
    {
        Event::fake([PasswordReset::class]);
        Notification::fake();

        $usuario = $this->crearUsuario('admin');
        $this->postJson('/api/password/olvide', ['email' => $usuario->email])->assertOk();

        Notification::assertSentTo($usuario, RestablecerContrasena::class, function ($notificacion) use ($usuario) {
            $correo = $notificacion->toMail($usuario);
            $enlace = $correo->actionUrl;

            return str_starts_with($enlace, config('app.frontend_reset_url'))
                && str_contains($enlace, 'token=')
                && str_contains($enlace, urlencode($usuario->email));
        });
    }
}
