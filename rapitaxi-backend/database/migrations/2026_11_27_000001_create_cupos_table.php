<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $duplicado = DB::table('vehiculos')->whereNull('deleted_at')
            ->select('numero_vehiculo')->groupBy('numero_vehiculo')
            ->havingRaw('COUNT(*) > 1')->value('numero_vehiculo');
        if ($duplicado !== null) {
            throw new RuntimeException("Hay vehículos activos con el mismo cupo {$duplicado}; corrige el duplicado antes de migrar.");
        }

        Schema::create('cupos', function (Blueprint $table) {
            $table->id();
            $table->string('numero', 6)->unique();
            $table->foreignId('socio_id')->constrained('socios')->restrictOnDelete();
            $table->date('fecha_asignacion')->nullable();
            $table->timestamps();
        });

        Schema::table('vehiculos', function (Blueprint $table) {
            $table->foreignId('cupo_id')->nullable()->constrained('cupos')->restrictOnDelete();
        });
        Schema::table('traspasos', function (Blueprint $table) {
            $table->foreignId('cupo_id')->nullable()->constrained('cupos')->restrictOnDelete();
            $table->foreignId('vehiculo_id')->nullable()->change();
        });

        // Cada unidad activa existente se convierte en un cupo con vehiculo.
        // Las unidades borradas conservan sus filas historicas sin reactivarse.
        foreach (DB::table('vehiculos')->whereNull('deleted_at')->orderBy('id')->get() as $vehiculo) {
            $fecha = DB::table('traspasos')->where('vehiculo_id', $vehiculo->id)
                ->orderBy('fecha_traspaso')->orderBy('id')->value('fecha_traspaso');
            $cupoId = DB::table('cupos')->insertGetId([
                'numero' => $vehiculo->numero_vehiculo,
                'socio_id' => $vehiculo->socio_id,
                'fecha_asignacion' => $fecha,
                'created_at' => $vehiculo->created_at,
                'updated_at' => $vehiculo->updated_at,
            ]);
            DB::table('vehiculos')->where('id', $vehiculo->id)->update(['cupo_id' => $cupoId]);
            DB::table('traspasos')->where('vehiculo_id', $vehiculo->id)->update(['cupo_id' => $cupoId]);
        }

        DB::statement('CREATE UNIQUE INDEX vehiculos_cupo_activo_unique ON vehiculos (cupo_id) WHERE deleted_at IS NULL AND cupo_id IS NOT NULL');
    }

    public function down(): void
    {
        if (DB::table('traspasos')->whereNull('vehiculo_id')->exists()) {
            throw new RuntimeException('No se puede quitar cupos mientras existan traspasos sin vehiculo.');
        }
        DB::statement('DROP INDEX IF EXISTS vehiculos_cupo_activo_unique');
        Schema::table('traspasos', function (Blueprint $table) {
            $table->dropConstrainedForeignId('cupo_id');
            $table->foreignId('vehiculo_id')->nullable(false)->change();
        });
        Schema::table('vehiculos', fn (Blueprint $table) => $table->dropConstrainedForeignId('cupo_id'));
        Schema::dropIfExists('cupos');
    }
};
