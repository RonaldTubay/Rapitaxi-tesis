<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Notifications\RestablecerContrasena;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password as ReglaPassword;

/**
 * Recuperar la contrasena sin depender de nadie.
 *
 * Antes, quien la olvidaba tenia que pedirle al administrador que se la
 * cambiara, y si quien la olvidaba era el unico administrador no habia salida
 * dentro de la aplicacion.
 */
class RecuperarContrasenaController extends Controller
{
    /**
     * 1. Pedir el enlace.
     *
     * Responde siempre lo mismo, exista o no la cuenta y este activa o no. Si
     * dijera "ese correo no esta registrado", cualquiera podria averiguar quien
     * tiene cuenta en el sistema probando direcciones.
     */
    public function solicitar(Request $request)
    {
        $request->validate(['email' => 'required|email']);

        $usuario = User::where('email', $request->email)->first();

        // Una cuenta desactivada no puede entrar aunque cambie su contrasena,
        // asi que tampoco se le manda el enlace.
        if ($usuario && $usuario->is_active) {
            $estado = Password::sendResetLink(['email' => $request->email]);

            if ($estado !== Password::RESET_LINK_SENT) {
                report(new \RuntimeException("No se pudo enviar el enlace de recuperacion: {$estado}"));
            }
        }

        return response()->json([
            'message' => 'Si ese correo corresponde a una cuenta activa, le enviamos un enlace para elegir una contraseña nueva. Revisa también la carpeta de correo no deseado.',
        ], 200);
    }

    /**
     * 2. Elegir la contrasena nueva.
     *
     * Al cambiarla se cierran todas las sesiones abiertas de esa cuenta: si
     * alguien habia entrado con la contrasena vieja, deja de tener acceso. Es
     * justo lo que se espera cuando uno recupera una cuenta.
     */
    public function restablecer(Request $request)
    {
        $request->validate([
            'token' => 'required|string',
            'email' => 'required|email',
            'password' => ['required', 'confirmed', 'max:100', ReglaPassword::defaults()],
        ]);

        $estado = Password::reset(
            $request->only('email', 'password', 'password_confirmation', 'token'),
            function (User $usuario, string $password) {
                $usuario->forceFill([
                    'password' => Hash::make($password),
                    'remember_token' => Str::random(60),
                ])->save();

                $usuario->tokens()->delete();

                event(new PasswordReset($usuario));
            }
        );

        if ($estado === Password::PASSWORD_RESET) {
            return response()->json([
                'message' => 'Tu contraseña se cambió correctamente. Ya puedes iniciar sesión.',
            ], 200);
        }

        // Token caducado, ya usado, o correo que no corresponde al token.
        return response()->json([
            'message' => 'El enlace ya no es válido. Caducan a la hora y solo se pueden usar una vez: pide uno nuevo.',
        ], 422);
    }
}
