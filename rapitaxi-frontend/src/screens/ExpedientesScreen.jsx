import { useState, useEffect } from 'react';
import { hoyLocal } from '../utils/fechas';
import { 
  Users, FolderOpen, Search, FileText,
  Upload, Trash2, Loader2, AlertCircle, X, ExternalLink,
  CheckCircle2, Clock, CalendarX2, ArrowRightLeft, Pencil
} from 'lucide-react';
import { API_URL } from '../apiConfig';
import { apiClient } from '../lib/apiClient';
import { showErrorToast, showSuccessToast } from '../utils/feedback';
import { confirmDialog } from '../utils/confirmDialog';
import { limitText } from '../utils/inputFormatters';

// Los papeles de la unidad cuya vigencia vive tambien en la ficha del vehiculo.
const SINCRONIZABLES = ['matricula', 'habilitacion'];
const FECHAS_DE_UNIDAD = {
  matricula: ['fecha_matricula', 'fecha_caducidad_matricula'],
  habilitacion: ['fecha_resolucion_habilitacion', 'fecha_caducidad_habilitacion'],
};
const ETIQUETAS_ESPECIALES = [{ valor: 'deshabilitacion', etiqueta: 'Resolución de deshabilitación' }];

// El catalogo de tipos de documento no cambia mientras la aplicacion este
// desplegada: son constantes del backend. Se guarda en la pestana para no
// volver a pedirlo cada vez que se entra a Expedientes; con el servidor de
// desarrollo monohilo, esa peticion retrasa ademas a las que si traen datos.
const CACHE_CATALOGO = 'rapitaxi_catalogo_expedientes';

const leerCatalogoCacheado = () => {
  try {
    const crudo = sessionStorage.getItem(CACHE_CATALOGO);
    const tipos = crudo ? JSON.parse(crudo) : null;
    return Array.isArray(tipos) && tipos.length > 0 ? tipos : null;
  } catch {
    return null;
  }
};

const guardarCatalogo = (tipos) => {
  try {
    sessionStorage.setItem(CACHE_CATALOGO, JSON.stringify(tipos));
  } catch {
    // sessionStorage puede fallar en modo privado; no es critico.
  }
};

const resumenesPorSocio = ({ socios = [], unidades = [] }) => {
  const unidadesPorSocio = unidades.reduce((grupos, unidad) => {
    const suyas = grupos.get(unidad.socio_id) ?? [];
    suyas.push(unidad);
    grupos.set(unidad.socio_id, suyas);
    return grupos;
  }, new Map());

  return Object.fromEntries(socios.map((socio) => {
    const suyas = unidadesPorSocio.get(socio.socio_id) ?? [];
    const conUnidad = (campo) => suyas.flatMap((unidad) =>
      (unidad[campo] ?? []).map((documento) => ({ ...documento, unidad: unidad.numero_vehiculo })));

    return [socio.socio_id, {
      ...socio,
      obligatorios_presentes: socio.obligatorios_presentes + suyas.reduce((total, unidad) => total + unidad.obligatorios_presentes, 0),
      obligatorios_totales: socio.obligatorios_totales + suyas.reduce((total, unidad) => total + unidad.obligatorios_totales, 0),
      faltantes: [...socio.faltantes, ...conUnidad('faltantes')],
      vencidos: [...socio.vencidos, ...conUnidad('vencidos')],
      por_vencer: [...socio.por_vencer, ...conUnidad('por_vencer')],
      completo: socio.completo && suyas.every((unidad) => unidad.completo),
    }];
  }));
};

