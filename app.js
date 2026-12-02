// ============================================================
// CONFIGURACIÓN SUPABASE
// ============================================================
const SUPABASE_URL = 'https://tmucjycefiyhthgoladq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_GRERFbwae5xPLjMPG55zXA_Z2GWb3qB';
let sb = null;

// ============================================================
// LISTAS ESTÁTICAS
// ============================================================
// Áreas reales del sistema (usadas para asignar doctores y filtrar colas)
const AREAS_ESTATICAS = [
  'Medicina General',
  'Odontología',
  'Pediatría',
  'Obstetricia',
  'Papanicolaou',
  'Traumatología',
  'Fisioterapia',
  'Psicología Clínica',
  'Nutrición',
  'Urología',
  'Imagenología',
  'Electrocardiograma',
  'Farmacia',
  'Corte de Cabello',
  'Cirujano'
];

// Opciones que ve el Turnero al registrar al paciente.
// Algunas son alias que se redirigen a un área real con una nota de motivo.
const OPCIONES_ESPECIALIDAD = [
  { label: 'Medicina General', area: 'Medicina General', motivo: null },
  { label: 'Odontología', area: 'Odontología', motivo: null },
  { label: 'Pediatría', area: 'Pediatría', motivo: null },
  { label: 'Obstetricia', area: 'Obstetricia', motivo: null },
  { label: 'Solo Papanicolaou', area: 'Papanicolaou', motivo: null },
  { label: 'Traumatología', area: 'Traumatología', motivo: null },
  { label: 'Fisioterapia', area: 'Fisioterapia', motivo: null },
  { label: 'Psicología Clínica', area: 'Psicología Clínica', motivo: null },
  { label: 'Nutrición', area: 'Nutrición', motivo: null },
  { label: 'Urología', area: 'Urología', motivo: null },
  { label: 'Imagenología', area: 'Imagenología', motivo: null },
  { label: 'Electrocardiograma', area: 'Electrocardiograma', motivo: null },
  { label: 'Farmacia', area: 'Farmacia', motivo: null },
  { label: 'Corte de Cabello', area: 'Corte de Cabello', motivo: null },
  { label: 'Cirujano', area: 'Cirujano', motivo: null }
];



// ============================================================
// ESTADO GLOBAL
// ============================================================
const Estado = {
  role: null,           // 'turnero' | 'enfermera' | 'doctor' | 'admin'
  userName: '',
  adminPass: '',        // Se guarda temporalmente para las llamadas a RPC de admin
  areaId: null,         // Área seleccionada por el doctor
  sede: 'Sede A',       // Sede actual (código interno)
  nombreSedeA: 'Sede A',// Nombre público de la Sede A (legado/respaldo)
  nombreSedeB: 'Sede B',// Nombre público de la Sede B (legado/respaldo)
  sedes: [
    { id: null, codigo: 'Sede A', nombre: 'Sede A', orden: 1 },
    { id: null, codigo: 'Sede B', nombre: 'Sede B', orden: 2 }
  ],
  sedesDesdeBD: false,
  areas: [],
  areasRegistros: [],
  areasDesdeBD: false,
  enfermeras: [],
  online: false,
  autoRefreshInterval: null,
  brigadaDesde: null    // Timestamp ISO de inicio de brigada activa. Solo se muestran pacientes registrados DESDE esta fecha.
};

