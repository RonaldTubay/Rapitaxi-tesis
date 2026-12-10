<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class VehiculosBusquedaSocioTest extends TestCase
{
    use CreaEscenarioApi, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
    }

    public function test_busca_por_socio_antes_de_paginar(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $ana = $this->crearSocio(['nombre' => 'Ana Torres']);
        $luis = $this->crearSocio(['nombre' => 'Luis Ponce']);
        $this->crearVehiculo($ana);
        $this->crearVehiculo($luis, ['numero_vehiculo' => '012-02', 'placa' => 'MBC-4651']);

        $respuesta = $this->api($token)->getJson('/api/vehiculos?search=luis&per_page=1')->assertOk();

        $respuesta->assertJsonPath('total', 1)
            ->assertJsonPath('data.0.socio.nombre', 'Luis Ponce');
    }
}
