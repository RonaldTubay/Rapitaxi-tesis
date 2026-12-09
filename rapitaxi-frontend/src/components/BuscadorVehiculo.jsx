import { useState } from 'react';
import { Search } from 'lucide-react';

const etiquetaVehiculo = (vehiculo) =>
  `Unidad ${vehiculo.numero_vehiculo} | ${vehiculo.identificador ?? vehiculo.placa ?? 'Sin identificador'}`;

const BuscadorVehiculo = ({ vehiculos, value, onSelect }) => {
  const [busqueda, setBusqueda] = useState(null);
  const [abierto, setAbierto] = useState(false);
  const [resaltado, setResaltado] = useState(0);
  const seleccionado = vehiculos.find((vehiculo) => String(vehiculo.id) === String(value));
  const texto = busqueda ?? (seleccionado ? etiquetaVehiculo(seleccionado) : '');
  const termino = texto.trim().toLocaleLowerCase('es');
  const opciones = vehiculos.filter((vehiculo) => (
    !termino || [etiquetaVehiculo(vehiculo), vehiculo.numero_vehiculo, vehiculo.identificador, vehiculo.placa, vehiculo.ramv]
      .some((dato) => String(dato ?? '').toLocaleLowerCase('es').includes(termino))
  )).slice(0, 50);

  const elegir = (vehiculo) => {
    onSelect(String(vehiculo.id));
    setBusqueda(etiquetaVehiculo(vehiculo));
    setAbierto(false);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      setAbierto(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setAbierto(true);
      setResaltado((actual) => opciones.length
        ? (actual + (event.key === 'ArrowDown' ? 1 : -1) + opciones.length) % opciones.length : 0);
    } else if (event.key === 'Enter' && abierto && opciones[resaltado]) {
      event.preventDefault();
      elegir(opciones[resaltado]);
    }
  };

  return (
    <div onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setAbierto(false);
    }}>
      <label htmlFor="buscar-vehiculo-taller" className="mb-1 block text-xs font-bold uppercase text-slate-400">
        Seleccionar vehículo
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          id="buscar-vehiculo-taller"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={abierto}
          aria-controls="opciones-vehiculo-taller"
          aria-activedescendant={abierto && opciones[resaltado] ? `vehiculo-taller-${opciones[resaltado].id}` : undefined}
          value={texto}
          onFocus={(event) => { event.target.select(); setAbierto(true); setResaltado(0); }}
          onChange={(event) => {
            setBusqueda(event.target.value);
            setResaltado(0);
            setAbierto(true);
            onSelect('');
          }}
          onKeyDown={handleKeyDown}
          placeholder="Busca por unidad o placa"
          className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-10 pr-4 font-semibold text-slate-700 shadow-sm outline-none focus:ring-2 focus:ring-yellow-400"
        />
        {abierto && (
          <div id="opciones-vehiculo-taller" role="listbox" className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
            {opciones.length ? opciones.map((vehiculo, indice) => (
              <button
                key={vehiculo.id}
                id={`vehiculo-taller-${vehiculo.id}`}
                type="button"
                role="option"
                aria-selected={String(vehiculo.id) === String(value)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => elegir(vehiculo)}
                className={`block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 ${indice === resaltado ? 'bg-yellow-50' : 'hover:bg-slate-50'}`}
              >
                {etiquetaVehiculo(vehiculo)}
              </button>
            )) : <p className="px-3 py-2 text-sm text-slate-500">No se encontraron unidades.</p>}
          </div>
        )}
      </div>
    </div>
  );
};

export default BuscadorVehiculo;