// ============================================================
// APP
// ============================================================
const app = {

  // ---- ARRANQUE ----
  async init() {
    Estado.areas = AREAS_ESTATICAS;
    this.llenarSelects();

    try {
      if (!window.supabase) throw new Error('SDK no disponible');

      // --- MONKEY PATCH FETCH PARA SEDES ---
      const originalFetch = window.fetch;
      window.__originalFetch = originalFetch.bind(window); // Guardar referencia segura
      window.fetch = async function () {
        let url = arguments[0];
        let options = arguments[1] || {};

        let urlStr = '';
        if (typeof url === 'string') urlStr = url;
        else if (url instanceof URL) urlStr = url.toString();
        else if (url && url.url) urlStr = url.url; // Request object (partial support)
        else urlStr = String(url);

        if (urlStr.includes('/rest/v1/pacientes_espera')) {
          const isGlobalSearch = urlStr.includes('skip_patch');
          if (Estado.sede && !isGlobalSearch) {
            // Para SELECT, UPDATE, DELETE (params en la URL)
            if (!options.method || options.method === 'GET' || options.method === 'HEAD') {
              urlStr += (urlStr.includes('?') ? '&' : '?') + 'sede=eq.' + encodeURIComponent(Estado.sede);
            }
            // Para INSERT y UPDATE (body en JSON)
            if ((options.method === 'POST' || options.method === 'PATCH') && options.body) {
              try {
                let body = JSON.parse(options.body);
                if (Array.isArray(body)) {
                  body.forEach(item => item.sede = Estado.sede);
                } else {
                  body.sede = Estado.sede;
                }
                options.body = JSON.stringify(body);
              } catch (e) { console.error('Fetch Patch Error', e); }
            }
          }
        }

        if (url instanceof URL) {
          arguments[0] = new URL(urlStr);
        } else if (typeof url === 'string') {
          arguments[0] = urlStr;
        } else if (url && url.url && typeof url.clone === 'function') {
          // If it's a Request object, we would need to clone and reconstruct it, 
          // but supabase-js typically doesn't pass Request objects directly to the global fetch.
          // We just override the url property if possible (it's read-only in standard Request, so we might fail here,
          // but supabase uses fetch(string, options)).
          arguments[0] = urlStr;
        } else {
          arguments[0] = urlStr;
        }
        arguments[1] = options;
        return originalFetch.apply(window, arguments);
      };
      // -------------------------------------

      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

      Estado.online = true;
      console.log('Supabase en línea (Multi-Sede Activo)');
      await this.cargarConfiguracionDP();
      await this.cargarSedes();
      await this.cargarAreas();
      this.verificarSesionGuardada();
    } catch (e) {
      Estado.online = false;
      console.warn('Modo offline / tabla no lista:', e.message);
    }
  },

  obtenerNombreSede(codigoSede) {
    if (!codigoSede) return '';
    const v = String(codigoSede).trim();
    const found = (Estado.sedes || []).find(
      s => s.codigo === v || s.codigo.toLowerCase() === v.toLowerCase() || s.nombre.toLowerCase() === v.toLowerCase()
    );
    if (found) return found.nombre;
    if (v === 'Sede A') return Estado.nombreSedeA || 'Sede A';
    if (v === 'Sede B') return Estado.nombreSedeB || 'Sede B';
    return v;
  },

  normalizarCodigoSede(valorSede) {
    const v = String(valorSede || '').trim();
    if (!v) return '';
    const found = (Estado.sedes || []).find(
      s => s.codigo.toLowerCase() === v.toLowerCase() || s.nombre.toLowerCase() === v.toLowerCase()
    );
    if (found) return found.codigo;
    if (Estado.nombreSedeA && v.toLowerCase() === Estado.nombreSedeA.toLowerCase()) return 'Sede A';
    if (Estado.nombreSedeB && v.toLowerCase() === Estado.nombreSedeB.toLowerCase()) return 'Sede B';
    return v;
  },

  async cargarSedes(selectedNewSede = null) {
    const fallbackSedes = () => [
      { id: null, codigo: 'Sede A', nombre: Estado.nombreSedeA || 'Sede A', orden: 1 },
      { id: null, codigo: 'Sede B', nombre: Estado.nombreSedeB || 'Sede B', orden: 2 }
    ];

    if (!Estado.online || !sb) {
      Estado.sedesDesdeBD = false;
      Estado.sedes = fallbackSedes();
      this.actualizarNombresSedesUI(selectedNewSede);
      return;
    }

    try {
      const { data, error } = await sb.from('sedes')
        .select('id, codigo, nombre, orden')
        .eq('activo', true)
        .order('orden', { ascending: true })
        .order('id', { ascending: true });

      if (error) throw error;

      Estado.sedesDesdeBD = true;
      Estado.sedes = (Array.isArray(data) ? data : [])
        .map(s => ({
          id: s.id,
          codigo: (s.codigo || s.nombre || '').trim(),
          nombre: (s.nombre || s.codigo || '').trim(),
          orden: s.orden ?? 100
        }))
        .filter(s => s.codigo);

      const sA = Estado.sedes.find(s => s.codigo === 'Sede A');
      const sB = Estado.sedes.find(s => s.codigo === 'Sede B');
      if (sA) Estado.nombreSedeA = sA.nombre;
      if (sB) Estado.nombreSedeB = sB.nombre;
    } catch (e) {
      console.warn('No se pudo cargar tabla sedes (usando sedes por defecto):', e.message);
      Estado.sedesDesdeBD = false;
      Estado.sedes = fallbackSedes();
    }

    if (Estado.sedes.length > 0 && !Estado.sedes.some(s => s.codigo === Estado.sede)) {
      Estado.sede = Estado.sedes[0].codigo;
      const sesionInfo = localStorage.getItem('turnero_session');
      if (sesionInfo) {
        try {
          const parsed = JSON.parse(sesionInfo);
          parsed.sede = Estado.sede;
          localStorage.setItem('turnero_session', JSON.stringify(parsed));
        } catch (e) { }
      }
    }

    this.actualizarNombresSedesUI(selectedNewSede);
  },

  async cargarAreas(selectedAdminArea = null) {
    if (!Estado.online || !sb) {
      Estado.areasDesdeBD = false;
      Estado.areas = [...AREAS_ESTATICAS];
      Estado.areasRegistros = [];
      this.llenarSelects(selectedAdminArea);
      return;
    }

    try {
      const { data, error } = await sb.from('areas')
        .select('id, nombre, orden')
        .eq('activo', true)
        .order('orden', { ascending: true })
        .order('id', { ascending: true });

      if (error) throw error;

      Estado.areasDesdeBD = true;
      Estado.areasRegistros = Array.isArray(data) ? data : [];
      Estado.areas = Estado.areasRegistros.map(r => (r.nombre || '').trim()).filter(Boolean);
    } catch (e) {
      console.warn('No se pudo cargar tabla areas (usando lista por defecto):', e.message);
      Estado.areasDesdeBD = false;
      Estado.areasRegistros = [];
      Estado.areas = [...AREAS_ESTATICAS];
    }

    this.llenarSelects(selectedAdminArea);
  },

  llenarSelects(selectedAdminArea = null) {
    const escHtml = (val) => String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    const listaAreas = Estado.areasDesdeBD
      ? Estado.areas
      : ((Estado.areas && Estado.areas.length > 0) ? Estado.areas : AREAS_ESTATICAS);

    // Opciones para el Turnero (mantiene alias como Solo Papanicolaou y agrega áreas nuevas)
    const selPac = document.getElementById('pacienteEspecialidad');
    if (selPac) {
      const prevPac = selPac.value;
      selPac.innerHTML = '<option value="">-- Seleccionar Área / Servicio --</option>';
      listaAreas.forEach(area => {
        const alias = OPCIONES_ESPECIALIDAD.find(op => op.area === area);
        const label = alias ? alias.label : area;
        selPac.innerHTML += `<option value="${escHtml(label)}">${escHtml(label)}</option>`;
      });
      if (prevPac && Array.from(selPac.options).some(o => o.value === prevPac)) {
        selPac.value = prevPac;
      }
    }

    // Áreas reales para el admin (doctores se asignan a áreas reales)
    const selAdmin = document.getElementById('adminNewArea');
    if (selAdmin) {
      const targetVal = selectedAdminArea !== null ? selectedAdminArea : selAdmin.value;
      selAdmin.innerHTML = '<option value="">-- Sin Área --</option>';
      listaAreas.forEach(a => {
        selAdmin.innerHTML += `<option value="${escHtml(a)}">${escHtml(a)}</option>`;
      });
      if (targetVal && Array.from(selAdmin.options).some(o => o.value === targetVal)) {
        selAdmin.value = targetVal;
      }
    }
  },

  async obtenerInicioBrigada() {
    if (!sb || !Estado.online) {
      const bG = localStorage.getItem('brigada_activa_desde_' + Estado.sede);
      Estado.brigadaDesde = bG || '2000-01-01T00:00:00.000Z';
      return;
    }
    // Usar __originalFetch si está disponible (evita que el monkey patch interfiera)
    const fetchFn = window.__originalFetch || window.fetch;
    try {
      // Buscar marcador con sede específica (nuevo formato)
      const { data: bData1 } = await sb.from('pacientes_espera')
        .select('created_at')
        .eq('nombre', '[SISTEMA_NUEVA_BRIGADA_' + Estado.sede + ']')
        .order('created_at', { ascending: false })
        .limit(1);

      // Buscar marcador sin sede (formato legado)
      const { data: bData2 } = await sb.from('pacientes_espera')
        .select('created_at')
        .eq('nombre', '[SISTEMA_NUEVA_BRIGADA]')
        .order('created_at', { ascending: false })
        .limit(1);

      // Tomar el más reciente entre los dos formatos
      const candidatos = [];
      if (Array.isArray(bData1) && bData1.length > 0) candidatos.push(bData1[0].created_at);
      if (Array.isArray(bData2) && bData2.length > 0) candidatos.push(bData2[0].created_at);

      if (candidatos.length > 0) {
        candidatos.sort((a, b) => new Date(b) - new Date(a));
        Estado.brigadaDesde = candidatos[0];
        localStorage.setItem('brigada_activa_desde_' + Estado.sede, Estado.brigadaDesde);
      } else {
        // Sin brigada en BD, usar localStorage o fecha muy vieja
        const bG = localStorage.getItem('brigada_activa_desde_' + Estado.sede);
        Estado.brigadaDesde = bG || '2000-01-01T00:00:00.000Z';
      }
      console.log('Brigada cargada para', Estado.sede, 'desde:', Estado.brigadaDesde);
    } catch (e) {
      console.error('Error obtenerInicioBrigada:', e);
      const bG = localStorage.getItem('brigada_activa_desde_' + Estado.sede);
      Estado.brigadaDesde = bG || '2000-01-01T00:00:00.000Z';
    }
  },

  verificarSesionGuardada() {
    const sesionInfo = localStorage.getItem('turnero_session');
    if (sesionInfo) {
      try {
        const parsed = JSON.parse(sesionInfo);
        Estado.role = parsed.role;
        Estado.userName = parsed.userName;
        Estado.areaId = parsed.areaId;
        Estado.adminPass = parsed.adminPass || '';
        Estado.sede = parsed.sede || 'Sede A';
        this.restaurarVistaSegunRol();
      } catch (e) {
        console.error('Error parseando sesión', e);
      }
    }
  },

  async restaurarVistaSegunRol() {
    await this.cargarSedes();
    await this.obtenerInicioBrigada();
    await this.cargarAreas();
    if (Estado.role === 'admin') {
      const nombreSedeActual = this.obtenerNombreSede(Estado.sede);
      this.cerrarOverlay('ADMINISTRADOR', 'Admin · ' + nombreSedeActual);
      this.mostrarVista('admin');

      const select = document.getElementById('adminSedeSelector');
      if (select) select.value = Estado.sede;

      this.adminCargarUsuarios();
      this.cargarConfiguracionDP();
      setTimeout(() => this._actualizarInfoBrigada(), 100);
    } else if (Estado.role === 'turnero') {
      this.cerrarOverlay('RECEPCIÓN', Estado.userName);
      this.mostrarVista('darTurno');
      this.cargarHistorialTurnero();
      this.cargarAgenda();
    } else if (Estado.role === 'enfermera') {
      this.cerrarOverlay('ENFERMERÍA', Estado.userName);
      this.mostrarVista('triaje');
      this.cargarPacientesTriaje();
      if (Estado.autoRefreshInterval) clearInterval(Estado.autoRefreshInterval);
      Estado.autoRefreshInterval = setInterval(() => this.cargarPacientesTriaje(), 5000);
    } else if (Estado.role === 'doctor') {
      if (!Estado.areaId) return; // Error preventivo
      this.cerrarOverlay('MÉDICO', Estado.areaId);
      const titulo = document.getElementById('tituloConsultorio');
      if (titulo) titulo.innerText = 'Área: ' + Estado.areaId;
      this.mostrarVista('misPacientes');
      await this.cargarPacientesArea();
      if (Estado.autoRefreshInterval) clearInterval(Estado.autoRefreshInterval);
      Estado.autoRefreshInterval = setInterval(() => this.cargarPacientesArea(), 5000);
    }
    this.activarTab('Principal');
  },

  // ---- NAVEGACIÓN ----

  activarTab(tabId) {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    const btn = document.getElementById('navBtn' + tabId);
    if (btn) btn.classList.add('active');
  },

  mostrarVista(vistaId) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const el = document.getElementById('view-' + vistaId);
    if (el) el.classList.add('active');
  },

  cerrarOverlay(badge, nombre) {
    document.getElementById('overlay').style.display = 'none';
    const rb = document.getElementById('roleBadge');
    const dn = document.getElementById('displayUserName');
    if (rb) rb.innerText = badge;
    if (dn) dn.innerText = nombre;

    // Mostrar el header al iniciar sesión
    const header = document.querySelector('header');
    if (header) header.style.display = '';

    const nav = document.getElementById('mainNav');
    if (nav) nav.style.display = 'block';

    const btnDash = document.getElementById('navBtnDashboard');
    if (btnDash) {
      btnDash.style.display = Estado.role === 'admin' ? 'inline-block' : 'none';
    }

    const btnEstado = document.getElementById('navBtnEstadoTurnos');
    if (btnEstado) {
      btnEstado.style.display = (Estado.role === 'turnero' || Estado.role === 'admin') ? 'inline-block' : 'none';
    }
  },

  // ---- CERRAR SESIÓN ----
  cerrarSesion() {
    if (Estado.autoRefreshInterval) {
      clearInterval(Estado.autoRefreshInterval);
      Estado.autoRefreshInterval = null;
    }
    Estado.role = null;
    Estado.userName = '';
    Estado.areaId = null;
    Estado.adminPass = '';
    localStorage.removeItem('turnero_session');
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById('overlay').style.display = 'flex';
    const nav = document.getElementById('mainNav');
    if (nav) nav.style.display = 'none';
    // Ocultar el header al cerrar sesión para que no quede visible sobre el login (especialmente en móvil)
    const header = document.querySelector('header');
    if (header) header.style.display = 'none';
    document.getElementById('loginUsername').value = '';
    document.getElementById('loginPassword').value = '';
  },

  // ============================================================
  // MODO PANTALLA PÚBLICA (TV)
  // ============================================================
  tvInterval: null,
  tvUltimos: [],
  tvPrimeraCargaHecha: false,

  async abrirModoTV() {
    document.getElementById('overlay').style.display = 'none';
    const header = document.querySelector('header');
    if (header) header.style.display = 'none';
    const loginSedeSelect = document.getElementById('loginSede');
    if (loginSedeSelect && loginSedeSelect.value) {
      Estado.sede = loginSedeSelect.value;
    }

    this.mostrarVista('tv');

    // Reproducir video institucional solo mientras la TV está abierta
    const tvVideo = document.getElementById('tvVideoPlayer');
    if (tvVideo) {
      tvVideo.play().catch(() => { });
    }

    await this.obtenerInicioBrigada(); // Cargar brigada para la TV

    const tvSedeDisplay = document.getElementById('tvSedeDisplay');
    if (tvSedeDisplay) {
      tvSedeDisplay.innerText = this.obtenerNombreSede(Estado.sede) || '';
    }

    // Activar sonido inicial para permisos de navegador (autoplay policy)
    // y forzar la carga de voces disponibles
    try {
      const u = new SpeechSynthesisUtterance('');
      u.volume = 0;
      speechSynthesis.speak(u);
      // Forzar carga inmediata de la lista de voces
      window.speechSynthesis.getVoices();
    } catch (e) { }

    this.tvUltimos = [];
    this.tvPrimeraCargaHecha = false;
    this.tvInterval = setInterval(() => this.actualizarTV(), 3000);
    this.actualizarTV();
  },

  cerrarModoTV() {
    if (this.tvInterval) clearInterval(this.tvInterval);
    const tvVideo = document.getElementById('tvVideoPlayer');
    if (tvVideo) {
      tvVideo.pause();
      tvVideo.muted = true;
    }
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { }
    document.getElementById('overlay').style.display = 'flex';
    const header = document.querySelector('header');
    if (header) header.style.display = 'none';
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  },

  // ============================================================
  // MODO AUTOSERVICIO (KIOSCO DE TURNOS PARA PACIENTES)
  // ============================================================
  kioscoClockInterval: null,
  kioscoCountdownInterval: null,
  kioscoEspecialidadSeleccionada: null,
  kioscoUltimoTurno: null,

  async abrirModoKiosco() {
    document.getElementById('overlay').style.display = 'none';
    const header = document.querySelector('header');
    if (header) header.style.display = 'none';
    const nav = document.getElementById('mainNav');
    if (nav) nav.style.display = 'none';

    const loginSedeSelect = document.getElementById('loginSede');
    if (loginSedeSelect && loginSedeSelect.value) {
      Estado.sede = loginSedeSelect.value;
    }

    this.mostrarVista('kiosco');

    if (Estado.online && sb) {
      await this.cargarSedes();
      await this.cargarAreas();
      await this.obtenerInicioBrigada();
    }

    const kioscoSedeDisplay = document.getElementById('kioscoSedeDisplay');
    if (kioscoSedeDisplay) {
      kioscoSedeDisplay.innerText = this.obtenerNombreSede(Estado.sede) || '';
    }

    this.kioscoActualizarReloj();
    if (this.kioscoClockInterval) clearInterval(this.kioscoClockInterval);
    this.kioscoClockInterval = setInterval(() => this.kioscoActualizarReloj(), 1000);

    this.kioscoReiniciar();
  },

  cerrarModoKiosco() {
    if (this.kioscoClockInterval) {
      clearInterval(this.kioscoClockInterval);
      this.kioscoClockInterval = null;
    }
    if (this.kioscoCountdownInterval) {
      clearInterval(this.kioscoCountdownInterval);
      this.kioscoCountdownInterval = null;
    }
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById('overlay').style.display = 'flex';
    const header = document.querySelector('header');
    if (header) header.style.display = 'none';
  },

  kioscoActualizarReloj() {
    const ahora = new Date();
    const elC = document.getElementById('kioscoClock');
    if (elC) elC.innerText = ahora.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    const elD = document.getElementById('kioscoDate');
    if (elD) elD.innerText = ahora.toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  },

  kioscoMostrarPaso(paso) {
    [1, 2, 3].forEach(n => {
      const card = document.getElementById('kioscoStep' + n);
      if (card) card.style.display = n === paso ? 'flex' : 'none';
      const ind = document.getElementById('kioscoStepInd' + n);
      if (ind) {
        ind.classList.toggle('is-active', n === paso);
        ind.classList.toggle('is-done', n < paso);
      }
    });
    const grid = document.getElementById('kioscoAreasGrid');
    if (grid) grid.scrollTop = 0;
  },

  kioscoLimpiarFormulario() {
    ['kioscoCedula', 'kioscoNombre', 'kioscoCelular', 'kioscoDireccion'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    const fb = document.getElementById('kioscoCedulaFeedback');
    if (fb) {
      fb.style.display = 'none';
      fb.className = 'kiosk-feedback';
      fb.textContent = '';
    }
    this.kioscoEspecialidadSeleccionada = null;
    const ced = document.getElementById('kioscoCedula');
    if (ced) setTimeout(() => ced.focus(), 40);
  },

  kioscoReiniciar() {
    if (this.kioscoCountdownInterval) {
      clearInterval(this.kioscoCountdownInterval);
      this.kioscoCountdownInterval = null;
    }
    this.kioscoUltimoTurno = null;
    this.kioscoLimpiarFormulario();
    this.kioscoMostrarPaso(1);
  },

  async kioscoBuscarPaciente(focusNext = false) {
    const cedulaInput = document.getElementById('kioscoCedula');
    const feedback = document.getElementById('kioscoCedulaFeedback');
    if (!cedulaInput) return;

    const cedula = cedulaInput.value.trim();
    if (!cedula || cedula.length < 5) {
      if (feedback) feedback.style.display = 'none';
      return;
    }

    if (!Estado.online || !sb) return;

    if (feedback) {
      feedback.style.display = 'block';
      feedback.className = 'kiosk-feedback';
      feedback.textContent = 'Buscando paciente...';
    }

    try {
      const fetchFn = window.__originalFetch || window.fetch;
      const resp = await fetchFn(
        SUPABASE_URL + '/rest/v1/pacientes_espera?select=nombre,celular,direccion&cedula=eq.' + encodeURIComponent(cedula) + '&order=created_at.desc&limit=1',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.message || 'Error en búsqueda');

      const valido = Array.isArray(data)
        ? data.find(p => p && !String(p.nombre || '').startsWith('[SISTEMA_NUEVA_BRIGADA'))
        : null;

      if (valido) {
        let nombreLimpio = valido.nombre || '';
        if (nombreLimpio.startsWith('[')) {
          nombreLimpio = nombreLimpio.replace(/^\[.*?\]\s*/, '');
        }
        const elNom = document.getElementById('kioscoNombre');
        const elCel = document.getElementById('kioscoCelular');
        const elDir = document.getElementById('kioscoDireccion');
        if (elNom) elNom.value = nombreLimpio;
        if (elCel && valido.celular) elCel.value = valido.celular;
        if (elDir && valido.direccion) elDir.value = valido.direccion;

        if (feedback) {
          feedback.className = 'kiosk-feedback is-found';
          feedback.textContent = 'Paciente encontrado. Tus datos se completaron automáticamente.';
        }
      } else {
        if (feedback) {
          feedback.className = 'kiosk-feedback';
          feedback.textContent = 'Paciente nuevo. Por favor completa tus nombres y datos.';
        }
        if (focusNext) {
          const elNom = document.getElementById('kioscoNombre');
          if (elNom) elNom.focus();
        }
      }
    } catch (e) {
      console.error('Error buscando paciente en kiosco:', e);
      if (feedback) feedback.style.display = 'none';
    }
  },

  async kioscoIrPasoEspecialidad() {
    const cedula = (document.getElementById('kioscoCedula')?.value || '').trim();
    const nombre = (document.getElementById('kioscoNombre')?.value || '').trim();

    if (!cedula || cedula.length < 5) {
      this.toast('Por favor ingresa un número de cédula válido', 'error');
      document.getElementById('kioscoCedula')?.focus();
      return;
    }
    if (!nombre || nombre.length < 3) {
      this.toast('Por favor ingresa tus nombres y apellidos completos', 'error');
      document.getElementById('kioscoNombre')?.focus();
      return;
    }

    if (Estado.online && sb) {
      await this.cargarAreas();
    }

    const resumenEl = document.getElementById('kioscoResumenPaciente');
    if (resumenEl) resumenEl.textContent = nombre;

    const listaAreas = Estado.areasDesdeBD
      ? Estado.areas
      : ((Estado.areas && Estado.areas.length > 0) ? Estado.areas : AREAS_ESTATICAS);

    const grid = document.getElementById('kioscoAreasGrid');
    const btnConfirmar = document.getElementById('btnKioscoConfirmar');
    this.kioscoEspecialidadSeleccionada = null;
    if (btnConfirmar) btnConfirmar.disabled = true;

    const escHtml = (val) => String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    if (grid) {
      if (!listaAreas || listaAreas.length === 0) {
        grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:#71717a;padding:1.5rem;">No hay especialidades disponibles en este momento.</div>';
      } else {
        grid.innerHTML = listaAreas.map((area, idx) => {
          const alias = OPCIONES_ESPECIALIDAD.find(op => op.area === area);
          const label = alias ? alias.label : area;
          return `
            <button type="button" class="kiosk-area-btn" data-kiosco-area="${escHtml(label)}" data-idx="${idx}">
              <span>${escHtml(label)}</span>
              <span class="kiosk-area-check">
                <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
              </span>
            </button>
          `;
        }).join('');

        grid.querySelectorAll('.kiosk-area-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const label = btn.getAttribute('data-kiosco-area');
            this.kioscoSeleccionarEspecialidad(label, btn);
          });
        });
      }
    }

    this.kioscoMostrarPaso(2);
  },

  kioscoSeleccionarEspecialidad(label, btnEl) {
    this.kioscoEspecialidadSeleccionada = label;
    document.querySelectorAll('#kioscoAreasGrid .kiosk-area-btn').forEach(b => b.classList.remove('is-selected'));
    if (btnEl) btnEl.classList.add('is-selected');
    const btnConfirmar = document.getElementById('btnKioscoConfirmar');
    if (btnConfirmar) btnConfirmar.disabled = false;
  },

  async kioscoConfirmarTurno() {
    const cedula = (document.getElementById('kioscoCedula')?.value || '').trim();
    const nombre = (document.getElementById('kioscoNombre')?.value || '').trim();
    const celular = (document.getElementById('kioscoCelular')?.value || '').trim();
    const direccion = (document.getElementById('kioscoDireccion')?.value || '').trim();
    const seleccion = this.kioscoEspecialidadSeleccionada;

    if (!cedula || !nombre) {
      this.toast('Faltan tus datos personales', 'error');
      this.kioscoMostrarPaso(1);
      return;
    }
    if (!seleccion) {
      this.toast('Por favor selecciona una especialidad', 'error');
      return;
    }
    if (!Estado.online || !sb) {
      this.toast('Sin conexión con el servidor. Intenta nuevamente.', 'error');
      return;
    }

    const btnConfirmar = document.getElementById('btnKioscoConfirmar');
    const btnHTMLOriginal = btnConfirmar ? btnConfirmar.innerHTML : '';
    if (btnConfirmar) {
      btnConfirmar.disabled = true;
      btnConfirmar.textContent = 'Generando turno...';
    }

    const opcion = OPCIONES_ESPECIALIDAD.find(op => op.label === seleccion);
    const especialidad = opcion ? opcion.area : seleccion;
    const motivoExtra = opcion ? opcion.motivo : null;

    try {
      await this.obtenerInicioBrigada();

      // Calcular siguiente turno dentro de la brigada activa y la sede seleccionada
      const maxResp = await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera?select=numero_turno_area&especialidad=eq.' + encodeURIComponent(especialidad) +
        '&numero_turno_area=not.is.null&sede=eq.' + encodeURIComponent(Estado.sede) +
        '&created_at=gte.' + encodeURIComponent(Estado.brigadaDesde) +
        '&order=numero_turno_area.desc&limit=1',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
      );
      const maxData = await maxResp.json();

      let numTurno = 1;
      if (Array.isArray(maxData) && maxData.length > 0 && maxData[0].numero_turno_area) {
        numTurno = maxData[0].numero_turno_area + 1;
      }

      const nombreConMotivo = motivoExtra ? `[${motivoExtra}] ${nombre}` : nombre;

      const insertObj = {
        nombre: nombreConMotivo,
        cedula: cedula,
        celular: celular,
        direccion: direccion,
        especialidad: especialidad,
        numero_turno_area: numTurno,
        creado_por: 'Autoservicio (Kiosco)',
        atendido_por: null,
        estado: 'en_espera',
        sede: Estado.sede
      };

      const insertResp = await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera',
        {
          method: 'POST',
          headers: {
            'apikey': SUPABASE_KEY,
            'Authorization': 'Bearer ' + SUPABASE_KEY,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
          },
          body: JSON.stringify(insertObj)
        }
      );

      if (!insertResp.ok) {
        const errBody = await insertResp.json().catch(() => ({}));
        throw new Error('Error al registrar turno: ' + (errBody.message || insertResp.status));
      }

      const turnoCodigo = `${especialidad.substring(0, 3).toUpperCase()}-${numTurno}`;
      this.kioscoUltimoTurno = {
        nombre: nombre,
        especialidad: especialidad,
        numero_turno_area: numTurno
      };

      const elNom = document.getElementById('kioscoResNombre');
      const elTur = document.getElementById('kioscoResTurno');
      const elEsp = document.getElementById('kioscoResEspecialidad');
      if (elNom) elNom.textContent = nombre;
      if (elTur) elTur.textContent = turnoCodigo;
      if (elEsp) elEsp.textContent = seleccion;

      this.kioscoMostrarPaso(3);

      // Reinicio automático para el siguiente paciente
      let segundos = 15;
      const elCount = document.getElementById('kioscoCountdown');
      if (elCount) elCount.textContent = `Volviendo al inicio automáticamente en ${segundos} segundos...`;
      if (this.kioscoCountdownInterval) clearInterval(this.kioscoCountdownInterval);
      this.kioscoCountdownInterval = setInterval(() => {
        segundos--;
        if (segundos <= 0) {
          this.kioscoReiniciar();
        } else if (elCount) {
          elCount.textContent = `Volviendo al inicio automáticamente en ${segundos} segundos...`;
        }
      }, 1000);

    } catch (e) {
      console.error('Error kioscoConfirmarTurno:', e);
      this.toast(e.message || 'Error al generar tu turno', 'error');
    } finally {
      if (btnConfirmar) {
        btnConfirmar.innerHTML = btnHTMLOriginal;
        btnConfirmar.disabled = !this.kioscoEspecialidadSeleccionada;
      }
    }
  },

  kioscoImprimirUltimoTicket() {
    if (!this.kioscoUltimoTurno) return;
    if (this.kioscoCountdownInterval) {
      clearInterval(this.kioscoCountdownInterval);
      this.kioscoCountdownInterval = null;
    }
    const elCount = document.getElementById('kioscoCountdown');
    if (elCount) elCount.textContent = 'Presiona "Sacar Otro Turno" cuando termines de imprimir.';
    this.imprimirTicket(this.kioscoUltimoTurno);
  },


  // ---- Render formal de la Pantalla Pública (TV) ----
  renderTVLlamado(area, turno, nombre) {
    const el = document.getElementById('tvContent');
    if (!el) return;
    if (!area) {
      el.className = 'tv-call-card is-waiting';
      el.innerHTML = '<div class="tv-call-waiting"><div class="tv-call-waiting-title">Esperando llamados</div><div class="tv-call-waiting-sub">Su turno será anunciado en esta pantalla</div></div>';
      return;
    }
    el.className = 'tv-call-card';
    el.innerHTML = `<div class="tv-call-field"><div class="tv-field-label">Servicio</div><div class="tv-call-area">${area}</div></div>
      <div class="tv-call-turn-wrap"><div class="tv-field-label">Turno</div><div class="tv-call-turn">${turno}</div></div>
      <div class="tv-call-field"><div class="tv-field-label">Paciente</div><div class="tv-call-name">${nombre}</div></div>`;
  },

  tvHistoryInnerHTML(area, turno, nombre) {
    return `<div class="tv-hist-turn">${turno}</div><div class="tv-hist-info"><div class="tv-hist-area">${area}</div><div class="tv-hist-name">${nombre}</div></div>`;
  },

  tvHistoryItemHTML(area, turno, nombre) {
    return `<div class="tv-hist-item">${this.tvHistoryInnerHTML(area, turno, nombre)}</div>`;
  },

  async actualizarTV() {
    if (!Estado.online || !sb) return;
    try {
      await this.obtenerInicioBrigada(); // Mantener fresca la fecha

      const { data, error } = await sb.from('pacientes_espera')
        .select('*')
        .in('estado', ['en_consulta', 'en_triaje'])
        .eq('sede', Estado.sede)
        .gte('created_at', Estado.brigadaDesde)
        .order('id', { ascending: false });

      if (error) {
        console.error('[TV] error:', error);
        throw error;
      }

      if (!data) return;

      if (!this.tvPrimeraCargaHecha) {
        this.tvUltimos = {};
        data.forEach(t => {
          let sv = {};
          try { sv = JSON.parse(t.signos_vitales || '{}'); } catch (e) { }
          this.tvUltimos[t.id] = sv.llamados || 1;
        });

        // Mostrar datos en pantalla inmediatamente si ya hay pacientes en consulta
        if (data.length > 0) {
          const paciente = data[0];
          const esTriaje = paciente.estado === 'en_triaje';
          const areaMostrar = esTriaje ? 'SIGNOS VITALES' : paciente.especialidad;
          const turnoTxt = (paciente.numero_turno_area && !esTriaje)
            ? paciente.especialidad.substring(0, 3).toUpperCase() + '-' + paciente.numero_turno_area
            : (esTriaje ? 'Tomar Signos' : 'Nuevo Paciente');

          this.renderTVLlamado(areaMostrar, turnoTxt, paciente.nombre);

          const historyContainer = document.getElementById('tvUltimosLlamados');
          if (historyContainer) {
            historyContainer.innerHTML = '';
            for (let i = 1; i < Math.min(data.length, 6); i++) {
              const p = data[i];
              const tTxt = p.numero_turno_area ? p.especialidad.substring(0, 3).toUpperCase() + '-' + p.numero_turno_area : 'Turno';
              historyContainer.innerHTML += this.tvHistoryItemHTML(p.estado === 'en_triaje' ? 'Triaje' : p.especialidad, p.estado === 'en_triaje' ? 'Signos Vitales' : tTxt, p.nombre);
            }
          }
        } else {
          this.renderTVLlamado();
          const historyContainer = document.getElementById('tvUltimosLlamados');
          if (historyContainer) historyContainer.innerHTML = '';
        }

        this.tvPrimeraCargaHecha = true;
        return;
      }

      // Encontrar pacientes que son nuevos o cuyo contador de 'llamados' ha incrementado
      const nuevos = data.filter(t => {
        let sv = {};
        try { sv = JSON.parse(t.signos_vitales || '{}'); } catch (e) { }
        const count = sv.llamados || 1;
        return this.tvUltimos[t.id] !== count;
      });

      if (nuevos.length > 0) {
        const paciente = nuevos[0]; // Tomar el primero nuevo o re-llamado
        this.anunciarTurnoTV(paciente);

        // Actualizar lista
        this.tvUltimos = {};
        data.forEach(t => {
          let sv = {};
          try { sv = JSON.parse(t.signos_vitales || '{}'); } catch (e) { }
          this.tvUltimos[t.id] = sv.llamados || 1;
        });
      }

    } catch (e) {
      console.error('Error TV:', e);
    }
  },

  anunciarTurnoTV(paciente) {
    const esTriaje = paciente.estado === 'en_triaje';
    const areaMostrar = esTriaje ? 'SIGNOS VITALES' : paciente.especialidad;
    const turnoTxt = (paciente.numero_turno_area && !esTriaje)
      ? paciente.especialidad.substring(0, 3).toUpperCase() + '-' + paciente.numero_turno_area
      : (esTriaje ? 'Tomar Signos' : 'Nuevo Paciente');

    this.renderTVLlamado(areaMostrar, turnoTxt, paciente.nombre);

    const historyContainer = document.getElementById('tvUltimosLlamados');
    if (historyContainer) {
      const historyItem = document.createElement('div');
      historyItem.className = 'tv-hist-item';
      historyItem.innerHTML = this.tvHistoryInnerHTML(esTriaje ? 'Triaje' : paciente.especialidad, esTriaje ? 'Signos Vitales' : turnoTxt, paciente.nombre);

      historyContainer.prepend(historyItem);
      if (historyContainer.children.length > 5) {
        historyContainer.lastChild.remove();
      }
    }

    // 1. Sonido Ding-Dong (AudioContext)
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const playTone = (freq, startTime, duration) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, startTime);
        gain.gain.setValueAtTime(0, startTime);
        gain.gain.linearRampToValueAtTime(0.6, startTime + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.01, startTime + duration);
        osc.start(startTime);
        osc.stop(startTime + duration);
      };
      playTone(659.25, ctx.currentTime, 1.5);
      playTone(523.25, ctx.currentTime + 0.5, 2.0);
    } catch (e) {
      console.error('AudioContext error:', e);
    }

    // 2. Voz anunciando el paciente (SpeechSynthesis)
    // FIX CHROME: después de mucho tiempo abierto, el motor se pausa silenciosamente.
    // Solución: cancel → 100ms → speak → pause+resume inmediato para "despertarlo".
    setTimeout(() => {
      try {
        const synth = window.speechSynthesis;
        if (!synth) return;

        const textoVoz = esTriaje
          ? `Atención. ${paciente.nombre}. Pasar a Signos Vitales.`
          : `Turno ${turnoTxt}. ${paciente.nombre}. Pasar a ${paciente.especialidad}.`;

        const hablar = () => {
          synth.cancel();
          setTimeout(() => {
            const voces = synth.getVoices();
            const vocesEs = voces.filter(v => v.lang.startsWith('es'));
            const vozIdeal = vocesEs.find(v => /Natural|Online/i.test(v.name))
              || vocesEs.find(v => /Google|Microsoft/i.test(v.name))
              || vocesEs[0]
              || voces[0];

            const u = new SpeechSynthesisUtterance(textoVoz);
            u.lang = 'es-ES';
            u.rate = 0.82;
            u.pitch = 1.0;
            u.volume = 1.0;
            if (vozIdeal) u.voice = vozIdeal;

            synth.speak(u);

            // FIX CLAVE: pause+resume despierta el motor cuando lleva mucho tiempo activo
            setTimeout(() => { synth.pause(); synth.resume(); }, 50);

            u.onerror = (ev) => console.error('SpeechSynthesis error:', ev.error);
          }, 100);
        };

        if (synth.getVoices().length > 0) {
          hablar();
        } else {
          synth.addEventListener('voiceschanged', hablar, { once: true });
          setTimeout(hablar, 800);
        }
      } catch (e) {
        console.error('Error de voz:', e);
      }
    }, 1800); // esperar después del Ding-Dong
  },

  // ============================================================
  // ROL: TURNERO (solo registra datos básicos, SIN número de turno)
  // ============================================================
  async iniciarSesion() {
    const user = (document.getElementById('loginUsername').value || '').trim();
    const pass = (document.getElementById('loginPassword').value || '').trim();

    if (!user || !pass) {
      this.toast('Ingresa usuario y contraseña', 'error');
      return;
    }

    const btn = document.getElementById('btnIngresar');
    const originalText = btn.innerText;
    btn.disabled = true;
    btn.innerText = 'Verificando...';

    try {
      if (!Estado.online || !sb) throw new Error('Sin conexión a Base de Datos');

      let loginOk = false;
      let loginData = null;

      // ── INTENTO 1: RPC verificar_login ──────────────────────────
      try {
        const { data, error } = await sb.rpc('verificar_login', {
          p_username: user,
          p_password: pass
        });
        if (!error && data && data.success) {
          loginOk = true;
          loginData = data;
        } else {
          console.error('RPC1:', error?.message || data?.message || JSON.stringify(data));
        }
      } catch (e) { console.error('RPC1-ex:', e.message); }

      // ── INTENTO 2: RPC username en minúsculas ────────────────────
      if (!loginOk) {
        try {
          const { data, error } = await sb.rpc('verificar_login', {
            p_username: user.toLowerCase(),
            p_password: pass
          });
          if (!error && data && data.success) {
            loginOk = true;
            loginData = data;
          } else {
            console.error('RPC2:', error?.message || data?.message || JSON.stringify(data));
          }
        } catch (e) { console.error('RPC2-ex:', e.message); }
      }

      // ── INTENTO 3: fetch() directo al REST API ───────────────────
      if (!loginOk) {
        try {
          const resp = await fetch(
            `${SUPABASE_URL}/rest/v1/usuarios?username=ilike.*${encodeURIComponent(user)}*&select=username,password,role,area,sede`,
            {
              headers: {
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${SUPABASE_KEY}`,
                'Accept': 'application/json'
              }
            }
          );
          const rows = await resp.json();
          console.error('Fetch-single status:', resp.status, 'filas:', Array.isArray(rows) ? rows.length : JSON.stringify(rows));

          if (Array.isArray(rows) && rows.length > 0) {
            const match = rows.find(u => (u.username || '').trim().toLowerCase() === user.toLowerCase() && u.password === pass);
            if (match) {
              loginOk = true;
              loginData = { success: true, role: match.role, username: match.username, area: match.area || null, sede: match.sede || null };
            } else {
              const soloUser = rows.find(u => (u.username || '').trim().toLowerCase() === user.toLowerCase());
              if (soloUser) {
                throw new Error(`Pass incorrecta. BD tiene: "${soloUser.password}" — escribiste: "${pass}"`);
              } else {
                throw new Error(`Usuario "${user}" no existe en la base de datos`);
              }
            }
          } else if (Array.isArray(rows) && rows.length === 0) {
            throw new Error(`Usuario "${user}" no existe en la base de datos`);
          } else {
            throw new Error(`Error / RLS — status ${resp.status}: ${JSON.stringify(rows).substring(0, 80)}`);
          }
        } catch (e) {
          if (e.message.startsWith('Pass') || e.message.startsWith('Usuario') || e.message.startsWith('Error / RLS')) throw e;
          console.error('Fetch-ex:', e.message);
          throw new Error('Error de red: ' + e.message);
        }
      }
      if (!loginOk) throw new Error('No se pudo verificar credenciales');

      // Intentar obtener la sede si el RPC no la devolvió (fallback para usuarios designados a una sede)
      if (loginOk && !loginData.sede) {
        try {
          const respSede = await fetch(
            `${SUPABASE_URL}/rest/v1/usuarios?username=eq.${encodeURIComponent(loginData.username)}&select=sede`,
            { headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}`, 'Accept': 'application/json' } }
          );
          const rSede = await respSede.json();
          if (Array.isArray(rSede) && rSede.length > 0 && rSede[0].sede) {
            loginData.sede = rSede[0].sede;
          }
        } catch (e) { console.warn('No se pudo obtener sede del usuario:', e); }
      }

      // ── Login exitoso ─────────────────────────────────────────────
      const selectSede = document.getElementById('loginSede');
      const sedeSeleccionada = selectSede && selectSede.value ? selectSede.value.trim() : (Estado.sedes[0]?.codigo || 'Sede A');

      if (loginData.role !== 'admin') {
        if (!loginData.sede) {
          throw new Error('No se pudo verificar la sede de este usuario en la Base de Datos. Pide al Administrador que vuelva a asignarte una sede o verifica tu conexión.');
        }

        const dbSede = this.normalizarCodigoSede(loginData.sede);

        if (dbSede !== sedeSeleccionada) {
          const nombreSedeReal = this.obtenerNombreSede(dbSede);
          const nombreSedeIntento = this.obtenerNombreSede(sedeSeleccionada);
          throw new Error(`Acceso denegado: El usuario no se encuentra registrado en ${nombreSedeIntento}. Pertenece a ${nombreSedeReal}.`);
        }
      }

      Estado.sede = sedeSeleccionada;

      Estado.role = loginData.role;
      Estado.userName = loginData.username;
      Estado.areaId = loginData.area || null;
      if (Estado.role === 'admin') Estado.adminPass = pass;

      localStorage.setItem('turnero_session', JSON.stringify({
        role: Estado.role,
        userName: Estado.userName,
        areaId: Estado.areaId,
        adminPass: Estado.adminPass,
        sede: Estado.sede
      }));

      this.restaurarVistaSegunRol();

    } catch (e) {
      console.error('Login error final:', e.message);
      this.toast(e.message, 'error');

      // Si la animación está activa, la ocultamos y volvemos a mostrar el formulario
      const loader = document.getElementById('medical-loader');
      const stepLogin = document.getElementById('step-login');
      if (loader) loader.style.display = 'none';
      if (stepLogin) {
        stepLogin.style.display = 'block';
        stepLogin.style.opacity = '1';
      }
    }

    if (btn) {
      btn.disabled = false;
      btn.innerText = originalText;
      btn.classList.remove('loading-animation');
    }
  },


  async buscarPacienteExistente() {
    const cedulaInput = document.getElementById('pacienteCedula');
    if (!cedulaInput) return;
    const cedula = cedulaInput.value.trim();
    const feedback = document.getElementById('cedulaFeedback');

    if (!cedula || cedula.length < 5) {
      if (feedback) feedback.style.display = 'none';
      return;
    }

    if (!Estado.online || !sb) return;

    if (feedback) {
      feedback.style.display = 'block';
      feedback.style.color = 'var(--text-muted)';
      feedback.innerText = 'Buscando paciente...';
    }

    try {
      const fetchFn = window.__originalFetch || window.fetch;
      const resp = await fetchFn(
        SUPABASE_URL + '/rest/v1/pacientes_espera?select=nombre,celular,direccion&cedula=eq.' + encodeURIComponent(cedula) + '&order=created_at.desc&limit=1',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.message || 'Error en búsqueda');

      if (data && data.length > 0) {
        const p = data[0];
        // Remover tags como [Receta: 1234] o [Solo Papanicolau] si existen en el nombre del historial
        let nombreLimpio = p.nombre || '';
        if (nombreLimpio.startsWith('[')) {
          nombreLimpio = nombreLimpio.replace(/^\[.*?\]\s*/, '');
        }

        document.getElementById('pacienteNameInput').value = nombreLimpio;
        if (p.celular) document.getElementById('pacienteCelular').value = p.celular;
        if (p.direccion) document.getElementById('pacienteDireccion').value = p.direccion;

        if (feedback) {
          feedback.style.color = 'var(--success)';
          feedback.innerHTML = 'Paciente existente. Datos autocompletados.';
        }
      } else {
        if (feedback) {
          feedback.style.display = 'none';
        }
      }
    } catch (e) {
      console.error('Error buscando paciente', e);
      if (feedback) feedback.style.display = 'none';
    }
  },

  async darTurno(directoEspecialidad = false) {
    const btn = document.getElementById(directoEspecialidad ? 'btnDarTurnoDirecto' : 'btnDarTurno');
    const originalText = btn.innerText;
    btn.disabled = true;
    btn.innerText = 'Registrando...';

    const nombre = document.getElementById('pacienteNameInput').value.trim();
    const cedula = document.getElementById('pacienteCedula').value.trim();
    const celular = document.getElementById('pacienteCelular').value.trim();
    const direccion = document.getElementById('pacienteDireccion').value.trim();
    const seleccion = document.getElementById('pacienteEspecialidad').value;

    if (!nombre) {
      this.toast('Ingresa el nombre del paciente', 'error');
      btn.disabled = false; btn.innerText = originalText; return;
    }
    if (!seleccion) {
      this.toast('Selecciona la especialidad / área', 'error');
      btn.disabled = false; btn.innerText = originalText; return;
    }

    // Resolver la opción seleccionada → área real + motivo
    const opcion = OPCIONES_ESPECIALIDAD.find(op => op.label === seleccion);
    const especialidad = opcion ? opcion.area : seleccion;
    const motivoExtra = opcion ? opcion.motivo : null;

    try {
      // Leer si es cita programada
      const tipoTurnoOpt = document.querySelector('input[name="tipo_turno"]:checked');
      const esCitaProgramada = tipoTurnoOpt && tipoTurnoOpt.value === 'programado';
      const fechaCita = esCitaProgramada ? document.getElementById('pacienteFechaCita').value : null;

      if (esCitaProgramada && !fechaCita) {
        this.toast('Selecciona la fecha y hora para la cita', 'error');
        btn.disabled = false; btn.innerText = originalText; return;
      }

      let numTurno = null;

      if (Estado.online && sb) {
        // ACTUALIZAR FECHA DE BRIGADA ANTES DE CALCULAR EL TURNO
        await this.obtenerInicioBrigada();

        let estadoStr = esCitaProgramada ? 'programado' : (directoEspecialidad ? 'pendiente' : 'en_espera');
        let atendidoPor = directoEspecialidad ? 'Directo desde Recepción' : null;

        // Solo calcular número de turno si no es cita programada
        if (!esCitaProgramada) {
          // Buscar turno máximo SOLO dentro de la brigada actual Y de la misma sede
          const maxResp = await window.__originalFetch(
            SUPABASE_URL + '/rest/v1/pacientes_espera?select=numero_turno_area&especialidad=eq.' + encodeURIComponent(especialidad) +
            '&numero_turno_area=not.is.null&sede=eq.' + encodeURIComponent(Estado.sede) +
            '&created_at=gte.' + encodeURIComponent(Estado.brigadaDesde) +
            '&order=numero_turno_area.desc&limit=1',
            { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
          );
          const maxData = await maxResp.json();

          numTurno = 1;
          if (Array.isArray(maxData) && maxData.length > 0 && maxData[0].numero_turno_area) {
            numTurno = maxData[0].numero_turno_area + 1;
          }
        }

        // Si hay motivo especial (ej: Solo Papanicolau), se incluye como prefijo
        // en el nombre del servicio almacenado para que el doctor lo vea en su cola
        const nombreConMotivo = motivoExtra ? `[${motivoExtra}] ${nombre}` : nombre;

        const insertObj = {
          nombre: nombreConMotivo,
          cedula: cedula,
          celular: celular,
          direccion: direccion,
          especialidad: especialidad,
          numero_turno_area: numTurno,
          creado_por: Estado.userName,
          atendido_por: atendidoPor,
          estado: estadoStr,
          sede: Estado.sede
        };

        if (esCitaProgramada && fechaCita) {
          insertObj.fecha_cita = new Date(fechaCita).toISOString();
        }

        // Insertar directamente con __originalFetch para garantizar que la sede quede guardada
        const insertResp = await window.__originalFetch(
          SUPABASE_URL + '/rest/v1/pacientes_espera',
          {
            method: 'POST',
            headers: {
              'apikey': SUPABASE_KEY,
              'Authorization': 'Bearer ' + SUPABASE_KEY,
              'Content-Type': 'application/json',
              'Prefer': 'return=minimal'
            },
            body: JSON.stringify(insertObj)
          }
        );
        if (!insertResp.ok) {
          const errBody = await insertResp.json().catch(() => ({}));
          throw new Error('Error al guardar: ' + (errBody.message || insertResp.status));
        }
      }

      const etiqueta = motivoExtra ? `${seleccion} → ${especialidad}` : especialidad;
      const tipoMsg = esCitaProgramada ? ` Cita agendada para ${new Date(fechaCita).toLocaleString('es-EC')}` : ` "${nombre}" → ${etiqueta}`;
      this.toast(tipoMsg, 'success');
      document.getElementById('pacienteNameInput').value = '';
      document.getElementById('pacienteCedula').value = '';
      document.getElementById('pacienteCelular').value = '';
      document.getElementById('pacienteDireccion').value = '';
      document.getElementById('pacienteEspecialidad').value = '';
      // Reset tipo turno
      const hoyOpt = document.querySelector('input[name="tipo_turno"][value="hoy"]');
      if (hoyOpt) hoyOpt.checked = true;
      const fechaContaner = document.getElementById('fechaCitaContainer');
      if (fechaContaner) fechaContaner.style.display = 'none';

      if (document.getElementById('cedulaFeedback')) document.getElementById('cedulaFeedback').style.display = 'none';
      this.cargarHistorialTurnero();
      this.cargarAgenda();

    } catch (err) {
      console.error(err);
      this.toast('Error al registrar: ' + err.message, 'error');
    }

    btn.disabled = false;
    btn.innerText = originalText;
  },

  imprimirTicket(paciente) {
    let printArea = document.getElementById('printArea');
    if (!printArea) {
      printArea = document.createElement('div');
      printArea.id = 'printArea';
      document.body.appendChild(printArea);
    }

    const esp = paciente.especialidad || '';
    const turnoText = paciente.numero_turno_area
      ? `${esp.substring(0, 3).toUpperCase()}-${paciente.numero_turno_area}`
      : 'EN ESPERA';

    printArea.innerHTML = `<div class="ticket-print">
        <p>ENSING</p>
        <p>SISTEMA DE TURNOS</p>
        <div class="line"></div>
        <p style="font-size: 14px;"><strong>${esp}</strong></p>
        <h2>${turnoText}</h2>
        <div class="line"></div>
        <p>Paciente:</p>
        <h1>${paciente.nombre || ''}</h1>
        <p>Fecha: ${new Date().toLocaleDateString('es-EC')} ${new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })}</p>
        <div class="line"></div>
        <p>Por favor, espere su llamado</p>
        <p>en la pantalla pública.</p>
      </div>
    `;

    setTimeout(() => {
      window.print();
    }, 100);
  },

  imprimirTicketHistorial(index) {
    const pac = this._historialTurnero && this._historialTurnero[index];
    if (!pac) return;
    const nombreLimpio = (pac.nombre || '').startsWith('[')
      ? pac.nombre.replace(/^\[.*?\]\s*/, '')
      : (pac.nombre || '');
    this.imprimirTicket({
      nombre: nombreLimpio,
      especialidad: pac.especialidad || '',
      numero_turno_area: pac.numero_turno_area
    });
  },

  async cargarHistorialTurnero() {
    const lista = document.getElementById('turneroHistoryList');
    if (!lista) return;
    if (!Estado.online || !sb) return;

    try {
      await this.obtenerInicioBrigada(); // Siempre refrescar brigada antes de cargar
      console.log('[Historial] Cargando... sede:', Estado.sede, 'desde:', Estado.brigadaDesde);
      const histResp = await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera' +
        '?select=nombre,cedula,estado,especialidad,numero_turno_area,creado_por' +
        '&creado_por=eq.' + encodeURIComponent(Estado.userName) +
        '&sede=eq.' + encodeURIComponent(Estado.sede) +
        '&created_at=gte.' + encodeURIComponent(Estado.brigadaDesde) +
        '&order=created_at.desc&limit=20',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' }, cache: 'no-store' }
      );
      const rawData = await histResp.json();
      console.log('[Historial] Resultado:', Array.isArray(rawData) ? rawData.length : rawData, 'registros');
      if (!histResp.ok) throw new Error(rawData.message || 'Error al cargar historial');
      const data = (Array.isArray(rawData) ? rawData : []).filter(t => !String(t.nombre || '').startsWith('[SISTEMA_NUEVA_BRIGADA'));

      lista.innerHTML = '';
      if (!data || data.length === 0) {
        lista.innerHTML = `<li>
            <div class="state-empty">
              <span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg></span>
              <span class="state-empty-text">No has registrado pacientes aún</span>
            </div>
          </li>`;
        return;
      }

      this._historialTurnero = data;

      data.forEach((t, idx) => {
        const turnoLabel = t.numero_turno_area
          ? `<span class="badge-turno">${t.especialidad ? t.especialidad.substring(0, 3).toUpperCase() : ''}-${t.numero_turno_area}</span>`
          : `<span class="badge-status espera">En Recepción</span>`;

        const btnTicket = t.estado !== 'programado'
          ? `<button type="button" class="btn-action btn-outline btn-print-ticket" onclick="app.imprimirTicketHistorial(${idx})" title="Imprimir ticket del turno">
              <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect width="12" height="8" x="6" y="14" />
              </svg>Imprimir Ticket
            </button>`
          : '';

        lista.innerHTML += `
          <li class="patient-item">
            <div class="patient-header">
              <div>
                <div class="patient-title">${t.nombre}</div>
                <div class="patient-subtitle">Cédula: ${t.cedula || 'N/A'}${t.especialidad ? ' &rarr; ' + t.especialidad : ''}</div>
              </div>
              <div class="turnero-item-actions">${turnoLabel}${btnTicket}</div>
            </div>
          </li>`;
      });
    } catch (err) {
      console.error('Error historial turnero:', err);
    }
  },

  async cargarAgenda(manual = false) {
    if (manual) this.toast('Actualizando agenda...', 'info');
    const lista = document.getElementById('agendaList');
    if (!lista) return;
    if (!Estado.online || !sb) return;

    try {
      const { data, error } = await sb.from('pacientes_espera')
        .select('*')
        .eq('sede', Estado.sede)
        .eq('estado', 'programado')
        .gte('created_at', Estado.brigadaDesde)
        .order('fecha_cita', { ascending: true });
      if (error) throw error;

      lista.innerHTML = '';
      if (!data || data.length === 0) {
        lista.innerHTML = `<li>
            <div class="state-empty">
              <span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/></svg></span>
              <span class="state-empty-text">No hay citas programadas</span>
            </div>
          </li>`;
        return;
      }

      data.forEach(cita => {
        const fechaFormato = cita.fecha_cita
          ? new Date(cita.fecha_cita).toLocaleString('es-EC', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
          : 'Sin fecha';

        const ahora = new Date();
        const fechaCita = new Date(cita.fecha_cita);
        const esPasada = fechaCita < ahora;
        const esPronto = !esPasada && (fechaCita - ahora) < 3600000; // Menos de 1 hora

        let estadoColor = esPasada ? 'var(--danger)' : (esPronto ? '#f59e0b' : 'var(--text-muted)');

        lista.innerHTML += `
          <li class="patient-item">
            <div class="patient-header">
              <div>
                <div class="patient-title">${cita.nombre}</div>
                <div class="patient-subtitle">Cédula: ${cita.cedula || 'N/A'} | ${cita.especialidad}</div>
                <div style="font-size: 0.85rem; font-weight: 700; color: ${estadoColor}; margin-top: 4px;">${fechaFormato}${esPasada ? ' — Cita Vencida' : (esPronto ? ' — ¡Próximamente!' : '')}
                </div>
              </div>
              <div class="patient-actions">
                <button class="btn-action" style="background: var(--success);" onclick="app.confirmarCita('${cita.id}', '${cita.nombre}')">Llegó — Enviar a Espera
                </button>
                <button class="btn-action" style="background: var(--danger);" onclick="app.cancelarCita('${cita.id}')">Cancelar
                </button>
              </div>
            </div>
          </li>`;
      });
    } catch (err) {
      console.error('Error agenda:', err);
      lista.innerHTML = `<li class="patient-item" style="text-align:center;color:red;">Error al cargar la agenda: ${err.message}</li>`;
    }
  },

  async confirmarCita(citaId, nombre) {
    if (!Estado.online || !sb) return;
    try {
      // Calcular turno en la especialidad
      const { data: citaData, error: citaErr } = await sb.from('pacientes_espera')
        .select('*').eq('id', citaId).limit(1);
      if (citaErr || !citaData || citaData.length === 0) throw new Error('No se encontró la cita');

      const cita = citaData[0];

      const { data: maxData } = await sb.from('pacientes_espera')
        .select('numero_turno_area')
        .eq('especialidad', cita.especialidad)
        .not('numero_turno_area', 'is', null)
        .order('numero_turno_area', { ascending: false })
        .limit(1);

      let numTurno = 1;
      if (maxData && maxData.length > 0 && maxData[0].numero_turno_area) {
        numTurno = maxData[0].numero_turno_area + 1;
      }

      const { error } = await sb.from('pacientes_espera')
        .update({ estado: 'en_espera', numero_turno_area: numTurno })
        .eq('id', citaId);
      if (error) throw error;

      this.toast(`"${nombre}" enviado a sala de espera. Turno #${numTurno}`, 'success');
      this.cargarAgenda();
      this.cargarHistorialTurnero();
    } catch (e) {
      console.error(e);
      this.toast('Error al confirmar cita: ' + e.message, 'error');
    }
  },

  async cancelarCita(citaId) {
    if (!confirm('¿Estás seguro de cancelar esta cita?')) return;
    if (!Estado.online || !sb) return;
    try {
      const { data: currentCita } = await sb.from('pacientes_espera').select('signos_vitales').eq('id', citaId).single();
      let sv = {};
      if (currentCita && currentCita.signos_vitales) {
        try { sv = JSON.parse(currentCita.signos_vitales); } catch (e) { }
      }
      sv.cancelado_por = Estado.userName;
      sv.motivo_cancelacion = "Cita cancelada desde agenda";

      const { error } = await sb.from('pacientes_espera')
        .update({ estado: 'cancelado', signos_vitales: JSON.stringify(sv) })
        .eq('id', citaId);
      if (error) throw error;
      this.toast('Cita cancelada', 'success');
      this.cargarAgenda();
    } catch (e) {
      this.toast('Error al cancelar: ' + e.message, 'error');
    }
  },

  // ============================================================
  // ROL: ENFERMERA (Triaje y Signos Vitales)
  // ============================================================

  async cargarPacientesTriaje(manual = false) {
    if (manual) this.toast('Actualizando lista de espera...', 'info');
    const listEl = document.getElementById('triajeList');
    if (!listEl) return;
    // Solo mostramos "Cargando..." si la lista está vacía (evita el parpadeo cuando se actualiza sola)
    if (listEl.innerHTML.trim() === '') {
      listEl.innerHTML = '<li class="patient-item" style="text-align:center;color:#666;">Cargando...</li>';
    }
    if (!Estado.online || !sb) {
      listEl.innerHTML = '<li class="patient-item" style="text-align:center;color:orange;">Sin conexión a Supabase.</li>';
      return;
    }

    try {
      // Pacientes "en_espera" o "en_triaje" de la brigada activa y sede
      await this.obtenerInicioBrigada();
      console.log('[Triaje] Cargando... sede:', Estado.sede, 'desde:', Estado.brigadaDesde);
      const triajeResp = await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera?select=*' +
        '&estado=in.(en_espera,en_triaje)' +
        '&sede=eq.' + encodeURIComponent(Estado.sede) +
        '&created_at=gte.' + encodeURIComponent(Estado.brigadaDesde) +
        '&order=created_at.asc',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' }, cache: 'no-store' }
      );
      const data = await triajeResp.json();
      console.log('[Triaje] Resultado:', Array.isArray(data) ? data.length : data, 'registros');
      const error = triajeResp.ok ? null : data;

      const numEl = document.getElementById('currentTriajeNumber');
      const nameEl = document.getElementById('currentTriajeName');

      let newHTML = '';

      if (!data || data.length === 0) {
        newHTML = '<li class="patient-item" style="text-align:center;color:#666;padding:1rem;">No hay pacientes en recepción.</li>';
        if (numEl) numEl.innerText = '--';
        if (nameEl) nameEl.innerText = 'Sin pacientes en espera';
      } else {
        if (numEl) numEl.innerText = data.length + ' en espera';
        if (nameEl) nameEl.innerText = 'Próximo: ' + data[0].nombre;

        data.forEach(t => {
          newHTML += `
            <li class="patient-item">
              <div class="patient-header" style="margin-bottom:0;">
                <div>
                  <div class="patient-title">${t.numero_turno_area ? `Turno ${(t.especialidad || '').substring(0, 3).toUpperCase()}-${t.numero_turno_area}` : `<span style="color:#f59e0b; font-size: 0.9rem;">Turno por asignar</span>`} — ${t.nombre}</div>
                  <div class="patient-subtitle">Cédula: ${t.cedula || 'N/A'} | Tel: ${t.celular || 'N/A'}</div>
                  <div class="patient-subtitle">Dirección: ${t.direccion || 'N/A'}</div>
                  <div class="patient-subtitle" style="margin-top:.3rem;">Área: <strong style="color:var(--primary);">${t.especialidad || 'Sin asignar'}</strong>
                  </div>
                </div>
                <div class="patient-actions" style="display:flex; gap:0.5rem; flex-wrap:wrap; justify-content:flex-end;">${t.estado === 'en_espera' ? `<button class="btn-action btn-outline btn-call" onclick="app.llamarATriaje('${t.id}')">Llamar a TV</button>` : ''}
                  ${t.estado === 'en_triaje' ? `<button class="btn-action btn-outline btn-call" onclick="app.volverALlamarTriaje('${t.id}')">Re-llamar</button>` : ''}
                  <button class="btn-action" onclick="app.abrirFormularioTriaje('${t.id}', '${(t.nombre || '').replace(/'/g, "\\'")}')">Tomar Signos
                  </button>
                  <button class="btn-action" style="background:var(--danger); padding:0.5rem 0.8rem;" onclick="app.marcarAusente('${t.id}', 'triaje')" title="Paciente No se Presentó">Ausente</button>
                </div>
              </div>
            </li>`;
        });
      }

      if (listEl.innerHTML !== newHTML) {
        listEl.innerHTML = newHTML;
        this.filtrarTriaje();
      }

    } catch (e) {
      console.error(e);
      listEl.innerHTML = '<li class="patient-item" style="text-align:center;color:red;">Error: ' + e.message + '</li>';
    }
  },

  filtrarTriaje() {
    const input = document.getElementById('inputFiltroTriaje');
    if (!input) return;
    const filter = input.value.toLowerCase();
    const items = document.querySelectorAll('#triajeList .patient-item');

    items.forEach(item => {
      // Evitar esconder los mensajes del sistema si están solos
      if (item.innerText.includes('Cargando...') || item.innerText.includes('No hay pacientes')) return;

      const text = item.innerText.toLowerCase();
      item.style.display = text.includes(filter) ? '' : 'none';
    });
  },

  async llamarATriaje(pacienteId) {
    if (!Estado.online || !sb) return;
    try {
      const { data } = await sb.from('pacientes_espera').select('signos_vitales').eq('id', pacienteId).single();
      let sv = {};
      try { sv = JSON.parse((data?.signos_vitales) || '{}'); } catch (e) { }
      sv.llamados = (sv.llamados || 0) + 1;

      // Cambiar estado a en_triaje Y actualizar contador para disparar TV
      const { error } = await sb.from('pacientes_espera')
        .update({ estado: 'en_triaje', signos_vitales: JSON.stringify(sv) })
        .eq('id', pacienteId);
      if (error) throw error;
      this.toast('Llamando en TV...', 'success');
      await this.cargarPacientesTriaje();
    } catch (e) {
      this.toast('Error al llamar', 'error');
    }
  },

  async volverALlamarTriaje(pacienteId) {
    if (!Estado.online || !sb) return;
    try {
      const { data } = await sb.from('pacientes_espera').select('signos_vitales').eq('id', pacienteId).single();
      if (!data) return;

      let sv = {};
      try { sv = JSON.parse(data.signos_vitales || '{}'); } catch (e) { }
      sv.llamados = (sv.llamados || 1) + 1;

      const { error } = await sb.from('pacientes_espera')
        .update({ signos_vitales: JSON.stringify(sv) })
        .eq('id', pacienteId);
      if (error) throw error;

      this.toast('Volviendo a llamar en TV...', 'success');
    } catch (e) {
      this.toast('Error al re-llamar', 'error');
    }
  },

  async abrirFormularioTriaje(pacienteId, nombrePaciente) {
    document.getElementById('triajeTurnoId').value = pacienteId;
    document.getElementById('triajePacienteName').innerText = 'Paciente: ' + nombrePaciente;
    ['triajeEdad', 'triajePeso', 'triajeEstatura', 'triajePresion',
      'triajeTemperatura', 'triajeFrecuencia', 'triajeSaturacion'
    ].forEach(id => { document.getElementById(id).value = ''; });
    this.mostrarVista('formTriaje');

    // Marcar inmediatamente como en_triaje para que aparezca en "Estado de Turnos"
    if (Estado.online && sb) {
      await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera?id=eq.' + encodeURIComponent(pacienteId) + '&estado=neq.en_triaje',
        {
          method: 'PATCH',
          headers: {
            'apikey': SUPABASE_KEY,
            'Authorization': 'Bearer ' + SUPABASE_KEY,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
          },
          body: JSON.stringify({ estado: 'en_triaje', sede: Estado.sede })
        }
      ).catch(e => console.error('Error marcando en_triaje:', e));
    }
  },

  async guardarTriaje() {
    const pacienteId = document.getElementById('triajeTurnoId').value;
    const btn = document.getElementById('btnGuardarTriaje');
    btn.disabled = true;
    btn.innerText = 'Guardando...';

    const signosVitales = {
      edad: document.getElementById('triajeEdad').value,
      peso: document.getElementById('triajePeso').value,
      estatura: document.getElementById('triajeEstatura').value,
      presion: document.getElementById('triajePresion').value,
      temperatura: document.getElementById('triajeTemperatura').value,
      frecuencia: document.getElementById('triajeFrecuencia').value,
      saturacion: document.getElementById('triajeSaturacion').value,
      triaje_at: new Date().toISOString()  // timestamp para ordenar en Estado de Turnos
    };

    try {
      // Leer la especialidad que ya trae el paciente (asignada por el Turnero)
      const { data: pacData } = await sb.from('pacientes_espera')
        .select('especialidad, numero_turno_area')
        .eq('id', pacienteId)
        .single();

      const especialidad = pacData?.especialidad;
      if (!especialidad) {
        this.toast('Este paciente no tiene especialidad asignada. Contacta a recepción.', 'error');
        btn.disabled = false; btn.innerText = 'Guardar Signos Vitales';
        return;
      }

      let numTurno = pacData?.numero_turno_area;

      if (!numTurno) {
        // Calcular el siguiente número de turno para esa especialidad si es un paciente antiguo
        const maxTriajeResp = await window.__originalFetch(
          SUPABASE_URL + '/rest/v1/pacientes_espera?select=numero_turno_area' +
          '&especialidad=eq.' + encodeURIComponent(especialidad) +
          '&sede=eq.' + encodeURIComponent(Estado.sede) +
          '&created_at=gte.' + encodeURIComponent(Estado.brigadaDesde) +
          '&numero_turno_area=not.is.null' +
          '&order=numero_turno_area.desc&limit=1',
          { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
        );
        const maxDataTriaje = await maxTriajeResp.json();

        numTurno = 1;
        if (Array.isArray(maxDataTriaje) && maxDataTriaje.length > 0 && maxDataTriaje[0].numero_turno_area) {
          numTurno = maxDataTriaje[0].numero_turno_area + 1;
        }
      }

      // Actualizar el registro con signos vitales y estado usando fetch directo
      const updateResp = await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera?id=eq.' + encodeURIComponent(pacienteId),
        {
          method: 'PATCH',
          headers: {
            'apikey': SUPABASE_KEY,
            'Authorization': 'Bearer ' + SUPABASE_KEY,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
          },
          body: JSON.stringify({
            numero_turno_area: numTurno,
            estado: 'pendiente',
            atendido_por: Estado.userName,
            signos_vitales: JSON.stringify(signosVitales),
            sede: Estado.sede
          })
        }
      );
      if (!updateResp.ok) {
        const errBody = await updateResp.json().catch(() => ({}));
        throw new Error('Error al actualizar: ' + (errBody.message || updateResp.status));
      }

      const prefijo = especialidad.substring(0, 3).toUpperCase();
      this.toast(`Turno ${prefijo}-${numTurno} asignado → ${especialidad}`, 'success');
      this.mostrarVista('triaje');
      this.cargarPacientesTriaje();

    } catch (e) {
      console.error(e);
      this.toast('Error al guardar: ' + e.message, 'error');
    }

    btn.disabled = false;
    btn.innerText = 'Guardar Signos Vitales';
  },

  // ============================================================
  // ROL: DOCTOR / ÁREA (ve solo su cola con turnos asignados)
  // ============================================================

  async cargarPacientesArea(manual = false) {
    if (manual) this.toast('Actualizando pacientes...', 'info');
    const listEl = document.getElementById('patientList');
    if (!listEl) return;
    // Solo mostramos "Cargando..." si la lista está vacía (evita el parpadeo)
    if (listEl.innerHTML.trim() === '') {
      listEl.innerHTML = '<li class="patient-item" style="text-align:center;color:#666;">Cargando...</li>';
    }
    if (!Estado.online || !sb) return;

    try {
      // Pacientes de esta especialidad, misma sede, brigada activa
      await this.obtenerInicioBrigada();
      console.log('[Area] Cargando... sede:', Estado.sede, 'area:', Estado.areaId, 'desde:', Estado.brigadaDesde);
      const areaResp = await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera?select=*' +
        '&especialidad=eq.' + encodeURIComponent(Estado.areaId) +
        '&estado=in.(en_espera,pendiente,en_consulta)' +
        '&sede=eq.' + encodeURIComponent(Estado.sede) +
        '&created_at=gte.' + encodeURIComponent(Estado.brigadaDesde) +
        '&order=created_at.asc',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' }, cache: 'no-store' }
      );
      const turnos = await areaResp.json();
      console.log('[Area] Resultado:', Array.isArray(turnos) ? turnos.length : turnos, 'pacientes');
      const error = areaResp.ok ? null : turnos;
      Estado.turnosArea = turnos; // Guardar localmente para abrir la consulta

      const numEl = document.getElementById('currentPatientNumber');
      const nameEl = document.getElementById('currentPatientName');

      let newHTML = '';

      if (!turnos || turnos.length === 0) {
        newHTML = '<li class="patient-item" style="text-align:center;color:#666;padding:1rem;">No hay pacientes en cola para esta área.</li>';
        if (numEl) numEl.innerText = '--';
        if (nameEl) nameEl.innerText = 'Cola vacía';
      } else {
        const enConsulta = turnos.find(t => t.estado === 'en_consulta');
        // El próximo a llamar debe ser el primero que esté 'pendiente', no el que está 'en_espera'
        const proximo = enConsulta || turnos.find(t => t.estado === 'pendiente') || turnos[0];

        if (numEl) numEl.innerText = proximo.numero_turno_area ? Estado.areaId.substring(0, 3).toUpperCase() + '-' + proximo.numero_turno_area : 'Por asignar';
        if (nameEl) {
          nameEl.innerText = proximo.nombre;
          if (enConsulta) nameEl.innerHTML += '<br><span style="font-size:.8rem;background:rgba(255,255,255,.25);padding:2px 10px;border-radius:12px;display:inline-block;margin-top:6px;">EN CONSULTA</span>';
        }

        turnos.forEach(t => {
          const ec = t.estado === 'en_consulta';
          const enEspera = t.estado === 'en_espera';
          let btns = '';
          if (t.estado === 'pendiente') {
            btns = `
              <div style="display:flex; gap:0.5rem; justify-content:flex-end;">
                <button class="btn-action btn-call" onclick="app.cambiarEstado('${t.id}','en_consulta')">Llamar</button>
                <button class="btn-action" style="background:var(--danger); padding:0.5rem 0.8rem;" onclick="app.marcarAusente('${t.id}', 'doctor')" title="Paciente No se Presentó">Ausente</button>
              </div>`;
          }
          if (t.estado === 'en_consulta') {
            btns = `
              <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
                <button class="btn-action" style="background: var(--primary); padding: 0.5rem 0.8rem;" onclick="app.volverALlamar('${t.id}')" title="Hacer sonar la TV nuevamente">Re-Llamar</button>
                <button class="btn-action btn-done" onclick="app.abrirConsulta('${t.id}')" style="background:var(--success); padding: 0.5rem 0.8rem;">Consulta</button>
                <button class="btn-action" style="background:var(--danger); padding:0.5rem 0.8rem;" onclick="app.marcarAusente('${t.id}', 'doctor')" title="Paciente No se Presentó">Ausente</button>
              </div>
            `;
          }
          if (t.estado === 'en_espera') {
            btns = `<span style="color: #f59e0b; font-weight: bold; font-size: 0.9rem; background: #fef3c7; padding: 4px 8px; border-radius: 6px;">En Signos Vitales</span>`;
          }

          let sv = {};
          try { sv = JSON.parse(t.signos_vitales || '{}'); } catch (e) { }

          newHTML += `
            <li class="patient-item ${ec ? 'en-consulta' : ''}">
              <div class="patient-header">
                <div>
                  <div class="patient-title">${t.numero_turno_area ? `Turno ${Estado.areaId.substring(0, 3).toUpperCase()}-${t.numero_turno_area}` : `<span style="color:#f59e0b; font-size: 0.9rem;">Turno por asignar</span>`} — ${t.nombre}</div>
                  <div class="patient-subtitle">Cédula: ${t.cedula || 'N/A'} | Tel: ${t.celular || 'N/A'} | Triaje: ${t.atendido_por || 'N/A'}</div>
                </div>
                <div class="patient-actions">${btns}</div>
              </div>
              <div class="patient-data-grid">
                <div class="data-item"><span>Dirección</span><span>${t.direccion || 'N/A'}</span></div>
                <div class="data-item"><span>Edad</span><span>${sv.edad ? sv.edad + ' años' : 'N/A'}</span></div>
                <div class="data-item"><span>Peso</span><span>${sv.peso || 'N/A'}</span></div>
                <div class="data-item"><span>Estatura</span><span>${sv.estatura || 'N/A'}</span></div>
                <div class="data-item"><span>Presión</span><span>${sv.presion || 'N/A'}</span></div>
                <div class="data-item"><span>Temperatura</span><span>${sv.temperatura || 'N/A'}</span></div>
                <div class="data-item"><span>Frec. Cardíaca</span><span>${sv.frecuencia || 'N/A'}</span></div>
                <div class="data-item"><span>Saturación O₂</span><span>${sv.saturacion || 'N/A'}</span></div>
              </div>
            </li>`;
        });
      }

      if (listEl.innerHTML !== newHTML) {
        listEl.innerHTML = newHTML;
        this.filtrarDoctor();
      }
    } catch (e) {
      console.error(e);
      listEl.innerHTML = '<li class="patient-item" style="text-align:center;color:red;">Error: ' + e.message + '</li>';
    }
  },

  async cambiarEstado(pacienteId, nuevoEstado) {
    if (!Estado.online || !sb) return;
    try {
      const { error } = await sb.from('pacientes_espera')
        .update({ estado: nuevoEstado })
        .eq('id', pacienteId);
      if (error) throw error;
    } catch (e) {
      this.toast('Error al actualizar estado', 'error');
      return;
    }
    if (nuevoEstado === 'en_consulta') this.toast('Paciente llamado', 'success');
    await this.cargarPacientesArea();
  },

  async volverALlamar(pacienteId) {
    if (!Estado.online || !sb) return;
    const paciente = Estado.turnosArea?.find(p => p.id === pacienteId);
    if (!paciente) return;

    let sv = {};
    try { sv = JSON.parse(paciente.signos_vitales || '{}'); } catch (e) { }
    sv.llamados = (sv.llamados || 1) + 1; // Incrementar contador de llamadas

    try {
      const { error } = await sb.from('pacientes_espera')
        .update({ signos_vitales: JSON.stringify(sv) })
        .eq('id', pacienteId);
      if (error) throw error;

      this.toast('Volviendo a llamar en TV...', 'success');
    } catch (e) {
      this.toast('Error al re-llamar', 'error');
    }
  },

  cerrarModalAusente() {
    const modal = document.getElementById('modalAusente');
    if (modal) modal.remove();
    if (this._onModalAusenteKeydown) {
      document.removeEventListener('keydown', this._onModalAusenteKeydown);
      this._onModalAusenteKeydown = null;
    }
  },

  marcarAusente(pacienteId, rol) {
    this.cerrarModalAusente();

    const modal = document.createElement('div');
    modal.id = 'modalAusente';
    modal.className = 'modal-datos-backdrop';
    modal.innerHTML = `
      <div class="modal-datos-box modal-ausente-box" role="dialog" aria-modal="true" aria-labelledby="modalAusenteTitle">
        <div class="modal-datos-header">
          <div>
            <div class="modal-datos-eyebrow">Control de Atención</div>
            <h3 id="modalAusenteTitle" class="modal-datos-title">Paciente Ausente</h3>
            <p class="modal-datos-subtitle">Seleccione cómo desea gestionar el turno actual.</p>
          </div>
          <button type="button" class="modal-datos-close" onclick="app.cerrarModalAusente()" aria-label="Cerrar">
            <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div class="modal-ausente-options">
          <button type="button" class="modal-ausente-option is-danger" id="btnAusenteCancelar">
            <span class="modal-ausente-icon">
              <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path>
                <circle cx="9" cy="7" r="4"></circle>
                <line x1="17" y1="8" x2="22" y2="13"></line>
                <line x1="22" y1="8" x2="17" y2="13"></line>
              </svg>
            </span>
            <span class="modal-ausente-text">
              <div class="modal-ausente-opt-title">Dar de Baja</div>
              <div class="modal-ausente-opt-desc">Eliminar al paciente de la lista de espera actual</div>
            </span>
            <svg class="ui-icon modal-ausente-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </button>
          <button type="button" class="modal-ausente-option" id="btnAusenteReencolar">
            <span class="modal-ausente-icon">
              <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"></path>
                <path d="M21 3v5h-5"></path>
                <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"></path>
                <path d="M8 16H3v5"></path>
              </svg>
            </span>
            <span class="modal-ausente-text">
              <div class="modal-ausente-opt-title">Reasignar Turno</div>
              <div class="modal-ausente-opt-desc">Mover al final de la cola con un nuevo turno</div>
            </span>
            <svg class="ui-icon modal-ausente-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </button>
        </div>
        <div class="modal-datos-footer">
          <button type="button" class="btn-action btn-outline" onclick="app.cerrarModalAusente()">Cancelar</button>
        </div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.cerrarModalAusente();
    });

    this._onModalAusenteKeydown = (e) => {
      if (e.key === 'Escape') this.cerrarModalAusente();
    };
    document.addEventListener('keydown', this._onModalAusenteKeydown);

    document.body.appendChild(modal);

    const btnCancelar = document.getElementById('btnAusenteCancelar');
    const btnReencolar = document.getElementById('btnAusenteReencolar');
    if (btnCancelar) btnCancelar.addEventListener('click', () => this._procesarAusente(pacienteId, rol, 'cancelar'));
    if (btnReencolar) btnReencolar.addEventListener('click', () => this._procesarAusente(pacienteId, rol, 'reencolar'));
  },

  async _procesarAusente(pacienteId, rol, accion) {
    this.cerrarModalAusente();
    if (!Estado.online || !sb) return;

    try {
      if (accion === 'cancelar') {
        const { data: currentP } = await sb.from('pacientes_espera').select('signos_vitales').eq('id', pacienteId).single();
        let sv = {};
        if (currentP && currentP.signos_vitales) {
          try { sv = JSON.parse(currentP.signos_vitales); } catch (e) { }
        }
        sv.cancelado_por = Estado.userName;
        sv.motivo_cancelacion = "Paciente dado de baja / Ausente";

        const { error } = await sb.from('pacientes_espera')
          .update({ estado: 'cancelado', signos_vitales: JSON.stringify(sv) })
          .eq('id', pacienteId);
        if (error) throw error;
        this.toast('Paciente dado de baja (Ausente)', 'success');
      } else if (accion === 'reencolar') {
        let updateData = {
          created_at: new Date().toISOString()
        };

        if (rol === 'triaje') {
          updateData.estado = 'en_espera';
        } else {
          updateData.estado = 'pendiente';
        }

        // Siempre generar el SIGUIENTE número de turno para no mantener el viejo
        const { data: pData } = await sb.from('pacientes_espera').select('especialidad').eq('id', pacienteId).single();
        if (pData && pData.especialidad) {
          const { data: maxData } = await sb.from('pacientes_espera')
            .select('numero_turno_area')
            .eq('especialidad', pData.especialidad)
            .gte('created_at', Estado.brigadaDesde)
            .not('numero_turno_area', 'is', null)
            .order('numero_turno_area', { ascending: false })
            .limit(1);

          let numTurno = 1;
          if (maxData && maxData.length > 0 && maxData[0].numero_turno_area) {
            numTurno = maxData[0].numero_turno_area + 1;
          }
          updateData.numero_turno_area = numTurno;
        }

        const { error } = await sb.from('pacientes_espera').update(updateData).eq('id', pacienteId);
        if (error) throw error;
        this.toast('Paciente enviado al final de la cola con nuevo turno', 'success');
      }

      if (rol === 'triaje') this.cargarPacientesTriaje();
      else this.cargarPacientesArea();
    } catch (e) {
      console.error(e);
      this.toast('Error al actualizar paciente', 'error');
    }
  },

  filtrarDoctor() {
    const input = document.getElementById('inputFiltroDoctor');
    if (!input) return;
    const filter = input.value.toLowerCase();
    const items = document.querySelectorAll('#patientList .patient-item');

    items.forEach(item => {
      if (item.innerText.includes('Cargando...') || item.innerText.includes('No hay pacientes')) return;
      const text = item.innerText.toLowerCase();
      item.style.display = text.includes(filter) ? '' : 'none';
    });
  },

  abrirConsulta(pacienteId) {
    if (!Estado.turnosArea) return;
    const paciente = Estado.turnosArea.find(p => p.id === pacienteId);
    if (!paciente) return;

    // Reset visual state
    const formContent = document.getElementById('formConsultaContent');
    const successScreen = document.getElementById('formConsultaSuccess');
    if (formContent) formContent.style.display = 'block';
    if (successScreen) successScreen.style.display = 'none';

    document.getElementById('consultaTurnoId').value = paciente.id;
    document.getElementById('consultaPacienteName').innerText = 'Paciente: ' + paciente.nombre;

    const isFarmacia = Estado.areaId === 'Farmacia';

    const fControls = document.getElementById('farmaciaControls');
    if (fControls) fControls.style.display = isFarmacia ? 'block' : 'none';
    const fNotas = document.getElementById('farmaciaNotas');
    if (fNotas) fNotas.value = '';

    // Bloquear edición si es Farmacia
    const camposFormulario = [
      'consNombre', 'consCedula', 'consCelular', 'consDireccion',
      'consEdad', 'consPeso', 'consEstatura', 'consPresion',
      'consTemperatura', 'consFrecuencia', 'consSaturacion',
      'consDiagnostico', 'consReceta'
    ];
    camposFormulario.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.readOnly = isFarmacia;
        if (isFarmacia) el.style.backgroundColor = 'rgba(0,0,0,0.02)';
        else el.style.backgroundColor = '';
      }
    });

    const divDerivacion = document.getElementById('divDerivacionContainer');
    const selectDerivacion = document.getElementById('consDerivacion');
    // Especialidades que NO pueden derivar a Cirujano
    const NO_DERIVAN_CIRUJANO = ['Psicología Clínica', 'Odontología', 'Corte de Cabello'];
    if (divDerivacion && selectDerivacion) {
      selectDerivacion.innerHTML = '<option value="">-- No Derivar --</option>';
      let hayOpciones = false;
      const areasActivas = Estado.areasDesdeBD ? Estado.areas : (Estado.areas.length ? Estado.areas : AREAS_ESTATICAS);
      const tieneArea = (nombreArea) => areasActivas.some(a => a.trim().toLowerCase() === nombreArea.toLowerCase());
      // Derivaciones específicas por especialidad
      if (Estado.areaId === 'Traumatología' && tieneArea('Fisioterapia')) {
        selectDerivacion.innerHTML += '<option value="Fisioterapia">Derivar a Fisioterapia</option>';
        hayOpciones = true;
      } else if (Estado.areaId === 'Medicina General' && tieneArea('Imagenología')) {
        selectDerivacion.innerHTML += '<option value="Imagenología">Derivar a Imagenología</option>';
        hayOpciones = true;
      } else if (Estado.areaId === 'Papanicolaou' && tieneArea('Obstetricia')) {
        selectDerivacion.innerHTML += '<option value="Obstetricia">Derivar a Obstetricia</option>';
        hayOpciones = true;
      }
      // Derivar a Cirujano: permitido en todas excepto Psicología Clínica, Odontología y Corte de Cabello
      // (tampoco se deriva a sí mismo)
      if (!NO_DERIVAN_CIRUJANO.includes(Estado.areaId) && Estado.areaId !== 'Cirujano' && tieneArea('Cirujano')) {
        selectDerivacion.innerHTML += '<option value="Cirujano">Derivar a Cirujano</option>';
        hayOpciones = true;
      }
      divDerivacion.style.display = hayOpciones ? 'block' : 'none';
    }

    const btnGuardar = document.getElementById('btnGuardarConsulta');
    if (btnGuardar) {
      if (isFarmacia) {
        btnGuardar.innerText = 'Marcar Medicinas Entregadas';
      } else {
        btnGuardar.innerText = 'Finalizar Consulta';
      }
    }

    document.getElementById('consNombre').value = paciente.nombre || '';
    document.getElementById('consCedula').value = paciente.cedula || '';
    document.getElementById('consCelular').value = paciente.celular || '';
    document.getElementById('consDireccion').value = paciente.direccion || '';

    let sv = {};
    try { sv = JSON.parse(paciente.signos_vitales || '{}'); } catch (e) { }

    document.getElementById('consEdad').value = sv.edad || '';
    document.getElementById('consPeso').value = sv.peso || '';
    document.getElementById('consEstatura').value = sv.estatura || '';
    document.getElementById('consPresion').value = sv.presion || '';
    document.getElementById('consTemperatura').value = sv.temperatura || '';
    document.getElementById('consFrecuencia').value = sv.frecuencia || '';
    document.getElementById('consSaturacion').value = sv.saturacion || '';

    document.getElementById('consDiagnostico').value = sv.diagnostico || '';
    document.getElementById('consReceta').value = sv.receta || '';

    this.mostrarVista('formConsulta');
  },

  async guardarConsulta() {
    const pacienteId = document.getElementById('consultaTurnoId').value;
    const btn = document.getElementById('btnGuardarConsulta');
    btn.disabled = true;
    btn.innerText = 'Guardando...';

    const paciente = Estado.turnosArea.find(p => p.id === pacienteId);
    if (!paciente) {
      this.toast('Error: Paciente no encontrado', 'error');
      btn.disabled = false; btn.innerText = 'Finalizar Consulta';
      return;
    }

    let sv = {};
    try { sv = JSON.parse(paciente.signos_vitales || '{}'); } catch (e) { }

    sv.edad = document.getElementById('consEdad').value;
    sv.peso = document.getElementById('consPeso').value;
    sv.estatura = document.getElementById('consEstatura').value;
    sv.presion = document.getElementById('consPresion').value;
    sv.temperatura = document.getElementById('consTemperatura').value;
    sv.frecuencia = document.getElementById('consFrecuencia').value;
    sv.saturacion = document.getElementById('consSaturacion').value;

    sv.diagnostico = document.getElementById('consDiagnostico').value.trim();
    const recetaTexto = document.getElementById('consReceta').value.trim();

    let codigoReceta = null;
    const isFarmacia = Estado.areaId === 'Farmacia';

    if (isFarmacia) {
      const checkedOpt = document.querySelector('input[name="estado_entrega"]:checked');
      if (checkedOpt) sv.farmacia_entrega = checkedOpt.value;
      const fNotas = document.getElementById('farmaciaNotas');
      if (fNotas) sv.farmacia_notas = fNotas.value.trim();
    }

    // Solo los doctores (no Farmacia) pueden generar nuevas recetas y enviar a Farmacia
    if (recetaTexto && !isFarmacia) {
      // Generar código único de receta de SOLO 4 NÚMEROS (Ej: 4921)
      codigoReceta = Math.floor(1000 + Math.random() * 9000).toString();
      sv.receta = recetaTexto;
      sv.codigo_receta = codigoReceta;
    }

    try {
      const svJson = JSON.stringify(sv);
      const nombreFinal = document.getElementById('consNombre').value.trim();
      const cedulaFinal = document.getElementById('consCedula').value.trim();
      const celularFinal = document.getElementById('consCelular').value.trim();
      const direccionFinal = document.getElementById('consDireccion').value.trim();

      const { error } = await sb.from('pacientes_espera')
        .update({ signos_vitales: svJson })
        .eq('id', pacienteId);

      if (error) throw error;

      const derivacionArea = document.getElementById('consDerivacion') ? document.getElementById('consDerivacion').value : '';

      if (derivacionArea) {
        // Calcular número de turno para la nueva área
        let numTurno = 1;
        const { data: maxData } = await sb.from('pacientes_espera')
          .select('numero_turno_area')
          .eq('especialidad', derivacionArea)
          .not('numero_turno_area', 'is', null)
          .gte('created_at', Estado.brigadaDesde)
          .order('numero_turno_area', { ascending: false })
          .limit(1);

        if (maxData && maxData.length > 0 && maxData[0].numero_turno_area) {
          numTurno = maxData[0].numero_turno_area + 1;
        }

        // Insertar un NUEVO turno para la especialidad derivada (preserva el historial de la consulta actual)
        const { error: errDeriv } = await sb.from('pacientes_espera').insert({
          nombre: nombreFinal,
          cedula: cedulaFinal,
          celular: celularFinal,
          direccion: direccionFinal,
          especialidad: derivacionArea,
          numero_turno_area: numTurno,
          creado_por: Estado.userName,
          atendido_por: 'Derivado desde ' + Estado.areaId,
          estado: 'pendiente', // Listo para que el nuevo doctor lo llame
          signos_vitales: svJson
        });

        if (errDeriv) throw errDeriv;

        // Marcar la consulta actual como finalizada
        const { error: errEstado } = await sb.from('pacientes_espera')
          .update({ estado: 'atendido' })
          .eq('id', pacienteId);
        if (errEstado) throw errEstado;

        this.toast(`Paciente derivado exitosamente a ${derivacionArea} (Turno #${numTurno})`, 'success');
        this.mostrarVista('misPacientes');
      } else if (recetaTexto && !isFarmacia) {
        const genCodigo = Math.floor(1000 + Math.random() * 9000).toString();
        codigoReceta = genCodigo;

        const { data: maxData } = await sb.from('pacientes_espera')
          .select('numero_turno_area')
          .eq('especialidad', 'Farmacia')
          .not('numero_turno_area', 'is', null)
          .order('numero_turno_area', { ascending: false })
          .limit(1);

        let numTurnoFarmacia = 1;
        if (maxData && maxData.length > 0 && maxData[0].numero_turno_area) {
          numTurnoFarmacia = maxData[0].numero_turno_area + 1;
        }

        const { error: errFarmacia } = await sb.from('pacientes_espera').insert({
          nombre: `[Receta: ${codigoReceta}] ${nombreFinal}`,
          cedula: cedulaFinal,
          celular: celularFinal,
          direccion: direccionFinal,
          especialidad: 'Farmacia',
          numero_turno_area: numTurnoFarmacia,
          creado_por: Estado.userName,
          atendido_por: 'Enviado desde ' + Estado.areaId,
          estado: 'pendiente',
          signos_vitales: svJson
        });
        if (errFarmacia) throw errFarmacia;

        const { error: errEstado } = await sb.from('pacientes_espera')
          .update({ estado: 'atendido' })
          .eq('id', pacienteId);
        if (errEstado) throw errEstado;

        document.getElementById('formConsultaContent').style.display = 'none';
        document.getElementById('formConsultaSuccess').style.display = 'block';
        document.getElementById('consultaCodigoGenerado').innerText = codigoReceta;
        this.toast(`Consulta finalizada. Receta ${codigoReceta} enviada a Farmacia.`, 'success');

      } else {
        const { error: errFinal } = await sb.from('pacientes_espera')
          .update({
            estado: 'atendido',
            nombre: nombreFinal,
            cedula: cedulaFinal,
            celular: celularFinal,
            direccion: direccionFinal
          })
          .eq('id', pacienteId);
        if (errFinal) throw errFinal;

        if (isFarmacia) {
          this.toast('Medicamentos entregados. Turno finalizado.', 'success');
        } else {
          this.toast('Consulta finalizada exitosamente.', 'success');
        }
        this.mostrarVista('misPacientes');
      }

      await this.cargarPacientesArea();
    } catch (e) {
      console.error(e);
      this.toast('Error: ' + e.message, 'error');
    }

    btn.disabled = false;
    btn.innerText = 'Finalizar Consulta';
  },

  cerrarPantallaExitoConsulta() {
    this.mostrarVista('misPacientes');
  },

  descargarRecetaPDF() {
    const btn = document.querySelector('#formConsultaSuccess button.btn-large');
    const originalText = btn.innerText;
    btn.innerText = 'Generando PDF...';
    btn.disabled = true;

    const pacienteNombre = document.getElementById('consNombre').value.trim();
    const pacienteCedula = document.getElementById('consCedula').value.trim();
    const diagnostico = document.getElementById('consDiagnostico').value.trim();
    const receta = document.getElementById('consReceta').value.trim();
    const codigo = document.getElementById('consultaCodigoGenerado').innerText;
    const fecha = new Date().toLocaleDateString('es-EC');

    const div = document.createElement('div');
    div.style.cssText = 'padding: 40px; font-family: Arial, sans-serif; color: #333; background: #fff; line-height: 1.6; position: absolute; left: -9999px; width: 800px;';

    div.innerHTML = `<div style="text-align: center; border-bottom: 2px solid #0ea5e9; padding-bottom: 20px; margin-bottom: 30px;">
        <h1 style="color: #0ea5e9; margin: 0; font-size: 28px;">ENSING</h1>
        <p style="margin: 5px 0 0; font-size: 14px; color: #64748b;">Unidad de Salud y Atención Integral</p>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 30px; font-size: 14px;">
        <div>
          <p style="margin: 0;"><strong>Paciente:</strong> ${pacienteNombre}</p>
          <p style="margin: 5px 0 0;"><strong>Cédula:</strong> ${pacienteCedula}</p>
        </div>
        <div style="text-align: right;">
          <p style="margin: 0;"><strong>Fecha:</strong> ${fecha}</p>
          <p style="margin: 5px 0 0;"><strong>Código Receta:</strong> <span style="color: #0ea5e9; font-weight: bold;">${codigo}</span></p>
        </div>
      </div>
      ${diagnostico ? `
      <div style="margin-bottom: 20px;">
        <h3 style="margin-top: 0; margin-bottom: 10px; font-size: 16px; color: #0ea5e9;">Diagnóstico / Observaciones</h3>
        <div style="background: #f8fafc; padding: 15px; border-radius: 8px; font-size: 14px; white-space: pre-wrap;">${diagnostico}</div>
      </div>` : ''}
      <div>
        <h3 style="margin-top: 0; margin-bottom: 10px; font-size: 16px; color: #10b981;">Receta Médica (Rp.)</h3>
        <div style="border: 1px solid #e2e8f0; padding: 20px; border-radius: 8px; font-size: 14px; white-space: pre-wrap; min-height: 150px;">${receta}</div>
      </div>
      <div style="margin-top: 80px; text-align: center;">
        <div style="border-top: 1px solid #94a3b8; width: 250px; margin: 0 auto; padding-top: 10px;">
          <p style="margin: 0; font-weight: bold;">Firma del Médico</p>
          <p style="margin: 0; font-size: 12px; color: #64748b;">${Estado.userName} - ${Estado.areaId}</p>
        </div>
      </div>
      <div style="margin-top: 40px; text-align: center; font-size: 10px; color: #94a3b8;">Documento generado automáticamente por el Sistema de Turnos.
      </div>
    `;

    document.body.appendChild(div);

    const opt = {
      margin: 10,
      filename: `Receta_${pacienteNombre.replace(/ /g, '_')}_${fecha.replace(/\//g, '-')}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };

    html2pdf().set(opt).from(div).save().then(() => {
      document.body.removeChild(div);
      btn.innerText = originalText;
      btn.disabled = false;
      this.toast('PDF generado correctamente', 'success');
    }).catch(e => {
      console.error(e);
      document.body.removeChild(div);
      btn.innerText = originalText;
      btn.disabled = false;
      this.toast('Error generando PDF', 'error');
    });
  },

  // ---- EXPORTAR EXCEL ----
  descargarExcel() {
    // Mostrar modal de selección de especialidad
    this._mostrarModalExcel();
  },

  _mostrarModalExcel() {
    const prev = document.getElementById('modalExcelExport');
    if (prev) prev.remove();

    const areasExcel = Estado.areasDesdeBD
      ? Estado.areas
      : (Estado.areas && Estado.areas.length > 0 ? Estado.areas : AREAS_ESTATICAS);
    const especialidades = ['TODAS LAS ESPECIALIDADES', ...areasExcel];

    // Construir opciones de especialidad como <option> de un <select>
    const opcionesEsp = especialidades.map((esp, i) =>
      `<option value="${esp}">${i === 0 ? '\u2605 ' + esp : esp}</option>`
    ).join('');

    const modal = document.createElement('div');
    modal.id = 'modalExcelExport';
    modal.style.cssText = `
      position:fixed;inset:0;z-index:9999;
      display:flex;align-items:center;justify-content:center;
      padding:1rem;
      background:rgba(10,15,30,0.65);
      backdrop-filter:blur(8px);
      -webkit-backdrop-filter:blur(8px);
      animation:fadeIn .2s ease;
    `;

    modal.innerHTML = `<div style="
        background:#fff;
        border-radius:20px;
        width:100%;max-width:480px;
        box-shadow:0 24px 64px rgba(0,0,0,0.25);
        overflow:hidden;
        animation:slideUp .3s cubic-bezier(.16,1,.3,1);
        font-family:'Outfit',sans-serif;
      ">

        <!-- Cabecera verde -->
        <div style="
          background:linear-gradient(135deg,#10b981,#059669);
          padding:1.5rem 1.75rem;
          display:flex;align-items:center;gap:1rem;
        ">
          <div style="
            width:48px;height:48px;
            background:rgba(255,255,255,0.2);
            border-radius:12px;
            display:flex;align-items:center;justify-content:center;
            font-size:1.5rem;flex-shrink:0;
          "><svg width="24" height="24" style="color:white;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><line x1="18" x2="18" y1="20" y2="10"/><line x1="12" x2="12" y1="20" y2="4"/><line x1="6" x2="6" y1="20" y2="14"/></svg></div>
          <div style="flex:1;">
            <div style="color:#fff;font-size:1.25rem;font-weight:800;letter-spacing:-.02em;">Exportar a Excel</div>
            <div style="color:rgba(255,255,255,.75);font-size:.85rem;margin-top:2px;">Elige la especialidad y tipo de pacientes</div>
          </div>
          <button onclick="app._cerrarModalExcel()" style="
            background:rgba(255,255,255,.2);border:none;
            width:32px;height:32px;border-radius:50%;
            color:#fff;font-size:1rem;cursor:pointer;
            display:flex;align-items:center;justify-content:center;
            transition:background .2s;font-family:inherit;
          " onmouseover="this.style.background='rgba(255,255,255,.35)'" onmouseout="this.style.background='rgba(255,255,255,.2)'">✕</button>
        </div>

        <!-- Cuerpo -->
        <div style="padding:1.5rem 1.75rem;display:flex;flex-direction:column;gap:1.25rem;">

          <!-- Periodo de tiempo -->
          <div>
            <label style="
              display:block;font-size:.78rem;font-weight:700;
              text-transform:uppercase;letter-spacing:.08em;
              color:#64748b;margin-bottom:.6rem;
            ">Periodo a Exportar</label>
            <div style="display:flex;gap:1rem;">
              <label style="flex:1; cursor:pointer; font-size:0.9rem; display:flex; align-items:center; gap:0.5rem; background:#f8fafc; padding:0.6rem 0.8rem; border-radius:10px; border:1px solid #e2e8f0; font-weight: 500; color: #334155;">
                <input type="radio" name="excelPeriodo" value="actual" checked style="accent-color: #10b981; transform: scale(1.2);">
                Solo Brigada Actual
              </label>
              <label style="flex:1; cursor:pointer; font-size:0.9rem; display:flex; align-items:center; gap:0.5rem; background:#f8fafc; padding:0.6rem 0.8rem; border-radius:10px; border:1px solid #e2e8f0; font-weight: 500; color: #334155;">
                <input type="radio" name="excelPeriodo" value="historico" style="accent-color: #10b981; transform: scale(1.2);">
                Todo el Histórico
              </label>
            </div>
          </div>

          <!-- Especialidad -->
          <div>
            <label style="
              display:block;font-size:.78rem;font-weight:700;
              text-transform:uppercase;letter-spacing:.08em;
              color:#64748b;margin-bottom:.5rem;
            ">Especialidad</label>
            <select id="excelSelectEsp" style="
              width:100%;padding:.75rem 1rem;
              border:1.5px solid #e2e8f0;border-radius:12px;
              font-size:.95rem;font-family:'Outfit',sans-serif;
              color:#0f172a;background:#f8fafc;
              outline:none;cursor:pointer;
              transition:border-color .2s;
            " onfocus="this.style.borderColor='#10b981'" onblur="this.style.borderColor='#e2e8f0'">
              ${opcionesEsp}
            </select>
          </div>

          <!-- Filtro de pacientes -->
          <div>
            <label style="
              display:block;font-size:.78rem;font-weight:700;
              text-transform:uppercase;letter-spacing:.08em;
              color:#64748b;margin-bottom:.6rem;
            ">Pacientes a incluir</label>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:.5rem;">

              <label id="chip-todos" onclick="app._selChip(this)" style="
                display:flex;flex-direction:column;align-items:center;gap:.35rem;
                padding:.85rem .5rem;border-radius:12px;cursor:pointer;
                border:2px solid #4f46e5;background:#ede9fe;
                transition:all .2s;text-align:center;
              ">
                <input type="radio" name="excelFiltro" value="todos" checked style="display:none">
                
                <span style="font-size:.75rem;font-weight:700;color:#4338ca;line-height:1.3;">Todos<br><span style="font-weight:500;color:#6d28d9;">(lista + atendidos)</span></span>
              </label>

              <label id="chip-lista" onclick="app._selChip(this)" style="
                display:flex;flex-direction:column;align-items:center;gap:.35rem;
                padding:.85rem .5rem;border-radius:12px;cursor:pointer;
                border:2px solid #e2e8f0;background:#fff;
                transition:all .2s;text-align:center;
              ">
                <input type="radio" name="excelFiltro" value="lista" style="display:none">
                
                <span style="font-size:.75rem;font-weight:700;color:#64748b;line-height:1.3;">Solo lista<br><span style="font-weight:500;">(pendientes)</span></span>
              </label>

              <label id="chip-atendidos" onclick="app._selChip(this)" style="
                display:flex;flex-direction:column;align-items:center;gap:.35rem;
                padding:.85rem .5rem;border-radius:12px;cursor:pointer;
                border:2px solid #e2e8f0;background:#fff;
                transition:all .2s;text-align:center;
              ">
                <input type="radio" name="excelFiltro" value="atendidos" style="display:none">
                
                <span style="font-size:.75rem;font-weight:700;color:#64748b;line-height:1.3;">Solo<br><span style="font-weight:500;">atendidos</span></span>
              </label>

            </div>
          </div>

          <!-- Botones -->
          <div style="display:flex;gap:.75rem;padding-top:.5rem;border-top:1px solid #f1f5f9;">
            <button onclick="app._ejecutarDescargaExcel()" style="
              flex:1;padding:.85rem 1rem;
              background:linear-gradient(135deg,#10b981,#059669);
              color:#fff;border:none;border-radius:12px;
              font-size:1rem;font-weight:700;font-family:'Outfit',sans-serif;
              cursor:pointer;transition:all .2s;
              box-shadow:0 6px 20px rgba(16,185,129,0.35);
              display:flex;align-items:center;justify-content:center;gap:.5rem;
            " onmouseover="this.style.transform='translateY(-2px)';this.style.boxShadow='0 10px 28px rgba(16,185,129,.45)'" onmouseout="this.style.transform='';this.style.boxShadow='0 6px 20px rgba(16,185,129,.35)'">
              <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg> Descargar Excel
            </button>
            <button onclick="app._cerrarModalExcel()" style="
              padding:.85rem 1.25rem;
              background:#f1f5f9;color:#64748b;
              border:1.5px solid #e2e8f0;border-radius:12px;
              font-size:.95rem;font-weight:600;font-family:'Outfit',sans-serif;
              cursor:pointer;transition:all .2s;
            " onmouseover="this.style.background='#e2e8f0';this.style.color='#334155'" onmouseout="this.style.background='#f1f5f9';this.style.color='#64748b'">Cancelar</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
  },

  _selChip(labelEl) {
    // Deseleccionar todos los chips
    ['chip-todos', 'chip-lista', 'chip-atendidos'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.border = '2px solid #e2e8f0';
      el.style.background = '#fff';
      const span = el.querySelector('span:last-child');
      if (span) span.style.color = '#64748b';
    });
    // Marcar el seleccionado
    labelEl.style.border = '2px solid #4f46e5';
    labelEl.style.background = '#ede9fe';
    const span = labelEl.querySelector('span:last-child');
    if (span) span.style.color = '#4338ca';
    // Marcar el radio
    const radio = labelEl.querySelector('input[type=radio]');
    if (radio) radio.checked = true;
  },

  _cerrarModalExcel() {
    const modal = document.getElementById('modalExcelExport');
    if (modal) modal.remove();
  },

  async _ejecutarDescargaExcel() {
    if (!Estado.online || !sb) {
      this.toast('Sin conexión a base de datos', 'error');
      this._cerrarModalExcel();
      return;
    }

    const especialidadSel = document.getElementById('excelSelectEsp')?.value || 'TODAS LAS ESPECIALIDADES';
    const filtroSel = document.querySelector('input[name="excelFiltro"]:checked')?.value || 'todos';
    const periodoSel = document.querySelector('input[name="excelPeriodo"]:checked')?.value || 'actual';

    this._cerrarModalExcel();
    this.toast('Generando reporte Excel (puede tardar un momento)...', 'success');

    try {
      let queryBase = sb.from('pacientes_espera').select('*')
        .eq('sede', Estado.sede)
        .not('nombre', 'ilike', '[SISTEMA_NUEVA_BRIGADA%');

      if (periodoSel === 'actual') {
        queryBase = queryBase.gte('created_at', Estado.brigadaDesde);
      }

      // Filtrar por especialidad
      if (especialidadSel !== 'TODAS LAS ESPECIALIDADES') {
        queryBase = queryBase.eq('especialidad', especialidadSel);
      }

      // Filtrar por estado
      if (filtroSel === 'lista') {
        queryBase = queryBase.in('estado', ['en_espera', 'pendiente', 'en_consulta']);
      } else if (filtroSel === 'atendidos') {
        queryBase = queryBase.eq('estado', 'atendido');
      }

      queryBase = queryBase.order('especialidad', { ascending: true }).order('created_at', { ascending: true });

      // Paginación para superar el límite de 1000 registros
      let allData = [];
      let fromRow = 0;
      const step = 1000;
      let hasMore = true;

      while (hasMore) {
        const { data, error } = await queryBase.range(fromRow, fromRow + step - 1);

        if (error) throw error;

        if (data && data.length > 0) {
          allData = allData.concat(data);
          fromRow += step;
          if (data.length < step) hasMore = false;
        } else {
          hasMore = false;
        }
      }

      const data = allData;

      if (!data || data.length === 0) {
        this.toast('No hay datos para exportar con ese filtro', 'error');
        return;
      }

      // Mapeo de estado legible
      const estadoLabel = (e) => {
        const map = { 'en_espera': 'En Espera', 'pendiente': 'Pendiente', 'en_consulta': 'En Consulta', 'atendido': 'Atendido' };
        return map[e] || e || '';
      };

      // Encabezados
      const headers = [
        'Fecha y Hora', 'Nombre Completo', 'Cédula', 'Celular', 'Dirección',
        'Especialidad', 'Turno', 'Estado', 'Registrado Por', 'Atendido Por (Triaje)',
        'Edad', 'Peso', 'Estatura', 'Presión Arterial', 'Temperatura',
        'Frecuencia Cardíaca', 'Saturación O2', 'Diagnóstico'
      ];

      const escapeCsv = (val) => `"${String(val || '').replace(/"/g, '""')}"`;

      let csvRows = [headers.map(escapeCsv).join(';')];

      data.forEach(t => {
        let sv = {};
        try { sv = JSON.parse(t.signos_vitales || '{}'); } catch (e) { }

        const fechaStr = t.created_at ? new Date(t.created_at).toLocaleString('es-EC') : '';
        const turnoStr = t.numero_turno_area
          ? `${(t.especialidad || '').substring(0, 3).toUpperCase()}-${t.numero_turno_area}`
          : 'N/A';

        const row = [
          fechaStr,
          t.nombre || '',
          t.cedula || '',
          t.celular || '',
          t.direccion || '',
          t.especialidad || '',
          turnoStr,
          estadoLabel(t.estado),
          t.creado_por || '',
          t.atendido_por || '',
          sv.edad || '',
          sv.peso || '',
          sv.estatura || '',
          sv.presion || '',
          sv.temperatura || '',
          sv.frecuencia || '',
          sv.saturacion || '',
          sv.diagnostico || ''
        ];

        csvRows.push(row.map(escapeCsv).join(';'));
      });

      // BOM para compatibilidad UTF-8 con Excel
      const BOM = '\uFEFF';
      const csvContent = BOM + csvRows.join('\n');

      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const espNombre = especialidadSel === 'TODAS LAS ESPECIALIDADES' ? 'Todas' : especialidadSel.replace(/ /g, '_');
      const filtroNombre = filtroSel === 'todos' ? 'Todos' : filtroSel === 'lista' ? 'EnLista' : 'Atendidos';
      link.href = url;
      link.download = `Reporte_${espNombre}_${filtroNombre}_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      this.toast(`Excel descargado: ${data.length} pacientes`, 'success');

    } catch (err) {
      console.error(err);
      this.toast('Error al exportar: ' + err.message, 'error');
    }
  },

  // ============================================================
  // HISTORIA CLÍNICA
  // ============================================================

  abrirHistoriaClinica() {
    document.getElementById('inputBuscarHistoria').value = '';
    document.getElementById('historiaClinicaResults').style.display = 'none';
    document.getElementById('historiaClinicaEmpty').style.display = 'block';
    document.getElementById('historiaClinicaLoading').style.display = 'none';
    this.mostrarVista('historiaClinica');
  },

  async buscarHistoriaClinica() {
    const termino = document.getElementById('inputBuscarHistoria').value.trim();
    if (!termino) {
      this.toast('Por favor, ingresa una cédula o nombre para buscar', 'error');
      return;
    }

    const btn = document.querySelector('#view-historiaClinica button.btn-success');
    if (btn) btn.disabled = true;

    document.getElementById('historiaClinicaEmpty').style.display = 'none';
    document.getElementById('historiaClinicaResults').style.display = 'none';
    document.getElementById('historiaClinicaLoading').style.display = 'block';

    try {
      if (!Estado.online || !sb) throw new Error('Sin conexión a Base de Datos');

      // Búsqueda global: se limpia la sede temporalmente para que el interceptor no filtre
      const termLimpio = termino.replace(/[,()]/g, ' ');
      const backupSede = Estado.sede;
      const fetchFn = window.__originalFetch || window.fetch;
      const resp = await fetchFn(
        SUPABASE_URL + '/rest/v1/pacientes_espera?select=*&or=(cedula.ilike.%25' + encodeURIComponent(termLimpio) + '%25,nombre.ilike.%25' + encodeURIComponent(termLimpio) + '%25)&order=created_at.desc',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.message || 'Error en búsqueda de historia clínica');

      this.renderizarHistoriaClinica(data, termino);

    } catch (e) {
      console.error(e);
      this.toast('Error al buscar historial: ' + e.message, 'error');
      document.getElementById('historiaClinicaLoading').style.display = 'none';
      document.getElementById('historiaClinicaEmpty').style.display = 'block';
    }

    if (btn) btn.disabled = false;
  },

  renderizarHistoriaClinica(registros, termino) {
    document.getElementById('historiaClinicaLoading').style.display = 'none';
    const container = document.getElementById('historiaClinicaResults');

    if (!registros || registros.length === 0) {
      container.innerHTML = `<div class="state-empty" style="padding: 2rem;">
           <span class="state-empty-icon"><svg  viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></span>
           <span class="state-empty-text">No se encontró historial para "${termino}"</span>
        </div>`;
      container.style.display = 'block';
      return;
    }

    // El primer registro (más reciente) usaremos para datos generales del paciente
    const p = registros[0];

    // Generar timeline de visitas
    let visitasHTML = '';

    registros.forEach((reg) => {
      let sv = {};
      try { sv = JSON.parse(reg.signos_vitales || '{}'); } catch (e) { }

      const fecha = new Date(reg.created_at).toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' });

      const estadoClases = {
        'atendido': 'background: var(--success); color: white;',
        'en_consulta': 'background: var(--primary); color: white;',
        'en_espera': 'background: #f59e0b; color: white;',
        'pendiente': 'background: #f59e0b; color: white;',
        'cancelado': 'background: #ef4444; color: white;'
      };
      const estadoBadge = `<span style="padding: 3px 8px; border-radius: 12px; font-size: 0.75rem; font-weight: bold; ${estadoClases[reg.estado] || 'background: #cbd5e1; color: #334155;'}">${(reg.estado || '').toUpperCase()}</span>`;

      const turnoInfo = reg.numero_turno_area
        ? ` - Turno: ${(reg.especialidad || '').substring(0, 3).toUpperCase()}-${reg.numero_turno_area}`
        : '';

      const reactivarBtn = (reg.estado === 'cancelado' && Estado.role === 'turnero')
        ? `<button class="btn-action" style="background: var(--primary); padding: 0.2rem 0.6rem; font-size: 0.75rem; margin-left: 0.5rem;" onclick="app.reactivarTurnoAusente('${reg.id}')">Dar Nuevo Turno</button>`
        : '';

      visitasHTML += `
        <div style="border-left: 3px solid var(--primary); margin-left: 1rem; padding-left: 1.5rem; padding-bottom: 2rem; position: relative;">
          <div style="position: absolute; left: -11px; top: 0; width: 18px; height: 18px; background: white; border: 3px solid var(--primary); border-radius: 50%;"></div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; margin-top: -5px; flex-wrap: wrap; gap: 0.5rem;">
            <strong style="font-size: 1.1rem; color: var(--text-color);">${fecha}${turnoInfo}</strong>
            <div style="display: flex; align-items: center;">${estadoBadge}
              ${reactivarBtn}
            </div>
          </div>
          <div style="background: var(--bg); border: 1px solid var(--border-color); border-radius: var(--radius-md); padding: 1rem; margin-top: 0.5rem;">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 1rem;">
              <div>
                <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase;">Área / Especialidad</div>
                <div style="font-weight: 600;">${reg.especialidad || 'N/A'} ${reg.numero_turno_area ? '(Turno ' + reg.numero_turno_area + ')' : ''}</div>
              </div>
              <div>
                <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase;">Atendido Por</div>
                <div style="font-weight: 600;">${reg.atendido_por || 'N/A'}</div>
              </div>
            </div>
            
            ${Object.keys(sv).length > 0 ? `
              <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin-bottom: 0.25rem;">Signos Vitales</div>
              <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem; background: white; padding: 0.75rem; border-radius: 6px; border: 1px solid var(--border-color);">${sv.edad ? `<span style="font-size: 0.85rem;"><strong>Edad:</strong> ${sv.edad}</span>` : ''}
                ${sv.peso ? `<span style="font-size: 0.85rem;"><strong>Peso:</strong> ${sv.peso}</span>` : ''}
                ${sv.estatura ? `<span style="font-size: 0.85rem;"><strong>Est:</strong> ${sv.estatura}</span>` : ''}
                ${sv.presion ? `<span style="font-size: 0.85rem;"><strong>PA:</strong> ${sv.presion}</span>` : ''}
                ${sv.temperatura ? `<span style="font-size: 0.85rem;"><strong>Temp:</strong> ${sv.temperatura}</span>` : ''}
                ${sv.frecuencia ? `<span style="font-size: 0.85rem;"><strong>FC:</strong> ${sv.frecuencia}</span>` : ''}
                ${sv.saturacion ? `<span style="font-size: 0.85rem;"><strong>SatO2:</strong> ${sv.saturacion}</span>` : ''}
              </div>
            ` : '<div style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 1rem; font-style: italic;">No hay signos vitales registrados</div>'}

            ${sv.diagnostico ? `
              <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin-bottom: 0.25rem;">Diagnóstico / Observaciones</div>
              <div style="background: rgba(14, 165, 233, 0.05); padding: 0.75rem; border-radius: 6px; font-size: 0.9rem; margin-bottom: 1rem; border: 1px solid rgba(14, 165, 233, 0.2); white-space: pre-wrap;">${sv.diagnostico}</div>
            ` : ''}

            ${sv.cancelado_por ? `
              <div style="font-size: 0.8rem; color: var(--danger); text-transform: uppercase; margin-bottom: 0.25rem; font-weight: bold;">Cancelado / Dado de baja por</div>
              <div style="background: rgba(239, 68, 68, 0.05); padding: 0.75rem; border-radius: 6px; font-size: 0.9rem; margin-bottom: 1rem; border: 1px solid rgba(239, 68, 68, 0.2); color: var(--danger);"><strong>${sv.cancelado_por}</strong> - ${sv.motivo_cancelacion || 'Dado de baja'}</div>
            ` : ''}

            ${sv.receta ? `
              <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin-bottom: 0.25rem;">Receta Médica ${sv.codigo_receta ? '(Cód: ' + sv.codigo_receta + ')' : ''}</div>
              <div style="background: rgba(16, 185, 129, 0.05); padding: 0.75rem; border-radius: 6px; font-size: 0.9rem; border: 1px solid rgba(16, 185, 129, 0.2); white-space: pre-wrap;">${sv.receta}</div>
            ` : ''}
          </div>
        </div>
      `;
    });

    container.innerHTML = `<div style="margin-bottom: 2rem; background: var(--bg); padding: 1.5rem; border-radius: var(--radius-lg); border: 1px solid var(--border-color);">
        <h3 style="margin-bottom: 1rem; color: var(--primary); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem;">
          <span>Perfil del Paciente</span>
          <div style="display: flex; align-items: center; gap: 1rem; flex-wrap: wrap;">
            <span style="font-size: 0.9rem; font-weight: normal; color: var(--text-muted);">${registros.length} atención(es)</span>
            <button class="btn-action" style="background: var(--primary); padding: 0.4rem 0.8rem; font-size: 0.9rem; min-width: auto; margin: 0;" onclick="app.abrirModalActualizarDatos('${p.cedula || ''}')">Actualizar Datos</button>
            <button class="btn-action" style="background: var(--success); padding: 0.4rem 0.8rem; font-size: 0.9rem; min-width: auto; margin: 0;" onclick="app.prepararNuevaCitaDesdeHistoria('${p.cedula || ''}')">Agendar Cita</button>
          </div>
        </h3>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem;">
          <div>
            <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase;">Nombres y Apellidos</div>
            <div style="font-size: 1.1rem; font-weight: 600;">${p.nombre || 'N/A'}</div>
          </div>
          <div>
            <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase;">Número de Cédula</div>
            <div style="font-size: 1.1rem; font-weight: 600;">${p.cedula || 'N/A'}</div>
          </div>
          <div>
            <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase;">Número de Celular</div>
            <div style="font-size: 1.1rem; font-weight: 600;">${p.celular || 'N/A'}</div>
          </div>
          <div>
            <div style="font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase;">Dirección</div>
            <div style="font-size: 1.1rem; font-weight: 600;">${p.direccion || 'N/A'}</div>
          </div>
        </div>
      </div>
      
      <h3 style="margin-bottom: 1.5rem;">Línea de Tiempo de Atenciones</h3>
      <div style="padding-top: 10px;">${visitasHTML}
      </div>
    `;

    container.style.display = 'block';
  },

  cerrarModalActualizarDatos() {
    const modal = document.getElementById('modalActualizarDatos');
    if (modal) modal.remove();
    if (this._onModalDatosKeydown) {
      document.removeEventListener('keydown', this._onModalDatosKeydown);
      this._onModalDatosKeydown = null;
    }
  },

  async abrirModalActualizarDatos(cedulaOriginal) {
    if (!cedulaOriginal) {
      this.toast('El paciente no tiene cédula válida para actualizar', 'error');
      return;
    }
    if (!Estado.online || !sb) return;

    try {
      const { data: paciente } = await sb.from('pacientes_espera').select('*').eq('cedula', cedulaOriginal).order('created_at', { ascending: false }).limit(1).single();
      if (!paciente) throw new Error('No se encontraron datos');

      this.cerrarModalActualizarDatos();

      const escAttr = (val) => String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

      const nombreLimpio = (paciente.nombre || '').startsWith('[')
        ? paciente.nombre.replace(/^\[.*?\]\s*/, '')
        : (paciente.nombre || '');

      const modal = document.createElement('div');
      modal.id = 'modalActualizarDatos';
      modal.className = 'modal-datos-backdrop';
      modal.innerHTML = `
        <div class="modal-datos-box" role="dialog" aria-modal="true" aria-labelledby="modalDatosTitle">
          <div class="modal-datos-header">
            <div>
              <div class="modal-datos-eyebrow">Expediente del Paciente</div>
              <h3 id="modalDatosTitle" class="modal-datos-title">Actualizar Datos</h3>
              <p class="modal-datos-subtitle">Los cambios se aplicarán en todo el historial clínico registrado.</p>
            </div>
            <button type="button" class="modal-datos-close" onclick="app.cerrarModalActualizarDatos()" aria-label="Cerrar">
              <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
          <form id="formActualizarDatos" novalidate>
            <div class="modal-datos-body">
              <div class="form-group">
                <label for="updNombre">Nombres y Apellidos <span class="modal-datos-req">*</span></label>
                <input type="text" id="updNombre" value="${escAttr(nombreLimpio)}" placeholder="Ej: Juan Carlos Pérez López" autocomplete="name" required>
              </div>
              <div class="modal-datos-row">
                <div class="form-group">
                  <label for="updCedula">Número de Cédula <span class="modal-datos-req">*</span></label>
                  <input type="text" id="updCedula" value="${escAttr(paciente.cedula)}" placeholder="Ej: 100xxxxxxx" required>
                </div>
                <div class="form-group">
                  <label for="updCelular">Número de Celular</label>
                  <input type="tel" id="updCelular" value="${escAttr(paciente.celular)}" placeholder="Ej: 099xxxxxxx" autocomplete="tel">
                </div>
              </div>
              <div class="form-group">
                <label for="updDireccion">Dirección</label>
                <input type="text" id="updDireccion" value="${escAttr(paciente.direccion)}" placeholder="Ej: Calle Principal 123, Barrio...">
              </div>
            </div>
            <div class="modal-datos-footer">
              <button type="button" class="btn-action btn-outline" onclick="app.cerrarModalActualizarDatos()">Cancelar</button>
              <button type="submit" id="btnGuardarActualizacionDatos" class="btn-action modal-datos-save">
                <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>Guardar Cambios
              </button>
            </div>
          </form>
        </div>
      `;

      modal.addEventListener('click', (e) => {
        if (e.target === modal) this.cerrarModalActualizarDatos();
      });

      this._onModalDatosKeydown = (e) => {
        if (e.key === 'Escape') this.cerrarModalActualizarDatos();
      };
      document.addEventListener('keydown', this._onModalDatosKeydown);

      document.body.appendChild(modal);

      const form = document.getElementById('formActualizarDatos');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.guardarActualizacionDatos(cedulaOriginal);
        });
      }

      setTimeout(() => {
        const inp = document.getElementById('updNombre');
        if (inp) inp.focus();
      }, 50);
    } catch (e) {
      this.toast('Error al obtener datos: ' + e.message, 'error');
    }
  },

  async guardarActualizacionDatos(cedulaOriginal) {
    const nombre = document.getElementById('updNombre').value.trim();
    const cedula = document.getElementById('updCedula').value.trim();
    const celular = document.getElementById('updCelular').value.trim();
    const direccion = document.getElementById('updDireccion').value.trim();

    if (!nombre || !cedula) {
      this.toast('El nombre y la cédula son obligatorios', 'error');
      return;
    }
    if (!Estado.online || !sb) return;

    const btnGuardar = document.getElementById('btnGuardarActualizacionDatos');
    const btnTextoOriginal = btnGuardar ? btnGuardar.innerHTML : '';
    if (btnGuardar) {
      btnGuardar.disabled = true;
      btnGuardar.textContent = 'Guardando...';
    }

    try {
      // Actualizamos todos los registros de esta persona basándonos en su cédula original
      const { error } = await sb.from('pacientes_espera').update({
        nombre, cedula, celular, direccion
      }).eq('cedula', cedulaOriginal);

      if (error) throw error;

      this.toast('Datos del paciente actualizados en todo su historial', 'success');
      this.cerrarModalActualizarDatos();

      // Actualizar la búsqueda para reflejar los cambios
      const inputBuscar = document.getElementById('inputBuscarHistoria');
      if (inputBuscar) inputBuscar.value = cedula;
      this.buscarHistoriaClinica();

    } catch (e) {
      if (btnGuardar) {
        btnGuardar.disabled = false;
        btnGuardar.innerHTML = btnTextoOriginal;
      }
      this.toast('Error al actualizar datos: ' + e.message, 'error');
    }
  },

  prepararNuevaCitaDesdeHistoria(cedula) {
    if (!cedula) {
      this.toast('El paciente no tiene cédula registrada. Búscalo manualmente.', 'error');
      return;
    }
    document.getElementById('pacienteCedula').value = cedula;
    this.buscarPacienteExistente().then(() => {
      this.mostrarVista('darTurno');
      document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
      const btnPrin = document.getElementById('navBtnPrincipal');
      if (Estado.role === 'turnero' && btnPrin) btnPrin.classList.add('active');
      window.scrollTo(0, 0);
      this.toast('Completa los datos para agendar la cita.', 'info');
    });
  },

  async reactivarTurnoAusente(pacienteId) {
    if (!Estado.online || !sb) return;

    try {
      // Obtener el registro completo para revisar signos vitales y fecha
      const { data: pData, error: fetchErr } = await sb.from('pacientes_espera')
        .select('especialidad, signos_vitales, created_at')
        .eq('id', pacienteId)
        .single();
      if (fetchErr) throw fetchErr;

      // Verificar si los signos vitales fueron tomados HOY
      let tieneSVDeHoy = false;
      if (pData && pData.signos_vitales) {
        let sv = {};
        try { sv = JSON.parse(pData.signos_vitales); } catch (e) { }
        // Consideramos que tiene signos vitales válidos si tiene al menos presión, temperatura o saturación
        const tieneSV = sv.presion || sv.temperatura || sv.saturacion || sv.frecuencia;
        if (tieneSV && pData.created_at) {
          const fechaRegistro = new Date(pData.created_at);
          const hoy = new Date();
          // Comparar solo la fecha (año, mes, día)
          tieneSVDeHoy = (
            fechaRegistro.getFullYear() === hoy.getFullYear() &&
            fechaRegistro.getMonth() === hoy.getMonth() &&
            fechaRegistro.getDate() === hoy.getDate()
          );
        }
      }

      // Mensaje de confirmación con información del destino
      const destino = tieneSVDeHoy
        ? 'directo a la especialidad (ya tiene signos vitales de hoy)'
        : 'a Signos Vitales / Triaje (no tiene signos vitales de hoy)';
      if (!confirm(`¿Deseas dar un nuevo turno a este paciente?\n\nSe enviará ${destino}.`)) return;

      let updateData = {
        created_at: new Date().toISOString()
      };

      if (tieneSVDeHoy) {
        // Tiene signos vitales de hoy → va directo a la especialidad
        updateData.estado = 'pendiente';
        updateData.atendido_por = 'Signos Vitales (previos de hoy)';
      } else {
        // No tiene signos vitales de hoy → pasa por triaje
        updateData.estado = 'en_espera';
        updateData.atendido_por = null;
      }

      // Calcular nuevo número de turno para la especialidad
      if (pData && pData.especialidad) {
        const { data: maxData } = await sb.from('pacientes_espera')
          .select('numero_turno_area')
          .eq('especialidad', pData.especialidad)
          .gte('created_at', Estado.brigadaDesde)
          .not('numero_turno_area', 'is', null)
          .order('numero_turno_area', { ascending: false })
          .limit(1);

        let numTurno = 1;
        if (maxData && maxData.length > 0 && maxData[0].numero_turno_area) {
          numTurno = maxData[0].numero_turno_area + 1;
        }
        updateData.numero_turno_area = numTurno;
      }

      const { error } = await sb.from('pacientes_espera').update(updateData).eq('id', pacienteId);
      if (error) throw error;

      if (tieneSVDeHoy) {
        this.toast('Turno reactivado — Paciente directo a especialidad (signos vitales ya tomados hoy)', 'success');
      } else {
        this.toast('Turno reactivado — Paciente enviado a Signos Vitales / Triaje', 'success');
      }
      this.buscarHistoriaClinica(); // Refrescar la historia
    } catch (e) {
      console.error(e);
      this.toast('Error al reactivar el turno', 'error');
    }
  },

  // ============================================================
  // ROL: ADMIN (Panel de Control de Usuarios)
  // ============================================================

  async adminCargarUsuarios() {
    const listEl = document.getElementById('adminUserList');
    if (!listEl) return;
    listEl.innerHTML = `<li>
        <div class="state-empty animate-pulse">
          <span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>
          <span class="state-empty-text">Cargando usuarios...</span>
        </div>
      </li>`;

    try {
      const { data, error } = await sb.rpc('admin_obtener_usuarios', {
        p_admin_user: Estado.userName,
        p_admin_pass: Estado.adminPass
      });
      if (error) throw error;
      if (!data.success) throw new Error(data.message);

      listEl.innerHTML = '';
      const usuarios = data.data || [];

      // Intentar recuperar la sede de todos los usuarios (ya que el RPC antiguo no la devuelve)
      try {
        const resp = await fetch(`${SUPABASE_URL}/rest/v1/usuarios?select=username,sede`, {
          headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
        });
        const rows = await resp.json();
        if (Array.isArray(rows)) {
          usuarios.forEach(u => {
            const match = rows.find(r => r.username === u.username);
            if (match && match.sede) u.sede = match.sede;
          });
        }
      } catch (e) { console.warn('No se pudieron obtener las sedes', e); }

      // Mostrar TODOS los usuarios, indicando la sede a la que pertenece cada uno
      const sedePorDefecto = Estado.sedes[0]?.codigo || 'Sede A';
      usuarios.forEach(u => { if (u.role !== 'admin' && !u.sede) u.sede = sedePorDefecto; });
      const nombreSede = s => this.obtenerNombreSede(s);
      const usuariosFiltrados = usuarios.slice().sort((a, b) =>
        (a.role === 'admin' ? '' : (a.sede || '')).localeCompare(b.role === 'admin' ? '' : (b.sede || '')) ||
        a.username.localeCompare(b.username));

      if (usuariosFiltrados.length === 0) {
        listEl.innerHTML = `<li>
            <div class="state-empty">
              <span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg></span>
              <span class="state-empty-text">No hay usuarios registrados</span>
            </div>
          </li>`;
        return;
      }

      usuariosFiltrados.forEach(u => {
        const roleClass = u.role === 'admin' ? 'admin' : (u.role === 'doctor' ? 'doctor' : (u.role === 'enfermera' ? 'enfermera' : 'turnero'));
        listEl.innerHTML += `
          <li class="admin-user-item">
            <div class="admin-user-info">
              <div class="admin-username">@${u.username}${u.username === Estado.userName ? ' <span style="color:#a0aec0;font-size:0.78rem;font-weight:500;">(tú)</span>' : ''}</div>
              <div class="admin-user-meta">
                <span class="role-badge ${roleClass}">${u.role.toUpperCase()}</span>
                ${u.area ? `<span class="area-tag">${u.area}</span>` : ''}
                ${u.role === 'admin' ? `<span class="area-tag" style="background:var(--primary-light);color:var(--primary);padding:2px 8px;border-radius:4px;font-weight:600;">Todas las sedes</span>` : `<span class="area-tag" style="background:var(--primary-light);color:var(--primary);padding:2px 8px;border-radius:4px;font-weight:600;">${nombreSede(u.sede)}</span>`}
              </div>
            </div>
            ${u.username !== Estado.userName
            ? `<button class="btn-action" style="background:var(--danger);" onclick="app.adminEliminarUsuario('${u.id}', '${u.username}')">Eliminar</button>`
            : ''}
          </li>`;
      });
    } catch (e) {
      console.error(e);
      listEl.innerHTML = `<li><div class="state-empty"><span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg></span><span class="state-empty-text">Error: ${e.message}</span></div></li>`;
    }
  },

  async cambiarSedeAdmin(nuevaSede) {
    Estado.sede = nuevaSede;
    const sesionInfo = localStorage.getItem('turnero_session');
    if (sesionInfo) {
      const parsed = JSON.parse(sesionInfo);
      parsed.sede = nuevaSede;
      localStorage.setItem('turnero_session', JSON.stringify(parsed));
    }

    // Obtener el inicio de brigada de esta nueva sede
    await this.obtenerInicioBrigada();
    this._actualizarInfoBrigada();

    // Si la vista actual es Dashboard, refrescarla
    const vistaDash = document.getElementById('view-dashboard');
    if (vistaDash && vistaDash.classList.contains('active')) {
      this.generarDashboard();
    }

    // Actualizar nombre de sede en el encabezado
    this.actualizarNombresSedesUI();

    // Refrescar la lista de usuarios para mostrar solo los de la sede actual
    this.adminCargarUsuarios();

    const nombreMostrar = this.obtenerNombreSede(nuevaSede);
    this.toast('Sede activa: ' + nombreMostrar, 'info');
  },

  async adminCrearUsuario() {
    const username = (document.getElementById('adminNewUser').value || '').trim();
    const pass = (document.getElementById('adminNewPass').value || '').trim();
    const role = document.getElementById('adminNewRole').value;
    const area = (document.getElementById('adminNewArea').value || '').trim();
    const sede = (document.getElementById('adminNewSede').value || Estado.sedes[0]?.codigo || 'Sede A');

    if (!username || !pass) {
      this.toast('Por favor completa usuario y contraseña', 'error');
      return;
    }
    if (role === 'doctor' && !area) {
      this.toast('El doctor debe tener un área especificada', 'error');
      return;
    }

    try {
      const { data, error } = await sb.rpc('admin_crear_usuario', {
        p_admin_user: Estado.userName,
        p_admin_pass: Estado.adminPass,
        p_new_username: username,
        p_new_password: pass,
        p_new_role: role,
        p_new_area: role === 'doctor' ? area : null
      });

      if (error) throw error;
      if (!data.success) throw new Error(data.message);

      // Guardar la sede designada (y verificar que realmente se guardó)
      const { data: upd, error: updErr } = await sb.from('usuarios')
        .update({ sede: sede }).eq('username', username).select('username,sede');
      if (updErr) throw updErr;
      if (!upd || upd.length === 0 || upd[0].sede !== sede) {
        throw new Error('El usuario se creó pero no se pudo asignar la sede. Revisa los permisos de la tabla usuarios.');
      }

      this.toast(`Usuario @${username} creado y asignado a ${this.obtenerNombreSede(sede)}`, 'success');
      document.getElementById('adminNewUser').value = '';
      document.getElementById('adminNewPass').value = '';
      if (role === 'doctor') document.getElementById('adminNewArea').value = '';

      this.adminCargarUsuarios();
    } catch (e) {
      console.error(e);
      this.toast('Error: ' + e.message, 'error');
    }
  },

  async adminEliminarUsuario(id, username) {
    if (!confirm(`¿Estás seguro de que deseas ELIMINAR el usuario @${username}?`)) return;

    try {
      const { data, error } = await sb.rpc('admin_eliminar_usuario', {
        p_admin_user: Estado.userName,
        p_admin_pass: Estado.adminPass,
        p_target_id: id
      });

      if (error) throw error;
      if (!data.success) throw new Error(data.message);

      this.toast(`Usuario @${username} eliminado`, 'success');
      this.adminCargarUsuarios();
    } catch (e) {
      console.error(e);
      this.toast('Error al eliminar: ' + e.message, 'error');
    }
  },

  // ============================================================
  // GESTIÓN DE ÁREAS / ESPECIALIDADES (ADMIN)
  // ============================================================
  cerrarModalNuevaArea() {
    const modal = document.getElementById('modalNuevaArea');
    if (modal) modal.remove();
    this._confirmDeleteAreaId = null;
    if (this._onModalAreaKeydown) {
      document.removeEventListener('keydown', this._onModalAreaKeydown);
      this._onModalAreaKeydown = null;
    }
  },

  async abrirModalNuevaArea() {
    this.cerrarModalNuevaArea();

    if (Estado.online && sb) {
      await this.cargarAreas();
    }

    const modal = document.createElement('div');
    modal.id = 'modalNuevaArea';
    modal.className = 'modal-datos-backdrop';
    modal.innerHTML = `
      <div class="modal-datos-box modal-areas-box" role="dialog" aria-modal="true" aria-labelledby="modalAreasTitle">
        <div class="modal-datos-header">
          <div>
            <div class="modal-datos-eyebrow">Gestión de Especialidades</div>
            <h3 id="modalAreasTitle" class="modal-datos-title">Administrar Áreas y Especialidades</h3>
            <p class="modal-datos-subtitle">Crea nuevas especialidades o elimina las que no necesites. Se actualiza en Recepción, Doctores y Reportes.</p>
          </div>
          <button type="button" class="modal-datos-close" onclick="app.cerrarModalNuevaArea()" aria-label="Cerrar">
            <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div class="modal-areas-body">
          <form id="formNuevaArea" novalidate>
            <div class="form-group">
              <label for="inputNuevaArea">Nueva área o especialidad</label>
              <div class="modal-areas-input-row">
                <input type="text" id="inputNuevaArea" placeholder="Ej: Cardiología, Dermatología, Laboratorio..." autocomplete="off">
                <button type="submit" id="btnCrearArea" class="btn-action modal-areas-add-btn">
                  <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M5 12h14"></path>
                    <path d="M12 5v14"></path>
                  </svg>Crear Área
                </button>
              </div>
            </div>
          </form>

          <div>
            <div class="modal-areas-list-head">
              <span class="modal-areas-list-label">Especialidades activas</span>
              <span id="modalAreasCount" class="modal-areas-count">0</span>
            </div>
            <ul id="modalAreasList" class="modal-areas-list"></ul>
            <div id="modalAreasNote" class="modal-areas-note" style="display: none;"></div>
          </div>
        </div>
        <div class="modal-datos-footer">
          <button type="button" class="btn-action btn-outline" onclick="app.cerrarModalNuevaArea()">Cerrar</button>
        </div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.cerrarModalNuevaArea();
    });

    this._onModalAreaKeydown = (e) => {
      if (e.key === 'Escape') this.cerrarModalNuevaArea();
    };
    document.addEventListener('keydown', this._onModalAreaKeydown);

    document.body.appendChild(modal);

    const form = document.getElementById('formNuevaArea');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.adminCrearArea();
      });
    }

    this._renderModalAreasList();

    setTimeout(() => {
      const inp = document.getElementById('inputNuevaArea');
      if (inp) inp.focus();
    }, 50);
  },

  _renderModalAreasList() {
    const listEl = document.getElementById('modalAreasList');
    const countEl = document.getElementById('modalAreasCount');
    const noteEl = document.getElementById('modalAreasNote');
    if (!listEl) return;

    const escHtml = (val) => String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    const desdeBD = Boolean(Estado.areasDesdeBD);
    const items = desdeBD
      ? Estado.areasRegistros
      : (Estado.areas || AREAS_ESTATICAS).map((nombre) => ({ id: null, nombre }));

    if (countEl) countEl.textContent = String(items.length);

    if (noteEl) {
      if (!desdeBD) {
        noteEl.style.display = 'block';
        noteEl.textContent = 'Mostrando áreas por defecto. Ejecuta el script SQL de la tabla "areas" en Supabase para crear o eliminar especialidades.';
      } else {
        noteEl.style.display = 'none';
      }
    }

    if (items.length === 0) {
      listEl.innerHTML = '<li class="modal-areas-empty">No hay especialidades registradas. Agrega una nueva arriba.</li>';
      return;
    }

    listEl.innerHTML = items.map((item, idx) => {
      const confirmando = desdeBD && item.id !== null && this._confirmDeleteAreaId === item.id;
      let accionesHTML = '';
      if (desdeBD && item.id !== null) {
        if (confirmando) {
          accionesHTML = `
            <div class="modal-areas-confirm-row">
              <span class="modal-areas-confirm-text">¿Eliminar?</span>
              <button type="button" class="modal-areas-confirm-yes" data-area-confirm="${idx}">Sí</button>
              <button type="button" class="modal-areas-confirm-no" data-area-cancel="1">No</button>
            </div>
          `;
        } else {
          accionesHTML = `
            <button type="button" class="modal-areas-del-btn" data-area-ask="${idx}" title="Eliminar especialidad">
              <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                <path d="M10 11v6"></path>
                <path d="M14 11v6"></path>
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
              </svg>Eliminar
            </button>
          `;
        }
      }

      return `
        <li class="modal-areas-item">
          <span class="modal-areas-name">${escHtml(item.nombre)}</span>
          ${accionesHTML}
        </li>
      `;
    }).join('');

    if (desdeBD) {
      listEl.querySelectorAll('[data-area-ask]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-area-ask'));
          const reg = Estado.areasRegistros[idx];
          if (reg) {
            this._confirmDeleteAreaId = reg.id;
            this._renderModalAreasList();
          }
        });
      });

      listEl.querySelectorAll('[data-area-cancel]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._confirmDeleteAreaId = null;
          this._renderModalAreasList();
        });
      });

      listEl.querySelectorAll('[data-area-confirm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-area-confirm'));
          const reg = Estado.areasRegistros[idx];
          if (reg) {
            btn.disabled = true;
            btn.textContent = '...';
            this.adminEliminarArea(reg.id, reg.nombre);
          }
        });
      });
    }
  },

  async adminCrearArea() {
    const inp = document.getElementById('inputNuevaArea');
    const nombre = (inp ? inp.value : '').trim().replace(/\s+/g, ' ');

    if (nombre.length < 2) {
      this.toast('Ingresa un nombre válido para el área', 'error');
      if (inp) inp.focus();
      return;
    }

    if (!Estado.online || !sb) {
      this.toast('Sin conexión con la base de datos', 'error');
      return;
    }

    const existe = (Estado.areas || []).some(a => a.trim().toLowerCase() === nombre.toLowerCase());
    if (existe) {
      this.toast(`El área "${nombre}" ya existe`, 'error');
      if (inp) inp.focus();
      return;
    }

    const btn = document.getElementById('btnCrearArea');
    const btnOriginal = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Creando...';
    }

    try {
      const maxOrden = (Estado.areasRegistros || []).reduce((max, r) => Math.max(max, Number(r.orden) || 0), 0);
      const { data, error } = await sb.from('areas')
        .insert([{ nombre, activo: true, orden: maxOrden + 1 }])
        .select('id, nombre, orden')
        .single();

      if (error) {
        if (error.code === '23505') {
          throw new Error(`Ya existe un área llamada "${nombre}"`);
        }
        if (error.code === '42P01' || error.code === 'PGRST205' || (error.message && /does not exist|schema cache/i.test(error.message))) {
          throw new Error('La tabla "areas" aún no existe en Supabase. Ejecuta primero el script SQL.');
        }
        throw error;
      }

      if (inp) inp.value = '';
      await this.cargarAreas(data ? data.nombre : nombre);
      this._renderModalAreasList();
      this.toast(`Área "${nombre}" creada correctamente`, 'success');
      if (inp) inp.focus();
    } catch (e) {
      console.error('Error creando área:', e);
      this.toast('Error al crear área: ' + e.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = btnOriginal;
      }
    }
  },

  async adminEliminarArea(id, nombre) {
    if (!Estado.online || !sb) return;

    try {
      const { data: deleted, error } = await sb.from('areas')
        .delete()
        .eq('id', id)
        .select('id');
      if (error) throw error;
      if (!deleted || deleted.length === 0) {
        throw new Error('No se pudo eliminar en Supabase (verifica las políticas RLS de DELETE en la tabla "areas").');
      }

      this._confirmDeleteAreaId = null;
      await this.cargarAreas();
      this._renderModalAreasList();
      this.toast(`Especialidad "${nombre}" eliminada`, 'success');
    } catch (e) {
      console.error('Error eliminando área:', e);
      this._confirmDeleteAreaId = null;
      this._renderModalAreasList();
      this.toast('Error al eliminar área: ' + e.message, 'error');
    }
  },

  // ============================================================
  // NUEVA BRIGADA — Resetea la vista del sistema sin borrar datos
  // ============================================================
  cerrarModalNuevaBrigada() {
    const modal = document.getElementById('modalNuevaBrigada');
    if (modal) modal.remove();
    if (this._onModalBrigadaKeydown) {
      document.removeEventListener('keydown', this._onModalBrigadaKeydown);
      this._onModalBrigadaKeydown = null;
    }
  },

  iniciarNuevaBrigada() {
    this.cerrarModalNuevaBrigada();

    const modal = document.createElement('div');
    modal.id = 'modalNuevaBrigada';
    modal.className = 'modal-datos-backdrop';
    modal.innerHTML = `
      <div class="modal-datos-box modal-brigada-box" role="dialog" aria-modal="true" aria-labelledby="modalBrigadaTitle">
        <div class="modal-datos-header">
          <div>
            <div class="modal-datos-eyebrow">Administración de Brigada</div>
            <h3 id="modalBrigadaTitle" class="modal-datos-title">Iniciar Nueva Brigada</h3>
            <p class="modal-datos-subtitle">Reinicie la jornada y la numeración de turnos de la sede activa.</p>
          </div>
          <button type="button" class="modal-datos-close" onclick="app.cerrarModalNuevaBrigada()" aria-label="Cerrar">
            <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <form id="formNuevaBrigada" novalidate>
          <div class="modal-brigada-body">
            <div class="modal-brigada-notice">
              <p>Esta acción <strong>ocultará</strong> los pacientes registrados en la jornada actual y reiniciará los turnos desde 1.</p>
              <p>La información <strong>no se elimina</strong>: permanece guardada en el historial y en la Historia Clínica, y al ingresar una cédula ya registrada los datos se recuperarán automáticamente.</p>
            </div>
            <div class="form-group">
              <label for="confirmNuevaBrigada">Confirmación requerida</label>
              <div class="modal-brigada-hint">Escriba <span class="modal-brigada-code">NUEVA BRIGADA</span> para continuar:</div>
              <input id="confirmNuevaBrigada" type="text" placeholder="NUEVA BRIGADA" autocomplete="off" spellcheck="false">
            </div>
          </div>
          <div class="modal-datos-footer">
            <button type="button" class="btn-action btn-outline" onclick="app.cerrarModalNuevaBrigada()">Cancelar</button>
            <button type="submit" id="btnConfirmarNuevaBrigada" class="btn-action modal-brigada-confirm">Iniciar Nueva Brigada</button>
          </div>
        </form>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.cerrarModalNuevaBrigada();
    });

    this._onModalBrigadaKeydown = (e) => {
      if (e.key === 'Escape') this.cerrarModalNuevaBrigada();
    };
    document.addEventListener('keydown', this._onModalBrigadaKeydown);

    document.body.appendChild(modal);

    const form = document.getElementById('formNuevaBrigada');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this._confirmarNuevaBrigada();
      });
    }

    setTimeout(() => {
      const inp = document.getElementById('confirmNuevaBrigada');
      if (inp) inp.focus();
    }, 50);
  },

  async _confirmarNuevaBrigada() {
    const inp = document.getElementById('confirmNuevaBrigada');
    const val = (inp?.value || '').trim().toUpperCase();
    if (val !== 'NUEVA BRIGADA') {
      if (inp) {
        inp.classList.add('is-invalid');
        inp.style.animation = 'shake .4s ease';
        setTimeout(() => {
          inp.style.animation = '';
          inp.classList.remove('is-invalid');
        }, 500);
        inp.focus();
      }
      this.toast('Debes escribir exactamente: NUEVA BRIGADA', 'error');
      return;
    }

    const btn = document.getElementById('btnConfirmarNuevaBrigada');
    const txtOriginal = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Iniciando...';
    }

    try {
      // Insertar registro fantasma directamente (sin monkey patch) para marcar inicio de brigada
      const insertResp = await window.__originalFetch(
        SUPABASE_URL + '/rest/v1/pacientes_espera',
        {
          method: 'POST',
          headers: {
            'apikey': SUPABASE_KEY,
            'Authorization': 'Bearer ' + SUPABASE_KEY,
            'Content-Type': 'application/json',
            'Prefer': 'return=representation'
          },
          body: JSON.stringify({
            nombre: '[SISTEMA_NUEVA_BRIGADA_' + Estado.sede + ']',
            estado: 'atendido',
            creado_por: Estado.userName,
            sede: Estado.sede
          })
        }
      );
      const insertData = await insertResp.json();
      if (!insertResp.ok) throw new Error(JSON.stringify(insertData));

      const created_at = Array.isArray(insertData) ? insertData[0].created_at : insertData.created_at;

      Estado.brigadaDesde = created_at;
      localStorage.setItem('brigada_activa_desde_' + Estado.sede, created_at);

      // Cerrar modal
      this.cerrarModalNuevaBrigada();

      // Actualizar la UI
      this._actualizarInfoBrigada();
      this.adminCargarUsuarios();

      // Notificación de éxito
      this.toast('¡Nueva brigada iniciada! Turnos empezarán desde 1.', 'success');
      setTimeout(() => this.toast('Los datos anteriores están guardados en Historia Clínica.', 'success'), 1500);
    } catch (e) {
      if (btn) {
        btn.disabled = false;
        btn.textContent = txtOriginal;
      }
      console.error(e);
      this.toast('Error al iniciar la nueva brigada: ' + e.message, 'error');
    }
  },

  _actualizarInfoBrigada() {
    const el = document.getElementById('brigadaInfoLabel');
    if (!el || !Estado.brigadaDesde) return;

    // Si la fecha es la por defecto (año 2000 en UTC), la ocultamos de la interfaz
    if (Estado.brigadaDesde.startsWith('2000-01-01')) {
      el.style.display = 'none';
    } else {
      el.style.display = 'block';
      const fecha = new Date(Estado.brigadaDesde);
      const fechaStr = fecha.toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' });
      el.innerHTML = `<span style="display:inline-flex; align-items:center; gap:0.5rem; color: var(--success); font-weight: 500;"><span class="status-dot"></span>Brigada activa desde: <strong>${fechaStr}</strong></span>`;
    }
  },

  // ---- DASHBOARD (ANALYTICS) ----
  abrirDashboard() {
    this.activarTab('Dashboard');
    this.mostrarVista('dashboard');
    this.generarDashboard();
  },

  async generarDashboard() {
    if (!Estado.online || !sb) return;
    try {
      await this.obtenerInicioBrigada();

      let allData = [];
      let fromRow = 0;
      const step = 1000;
      let hasMore = true;

      while (hasMore) {
        const { data, error } = await sb.from('pacientes_espera')
          .select('*')
          .eq('sede', Estado.sede)
          .not('nombre', 'ilike', '[SISTEMA_NUEVA_BRIGADA%')
          .gte('created_at', Estado.brigadaDesde || '2000-01-01T00:00:00.000Z')
          .range(fromRow, fromRow + step - 1);

        if (error) throw error;

        if (data && data.length > 0) {
          allData = allData.concat(data);
          fromRow += step;
          if (data.length < step) hasMore = false;
        } else {
          hasMore = false;
        }
      }

      const data = allData.filter(d => !String(d.nombre || '').startsWith('[SISTEMA_NUEVA_BRIGADA'));

      const total = data.length;
      const atendidos = data.filter(d => d.estado === 'atendido').length;
      const enEspera = data.filter(d => d.estado === 'en_espera' || d.estado === 'pendiente').length;
      const enConsulta = data.filter(d => d.estado === 'en_consulta').length;

      document.getElementById('dashTotalPacientes').innerText = total;
      document.getElementById('dashTotalAtendidos').innerText = atendidos;
      document.getElementById('dashTotalEspera').innerText = enEspera;

      // Agrupar por áreas
      const areasCount = {};
      data.forEach(d => {
        const area = d.especialidad || 'Desconocido';
        areasCount[area] = (areasCount[area] || 0) + 1;
      });

      this._renderChartAreas(Object.keys(areasCount), Object.values(areasCount));

      // Agrupar por estados
      const estadosCount = { 'Atendido': atendidos, 'En Espera/Pendiente': enEspera, 'En Consulta': enConsulta };
      this._renderChartEstados(Object.keys(estadosCount), Object.values(estadosCount));

    } catch (e) {
      console.error(e);
      this.toast('Error cargando estadísticas', 'error');
    }
  },

  _renderChartAreas(labels, data) {
    const ctx = document.getElementById('chartAreas');
    if (!ctx) return;
    if (window.chartAreasInstance) window.chartAreasInstance.destroy();

    window.chartAreasInstance = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: labels,
        datasets: [{
          data: data,
          backgroundColor: ['#38bdf8', '#34d399', '#f472b6', '#fbbf24', '#a78bfa', '#94a3b8'],
          borderWidth: 0
        }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: '#94a3b8' } } } }
    });
  },

  _renderChartEstados(labels, data) {
    const ctx = document.getElementById('chartEstados');
    if (!ctx) return;
    if (window.chartEstadosInstance) window.chartEstadosInstance.destroy();

    window.chartEstadosInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [{
          label: 'Cantidad',
          data: data,
          backgroundColor: ['#10b981', '#f59e0b', '#3b82f6'],
          borderRadius: 6
        }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, suggestedMax: 5, ticks: { stepSize: 1, precision: 0, color: '#94a3b8' } }, x: { ticks: { color: '#94a3b8' } } } }
    });
  },

  // ============================================================
  // ESTADO DE TURNOS POR ESPECIALIDAD
  // ============================================================
  abrirEstadoTurnos() {
    this.activarTab('EstadoTurnos');
    this.mostrarVista('estadoTurnos');
    this.cargarEstadoTurnos();

    if (Estado.estadoTurnosInterval) clearInterval(Estado.estadoTurnosInterval);
    Estado.estadoTurnosInterval = setInterval(() => {
      const vista = document.getElementById('view-estadoTurnos');
      if (vista && vista.classList.contains('active')) {
        this.cargarEstadoTurnos(true);
      } else {
        clearInterval(Estado.estadoTurnosInterval);
      }
    }, 5000);
  },

  async cargarEstadoTurnos(silent = false) {
    const grid = document.getElementById('gridEstadoTurnos');
    if (!grid) return;
    if (!silent) grid.innerHTML = '<div style="color:var(--text-muted); text-align:center; width:100%;">Cargando estado...</div>';

    if (!Estado.online || !sb) return;

    try {
      await this.obtenerInicioBrigada();
      const { data, error } = await sb.from('pacientes_espera')
        .select('nombre, especialidad, estado, numero_turno_area, atendido_por, signos_vitales')
        .eq('sede', Estado.sede)
        .not('nombre', 'ilike', '[SISTEMA_NUEVA_BRIGADA%')
        .gte('created_at', Estado.brigadaDesde)
        .order('numero_turno_area', { ascending: false });

      if (error) throw error;

      const areas = {};
      const signosVitalesActivos = []; // pacientes actualmente en en_triaje
      const candidatosUltimoTriaje = []; // todos los que ya pasaron por signos
      let signosEnEspera = 0;
      let ultimoTriaje = null; // último que pasó por signos vitales (en_consulta o atendido)

      data.forEach(p => {
        if (!p.especialidad) return;

        if (!areas[p.especialidad]) {
          areas[p.especialidad] = { atendiendo: null, enEspera: 0, total: 0, paciente: null };
        }

        areas[p.especialidad].total++;

        // Contar en espera para signos: solo los que aún no han pasado (sin signos vitales guardados)
        if (p.estado === 'en_espera') {
          areas[p.especialidad].enEspera++;
          signosEnEspera++;
        }
        if (p.estado === 'pendiente') {
          // pendiente con signos_vitales guardados = ya pasó por signos, a esperar doctor
          // pendiente sin signos_vitales = aún no pasó por signos
          const tieneSV = p.signos_vitales && p.signos_vitales !== '{}';
          if (!tieneSV) {
            areas[p.especialidad].enEspera++;
            signosEnEspera++;
          }
        }

        if (p.estado === 'en_triaje') {
          // Están actualmente en Signos Vitales
          signosVitalesActivos.push({
            turno: p.numero_turno_area
              ? `${(p.especialidad || '').substring(0, 3).toUpperCase()}-${p.numero_turno_area}`
              : '—',
            nombre: p.nombre || 'Desconocido',
            especialidad: p.especialidad
          });
        }

        // Recolectar candidatos a "último triajado" (para elegir por triaje_at más tarde)
        const yaTriajado = (
          (p.estado === 'pendiente' && p.signos_vitales && p.signos_vitales !== '{}') ||
          p.estado === 'en_consulta' ||
          p.estado === 'atendido' ||
          p.estado === 'cancelado'
        );
        if (yaTriajado) {
          let triaje_at = '';
          try {
            const svObj = JSON.parse(p.signos_vitales || '{}');
            triaje_at = svObj.triaje_at || '';
          } catch (e) { }
          candidatosUltimoTriaje.push({
            turno: p.numero_turno_area
              ? `${(p.especialidad || '').substring(0, 3).toUpperCase()}-${p.numero_turno_area}`
              : '—',
            nombre: p.nombre || 'Desconocido',
            especialidad: p.especialidad,
            triaje_at
          });
        }

        // El último en consulta, atendido o cancelado es el turno más reciente de la especialidad
        if ((p.estado === 'en_consulta' || p.estado === 'atendido' || p.estado === 'cancelado') && !areas[p.especialidad].atendiendo) {
          areas[p.especialidad].atendiendo = p.numero_turno_area
            ? `${(p.especialidad || '').substring(0, 3).toUpperCase()}-${p.numero_turno_area}`
            : 'S/N';
          areas[p.especialidad].doctor = p.atendido_por || 'N/A';
          areas[p.especialidad].paciente = p.nombre || 'Desconocido';
        }
      });

      // Elegir el último triajado por timestamp de triaje (más reciente)
      if (candidatosUltimoTriaje.length > 0) {
        candidatosUltimoTriaje.sort((a, b) => b.triaje_at.localeCompare(a.triaje_at));
        ultimoTriaje = candidatosUltimoTriaje[0];
      }

      let html = '';

      // ── Tarjeta SIGNOS VITALES siempre visible si hay datos ──────────
      if (Object.keys(areas).length > 0) {
        let listaPacientes;
        if (signosVitalesActivos.length > 0) {
          // Hay pacientes activos en triaje ahora mismo
          listaPacientes = signosVitalesActivos.map(sv => `
              <div style="display:flex; justify-content:space-between; align-items:center; padding: 0.4rem 0; border-bottom: 1px solid var(--border);">
                <span style="font-weight:700; color: var(--success); font-size: 1rem; min-width:60px;">${sv.turno}</span>
                <span style="font-weight:600; color: var(--text-dark); font-size:0.9rem; flex:1; margin:0 0.5rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sv.nombre}</span>
                <span style="font-size:0.75rem; color: var(--text-muted); white-space:nowrap;">${sv.especialidad}</span>
              </div>`).join('');
        } else if (ultimoTriaje) {
          // No hay nadie activo, mostrar el último que pasó
          listaPacientes = `
            <div style="opacity:0.7;">
              <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.3rem;">Último atendido:</div>
              <div style="display:flex; justify-content:space-between; align-items:center; padding: 0.4rem 0;">
                <span style="font-weight:700; color: #94a3b8; font-size: 1rem; min-width:60px;">${ultimoTriaje.turno}</span>
                <span style="font-weight:600; color: var(--text-dark); font-size:0.9rem; flex:1; margin:0 0.5rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${ultimoTriaje.nombre}</span>
                <span style="font-size:0.75rem; color: var(--text-muted); white-space:nowrap;">${ultimoTriaje.especialidad}</span>
              </div>
            </div>`;
        } else {
          listaPacientes = `<div style="color:var(--text-muted); font-size:0.9rem; text-align:center; padding: 0.5rem 0;">Sin pacientes en este momento</div>`;
        }

        html += `
          <div style="background: var(--surface-solid); border-radius: var(--radius-md); padding: 1.5rem; border: 2px solid rgba(14,165,233,0.4); box-shadow: 0 4px 15px rgba(14,165,233,0.1); grid-column: 1 / -1;">
            <h3 style="margin-top:0; color:#0ea5e9; font-size:1.2rem; margin-bottom:0.3rem;">Signos Vitales — Enfermería</h3>
            <p style="font-size:0.8rem; color:var(--text-muted); margin:0 0 1rem;">Pacientes que están siendo atendidos en este momento</p>
            <div style="min-height: 2rem;">${listaPacientes}</div>
            <div style="margin-top:1rem; font-size:0.9rem;">Pacientes aún en sala de espera: <strong style="color:#f59e0b;">${signosEnEspera}</strong>
            </div>
          </div>
        `;
      }

      if (Object.keys(areas).length === 0) {
        html = '<div style="color:var(--text-muted); text-align:center; width:100%;">No hay registros de turnos en esta brigada.</div>';
      } else {
        Object.keys(areas).sort().forEach(esp => {
          const a = areas[esp];
          html += `
            <div style="background: var(--surface-solid); border-radius: var(--radius-md); padding: 1.5rem; border: 1px solid var(--border); box-shadow: 0 4px 6px rgba(0,0,0,0.02); display: flex; flex-direction: column;">
              <h3 style="margin-top:0; color: var(--primary); font-size: 1.2rem; margin-bottom: 1rem; border-bottom: 2px solid rgba(14,165,233,0.1); padding-bottom: 0.5rem;">${esp}</h3>
              <div style="margin-bottom: 0.8rem; flex-grow: 1;">
                <span style="font-size: 0.85rem; color: var(--text-muted); text-transform: uppercase;">Atendiendo Turno:</span><br>
                <strong style="font-size: 1.8rem; color: ${a.atendiendo ? 'var(--success)' : 'var(--text-muted)'};">${a.atendiendo ? a.atendiendo : '--'}</strong>
                ${a.paciente ? `<div style="font-size: 0.95rem; font-weight: bold; color: var(--text-dark); margin-top: 0.2rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${a.paciente}</div>` : ''}
              </div>
              <div style="font-size: 0.9rem; margin-bottom: 0.3rem;">Dr/a: <strong style="color: var(--text-dark);">${a.doctor || 'N/A'}</strong>
              </div>
              <div style="font-size: 0.9rem;">En espera: <strong style="color: #f59e0b;">${a.enEspera}</strong>
              </div>
            </div>
          `;
        });
      }

      grid.innerHTML = html;
    } catch (e) {
      grid.innerHTML = `<div style="color:red; text-align:center; width:100%;">Error: ${e.message}</div>`;
    }
  },

  // ---- TOAST ----
  // ============================================================
  // HISTORIA CLÍNICA
  // ============================================================
  abrirHistoriaClinica() {
    this.activarTab('Historia');
    this.mostrarVista('historiaClinica');
    document.getElementById('historiaClinicaResults').style.display = 'none';
    document.getElementById('historiaClinicaEmpty').style.display = 'block';
    document.getElementById('historiaClinicaLoading').style.display = 'none';
    const input = document.getElementById('inputBuscarHistoria');
    if (input) { input.value = ''; input.focus(); }
  },

  async buscarHistoriaClinica() {
    const query = (document.getElementById('inputBuscarHistoria').value || '').trim();
    if (!query) {
      this.toast('Ingresa una cédula o nombre para buscar', 'error');
      return;
    }
    if (!Estado.online || !sb) {
      this.toast('Sin conexión a la base de datos', 'error');
      return;
    }

    document.getElementById('historiaClinicaEmpty').style.display = 'none';
    document.getElementById('historiaClinicaResults').style.display = 'none';
    document.getElementById('historiaClinicaLoading').style.display = 'block';

    try {
      const fetchFn = window.__originalFetch || window.fetch;

      // Intentar buscar por cédula
      let resp = await fetchFn(
        SUPABASE_URL + '/rest/v1/pacientes_espera?select=*&cedula=eq.' + encodeURIComponent(query) + '&order=created_at.desc',
        { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
      );
      let data = await resp.json();
      if (!resp.ok) throw new Error(data.message || 'Error en búsqueda por cédula');

      // Si no hay resultado por cédula, buscar por nombre
      if (!data || data.length === 0) {
        resp = await fetchFn(
          SUPABASE_URL + '/rest/v1/pacientes_espera?select=*&nombre=ilike.*' + encodeURIComponent(query) + '*&order=created_at.desc&limit=50',
          { headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Accept': 'application/json' } }
        );
        data = await resp.json();
        if (!resp.ok) throw new Error(data.message || 'Error en búsqueda por nombre');
      }

      document.getElementById('historiaClinicaLoading').style.display = 'none';
      const registrosLimpios = (data || []).filter(r => !String(r.nombre || '').startsWith('[SISTEMA_NUEVA_BRIGADA'));
      this.renderizarHistoriaClinica(registrosLimpios, query);

    } catch (e) {
      Estado.sede = backupSede;
      console.error(e);
      document.getElementById('historiaClinicaLoading').style.display = 'none';
      document.getElementById('historiaClinicaEmpty').style.display = 'block';
      this.toast('Error en la búsqueda: ' + e.message, 'error');
    }
  },

  renderizarHistoriaClinica(registros, query) {
    const container = document.getElementById('historiaClinicaResults');
    if (!registros || registros.length === 0) {
      document.getElementById('historiaClinicaEmpty').querySelector('.state-empty-text').innerText =
        `No se encontraron registros para "${query}"`;
      document.getElementById('historiaClinicaEmpty').style.display = 'block';
      return;
    }

    // Agrupar por paciente (cédula o nombre)
    const pacientes = {};
    registros.forEach(r => {
      const key = r.cedula || r.nombre;
      if (!pacientes[key]) {
        pacientes[key] = { nombre: r.nombre, cedula: r.cedula, celular: r.celular, direccion: r.direccion, visitas: [] };
      }
      // Mantener el nombre más limpio (sin prefijos)
      if (!r.nombre.startsWith('[')) pacientes[key].nombre = r.nombre;
      if (r.celular) pacientes[key].celular = r.celular;
      if (r.direccion) pacientes[key].direccion = r.direccion;
      pacientes[key].visitas.push(r);
    });

    let html = '';
    Object.values(pacientes).forEach(pac => {
      const totalVisitas = pac.visitas.length;
      const ultimaVisita = pac.visitas[0];
      const sv = (() => { try { return JSON.parse(ultimaVisita.signos_vitales || '{}'); } catch (e) { return {}; } })();

      html += `
        <div style="border: 1px solid var(--border); border-top: 2px solid var(--text-dark); border-radius: 2px; margin-bottom: 1.75rem; background: var(--surface-solid); overflow: hidden;">
          <!-- Cabecera del paciente -->
          <div style="background: var(--surface-solid); padding: 1.4rem 1.75rem; border-bottom: 1px solid var(--border);">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1.25rem;">
              <div>
                <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: var(--text-muted); margin-bottom: 0.3rem;">Expediente Clínico del Paciente</div>
                <h3 style="margin: 0 0 0.6rem; font-size: 1.25rem; font-weight: 700; color: var(--text-dark); letter-spacing: -0.015em;">${pac.nombre}</h3>
                <div style="display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; font-size: 0.82rem; color: var(--text-body);">
                  <span><span style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); margin-right: 0.35rem;">Cédula</span><strong>${pac.cedula || 'N/A'}</strong></span>
                  <span style="border-left: 1px solid var(--border); padding-left: 1.25rem;"><span style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); margin-right: 0.35rem;">Teléfono</span><strong>${pac.celular || 'N/A'}</strong></span>
                  <span style="border-left: 1px solid var(--border); padding-left: 1.25rem;"><span style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); margin-right: 0.35rem;">Dirección</span><strong>${pac.direccion || 'N/A'}</strong></span>
                </div>
              </div>
              <div style="display: flex; align-items: center; gap: 1rem;">
                <div style="text-align: right; padding: 0.5rem 1rem; background: var(--bg); border: 1px solid var(--border); border-radius: 2px;">
                  <div style="font-size: 1.35rem; font-weight: 700; color: var(--text-dark); line-height: 1.1;">${totalVisitas}</div>
                  <div style="font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-muted); margin-top: 0.15rem;">Atenciones</div>
                </div>
                <button class="btn-action btn-outline" onclick="app.abrirModalActualizarDatos('${pac.cedula || ''}')">Actualizar Datos</button>
              </div>
            </div>
          </div>

          <!-- Última ficha -->
          ${sv.edad || sv.peso ? `
          <div style="background: var(--bg); padding: 1.15rem 1.75rem; border-bottom: 1px solid var(--border);">
            <h4 style="margin: 0 0 0.75rem; font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: var(--text-muted);">Última Ficha de Signos Vitales</h4>
            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(125px, 1fr)); gap: 0.65rem;">${sv.edad ? `<div style="background: var(--surface-solid); padding: 0.65rem 0.85rem; border: 1px solid var(--border); border-radius: 2px;"><div style="font-size: 0.65rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em;">Edad</div><div style="font-size: 1.05rem; font-weight: 700; color: var(--text-dark); margin-top: 0.15rem;">${sv.edad} años</div></div>` : ''}
              ${sv.peso ? `<div style="background: var(--surface-solid); padding: 0.65rem 0.85rem; border: 1px solid var(--border); border-radius: 2px;"><div style="font-size: 0.65rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em;">Peso</div><div style="font-size: 1.05rem; font-weight: 700; color: var(--text-dark); margin-top: 0.15rem;">${sv.peso} kg</div></div>` : ''}
              ${sv.estatura ? `<div style="background: var(--surface-solid); padding: 0.65rem 0.85rem; border: 1px solid var(--border); border-radius: 2px;"><div style="font-size: 0.65rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em;">Estatura</div><div style="font-size: 1.05rem; font-weight: 700; color: var(--text-dark); margin-top: 0.15rem;">${sv.estatura}</div></div>` : ''}
              ${sv.presion ? `<div style="background: var(--surface-solid); padding: 0.65rem 0.85rem; border: 1px solid var(--border); border-radius: 2px;"><div style="font-size: 0.65rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em;">Presión</div><div style="font-size: 1.05rem; font-weight: 700; color: var(--text-dark); margin-top: 0.15rem;">${sv.presion}</div></div>` : ''}
              ${sv.temperatura ? `<div style="background: var(--surface-solid); padding: 0.65rem 0.85rem; border: 1px solid var(--border); border-radius: 2px;"><div style="font-size: 0.65rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em;">Temperatura</div><div style="font-size: 1.05rem; font-weight: 700; color: var(--text-dark); margin-top: 0.15rem;">${sv.temperatura} °C</div></div>` : ''}
              ${sv.saturacion ? `<div style="background: var(--surface-solid); padding: 0.65rem 0.85rem; border: 1px solid var(--border); border-radius: 2px;"><div style="font-size: 0.65rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em;">SpO₂</div><div style="font-size: 1.05rem; font-weight: 700; color: var(--text-dark); margin-top: 0.15rem;">${sv.saturacion}%</div></div>` : ''}
            </div>
          </div>` : ''}

          <!-- Timeline de visitas -->
          <div style="padding: 1.4rem 1.75rem;">
            <h4 style="margin: 0 0 1.1rem; font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: var(--text-muted); padding-bottom: 0.5rem; border-bottom: 1px solid var(--border);">Línea de Tiempo de Atenciones</h4>
            <div style="position: relative; padding-left: 1.4rem; border-left: 1px solid var(--border);">${pac.visitas.map(v => {
        const svV = (() => { try { return JSON.parse(v.signos_vitales || '{}'); } catch (e) { return {}; } })();
        const fecha = v.created_at ? new Date(v.created_at).toLocaleString('es-EC') : 'Fecha desconocida';
        const nombreLimpio = v.nombre.startsWith('[') ? v.nombre.replace(/^\[.*?\]\s*/, '') : v.nombre;
        return `
                  <div style="margin-bottom: 1.25rem; padding-bottom: 1.25rem; border-bottom: 1px solid var(--border); position: relative;">
                    <div style="position: absolute; left: -1.68rem; top: 0.35rem; width: 8px; height: 8px; border-radius: 1px; background: ${v.estado === 'cancelado' ? 'var(--danger)' : 'var(--text-dark)'};"></div>
                    <div style="font-size: 0.74rem; color: var(--text-muted); margin-bottom: 0.3rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem;">
                      <span style="font-weight: 600;">${fecha} ${v.estado === 'cancelado' ? '<span style="color:var(--danger); font-weight:700; margin-left: 0.5rem; font-size: 0.68rem; letter-spacing: 0.05em;">[CANCELADO / AUSENTE]</span>' : ''}</span>
                      ${(v.estado === 'cancelado' && Estado.role === 'turnero') ? `<button class="btn-action btn-outline" style="padding: 0.25rem 0.65rem; font-size: 0.68rem;" onclick="app.reactivarTurnoAusente('${v.id}')">Dar Nuevo Turno</button>` : ''}
                    </div>
                    <div style="font-weight: 700; font-size: 0.9rem; color: var(--text-dark);">${v.especialidad || 'N/A'} ${v.numero_turno_area ? `· Turno ${(v.especialidad || '').substring(0, 3).toUpperCase()}-${v.numero_turno_area}` : ''}
                      <span style="font-weight: 400; color: var(--text-muted); font-size: 0.84rem;"> · Profesional: ${v.atendido_por || v.creado_por || 'N/A'}</span>
                    </div>
                    ${v.estado === 'cancelado' ? `<div style="margin-top: 0.5rem; font-size: 0.84rem; background: var(--danger-light); padding: 0.55rem 0.9rem; border: 1px solid #fecaca; border-left: 2px solid var(--danger); border-radius: 2px; color: var(--danger);"><strong>Dado de baja por:</strong> ${svV.cancelado_por || 'N/A'} — ${svV.motivo_cancelacion || 'Dado de baja'}</div>` : ''}
                    ${svV.diagnostico ? `<div style="margin-top: 0.5rem; font-size: 0.84rem; background: var(--bg); padding: 0.55rem 0.9rem; border: 1px solid var(--border); border-left: 2px solid var(--text-dark); border-radius: 2px;"><strong>Diagnóstico:</strong> ${svV.diagnostico}</div>` : ''}
                    ${svV.receta ? `<div style="margin-top: 0.4rem; font-size: 0.84rem; background: var(--success-light); padding: 0.55rem 0.9rem; border: 1px solid #bbf7d0; border-left: 2px solid var(--success); border-radius: 2px;"><strong>Prescripción:</strong> ${svV.receta}</div>` : ''}
                    ${svV.farmacia_entrega ? `<div style="margin-top: 0.35rem; font-size: 0.78rem; color: var(--text-muted);">Farmacia: <strong>${svV.farmacia_entrega}</strong>${svV.farmacia_notas ? ' — ' + svV.farmacia_notas : ''}</div>` : ''}
                  </div>`;
      }).join('')}
            </div>
          </div>
        </div>`;
    });

    container.innerHTML = html;
    container.style.display = 'block';
  },

  // ============================================================
  // PROTECCIÓN DE DATOS Y PRIVACIDAD
  // ============================================================
  cargarFirma(input, tipo) {
    if (input.files && input.files[0]) {
      const reader = new FileReader();
      reader.onload = function (e) {
        const preview = document.getElementById(`dp${tipo}FirmaPreview`);
        const btnRemove = document.getElementById(`dp${tipo}FirmaRemove`);
        preview.src = e.target.result;
        preview.style.display = 'block';
        btnRemove.style.display = 'inline-block';
      };
      reader.readAsDataURL(input.files[0]);
    }
  },

  eliminarFirma(tipo) {
    document.getElementById(`dp${tipo}FirmaFile`).value = '';
    const preview = document.getElementById(`dp${tipo}FirmaPreview`);
    const btnRemove = document.getElementById(`dp${tipo}FirmaRemove`);
    preview.src = '';
    preview.style.display = 'none';
    btnRemove.style.display = 'none';
  },

  async guardarConfiguracionDP() {
    if (!Estado.online || !sb) {
      this.toast('No hay conexión a la base de datos', 'error');
      return;
    }

    const config = {
      nombre_sede_a: document.getElementById('dpNombreSedeA') ? document.getElementById('dpNombreSedeA').value : (Estado.nombreSedeA || 'Sede A'),
      nombre_sede_b: document.getElementById('dpNombreSedeB') ? document.getElementById('dpNombreSedeB').value : (Estado.nombreSedeB || 'Sede B'),
      razon_social: document.getElementById('dpRazonSocial').value,
      ruc: document.getElementById('dpRuc').value,
      telefono: document.getElementById('dpTelefono').value,
      direccion: document.getElementById('dpDireccion').value,
      correo: document.getElementById('dpCorreo').value,
      juridico_nombre: document.getElementById('dpJuridicoNombre').value,
      juridico_id: document.getElementById('dpJuridicoId').value,
      juridico_correo: document.getElementById('dpJuridicoCorreo').value,
      juridico_firma: document.getElementById('dpJuridicoFirmaPreview').src || '',
      tecnico_nombre: document.getElementById('dpTecnicoNombre').value,
      tecnico_correo: document.getElementById('dpTecnicoCorreo').value,
      tecnico_firma: document.getElementById('dpTecnicoFirmaPreview').src || ''
    };

    try {
      // Obtener versión actual de la base de datos
      const { data: currentData } = await sb.from('configuracion_clinica').select('*').limit(1);
      let currentVersion = '1.0';
      let isUpdate = false;
      let idToUpdate = null;

      if (currentData && currentData.length > 0) {
        isUpdate = true;
        idToUpdate = currentData[0].id;
        currentVersion = currentData[0].version || '1.0';

        // Si hay algún cambio en los datos, incrementamos versión
        const oldConfig = currentData[0];
        let hasChanges = false;
        for (let key in config) {
          if (config[key] !== oldConfig[key]) hasChanges = true;
        }

        if (hasChanges) {
          let v = parseFloat(currentVersion);
          currentVersion = (v + 0.1).toFixed(1);
        }
      }

      config.version = currentVersion;
      config.updated_at = new Date().toISOString();
      localStorage.setItem('dp_version', currentVersion); // Backup local para vista rápida

      if (isUpdate) {
        const { error } = await sb.from('configuracion_clinica').update(config).eq('id', idToUpdate);
        if (error) throw error;
      } else {
        const { error } = await sb.from('configuracion_clinica').insert([config]);
        if (error) throw error;
      }

      Estado.nombreSedeA = (config.nombre_sede_a || 'Sede A').trim() || 'Sede A';
      Estado.nombreSedeB = (config.nombre_sede_b || 'Sede B').trim() || 'Sede B';
      this.actualizarNombresSedesUI();
      if (Estado.role === 'admin') this.adminCargarUsuarios();

      this.toast('Configuración guardada correctamente. Versión actual: ' + currentVersion, 'success');
    } catch (e) {
      console.error(e);
      this.toast('Error al guardar en Supabase: ' + e.message, 'error');
    }
  },

  async cargarConfiguracionDP() {
    if (!Estado.online || !sb) return;

    try {
      const { data, error } = await sb.from('configuracion_clinica').select('*').limit(1);
      if (error) throw error;

      if (data && data.length > 0) {
        const config = data[0];

        Estado.nombreSedeA = config.nombre_sede_a || 'Sede A';
        Estado.nombreSedeB = config.nombre_sede_b || 'Sede B';

        if (document.getElementById('dpNombreSedeA')) document.getElementById('dpNombreSedeA').value = Estado.nombreSedeA;
        if (document.getElementById('dpNombreSedeB')) document.getElementById('dpNombreSedeB').value = Estado.nombreSedeB;

        this.actualizarNombresSedesUI();

        document.getElementById('dpRazonSocial').value = config.razon_social || '';
        document.getElementById('dpRuc').value = config.ruc || '';
        document.getElementById('dpTelefono').value = config.telefono || '';
        document.getElementById('dpDireccion').value = config.direccion || '';
        document.getElementById('dpCorreo').value = config.correo || '';

        document.getElementById('dpJuridicoNombre').value = config.juridico_nombre || '';
        document.getElementById('dpJuridicoId').value = config.juridico_id || '';
        document.getElementById('dpJuridicoCorreo').value = config.juridico_correo || '';

        if (config.juridico_firma && config.juridico_firma.startsWith('data:image')) {
          document.getElementById('dpJuridicoFirmaPreview').src = config.juridico_firma;
          document.getElementById('dpJuridicoFirmaPreview').style.display = 'block';
          document.getElementById('dpJuridicoFirmaRemove').style.display = 'inline-block';
        }

        document.getElementById('dpTecnicoNombre').value = config.tecnico_nombre || '';
        document.getElementById('dpTecnicoCorreo').value = config.tecnico_correo || '';

        if (config.tecnico_firma && config.tecnico_firma.startsWith('data:image')) {
          document.getElementById('dpTecnicoFirmaPreview').src = config.tecnico_firma;
          document.getElementById('dpTecnicoFirmaPreview').style.display = 'block';
          document.getElementById('dpTecnicoFirmaRemove').style.display = 'inline-block';
        }

        if (config.version) {
          localStorage.setItem('dp_version', config.version);
        }
      }
    } catch (e) {
      console.error('Error cargando configuración:', e);
    }

    this.actualizarHistorialDP();
  },

  actualizarNombresSedesUI(selectedNewSede = null) {
    const escHtml = (val) => String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    const sedesLista = (Estado.sedes && Estado.sedes.length > 0)
      ? Estado.sedes
      : [
        { id: null, codigo: 'Sede A', nombre: Estado.nombreSedeA || 'Sede A' },
        { id: null, codigo: 'Sede B', nombre: Estado.nombreSedeB || 'Sede B' }
      ];

    const selects = ['loginSede', 'adminNewSede', 'adminSedeSelector'];
    selects.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const prevVal = el.value;
      el.innerHTML = sedesLista
        .map(s => `<option value="${escHtml(s.codigo)}">${escHtml(s.nombre)}</option>`)
        .join('');

      let target = prevVal;
      if (id === 'adminSedeSelector') target = Estado.sede;
      else if (id === 'adminNewSede' && selectedNewSede) target = selectedNewSede;

      if (target && sedesLista.some(s => s.codigo === target)) {
        el.value = target;
      } else if (sedesLista.length > 0) {
        el.value = sedesLista[0].codigo;
      }
    });

    const tagsEl = document.getElementById('dpSedesTags');
    if (tagsEl) {
      tagsEl.innerHTML = sedesLista
        .map(s => `<span class="dp-sede-pill">${escHtml(s.nombre)}</span>`)
        .join('');
    }

    if (Estado.role === 'admin') {
      const dn = document.getElementById('displayUserName');
      if (dn) {
        dn.innerText = 'Admin · ' + this.obtenerNombreSede(Estado.sede);
      }
    }

    const tvSedeDisplay = document.getElementById('tvSedeDisplay');
    if (tvSedeDisplay && Estado.sede) {
      tvSedeDisplay.innerText = this.obtenerNombreSede(Estado.sede);
    }

    const kioscoSedeDisplay = document.getElementById('kioscoSedeDisplay');
    if (kioscoSedeDisplay && Estado.sede) {
      kioscoSedeDisplay.innerText = this.obtenerNombreSede(Estado.sede);
    }
  },

  cerrarModalSedes() {
    const modal = document.getElementById('modalRenombrarSedes');
    if (modal) modal.remove();
    this._editSedeId = null;
    this._confirmDeleteSedeId = null;
    if (this._onModalSedesKeydown) {
      document.removeEventListener('keydown', this._onModalSedesKeydown);
      this._onModalSedesKeydown = null;
    }
  },

  async abrirModalRenombrarSedes() {
    this.cerrarModalSedes();

    if (Estado.online && sb) {
      await this.cargarSedes();
    }

    const modal = document.createElement('div');
    modal.id = 'modalRenombrarSedes';
    modal.className = 'modal-datos-backdrop';
    modal.innerHTML = `
      <div class="modal-datos-box modal-sedes-box" role="dialog" aria-modal="true" aria-labelledby="modalSedesTitle">
        <div class="modal-datos-header">
          <div>
            <div class="modal-datos-eyebrow">Administración de Sedes</div>
            <h3 id="modalSedesTitle" class="modal-datos-title">Gestionar Sedes</h3>
            <p class="modal-datos-subtitle">Crea nuevas sedes, renombra las existentes o elimina las que no necesites. Se actualiza en acceso, panel y TV.</p>
          </div>
          <button type="button" class="modal-datos-close" onclick="app.cerrarModalSedes()" aria-label="Cerrar">
            <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div class="modal-areas-body">
          <form id="formNuevaSede" novalidate>
            <div class="form-group">
              <label for="inputNuevaSede">Nueva sede</label>
              <div class="modal-areas-input-row">
                <input type="text" id="inputNuevaSede" placeholder="Ej: Sede Sur, Matriz Norte, Sucursal Otavalo..." autocomplete="off">
                <button type="submit" id="btnCrearSede" class="btn-action modal-areas-add-btn">
                  <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M5 12h14"></path>
                    <path d="M12 5v14"></path>
                  </svg>Crear Sede
                </button>
              </div>
            </div>
          </form>

          <div>
            <div class="modal-areas-list-head">
              <span class="modal-areas-list-label">Sedes activas</span>
              <span id="modalSedesCount" class="modal-areas-count">0</span>
            </div>
            <ul id="modalSedesList" class="modal-areas-list"></ul>
            <div id="modalSedesNote" class="modal-areas-note" style="display: none;"></div>
          </div>
        </div>
        <div class="modal-datos-footer">
          <button type="button" class="btn-action btn-outline" onclick="app.cerrarModalSedes()">Cerrar</button>
        </div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.cerrarModalSedes();
    });

    this._onModalSedesKeydown = (e) => {
      if (e.key === 'Escape') {
        if (this._editSedeId !== null || this._confirmDeleteSedeId !== null) {
          this._editSedeId = null;
          this._confirmDeleteSedeId = null;
          this._renderModalSedesList();
        } else {
          this.cerrarModalSedes();
        }
      }
    };
    document.addEventListener('keydown', this._onModalSedesKeydown);

    document.body.appendChild(modal);

    const form = document.getElementById('formNuevaSede');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.adminCrearSede();
      });
    }

    this._renderModalSedesList();

    setTimeout(() => {
      const inp = document.getElementById('inputNuevaSede');
      if (inp) inp.focus();
    }, 50);
  },

  _renderModalSedesList() {
    const listEl = document.getElementById('modalSedesList');
    const countEl = document.getElementById('modalSedesCount');
    const noteEl = document.getElementById('modalSedesNote');
    if (!listEl) return;

    const escHtml = (val) => String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    const desdeBD = Boolean(Estado.sedesDesdeBD);
    const items = Estado.sedes || [];

    if (countEl) countEl.textContent = String(items.length);

    if (noteEl) {
      if (!desdeBD) {
        noteEl.style.display = 'block';
        noteEl.textContent = 'Mostrando sedes por defecto. Ejecuta el script SQL de la tabla "sedes" en Supabase para crear, renombrar o eliminar sedes.';
      } else {
        noteEl.style.display = 'none';
      }
    }

    if (items.length === 0) {
      listEl.innerHTML = '<li class="modal-areas-empty">No hay sedes registradas. Agrega una nueva arriba.</li>';
      return;
    }

    const soloUnaSede = items.length <= 1;

    listEl.innerHTML = items.map((item, idx) => {
      if (desdeBD && item.id !== null && this._editSedeId === item.id) {
        return `
          <li class="modal-areas-item">
            <div class="modal-sedes-edit-row">
              <input type="text" class="modal-sedes-edit-input" id="editSedeInput_${idx}" value="${escHtml(item.nombre)}" autocomplete="off">
              <button type="button" class="modal-sedes-save-inline" data-sede-save="${idx}">Guardar</button>
              <button type="button" class="modal-areas-confirm-no" data-sede-cancel-edit="1">Cancelar</button>
            </div>
          </li>
        `;
      }

      const confirmando = desdeBD && item.id !== null && this._confirmDeleteSedeId === item.id;
      let accionesHTML = '';

      if (desdeBD && item.id !== null) {
        if (confirmando) {
          accionesHTML = `
            <div class="modal-areas-confirm-row">
              <span class="modal-areas-confirm-text">¿Eliminar?</span>
              <button type="button" class="modal-areas-confirm-yes" data-sede-confirm="${idx}">Sí</button>
              <button type="button" class="modal-areas-confirm-no" data-sede-cancel-del="1">No</button>
            </div>
          `;
        } else {
          accionesHTML = `
            <div class="modal-sedes-actions">
              <button type="button" class="modal-sedes-edit-btn" data-sede-edit="${idx}" title="Renombrar sede">
                <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path>
                  <path d="m15 5 4 4"></path>
                </svg>Renombrar
              </button>
              <button type="button" class="modal-areas-del-btn" data-sede-ask="${idx}" ${soloUnaSede ? 'disabled title="Debe quedar al menos una sede activa"' : 'title="Eliminar sede"'}>
                <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                  <path d="M10 11v6"></path>
                  <path d="M14 11v6"></path>
                  <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
                </svg>Eliminar
              </button>
            </div>
          `;
        }
      }

      const codeTag = item.codigo !== item.nombre
        ? `<span class="modal-sedes-code-tag">${escHtml(item.codigo)}</span>`
        : '';

      return `
        <li class="modal-areas-item">
          <span class="modal-areas-name">${escHtml(item.nombre)}${codeTag}</span>
          ${accionesHTML}
        </li>
      `;
    }).join('');

    if (desdeBD) {
      listEl.querySelectorAll('[data-sede-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-sede-edit'));
          const reg = Estado.sedes[idx];
          if (reg) {
            this._confirmDeleteSedeId = null;
            this._editSedeId = reg.id;
            this._renderModalSedesList();
            setTimeout(() => {
              const inp = document.getElementById(`editSedeInput_${idx}`);
              if (inp) { inp.focus(); inp.select(); }
            }, 20);
          }
        });
      });

      listEl.querySelectorAll('[data-sede-cancel-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._editSedeId = null;
          this._renderModalSedesList();
        });
      });

      listEl.querySelectorAll('[data-sede-save]').forEach((btn) => {
        const idx = Number(btn.getAttribute('data-sede-save'));
        const reg = Estado.sedes[idx];
        const inp = document.getElementById(`editSedeInput_${idx}`);
        const submitEdit = () => {
          if (!reg || !inp) return;
          btn.disabled = true;
          btn.textContent = '...';
          this.adminRenombrarSede(reg.id, reg.codigo, inp.value);
        };
        btn.addEventListener('click', submitEdit);
        if (inp) {
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); submitEdit(); }
          });
        }
      });

      listEl.querySelectorAll('[data-sede-ask]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-sede-ask'));
          const reg = Estado.sedes[idx];
          if (reg) {
            this._editSedeId = null;
            this._confirmDeleteSedeId = reg.id;
            this._renderModalSedesList();
          }
        });
      });

      listEl.querySelectorAll('[data-sede-cancel-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._confirmDeleteSedeId = null;
          this._renderModalSedesList();
        });
      });

      listEl.querySelectorAll('[data-sede-confirm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-sede-confirm'));
          const reg = Estado.sedes[idx];
          if (reg) {
            btn.disabled = true;
            btn.textContent = '...';
            this.adminEliminarSede(reg.id, reg.codigo, reg.nombre);
          }
        });
      });
    }
  },

  async adminCrearSede() {
    const inp = document.getElementById('inputNuevaSede');
    const nombre = (inp ? inp.value : '').trim().replace(/\s+/g, ' ');

    if (nombre.length < 2) {
      this.toast('Ingresa un nombre válido para la sede', 'error');
      if (inp) inp.focus();
      return;
    }

    if (!Estado.online || !sb) {
      this.toast('Sin conexión con la base de datos', 'error');
      return;
    }

    const existe = (Estado.sedes || []).some(
      s => s.nombre.toLowerCase() === nombre.toLowerCase() || s.codigo.toLowerCase() === nombre.toLowerCase()
    );
    if (existe) {
      this.toast(`Ya existe una sede llamada "${nombre}"`, 'error');
      if (inp) inp.focus();
      return;
    }

    const btn = document.getElementById('btnCrearSede');
    const btnOriginal = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Creando...';
    }

    try {
      const maxOrden = (Estado.sedes || []).reduce((max, s) => Math.max(max, Number(s.orden) || 0), 0);
      const { data, error } = await sb.from('sedes')
        .insert([{ codigo: nombre, nombre, activo: true, orden: maxOrden + 1 }])
        .select('id, codigo, nombre, orden')
        .single();

      if (error) {
        if (error.code === '23505') {
          throw new Error(`Ya existe una sede llamada "${nombre}"`);
        }
        if (error.code === '42P01' || error.code === 'PGRST205' || (error.message && /does not exist|schema cache/i.test(error.message))) {
          throw new Error('La tabla "sedes" aún no existe en Supabase. Ejecuta primero el script SQL.');
        }
        throw error;
      }

      if (inp) inp.value = '';
      await this.cargarSedes(data ? data.codigo : nombre);
      this._renderModalSedesList();
      if (Estado.role === 'admin') this.adminCargarUsuarios();
      this.toast(`Sede "${nombre}" creada correctamente`, 'success');
      if (inp) inp.focus();
    } catch (e) {
      console.error('Error creando sede:', e);
      this.toast('Error al crear sede: ' + e.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = btnOriginal;
      }
    }
  },

  async adminRenombrarSede(id, codigo, nuevoNombreRaw) {
    const nuevoNombre = String(nuevoNombreRaw || '').trim().replace(/\s+/g, ' ');
    if (nuevoNombre.length < 2) {
      this.toast('El nombre de la sede debe tener al menos 2 caracteres', 'error');
      this._renderModalSedesList();
      return;
    }

    const duplicado = (Estado.sedes || []).some(
      s => s.id !== id && s.nombre.toLowerCase() === nuevoNombre.toLowerCase()
    );
    if (duplicado) {
      this.toast(`Ya existe otra sede llamada "${nuevoNombre}"`, 'error');
      this._renderModalSedesList();
      return;
    }

    if (!Estado.online || !sb) return;

    try {
      const { data: updated, error } = await sb.from('sedes')
        .update({ nombre: nuevoNombre })
        .eq('id', id)
        .select('id');
      if (error) throw error;
      if (!updated || updated.length === 0) {
        throw new Error('No se pudo actualizar en Supabase (revisa las políticas RLS de UPDATE en "sedes").');
      }

      // Sincronizar columnas heredadas de configuracion_clinica si aplica
      if (codigo === 'Sede A' || codigo === 'Sede B') {
        const campo = codigo === 'Sede A' ? { nombre_sede_a: nuevoNombre } : { nombre_sede_b: nuevoNombre };
        const { data: cfg } = await sb.from('configuracion_clinica').select('id').limit(1);
        if (cfg && cfg.length > 0) {
          await sb.from('configuracion_clinica').update({ ...campo, updated_at: new Date().toISOString() }).eq('id', cfg[0].id);
        }
      }

      this._editSedeId = null;
      await this.cargarSedes();
      this._renderModalSedesList();
      if (Estado.role === 'admin') this.adminCargarUsuarios();
      this.toast(`Sede renombrada a "${nuevoNombre}"`, 'success');
    } catch (e) {
      console.error('Error renombrando sede:', e);
      this._editSedeId = null;
      this._renderModalSedesList();
      this.toast('Error al renombrar sede: ' + e.message, 'error');
    }
  },

  async adminEliminarSede(id, codigo, nombre) {
    if (!Estado.online || !sb) return;
    if ((Estado.sedes || []).length <= 1) {
      this.toast('Debe quedar al menos una sede activa', 'error');
      this._confirmDeleteSedeId = null;
      this._renderModalSedesList();
      return;
    }

    try {
      const { data: deleted, error } = await sb.from('sedes')
        .delete()
        .eq('id', id)
        .select('id');
      if (error) throw error;
      if (!deleted || deleted.length === 0) {
        throw new Error('No se pudo eliminar en Supabase (verifica las políticas RLS de DELETE en la tabla "sedes").');
      }

      const eraSedeActiva = Estado.sede === codigo;
      this._confirmDeleteSedeId = null;
      await this.cargarSedes();
      this._renderModalSedesList();

      if (eraSedeActiva) {
        await this.obtenerInicioBrigada();
        this._actualizarInfoBrigada();
        const vistaDash = document.getElementById('view-dashboard');
        if (vistaDash && vistaDash.classList.contains('active')) {
          this.generarDashboard();
        }
      }

      if (Estado.role === 'admin') this.adminCargarUsuarios();
      this.toast(`Sede "${nombre}" eliminada`, 'success');
    } catch (e) {
      console.error('Error eliminando sede:', e);
      this._confirmDeleteSedeId = null;
      this._renderModalSedesList();
      this.toast('Error al eliminar sede: ' + e.message, 'error');
    }
  },

  async actualizarHistorialDP() {
    const list = document.getElementById('dpHistorialList');
    if (!list) return;

    if (!Estado.online || !sb) {
      list.innerHTML = '<li><div class="state-empty"><span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" x2="12" y1="9" y2="13"/><line x1="12" x2="12.01" y1="17" y2="17"/></svg></span><span class="state-empty-text">Sin conexión para cargar historial.</span></div></li>';
      return;
    }

    try {
      const { data, error } = await sb.from('historial_documentos_dp').select('*').order('fecha_generacion', { ascending: false });
      if (error) throw error;

      if (!data || data.length === 0) {
        list.innerHTML = '<li><div class="state-empty"><span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg></span><span class="state-empty-text">No hay documentos generados aún en la base de datos.</span></div></li>';
        return;
      }

      list.innerHTML = data.map(h => `
        <li style="display:flex; justify-content:space-between; padding: 1rem; border-bottom: 1px solid var(--border);">
          <div>
            <strong>Versión ${h.version}</strong> - ${new Date(h.fecha_generacion).toLocaleString('es-EC')}
            <div style="font-size:0.8rem; color:var(--text-muted);">Generado por: ${h.usuario} | ID: ${h.id}</div>
          </div>
        </li>
      `).join('');

    } catch (e) {
      console.error(e);
      list.innerHTML = '<li><div class="state-empty"><span class="state-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg></span><span class="state-empty-text">Error al cargar historial.</span></div></li>';
    }
  },

  async generarPDFPrivacidad() {
    if (!Estado.online || !sb) {
      this.toast('Conexión requerida para generar PDF', 'error');
      return;
    }

    let config = null;
    let version = '1.0';

    try {
      const { data } = await sb.from('configuracion_clinica').select('*').limit(1);
      if (!data || data.length === 0) {
        this.toast('Debes guardar la configuración antes de generar el PDF', 'error');
        return;
      }
      config = data[0];
      version = config.version || '1.0';
    } catch (e) {
      this.toast('Error cargando configuración', 'error');
      return;
    }

    const fecha = new Date().toLocaleDateString('es-EC');
    const hora = new Date().toLocaleTimeString('es-EC');

    const modalPrivacidadContent = document.querySelector('#modal-privacidad div[style*="flex-direction: column"]');

    let textoPolitica = '';
    if (modalPrivacidadContent) {
      textoPolitica = modalPrivacidadContent.innerHTML;
    } else {
      textoPolitica = '<p>No se encontró el texto de la política.</p>';
    }

    try {
      this.toast('Abriendo documento para imprimir/guardar como PDF...', 'success');

      const printWindow = window.open('', '_blank');
      if (!printWindow) {
        this.toast('Por favor permite las ventanas emergentes (pop-ups) para generar el PDF', 'error');
        return;
      }

      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>Política de Privacidad v${version}</title>
          <style>
            @media print {
              @page { margin: 1.5cm; }
              body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            }
            body { font-family: 'Inter', sans-serif; color: #333; padding: 20px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 30px; font-size: 14px; }
            td { padding: 8px; border: 1px solid #cbd5e1; }
            .bg-gray { background: #f8fafc; font-weight: bold; }
          </style>
        </head>
        <body>
          <div style="text-align: center; margin-bottom: 30px;">
            <img src="https://res.cloudinary.com/jellvthl/image/upload/v1796088052/ChatGPT_Image_10_ago_2026_23_27_17_1.png" style="max-height: 80px;">
            <h1 style="color: #1e293b; font-size: 24px; margin-top: 15px;">POLÍTICA DE PRIVACIDAD Y PROTECCIÓN DE DATOS PERSONALES</h1>
          </div>
          
          <table>
            <tr>
              <td class="bg-gray">Razón Social</td>
              <td>${config.razon_social || 'N/A'}</td>
              <td class="bg-gray">RUC</td>
              <td>${config.ruc || 'N/A'}</td>
            </tr>
            <tr>
              <td class="bg-gray">Dirección</td>
              <td colspan="3">${config.direccion || 'N/A'}</td>
            </tr>
            <tr>
              <td class="bg-gray">Correo</td>
              <td>${config.correo || 'N/A'}</td>
              <td class="bg-gray">Teléfono</td>
              <td>${config.telefono || 'N/A'}</td>
            </tr>
          </table>
          
          <div style="margin-bottom: 20px; font-size: 14px;">
            <strong>Versión:</strong> ${version} <br>
            <strong>Fecha de emisión / actualización:</strong> ${fecha} <br>
          </div>

          <div style="margin-bottom: 40px; font-size: 14px; line-height: 1.6; text-align: justify;">${textoPolitica}
          </div>

          <div style="page-break-inside: avoid;">
            <h3 style="color: #1e293b; font-size: 18px; margin-bottom: 20px; border-bottom: 1px solid #cbd5e1; padding-bottom: 5px;">REVISIÓN Y RESPONSABLES</h3>
            <p style="font-size: 12px; margin-bottom: 30px; font-style: italic;">
              Documento revisado desde las perspectivas jurídica y técnica por los responsables indicados.
            </p>

            <table style="border: none; margin-top: 50px;">
              <tr>
                <td style="border: none; width: 50%; text-align: center; vertical-align: bottom; padding: 10px;">
                  <div style="min-height: 80px; margin-bottom: 10px;">${config.juridico_firma && config.juridico_firma.startsWith('data:image') ? `<img src="${config.juridico_firma}" style="max-height: 80px; max-width: 150px;">` : ''}
                  </div>
                  <div style="border-top: 1px solid #000; width: 80%; margin: 0 auto; padding-top: 10px;">
                    <strong>FIRMA DEL RESPONSABLE JURÍDICO</strong><br>
                    <span style="font-size: 12px;">${config.juridico_nombre || 'N/A'}</span><br>
                    <span style="font-size: 12px;">Abogado / Especialista en Protección de Datos</span><br>
                    ${config.juridico_id ? `<span style="font-size: 12px;">ID: ${config.juridico_id}</span><br>` : ''}
                  </div>
                </td>
                <td style="border: none; width: 50%; text-align: center; vertical-align: bottom; padding: 10px;">
                  <div style="min-height: 80px; margin-bottom: 10px;">${config.tecnico_firma && config.tecnico_firma.startsWith('data:image') ? `<img src="${config.tecnico_firma}" style="max-height: 80px; max-width: 150px;">` : ''}
                  </div>
                  <div style="border-top: 1px solid #000; width: 80%; margin: 0 auto; padding-top: 10px;">
                    <strong>FIRMA DEL RESPONSABLE TÉCNICO</strong><br>
                    <span style="font-size: 12px;">${config.tecnico_nombre || 'N/A'}</span><br>
                    <span style="font-size: 12px;">Especialista Técnico de Ciberseguridad</span><br>
                  </div>
                </td>
              </tr>
            </table>
            
            <div style="margin-top: 50px; font-size: 10px; color: #64748b; text-align: center;">Documento generado por ${Estado.userName} el ${fecha} a las ${hora}. ID: ${Date.now()}
            </div>
          </div>
        </body>
        </html>
      `);
      printWindow.document.close();

      // Esperar a que las imágenes carguen antes de imprimir
      setTimeout(() => {
        printWindow.focus();
        printWindow.print();
      }, 500);

      // Guardar en historial de Supabase
      const { error } = await sb.from('historial_documentos_dp').insert([{
        version: version,
        usuario: Estado.userName
      }]);

      if (error) console.error('Error insertando en historial', error);
      this.actualizarHistorialDP();

    } catch (error) {
      console.error(error);
      this.toast('Error al generar PDF', 'error');
    }
  },

  toast(msg, tipo) {
    tipo = tipo || 'success';
    const c = document.getElementById('toastContainer');
    if (!c) return;
    const t = document.createElement('div');
    t.className = 'toast ' + tipo;
    t.innerText = msg;
    c.appendChild(t);
    setTimeout(() => { if (c.contains(t)) c.removeChild(t); }, 3500);
  }
};

// ============================================================
// ARRANQUE
// ============================================================
function arrancarApp() {
  app.init();

  document.getElementById('btnRoleDoctor')?.addEventListener('click', () => app.selectRole('doctor'));
  document.getElementById('btnRoleEnfermera')?.addEventListener('click', () => app.selectRole('enfermera'));
  document.getElementById('btnRoleTurnero')?.addEventListener('click', () => app.selectRole('turnero'));

  document.getElementById('btnIngresarTurnero')?.addEventListener('click', () => app.loginTurnero());
  document.getElementById('btnIngresarEnfermera')?.addEventListener('click', () => app.loginEnfermera());
  document.getElementById('btnIngresarDoctor')?.addEventListener('click', () => app.loginDoctor());

  document.getElementById('userNameInput')?.addEventListener('keypress', e => {
    if (e.key === 'Enter') app.loginTurnero();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', arrancarApp);
} else {
  arrancarApp();
}

window.app = app;
