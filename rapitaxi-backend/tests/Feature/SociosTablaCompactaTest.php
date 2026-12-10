<?php

namespace Tests\Feature;

use App\Models\Aportacion;
use App\Models\Cupo;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class SociosTablaCompactaTest extends TestCase
{
    use CreaEscenarioApi, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    public function test_la_tabla_conserva_las_columnas_y_reduce_consultas_y_respuesta(): void
    {
        $admin = $this->crearUsuario('admin');
        $token = $this->tokenDe($admin);

        for ($i = 1; $i <= 25; $i++) {
            $socio = $this->crearSocio(['observaciones' => str_repeat('Observacion de prueba. ', 8)]);
            Cupo::create(['numero' => sprintf('012-%02d', $i), 'socio_id' => $socio->id]);
            Aportacion::create([
                'socio_id' => $socio->id,
                'mes_pagado' => $this->mesActual(),
                'anio_pagado' => $this->anioActual(),
                'monto' => 20,
                'fecha_pago' => $this->enDias(0),
                'estado' => $i === 1 ? 'Pendiente' : 'Aprobado',
            ]);
            if ($i === 1) {
                $socio->user_id = $this->crearUsuario('socio')->id;
                $socio->save();
            }
        }

        DB::enableQueryLog();
        DB::flushQueryLog();
        $normal = $this->api($token)->getJson('/api/socios?per_page=25')->assertOk();
        $consultasNormales = count(DB::getQueryLog());

        DB::flushQueryLog();
        $tabla = $this->api($token)->getJson('/api/socios?tabla=1&per_page=25')->assertOk();
        $consultasTabla = count(DB::getQueryLog());
        DB::disableQueryLog();

        $this->assertSame($normal->json('total'), $tabla->json('total'));
        $this->assertSame($normal->json('last_page'), $tabla->json('last_page'));
        $this->assertSame(25, count($tabla->json('data')));
        $originales = collect($normal->json('data'))->keyBy('id');
        foreach ($tabla->json('data') as $fila) {
            $original = $originales->get($fila['id']);
            $this->assertSame($original['estado_pago_actual'], $fila['estado_pago_actual']);
            $this->assertSame($original['cuenta_activa'], $fila['cuenta_activa']);
            $this->assertSame(
                collect($original['cupos'])->map(fn ($cupo) => ['id' => $cupo['id'], 'numero' => $cupo['numero']])->all(),
                $fila['cupos']
            );
            $this->assertArrayNotHasKey('vehiculos', $fila);
            $this->assertArrayNotHasKey('aportaciones', $fila);
            $this->assertArrayNotHasKey('user', $fila);
        }

        $this->assertLessThan($consultasNormales, $consultasTabla);
        $this->assertLessThan(strlen($normal->getContent()) * 0.75, strlen($tabla->getContent()));
    }
}
