<?php

namespace Tests\Feature;

use App\Models\LibroContable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\Concerns\CreaEscenarioApi;
use Tests\TestCase;

class LibroContableTest extends TestCase
{
    use CreaEscenarioApi;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->prepararRoles();
        Storage::fake('s3');
    }

    public function test_un_pdf_se_guarda_y_queda_disponible_en_el_listado(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        $respuesta = $this->api($token)->post('/api/libros-contables', [
            'titulo' => 'Balance mensual',
            'mes_anio' => 'octubre/2026',
            'documento' => UploadedFile::fake()->create('balance.pdf', 100, 'application/pdf'),
        ])->assertCreated();

        $libro = LibroContable::findOrFail($respuesta->json('libro.id'));
        Storage::disk('s3')->assertExists($libro->archivo_ruta);
        $this->api($token)->getJson('/api/libros-contables')
            ->assertOk()->assertJsonPath('0.titulo', 'Balance mensual');
    }

    public function test_rechaza_archivos_que_no_son_pdf_o_superan_diez_mb(): void
    {
        $token = $this->tokenDe($this->crearUsuario('admin'));
        foreach ([
            UploadedFile::fake()->create('foto.jpg', 100, 'image/jpeg'),
            UploadedFile::fake()->create('balance.pdf', 10241, 'application/pdf'),
        ] as $archivo) {
            $this->api($token)->post('/api/libros-contables', [
                'titulo' => 'Balance mensual',
                'mes_anio' => 'octubre/2026',
                'documento' => $archivo,
            ])->assertStatus(422)->assertJsonValidationErrors('documento');
        }

        $this->assertSame(0, LibroContable::count());
    }
}
