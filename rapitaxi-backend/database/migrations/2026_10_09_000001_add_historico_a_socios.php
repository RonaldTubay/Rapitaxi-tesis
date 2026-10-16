<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Las personas que solo existen en el historial de cupos.
 *
 * De las 66 carpetas del archivo fisico, 56 tienen carta de cesion: el cupo se
 * vendio, a veces dos y tres veces. Para poder escribir "Alvaro Piloso cedio la
 * unidad 012-53 a Angel Moreira" hace falta un registro de Alvaro, pero Alvaro
 * dejo la compañia hace años: no aporta, no tiene unidad y no debe aparecer en
 * el listado operativo ni contar como moroso.
 *
 * Se guarda como socio igualmente, y no como texto suelto en el traspaso,
 * porque la misma persona puede haber vendido un cupo y comprado otro: solo un
 * registro real mantiene esa conexion, y ademas permite archivar su cedula y su
 * carta de cesion bajo su nombre.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('socios', function (Blueprint $table) {
            $table->boolean('historico')->default(false)->after('estado');

            // El listado y el calculo de mora filtran por esta columna en cada
            // peticion; con 66 cupos y sus cadenas, los historicos pueden
            // llegar a ser mas que los socios operativos.
            $table->index('historico');
        });
    }

    public function down(): void
    {
        Schema::table('socios', function (Blueprint $table) {
            $table->dropIndex(['historico']);
            $table->dropColumn('historico');
        });
    }
};
