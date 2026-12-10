<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Socio;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password as PasswordBroker;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password;

class SocioCuentaController extends Controller
{
    /**
     * Crea la cuenta de acceso de un socio (login para el futuro portal).
     * Solo el admin puede crearla; el socio no se autoregistra.
     */
    public function store(Request $request, Socio $socio)
    {
        if ($socio->user_id) {
            return response()->json([
                'message' => 'Este socio ya tiene una cuenta de acceso.',
            ], 422);
        }

        $validated = $request->validate([
            'email' => 'required|email|max:100|unique:users,email',
            'password' => ['required', 'string', 'max:100', Password::defaults()],
        ]);

        $user = User::create([
            'name' => $socio->nombre,
            'email' => $validated['email'],
            'password' => $validated['password'],
        ]);
        $user->assignRole('socio');

        // user_id no esta en $fillable a proposito (evita que SocioController::store/update,
        // que usan $request->all(), permitan enlazar cuentas de forma arbitraria). Se asigna
        // aqui de forma explicita porque este es el unico flujo autorizado para vincularlo.
        $socio->user_id = $user->id;
        $socio->save();

        return response()->json([
            'message' => 'Cuenta de acceso creada exitosamente.',
            'socio' => $socio->fresh()->append(Socio::ATRIBUTOS_CALCULADOS),
        ], 201);
    }

    /**
     * Activa o desactiva la cuenta de acceso (dar de baja sin borrar el historial).
     */
    public function actualizarEstado(Request $request, Socio $socio)
    {
        if (! $socio->user_id) {
            return response()->json([
                'message' => 'Este socio no tiene una cuenta de acceso todavia.',
            ], 422);
        }

        $validated = $request->validate([
            'activa' => 'required|boolean',
        ]);

        $socio->user()->update(['is_active' => $validated['activa']]);

        return response()->json([
            'message' => $validated['activa'] ? 'Cuenta activada exitosamente.' : 'Cuenta desactivada exitosamente.',
            'socio' => $socio->fresh()->append(Socio::ATRIBUTOS_CALCULADOS),
        ], 200);
    }

    /**
     * Permite al admin asignar una clave nueva cuando el socio no puede usar el correo.
     * Invalida las sesiones previas sin mostrar ni registrar la clave.
     */
    public function restablecerContrasena(Request $request, Socio $socio)
    {
        $usuario = $socio->user;
        if (! $usuario || ! $usuario->hasRole('socio')) {
            return response()->json([
                'message' => 'Este socio no tiene una cuenta de acceso.',
            ], 422);
        }

        $validated = $request->validate([
            'password' => ['required', 'string', 'confirmed', 'max:100', Password::defaults()],
        ]);

        DB::transaction(function () use ($request, $socio, $usuario, $validated) {
            $usuario->forceFill([
                'password' => $validated['password'],
                'remember_token' => Str::random(60),
            ])->save();
            $usuario->tokens()->delete();
            PasswordBroker::broker()->deleteToken($usuario);

            activity('usuarios')
                ->performedOn($usuario)
                ->causedBy($request->user())
                ->withProperties([
                    'socio_id' => $socio->id,
                    'ip' => $request->ip(),
                    'user_agent' => $request->userAgent(),
                ])
                ->event('updated')
                ->log('Contraseña de socio restablecida por administrador');
        });

        return response()->json([
            'message' => 'Contraseña actualizada. El socio debe iniciar sesión nuevamente.',
        ]);
    }
}