const ExpedientesScreen = () => {
  // Estados para Socios (Izquierda)
  const [socios, setSocios] = useState([]);
  const [selectedSocio, setSelectedSocio] = useState(null);
  const [searchSocio, setSearchSocio] = useState('');

  // Estados para Documentos (Derecha)
  const [expedientes, setExpedientes] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  
  // Estado para el Modal de Subida
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDocument, setEditingDocument] = useState(null);
  const [fileData, setFileData] = useState({
    nombre: '', archivo: null, tipo_expediente: '', etiquetas: [], numero_documento: '',
    fecha_emision: '', fecha_vencimiento: '', vehiculo_id: '', actualizar_unidad: true,
  });
  const [uploadError, setUploadError] = useState('');

  // Catalogo de tipos de documento y estado de completitud por socio: lo que
  // convierte el archivo digital en un expediente que se puede controlar.
  const [catalogo, setCatalogo] = useState(() => leerCatalogoCacheado() ?? []);
  const [resumenPorSocio, setResumenPorSocio] = useState({});

  // Los cupos que este socio recibio o entrego. La API ya lo servia desde que
  // existe la tabla de traspasos, pero ninguna pantalla lo mostraba: el dato
  // estaba y no se veia.
  const [traspasosDelSocio, setTraspasosDelSocio] = useState([]);

  const tipoSeleccionado = catalogo.find((t) => t.valor === fileData.tipo_expediente);
  const opcionesEtiquetas = [...catalogo.filter((tipo) => tipo.valor !== 'otro'), ...ETIQUETAS_ESPECIALES]
    .filter((tipo) => tipo.valor !== fileData.tipo_expediente);
  // La matricula y la habilitacion describen el auto: se adjuntan a la unidad
  // para que se queden con ella cuando el cupo cambie de dueño.
  const esDeUnidad = tipoSeleccionado?.ambito === 'vehiculo';
  const unidadesDelSocio = selectedSocio?.vehiculos ?? [];
  // Con una sola unidad no hace falta pedirle al usuario que la seleccione.
  const vehiculoIdParaSubir = unidadesDelSocio.length === 0
    ? ''
    : unidadesDelSocio.length === 1
      ? String(unidadesDelSocio[0].id)
      : fileData.vehiculo_id;
  // El id llega como texto desde el formulario y como numero desde la API:
  // comparar sin convertir mostraba "unidad otra unidad" al recien subirlo.
  const nombreDeUnidad = (id) =>
    unidadesDelSocio.find((u) => Number(u.id) === Number(id))?.numero_vehiculo ?? 'otra unidad';
  const resumenActual = selectedSocio ? resumenPorSocio[selectedSocio.id] : null;

  useEffect(() => {
    const campos = FECHAS_DE_UNIDAD[fileData.tipo_expediente];
    if (!isModalOpen || editingDocument || !campos || !vehiculoIdParaSubir) return undefined;

    let vigente = true;
    const token = localStorage.getItem('auth_token');
    fetch(`${API_URL}/vehiculos/${vehiculoIdParaSubir}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
      .then((respuesta) => {
        if (!respuesta.ok) throw new Error('No se pudieron consultar las fechas de la unidad.');
        return respuesta.json();
      })
      .then((vehiculo) => {
        if (!vigente) return;
        setFileData((anterior) => ({
          ...anterior,
          fecha_emision: anterior.fecha_emision || vehiculo[campos[0]] || '',
          fecha_vencimiento: anterior.fecha_vencimiento || vehiculo[campos[1]] || '',
        }));
      })
      .catch(() => {});

    return () => { vigente = false; };
  }, [isModalOpen, editingDocument, fileData.tipo_expediente, vehiculoIdParaSubir]);

  const openCreateModal = () => {
    setEditingDocument(null);
    setFileData({ nombre: '', archivo: null, tipo_expediente: '', etiquetas: [], numero_documento: '', fecha_emision: '', fecha_vencimiento: '', vehiculo_id: '', actualizar_unidad: true });
    setUploadError('');
    setIsModalOpen(true);
  };

  const openEditModal = (doc) => {
    setEditingDocument(doc);
    setFileData({
      nombre: doc.nombre_documento,
      archivo: null,
      tipo_expediente: doc.tipo_expediente,
      etiquetas: doc.etiquetas ?? [],
      numero_documento: doc.numero_documento ?? '',
      fecha_emision: doc.fecha_emision ?? '',
      fecha_vencimiento: doc.fecha_vencimiento ?? '',
      vehiculo_id: doc.vehiculo_id ? String(doc.vehiculo_id) : '',
      actualizar_unidad: false,
    });
    setUploadError('');
    setIsModalOpen(true);
  };

  const ESTILO_VIGENCIA = {
    'Vigente': { chip: 'bg-green-100 text-green-700', icono: CheckCircle2 },
    'Por vencer': { chip: 'bg-amber-100 text-amber-700', icono: Clock },
    'Vencido': { chip: 'bg-red-100 text-red-700', icono: CalendarX2 },
  };

  const cargarResumen = () => {
    const token = localStorage.getItem('auth_token');
    return fetch(`${API_URL}/expedientes/resumen`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
      .then((r) => (r.ok ? r.json() : { socios: [] }))
      .then((data) => {
        setResumenPorSocio(resumenesPorSocio(data));
      })
      .catch(() => setResumenPorSocio({}));
  };

  useEffect(() => {
    // El estado ya arranco con lo cacheado, si lo habia: solo hace falta
    // pedirlo cuando no estaba.
    if (!leerCatalogoCacheado()) {
      const token = localStorage.getItem('auth_token');
      fetch(`${API_URL}/expedientes/catalogo`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      })
        .then((r) => (r.ok ? r.json() : { tipos: [] }))
        .then((data) => {
          const tipos = data.tipos ?? [];
          setCatalogo(tipos);
          if (tipos.length > 0) guardarCatalogo(tipos);
        })
        .catch(() => setCatalogo([]));
    }

    cargarResumen();
  }, []);

  // ==========================================
  // CARGAR SOCIOS
  // ==========================================
  useEffect(() => {
    const fetchSocios = async () => {
      try {
        const token = localStorage.getItem('auth_token');
        const response = await fetch(`${API_URL}/socios?select=1`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          setSocios(data);
        }
      } catch (err) { console.error(err); }
    };
    fetchSocios();
  }, []);

  // ==========================================
  // CARGAR EXPEDIENTES DEL SOCIO SELECCIONADO
  // ==========================================
  useEffect(() => {
    if (selectedSocio) {
      const fetchExpedientes = async () => {
        setIsLoading(true);
        try {
          const token = localStorage.getItem('auth_token');
          const response = await fetch(`${API_URL}/expedientes?socio_id=${selectedSocio.id}&incluir_unidades=1`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (response.ok) {
            const data = await response.json();
            setExpedientes(data);
          }
        } catch (err) { console.error(err); }
        finally { setIsLoading(false); }
      };
      fetchExpedientes();
    }
  }, [selectedSocio]);

  // Los cupos que paso por manos de este socio. En efecto aparte y tocando el
  // estado solo en los callbacks: un setState sincrono aqui dispara renders en
  // cascada, que es el aviso que eslint ya tiene abierto en otras pantallas.
  useEffect(() => {
    if (!selectedSocio) return undefined;

    let vigente = true;

    apiClient.get(`/socios/${selectedSocio.id}/traspasos`)
      .then((datos) => { if (vigente) setTraspasosDelSocio(datos || []); })
      .catch(() => { if (vigente) setTraspasosDelSocio([]); });

    return () => { vigente = false; };
  }, [selectedSocio]);

  // ==========================================
  // SUBIR ARCHIVO (FORM DATA)
  // ==========================================
  const handleUpload = async (e) => {
    e.preventDefault();
    if (!editingDocument && !fileData.archivo) return setUploadError('Debe seleccionar un archivo.');
    setUploadError('');

    if (!fileData.tipo_expediente) return setUploadError('Debe indicar qué documento es.');
    if (tipoSeleccionado?.vence && !fileData.fecha_vencimiento) {
      return setUploadError('Este documento caduca: indica su fecha de vencimiento.');
    }
    if (!editingDocument && esDeUnidad && !vehiculoIdParaSubir) {
      return setUploadError('Este documento es del vehículo: indica de qué unidad.');
    }

    setIsUploading(true);
    const formData = new FormData();
    if (editingDocument) {
      formData.append('_method', 'PATCH');
    } else {
      if (esDeUnidad) formData.append('vehiculo_id', vehiculoIdParaSubir);
      else formData.append('socio_id', selectedSocio.id);
      formData.append('tipo_expediente', fileData.tipo_expediente);
    }
    formData.append('nombre_documento', fileData.nombre);
    formData.append('etiquetas', JSON.stringify(fileData.etiquetas));
    if (fileData.archivo) formData.append('archivo', fileData.archivo);
    formData.append('numero_documento', fileData.numero_documento);
    formData.append('fecha_emision', fileData.fecha_emision);
    formData.append('fecha_vencimiento', fileData.fecha_vencimiento);
    // Para la matricula y la habilitacion, la fecha que se acaba de escribir
    // puede ir directa a la ficha de la unidad: es la que mueve el estado de
    // vigencia y los avisos, y antes habia que teclearla alli otra vez.
    if (SINCRONIZABLES.includes(fileData.tipo_expediente)) {
      formData.append('actualizar_unidad', fileData.actualizar_unidad ? '1' : '0');
    }

    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(editingDocument ? `${API_URL}/expedientes/${editingDocument.id}` : `${API_URL}/expedientes`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }, // NO poner Content-Type, el navegador lo hará solo
        body: formData
      });

      if (response.ok) {
        const data = await response.json();
        setExpedientes((actuales) => editingDocument
          ? actuales.map((doc) => doc.id === editingDocument.id ? data.expediente : doc)
          : [data.expediente, ...actuales]);
        setIsModalOpen(false);
        setEditingDocument(null);
        setFileData({ nombre: '', archivo: null, tipo_expediente: '', etiquetas: [], numero_documento: '', fecha_emision: '', fecha_vencimiento: '', vehiculo_id: '', actualizar_unidad: true });
        cargarResumen();
        showSuccessToast(editingDocument ? 'Documento actualizado exitosamente.' : 'Documento subido exitosamente.');
      } else {
        const error = await response.json().catch(() => null);
        const primerError = error?.errors ? Object.values(error.errors)[0][0] : null;
        setUploadError(primerError || error?.message || 'No se pudo guardar el documento.');
      }
    } catch {
      setUploadError('Error de conexión.');
    } finally { setIsUploading(false); }
  };

  const deleteDocument = async (id) => {
    if (!(await confirmDialog('¿Eliminar este documento permanentemente?'))) return;
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`${API_URL}/expedientes/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        setExpedientes((actuales) => actuales.filter((documento) => documento.id !== id));
        cargarResumen();
        showSuccessToast('Documento eliminado exitosamente.');
      }
    } catch { showErrorToast('Error al eliminar.'); }
  };

  // El backend devuelve un enlace temporal (5 min) que apunta directo al
  // bucket en R2: el navegador abre el archivo ahi, no pasa por nuestro servidor.
  const downloadDocument = async (doc) => {
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`${API_URL}/expedientes/${doc.id}/download`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (!response.ok) {
        throw new Error('No se pudo abrir el documento.');
      }

      const { url } = await response.json();
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      showErrorToast('No se pudo abrir el documento.');
    }
  };

  // Filtrado de lista lateral
  const sociosFiltrados = socios.filter(s => 
    (s.nombre || '').toLowerCase().includes(searchSocio.toLowerCase()) || 
    (s.vehiculos?.[0]?.numero_vehiculo ?? '').toString().includes(searchSocio)
  );

  return (
    <div className="flex h-[calc(100vh-4rem)] min-h-0 flex-col overflow-hidden bg-slate-50 md:h-[calc(100vh-5rem)] md:flex-row">
      
      {/* PANEL IZQUIERDO: LISTA DE SOCIOS */}
      <aside className="flex h-80 w-full flex-shrink-0 flex-col border-b border-slate-200 bg-white md:h-auto md:w-80 md:border-b-0 md:border-r">
        <div className="p-4 sm:p-6 border-b border-slate-100">
          <h3 className="text-lg font-bold text-slate-800 mb-4 flex items-center">
            <Users className="w-5 h-5 mr-2 text-yellow-500" /> Socios
          </h3>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input 
              type="text" placeholder="Buscar..." value={searchSocio} onChange={(e) => setSearchSocio(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-100 border-none rounded-xl text-sm focus:ring-2 focus:ring-yellow-400"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {sociosFiltrados.map(socio => (
            <button 
              key={socio.id}
              onClick={() => setSelectedSocio(socio)}
              className={`w-full p-4 flex items-center text-left border-b border-slate-50 transition-colors
                ${selectedSocio?.id === socio.id ? 'bg-yellow-50 border-r-4 border-r-yellow-500' : 'hover:bg-slate-50'}`}
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center font-bold text-slate-500 mr-3">
                {socio.vehiculos?.[0]?.numero_vehiculo ?? ''}
              </div>
              <div className="overflow-hidden flex-1">
                <p className="font-semibold text-slate-800 text-sm truncate">{socio.nombre}</p>
                <p className="text-xs text-slate-400">{socio.vehiculos?.[0]?.identificador ?? ''}</p>
              </div>
              {/* De un vistazo: a quien le falta documentacion obligatoria */}
              {resumenPorSocio[socio.id] && (
                <span
                  title={resumenPorSocio[socio.id].completo
                    ? 'Expediente completo'
                      : resumenPorSocio[socio.id].faltantes.length > 0
                        ? `Faltan ${resumenPorSocio[socio.id].faltantes.length} documentos obligatorios`
                        : 'Hay documentos vencidos'}
                  className={`ml-2 flex-shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                    resumenPorSocio[socio.id].completo
                      ? 'bg-green-100 text-green-700'
                      : 'bg-red-100 text-red-700'
                  }`}
                >
                  {resumenPorSocio[socio.id].obligatorios_presentes}/{resumenPorSocio[socio.id].obligatorios_totales}
                </span>
              )}
            </button>
          ))}
        </div>
      </aside>

      {/* PANEL DERECHO: CARPETA VIRTUAL */}
      <main className="min-h-0 flex-1 flex flex-col overflow-hidden">
        {selectedSocio ? (
          <>
            <header className="flex shrink-0 flex-col gap-4 border-b border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-800 flex items-center">
                  <FolderOpen className="w-6 h-6 mr-3 text-yellow-500" />
                  Expediente de {selectedSocio.nombre}
                </h2>
                <p className="text-sm text-slate-500">Unidad: {selectedSocio.vehiculos?.[0]?.numero_vehiculo ?? ''} | {selectedSocio.vehiculos?.[0]?.identificador ?? ''}</p>
              </div>
              <button 
                onClick={openCreateModal}
                className="w-full sm:w-auto bg-slate-900 text-yellow-400 px-5 py-2.5 rounded-xl font-bold flex items-center justify-center hover:bg-slate-800 transition-all shadow-md"
              >
                <Upload className="w-5 h-5 mr-2" /> Subir Documento
              </button>
            </header>

            {/* Los cupos que paso por sus manos. Es lo que la compañia consulta
                cuando alguien reclama una accion: no basta con saber que unidad
                tiene hoy, hay que poder decir cual entrego y a quien. */}
            {traspasosDelSocio.length > 0 && (
              <div className="max-h-40 shrink-0 overflow-y-auto border-b border-slate-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
                <p className="mb-3 flex items-center text-sm font-bold text-slate-700">
                  <ArrowRightLeft className="mr-2 h-4 w-4 text-yellow-500" />
                  Cupos que recibió o entregó
                </p>
                <ul className="flex flex-wrap gap-2">
                  {traspasosDelSocio.map((t) => (
                    <li
                      key={t.id}
                      className={`rounded-xl border px-3 py-2 text-xs ${
                        t.direccion === 'Recibió'
                          ? 'border-green-200 bg-green-50 text-green-800'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      <span className="font-bold">{t.direccion}</span> la unidad{' '}
                      <span className="font-semibold">{t.unidad?.numero_vehiculo ?? '—'}</span>
                      {t.contraparte && (
                        <> {t.direccion === 'Recibió' ? 'de' : 'a'} <span className="font-semibold">{t.contraparte}</span></>
                      )}
                      <span className="ml-1 text-slate-400">· {t.fecha_traspaso ?? 'sin fecha'}</span>
                      {t.numero_resolucion && (
                        <span className="ml-1 text-slate-400">· Res. {t.numero_resolucion}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Que le falta a este expediente: la pregunta que antes habia que
                responder hojeando la carpeta fisica. */}
            {resumenActual && !resumenActual.completo && (
              <div className="shrink-0 border-b border-red-100 bg-red-50 px-4 py-3 sm:px-6 lg:px-8">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <AlertCircle className="h-4 w-4 flex-shrink-0 text-red-500" />
                  {resumenActual.faltantes.length > 0 && (
                    <span className="font-semibold text-red-800">
                      Faltan: {resumenActual.faltantes.map((f) => `${f.etiqueta}${f.unidad ? ` (unidad ${f.unidad})` : ''}`).join(', ')}.
                    </span>
                  )}
                  {resumenActual.vencidos.length > 0 && (
                    <span className="font-semibold text-red-800">
                      Vencidos: {resumenActual.vencidos.map((v) => `${v.etiqueta}${v.unidad ? ` (unidad ${v.unidad})` : ''}`).join(', ')}.
                    </span>
                  )}
                </div>
              </div>
            )}

            {resumenActual?.completo && resumenActual.por_vencer.length > 0 && (
              <div className="shrink-0 border-b border-amber-100 bg-amber-50 px-4 py-3 sm:px-6 lg:px-8">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Clock className="h-4 w-4 flex-shrink-0 text-amber-500" />
                  <span className="font-semibold text-amber-800">
                    Por vencer: {resumenActual.por_vencer.map((d) => `${d.etiqueta}${d.unidad ? ` (unidad ${d.unidad})` : ''} (${d.dias_para_vencer} días)`).join(', ')}.
                  </span>
                </div>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
              {isLoading ? (
                <div className="flex flex-col items-center justify-center h-full text-slate-400">
                  <Loader2 className="w-10 h-10 animate-spin mb-4 text-yellow-500" />
                  <p>Abriendo archivador...</p>
                </div>
              ) : expedientes.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-slate-400 border-2 border-dashed border-slate-200 rounded-3xl">
                  <FileText className="w-16 h-16 mb-4 opacity-20" />
                  <p className="text-lg font-medium">La carpeta está vacía</p>
                  <p className="text-sm">Empieza subiendo la matrícula o cédula del socio.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 sm:gap-6">
                  {expedientes.map(doc => (
                    <div key={doc.id} title={doc.nombre_documento} className="group bg-white p-4 rounded-2xl border border-slate-200 hover:shadow-xl transition-all relative">
                      <div className="aspect-square bg-slate-50 rounded-xl mb-4 flex items-center justify-center overflow-hidden">
                        {['jpg', 'jpeg', 'png'].includes(doc.tipo_documento.toLowerCase()) ? (
                          <img src={doc.url_archivo} alt="doc" className="w-full h-full object-cover" />
                        ) : (
                          <FileText className="w-12 h-12 text-blue-500" />
                        )}
                      </div>
                      <p className="font-bold text-slate-800 text-xs truncate mb-0.5">{doc.nombre_documento}</p>
                      <p className="text-[10px] text-slate-500 font-semibold truncate mb-1.5">
                        {doc.tipo_etiqueta}
                        {doc.vehiculo_id && (
                          <span className="ml-1 rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-600">
                            unidad {nombreDeUnidad(doc.vehiculo_id)}
                          </span>
                        )}
                      </p>
                      {doc.etiquetas_legibles?.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1" aria-label="También contiene">
                          {doc.etiquetas_legibles.map((etiqueta) => (
                            <span key={etiqueta} className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">{etiqueta}</span>
                          ))}
                        </div>
                      )}

                      {/* Vigencia: lo que permite saber que documentos caducaron */}
                      {doc.estado_vigencia !== 'Sin vencimiento' && (() => {
                        const estilo = ESTILO_VIGENCIA[doc.estado_vigencia] ?? ESTILO_VIGENCIA['Vigente'];
                        const Icono = estilo.icono;
                        return (
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold mb-1 ${estilo.chip}`}>
                            <Icono className="w-3 h-3 mr-1" />
                            {doc.estado_vigencia === 'Vencido'
                              ? `Venció hace ${Math.abs(doc.dias_para_vencer)} d`
                              : doc.estado_vigencia === 'Por vencer'
                                ? `Vence en ${doc.dias_para_vencer} d`
                                : 'Vigente'}
                          </span>
                        );
                      })()}

                      <p className="text-[10px] text-slate-400 uppercase font-bold">{doc.tipo_documento} • {new Date(doc.created_at).toLocaleDateString()}</p>
                      
                      {/* Acciones flotantes */}
                      <div className="absolute top-2 right-2 flex space-x-1">
                        <button onClick={() => downloadDocument(doc)} className="p-1.5 bg-white shadow-md rounded-lg text-blue-600 hover:bg-blue-50" title="Abrir documento" aria-label={`Abrir ${doc.nombre_documento}`}>
                          <ExternalLink className="w-4 h-4" />
                        </button>
                        <button onClick={() => openEditModal(doc)} className="p-1.5 bg-white shadow-md rounded-lg text-slate-700 hover:bg-slate-100" title="Editar documento" aria-label={`Editar ${doc.nombre_documento}`}>
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button onClick={() => deleteDocument(doc.id)} className="p-1.5 bg-white shadow-md rounded-lg text-red-600 hover:bg-red-50" title="Eliminar documento" aria-label={`Eliminar ${doc.nombre_documento}`}>
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-slate-400">
            <div className="bg-white p-10 rounded-full shadow-inner mb-6">
              <FolderOpen className="w-20 h-20 opacity-10" />
            </div>
            <h3 className="text-xl font-bold text-slate-600">Gestión de Expedientes</h3>
            <p className="max-w-xs text-center mt-2">Selecciona un socio de la lista izquierda para ver sus documentos digitalizados.</p>
          </div>
        )}
      </main>

      {/* MODAL DE SUBIDA */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b p-4 sm:p-6">
              <h3 className="text-xl font-bold">{editingDocument ? 'Editar documento' : 'Subir documento'}</h3>
              <button type="button" aria-label="Cerrar" onClick={() => setIsModalOpen(false)}><X className="w-6 h-6 text-slate-400" /></button>
            </div>
            <form onSubmit={handleUpload} className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-6">
              {uploadError && <div className="p-3 bg-red-50 text-red-600 rounded-xl text-xs flex items-center"><AlertCircle className="w-4 h-4 mr-2" /> {uploadError}</div>}
              
              <div>
                <label className="block text-sm font-bold mb-2">Nombre del Documento</label>
                <input 
                  type="text" required maxLength="80" value={fileData.nombre} onChange={(e) => setFileData({...fileData, nombre: limitText(e.target.value, 80)})}
                  placeholder="Ej: Matrícula 2026" className="w-full px-4 py-3 bg-slate-100 rounded-xl border-none focus:ring-2 focus:ring-yellow-400"
                />
              </div>

              {/* Clasificar el documento es lo que permite despues saber que
                  falta en un expediente y que esta por caducar. */}
              <div>
                <label className="block text-sm font-bold mb-2">¿Qué documento es?</label>
                <select
                  required disabled={Boolean(editingDocument)} value={fileData.tipo_expediente}
                  onChange={(e) => setFileData({ ...fileData, tipo_expediente: e.target.value, etiquetas: fileData.etiquetas.filter((valor) => valor !== e.target.value), fecha_emision: '', fecha_vencimiento: '', vehiculo_id: '', actualizar_unidad: true })}
                  className="w-full px-4 py-3 bg-slate-100 rounded-xl border-none focus:ring-2 focus:ring-yellow-400 disabled:opacity-70"
                >
                  <option value="" disabled>-- Selecciona el tipo --</option>
                  {catalogo.map((t) => (
                    <option key={t.valor} value={t.valor}>
                      {t.etiqueta}{t.obligatorio ? ' (obligatorio)' : ''}
                    </option>
                  ))}
                </select>
                {editingDocument && <p className="mt-1 text-xs text-slate-500">El tipo y el titular del documento se conservan al editarlo.</p>}
              </div>

              {fileData.tipo_expediente && (
                <fieldset className="rounded-xl border border-slate-200 p-4">
                  <legend className="px-1 text-sm font-bold">También contiene (opcional)</legend>
                  <p className="mb-3 text-xs text-slate-500">Marca otros trámites que aparecen dentro del mismo PDF. Estas etiquetas ayudan a encontrarlo; no cambian la vigencia ni los documentos obligatorios.</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {opcionesEtiquetas.map((opcion) => (
                      <label key={opcion.valor} className="flex items-start gap-2 text-sm text-slate-700">
                        <input type="checkbox" className="mt-0.5" checked={fileData.etiquetas.includes(opcion.valor)}
                          disabled={!fileData.etiquetas.includes(opcion.valor) && fileData.etiquetas.length >= 5}
                          onChange={(e) => setFileData((actual) => ({ ...actual, etiquetas: e.target.checked
                            ? [...actual.etiquetas, opcion.valor]
                            : actual.etiquetas.filter((valor) => valor !== opcion.valor) }))} />
                        {opcion.etiqueta}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {/* Los papeles del auto se asignan directamente si solo hay una unidad. */}
              {esDeUnidad && (
                <div>
                  {editingDocument ? (
                    <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
                      Unidad {nombreDeUnidad(editingDocument.vehiculo_id)}
                    </p>
                  ) : unidadesDelSocio.length === 0 ? (
                    <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-700">
                      Este socio no tiene ninguna unidad registrada. Registra primero el vehículo:
                      este documento describe el auto, no a la persona.
                    </p>
                  ) : unidadesDelSocio.length === 1 ? (
                    <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
                      Se asignará a la unidad <strong>{unidadesDelSocio[0].numero_vehiculo} · {unidadesDelSocio[0].identificador ?? unidadesDelSocio[0].placa}</strong>.
                    </p>
                  ) : (
                    <>
                      <label className="block text-sm font-bold mb-2">¿De qué unidad?</label>
                      <select
                        required value={fileData.vehiculo_id}
                        onChange={(e) => setFileData({ ...fileData, vehiculo_id: e.target.value, fecha_emision: '', fecha_vencimiento: '' })}
                        className="w-full px-4 py-3 bg-slate-100 rounded-xl border-none focus:ring-2 focus:ring-yellow-400"
                      >
                        <option value="" disabled>-- Selecciona la unidad --</option>
                        {unidadesDelSocio.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.numero_vehiculo} · {u.identificador ?? u.placa}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1 text-xs text-slate-400">
                        Se queda con la unidad: si el cupo cambia de socio, el documento sigue ahí.
                      </p>
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold mb-2">N° de documento <span className="font-normal text-slate-400">(opcional)</span></label>
                  <input
                    type="text" maxLength="60" value={fileData.numero_documento}
                    onChange={(e) => setFileData({ ...fileData, numero_documento: limitText(e.target.value, 60) })}
                    placeholder="Ej: 011-HV-013-DTTTSV-2025"
                    className="w-full px-4 py-3 bg-slate-100 rounded-xl border-none focus:ring-2 focus:ring-yellow-400 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-2">Fecha de emisión <span className="font-normal text-slate-400">(opcional)</span></label>
                  <input
                    type="date" max={hoyLocal()} value={fileData.fecha_emision}
                    onChange={(e) => setFileData({ ...fileData, fecha_emision: e.target.value })}
                    className="w-full px-4 py-3 bg-slate-100 rounded-xl border-none focus:ring-2 focus:ring-yellow-400 text-sm"
                  />
                </div>
              </div>

              {tipoSeleccionado?.vence && (
                <div>
                  <label className="block text-sm font-bold mb-2">Fecha de vencimiento</label>
                  <input
                    type="date" required min={SINCRONIZABLES.includes(fileData.tipo_expediente) ? undefined : hoyLocal()} value={fileData.fecha_vencimiento}
                    onChange={(e) => setFileData({ ...fileData, fecha_vencimiento: e.target.value })}
                    className="w-full px-4 py-3 bg-slate-100 rounded-xl border-none focus:ring-2 focus:ring-yellow-400"
                  />
                  <p className="text-xs text-slate-400 mt-1">
                    Este documento caduca. El sistema avisará 30 días antes del vencimiento.
                  </p>

                  {SINCRONIZABLES.includes(fileData.tipo_expediente) && (
                    <label className="mt-3 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
                      <input
                        type="checkbox"
                        checked={fileData.actualizar_unidad}
                        onChange={(e) => setFileData({ ...fileData, actualizar_unidad: e.target.checked })}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300"
                      />
                      <span>
                        <span className="font-semibold text-slate-700">Usar esta fecha como vigencia de la unidad.</span>{' '}
                        Así no hay que volver a escribirla en la ficha del vehículo. Es la fecha con la que
                        el sistema calcula si la unidad está vigente y cuándo avisar.
                      </span>
                    </label>
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-bold mb-2">{editingDocument ? 'Reemplazar archivo (opcional)' : 'Seleccionar archivo (PDF o imagen)'}</label>
                {editingDocument && <p className="mb-2 text-xs text-slate-500">Archivo actual: {editingDocument.tipo_documento.toUpperCase()}. Si no eliges otro, se conserva.</p>}
                <div className="relative group">
                  <input 
                    type="file" required={!editingDocument} accept=".pdf,.jpg,.jpeg,.png"
                    onChange={(e) => setFileData({...fileData, archivo: e.target.files[0]})}
                    className="absolute inset-0 opacity-0 cursor-pointer z-10"
                  />
                  <div className="border-2 border-dashed border-slate-200 rounded-2xl p-8 text-center group-hover:border-yellow-400 transition-colors">
                    <Upload className="w-8 h-8 mx-auto mb-2 text-slate-300 group-hover:text-yellow-500" />
                    <p className="text-xs text-slate-500">{fileData.archivo ? fileData.archivo.name : editingDocument ? 'Elegir un archivo nuevo' : 'Haga clic o arrastre aquí'}</p>
                  </div>
                </div>
              </div>

              <button 
                type="submit" disabled={isUploading}
                className="w-full py-4 bg-slate-900 text-yellow-400 rounded-2xl font-bold hover:bg-slate-800 transition-all flex justify-center items-center"
              >
                {isUploading ? <><Loader2 className="w-5 h-5 animate-spin mr-2" /> Guardando...</> : editingDocument ? 'Guardar cambios' : 'Empezar subida'}
              </button>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default ExpedientesScreen;
