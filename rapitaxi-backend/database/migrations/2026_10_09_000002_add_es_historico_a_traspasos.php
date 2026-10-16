<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Distingue el traspaso que ocurrio bajo el sistema del que se digitalizo.
 *
 * No es lo mismo "la compañia registro este cambio de socio el dia que paso"
 * que "alguien transcribio en 2026 una carta de cesion firmada en 2014". El
 * primero lo respalda la auditoria completa; el segundo, solo el papel
 * escaneado y el criterio de quien lo digito.
 *
 * La bandera tambien decide que se puede corregir: un traspaso historico se
 * puede editar y borrar mientras se carga el archivo, porque transcribir 56
 * carpetas a mano produce errores. Uno ocurrido bajo el sistema sigue siendo
 * inmutable, que es la regla que ya tenia el modelo.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('traspasos', function (Blueprint $table) {
            $table->boolean('es_historico')->default(false)->after('fecha_traspaso');
        });
    }

    public function down(): void
    {
        Schema::table('traspasos', function (Blueprint $table) {
            $table->dropColumn('es_historico');
        });
    }
};
