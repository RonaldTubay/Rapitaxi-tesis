<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Spatie\Activitylog\LogOptions;
use Spatie\Activitylog\Traits\LogsActivity;
use App\Traits\TapsActivityWithRequestMeta;

class Cupo extends Model
{
    use LogsActivity, TapsActivityWithRequestMeta;

    protected $fillable = ['numero', 'socio_id', 'fecha_asignacion'];

    protected function casts(): array
    {
        return ['fecha_asignacion' => 'date:Y-m-d'];
    }

    public function socio()
    {
        return $this->belongsTo(Socio::class);
    }

    public function vehiculo()
    {
        return $this->hasOne(Vehiculo::class);
    }

    public function traspasos()
    {
        return $this->hasMany(Traspaso::class);
    }

    public function getActivitylogOptions(): LogOptions
    {
        return LogOptions::defaults()->logFillable()->logOnlyDirty()
            ->dontSubmitEmptyLogs()->useLogName('cupos');
    }
}
