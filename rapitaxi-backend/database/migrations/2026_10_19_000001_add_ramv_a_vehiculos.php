<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Una unidad se identifica por su placa O por su RAMV; nunca hacen falta las dos.
 *
 * La resolucion de habilitacion encabeza esa casilla como "PLACA O RAMV": un
 * vehiculo recien comprado todavia no esta matriculado y por tanto no tiene
 * placa asignada, solo el numero de RAMV con el que se lo identifica mientras
 * se tramita la matricula. En el archivo de la compania hay al menos una unidad
 * asi (la 012-02, un KIA 2026 con RAMV T03416489 y las dos fechas de matricula
 * en blanco).
 *
 * Hasta ahora `placa` era obligatoria y NOT NULL, asi que esa unidad no se
 * podia registrar sin inventarle una placa que no existe.
 *
 * Las dos columnas conviven a proposito: cuando la unidad se matricule se le
 * pondra su placa y el RAMV se queda, porque es el numero con el que figura en
 * la resolucion de habilitacion ya emitida, y esa resolucion no se reimprime.
 */
return new class extends Migration
{
    public function up(): void
    {
        // El indice se recrea al final: cambiar la columna puede reconstruir la
        // tabla (SQLite lo hace), y un indice creado con SQL crudo no siempre
        // sobrevive a esa reconstruccion.
        DB::statement('DROP INDEX IF EXISTS vehiculos_placa_unique');

        Schema::table('vehiculos', function (Blueprint $table) {
            $table->string('placa')->nullable()->change();
            $table->string('ramv', 20)->nullable();
        });

        // Parcial, igual que el de la placa: el identificador deja de estar
        // "tomado" cuando la unidad se elimina. Los nulos no chocan entre si,
        // asi que muchas unidades pueden no tener RAMV (o no tener placa).
        DB::statement('CREATE UNIQUE INDEX vehiculos_placa_unique ON vehiculos (placa) WHERE deleted_at IS NULL');
        DB::statement('CREATE UNIQUE INDEX vehiculos_ramv_unique ON vehiculos (ramv) WHERE deleted_at IS NULL');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS vehiculos_ramv_unique');
        DB::statement('DROP INDEX IF EXISTS vehiculos_placa_unique');

        Schema::table('vehiculos', function (Blueprint $table) {
            $table->dropColumn('ramv');
            // Volver atras exige que ninguna unidad se haya quedado sin placa.
            $table->string('placa')->nullable(false)->change();
        });

        DB::statement('CREATE UNIQUE INDEX vehiculos_placa_unique ON vehiculos (placa) WHERE deleted_at IS NULL');
    }
};
