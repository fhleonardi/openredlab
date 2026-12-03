/* capa4-ui.js — Capa 4: interfaz del simulador de redes para el aula.
 *
 * Objeto global `UI` con las firmas del §5 del BASE. Dibuja; no piensa:
 * todo cálculo viene de `Red`, todo diagnóstico de `Motor` y toda
 * persistencia o verificación de `Escenarios`.
 *
 * Decisiones de diseño:
 * - Un solo archivo que inyecta su propio CSS, sin dependencias ni CDN.
 * - Lienzo SVG con zoom y paneo; paleta con Pointer Events (sirve para
 *   mouse y touch) con las dos formas de colocación: arrastrar y clic-poner.
 * - Los cables nacen y mueren en puertos visibles, uno por interfaz.
 * - El panel de cálculo pinta `Red.desglose()` tal cual viene, con el
 *   binario en dos colores y la línea de corte en vivo.
 * - `animarPing` y `animarDhcp` animan sobre la topología real, con
 *   velocidad configurable y cancelación, sin bloquear (`requestAnimationFrame`).
 *   `AnimadorPaquetes` anima el ping trama por trama a partir de `tramas` del
 *   Motor y, si no puede, `animarPing` queda como respaldo.
 */

var UI = (function () {
  "use strict";

  /* ---------------- Estado interno ---------------- */

  // La barra de zoom ocupa la franja superior del lienzo: la vista arranca
  // corrida hacia abajo para que no tape los equipos de arriba.
  var MARGEN_VISTA = 48;
  var ZOOM_AJUSTE_MIN = 0.15;

  var S = {
    raiz: null,
    svg: null,
    capaMundo: null,
    capaEnlaces: null,
    capaNodos: null,
    capaAnim: null,
    topologia: null,
    estado: null,
    seleccionado: null,
    modo: "topologia",
    pestañaInf: "simulacion",
    pestañaProps: "config",
    herramientaCable: null,
    herramientaFalla: null,
    fallasVivas: { enlaces: {}, equipos: {} },
    dnsRealActivo: false,
    dnsReal: {},
    dnsRealPeticiones: [],
    dnsRealOcupado: false,
    dnsRealGeneracion: 0,
    cableTipo: "ethernet",
    cableOrigen: null,
    colocando: null,
    vista: { x: 0, y: MARGEN_VISTA, k: 1 },
    deshacer: [],
    // Número de la red que está en el lienzo: cambia al abrir otra, y viaja con cada paso del historial.
    redActual: 0, redesAbiertas: 0,
    rehacer: [],
    presentacion: false,
    tema: null, // hasta que se aplica uno: el guardado o TEMA_INICIAL
    velocidad: "normal",
    animToken: 0,
    inicioMs: Date.now(),
    registro: [],
    registroDescartadas: 0,
    avisoGuardado: false,
    interfazEditada: {},
    // Guía de configuración: sólo de los equipos agregados acá. true = abierta, false = oculta.
    guias: {},
    guiaPaso: {},
    // Varios equipos elegidos a la vez (con Shift o un recuadro). Con uno solo se usa «seleccionado».
    seleccion: [],
    portapapeles: null,
    pegadas: 0,
    contadores: { pc: 0, servidor: 0, router: 0, "switch-l2": 0, camara: 0, iot: 0 },
    abajo: null,
    ultimo: null,
    ultimaVerif: null,
    dhcpSel: null,
    ultimoDhcp: null,
    panelRes: "ping",
    verTodos: false,
    verTramas: false,
    // Captura al estilo Wireshark: se inicia en un cable (o en todos) y
    // acumula lo que pasa por ahí, numerado, hasta detenerla o limpiarla.
    captura: { activa: false, enlace: "", paquetes: [], filtro: "", sel: null, n: 0, descartados: 0 },
    verEncabezados: false,
    lineasConsola: [],
    presExpandida: false,
    origenElegido: null,
    anuncio: null,
    hoja: null,
    moviendoExtremo: null,
    lineaTemporal: null,
    // Rótulos de los puertos en el lienzo: "" (sin rótulos) o "nombre".
    // «vecino» es la opción «nombre y vecino» de versiones anteriores: queda en «nombre».
    rotulosPuertos: leerPreferencia("simuladorRedes.rotulosPuertos", ["", "nombre", "vecino"]) ? "nombre" : "",
    // Vista «Redes IP»: la red resaltada desde la leyenda y si la leyenda está plegada.
    redResaltada: null,
    leyendaRedesPlegada: false
  };

  // Una preferencia de vista guardada en el navegador; sin almacenamiento, o con un valor raro, la primera opción.
  function leerPreferencia(clave, validos) {
    var v = null;
    try { v = localStorage.getItem(clave); } catch (e) { v = null; }
    return validos.indexOf(v) >= 0 ? v : validos[0];
  }

  function guardarPreferencia(clave, valor) {
    try { localStorage.setItem(clave, valor); } catch (e) { /* sin almacenamiento: vale para esta sesión */ }
  }

  var TIPOS = [
    { tipo: "pc", etiqueta: "PC" },
    { tipo: "servidor", etiqueta: "Servidor" },
    { tipo: "router", etiqueta: "Router" },
    { tipo: "firewall", etiqueta: "Firewall" },
    { tipo: "switch-l2", etiqueta: "Switch" },
    { tipo: "camara", etiqueta: "Cámara" },
    { tipo: "iot", etiqueta: "IoT" },
    { tipo: "ap", etiqueta: "Punto de acceso" },
    { tipo: "internet", etiqueta: "Internet" },
    { tipo: "olt", etiqueta: "OLT" },
    { tipo: "splitter", etiqueta: "Splitter" },
    { tipo: "ont", etiqueta: "ONT" }
  ];

  var PREFIJOS_NOMBRES = { servidor: "SRV", pc: "PC-", router: "R", firewall: "FW-", "switch-l2": "SW", camara: "CAM", iot: "IOT", ap: "AP-", internet: "Internet-", olt: "OLT-", splitter: "SPL-", ont: "ONT-" };

  /* ---------------- Utilidades ---------------- */

  function clonar(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapar(texto) {
    return String(texto === undefined || texto === null ? "" : texto)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function buscarDisp(id) {
    var lista = S.topologia.dispositivos || [];
    for (var i = 0; i < lista.length; i++) {
      if (lista[i].id === id) { return lista[i]; }
    }
    return null;
  }

  function buscarIface(disp, idIf) {
    if (!disp || !disp.interfaces) { return null; }
    for (var i = 0; i < disp.interfaces.length; i++) {
      if (disp.interfaces[i].id === idIf) { return disp.interfaces[i]; }
    }
    return null;
  }

  function buscarEnlace(id) {
    var lista = S.topologia.enlaces || [];
    for (var i = 0; i < lista.length; i++) {
      if (lista[i].id === id) { return lista[i]; }
    }
    return null;
  }

  function enlaceEnPuerto(idDisp, idIf) {
    var lista = S.topologia.enlaces || [];
    for (var i = 0; i < lista.length; i++) {
      var e = lista[i];
      if ((e.a.dispositivo === idDisp && e.a.interfaz === idIf) ||
          (e.b.dispositivo === idDisp && e.b.interfaz === idIf)) {
        return e;
      }
    }
    return null;
  }

  function puertoAdmiteMultiplesEnlaces(disp, iface) {
    if (!disp || !iface || iface.medio !== "wireless") { return false; }
    var modo = iface.modoRadio || ((disp.tipo === "ap" || disp.tipo === "router") ? "ap" : "cliente");
    return modo === "ap";
  }

  function primeraIp(disp) {
    if (!disp || !disp.interfaces) { return null; }
    var i;
    for (i = 0; i < disp.interfaces.length; i++) {
      var a = disp.interfaces[i];
      if (a.habilitada && a.ip && Red.esIpValida(String(a.ip))) { return a; }
    }
    // Un router cuya única IP es la del bridge se presenta con ella.
    if (disp.tipo === "router" && disp.bridge && disp.bridge.ip && Red.esIpValida(String(disp.bridge.ip))) {
      return { id: "bridge", nombre: "bridge", medio: "bridge", habilitada: true, ip: disp.bridge.ip, prefijo: disp.bridge.prefijo, mac: null };
    }
    // Y uno que sólo tiene IP en subinterfaces (router-on-a-stick), con la primera.
    var virtuales = Escenarios.subinterfacesVirtuales ? Escenarios.subinterfacesVirtuales(disp) : [];
    for (i = 0; i < virtuales.length; i++) {
      if (virtuales[i].habilitada && virtuales[i].ip && Red.esIpValida(String(virtuales[i].ip))) {
        var padre = buscarIface(disp, virtuales[i].padre);
        return { id: virtuales[i].id, nombre: virtuales[i].id, medio: "vlan", habilitada: true, ip: virtuales[i].ip, prefijo: virtuales[i].prefijo,
          mac: padre ? padre.mac : null, padre: virtuales[i].padre };
      }
    }
    for (i = 0; i < disp.interfaces.length; i++) {
      var b = disp.interfaces[i];
      if (b.ip && Red.esIpValida(String(b.ip))) { return b; }
    }
    return null;
  }

  /* Rótulo bajo el ícono, en líneas cortas para que no se pisen entre
   * vecinos: la IP en una y el gateway en otra. Sin IP, no hay tercera. */
  function lineasResumen(disp) {
    if (disp && disp.tipo === "splitter") { return [(disp.modelo === "1x32" ? "1:32" : "1:8") + " · pasivo"]; }
    // Un router tiene una IP en cada red que conecta: se muestran todas,
    // con el nombre de su interfaz.
    if (disp && disp.tipo === "router") {
      var todas = (disp.interfaces || []).filter(function (f) {
        return f.ip && Red.esIpValida(String(f.ip));
      }).map(function (f) { return f.id + " " + f.ip + "/" + f.prefijo; });
      if (disp.bridge && disp.bridge.ip && Red.esIpValida(String(disp.bridge.ip))) {
        todas.push("bridge " + disp.bridge.ip + "/" + disp.bridge.prefijo);
      }
      (Escenarios.subinterfacesVirtuales ? Escenarios.subinterfacesVirtuales(disp) : []).forEach(function (f) {
        if (f.ip && Red.esIpValida(String(f.ip))) { todas.push(f.id + " " + f.ip + "/" + f.prefijo); }
      });
      return todas.length ? todas : ["sin IP"];
    }
    var prim = primeraIp(disp);
    if (!prim) { return ["sin IP"]; }
    var lineas = [prim.ip + "/" + prim.prefijo];
    if (disp.gateway) { lineas.push("gw " + disp.gateway); }
    return lineas;
  }

  var NOMBRES_TIPO = { hub: "hub", servidor: "servidor", pc: "PC", router: "router", "router-8": "router de 8 puertos", firewall: "firewall", internet: "internet", "switch-l2": "switch", camara: "cámara", iot: "IoT", ap: "punto de acceso", olt: "OLT", splitter: "splitter óptico", ont: "ONT" };

  // Clave de paleta e ícono: el tipo, salvo el router de 8 puertos y el
  // firewall, que son tipo "router" con modelo "8-puertos" o "firewall".
  function claveDe(d) {
    if (d && d.tipo === "router" && d.modelo === "8-puertos") { return "router-8"; }
    if (d && d.tipo === "router" && d.modelo === "firewall") { return "firewall"; }
    if (d && d.tipo === "switch-l2" && d.modelo === "hub") { return "hub"; }
    if (d && d.tipo === "switch-l2" && d.modelo === "olt") { return "olt"; }
    if (d && d.tipo === "router" && d.modelo === "ont") { return "ont"; }
    return d ? d.tipo : "";
  }

  function equipoDeClave(clave) {
    if (clave === "router-8") { return { tipo: "router", modelo: "8-puertos" }; }
    if (clave === "firewall") { return { tipo: "router", modelo: "firewall" }; }
    if (clave === "olt") { return { tipo: "switch-l2", modelo: "olt" }; }
    if (clave === "ont") { return { tipo: "router", modelo: "ont" }; }
    return { tipo: clave, modelo: null };
  }

  // Contador de nombres automáticos: el router de 8 puertos comparte el del
  // router (R1, R2…); el firewall tiene el suyo (FW-1…).
  function claveNombre(clave) { return clave === "router-8" ? "router" : clave; }
  function nombreTipo(tipo) { return NOMBRES_TIPO[tipo] || tipo; }

  function momentoRel() {
    var ms = Date.now() - S.inicioMs;
    var seg = Math.floor(ms / 1000);
    var dec = Math.floor((ms % 1000) / 100);
    var hh = String(Math.floor(seg / 3600)).padStart(2, "0");
    var mm = String(Math.floor((seg % 3600) / 60)).padStart(2, "0");
    var ss = String(seg % 60).padStart(2, "0");
    return "+" + hh + ":" + mm + ":" + ss + "." + dec;
  }

  var FORMATO_HORA = null;
  try {
    FORMATO_HORA = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  } catch (e) { FORMATO_HORA = null; }

  function momentoAbs() {
    var d = new Date();
    if (FORMATO_HORA) { return FORMATO_HORA.format(d); }
    return String(d.getHours()).padStart(2, "0") + ":" +
      String(d.getMinutes()).padStart(2, "0") + ":" +
      String(d.getSeconds()).padStart(2, "0");
  }

  /* Interfaces por defecto según §4 del BASE. El hardware es fijo. */
  function interfacesPorDefecto(tipo) {
    function iface(id, medio, habilitada) {
      return {
        id: id, nombre: id, medio: medio,
        habilitada: !!habilitada, modo: "estatico",
        ip: null, prefijo: 24, mac: null
      };
    }
    if (tipo === "pc") {
      return [iface("eth0", "ethernet", true), iface("wlan0", "wireless", false)];
    }
    if (tipo === "servidor") {
      return [iface("eth0", "ethernet", true)];
    }
    if (tipo === "camara") {
      return [iface("eth0", "ethernet", true), iface("wlan0", "wireless", false)];
    }
    if (tipo === "iot") {
      return [iface("wlan0", "wireless", true)];
    }
    if (tipo === "ap") {
      var celda = iface("wlan0", "wireless", true);
      celda.modoRadio = "ap";
      return [celda, iface("eth0", "ethernet", true)];
    }
    if (tipo === "router") {
      return [iface("g0/0", "ethernet", true), iface("g0/1", "ethernet", true),
        iface("fib0", "fibra", true), iface("wlan0", "wireless", false)];
    }
    if (tipo === "internet") {
      return [iface("eth0", "ethernet", true)];
    }
    if (tipo === "olt") {
      return [iface("up1", "ethernet", true), iface("pon0", "fibra", true)];
    }
    if (tipo === "splitter") {
      var salidas = [iface("in", "fibra", true)];
      for (var s = 1; s <= 8; s++) { salidas.push(iface("out" + s, "fibra", true)); }
      return salidas;
    }
    if (tipo === "ont") {
      // Como sale de fábrica: NAT en pon0, y la LAN y el Wi-Fi en un bridge (las IP se cargan).
      var wan = iface("pon0", "fibra", true);
      wan.nat = true;
      var casa = [wan];
      for (var n = 1; n <= 4; n++) { casa.push(iface("lan" + n, "ethernet", true)); }
      var wifi = iface("wlan0", "wireless", true);
      wifi.modoRadio = "ap";
      casa.push(wifi);
      casa.slice(1).forEach(function (f) { f.enBridge = true; });
      return casa;
    }
    if (tipo === "firewall") {
      // Como los equipos reales, el firewall trae NAT en su puerto wan.
      return ["wan", "lan1", "lan2", "lan3", "dmz"].map(function (id) {
        var f = iface(id, "ethernet", true);
        if (id === "wan") { f.nat = true; }
        return f;
      });
    }
    if (tipo === "router-8") {
      // Como un equipo de oficina tipo MikroTik: cada puerto es ruteado y
      // puede tener su propia subred.
      var puertos = [];
      for (var k = 1; k <= 8; k++) { puertos.push(iface("ether" + k, "ethernet", true)); }
      puertos.push(iface("sfp1", "fibra", true));
      var radio = iface("wlan1", "wireless", false);
      radio.modoRadio = "ap";
      puertos.push(radio);
      return puertos;
    }
    var lista = [];
    for (var i = 1; i <= 8; i++) { lista.push(iface("fa0/" + i, "ethernet", true)); }
    lista.push(iface("fib0", "fibra", true));
    return lista;
  }

  function nombreAutomatico(clave) {
    var k = claveNombre(clave);
    S.contadores[k] = (S.contadores[k] || 0) + 1;
    return (PREFIJOS_NOMBRES[k] || "EQ") + S.contadores[k];
  }

  function idUnico(base) {
    var id = base;
    var n = 1;
    while (buscarDisp(id)) { n += 1; id = base + "-" + n; }
    return id;
  }

  // Fallas en vivo: una capa transitoria sobre el diseño. Llegan al Motor como cable caído o equipo
  // apagado, pero no pasan por S.topologia: no entran al historial, a la sesión guardada ni a lo que
  // se exporta, y «Verificar diseño» sigue juzgando el diseño.
  function enlaceEnFalla(e) { return !!(e && S.fallasVivas.enlaces[e.id]); }
  function equipoEnFalla(d) { return !!(d && S.fallasVivas.equipos[d.id]); }
  function enlaceCaido(e) { return e.estado !== "up" || enlaceEnFalla(e); }
  function equipoApagado(d) { return !d.encendido || equipoEnFalla(d); }

  function hayFallasVivas() {
    return Object.keys(S.fallasVivas.enlaces).length + Object.keys(S.fallasVivas.equipos).length > 0;
  }

  // Descarta las fallas de cables y equipos que ya no existen (se borraron o se cambió de red).
  function podarFallasVivas() {
    var enlaces = {}, equipos = {};
    (S.topologia.enlaces || []).forEach(function (e) { if (S.fallasVivas.enlaces[e.id]) { enlaces[e.id] = true; } });
    (S.topologia.dispositivos || []).forEach(function (d) { if (S.fallasVivas.equipos[d.id]) { equipos[d.id] = true; } });
    S.fallasVivas = { enlaces: enlaces, equipos: equipos };
  }

  function topologiaSimulada() {
    var topo = clonar(S.topologia);
    (topo.enlaces || []).forEach(function (e) { if (S.fallasVivas.enlaces[e.id]) { e.estado = "down"; } });
    (topo.dispositivos || []).forEach(function (d) { if (S.fallasVivas.equipos[d.id]) { d.encendido = false; } });
    return topo;
  }

  // Lo que el Motor devuelve al diseño (las concesiones DHCP) lleva las fallas aplicadas: vuelve al
  // valor real que tenía el diseño.
  function restaurarFallasVivas(nueva, anterior) {
    Object.keys(S.fallasVivas.enlaces).forEach(function (id) {
      var n = (nueva.enlaces || []).filter(function (e) { return e.id === id; })[0];
      var a = (anterior.enlaces || []).filter(function (e) { return e.id === id; })[0];
      if (n && a) { n.estado = a.estado; }
    });
    Object.keys(S.fallasVivas.equipos).forEach(function (id) {
      var n = (nueva.dispositivos || []).filter(function (d) { return d.id === id; })[0];
      var a = (anterior.dispositivos || []).filter(function (d) { return d.id === id; })[0];
      if (n && a) { n.encendido = a.encendido; }
    });
  }

  function reconstruirEstado() {
    descartarColisionObsoleta();
    podarFallasVivas();
    S.velocidades = null;
    try {
      S.estado = Motor.crearEstado(topologiaSimulada());
    } catch (e) {
      S.estado = null;
    }
    inyectarDnsReal();
    actualizarGuia();
  }

  /* ---------------- CSS inyectado ---------------- */

  // «Celular»: pantalla angosta, o táctil con poca altura (un celular en
  // horizontal pasa los 640 px de ancho). La usan el CSS y esCelular().
  var MQ_CELULAR = "(max-width:640px),(max-height:500px) and (pointer:coarse)";

  // Lo que el tema cambia fuera de la raíz: la barra del navegador
  // (theme-color, igual a la cabecera) y el fondo de la página (igual a --sim-fondo).
  // Se arranca en oscuro, sin mirar el sistema; si ya se eligió un tema con el botón, en ése.
  var TEMA_INICIAL = "oscuro";
  var CLAVE_TEMA = "simuladorRedes.tema";
  var CLAVE_ANIMACION = "simuladorRedes.animacion";
  var CLAVE_CONTADORES = "simuladorRedes.contadores";

  var TEMAS = {
    claro: { meta: "#13355e", fondo: "#f7f9fb", esquema: "light" },
    oscuro: { meta: "#0b1220", fondo: "#070b12", esquema: "dark" }
  };

  /* En el tema oscuro cada tipo usa un solo color luminoso, de trazo, sobre un recuadro apenas teñido: el de la
   * familia que usa en el claro, salvo IoT, que pasa a violeta para no confundirse con Servidor.
   * Van como reglas de estilo: los atributos del SVG conservan los colores claros, que son los de la
   * imagen exportada (imagenSvg quita el tema antes de copiar los estilos). */
  var PASO_GRILLA = 22;
  var COLORES_ICONO_OSCURO = {
    "pc": "#38bdf8", "servidor": "#818cf8", "firewall": "#fb7a59", "internet": "#7dd3fc", "camara": "#f472b6", "ap": "#67e8f9",
    "iot": "#c084fc", "router": "#fbbf24", "switch-l2": "#4ade80", "hub": "#cbd5e1", "olt": "#fb923c", "splitter": "#e2e8f0", "ont": "#86efac"
  };

  function reglasIconoOscuro() {
    var base = ".simraiz.oscuro .ico";
    return base + "{filter:drop-shadow(0 0 3px var(--ico-brillo));}" +
      // Opaco, como en el claro: los cables pasan por detrás. Donde no hay color-mix queda el color del panel.
      base + "-caja{fill:var(--sim-panel);fill:color-mix(in srgb,var(--ico) 14%,var(--sim-fondo));fill-opacity:1;stroke:var(--ico);stroke-opacity:.65;}" +
      base + "-trazo{stroke:var(--ico);}" + base + "-texto{fill:var(--ico);}" +
      Object.keys(COLORES_ICONO_OSCURO).map(function (k) {
        var c = COLORES_ICONO_OSCURO[k];
        return base + "-" + k + "{--ico:" + c + ";--ico-brillo:" + c + "55;}";
      }).join("");
  }

  var CSS = [
    ".simraiz{font-family:system-ui,'Segoe UI',Roboto,Arial,sans-serif;display:flex;flex-direction:column;width:100%;max-width:100vw;height:100%;min-height:520px;overflow:hidden;background:var(--sim-fondo);color:var(--sim-texto);color-scheme:light;--sim-fondo:#f7f9fb;--sim-texto:#14181f;--sim-tenue:#5a6472;--sim-panel:#ffffff;--sim-borde:#c9d1dc;--sim-acento:#1a5fb4;--sim-ok:#1e7a34;--sim-okfondo:#e7f4ea;--sim-mal:#b3261e;--sim-malfondo:#fbeae8;--sim-aviso:#8a5a00;--sim-cabecera:#13355e;--sim-sobreacento:#ffffff;--sim-cabtexto:#ffffff;--sim-resalte:#f59e0b;--sim-resaltefondo:rgba(245,158,11,.18);--sim-marca:#fde68a;--sim-marcatexto:#111111;--sim-consola:#0d1117;--sim-consolatexto:#d6f0d6;--sim-consolaerror:#ff8a80;--sim-apagado:#999999;--sim-an-pedido:#1f6fc4;--sim-an-respuesta:#0ca30c;--sim-an-apertura:#7c5cff;--sim-an-cierre:#d97706;--sim-an-equipob:#8b30d9;--sim-an-cliente:#0b5fa5;--sim-an-servidor:#7c3aed;--sim-an-otro:#5f6775;--sim-fila-icmp:rgba(252,224,255,.35);--sim-fila-tcp:rgba(231,230,255,.45);--sim-fila-udp:rgba(218,238,255,.45);}",
    ".simraiz.oscuro{color-scheme:dark;--sim-fondo:#070b12;--sim-texto:#f1f5f9;--sim-tenue:#94a3b8;--sim-panel:#0f172a;--sim-borde:#27344b;--sim-acento:#22d3ee;--sim-ok:#34d399;--sim-okfondo:#0c2a22;--sim-mal:#fb7185;--sim-malfondo:#35151f;--sim-aviso:#f59e0b;--sim-cabecera:#0b1220;--sim-sobreacento:#04121a;--sim-apagado:#64748b;--sim-an-pedido:#38bdf8;--sim-an-respuesta:#34d399;--sim-an-apertura:#a78bfa;--sim-an-cierre:#f59e0b;--sim-an-equipob:#e879f9;--sim-an-cliente:#60a5fa;--sim-an-servidor:#c4b5fd;--sim-an-otro:#94a3b8;--sim-fila-icmp:rgba(252,224,255,.12);--sim-fila-tcp:rgba(231,230,255,.16);--sim-fila-udp:rgba(218,238,255,.14);}",
    // El aspecto del tema oscuro: resplandor de fondo, grilla en el lienzo, paneles en tarjetas y brillo en lo elegido.
    ".simraiz.oscuro{background-image:radial-gradient(900px 520px at 15% 10%,rgba(34,211,238,.08),transparent 60%),radial-gradient(850px 540px at 85% 15%,rgba(59,130,246,.09),transparent 62%),radial-gradient(750px 460px at 55% 92%,rgba(16,185,129,.07),transparent 60%);}",
    ".simraiz.oscuro svg.lienzo{background-image:radial-gradient(rgba(148,163,184,.17) 1px,transparent 1.5px);background-size:" + PASO_GRILLA + "px " + PASO_GRILLA + "px;}",
    ".simraiz.oscuro .simlienzo{background:transparent;}",
    // La tarjeta se hace con un borde transparente que ocupa parte del relleno: el panel mide lo mismo que sin ella.
    ".simraiz.oscuro .simcuerpo>.simpaleta,.simraiz.oscuro .simcuerpo>.simprop,.simraiz.oscuro>.siminf{border:6px solid transparent;border-radius:18px;background-clip:padding-box;box-shadow:inset 0 0 0 1px var(--sim-borde),inset 0 2px 0 rgba(255,255,255,.05);}",
    ".simraiz.oscuro .simcuerpo>.simpaleta{padding:2px 3px 2px 2px;}",
    ".simraiz.oscuro .simcuerpo>.simprop{padding:4px 4px 4px 5px;}",
    ".simraiz.oscuro>.siminf{padding:1px 6px 2px;}",
    ".simraiz.oscuro>.siminf.colapsado{border-top-width:0;border-bottom-width:0;padding-top:0;padding-bottom:0;}",
    ".simraiz.oscuro .simtools{border-radius:12px;box-shadow:0 8px 24px -8px rgba(0,0,0,.7);}",
    ".simraiz.oscuro rect.seleccion{filter:drop-shadow(0 0 6px var(--sim-acento));}",
    // Un color por VLAN, lejos del verde y el rojo del estado de los cables y del azul de «ocupado»: ámbar, naranja, marrón, oliva, púrpura, magenta, violeta y rosa. El orden es el que separa los números del aula (10, 20, 30, 40, 50, 99).
    ".simraiz{--sim-vlan-0:#a16b00;--sim-vlan-1:#c2580a;--sim-vlan-2:#8a5a2b;--sim-vlan-3:#6b7d12;--sim-vlan-4:#8b3fcf;--sim-vlan-5:#b8268f;--sim-vlan-6:#5b4fd1;--sim-vlan-7:#cf3b7a;}",
    ".simraiz.oscuro{--sim-vlan-0:#fbbf24;--sim-vlan-1:#fb923c;--sim-vlan-2:#d6a77a;--sim-vlan-3:#bef264;--sim-vlan-4:#c084fc;--sim-vlan-5:#e879f9;--sim-vlan-6:#a5a0ff;--sim-vlan-7:#f9a8d4;}",
    ".simraiz.oscuro g.nodo:has(rect.seleccion) .ico{filter:drop-shadow(0 0 9px var(--ico));}",
    // Iconos luminosos: el color de cada tipo es el de la misma familia que en el tema claro (recuadroIcono).
    reglasIconoOscuro(),
    ".simraiz button,.simraiz select,.simraiz input{font:inherit;font-size:13px;color:var(--sim-texto);background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:6px;touch-action:manipulation;}",
    ".simraiz button{padding:4px 10px;cursor:pointer;}",
    ".simraiz button:hover:not(:disabled),.simraiz select:hover{border-color:var(--sim-acento);}",
    ".simraiz button:disabled{opacity:.45;cursor:not-allowed;}",
    ".simraiz button{transition:border-color .12s,transform .08s,filter .08s;}",
    ".simraiz button:active:not(:disabled){transform:translateY(1px);filter:brightness(.9);}",
    ".simraiz.oscuro button:active:not(:disabled),.simraiz .simbarra button:active:not(:disabled){filter:brightness(1.25);}",
    ".simraiz button:focus-visible,.simraiz select:focus-visible,.simraiz input:focus-visible,svg .nodo:focus-visible,svg .puerto:focus-visible,svg .enlace:focus-visible,svg.lienzo:focus-visible{outline:3px solid var(--sim-acento);outline-offset:2px;}",
    ".simraiz button.primario{background:var(--sim-acento);border-color:var(--sim-acento);color:var(--sim-sobreacento);font-weight:600;padding:6px 22px;}",
    ".simraiz button.activo{background:var(--sim-acento);color:var(--sim-sobreacento);border-color:var(--sim-acento);}",
    ".oculto-visual{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}",
    ".simbarra{display:flex;gap:8px;align-items:center;padding:6px 12px;background:var(--sim-cabecera);color:var(--sim-cabtexto);flex-wrap:wrap;}",
    ".simbarra h1{font-size:16px;margin:0 8px 0 0;font-weight:700;color:var(--sim-cabtexto);}",
    ".simbarra .modos{display:flex;gap:4px;}",
    ".simbarra button,.simbarra select{background:transparent;color:var(--sim-cabtexto);border-color:rgba(255,255,255,.28);}",
    ".simbarra button:hover:not(:disabled),.simbarra select:hover{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.6);}",
    ".simbarra select option{color:var(--sim-texto);background:var(--sim-panel);}",
    // El selector de ejemplos cede ancho (hasta 150 px) antes de que la barra pase a otra fila.
    ".simbarra select{flex:100 1 150px;max-width:260px;min-width:0;}",
    ".simbarra button.activo,.simbarra button.activo:hover{background:var(--sim-cabtexto);color:var(--sim-cabecera);border-color:var(--sim-cabtexto);}",
    ".saltar{position:absolute;left:8px;top:-48px;z-index:30;background:var(--sim-panel);color:var(--sim-acento);border:2px solid var(--sim-acento);border-radius:6px;padding:6px 12px;font-weight:600;text-decoration:none;}",
    ".saltar:focus{top:8px;}",
    ".simbarra .espacio{flex:1;}",
    ".simraiz .simbarra .bacerca{position:relative;min-width:34px;}",
    ".simbarra .bacerca .rotulo{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}",
    ".simbarra .enpres{display:none;font-size:13px;opacity:.85;}",
    ".simcuerpo{flex:1;display:flex;min-height:0;}",
    // La franja que dice que la red abierta es un ejercicio: una línea de color bajo la barra.
    ".simcinta{--cinta:#a14a00;--cintafondo:#fff1e0;display:flex;flex-wrap:wrap;align-items:baseline;gap:1px 10px;padding:4px 12px 5px;border-top:4px solid var(--cinta);border-bottom:1px solid var(--cinta);background:var(--cintafondo);font-size:13px;line-height:1.35;}",
    ".simcinta[hidden]{display:none;}",
    ".simcinta.vlsm{--cinta:#6d28d9;--cintafondo:#f1eafe;}",
    ".simraiz.oscuro .simcinta{--cinta:#fbbf24;--cintafondo:#2c2008;}",
    ".simraiz.oscuro .simcinta.vlsm{--cinta:#c4b5fd;--cintafondo:#221a3d;}",
    ".simcinta b{color:var(--cinta);text-transform:uppercase;letter-spacing:.04em;}",
    ".simcinta .nombre{font-weight:600;min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".simpaleta{width:200px;flex:0 0 200px;background:var(--sim-panel);border-right:1px solid var(--sim-borde);padding:8px;overflow:auto;scrollbar-width:thin;box-sizing:border-box;}",
    ".simpaleta.colapsada{width:60px;flex-basis:60px;}",
    ".simpaleta.colapsada .etiqueta,.simpaleta.colapsada .titulopal,.simpaleta.colapsada .leyenda,.simpaleta.colapsada select,.simpaleta.colapsada label{display:none;}",
    ".simpaleta h2{font-size:12px;letter-spacing:.02em;color:var(--sim-tenue);margin:2px 0 6px;}",
    ".palitem{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:6px 8px;margin-bottom:6px;text-align:left;cursor:grab;user-select:none;}",
    ".simraiz .palitem{touch-action:none;}",
    ".palitem.armado{outline:2px solid var(--sim-acento);outline-offset:1px;}",
    ".palitem svg{width:28px;height:28px;flex:0 0 28px;}",
    ".palgrid{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:1fr;gap:4px;margin-bottom:4px;}",
    ".palgrid .palitem{gap:3px;padding:1px 4px;margin:0;}",
    ".palcab{display:flex;align-items:center;justify-content:space-between;gap:4px;margin:2px 0 6px;}",
    ".palcab h2{margin:0;}",
    ".palcab button{font-size:11px;padding:1px 6px;}",
    ".palgrid .palitem svg{width:18px;height:18px;flex-basis:18px;}",
    ".palgrid .palitem .etiqueta{font-size:11.5px;line-height:1.15;overflow-wrap:normal;}",
    ".simpaleta.colapsada .palgrid .palitem{justify-content:center;}",
    ".simpaleta.colapsada .palgrid{grid-template-columns:1fr;}",
    ".palitem .etiqueta{font-size:13px;line-height:1.15;overflow-wrap:anywhere;}",
    ".simraiz .sololector{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}",
    ".simpaleta label{display:block;font-size:12px;color:var(--sim-tenue);margin:4px 0 2px;}",
    ".simpaleta select,.simpaleta .herramienta{width:100%;box-sizing:border-box;margin-bottom:6px;}",
    ".simpaleta .herramienta{font-size:12px;padding:4px 6px;}",
    ".simpaleta .leyenda{font-size:11px;color:var(--sim-tenue);line-height:1.3;margin:2px 0 0;}",
    ".simpaleta .palgrid + h2{margin-top:8px;}",
    ".simlienzo{flex:1;position:relative;min-width:0;background:var(--sim-fondo);}",
    ".simlienzo svg.lienzo{width:100%;height:100%;display:block;touch-action:none;}",
    ".filafallas{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:4px;}",
    ".filafallas button{padding:6px 4px;font-size:12px;white-space:nowrap;}",
    ".simlienzo svg.lienzo.modo-falla .enlace,.simlienzo svg.lienzo.modo-falla .nodo{cursor:crosshair;}",
    ".simtools select{font-size:12px;min-width:0;max-width:100%;}",
    ".simtools .cuentadom{align-self:center;font-size:12px;font-weight:600;padding:0 4px;color:var(--sim-texto);}",
    ".simtools .cuentadom:empty{display:none;}",
    ".simtools{position:absolute;top:8px;left:8px;display:flex;flex-wrap:wrap;max-width:calc(100% - 16px);gap:4px;background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:8px;padding:4px;}",
    ".simtools button{padding:2px 8px;}",
    ".leyendas-der{position:absolute;right:12px;bottom:12px;display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:calc(100% - 24px);max-height:calc(100% - 64px);pointer-events:none;}",
    ".leyendas-der>*{pointer-events:auto;}",
    // Abajo a la izquierda, cuántos dominios tiene la red.
    ".contadores{position:absolute;left:10px;bottom:10px;display:flex;align-items:center;gap:6px;background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:10px;padding:4px 6px;max-width:calc(100% - 20px);box-sizing:border-box;}",
    ".contadores[hidden]{display:none;}",
    ".simraiz .contadores button{padding:2px 8px;font-size:12px;white-space:nowrap;}",
    ".contadores button[hidden]{display:none;}",
    ".contadores b{font-size:15px;margin-left:6px;font-variant-numeric:tabular-nums;}",
    ".simraiz .contadores button[aria-pressed=true]{background:var(--sim-acento);border-color:var(--sim-acento);color:var(--sim-sobreacento);}",
    ".leyenda-redes{background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:8px;padding:6px 10px;font-size:13px;line-height:1.4;max-width:340px;min-height:0;overflow:auto;}",
    ".leyenda-redes[hidden]{display:none;}",
    ".leyenda-redes .cab{display:flex;align-items:center;gap:6px;font-weight:600;background:none;border:0;padding:2px 0;color:var(--sim-texto);cursor:pointer;font-size:13px;}",
    ".leyenda-redes ul{list-style:none;margin:4px 0 0;padding:0;}",
    ".leyenda-redes li{display:grid;grid-template-columns:12px 1fr;column-gap:8px;padding:3px 4px;border-radius:4px;}",
    ".leyenda-redes li:hover,.leyenda-redes li:focus-visible{background:var(--sim-fondo);}",
    ".leyenda-redes .muestra{width:12px;height:12px;border-radius:3px;margin-top:3px;}",
    ".leyenda-redes .miembros{grid-column:2;color:var(--sim-tenue);font-size:12px;}",
    ".leyenda-redes .aviso{grid-column:2;color:var(--sim-mal);font-size:12px;font-weight:600;}",
    ".leyenda-redes .vacia{color:var(--sim-tenue);font-size:12px;margin:4px 0 0;}",
    ".leyenda-lienzo{display:none;background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:8px;padding:8px 12px;font-size:13px;line-height:1.6;}",
    ".leyenda-lienzo .tenue{color:var(--sim-tenue);font-size:12px;}",
    ".simprop{width:295px;max-width:100%;flex:0 0 295px;background:var(--sim-panel);border-left:1px solid var(--sim-borde);overflow:auto;padding:10px;box-sizing:border-box;}",
    ".simprop.colapsado{display:none;}",
    ".simprop h2{font-size:17px;margin:10px 0 4px;}",
    ".simguia{border:1px solid var(--sim-borde);border-left:4px solid var(--sim-acento);border-radius:8px;padding:6px 8px;margin-bottom:10px;font-size:13px;}",
    ".simguia h3{display:flex;justify-content:space-between;gap:8px;margin:0 0 4px;font-size:13px;}",
    ".simguia h3 span{font-weight:400;color:var(--sim-tenue);font-variant-numeric:tabular-nums;}",
    ".simguia ol{list-style:none;margin:0;padding:0;}",
    ".simguia li{margin:2px 0;}",
    ".simguia li.hecho{color:var(--sim-ok);padding:2px 7px;}",
    ".simraiz .simguia li button{width:100%;text-align:left;border-color:transparent;padding:2px 6px;}",
    ".simraiz .simguia li.actual button{border-color:var(--sim-acento);font-weight:600;}",
    ".simguia p{margin:3px 7px 5px;color:var(--sim-tenue);line-height:1.35;}",
    ".simguia .ocultar{font-size:12px;margin-top:4px;}",
    ".simraiz button.verguia{width:100%;margin-bottom:10px;}",
    ".simprop h2 small{font-size:12px;font-weight:400;color:var(--sim-tenue);}",
    ".simprop .tabs,.siminf .tabs{display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-bottom:8px;}",
    ".simprop label{display:block;font-size:12px;color:var(--sim-tenue);margin:8px 0 3px;}",
    ".simprop input,.simprop select,.siminf input,.siminf select{padding:5px 8px;box-sizing:border-box;}",
    ".simprop input:not([type=checkbox]),.simprop select{width:100%;}",
    ".simprop label.enlinea{display:flex;align-items:center;gap:8px;color:var(--sim-texto);font-size:13px;}",
    ".simprop input.invalido,.siminf input.invalido{border-color:var(--sim-mal);outline:2px solid var(--sim-mal);}",
    ".simprop .borrar{margin-top:14px;}",
    ".nuevoservicio{display:grid;grid-template-columns:minmax(0,1fr) 64px 72px auto;gap:4px;margin:4px 0;}",
    ".nuevoservicio input,.nuevoservicio select{min-width:0;width:100%;box-sizing:border-box;}",
    ".segmentos{font-family:ui-monospace,Consolas,monospace;font-size:12px;margin-top:4px;line-height:1.45;}",
    ".reglaextra{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 10px;}",
    ".reglaextra select,.reglaextra input{font-size:12px;min-width:0;}",
    ".reglaextra input{width:76px;}",
    ".registrosdns{margin:6px 0;font-size:12px;}",
    ".registrosdns .fila{display:grid;grid-template-columns:minmax(0,78px) minmax(0,1fr) auto;grid-template-areas:'n n n' 't v q';gap:3px 4px;align-items:center;padding:4px 0;border-bottom:1px dotted var(--sim-borde);}",
    ".registrosdns .fila .nombre{grid-area:n;}",
    ".registrosdns .fila select{grid-area:t;}",
    ".registrosdns .fila .valor{grid-area:v;}",
    ".registrosdns .fila button{grid-area:q;}",
    ".registrosdns .fila input,.registrosdns .fila select{width:100%;min-width:0;box-sizing:border-box;font-size:12px;}",
    ".registrosdns .valor{display:flex;gap:3px;min-width:0;}",
    ".registrosdns .valor .prio{width:44px;flex:0 0 44px;}",
    ".registrosdns .errreg{color:var(--sim-mal);font-size:11.5px;margin:-1px 0 4px;}",
    ".simprop table.registros{width:100%;border-collapse:collapse;font-size:12px;margin:4px 0;}",
    ".simprop table.registros th,.simprop table.registros td{text-align:left;padding:2px 4px;border-bottom:1px dotted var(--sim-borde);overflow-wrap:anywhere;}",
    ".simprop table.registros td:nth-child(2){white-space:nowrap;}",
    ".filaif{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:12px;padding:6px 0;border-bottom:1px dotted var(--sim-borde);}",
    ".filaif .datos{flex:1;min-width:10em;}",
    ".simprop .bridge{padding-bottom:8px;margin-bottom:4px;border-bottom:1px solid var(--sim-borde);}",
    ".simprop .bridge p{font-size:12px;margin:4px 0;}",
    ".simprop h3,.simhoja .simprop h3{font-size:14px;margin:10px 0 4px;color:var(--sim-texto);}",
    ".simprop .bridge h3{margin-top:4px;}",
    ".simprop .bridge .tenue{color:var(--sim-tenue);}",
    ".filaif label{margin:0;}",
    ".simprop .filaif input.vlan{width:58px;}",
    ".simprop .filaif input.vlanes{width:96px;}",
    ".simprop .filaif input.nombrevlan{flex:1;min-width:8em;width:auto;}",
    ".filaif.vlannombre .datos{flex:0 0 4.5em;min-width:0;}",
    ".nuevavlan{display:grid;grid-template-columns:64px minmax(0,1fr);gap:4px;margin:4px 0;}",
    ".nuevavlan button{grid-column:1 / -1;}",
    ".nuevavlan input{min-width:0;width:100%;box-sizing:border-box;}",
    ".filaif .motivo{flex-basis:100%;color:var(--sim-mal);font-size:11.5px;}",
    ".leyenda-redes .vlanred{grid-column:2;justify-self:start;margin:1px 0;padding:0 6px;border-left:4px solid var(--sim-tenue);font-size:12px;font-weight:600;}",
    ".simprop details.subifs{margin:2px 0 6px;font-size:12px;}",
    ".simprop details.subifs summary{cursor:pointer;color:var(--sim-tenue);padding:3px 0;}",
    ".simprop details.subifs .filaif{padding-left:8px;}",
    ".simprop .filaif input.ipsubif{flex:1;min-width:7em;width:auto;}",
    ".nuevasubif{display:grid;grid-template-columns:64px minmax(0,1fr);gap:4px;margin:4px 0 4px 8px;}",
    ".nuevasubif input,.nuevasubif select{min-width:0;width:100%;box-sizing:border-box;}",
    ".nuevasubif select,.nuevasubif button{grid-column:1 / -1;}",
    ".filaif select{width:auto;}",
    ".siminf{height:clamp(290px,38vh,480px);flex:0 1 clamp(290px,38vh,480px);background:var(--sim-panel);border-top:1px solid var(--sim-borde);padding:6px 12px 8px;box-sizing:border-box;overflow:hidden;display:flex;flex-direction:column;}",
    ".siminf.colapsado{height:44px;flex-basis:44px;}",
    ".siminf.compacta{height:44px;flex-basis:44px;}",
    ".siminf .tabs button[role=tab]{border:0;border-bottom:3px solid transparent;border-radius:0;background:transparent;padding:6px 10px;font-size:14px;color:var(--sim-tenue);}",
    ".siminf .tabs button[role=tab].activo{color:var(--sim-acento);border-bottom-color:var(--sim-acento);background:transparent;font-weight:600;}",
    ".siminf .tabs .espacio{flex:1;}",
    ".siminf .tabs label{font-size:12px;color:var(--sim-tenue);}",
    ".siminf .cuerpoinf{flex:1;min-height:0;overflow:auto;}",
    ".siminf .cuerpoinf.lab{display:flex;flex-direction:column;overflow:hidden;}",
    ".lab .simctrl{margin-bottom:6px;}",
    ".lab .recorrido .cab{align-items:center;}",
    ".lab .recorrido .cab select,.lab .recorrido .cab button{font-size:12px;font-weight:400;padding:2px 6px;}",
    ".lab .botoneslab{display:flex;gap:4px;}",
    ".labfila{display:flex;align-items:center;gap:4px;border-radius:6px;}",
    ".labfila .labtexto{flex:1;min-width:0;text-align:left;border:0;background:transparent;padding:2px 6px;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
    ".labfila.sel{background:var(--sim-okfondo);}",
    ".labfila.sel .labtexto{font-weight:600;}",
    ".labfila.conproblema .labtexto{color:var(--sim-mal);}",
    ".labfila button:not(.labtexto){padding:0 6px;font-size:12px;}",
    ".labsector{display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:3px 0;border-bottom:1px dotted var(--sim-borde);font-size:12px;}",
    ".labsector input.nomsector{width:150px;font-size:12px;}",
    ".labsector input.hosts{width:60px;font-size:12px;margin:0;}",
    ".labsector select{font-size:12px;max-width:150px;}",
    ".labsector .ficha{font-size:12px;padding:0 6px;border-radius:10px;}",
    ".formlab{border:1px solid var(--sim-borde);border-radius:8px;padding:6px 10px;font-size:12px;}",
    ".formlab .cablab{display:flex;align-items:center;gap:8px;margin-bottom:4px;}",
    ".formlab .cablab b{color:var(--sim-acento);}",
    ".formlab .camposlab{display:flex;flex-wrap:wrap;gap:4px 10px;}",
    ".formlab .campolab{display:flex;flex-direction:column;min-width:0;}",
    ".formlab .campolab.ancho{flex:1 1 100%;}",
    ".formlab .campolab label{font-size:11px;color:var(--sim-tenue);}",
    ".formlab .campolab select,.formlab .campolab input{font-size:12px;max-width:220px;}",
    ".formlab .campolab input[type=number]{width:80px;}",
    ".formlab .campolab.ancho input{max-width:none;width:100%;box-sizing:border-box;}",
    ".formlab p{margin:4px 0;}",
    ".simenunciado{font-size:13px;line-height:1.45;overflow-wrap:anywhere;}",
    ".simenunciado p{margin:6px 0;}",
    ".simenunciado ol{margin:6px 0;padding-left:20px;}",
    ".simenunciado li{margin:3px 0;}",
    ".simhoja .simenunciado h2{display:none;}",
    ".simprop .verenunciado{margin-bottom:8px;}",
    ".siminf .editorenunciado{flex:1;display:flex;flex-direction:column;gap:4px;min-width:0;}",
    ".siminf .editorenunciado label{font-size:12px;color:var(--sim-tenue);}",
    ".siminf .editorenunciado textarea{flex:1;min-height:90px;width:100%;box-sizing:border-box;resize:vertical;font:inherit;font-size:13px;padding:6px 8px;" +
      "background:var(--sim-panel);color:var(--sim-texto);border:1px solid var(--sim-borde);border-radius:6px;}",
    ".avisolab{color:var(--sim-mal);font-size:12px;}",
    ".tablalab{width:100%;border-collapse:collapse;font-size:12px;}",
    ".tablalab th{text-align:left;position:sticky;top:0;background:var(--sim-panel);border-bottom:1px solid var(--sim-borde);padding:2px 6px;}",
    ".tablalab td{padding:1px 6px;}",
    ".tablalab td.ok{color:var(--sim-ok);white-space:nowrap;}",
    ".tablalab td.mal{color:var(--sim-mal);white-space:nowrap;}",
    ".recorrido .nota{margin:2px 0 4px;font-size:12px;color:var(--sim-tenue);}",
    ".recorrido .sectores{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:4px 8px;align-items:start;}",
    ".recorrido .sectores > div{margin:0;}",
    ".dora{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 8px;margin-bottom:4px;}",
    ".dora .paso{margin:0;}",
    ".titulodhcp{margin:0 0 6px;}",
    ".recorrido .requisito{display:flex;align-items:center;gap:8px;margin-bottom:4px;font-size:12px;flex-wrap:wrap;}",
    ".recorrido .requisito .nota{margin:0;}",
    ".recorrido .requisito input{width:150px;}",
    ".recorrido input.hosts{width:64px;margin-left:6px;}",
    ".recorrido .tenue{color:var(--sim-tenue);font-size:12px;}",
    ".agregarpuerto{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px solid var(--sim-borde);font-size:12px;}",
    ".filaif select{max-width:120px;}",
    ".filaif label.velocidad{display:flex;flex-wrap:wrap;align-items:center;gap:4px;max-width:100%;min-width:0;}",
    ".filaif select.velocidad{max-width:100%;min-width:0;}",
    ".simbarra h1 .logo{width:28px;height:28px;vertical-align:-7px;margin-right:8px;}",
    ".simbarra h1 .subtitulo{font-weight:400;font-size:.72em;opacity:.8;margin-left:6px;}",
    // El botón de la marca se ve como el título; el borde aparece al pasar por encima y el foco, en blanco.
    ".simraiz .simbarra h1 button.marca{position:relative;font:inherit;color:inherit;background:transparent;border:1px solid transparent;padding:0 5px;margin:-1px 0 -1px -6px;vertical-align:top;}",
    ".simraiz .simbarra h1 button.marca:hover{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.6);}",
    ".simraiz .simbarra h1 button.marca:focus-visible{outline:2px solid var(--sim-cabtexto);outline-offset:-2px;}",
    "@media " + MQ_CELULAR + "{.simbarra h1 .subtitulo{display:none;}}",
    // En una portátil, el subtítulo cede su lugar para que la barra siga en una fila.
    "@media (max-width:1400px){.simbarra h1 .subtitulo{display:none;}}",
    ".ayuda{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:8px;padding:2px 0;font-size:12px;line-height:1.3;}",
    ".ayuda section{background:var(--sim-fondo);border:1px solid var(--sim-borde);border-radius:10px;padding:4px 10px;min-width:0;}",
    ".ayuda h3{margin:0 0 3px;font-size:12.5px;color:var(--sim-acento);}",
    ".ayuda .manuales{grid-column:1/-1;margin:0;font-size:12.5px;}",
    ".ayuda .manuales a{color:var(--sim-acento);font-weight:600;}",
    ".ayuda .manuales span{color:var(--sim-tenue);}",
    ".ayuda ul,.ayuda ol{margin:0;padding-left:18px;}",
    ".ayuda li{margin:0;}",
    ".siminf .tabs .version{font-size:12px;color:var(--sim-tenue);white-space:nowrap;margin-right:16px;padding-right:16px;border-right:1px solid var(--sim-borde);}",
    ".siminf .tabs .version a{color:inherit;text-underline-offset:2px;}",
    ".siminf .tabs .version a:hover,.siminf .tabs .version a:focus-visible{color:var(--sim-acento);}",
    ".ayuda .teclas{display:grid;grid-template-columns:auto 1fr;gap:1px 10px;align-items:baseline;}",
    ".ayuda .teclas span:nth-child(odd){white-space:nowrap;}",
    ".ayuda kbd{font-family:ui-monospace,Consolas,monospace;font-size:11px;background:var(--sim-panel);border:1px solid var(--sim-borde);border-bottom-width:2px;border-radius:4px;padding:0 4px;}",
    ".siminf .cuerpoinf.sim{display:flex;flex-direction:column;overflow:hidden;}",
    ".modosim{display:inline-flex;border:1px solid var(--sim-borde);border-radius:6px;overflow:hidden;}",
    ".modosim button{border:0;border-radius:0;margin:0;}",
    ".simctrl input.puerto{width:72px;}",
    ".simctrl input.filtrocap{flex:1;min-width:180px;font-family:ui-monospace,Consolas,monospace;font-size:12px;}",
    ".tablacap{width:100%;border-collapse:collapse;font-family:ui-monospace,Consolas,monospace;font-size:12px;}",
    ".tablacap th{text-align:left;position:sticky;top:0;background:var(--sim-panel);border-bottom:1px solid var(--sim-borde);padding:2px 6px;}",
    ".tablacap td{padding:1px 6px;white-space:nowrap;}",
    ".tablacap td:nth-child(5){white-space:normal;}",
    ".tablacap tr{cursor:pointer;}",
    ".tablacap tr.p-icmp{background:var(--sim-fila-icmp);}",
    ".tablacap tr.p-tcp{background:var(--sim-fila-tcp);}",
    ".tablacap tr.p-udp{background:var(--sim-fila-udp);}",
    ".tablacap tr.sel{background:var(--sim-acento);color:var(--sim-sobreacento);}",
    ".tablacap tr:focus{outline:none;}",
    ".tablacap.ventana tr{height:22px;}",
    ".tablacap.ventana{table-layout:fixed;}",
    ".tablacap.ventana th:nth-child(1){width:52px;}",
    ".tablacap.ventana th:nth-child(2),.tablacap.ventana th:nth-child(3){width:128px;}",
    ".tablacap.ventana th:nth-child(4){width:84px;}",
    ".tablacap.ventana td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
    ".tablacap tr.relleno td{padding:0;border:0;}",
    ".tablacap tr:focus-visible{outline:2px solid var(--sim-acento);outline-offset:-2px;}",
    ".tablacap tr.sel:focus-visible{outline-color:var(--sim-sobreacento);}",
    ".detallecap{border:1px solid var(--sim-borde);border-radius:8px;padding:8px 10px;font-size:12px;line-height:1.6;overflow:auto;}",
    ".detallecap b{color:var(--sim-acento);}",
    ".modosim button.activo{background:var(--sim-acento);color:var(--sim-sobreacento);}",
    ".simctrl{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;}",
    ".simctrl label{font-size:12px;color:var(--sim-tenue);}",
    ".simctrl .flecha{color:var(--sim-tenue);}",
    ".simctrl input{width:170px;font-family:ui-monospace,Consolas,monospace;}",
    ".simctrl .espacio{flex:1;}",
    ".simres{display:flex;gap:12px;flex:1;min-height:0;}",
    ".simres .recorrido{flex:3;min-width:0;border:1px solid var(--sim-borde);border-radius:8px;display:flex;flex-direction:column;min-height:0;}",
    ".simres .lado{flex:2;min-width:0;display:flex;flex-direction:column;gap:8px;min-height:0;overflow:auto;}",
    ".simres .colconsola{flex:2;min-width:0;display:flex;flex-direction:column;min-height:0;}",
    ".recorrido .cab{display:flex;justify-content:space-between;gap:8px;font-size:12px;font-weight:600;color:var(--sim-tenue);padding:4px 10px;border-bottom:1px solid var(--sim-borde);}",
    ".recorrido .cab .ok{color:var(--sim-ok);font-weight:400;}",
    ".recorrido .cab .mal{color:var(--sim-mal);font-weight:400;}",
    ".recorrido .pasos{flex:1;min-height:0;overflow:auto;padding:4px 10px;}",
    ".recorrido .trama{cursor:pointer;}",
    ".recorrido .trama.actual{background:var(--sim-resaltefondo);outline:1px solid var(--sim-resalte);border-radius:4px;}",
    ".tabs .dnsreal{display:inline-flex;align-items:center;gap:8px;margin-right:12px;font-size:12px;color:var(--sim-tenue);}",
    ".tabs .dnsreal label{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--sim-tenue);white-space:nowrap;}",
    ".tabs .dnsreal-nota{color:var(--sim-aviso);font-weight:600;white-space:nowrap;}",
    ".recorrido .linpaso[data-evento]{cursor:pointer;}",
    ".recorrido .linpaso.actual{background:var(--sim-resaltefondo);outline:1px solid var(--sim-resalte);border-radius:4px;}",
    ".linpaso.choca .marca{color:var(--sim-mal);}",
    ".intentos{border-collapse:collapse;margin-top:6px;font-size:12px;}",
    ".intentos caption{text-align:left;color:var(--sim-tenue);padding-bottom:2px;}",
    ".intentos th,.intentos td{border:1px solid var(--sim-borde);padding:2px 8px;text-align:center;font-variant-numeric:tabular-nums;}",
    ".intentos tr.choca td{color:var(--sim-mal);font-weight:700;}",
    "svg .paquete-anim{filter:drop-shadow(0 0 5px currentColor);}",
    "svg .estela-anim{stroke-width:5;stroke-linecap:round;fill:none;}",
    "svg .rotulo-anim rect{fill:var(--sim-panel);stroke-width:1;}",
    "svg .rotulo-anim text{fill:var(--sim-texto);font-size:11px;font-weight:600;font-family:ui-monospace,Consolas,monospace;}",
    "svg .destello-falla{fill:none;stroke:var(--sim-mal);stroke-width:3;}",
    // Lo que se anima va por encima de la red y no le quita los clics.
    "svg .paquete-anim,svg .paquete-copia,svg .estela-anim,svg .rotulo-anim,svg .destello-falla{pointer-events:none;}",
    ".siminf label.animar{margin-right:10px;white-space:nowrap;}",
    ".siminf .velocidad{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;}",
    ".leyenda-anim{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px 12px;background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:8px;padding:5px 10px;font-size:12px;}",
    ".leyenda-anim[hidden]{display:none;}",
    ".leyenda-anim span{display:inline-flex;align-items:center;gap:5px;}",
    ".leyenda-anim i{width:9px;height:9px;border-radius:50%;display:inline-block;}",
    ".ctl-anim{display:inline-flex;align-items:center;gap:6px;font-style:normal;flex-wrap:wrap;}",
    ".ctl-anim select,.ctl-anim button{font-size:12px;padding:2px 6px;}",
    ".ctl-anim .ley{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--sim-tenue);}",
    ".ctl-anim .ley i{width:9px;height:9px;border-radius:50%;display:inline-block;}",
    ".dora .paso[data-msg]{cursor:pointer;}",
    ".dora .paso.actual{background:var(--sim-resaltefondo);outline:1px solid var(--sim-resalte);border-radius:4px;}",
    ".recorrido .pie{display:flex;align-items:center;gap:8px;padding:4px 10px 6px;font-size:12px;color:var(--sim-tenue);font-style:italic;}",
    ".linpaso{font-size:13px;padding:2px 0;}",
    ".capa{display:inline-block;min-width:92px;color:var(--sim-tenue);border:1px solid var(--sim-borde);font-size:11px;border-radius:4px;padding:0 5px;margin-right:6px;text-align:center;vertical-align:1px;cursor:help;}",
    ".recorrido .nota-ttl{font-size:12px;color:var(--sim-tenue);margin:0 0 4px;}",
    ".trama{font-size:13px;padding:2px 4px;border-radius:4px;}",
    ".trama:hover{background:var(--sim-okfondo);}",
    ".trama:focus{outline:none;}",
    ".trama:focus-visible{outline:2px solid var(--sim-acento);outline-offset:1px;}",
    ".trama .sent{display:inline-block;min-width:64px;color:var(--sim-tenue);font-size:12px;}",
    ".trama .cambia{color:var(--sim-mal);}",
    ".trama .queda{color:var(--sim-ok);}",
    ".enc{display:inline-block;border:1px solid var(--sim-borde);border-radius:4px;padding:1px 6px;margin:2px 0 2px 64px;font-family:ui-monospace,Consolas,monospace;font-size:11px;}",
    ".enc .enc{margin:0 0 0 6px;}",
    ".enc b{font-family:system-ui,sans-serif;font-weight:600;color:var(--sim-tenue);margin-right:4px;}",
    ".enc mark{background:var(--sim-marca);color:var(--sim-marcatexto);border-radius:2px;padding:0 2px;}",
    ".linpaso .marca{color:var(--sim-ok);margin-right:4px;}",
    ".linpaso.pendiente{color:var(--sim-tenue);}",
    ".pasofallo{border:1px solid var(--sim-mal);background:var(--sim-malfondo);border-radius:6px;padding:6px 8px;margin:4px 0;font-size:13px;}",
    ".pasofallo .marca{color:var(--sim-mal);margin-right:4px;}",
    ".pasofallo pre{margin:4px 0 0;font-family:ui-monospace,Consolas,monospace;font-size:12px;white-space:pre-wrap;}",
    ".banda-ok{border:1px solid var(--sim-ok);border-left:6px solid var(--sim-ok);background:var(--sim-okfondo);border-radius:8px;padding:8px 12px;}",
    ".banda-ok b{font-size:16px;color:var(--sim-ok);}",
    ".banda-ok.conperdida{border-color:var(--sim-aviso);border-left-color:var(--sim-aviso);}",
    ".banda-ok .ruta{font-family:ui-monospace,Consolas,monospace;font-size:13px;margin-top:2px;}",
    ".diagnostico{border:1px solid var(--sim-mal);border-left:6px solid var(--sim-mal);background:var(--sim-malfondo);border-radius:8px;padding:8px 12px;font-size:13px;line-height:1.45;flex:0 0 auto;}",
    ".diagnostico .cod{display:inline-block;color:var(--sim-tenue);border:1px solid var(--sim-borde);font-family:ui-monospace,Consolas,monospace;font-size:11px;border-radius:4px;padding:0 5px;margin-left:8px;vertical-align:middle;}",
    ".diagnostico .tit{font-weight:700;font-size:15px;color:var(--sim-mal);}",
    ".diagnostico .rev{border-top:1px solid var(--sim-borde);margin-top:6px;padding-top:6px;}",
    ".advertencia{border:1px solid var(--sim-aviso);border-radius:8px;padding:6px;margin:6px 0;font-size:12px;}",
    ".consola{background:var(--sim-consola);color:var(--sim-consolatexto);font-family:ui-monospace,Consolas,monospace;font-size:12px;border-radius:8px;padding:8px;flex:1;min-height:0;overflow:auto;white-space:pre-wrap;margin:0;}",
    ".consola .error{color:var(--sim-consolaerror);}",
    ".lienzovacio{position:absolute;left:50%;top:45%;transform:translate(-50%,-50%);width:min(440px,80%);text-align:center;color:var(--sim-tenue);font-size:14px;line-height:1.45;pointer-events:none;}",
    ".lienzovacio b{display:block;color:var(--sim-texto);font-size:17px;margin-bottom:4px;}",
    ".lienzovacio .recuperar{pointer-events:auto;margin-top:14px;padding:10px 12px;background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:10px;color:var(--sim-texto);}",
    ".lienzovacio .recuperar div{display:flex;gap:6px;justify-content:center;margin-top:8px;flex-wrap:wrap;}",
    ".vacio{text-align:center;color:var(--sim-tenue);font-size:13px;padding:14px 20px;}",
    ".vacio b{display:block;color:var(--sim-texto);font-size:16px;margin-bottom:4px;}",
    ".estadopres{display:flex;align-items:center;gap:12px;font-size:13px;color:var(--sim-tenue);}",
    ".estadopres .espacio{flex:1;}",
    ".paso{border:1px solid var(--sim-borde);border-radius:6px;padding:4px 8px;margin-bottom:4px;font-size:12px;}",
    ".paso.ok{border-left:6px solid var(--sim-ok);}",
    ".paso.mal{border-left:6px solid var(--sim-mal);background:var(--sim-malfondo);}",
    ".binario{font-family:ui-monospace,Consolas,monospace;font-size:14px;letter-spacing:1px;}",
    ".binario .red{color:var(--sim-acento);font-weight:bold;}",
    ".binario .host{color:var(--sim-aviso);font-weight:bold;}",
    ".binario .corte{border-left:2px solid var(--sim-mal);}",
    ".calc{font-size:12.5px;line-height:1.4;}",
    ".calc .grid{display:grid;grid-template-columns:auto 1fr;gap:1px 10px;}",
    ".calc .cab{margin:0 0 6px;}",
    ".calc .cab .tenue{color:var(--sim-tenue);font-size:12px;}",
    ".calc .tarjetas{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:8px;}",
    ".calc section{background:var(--sim-fondo);border:1px solid var(--sim-borde);border-radius:10px;padding:6px 10px;min-width:0;}",
    ".calc h3{margin:0 0 3px;font-size:12.5px;color:var(--sim-acento);}",
    ".calc .bits{margin:4px 0 0;white-space:nowrap;overflow-x:auto;}",
    ".calc .veredicto{margin-top:3px;font-weight:600;}",
    ".calc .deslizador{float:right;display:flex;align-items:center;gap:8px;margin:0 0 4px 12px;}",
    ".calc .deslizador[hidden]{display:none;}",
    // El deslizador comparte renglón con el título; las tarjetas usan todo el ancho.
    ".calc .tarjetas{clear:right;}",
    ".calc .deslizador input{width:min(260px,30vw);accent-color:var(--sim-acento);margin:0;}",
    ".calc .deslizador output{font-family:ui-monospace,Consolas,monospace;font-weight:700;min-width:3.2em;}",
    ".simraiz .calc .deslizador button{padding:1px 8px;font-size:12px;min-width:7.5em;}",
    // «Volver» guarda su lugar aunque no se vea: si no, el deslizador se corre mientras se arrastra.
    ".simraiz .calc .deslizador button[hidden]{display:inline-block;visibility:hidden;}",
    ".calc .probando{color:var(--sim-aviso);}",
    "svg .nodo,svg .enlace,svg .asa{cursor:pointer;}",
    "svg .asa:focus-visible{outline:3px solid var(--sim-acento);outline-offset:2px;}",
    "svg .puerto{cursor:pointer;stroke:var(--sim-tenue);stroke-width:1;}",
    "svg .puerto.enbridge{stroke:var(--sim-ok);}",
    "svg text{font-family:system-ui,Arial,sans-serif;}",
    "svg .etiqueta text.mono,svg text.rotpuerto,.leyenda-redes .mono{font-family:ui-monospace,Consolas,monospace;}",
    "svg .fondoetq{fill:var(--sim-fondo);fill-opacity:.9;}",
    ".simraiz.presentacion .simpaleta,.simraiz.presentacion .simprop,.simraiz.presentacion .simbarra .modos,.simraiz.presentacion .simbarra select,.simraiz.presentacion .simbarra .enedicion{display:none;}",
    ".simraiz.presentacion .simbarra .enpres{display:inline;}",
    ".simraiz.presentacion .simcinta .como{display:none;}",
    ".simraiz.presentacion .leyenda-lienzo{display:block;}",
    ".tooltip{position:absolute;pointer-events:none;background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:6px;padding:6px 8px;font-size:12px;max-width:260px;box-shadow:0 2px 8px rgba(0,0,0,.2);z-index:5;}",
    // La ficha del equipo imita al aparato: una carpeta con pestaña del color de su tipo, el ícono con
    // sus direcciones y un frente con las bocas (cobre, fibra o antena) y sus luces.
    ".fichaequipo{--tipo:var(--tipo-claro);--chapa:#dde3ec;--chapa-borde:#9aa6b8;--frente:#eef1f6;position:absolute;pointer-events:auto;box-sizing:border-box;width:max-content;overflow:hidden;padding:0 0 6px;font-size:12px;line-height:1.35;filter:drop-shadow(0 6px 10px rgba(0,0,0,.28));z-index:6;}",
    ".simraiz.oscuro .fichaequipo{--tipo:var(--tipo-oscuro);--chapa:#1e293b;--chapa-borde:#475569;--frente:#0a101c;}",
    ".fichaequipo .pestana{position:relative;z-index:1;display:inline-flex;align-items:baseline;gap:6px;margin:0 24px -1.5px 0;padding:5px 2px 4px 12px;background:var(--sim-panel);border:1.5px solid var(--tipo);border-width:1.5px 0 0 1.5px;border-radius:11px 0 0 0;white-space:nowrap;max-width:calc(100% - 24px);min-width:0;box-sizing:border-box;}",
    ".fichaequipo .pestana b{font-size:1.3em;min-width:0;overflow:hidden;text-overflow:ellipsis;}",
    ".fichaequipo .pestana .tipo{color:var(--sim-tenue);font-weight:600;}",
    ".fichaequipo .solapa{position:absolute;left:100%;top:-1.5px;width:22px;height:calc(100% + 1.5px);overflow:visible;}",
    ".fichaequipo .solapa .relleno{fill:var(--sim-panel);}",
    ".fichaequipo .solapa .borde{fill:none;stroke:var(--tipo);stroke-width:1.5;vector-effect:non-scaling-stroke;}",
    ".fichaequipo .cuerpo{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px 16px;padding:10px 12px;background:var(--sim-panel);border:1.5px solid var(--tipo);border-radius:0 12px 12px 12px;}",
    ".fichaequipo .cabeza{display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px 10px;min-width:0;}",
    ".fichaequipo .dibujo{width:5.2em;height:3.3em;flex:0 0 auto;}",
    ".fichaequipo .dibujo.sinenergia{opacity:.4;}",
    ".fichaequipo .datos{min-width:0;}",
    ".fichaequipo .tenue{color:var(--sim-tenue);}",
    ".fichaequipo .mono{font-family:ui-monospace,Consolas,monospace;}",
    ".fichaequipo .estado{display:flex;align-items:center;gap:6px;color:var(--sim-tenue);}",
    ".fichaequipo .luz{width:8px;height:8px;border-radius:50%;background:var(--sim-apagado);}",
    ".fichaequipo .luz.encendida{background:var(--sim-ok);box-shadow:0 0 6px var(--sim-ok);}",
    ".fichaequipo .luz.falla{background:var(--sim-mal);box-shadow:0 0 6px var(--sim-mal);}",
    ".fichaequipo .dir{display:flex;flex-wrap:wrap;column-gap:8px;}",
    ".fichaequipo .dir span.mono + span.mono,.fichaequipo .dir span.tenue + span.mono{color:var(--tipo);font-weight:600;}",
    ".fichaequipo .frente{padding:7px 8px 6px;background:var(--frente);border:1px solid var(--sim-borde);border-radius:9px;box-shadow:inset 0 1px 3px rgba(0,0,0,.18);}",
    ".fichaequipo .bocas{display:grid;grid-template-columns:repeat(var(--columnas),5.8em);gap:8px 2px;}",
    ".fichaequipo .boca{display:flex;flex-direction:column;align-items:center;min-width:0;}",
    ".fichaequipo .boca span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".fichaequipo .boca .nombre{font-size:.92em;color:var(--sim-tenue);}",
    ".fichaequipo .boca .conector{display:block;width:3.7em;height:3em;margin:2px 0 1px;}",
    ".fichaequipo .conector svg{display:block;width:100%;height:100%;}",
    ".fichaequipo .chapa{fill:var(--chapa);stroke:var(--chapa-borde);stroke-width:1.4;}",
    ".fichaequipo .hueco{fill:#05080d;}",
    ".fichaequipo .contacto{stroke:#d9a520;stroke-width:.9;}",
    ".fichaequipo .antena{fill:none;stroke:var(--sim-tenue);stroke-width:2;stroke-linecap:round;}",
    ".fichaequipo .led{fill:#05080d;fill-opacity:.45;}",
    ".fichaequipo .boca.ocupado .chapa,.fichaequipo .boca.ap .chapa{fill:var(--sim-acento);fill-opacity:.32;stroke:var(--sim-acento);}",
    ".fichaequipo .boca.ocupado .antena,.fichaequipo .boca.ap .antena{stroke:var(--sim-texto);}",
    ".fichaequipo .boca.conluz .led.enlace{fill:#22c55e;fill-opacity:1;}",
    ".fichaequipo .boca.conluz .led.actividad{fill:#f59e0b;fill-opacity:1;}",
    ".fichaequipo .tacha{display:none;fill:none;stroke:var(--sim-mal);stroke-width:3.5;stroke-linecap:round;}",
    // Con «Redes IP», la boca se tiñe del color de su red.
    ".fichaequipo .boca.conred .chapa{fill:var(--red);fill-opacity:.4;stroke:var(--red);}",
    // Cortado se distingue sin depender del color (una red puede ser roja): tachado y a rayas.
    ".fichaequipo .boca.cortado .chapa{fill:var(--sim-mal);fill-opacity:.25;stroke:var(--sim-mal);stroke-dasharray:4 3;}",
    ".fichaequipo .boca.cortado .tacha{display:inline;}",
    ".fichaequipo .boca.cortado .led.enlace,.fichaequipo .boca.sinsenal .led.enlace{fill:var(--sim-mal);fill-opacity:1;}",
    // Sin energía no hay luces, ni siquiera la roja.
    ".fichaequipo .boca.sinenergia .led{fill:#05080d;fill-opacity:.45;}",
    ".fichaequipo .boca.deshabilitado .conector{opacity:.45;}",
    // El bridge se marca por fuera, para no tapar el color de la red ni el del cable cortado.
    ".fichaequipo .boca.enbridge .conector{outline:2px solid var(--sim-ok);outline-offset:1px;border-radius:7px;}",
    ".fichaequipo .boca .vecino{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;white-space:normal;overflow-wrap:anywhere;text-align:center;font-size:.92em;line-height:1.2;}",
    ".fichaequipo .boca.libre .vecino,.fichaequipo .boca.deshabilitado .vecino{color:var(--sim-tenue);}",
    ".fichaequipo .boca.cortado .vecino{color:var(--sim-mal);font-weight:600;}",
    ".fichaequipo .franja{width:2.4em;height:4px;border-radius:2px;margin-bottom:2px;}",
    ".fichaequipo .boca.convlan .chapa{fill:var(--vlan);fill-opacity:.55;stroke:var(--vlan);}",
    ".fichaequipo .boca .vlan{font-size:.85em;color:var(--sim-tenue);}",
    ".fichaequipo .puntosvlan{display:flex;align-items:center;justify-content:center;gap:3px;height:7px;margin-bottom:2px;}",
    ".fichaequipo .puntosvlan i{display:block;width:6px;height:6px;border-radius:50%;}",
    ".fichaequipo .puntosvlan b{font-size:9px;line-height:6px;color:var(--sim-tenue);}",
    ".simres table .etq{display:inline-block;border-left:4px solid var(--sim-tenue);padding:0 4px;font-weight:600;}",
    ".recorrido .trama .etq{display:inline-block;border-left:4px solid var(--sim-tenue);padding:0 5px;font-weight:600;}",
    ".fichaequipo .cortados{font-size:.92em;color:var(--sim-mal);font-weight:600;}",
    ".fichaequipo .resto{margin-top:4px;}",
    // Las bocas se eligen con el puntero, como los puertos del lienzo.
    ".fichaequipo .boca{cursor:pointer;border-radius:8px;padding:2px 0;}",
    // Cableando, el resto de la ficha deja pasar el puntero a lo que haya abajo.
    ".fichaequipo.cableando{pointer-events:none;}",
    ".fichaequipo.cableando .boca{pointer-events:auto;}",
    ".fichaequipo .boca:hover{background:rgba(127,127,127,.18);}",
    ".fichaequipo .boca.nosirve{opacity:.35;cursor:not-allowed;}",
    ".fichaequipo .boca.origen .conector{outline:2px dashed var(--sim-acento);outline-offset:2px;border-radius:7px;}",
    ".fichaequipo .ayudaboca{margin-top:5px;font-size:.92em;color:var(--sim-tenue);}",
    // Con el frente en otro renglón, la carpeta toma el ancho de lo más ancho.
    ".fichaequipo.apilada .cuerpo{flex-direction:column;}",
    // Donde la ficha entera no entra: sin el dibujo del equipo y con letra más chica.
    ".fichaequipo.compacta{font-size:10px;}",
    ".fichaequipo.compacta .dibujo{display:none;}",
    ".fichaequipo.compacta .cuerpo{gap:6px 10px;padding:6px 8px;}",
    ".simraiz.presentacion .fichaequipo{font-size:15px;}",
    ".simraiz.presentacion .fichaequipo.compacta{font-size:12px;}",
    ".menucel,.simacciones,.simhoja,.pista{display:none;}",
    ".simacciones{gap:8px;padding:8px 10px calc(8px + env(safe-area-inset-bottom));background:var(--sim-panel);border-top:1px solid var(--sim-borde);}",
    ".simacciones button{flex:1;padding:10px 4px;font-size:15px;}",
    ".simhoja{position:fixed;left:0;right:0;bottom:0;max-height:80vh;background:var(--sim-panel);border-radius:16px 16px 0 0;box-shadow:0 -4px 20px rgba(0,0,0,.22);z-index:20;flex-direction:column;overscroll-behavior:contain;}",
    ".simhoja .tirador{width:40px;height:4px;border-radius:2px;background:var(--sim-borde);margin:8px auto 0;flex:0 0 auto;}",
    ".simhoja .cabhoja{display:flex;align-items:center;gap:8px;padding:8px 14px;border-bottom:1px solid var(--sim-borde);flex:0 0 auto;}",
    ".simhoja .cabhoja h2{flex:1;margin:0;font-size:18px;}",
    ".simhoja .cabhoja button{min-width:44px;min-height:44px;font-size:18px;}",
    ".simhoja .cuerpohoja{overflow:auto;padding:10px 14px calc(16px + env(safe-area-inset-bottom));overscroll-behavior:contain;}",
    ".gridagregar{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;}",
    ".gridagregar button{display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 4px;font-size:13px;}",
    ".gridagregar svg{width:34px;height:34px;}",
    ".simhoja h3{font-size:12px;color:var(--sim-tenue);margin:4px 0 8px;}",
    ".simaviso{position:absolute;left:50%;top:10px;transform:translateX(-50%);background:var(--sim-acento);color:var(--sim-sobreacento);border-radius:10px;padding:6px 12px;font-size:13px;z-index:6;pointer-events:none;max-width:90%;text-align:center;}",
    ".pista{position:absolute;left:10px;bottom:10px;background:var(--sim-panel);border:1px solid var(--sim-borde);border-radius:8px;padding:6px 10px;font-size:13px;color:var(--sim-tenue);}",
    ".diagnostico .irconfig{margin-top:8px;margin-right:8px;border-color:var(--sim-mal);color:var(--sim-mal);}",
    "@media (max-width:900px){.palgrid{grid-template-columns:1fr;}.simbarra{gap:5px;padding:5px 6px;}.simbarra button{padding:4px 7px;}}",
    // Debajo de 1100 px los paneles se angostan para que el lienzo conserve el 55 % del ancho: entre
    // los dos no pasan del 45 %. Sólo el diseño de escritorio: la hoja del celular los acomoda aparte.
    // Hasta 900 px la paleta es de una columna; arriba de eso alcanza con angostar las propiedades.
    "@media (max-width:1099px){" +
      ".simcuerpo>.simprop{width:min(295px,calc(45vw - 200px));flex-basis:min(295px,calc(45vw - 200px));}" +
      ".simcuerpo>.simprop .nuevoservicio{grid-template-columns:minmax(0,1fr) minmax(0,1fr);}" +
      ".simcuerpo>.simprop .nuevoservicio input[type=text]{grid-column:1/-1;}" +
      ".simraiz .simtools button{padding:2px 6px;}" +
    "}",
    "@media (max-width:900px){" +
      ".simcuerpo>.simpaleta:not(.colapsada){width:min(140px,18vw);flex-basis:min(140px,18vw);}" +
      ".simcuerpo>.simpaleta .palcab{flex-wrap:wrap;}" +
      ".simcuerpo>.simpaleta .filafallas{grid-template-columns:repeat(auto-fit,minmax(56px,1fr));}" +
      ".simraiz .simcuerpo>.simpaleta button{white-space:normal;overflow-wrap:anywhere;}" +
      ".simcuerpo>.simprop{width:calc(45vw - min(140px,18vw));flex-basis:calc(45vw - min(140px,18vw));}" +
    "}",
    "@media " + MQ_CELULAR + "{" +
      ".simraiz{min-height:0;}" +
      ".simbarra{flex-wrap:nowrap;padding:8px 10px;gap:8px;}" +
      ".simbarra h1{font-size:16px;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0;}" +
      ".simraiz .simbarra h1 button.marca{max-width:100%;min-height:40px;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left;}" +
      ".simbarra .menucel{display:inline-block;min-width:44px;min-height:40px;font-size:18px;}" +
      ".simbarra>*:not(h1):not(.menucel){display:none;}" +
      ".simbarra .bacerca .rotulo{position:static;width:auto;height:auto;clip:auto;margin-left:6px;}" +
      ".simbarra.menuabierto{flex-wrap:wrap;}" +
      ".simbarra.menuabierto>.modos{display:flex;width:100%;flex-wrap:wrap;}" +
      ".simbarra.menuabierto>select,.simbarra.menuabierto>button:not(.menucel){display:block;width:100%;max-width:none;padding:8px;}" +
      ".simbarra.menuabierto>select{flex-basis:100%;}" +
      ".simbarra.menuabierto>button[hidden]{display:none;}" +
      ".simcuerpo{flex:1;min-height:0;}" +
      ".simcinta .como{display:none;}" +
      ".simpaleta,.simprop,.siminf{display:none;}" +
      ".simacciones{display:flex;}" +
      ".simhoja:not([hidden]){display:flex;}" +
      ".pista:not([hidden]){display:block;}" +
      ".contadores{bottom:52px;}" +
      ".calc .deslizador{float:none;margin:0 0 6px;flex-wrap:wrap;}" +
      ".calc .deslizador .tenue{flex:1 0 100%;}" +
      ".calc .deslizador input{flex:1;width:auto;}" +
      ".simhoja .simprop{display:block;width:auto;flex:none;border:0;padding:0;overflow:visible;}" +
      ".simhoja .siminf{display:flex;height:auto;min-height:0;flex:none;border:0;padding:0;overflow:visible;}" +
      ".simhoja .siminf .cuerpoinf,.simhoja .siminf .cuerpoinf.sim{overflow:visible;}" +
      ".simhoja .siminf .tabs .espacio{display:none;}" +
      ".simhoja .simres{flex-direction:column;}" +
      ".simhoja .simres>*{width:100%;box-sizing:border-box;}" +
      ".simhoja .consola{max-height:160px;}" +
      ".simhoja .simprop>h2{display:none;}" +
      ".simhoja .simres .lado{order:-1;}" +
      ".simhoja .siminf .tabs>button{display:none;}" +
      ".simctrl input{width:100%;}" +
      ".simctrl .espacio{display:none;}" +
      ".banda-ok .ruta,.linpaso,.recorrido .cab{overflow-wrap:anywhere;flex-wrap:wrap;}" +
      ".simtools{flex-wrap:wrap;max-width:calc(100% - 16px);}" +
      ".simraiz .simtools button{padding:2px 8px;}" +
      ".simraiz input,.simraiz select{font-size:16px;}" +
    "}",
    ".simraiz h2,.simraiz h3{text-wrap:balance;}",
    ".simraiz dialog.acerca{width:min(620px,calc(100vw - 24px));max-width:none;max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);padding:0;border:1px solid var(--sim-borde);border-radius:12px;background:var(--sim-panel);color:var(--sim-texto);overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.35);}",
    ".simraiz dialog.acerca[open]{display:flex;flex-direction:column;}",
    ".simraiz dialog.acerca:not([open]){display:none;}",
    ".simraiz dialog.acerca.sinmodal{position:fixed;left:0;right:0;top:12px;margin:0 auto;z-index:50;}",
    ".simraiz dialog.acerca::backdrop{background:rgba(0,0,0,.55);}",
    ".simraiz dialog.confirmar .teclas{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;align-items:baseline;margin:0 0 14px;font-size:13px;}",
    ".simraiz dialog.confirmar .teclas span:nth-child(odd){white-space:nowrap;}",
    ".simraiz dialog.confirmar kbd{font-family:ui-monospace,Consolas,monospace;font-size:12px;background:var(--sim-fondo);border:1px solid var(--sim-borde);border-bottom-width:2px;border-radius:4px;padding:0 4px;}",
    ".simraiz dialog.confirmar .formatos{display:flex;gap:8px;margin:0 0 14px;}",
    ".simraiz dialog.confirmar .formatos button{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;text-align:left;}",
    ".simraiz dialog.confirmar .formatos small{color:var(--sim-tenue);font-size:12px;}",
    ".simraiz dialog.confirmar{box-sizing:border-box;width:min(420px,calc(100vw - 24px));max-width:none;padding:16px 18px;border:1px solid var(--sim-borde);border-radius:12px;background:var(--sim-panel);color:var(--sim-texto);box-shadow:0 12px 40px rgba(0,0,0,.35);}",
    ".simraiz dialog.confirmar:not([open]){display:none;}",
    ".simraiz dialog.confirmar.sinmodal{position:fixed;left:0;right:0;top:25vh;margin:0 auto;z-index:50;}",
    ".simraiz dialog.confirmar::backdrop{background:rgba(0,0,0,.55);}",
    ".confirmar h2{margin:0 0 6px;font-size:17px;}",
    ".confirmar p{margin:0 0 14px;font-size:13.5px;line-height:1.5;}",
    ".confirmar .botones{display:flex;justify-content:flex-end;gap:8px;}",
    ".simraiz dialog.confirmar button{padding:6px 16px;min-height:40px;}",
    ".simraiz dialog.confirmar button.limpiar{border-color:var(--sim-mal);color:var(--sim-mal);font-weight:600;}",
    ".acerca .cabacerca{display:flex;align-items:center;gap:12px;padding:12px 16px;background:var(--sim-cabecera);color:var(--sim-cabtexto);flex:0 0 auto;}",
    ".acerca .cabacerca .logo{width:40px;height:40px;}",
    ".acerca .cabacerca div{flex:1;min-width:0;}",
    ".acerca .cabacerca h2{margin:0;font-size:18px;}",
    ".acerca .cabacerca p{margin:0;font-size:12px;opacity:.85;}",
    ".acerca .cabacerca button.cerraracerca{background:transparent;color:var(--sim-cabtexto);border-color:rgba(255,255,255,.28);min-width:40px;min-height:40px;font-size:16px;}",
    ".acerca .cuerpoacerca{overflow:auto;overscroll-behavior:contain;padding:4px 16px 14px;font-size:13.5px;line-height:1.5;}",
    ".acerca .cuerpoacerca:focus-visible{outline:3px solid var(--sim-acento);outline-offset:-3px;}",
    ".acerca .cuerpoacerca h3{margin:14px 0 2px;font-size:14px;color:var(--sim-acento);}",
    ".acerca .cuerpoacerca p{margin:6px 0;}",
    ".acerca .cuerpoacerca ul{margin:4px 0;padding-left:18px;}",
    ".acerca .cuerpoacerca a{color:var(--sim-acento);overflow-wrap:anywhere;}",
    ".acerca .cuerpoacerca summary{cursor:pointer;color:var(--sim-tenue);}",
    ".acerca .licencia{font-size:12px;color:var(--sim-tenue);}",
    "@media (prefers-reduced-motion:reduce){.simraiz *,.simraiz *::before,.simraiz *::after{scroll-behavior:auto;transition:none !important;animation:none !important;}}",
    ".fantasma{position:fixed;pointer-events:none;opacity:.6;z-index:40;background:var(--sim-panel);border:1px dashed var(--sim-acento);border-radius:8px;padding:4px 8px;font-size:12px;}"
  ].join("\n");

  function inyectarCss() {
    if (document.getElementById("sim-estilos")) { return; }
    var el = document.createElement("style");
    el.id = "sim-estilos";
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  /* ---------------- Iconos SVG ---------------- */

  // Iconos de dispositivos: recuadro redondeado con el color del tipo y un glifo de trazo.
  // Los glifos de PC, servidor, firewall, internet, cámara, punto de acceso e IoT salen de
  // Tabler Icons (MIT, https://tabler.io/icons); router, switch y hub son los símbolos
  // clásicos de diagrama de redes, dibujados con la misma grilla de 24 y el mismo trazo.
  var TRAZOS_ICONO = {
    "pc": "<path d='M3 5a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-10'/><path d='M7 20h10'/><path d='M9 16v4'/><path d='M15 16v4'/>",
    "servidor": "<path d='M3 7a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-2'/><path d='M3 15a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3l0 -2'/><path d='M7 8l0 .01'/><path d='M7 16l0 .01'/>",
    "firewall": "<path d='M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12'/><path d='M4 8h16'/><path d='M20 12h-16'/><path d='M4 16h16'/><path d='M9 4v4'/><path d='M14 8v4'/><path d='M8 12v4'/><path d='M16 12v4'/><path d='M11 16v4'/>",
    "internet": "<path d='M6.657 18c-2.572 0 -4.657 -2.007 -4.657 -4.483c0 -2.475 2.085 -4.482 4.657 -4.482c.393 -1.762 1.794 -3.2 3.675 -3.773c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486c0 1.927 -1.551 3.487 -3.465 3.487h-11.878'/>",
    "camara": "<path d='M3 4a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1l0 -2'/><path d='M8 14a4 4 0 1 0 8 0a4 4 0 1 0 -8 0'/><path d='M19 7v7a7 7 0 0 1 -14 0v-7'/><path d='M12 14l.01 0'/>",
    "ap": "<path d='M12 12l0 .01'/><path d='M14.828 9.172a4 4 0 0 1 0 5.656'/><path d='M17.657 6.343a8 8 0 0 1 0 11.314'/><path d='M9.168 14.828a4 4 0 0 1 0 -5.656'/><path d='M6.337 17.657a8 8 0 0 1 0 -11.314'/>",
    "iot": "<path d='M5 6a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1l0 -12'/><path d='M9 9h6v6h-6l0 -6'/><path d='M3 10h2'/><path d='M3 14h2'/><path d='M10 3v2'/><path d='M14 3v2'/><path d='M21 10h-2'/><path d='M21 14h-2'/><path d='M14 21v-2'/><path d='M10 21v-2'/>",
    "router": "<circle cx='12' cy='12' r='10.5'/><path d='M12 5V19M5 12H19'/><path d='M9.8 7.2L12 5L14.2 7.2M9.8 16.8L12 19L14.2 16.8M7.2 9.8L5 12L7.2 14.2M16.8 9.8L19 12L16.8 14.2'/>",
    "olt": "<path d='M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -12'/><path d='M3 12h18'/><path d='M7 8h.01M11 8h.01M15 8h2'/><path d='M7 16h.01M11 16h.01M15 16h2'/>",
    "splitter": "<path d='M2 12h7'/><path d='M9 12l12 -8M9 12l12 -3M9 12l12 3M9 12l12 8'/><circle cx='9' cy='12' r='1.5'/>",
    "ont": "<path d='M3 15a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1l0 -4'/><path d='M7 17h.01M11 17h.01'/><path d='M16 14v-3'/><path d='M13.5 8.5a3.5 3.5 0 0 1 5 0'/><path d='M11 6a7 7 0 0 1 10 0'/>",
    "switch-l2": "<rect x='2' y='8.5' width='20' height='7' rx='2'/><path d='M6 12l0 .01M10 12l0 .01M14 12l0 .01M18 12l0 .01'/><path d='M7 4.5H17M14.5 2L17 4.5L14.5 7M17 19.5H7M9.5 17L7 19.5L9.5 22'/>"
  };
  var COLORES_ICONO = {
    "pc": ["#9fc5e8", "#0b5fa5"],
    "servidor": ["#c5cae9", "#283593"],
    "firewall": ["#f4b8a8", "#8f2d1a"],
    "internet": ["#dbe9f7", "#1a5fb4"],
    "camara": ["#d5a6bd", "#6a1b3a"],
    "ap": ["#e0ecf7", "#0b5fa5"],
    "iot": ["#c9daf8", "#0b5fa5"],
    "router": ["#f6d186", "#8a5a00"],
    "switch-l2": ["#b6d7a8", "#1a7f37"],
    "hub": ["#e0e0e0", "#555555"],
    "olt": ["#ffd8a8", "#8a4500"],
    "splitter": ["#eeeeee", "#555555"],
    "ont": ["#c8e6c9", "#1b5e20"]
  };

  // El borde, del color del tipo y atenuado, mantiene visible el recuadro claro sobre un lienzo claro.
  function recuadroIcono(fondo, color, ancho) {
    return "<rect class='ico-caja' x='" + (-ancho / 2) + "' y='-16' width='" + ancho + "' height='32' rx='9' fill='" + fondo +
      "' stroke='" + color + "' stroke-opacity='.55' stroke-width='1.2'/>";
  }

  function icono(tipo) {
    var clave = tipo === "router-8" ? "router" : tipo;
    if (!COLORES_ICONO[clave]) { clave = "iot"; }
    var col = COLORES_ICONO[clave];
    var ancho = tipo === "router-8" ? 52 : 38;
    var dibujo = tipo === "hub"
      ? "<text class='ico-texto' x='0' y='4' text-anchor='middle' font-size='11' font-weight='700' fill='" + col[1] +
        "' font-family='system-ui,sans-serif'>HUB</text>"
      : "<g class='ico-trazo' transform='translate(-13.2 -13.2) scale(1.1)' fill='none' stroke='" + col[1] +
        "' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'>" + (TRAZOS_ICONO[clave] || TRAZOS_ICONO.iot) + "</g>";
    return "<g class='ico ico-" + clave + "'>" + recuadroIcono(col[0], col[1], ancho) + dibujo + "</g>";
  }

  // Marca de OpenRedLab en blanco para la barra oscura (img/openredlab-marca-blanco.png,
  // 64 px), embebida para que el archivo siga funcionando solo y sin conexión.
  var LOGO_BLANCO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAP1klEQVR42t1be3AdV3n/fbt7H9K90pVl6foV7HGIgdRDMiEh0AkDcfqKIQ1JqEMzUEJLmgY6A20oMdQlkkjrgZCEphQySSE0lNc4nRCIjSe0wU4TTEycB4xxbFPHsh6RX4ktWZau7t2zv/5xvyMfr3clWZYYl53Zufs4e875vvN9v+91LvAbPkgKST/p3SYgICD4bT1IBs7175C859BV1z3c5+XX7F2yZP74O8D/bSPcd67bSH6BxlRIcuiqaznsN/KV1gUH+kvlv9mN83LKBI+AN9tz82aZcI+kJyKGZEDyowCeB3AbyCyA6nFjaq8KqiDLBcGXis1DW/tL5WsFiASICPizqRbebOq5iEQiEpG8EsAWAF8F8DoAtfoiIwDpe2BgADMURVVfeGFe8Mj+lnkbXiktuFgAIwBnCx+8WSA8EBHqql9I8hEAGwG8VQk3AAKMEyOIIgCgiEhQBcIRspYD3i0IfzbQ1PaVntbWRSuAUADOND54M6nnSnhIch7JuwE8A+BaJdoS7o5JgJZ8yxNfAH+YUa0G+A2e97Gs8V84UGr/u904LyeAmUl88GZYzzMkPw7gBQC3AsgBCHUcT8XeHgaAHwRBQNBInRkgQIoIIIEAPAZWjUh7g+d9sdg8+PP+4tz3WnyYCbXwZkDcrZ6/R/X8XgALHD13RVbGpcH3AwCVWmWsuznIZETEJxCSKhkCQEQgkonAaIis+oILcr736IHm9h/0trRfaNViU12ypnXIdO25iIR6fQGAzwF4r76uKdHxvqnEZ/R+I4Dbf1Uu72xl5hMIa7c2QloHSUq9nV0cEQggBAkjBIoiQQUcg8iXUZMvLjh+4KD1H/Tb2WGA6rnR63YAqwH8NYC8irokSFWkhGf1/kUAd4jII1aSRIQvt8xfkqP5jIjclIf4x2hCEBCIB08EqPNA1cQQCEriySj5Csi1O4cO3b8CCC02SH3cmWEAyXqndVEPANwE4B8ALHJWNgmdQwfxXwFwJ4D7RKRqCdeVE/F9whgMtM67FIZdAXhlBEGFUQ2AL+LV25PjswJofPGyjRBUwGeN8LOLjhx63LrVl6sJnTYD6tIIz1n1qwB0ArhYm1RPNmknAZwoU44D+BcA/ywiBy3hytQ3qmTsEpHKtptvzlzywAM1AOhrmnu1J15ngycXHY+ISFAFJKivA+vyoJOKgKhBJAMCEfjwmBd2LTly5FfTVYsk9/Uiko/yxFElGZKMYmdIsua0+y7J5U4/Gf39fZK/1LYRyf8l+VcAwI6OwIrxdiDbU2r/VH9z28CRUpn7mtujnlJ7raelHPW0lE1PS9n0lNqj3lK76Sm113qa22pHSmXub247vr9UXruzuKDNSliatZA0kVdxnw/g0wA+qisVahN/EoDbDKBDRP7HDYLUR3gbgKe0bRSzRh8WkYdI+gp9BgD2FMrzsp5Z44vckve8zDEylDoseGJVQmANqSHE4kMvEHUuGDz84LiqxVRCJiD+RgCfBzDfATI/9l2c8B0A/klEvuNIEbU/2+9GAFcCqChTRS1HAOBlAMv1HiKCTYC/QhnfX2p7iw/pCiBXGQHGIlYh8GVcHywbQBAmEMkWBThGbgiy+NOvHjo00gnQZYIkoTzJdwPYMIlZs54dABwCcBeAfxWRkQTssHrfAGAXgHOUqeJM2voIy0Vkt2WYXTkAnpWI/lL5GmHU1SBywUj9oyqBQOIkCSJEUTjPC/L7o+jOJUMHV28CghUnJPkUk2W/fr9OqpIAckYnHwAYVcIvEpE7lXjrEicBj3WJ6XiF7m+ofcYnRdcFXjR48NFdQ4W3jUb8pAAHm8XLql0wBF1KPED8o4wiklcAwOUxQPQSdBmOaCa9D1QivgfgUhH5lIj0a7grSYTr6vsiUgXwE+235jQZ02dbRaTXXf0YI8ZD5BXYV1l47PA9oW/eMmzM/T7rliAiaW0rCIFABPBwwn5OyRU2MaLpANbzAFaIyA0isl0J9wAYa9fTDQtF/YdfA2hw3jUAGATwSW0jk5ioiKRsAoLFr73Wf86xw7cY4dsrUbQ5A/EIRhE5rj8T2XvvND1GD8AtIrJZA59xkLO2PS3fZ1dURAYAvBPAfapiIYBvAvhdEXlO25g006zSQRHh5STZ0eFtAzJLBg8/V43895PRcQ/0RUhQFcIiSMIRnAZjbA+hQ7hx0D4nIiOuJUlRBRGR/QA+RnIFgDYRuTHuaqdYJzteEcDo+H1HB9jV5Q36o+FRZisBpGjBQERDzBQhSGNA4BAtMdASZyItAG4HsBJAI8kdAO4SkScmY4ITHgvJgoJfNIlfcjWAvwVwHoDjJB8FsFZEhiCCPlIoahJF6FnKBfBTXOKpMCBREkiWAPwXgEucd4sBXEnyGhH5QdqKKlYYi1cAbEgtaQEYyQ8D+Ebs9WoA7yD5B+J5o8MsSk5qAGR81eo+syAtJPCmGCO4wGRX6eNK/KhjGsf03b26qolExQA2nGDlRftoBXC3tq86jtkogMtgzEdAIrN8sc/IdlwnGwIIqGm302dAEttsV7+n1xntR/TaAFgC4Fx97icQhXWAH9Vq5ahWa8Njj/kp0uZrH28G0Op4nVaFAgARRFYCQOPoqIp9hDoAimVCJJLM5CDFD8hMoAJuG5lgVdscrAjGzWRnp6jbZ5jJPAigKO973wgAoLPTc8yl7yRdFjhxSCodEkVq861PSBIIcyL5MWHxdCTAS5AAiYnqVn0WOn6CcSb0Q5IdJMsiEooICYh0dUUCsCff8s4+kb39IjsGvMYrAEC6uqKOugttk6tlkmsBPOQsVuSc9Xwj+SQAeLk5Kokk6ukyf45IfpToo8jnebIqpyc+SG7UcNaGq8Y5l2ubRST3Mfn4MskX9Po1kp/gSy81QQR7ykvnDWQKGw9nCxzKlzicL/FIrsj9+eZNu0rlcyEC7tlTInkryaPaxxaSX0sZayePHp0DEXS3LV6wr7ntcF+pnYMtZQ40l48OlNrv2NG0cK4TU+BMGXC+0/5ckt8juZ/kEMlnSd5gY3+SN5PsthMd3rRp/l6/4afDuWb2ZQtj/dniWF+2ONaXLYwN55o4EDTu6F+9erEht+s3u0h+0OIGyZtI/kLHOkjyWyTPsZnDHY1tC3qa2jhQmlc70DLvvn3N7a+3c103lXqCw4DHExhgEx5vSih0ziG5KKUIWmClsobkl7pzjTcdzxbZky2O9maLpi9bMH2ZgunNFKLebGF0JN/Ml4Ls35O8I6xUPsN6+SwpQXMOybnjxK1a5QPAvoa5C7uL7d/eV2q7eFoVZ4cBP05hQI3kG9x6QNz1tfc2be6+6/YaNr6WKZjebKHamy2Y3mzB9GYKpidTiHoyhdrBbNHszRS2TZCZ8pNcYwd9xa0wd0zB1fdO87nrEUJjAKPEeq4f7wCZkPS5bp3vB/68sB7SSqwzCgjDyPOI1r3vujFP0mdHh+c6Uu5YNvJ0vU1FP4+aO+iaQmbYm8QTnJABrmeX5PaOHw884Mn11xuIDHn1kJY4JVITBiIRPO/o0icfqmDzZkFnZ+pYaZGnDZmnmvs83YoK03xKC1TuxBxXuEay0C25x/OZ7LtGwKoA/ok8Xj2X1yh+ZrgabiCZE5GxpAApaZzZKI0x4V5ieYF4KZxuSOzUC5tpzF0Aetq3bH78SFjZPsfz8qwnREKAIQS1liDIv1qt7G7duH4jgJ4wDNeQzGgftk+JjSNpIfO0C536+2QMBEO9HyG5xAFBcb5tItkU6++DaiJJY75LsnVnLrd0f7Zp65FckcONJR5raOFgtsiBfOkXv87lziNZNmH42LiNJ1fG+lzoWoC0WMMybKYYYBwGLI6hfas6Kf0kB0h+k+R7SP5Ev3nR5uPssQrwexpK1/QCq7uB27obSn/yo3ol2Z3LNSR7tY//IHkdyU3qAxxW/6Mcm8sykneTfF2a5ZgqAzZPUQJyJH+a4qG9qo6QuCvi1vVJ3kbys9Z4EfBci0KySPJzJMdSxthKMu8w4M3O2LdrvuIk2jCFUhhIPpUiAcMxh2elPq8ok0JlkiH5lw7h/kmYUc/j+6ZafZXV6sj2VauyrCdGJMX+36N9jjjjjOrY1zntlseY9TLJv3B9k+nmA9KswBudOqA9rWU5VweO23LaNLeXyRxAJnN4+bp1pxQxnY1VPoDXO32LEw4bAOfHQnVPf6sAlgL4OoAtJC9LkgTvDK3DLo3Z6Zx2R8huJZwTbJTMWMsyQTLVAOiORZ7WGvkAdsbmLY6JDzXxeqkWZ3mmEhCpTbdi/QSAp3UrjK9nA4BfAvhPFbl4SsyViMDmFfTZKXsLtI+vABjRvm2SJa8p+h8585FYAuZE0uTUQsxpp8QiAI0A5utk7Ypcjfr2t726Ut8A8IcicizBMbK+wQqSz+j+gnYA20hebW1+LJUuIrJb64k/03L7EQAPA/hjW1TRObXHslYunTwdEHxGQSSMlb4jkrtJXp/wbY5kPs0+O0B0mQNUxrEwJPlHKUGPxCLBcsL4q0judfq04bst1z8zkd8QZ8DWlGjQOJPdTPLyhG/9FA8t7mOMOpOs6LPnJ/DwvJQ5v53kfzvzMrEcxmkxwE5yi3JxLJYMsZJQdQb8ls0RxHMBCcxp0URGFFslK12Dmv9LJDiWZ1hG8kFHgmrOHF0G2M0cT03FCtj7DQ6YmIQ2gbPr8wOqw2tJznESmX5KzTGaAGuMUzRlXH00vC6R7ATwHIA/d7DIT8hmR052ef2k5UA1UaLe1f2xLTG1hC0xJiYNe0jeYlfKJk1iGPB9x6u0W2pG9Nn6WNuTvte+98TmFSWctdi87iOZTVOviRhyBcmnYwOaKTDiWd046QYmvjL3TSQPJLi1B0meP55AOdkTXEny59OYx9MuTp3JJqmPOMnNiTgfxlzR7+tGyvgmqWUkH9JobxfJfye5zG3jbM5aP4XNWVFsc9bLJD/kAvO0meB00kryH51UtUlRCzuZmoP2d+mGq7hJC1JAcyHJex1m1iYh3DhBUIfWLSf8e86ZSMNSkl/XwdMm5yKwbTeguf6ckzYXN3lKslHbHNRvognEPXQsgCH5bzZSPaNVn2xztHP/DpJPpOiliV27avGiG8HFkic7pqHnP9Std65Uzd4fr+KpcJJ/pt7hZPgQn/h6kpeqZ+g6MmMp4h7/fpvuXJ1+BuhM1cLBhyaSa7QMxpj4RwnFlVqCFXABLr7yLuH71Bxm4qYSZ8E/wiw+hAn4YBLAy/UsTQrA2b6G1NmaO2t6PoP48FanvuiubppOJwFcNbbneNlE7vbZwog4PtwQA7axFILT9HyzbqT6zQDcTP9f0DFtq0kemsR/cAnfTfJDM5LrP4v+MbpYffKagw81R/+tI/Np3QY3c47MWY4PViq+NquOzFnCCD9W+Pi2SsUl/+/0/AzxYWZremdw/B/fd5+6XlnaRAAAAABJRU5ErkJggg==";

  /* ---------------- Construcción del DOM ---------------- */

  function el(tag, clase, html) {
    var n = document.createElement(tag);
    if (clase) { n.className = clase; }
    if (html !== undefined) { n.innerHTML = html; }
    return n;
  }

  function boton(texto, clase) {
    var b = document.createElement("button");
    b.type = "button";
    if (clase) { b.className = clase; }
    b.textContent = texto;
    return b;
  }

  // Ids únicos para asociar cada <label> con su control.
  var contadorCampos = 0;
  function idCampo(base) {
    contadorCampos += 1;
    return "sim-" + base + "-" + contadorCampos;
  }

  function etiqueta(texto, control) {
    var lab = document.createElement("label");
    lab.textContent = texto;
    if (!control.id) { control.id = idCampo("campo"); }
    lab.htmlFor = control.id;
    return lab;
  }

  // Foco estable al redibujar: los paneles se vacían con innerHTML, así que
  // antes se anota qué control tenía el foco y después se lo vuelve a buscar,
  // por su data-foco o por tipo y nombre (los ids de idCampo cambian en cada
  // dibujo). Si ya no existe, el foco queda en el panel y no en <body>.
  function firmaFoco(n) {
    var nombre = n.getAttribute("aria-label") || n.name || "";
    if (!nombre && n.id) {
      var lab = document.querySelector("label[for='" + n.id + "']");
      if (lab) { nombre = lab.textContent; }
    }
    if (!nombre && n.tagName === "BUTTON") { nombre = n.textContent; }
    return n.tagName + "|" + nombre;
  }

  function enfocables(cont) {
    return cont.querySelectorAll("button,input,select,textarea,a[href],[tabindex]");
  }

  function claveFoco(cont) {
    var a = document.activeElement;
    if (!cont || !a || a === cont || !cont.contains(a)) { return null; }
    var f = a.getAttribute("data-foco");
    if (f) { return { foco: f }; }
    var firma = firmaFoco(a), lista = enfocables(cont), n = 0;
    for (var i = 0; i < lista.length && lista[i] !== a; i++) {
      if (firmaFoco(lista[i]) === firma) { n += 1; }
    }
    return { firma: firma, n: n };
  }

  function restaurarFoco(cont, clave) {
    if (!cont || !clave) { return; }
    var a = document.activeElement;
    // Un panel que ya enfocó algo a propósito (p. ej. el campo recién agregado) manda.
    if (a && a !== document.body && cont.contains(a)) { return; }
    var dest = null, i;
    if (clave.foco) {
      var conClave = cont.querySelectorAll("[data-foco]");
      for (i = 0; i < conClave.length; i++) {
        if (conClave[i].getAttribute("data-foco") === clave.foco) { dest = conClave[i]; break; }
      }
    } else {
      var lista = enfocables(cont), n = 0;
      for (i = 0; i < lista.length; i++) {
        if (firmaFoco(lista[i]) !== clave.firma) { continue; }
        dest = lista[i];
        if (n === clave.n) { break; }
        n += 1;
      }
    }
    if (!dest || dest.disabled) {
      dest = cont;
      if (!cont.hasAttribute("tabindex")) { cont.setAttribute("tabindex", "-1"); }
    }
    try { dest.focus({ preventScroll: true }); } catch (e) { /* sin foco: se sigue igual */ }
  }

  function conFoco(cont, dibujar) {
    var clave = claveFoco(cont);
    dibujar();
    restaurarFoco(cont, clave);
  }

  // Pestañas con el patrón ARIA: sólo la activa entra en el orden de Tab, y
  // las flechas, Inicio y Fin pasan de una a otra eligiéndola. Devuelve el id
  // que tiene que llevar el panel.
  function armarPestañas(lista, pares, activa, base, alElegir) {
    var idPanel = "sim-panel-" + base;
    var botones = [];
    pares.forEach(function (p, i) {
      var sel = p[0] === activa;
      var b = boton(p[1], sel ? "activo" : "");
      b.id = "sim-tab-" + base + "-" + p[0];
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(sel));
      b.setAttribute("aria-controls", idPanel);
      b.setAttribute("data-foco", "tab-" + base + "-" + p[0]);
      b.tabIndex = sel ? 0 : -1;
      b.addEventListener("click", function () { alElegir(p[0]); });
      b.addEventListener("keydown", function (ev) {
        var j = -1;
        if (ev.key === "ArrowRight") { j = (i + 1) % pares.length; }
        else if (ev.key === "ArrowLeft") { j = (i - 1 + pares.length) % pares.length; }
        else if (ev.key === "Home") { j = 0; }
        else if (ev.key === "End") { j = pares.length - 1; }
        if (j < 0) { return; }
        ev.preventDefault();
        ev.stopPropagation();
        botones[j].focus();
        alElegir(pares[j][0]);
      });
      botones.push(b);
      lista.appendChild(b);
    });
    return idPanel;
  }

  // El panel de un grupo de pestañas, anunciado con el nombre de la activa.
  function marcarPanel(panel, idPanel, base, activa) {
    panel.id = idPanel;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", "sim-tab-" + base + "-" + activa);
  }

  // Los campos de direcciones: teclado numérico con punto en el celular y sin
  // autocompletado ni corrector, que en una IP sólo estorban.
  function campoDireccion(input, nombre) {
    input.setAttribute("inputmode", "decimal");
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");
    if (nombre) { input.name = nombre; }
  }

  /* Las animaciones de la red (el paquete, el DORA, las colisiones) son parte de la explicación: van
   * siempre, aunque el sistema pida reducir el movimiento, salvo que se desmarque «Animar». Las
   * transiciones de la interfaz sí respetan la preferencia del sistema (regla CSS). */
  function sinAnimacion() { return S.animacion === false; }

  function activarAnimacion(valor) {
    S.animacion = valor;
    guardarPreferencia(CLAVE_ANIMACION, valor ? "si" : "no");
    // Al apagarla, lo que se esté moviendo salta a su cuadro final; al prenderla, la próxima prueba ya anima.
    if (!valor) { quedarEnElFinal(); }
    registrar("animacion", valor ? "Animación activada." : "Animación desactivada.");
    renderInferior();
  }

  // Corta el movimiento sin borrar nada: queda lo mismo que se vería sin animar, y las listas siguen respondiendo.
  function quedarEnElFinal() {
    try {
      if (animador.activo) { animador.miToken++; animador.terminar(); }
      if (pingRespaldo && !pingRespaldo.terminado) {
        S.animToken++;
        pingRespaldo.terminado = true;
        dibujarFinPing(pingRespaldo.res);
      }
      if (dhcpAnim.activo) {
        dhcpAnim.token++;
        dhcpAnim.activo = false;
        dhcpAnim.pausado = false;
        dhcpAnim.i = dhcpAnim.msgs.length - 1;
        dibujarMensajeDhcp(dhcpAnim.i);
        avisarEstadoDhcp();
      }
      if (colAnim.activo) {
        colAnim.token++;
        colAnim.activo = false;
        colAnim.pausado = false;
        dibujarFaseColision(colAnim.i, 1);
        avisarEstadoColision();
      }
    } catch (e) { registrar("animacion", "Error al detener la animación: " + e.message); }
  }

  function interruptorAnimacion() {
    var chk = document.createElement("input");
    chk.type = "checkbox"; chk.checked = !sinAnimacion();
    chk.setAttribute("data-foco", "animar");
    chk.addEventListener("change", function () { activarAnimacion(chk.checked); });
    var lab = el("label", "enlinea animar");
    lab.appendChild(chk);
    lab.appendChild(document.createTextNode(" Animar"));
    lab.title = "Muestra en el lienzo el recorrido en movimiento. Desmarcada, queda sólo el punto final. Se recuerda en este navegador.";
    return lab;
  }

  function anunciar(texto) {
    if (S.anuncio) {
      S.anuncio.textContent = "";
      S.anuncio.textContent = texto;
    }
  }

  function iniciar(contenedor, topologiaInicial) {
    inyectarCss();
    S.raiz = (typeof contenedor === "string") ? document.querySelector(contenedor) : contenedor;
    if (!S.raiz) { throw new Error("UI.iniciar: contenedor no encontrado"); }
    S.raiz.innerHTML = "";
    S.raiz.classList.add("simraiz");
    S.inicioMs = Date.now();

    // Primer Tab: saltear la cabecera y la paleta e ir directo al lienzo.
    var saltar = el("a", "saltar", "Saltar al lienzo");
    saltar.href = "#sim-lienzo";
    saltar.addEventListener("click", function (ev) {
      ev.preventDefault();
      if (S.svg) { S.svg.focus(); }
    });
    S.raiz.appendChild(saltar);

    var barra = el("div", "simbarra");
    var bMenu = boton("☰", "menucel");
    bMenu.setAttribute("aria-label", "Menú");
    bMenu.setAttribute("aria-expanded", "false");
    bMenu.addEventListener("click", function () {
      var abierto = barra.classList.toggle("menuabierto");
      bMenu.setAttribute("aria-expanded", String(abierto));
    });
    barra.appendChild(bMenu);
    // El logo y el nombre abren «Acerca de».
    var titulo = el("h1", "");
    var bMarca = boton("", "marca");
    bMarca.innerHTML = "<img class='logo' src='" + LOGO_BLANCO + "' alt=''>OpenRedLab <span class='subtitulo'>Simulador de Redes</span>" +
      "<span class='oculto-visual'>: acerca de</span>";
    bMarca.title = "Acerca de OpenRedLab";
    bMarca.setAttribute("aria-haspopup", "dialog");
    bMarca.addEventListener("click", abrirAcerca);
    titulo.appendChild(bMarca);
    barra.appendChild(titulo);
    S.barra = barra;
    var modos = el("div", "modos");
    modos.setAttribute("role", "group");
    modos.setAttribute("aria-label", "Modo de trabajo");
    [["topologia", "Topología"], ["subredes", "Subredes"], ["desafio", "Desafío"], ["docente", "Docente"]].forEach(function (par) {
      var b = boton(par[1], par[0] === S.modo ? "activo" : "");
      b.setAttribute("data-modo", par[0]);
      b.setAttribute("aria-pressed", String(par[0] === S.modo));
      b.addEventListener("click", function () { setModo(par[0]); });
      modos.appendChild(b);
    });
    barra.appendChild(modos);
    var selEjemplo = document.createElement("select");
    selEjemplo.setAttribute("aria-label", "Topologías de ejemplo");
    selEjemplo.innerHTML = "<option value=''>Ejemplos…</option>";
    Escenarios.EJEMPLOS.forEach(function (e) {
      var op = document.createElement("option");
      op.value = e.id; op.textContent = e.nombre + " — " + e.descripcion;
      selEjemplo.appendChild(op);
    });
    selEjemplo.addEventListener("change", function () {
      if (!selEjemplo.value) { return; }
      var ej = ejemploDe(selEjemplo.value);
      if (ej) { abrirEjemplo(ej); }
      selEjemplo.value = "";
    });
    barra.appendChild(selEjemplo);
    var bNueva = boton("Nueva red", "enedicion nuevared");
    bNueva.title = "Quita todos los equipos del lienzo. Antes pregunta.";
    bNueva.setAttribute("aria-haspopup", "dialog");
    bNueva.addEventListener("click", pedirNuevaRed);
    barra.appendChild(bNueva);
    barra.appendChild(el("span", "espacio"));
    barra.appendChild(el("span", "enpres", "Modo presentación"));
    var bImp = boton("Importar", "enedicion");
    bImp.addEventListener("click", importarPorArchivo);
    var bExp = boton("Exportar", "enedicion");
    bExp.addEventListener("click", exportarActual);
    // Sólo en modo Docente: la versión del alumno, con las fallas aplicadas
    // y sin la lista de fallas ni el modo.
    var bAlu = boton("Exportar para el alumno", "enedicion");
    bAlu.hidden = true;
    bAlu.addEventListener("click", exportarParaAlumnoActual);
    S.botonAlumno = bAlu;
    var bTema = boton("Tema oscuro", "enedicion");
    bTema.setAttribute("aria-pressed", "false");
    bTema.addEventListener("click", alternarTema);
    S.botonTema = bTema;
    aplicarTema(S.tema || leerPreferencia(CLAVE_TEMA, [TEMA_INICIAL, "claro"]));
    S.animacion = leerPreferencia(CLAVE_ANIMACION, ["si", "no"]) === "si";
    S.verContadores = leerPreferencia(CLAVE_CONTADORES, ["si", "no"]) === "si";
    var bPres = boton("Presentación (F)");
    bPres.setAttribute("aria-pressed", "false");
    bPres.addEventListener("click", alternarPresentacion);
    S.botonPres = bPres;
    barra.appendChild(bImp); barra.appendChild(bExp); barra.appendChild(bAlu);
    // En la barra va sólo el icono, para que no pase a otra fila; en el menú del celular, con su nombre.
    var bAcerca = boton("", "enedicion bacerca");
    bAcerca.innerHTML = "<span aria-hidden='true'>ⓘ</span><span class='rotulo'>Acerca de</span>";
    bAcerca.title = "Acerca de";
    bAcerca.setAttribute("aria-haspopup", "dialog");
    bAcerca.addEventListener("click", abrirAcerca);
    barra.appendChild(bTema); barra.appendChild(bPres); barra.appendChild(bAcerca);
    S.raiz.appendChild(barra);

    S.cinta = el("div", "simcinta");
    S.cinta.setAttribute("role", "note");
    S.cinta.hidden = true;
    S.raiz.appendChild(S.cinta);

    var cuerpo = el("main", "simcuerpo");
    var pal = el("div", "simpaleta");
    pal.setAttribute("aria-label", "Paleta de dispositivos");
    var cab = el("div", "palcab");
    cab.appendChild(el("h2", "titulopal", "Dispositivos"));
    pal.appendChild(cab);
    var grilla = el("div", "palgrid");
    TIPOS.forEach(function (t) {
      var item = boton("", "palitem");
      item.setAttribute("data-tipo", t.tipo);
      item.innerHTML = "<svg viewBox='-24 -20 48 40' aria-hidden='true' focusable='false'>" + icono(t.tipo) + "</svg>" +
        "<span class='etiqueta'>" + escapar(t.etiqueta) + "</span>";
      item.setAttribute("aria-label", "Agregar " + t.etiqueta);
      item.addEventListener("pointerdown", function (ev) { arrastrePaleta(ev, t.tipo, item); });
      item.addEventListener("click", function (ev) {
        // Desde el teclado (detail 0) el equipo se coloca en el centro de la
        // vista: no hace falta puntero para agregar un dispositivo.
        if (ev.detail === 0) { colocarEnCentro(t.tipo); return; }
        armarColocacion(t.tipo, item);
      });
      grilla.appendChild(item);
    });
    pal.appendChild(grilla);
    pal.appendChild(el("h2", "titulopal", "Cable"));
    var selCable = document.createElement("select");
    selCable.id = idCampo("tipo-cable");
    selCable.innerHTML = "<option value='ethernet'>ethernet (cobre)</option><option value='fibra'>fibra</option><option value='wireless'>wireless</option>";
    selCable.addEventListener("change", function () { S.cableTipo = selCable.value; S.herramientaCable = true; S.herramientaFalla = null; renderLienzo(); });
    S.selectCable = selCable;
    // El título "Cable" ya lo nombra a la vista; el rótulo queda para lectores de pantalla.
    var labCable = etiqueta("Tipo de cable", selCable);
    labCable.className = "sololector";
    pal.appendChild(labCable);
    pal.appendChild(selCable);
    var bCable = boton("Conectar con un cable", "herramienta");
    bCable.title = "Hacé clic en dos puertos para unirlos. También se empieza tocando un puerto; tocar un equipo o Esc cancela";
    bCable.setAttribute("aria-pressed", "false");
    bCable.addEventListener("click", function () {
      S.herramientaCable = !S.herramientaCable; S.cableOrigen = null;
      if (S.herramientaCable) { S.herramientaFalla = null; }
      bCable.classList.toggle("activo", S.herramientaCable);
      bCable.setAttribute("aria-pressed", String(S.herramientaCable));
      registrar("cable", S.herramientaCable ? "Herramienta de cable activada (" + S.cableTipo + ")." : "Herramienta de cable desactivada.");
      renderLienzo();
    });
    pal.appendChild(bCable);
    S.botonCable = bCable;
    pal.appendChild(el("p", "leyenda", "Cobre: lleno · fibra: grueso · wireless: puntos. Verde: activo · rojo y cortado: caído. Troncal: doble línea; acceso: el color de su VLAN."));
    pal.appendChild(el("h2", "titulopal", "Fallas en vivo"));
    var bCortar = boton("Cortar cable", "herramienta");
    bCortar.title = "Clic en un cable para cortarlo; otro clic lo restaura (Esc sale)";
    bCortar.setAttribute("aria-pressed", "false");
    bCortar.addEventListener("click", function () { alternarModoFalla("enlace"); });
    var bApagar = boton("Apagar equipo", "herramienta");
    bApagar.title = "Clic en un equipo para apagarlo; otro clic lo enciende (Esc sale)";
    bApagar.setAttribute("aria-pressed", "false");
    bApagar.addEventListener("click", function () { alternarModoFalla("equipo"); });
    var bRestaurar = boton("Restaurar todo");
    bRestaurar.addEventListener("click", restaurarTodasLasFallas);
    // Cortar y apagar van lado a lado: la paleta entra entera con una ventana de altura común.
    var filaFallas = el("div", "filafallas");
    filaFallas.appendChild(bCortar); filaFallas.appendChild(bApagar);
    pal.appendChild(filaFallas); pal.appendChild(bRestaurar);
    var leyFallas = el("p", "leyenda", "");
    leyFallas.setAttribute("aria-live", "polite");
    pal.appendChild(leyFallas);
    S.leyendaFallas = leyFallas;
    S.botonCortar = bCortar; S.botonApagar = bApagar; S.botonRestaurar = bRestaurar;
    var bCol = boton("Colapsar");
    bCol.setAttribute("aria-expanded", "true");
    bCol.addEventListener("click", function () {
      var colapsada = pal.classList.toggle("colapsada");
      // Colapsada mide 60 px: "Expandir" no entra, va el símbolo con su nombre accesible.
      bCol.textContent = colapsada ? "»" : "Colapsar";
      bCol.title = colapsada ? "Expandir la paleta" : "";
      bCol.setAttribute("aria-label", colapsada ? "Expandir la paleta" : "Colapsar la paleta");
      bCol.setAttribute("aria-expanded", String(!colapsada));
    });
    cab.appendChild(bCol);
    cuerpo.appendChild(pal);
    S.paleta = pal;

    var zona = el("div", "simlienzo");
    // Nombres de equipos y puertos, IP y MAC: el traductor del navegador no los toca. El atributo va en
    // el contenedor HTML (el SVG lo hereda) y la clase notranslate, en el propio SVG.
    zona.setAttribute("translate", "no");
    var svgNS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "lienzo notranslate");
    svg.id = "sim-lienzo";
    svg.setAttribute("tabindex", "0");
    svg.setAttribute("role", "application");
    svg.setAttribute("aria-label", "Lienzo de la topología. Flechas: desplazar. Más y menos: zoom. Tab recorre equipos y enlaces.");
    var mundo = document.createElementNS(svgNS, "g");
    var cEn = document.createElementNS(svgNS, "g");
    var cNo = document.createElementNS(svgNS, "g");
    var cAn = document.createElementNS(svgNS, "g");
    var cAs = document.createElementNS(svgNS, "g");
    mundo.appendChild(cEn); mundo.appendChild(cNo); mundo.appendChild(cAn); mundo.appendChild(cAs);
    svg.appendChild(mundo);
    zona.appendChild(svg);
    var tools = el("div", "simtools");
    [["deshacer", "Deshacer"], ["rehacer", "Rehacer"], ["menos", "−"], ["porc", "100%"], ["mas", "+"], ["ajustar", "Ajustar"]].forEach(function (par) {
      var b = boton(par[1]);
      b.setAttribute("data-h", par[0]);
      b.setAttribute("aria-label", par[0] === "menos" ? "Alejar" : par[0] === "mas" ? "Acercar" : par[0] === "porc" ? "Restablecer zoom al 100%" : par[1]);
      b.addEventListener("click", function () { accionLienzo(par[0]); });
      tools.appendChild(b);
    });
    // Dominios de colisión y de broadcast pintados sobre los cables.
    var selDom = document.createElement("select");
    selDom.setAttribute("aria-label", "Mostrar dominios");
    [["", "Dominios: no mostrar"], ["colision", "Dominios de colisión"], ["broadcast", "Dominios de broadcast"], ["redes", "Redes IP"]].forEach(function (o) {
      var op = document.createElement("option"); op.value = o[0]; op.textContent = o[1]; selDom.appendChild(op);
    });
    selDom.title = "Colisión: lo cortan los switches (cada puerto es uno); un hub y una celda inalámbrica lo comparten. Broadcast: lo cortan los routers. Redes IP: la red de cada segmento, según las IP configuradas.";
    selDom.addEventListener("change", function () {
      S.verDominios = selDom.value || null;
      S.redResaltada = null;
      // En el celular la leyenda arranca plegada: no tapa la red.
      if (S.verDominios === "redes") { S.leyendaRedesPlegada = esCelular(); }
      registrar("dominios", !S.verDominios ? "Se ocultan los dominios." : S.verDominios === "redes" ? "Se muestran las redes IP de cada segmento." :
        "Se muestran los dominios de " + (S.verDominios === "colision" ? "colisión." : "broadcast."));
      renderLienzo();
    });
    tools.appendChild(selDom);
    // Rótulos de los puertos: el nombre de cada interfaz. A qué lleva se ve en el cartel del puerto.
    var selPuertos = document.createElement("select");
    selPuertos.setAttribute("aria-label", "Rótulos de puertos");
    [["", "Puertos: sin rótulos"], ["nombre", "Puertos: nombre"]].forEach(function (o) {
      var op = document.createElement("option"); op.value = o[0]; op.textContent = o[1]; selPuertos.appendChild(op);
    });
    selPuertos.value = S.rotulosPuertos;
    selPuertos.title = "Muestra el nombre de cada puerto. A qué equipo lleva se ve al pasar sobre el puerto.";
    selPuertos.addEventListener("change", function () {
      S.rotulosPuertos = selPuertos.value;
      guardarPreferencia("simuladorRedes.rotulosPuertos", S.rotulosPuertos);
      renderLienzo();
    });
    tools.appendChild(selPuertos);
    var bOrdenar = boton("Ordenar", "ordenar");
    bOrdenar.title = "Acomoda la red por niveles, desde internet hacia los equipos (se puede deshacer)";
    bOrdenar.addEventListener("click", ordenarRed);
    tools.appendChild(bOrdenar);
    var bImagen = boton("Exportar imagen", "exportarimagen");
    bImagen.title = "Baja la red como imagen PNG o SVG, sin los paneles, para un informe";
    bImagen.setAttribute("aria-haspopup", "dialog");
    bImagen.addEventListener("click", pedirImagen);
    tools.appendChild(bImagen);
    var cuentaDom = el("span", "cuentadom");
    tools.appendChild(cuentaDom);
    S.cuentaDominios = cuentaDom;
    zona.appendChild(tools);
    // Abajo a la derecha se apilan la leyenda de redes IP y la de cables (ésta, sólo al proyectar).
    zona.appendChild(armarContadores(selDom));
    var leyendas = el("div", "leyendas-der");
    zona.appendChild(leyendas);
    S.leyendas = leyendas;
    // La barra cambia de alto al angostarse la ventana o al aparecer la cuenta de dominios.
    if (window.ResizeObserver) { new ResizeObserver(ajustarAltoLeyendas).observe(tools); }
    S.leyendaRedes = el("div", "leyenda-redes");
    S.leyendaRedes.hidden = true;
    leyendas.appendChild(S.leyendaRedes);
    S.leyendaAnim = el("div", "leyenda-anim");
    S.leyendaAnim.hidden = true;
    S.leyendaAnim.setAttribute("aria-hidden", "true");
    leyendas.appendChild(S.leyendaAnim);
    leyendas.appendChild(el("div", "leyenda-lienzo",
      "<div><svg width='26' height='8' aria-hidden='true'><line x1='1' y1='4' x2='25' y2='4' style='stroke:var(--sim-ok)' stroke-width='3'/></svg> cobre</div>" +
      "<div><svg width='26' height='10' aria-hidden='true'><line x1='1' y1='5' x2='25' y2='5' style='stroke:var(--sim-ok)' stroke-width='7' opacity='.3'/><line x1='1' y1='5' x2='25' y2='5' style='stroke:var(--sim-ok)' stroke-width='4'/></svg> fibra</div>" +
      "<div><svg width='26' height='8' aria-hidden='true'><line x1='1' y1='4' x2='25' y2='4' style='stroke:var(--sim-ok)' stroke-width='3' stroke-dasharray='1 6' stroke-linecap='round'/></svg> wireless</div>" +
      "<div><svg width='26' height='8' aria-hidden='true'><line x1='1' y1='4' x2='25' y2='4' style='stroke:var(--sim-mal)' stroke-width='3' stroke-dasharray='8 5'/></svg> caído</div>" +
      "<div class='tenue'>verde activo · rojo y cortado caído</div>"));
    var pista = el("div", "pista", "Tocá un equipo para configurarlo");
    zona.appendChild(pista);
    S.pista = pista;
    var vacio = el("div", "lienzovacio");
    vacio.hidden = true;
    zona.appendChild(vacio);
    S.lienzoVacio = vacio;
    var aviso = el("div", "simaviso");
    aviso.hidden = true;
    zona.appendChild(aviso);
    S.aviso = aviso;
    var tip = el("div", "tooltip");
    tip.style.display = "none";
    zona.appendChild(tip);
    S.tooltip = tip;
    var ficha = el("div", "fichaequipo");
    ficha.style.display = "none";
    // Es un resumen a la vista: todo lo que dice se lee en el inspector del equipo.
    ficha.setAttribute("aria-hidden", "true");
    zona.appendChild(ficha);
    S.ficha = ficha;
    // Apretar una boca no le quita el foco al equipo (al perderlo, la ficha se cerraría). El
    // resto de la ficha se puede seleccionar, para copiar una dirección.
    ficha.addEventListener("mousedown", function (ev) { if (ev.target.closest && ev.target.closest(".boca")) { ev.preventDefault(); } });
    ficha.addEventListener("click", clicBoca);
    // La rueda sobre la ficha la cierra y hace el zoom del lienzo, como en cualquier otro lugar.
    ficha.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      ocultarFicha();
      svg.dispatchEvent(new WheelEvent("wheel", { deltaY: ev.deltaY, deltaX: ev.deltaX, clientX: ev.clientX, clientY: ev.clientY, bubbles: true, cancelable: true }));
    }, { passive: false });
    // Si el lienzo cambia de tamaño, la ficha quedaría fuera de lugar.
    if (window.ResizeObserver) { new ResizeObserver(ocultarFicha).observe(zona); }
    cuerpo.appendChild(zona);
    S.svg = svg; S.capaMundo = mundo; S.capaEnlaces = cEn; S.capaNodos = cNo; S.capaAnim = cAn; S.capaAsas = cAs;

    var prop = el("div", "simprop");
    cuerpo.appendChild(prop);
    S.prop = prop;
    // Lo que la persona tocó en el panel: se conserva si una falla en vivo obliga a redibujarlo.
    ["input", "change"].forEach(function (tipo) {
      prop.addEventListener(tipo, function (ev) { if (ev.target.setAttribute) { ev.target.setAttribute("data-tocado", "1"); } }, true);
    });
    S.raiz.appendChild(cuerpo);

    var inf = el("div", "siminf");
    inf.setAttribute("aria-label", "Simulación y resultados");
    S.raiz.appendChild(inf);
    S.inf = inf;
    S.cuerpo = cuerpo;
    var acciones = el("div", "simacciones");
    var bAgregar = boton("+ Agregar");
    bAgregar.addEventListener("click", function () {
      if (S.colocando || S.herramientaCable) { cancelarHerramientas(); return; }
      abrirHoja("agregar");
    });
    var bConfig = boton("Configurar");
    bConfig.addEventListener("click", function () { abrirHoja("configurar"); });
    var bPingCel = boton("Ping", "primario");
    bPingCel.addEventListener("click", function () { abrirHoja("ping"); });
    acciones.appendChild(bAgregar); acciones.appendChild(bConfig); acciones.appendChild(bPingCel);
    S.raiz.appendChild(acciones);
    S.botonAgregar = bAgregar;
    var hoja = el("section", "simhoja");
    hoja.hidden = true;
    hoja.setAttribute("role", "dialog");
    hoja.setAttribute("aria-labelledby", "sim-titulo-hoja");
    hoja.setAttribute("aria-modal", "true");
    hoja.addEventListener("keydown", cicloHoja);
    hoja.innerHTML = "<div class='tirador' aria-hidden='true'></div>";
    var cabHoja = el("div", "cabhoja");
    var tituloHoja = el("h2", "");
    tituloHoja.id = "sim-titulo-hoja";
    var bCerrar = boton("✕");
    bCerrar.setAttribute("aria-label", "Cerrar");
    bCerrar.addEventListener("click", cerrarHoja);
    cabHoja.appendChild(tituloHoja); cabHoja.appendChild(bCerrar);
    var cuerpoHoja = el("div", "cuerpohoja");
    hoja.appendChild(cabHoja); hoja.appendChild(cuerpoHoja);
    S.raiz.appendChild(hoja);
    S.hojaEl = hoja; S.hojaTitulo = tituloHoja; S.hojaCuerpo = cuerpoHoja; S.hojaCerrar = bCerrar;
    try {
      var mq = window.matchMedia(MQ_CELULAR);
      var alCambiar = function () { if (!mq.matches) { cerrarHoja(); } };
      if (mq.addEventListener) { mq.addEventListener("change", alCambiar); } else if (mq.addListener) { mq.addListener(alCambiar); }
    } catch (e) { /* sin matchMedia: no hay hojas */ }

    var anuncio = el("div", "oculto-visual");
    anuncio.setAttribute("role", "status");
    anuncio.setAttribute("aria-live", "polite");
    S.raiz.appendChild(anuncio);
    S.anuncio = anuncio;

    cablearLienzo(zona, svg);
    document.addEventListener("keydown", atajos);
    // En la fase de captura: antes de que un equipo o un atajo redibujen el lienzo.
    document.addEventListener("keydown", teclaParaFicha, true);
    document.addEventListener("pointerdown", botonParaFicha, true);
    document.addEventListener("pointermove", punteroParaFicha, true);

    var inicial = topologiaInicial ? clonar(topologiaInicial) : clonar(Escenarios.EJEMPLOS[0].topologia);
    S.topologia = inicial;
    reconstruirEstado();
    recontarNombres();
    aplicarVista();
    autoguardar();
    renderTodo();
    registrar("inicio", "Simulador listo. Pestaña activa: Simulación.");
    S.acerca = armarAcerca();
    S.raiz.appendChild(S.acerca);
    S.confirmar = armarConfirmar();
    S.raiz.appendChild(S.confirmar);
    S.dialogoImagen = armarDialogoImagen();
    S.raiz.appendChild(S.dialogoImagen);
    S.dialogoAtajos = armarAtajos();
    S.raiz.appendChild(S.dialogoAtajos);
    seguirEnlace();
    window.addEventListener("hashchange", seguirEnlace);
  }

  function recontarNombres() {
    S.contadores = { pc: 0, servidor: 0, router: 0, "switch-l2": 0, camara: 0, iot: 0 };
    (S.topologia.dispositivos || []).forEach(function (d) {
      var k = claveNombre(claveDe(d));
      var pre = PREFIJOS_NOMBRES[k] || "";
      if (pre && d.nombre && d.nombre.indexOf(pre) === 0) {
        var n = parseInt(d.nombre.slice(pre.length), 10);
        if (!isNaN(n) && n > (S.contadores[k] || 0)) { S.contadores[k] = n; }
      }
    });
  }

  /* ---------------- GPON en la interfaz ---------------- */

  // Un cable de la red óptica: toca un splitter o el puerto de fibra de una OLT o de una ONT.
  function esCablePon(e) { return Motor.esCablePon(S.topologia, e); }

  // En un laboratorio y en modo Docente no se dice qué está mal en la red óptica: es el ejercicio.
  function ocultaVeredictoPon() {
    var esc = S.topologia.escenario;
    return S.modo === "docente" || !!(esc && esc.objetivos && esc.objetivos.length);
  }

  // Lo que se avisa en el lienzo de un cable sin señal.
  function sinSenalPon(e) {
    if (!S.estado || enlaceCaido(e) || ocultaVeredictoPon()) { return null; }
    try { return Motor.problemaPon(S.estado, e); } catch (err) { return null; }
  }

  function textoDb(x) { return String(Math.round(x * 100) / 100).replace(".", ","); }

  function kmDeCable(e) {
    return e.distanciaKm === undefined || e.distanciaKm === null ? Motor.PON_KM_POR_DEFECTO : e.distanciaKm;
  }

  // La cuenta del presupuesto óptico de una ONT, para su panel y su tooltip.
  function textoSenalOnt(d) {
    var f = (d.interfaces || []).filter(function (x) { return x.medio === "fibra"; })[0];
    var p = null;
    try { p = f && S.estado ? Motor.presupuestoPon(S.estado, d.id, f.id) : null; } catch (err) { p = null; }
    if (!p) { return "Sin camino óptico hasta una OLT."; }
    var cuenta = textoDb(p.km) + " km de fibra y " + textoDb(p.dbDivisores) + " dB de splitters: " + textoDb(p.db) + " dB de pérdida";
    if (ocultaVeredictoPon()) { return cuenta + "."; }
    return cuenta + ", de " + p.maximo + " admitidos" + (p.alcanza ? "." : ": faltan " + textoDb(p.db - p.maximo) + " dB.");
  }

  function campoLongitudPon(c, e) {
    var inp = document.createElement("input");
    inp.type = "number"; inp.min = "0"; inp.max = "100"; inp.step = "0.1";
    inp.value = kmDeCable(e);
    inp.addEventListener("change", function () {
      var n = Number(inp.value);
      if (inp.value === "" || !(n >= 0 && n <= 100)) { avisar("Longitud (km): va de 0 a 100."); inp.value = kmDeCable(e); return; }
      empujarHistorial();
      e.distanciaKm = n;
      reconstruirEstado(); renderLienzo(); renderPropiedades();
      registrar("gpon", "Longitud del cable " + nombreCable(e) + ": " + textoDb(n) + " km.");
    });
    c.appendChild(etiqueta("Longitud de la fibra (km)", inp)); c.appendChild(inp);
    c.appendChild(el("p", "leyenda", "Presupuesto óptico: cada kilómetro resta 0,35 dB; un splitter 1:8, 10,5 dB y un 1:32, 17,5 dB. El máximo es " +
      Motor.PON_PRESUPUESTO_DB + " dB."));
    var problema = sinSenalPon(e);
    if (problema) { c.appendChild(el("div", "advertencia", escapar(problema.detalle) + " <small>" + escapar(problema.codigo) + "</small>")); }
  }

  /* ---------------- Lienzo: zoom, paneo, dibujo ---------------- */

  function escalaRotulos() {
    return S.presentacion ? Math.max(1, 1 / S.vista.k) : 1;
  }

  function aplicarVista() {
    ocultarFicha();
    S.capaMundo.setAttribute("transform",
      "translate(" + S.vista.x + " " + S.vista.y + ") scale(" + S.vista.k + ")");
    // La grilla del tema oscuro acompaña; muy alejada, se dibuja un punto de cada dos.
    var paso = PASO_GRILLA * S.vista.k;
    while (paso < PASO_GRILLA * 0.65) { paso *= 2; }
    S.svg.style.backgroundSize = paso + "px " + paso + "px";
    S.svg.style.backgroundPosition = S.vista.x + "px " + S.vista.y + "px";
  }

  // Lo que la barra del lienzo tapa arriba: en un lienzo angosto ocupa varios renglones.
  function margenVista() {
    var barra = S.svg && S.svg.parentNode && S.svg.parentNode.querySelector(".simtools");
    return Math.max(MARGEN_VISTA, barra ? barra.offsetHeight + 10 : 0);
  }

  // Las leyendas de abajo a la derecha llegan, como mucho, hasta debajo de la barra.
  function ajustarAltoLeyendas() {
    if (!S.leyendas) { return; }
    S.leyendas.style.bottom = "";
    var abajo = 12;
    var cuadro = S.cuadroDominios && S.cuadroDominios.caja;
    if (cuadro && !cuadro.hidden) {
      var c = cuadro.getBoundingClientRect(), l = S.leyendas.getBoundingClientRect();
      // En un lienzo angosto no entran al lado de los contadores: van arriba.
      if (c.width && l.width && l.left < c.right + 8) {
        abajo = Math.round(S.leyendas.parentNode.getBoundingClientRect().bottom - c.top) + 8;
        S.leyendas.style.bottom = abajo + "px";
      }
    }
    S.leyendas.style.maxHeight = "calc(100% - " + (margenVista() + 4 + abajo) + "px)";
  }

  // Hasta dónde alejan a mano la rueda y «−». Si «Ajustar» dejó la vista más lejos, alejar no acerca.
  function zoomMinimo() { return Math.min(0.3, S.vista.k); }

  function accionLienzo(cual) {
    if (cual === "deshacer") { deshacer(); return; }
    if (cual === "rehacer") { rehacer(); return; }
    if (cual === "mas") { S.vista.k = Math.min(3, S.vista.k * 1.2); }
    if (cual === "menos") { S.vista.k = Math.max(zoomMinimo(), S.vista.k / 1.2); }
    if (cual === "porc") { S.vista.k = 1; S.vista.x = 0; S.vista.y = margenVista(); }
    if (cual === "ajustar") { ajustarVista(); }
    aplicarVista();
    if (S.presentacion) { renderLienzo(); }
  }

  function ajustarVista() {
    var lista = S.topologia.dispositivos || [];
    if (!lista.length) { S.vista = { x: 0, y: 0, k: 1 }; return; }
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    lista.forEach(function (d) {
      minX = Math.min(minX, d.x); minY = Math.min(minY, d.y);
      maxX = Math.max(maxX, d.x); maxY = Math.max(maxY, d.y);
    });
    // Márgenes que cubren íconos y rótulos: los rótulos cuelgan debajo del
    // equipo y son más anchos que el ícono.
    minX -= S.presentacion ? 130 : 100; maxX += S.presentacion ? 130 : 100; minY -= 50;
    maxY += S.presentacion ? 210 : 130;
    var rect = S.svg.getBoundingClientRect();
    var arriba = margenVista();
    var cuadro = S.cuadroDominios && !S.cuadroDominios.caja.hidden ? S.cuadroDominios.caja.getBoundingClientRect() : null;
    var abajo = cuadro && cuadro.height ? Math.max(0, rect.bottom - cuadro.top + 6) : 0;
    var altoUtil = Math.max(100, rect.height - arriba - abajo);
    var w = Math.max(200, maxX - minX);
    var h = Math.max(200, maxY - minY);
    var k = Math.min(rect.width / w, altoUtil / h, 1.5);
    S.vista.k = Math.max(ZOOM_AJUSTE_MIN, k);
    S.vista.x = rect.width / 2 - ((minX + maxX) / 2) * S.vista.k;
    S.vista.y = arriba + altoUtil / 2 - ((minY + maxY) / 2) * S.vista.k;
    aplicarVista();
  }

  /* Los dominios de la red, siempre a la vista: sirven para predecir antes de cambiar un equipo. Cada
   * número pinta sus dominios (el mismo selector de la barra) y la caja se puede plegar, por ejemplo
   * para preguntar antes de mostrar la respuesta; la elección se recuerda. */
  function armarContadores(selector) {
    var caja = el("div", "contadores");
    caja.setAttribute("role", "group");
    caja.setAttribute("aria-label", "Dominios de la red");
    caja.hidden = true;
    var plegar = boton("", "plegar");
    plegar.title = "Mostrar u ocultar cuántos dominios tiene la red";
    caja.appendChild(plegar);
    var botones = [["colision", "Colisión", "colisión"], ["broadcast", "Broadcast", "broadcast"]].map(function (par) {
      var b = boton("");
      b.setAttribute("data-dom", par[0]);
      b.appendChild(document.createTextNode(par[1]));
      var numero = el("b", "");
      b.appendChild(numero);
      b.title = "Pintar en el lienzo los dominios de " + par[2];
      b.addEventListener("click", function () {
        selector.value = S.verDominios === par[0] ? "" : par[0];
        selector.dispatchEvent(new Event("change"));
      });
      caja.appendChild(b);
      return { tipo: par[0], boton: b, numero: numero };
    });
    plegar.addEventListener("click", function () {
      S.verContadores = !S.verContadores;
      guardarPreferencia(CLAVE_CONTADORES, S.verContadores ? "si" : "no");
      actualizarContadores();
      ajustarAltoLeyendas();
    });
    S.cuadroDominios = { caja: caja, plegar: plegar, botones: botones };
    return caja;
  }

  // Los dominios del estado que se está dibujando, o null.
  function dominiosActuales() {
    try { return S.estado && Motor.dominios ? Motor.dominios(S.estado) : null; } catch (e) { return null; }
  }

  // `calculados`: los que el dibujo del lienzo ya pidió, para no repetir la cuenta.
  function actualizarContadores(calculados) {
    var c = S.cuadroDominios;
    if (!c) { return; }
    var doms = S.verContadores ? (calculados || dominiosActuales()) : null;
    c.caja.hidden = !S.estado || !(S.topologia.dispositivos || []).length;
    c.plegar.textContent = "Dominios " + (S.verContadores ? "\u25BE" : "\u25B8");
    c.plegar.setAttribute("aria-expanded", String(!!S.verContadores));
    c.botones.forEach(function (x) {
      x.boton.hidden = !S.verContadores;
      x.numero.textContent = doms ? String((doms[x.tipo] || []).length) : "";
      x.boton.setAttribute("aria-pressed", String(S.verDominios === x.tipo));
    });
  }

  function aMundo(ev) {
    var rect = S.svg.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left - S.vista.x) / S.vista.k,
      y: (ev.clientY - rect.top - S.vista.y) / S.vista.k
    };
  }

  // Cómo se reparten los puertos en el perímetro: cuántos van arriba y el
  // ancho de cada fila. El router de 8 puertos imita a un MikroTik: ether1
  // (la WAN) arriba y el resto en una tira abajo, más ancha que el ícono.
  function disposicionPuertos(disp, total) {
    var paso = pasoPuertos();
    if (disp && disp.tipo === "router" && disp.modelo === "8-puertos" && total > 1) {
      return { arriba: 1, anchoArriba: paso, anchoAbajo: paso * (total - 1) };
    }
    // El splitter: la entrada arriba y las salidas en una tira abajo.
    if (disp && disp.tipo === "splitter" && total > 1) {
      return { arriba: 1, anchoArriba: paso, anchoAbajo: Math.max(56, paso * (total - 1)) };
    }
    // Mitad arriba y mitad abajo; con muchos puertos (un switch de 48) cada
    // fila se ensancha para que no se encimen.
    var arriba = Math.ceil(total / 2);
    return { arriba: arriba, anchoArriba: Math.max(56, arriba * paso), anchoAbajo: Math.max(56, (total - arriba) * paso) };
  }

  /* ---------------- Rótulos de puertos ---------------- */

  // Los puertos van cada 12 px: un rótulo vertical de 9 px entra sin mover
  // los cables. Al proyectar con los rótulos prendidos, rótulos y filas crecen
  // juntos. Elegir un equipo no cambia sus rótulos ni mueve sus puertos.
  function escalaPuertos() { return S.rotulosPuertos ? escalaRotulos() : 1; }
  function pasoPuertos() { return 12 * escalaPuertos(); }

  // A qué lleva un puerto, para su cartel y su descripción accesible:
  // «Internet, puerto eth0» por cada cable. Vacío si está libre.
  function vecinosDePuerto(d, iface) {
    return extremosDe(d, iface).map(function (x) { return nombreDe(x.dispositivo) + ", puerto " + x.interfaz; });
  }

  // Los cables de un puerto vistos desde él: el cable y lo que hay en la otra punta.
  function extremosDe(d, iface) {
    return enlacesEnPuerto(d.id, iface.id).map(function (e) {
      var otro = (e.a.dispositivo === d.id && e.a.interfaz === iface.id) ? e.b : e.a;
      return { enlace: e, dispositivo: otro.dispositivo, interfaz: otro.interfaz };
    });
  }

  // «cortado» es un puerto cuyos cables están todos caídos o cortados en vivo.
  function estadoPuerto(d, iface) {
    if (!iface.habilitada) { return "deshabilitado"; }
    var cables = extremosDe(d, iface);
    if (!cables.length) { return "libre"; }
    if (cables.every(function (x) { return enlaceCaido(x.enlace); })) { return "cortado"; }
    return puertoAdmiteMultiplesEnlaces(d, iface) ? "AP activo" : "ocupado";
  }

  function textoVecinos(vecinos) {
    return (vecinos.length > 1 ? "conectado a " + vecinos.length + " equipos: " : "conectado a ") + vecinos.join("; ");
  }

  // Medio, estado y bridge de un puerto, para su cartel y su descripción accesible.
  // La VLAN de un puerto: «acceso, VLAN 10 (Administración)», «troncal: VLAN 10, 20; nativa 1» o, en un router, sus
  // subinterfaces. Vacío en un puerto de fábrica (acceso en la VLAN 1), para que una red sin VLAN diga lo de siempre.
  function textoVlanPuerto(d, iface) {
    if (esSwitchVlan(d)) {
      var cfg = configVlanPuerto(iface);
      if (cfg.modo === "troncal") {
        var cuales = !cfg.permitidas ? "todas las VLAN" : (cfg.permitidas.length ? "VLAN " + Motor.textoRangos(cfg.permitidas) : "ninguna VLAN");
        return "troncal: " + cuales + "; nativa " + cfg.nativa;
      }
      return cfg.id === 1 ? "" : "acceso, " + textoVlan(cfg.id);
    }
    var subs = (Escenarios.subinterfacesVirtuales && d.tipo === "router") ? Escenarios.subinterfacesVirtuales(d).filter(function (x) { return x.padre === iface.id; }) : [];
    return subs.length ? "subinterfaces: " + subs.map(function (x) { return x.id + " en la " + textoVlan(x.vlan); }).join(", ") : "";
  }

  function descripcionPuerto(d, iface) {
    var vlan = textoVlanPuerto(d, iface);
    return "puerto " + palabraCable(iface.medio) + ", " + estadoPuerto(d, iface) + (enElBridge(d, iface) ? ", en el bridge" : "") + (vlan ? ", " + vlan : "");
  }

  // El rótulo va en el grupo de rótulos del equipo, que se mueve con él al
  // arrastrarlo y entra en la imagen exportada. Fila de arriba: vertical hacia arriba; fila de abajo:
  // hacia abajo; un equipo de un solo puerto, horizontal a su derecha.
  function crearRotuloPuerto(g, d, iface, p) {
    var svgNS = "http://www.w3.org/2000/svg";
    var esc = escalaPuertos();
    var tam = 9 * esc, sep = (7 + extraRotuloPuntos(d, iface)) * esc;
    var t = document.createElementNS(svgNS, "text");
    t.setAttribute("class", "rotpuerto mono");
    t.setAttribute("font-size", tam);
    t.setAttribute("aria-hidden", "true");
    t.setAttribute("dominant-baseline", "central");
    t.setAttribute("pointer-events", "none");
    pintarSvg(t, "fill", "var(--sim-texto)");
    pintarSvg(t, "stroke", "var(--sim-fondo)");
    t.setAttribute("stroke-width", 2.5 * esc);
    t.setAttribute("stroke-linejoin", "round");
    t.setAttribute("paint-order", "stroke");
    if (!iface.habilitada) { t.setAttribute("opacity", "0.5"); }
    t.textContent = iface.id;
    var lado;
    if ((d.interfaces || []).length === 1) {
      lado = "derecha";
      t.setAttribute("x", p.x + sep + 1); t.setAttribute("y", p.y);
    } else {
      lado = p.y < 0 ? "arriba" : "abajo";
      var y0 = lado === "arriba" ? p.y - sep : p.y + sep;
      t.setAttribute("x", p.x); t.setAttribute("y", y0);
      t.setAttribute("transform", "rotate(" + (lado === "arriba" ? -90 : 90) + " " + p.x + " " + y0 + ")");
    }
    g.appendChild(t);
    return { texto: t, lado: lado, p: p, tam: tam, sep: sep };
  }

  // Caja de un rótulo de puerto en coordenadas del equipo, ya medido.
  function cajaRotuloPuerto(r) {
    var largo = 0;
    try { largo = r.texto.getComputedTextLength(); } catch (err) { largo = 0; }
    largo = largo || r.texto.textContent.length * r.tam * 0.6;
    var m = r.tam / 2 + 1;
    if (r.lado === "derecha") {
      return { x1: r.p.x + r.sep, x2: r.p.x + r.sep + largo + 2, y1: r.p.y - m, y2: r.p.y + m };
    }
    if (r.lado === "arriba") {
      return { x1: r.p.x - m, x2: r.p.x + m, y1: r.p.y - r.sep - largo - 1, y2: r.p.y - r.sep };
    }
    return { x1: r.p.x - m, x2: r.p.x + m, y1: r.p.y + r.sep, y2: r.p.y + r.sep + largo + 1 };
  }

  /* ---------------- Redes IP ----------------
   * Qué red hay en cada segmento (dominio de broadcast), según las IP
   * configuradas. Sirve para ver de un vistazo el direccionamiento y para
   * encontrar la IP o la máscara que no encaja. */

  var COLORES_DOM = ["#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4", "#42d4f4", "#f032e6", "#9a6324"];
  var AVISO_SEGMENTO = "otra red en el mismo segmento";
  var AVISO_REPETIDA = "la misma red en dos segmentos";
  var AVISO_VLAN = "la misma red en dos VLAN";
  var AVISO_APIPA = "APIPA: no obtuvo IP por DHCP";
  var AVISO_ENLACE_LOCAL = "169.254 es un rango de autoconfiguración";

  /* Cada interfaz con IP y cable cuenta en el dominio de broadcast donde Motor.dominios la ubica (`puertos`): una
   * subinterfaz, en el de su VLAN, y el puerto físico de un router-on-a-stick, en el de la VLAN nativa. Un switch o un punto
   * de acceso con IP de gestión cuenta en todos los dominios de sus cables. */
  function calcularRedesIp() {
    var vista = { lista: [], porMiembro: {}, porPuerto: {}, dominiosDe: {}, mayoritaria: {}, hayVlan: false };
    if (!S.topologia) { return vista; }
    var doms = [];
    try { doms = (S.estado && Motor.dominios) ? (Motor.dominios(S.estado).broadcast || []) : []; } catch (e) { doms = []; }
    doms.forEach(function (dom, k) {
      if (dom.vlan && dom.vlan !== 1) { vista.hayVlan = true; }
      dom.enlaces.forEach(function (id) { (vista.dominiosDe[id] = vista.dominiosDe[id] || []).push(k); });
    });
    var porClave = {}, miembros = {};
    // Las interfaces con IP que salen por el puerto de un cable: el puerto (o el bridge, si es miembro) y sus subinterfaces.
    function candidatas(d, f) {
      var lista = [];
      if (f.enBridge && d.bridge) { lista.push({ ip: d.bridge.ip, crudo: d.bridge.prefijo, idIf: "bridge", dhcp: false, base: true }); }
      else { lista.push({ ip: f.ip, crudo: f.prefijo, idIf: f.id, dhcp: f.modo === "dhcp", base: true }); }
      (Escenarios.subinterfacesVirtuales ? Escenarios.subinterfacesVirtuales(d) : []).forEach(function (sub) {
        if (sub.padre === f.id) { lista.push({ ip: sub.ip, crudo: sub.prefijo, idIf: sub.id, dhcp: false, base: false }); }
      });
      return lista;
    }
    (S.topologia.enlaces || []).forEach(function (en) {
      var ks = vista.dominiosDe[en.id] || [];
      [en.a, en.b].forEach(function (ext) {
        var d = buscarDisp(ext.dispositivo), f = buscarIface(d, ext.interfaz);
        if (!d || !f) { return; }
        var deGestion = Motor.esConmutador(d) || Motor.esSplitter(d);
        candidatas(d, f).forEach(function (c) {
          // Sin prefijo no hay red (Number(null) daría /0).
          if (c.crudo === null || c.crudo === undefined || c.crudo === "") { return; }
          var prefijo = Number(c.crudo);
          if (!c.ip || !Red.esIpValida(String(c.ip)) || !(prefijo >= 0 && prefijo <= 32 && Math.floor(prefijo) === prefijo)) { return; }
          var red = Red.direccionDeRed(String(c.ip), prefijo);
          if (!red) { return; }
          var propios;
          if (esSwitchVlan(d)) {
            // La IP de gestión de un switch con VLAN es de la VLAN del puerto: la de acceso, o la nativa de un troncal.
            var cfgG = configVlanPuerto(f);
            var propia = cfgG.modo === "troncal" ? cfgG.nativa : cfgG.id;
            propios = ks.filter(function (k) { return (doms[k].vlanes || [doms[k].vlan]).indexOf(propia) >= 0; });
            if (!propios.length) { propios = ks; }
          } else if (deGestion) { propios = ks; }
          else { propios = ks.filter(function (k) { var pu = doms[k].puertos; return !pu || pu.indexOf(d.id + ":" + c.idIf) >= 0; }); }
          var clave = red + "/" + prefijo;
          var r = porClave[clave] || (porClave[clave] = { clave: clave, red: red, prefijo: prefijo, miembros: [], dominios: [], vlanes: [], avisos: [], aviso: null, cuenta: {} });
          var idMiembro = d.id + "|" + c.idIf;
          var m = miembros[idMiembro];
          if (!m) {
            m = miembros[idMiembro] = { dispositivo: d.id, interfaz: c.idIf, ip: String(c.ip), dhcp: c.dhcp, dominios: [], avisos: [] };
            r.miembros.push(m);
          }
          var clavePuerto = d.id + "|" + f.id;
          (vista.porPuerto[clavePuerto] = vista.porPuerto[clavePuerto] || []).push({ red: r, miembro: m });
          propios.forEach(function (k) {
            if (m.dominios.indexOf(k) < 0) {
              m.dominios.push(k);
              if (r.dominios.indexOf(k) < 0) { r.dominios.push(k); }
              r.cuenta[k] = (r.cuenta[k] || 0) + 1;
            }
          });
        });
      });
    });
    var lista = Object.keys(porClave).map(function (c) { return porClave[c]; });
    lista.sort(function (a, b) { return (Red.aNumero(a.red) - Red.aNumero(b.red)) || (a.prefijo - b.prefijo); });
    lista.forEach(function (r, i) {
      r.color = COLORES_DOM[i % COLORES_DOM.length];
      r.dominios.forEach(function (k) { var v = doms[k].vlan || 1; if (r.vlanes.indexOf(v) < 0) { r.vlanes.push(v); } });
      r.vlanes.sort(function (a, b) { return a - b; });
    });
    // Los avisos son de cada interfaz en su segmento: la misma red puede estar
    // bien en un lado y mal en otro.
    function marcar(r, texto, segmentos) {
      r.miembros.forEach(function (m) {
        if (m.dominios.some(function (k) { return segmentos.indexOf(k) >= 0; }) && m.avisos.indexOf(texto) < 0) { m.avisos.push(texto); }
      });
    }
    // En cada segmento manda la red con más interfaces; las demás quedan
    // marcadas. Si empatan, no hay a cuál darle la razón: se marcan todas.
    doms.forEach(function (dom, k) {
      var enEste = lista.filter(function (r) { return r.cuenta[k]; });
      if (!enEste.length) { return; }
      var max = Math.max.apply(null, enEste.map(function (r) { return r.cuenta[k]; }));
      var lideres = enEste.filter(function (r) { return r.cuenta[k] === max; });
      vista.mayoritaria[k] = lideres[0];
      if (enEste.length > 1) {
        enEste.forEach(function (r) { if (r.cuenta[k] < max || lideres.length > 1) { marcar(r, AVISO_SEGMENTO, [k]); } });
      }
    });
    // ¿Los dos dominios pasan por un mismo switch? Entonces la red repetida está en dos VLAN de la misma LAN.
    function comparteSwitch(a, b) {
      return doms[a].dispositivos.some(function (id) {
        return doms[b].dispositivos.indexOf(id) >= 0 && Motor.esConmutador(buscarDisp(id));
      });
    }
    lista.forEach(function (r) {
      // La misma red en dos segmentos es un error cuando un mismo equipo llega a
      // los dos (un router con dos interfaces en la misma red). Detrás de routers
      // distintos puede ser correcto: dos casas con 192.168.1.0/24 y NAT. Si los
      // segmentos son VLAN distintas, el aviso es el de VLAN (más abajo).
      var porEquipo = {};
      r.miembros.forEach(function (m) { porEquipo[m.dispositivo] = (porEquipo[m.dispositivo] || []).concat(m.dominios); });
      Object.keys(porEquipo).forEach(function (id) {
        var suyos = porEquipo[id];
        var repetidos = [];
        for (var a1 = 0; a1 < suyos.length; a1++) {
          for (var b1 = a1 + 1; b1 < suyos.length; b1++) {
            var ka1 = suyos[a1], kb1 = suyos[b1];
            if (ka1 === kb1) { continue; }
            // Dos VLAN de un mismo switch las avisa «la misma red en dos VLAN»; el resto, como siempre.
            if ((doms[ka1].vlan || 1) !== (doms[kb1].vlan || 1) && comparteSwitch(ka1, kb1)) { continue; }
            if (repetidos.indexOf(ka1) < 0) { repetidos.push(ka1); }
            if (repetidos.indexOf(kb1) < 0) { repetidos.push(kb1); }
          }
        }
        if (repetidos.length) { marcar(r, AVISO_REPETIDA, repetidos); }
      });
      var enVlanes = [];
      for (var a = 0; a < r.dominios.length; a++) {
        for (var b = a + 1; b < r.dominios.length; b++) {
          var ka = r.dominios[a], kb = r.dominios[b];
          if ((doms[ka].vlan || 1) !== (doms[kb].vlan || 1) && comparteSwitch(ka, kb)) {
            if (enVlanes.indexOf(ka) < 0) { enVlanes.push(ka); }
            if (enVlanes.indexOf(kb) < 0) { enVlanes.push(kb); }
          }
        }
      }
      if (enVlanes.length) { marcar(r, AVISO_VLAN, enVlanes); }
      if (Red.clasificar(r.red) === "apipa") {
        // Sin respuesta de DHCP, ése es el aviso que explica todo.
        r.miembros.forEach(function (m) { if (m.dhcp) { m.avisos = [AVISO_APIPA]; } else { m.avisos.push(AVISO_ENLACE_LOCAL); } });
      }
      var todos = [];
      r.miembros.forEach(function (m) { m.avisos.forEach(function (a2) { if (todos.indexOf(a2) < 0) { todos.push(a2); } }); });
      r.avisos = todos;
      r.aviso = todos.length ? todos.join(" · ") : null;
    });
    // Un puerto con varias interfaces con IP (el router-on-a-stick) se marca por la que tiene aviso, si la hay.
    Object.keys(vista.porPuerto).forEach(function (clave) {
      var entradas = vista.porPuerto[clave];
      vista.porMiembro[clave] = entradas.filter(function (x) { return x.miembro.avisos.length; })[0] || entradas[0];
    });
    vista.lista = lista;
    return vista;
  }

  // Las redes de cada tramo de un cable: uno por dominio de broadcast que lo lleva (un troncal tiene varios). En cada uno,
  // la red mayoritaria de su segmento primero, y la de cada punta que no coincida (la IP que quedó en otra red).
  function tramosRedesDeEnlace(vista, en) {
    var ks = vista.dominiosDe[en.id] || [];
    return (ks.length ? ks : [undefined]).map(function (k) {
      var redes = [];
      if (k !== undefined && vista.mayoritaria[k]) { redes.push(vista.mayoritaria[k]); }
      [en.a, en.b].forEach(function (ext) {
        (vista.porPuerto[ext.dispositivo + "|" + ext.interfaz] || []).forEach(function (punta) {
          var suya = k === undefined || !punta.miembro.dominios.length || punta.miembro.dominios.indexOf(k) >= 0;
          if (suya && redes.indexOf(punta.red) < 0) { redes.push(punta.red); }
        });
      });
      return redes;
    });
  }

  // Resaltar una red desde la leyenda: sus cables se ven y los demás se
  // atenúan. Sólo cambia la opacidad: no redibuja la leyenda bajo el puntero.
  function resaltarRed(clave) {
    S.redResaltada = clave || null;
    (S.franjasRedes || []).forEach(function (f) {
      f.nodo.setAttribute("opacity", !S.redResaltada ? "0.35" : (f.claves.indexOf(S.redResaltada) >= 0 ? "0.65" : "0.08"));
    });
  }

  function miembroTexto(m) {
    var d = buscarDisp(m.dispositivo);
    var varias = d && (d.tipo === "router" || (d.interfaces || []).filter(function (f) { return f.ip; }).length > 1);
    return nombreDe(m.dispositivo) + (varias || m.interfaz === "bridge" ? " " + m.interfaz : "");
  }

  function miembrosTexto(r) { return r.miembros.map(miembroTexto).join(", "); }

  // «VLAN 10 Administración»: las VLAN de una red, con su nombre si lo tienen; vacío si la red no usa VLAN.
  function vlanesTexto(r, vista) {
    if (!vista.hayVlan) { return ""; }
    // La VLAN 1 sin nombre es la de fábrica: una red que no pasa por VLAN no la muestra.
    return r.vlanes.filter(function (v) { return v !== 1 || nombreDeVlan(1); })
      .map(function (v) { return textoVlan(v).replace(/ \((.*)\)$/, " $1"); }).join(", ");
  }

  // Un renglón por aviso; si no le toca a toda la red, dice a quiénes.
  function avisosTexto(r) {
    return r.avisos.map(function (a) {
      var suyos = r.miembros.filter(function (m) { return m.avisos.indexOf(a) >= 0; });
      return a + (suyos.length < r.miembros.length ? " (" + suyos.map(miembroTexto).join(", ") + ")" : "");
    });
  }

  function dibujarLeyendaRedes(vista) {
    var cont = S.leyendaRedes;
    if (!cont) { return; }
    if (!vista) { cont.hidden = true; cont.innerHTML = ""; S.firmaLeyendaRedes = null; S.redResaltada = null; return; }
    // Sólo se rehace si cambió lo que muestra: un arrastre redibuja el lienzo a cada paso.
    var firma = JSON.stringify([S.leyendaRedesPlegada, vista.lista.map(function (r) { return [r.clave, r.color, avisosTexto(r), miembrosTexto(r), vlanesTexto(r, vista)]; })]);
    if (firma === S.firmaLeyendaRedes && !cont.hidden) { return; }
    S.firmaLeyendaRedes = firma;
    // Las filas se reemplazan sin avisar la salida del puntero: el resaltado se apaga acá.
    resaltarRed(null);
    cont.hidden = false;
    cont.innerHTML = "";
    var cab = document.createElement("button");
    cab.type = "button";
    cab.className = "cab";
    cab.setAttribute("aria-expanded", String(!S.leyendaRedesPlegada));
    cab.textContent = (S.leyendaRedesPlegada ? "▸ " : "▾ ") + "Redes IP";
    cab.addEventListener("click", function () {
      S.leyendaRedesPlegada = !S.leyendaRedesPlegada;
      dibujarLeyendaRedes(calcularRedesIp());
      ajustarAltoLeyendas();
      var nuevo = S.leyendaRedes.querySelector(".cab");
      if (nuevo) { nuevo.focus(); }
    });
    cont.appendChild(cab);
    if (S.leyendaRedesPlegada) { return; }
    if (!vista.lista.length) {
      cont.appendChild(el("p", "vacia", "Ninguna interfaz conectada tiene IP."));
      return;
    }
    var ul = document.createElement("ul");
    vista.lista.forEach(function (r) {
      var li = document.createElement("li");
      li.tabIndex = 0;
      li.setAttribute("data-red", r.clave);
      var muestra = el("span", "muestra");
      muestra.style.background = r.color;
      muestra.setAttribute("aria-hidden", "true");
      li.appendChild(muestra);
      li.appendChild(el("span", "mono", escapar(r.clave)));
      if (vlanesTexto(r, vista)) {
        var chipVlan = el("span", "vlanred", escapar(vlanesTexto(r, vista)));
        var cv = r.vlanes.length === 1 ? colorVlan(r.vlanes[0]) : null;
        if (cv) { chipVlan.style.borderLeftColor = cv; }
        li.appendChild(chipVlan);
      }
      li.appendChild(el("span", "miembros", escapar(miembrosTexto(r))));
      avisosTexto(r).forEach(function (a) { li.appendChild(el("span", "aviso", "\u26A0 " + escapar(a))); });
      li.addEventListener("pointerenter", function () { resaltarRed(r.clave); });
      li.addEventListener("pointerleave", function () { resaltarRed(null); });
      li.addEventListener("focus", function () { resaltarRed(r.clave); });
      li.addEventListener("blur", function () { resaltarRed(null); });
      ul.appendChild(li);
    });
    cont.appendChild(ul);
  }

  // Lo que ve la leyenda, para las pruebas y para quien use la consola.
  function redesIp() {
    return calcularRedesIp().lista.map(function (r) {
      return { red: r.red, prefijo: r.prefijo, color: r.color, miembros: r.miembros.map(function (m) { return { dispositivo: m.dispositivo, interfaz: m.interfaz, ip: m.ip, avisos: m.avisos.slice() }; }),
        dominios: r.dominios.slice(), vlanes: r.vlanes.slice(), aviso: r.aviso };
    });
  }

  function posicionPuerto(disp, indice, total) {
    var h = 52;
    if (total === 1) { return { x: disp.x, y: disp.y + (disp.tipo === "internet" ? h / 2 : -h / 2) }; }
    var dp = disposicionPuertos(disp, total);
    if (indice < dp.arriba) {
      return { x: disp.x - dp.anchoArriba / 2 + (indice + 0.5) * (dp.anchoArriba / dp.arriba), y: disp.y - h / 2 };
    }
    var j = indice - dp.arriba;
    var abajo = total - dp.arriba;
    return { x: disp.x - dp.anchoAbajo / 2 + (j + 0.5) * (dp.anchoAbajo / abajo), y: disp.y + h / 2 };
  }

  function colorEnlace(e) { return enlaceCaido(e) || sinSenalPon(e) ? "var(--sim-mal)" : "var(--sim-ok)"; }

  /* ---------------- Color de cada VLAN ----------------
   * Cada número de VLAN tiene su color, siempre el mismo (sale del número y no de las que haya en la red), en los dos
   * temas y también en la imagen exportada. La VLAN 1 no se colorea: es la de fábrica, y una red sin VLAN tiene que verse
   * como siempre. El número se mezcla para que 10, 20, 30, 40 y 50 no se repitan. */
  var N_COLORES_VLAN = 8;
  function indiceColorVlan(id) { return (id + Math.floor(id / 8)) % N_COLORES_VLAN; }
  function colorVlan(id) { return id === 1 || !(id >= 1) ? null : "var(--sim-vlan-" + indiceColorVlan(id) + ")"; }

  // Cómo está configurado un puerto de switch: { modo: "acceso", id } o { modo: "troncal", permitidas (null = todas), nativa }.
  function configVlanPuerto(f) {
    var v = f && f.vlan;
    if (v && v.modo === "troncal") { return { modo: "troncal", permitidas: Array.isArray(v.permitidas) ? v.permitidas : null, nativa: v.nativa || 1 }; }
    return { modo: "acceso", id: v && v.modo === "acceso" ? v.id : 1 };
  }

  // Un cable visto desde las VLAN: troncal si alguna punta es un puerto troncal de un switch; si no, los puertos de acceso
  // de sus puntas (null en una punta que no es un puerto de acceso de un switch).
  function infoVlanEnlace(e) {
    var info = { troncal: false, accesos: [null, null] };
    [e.a, e.b].forEach(function (ext, i) {
      var d = buscarDisp(ext.dispositivo), f = d && buscarIface(d, ext.interfaz);
      if (!esSwitchVlan(d) || !f) { return; }
      var cfg = configVlanPuerto(f);
      if (cfg.modo === "troncal") { info.troncal = true; } else { info.accesos[i] = cfg.id; }
    });
    return info;
  }

  var TEXTO_BUCLE = "forma parte de un bucle de capa 2: sin STP, en un equipo real sería una tormenta de broadcast; el simulador usa un camino sin vueltas y deja de respaldo los cables que sobran";

  // Lo que dice de un cable su cartel y su nombre accesible; vacío si no hay nada de VLAN que decir.
  function textoVlanEnlace(e) {
    var info = infoVlanEnlace(e);
    if (info.troncal) { return "troncal (etiquetas 802.1Q)"; }
    var a = info.accesos[0], b = info.accesos[1];
    if (a !== null && b !== null && a !== b) { return "acceso: " + textoVlan(a) + " de un lado y " + textoVlan(b) + " del otro, sin etiqueta"; }
    var id = a !== null ? a : b;
    return id !== null && id !== 1 ? "acceso, " + textoVlan(id) : "";
  }

  // Las VLAN que lleva un troncal y alguien tiene puestas en la red, sin la 1: lo que se dibuja con puntitos.
  function vlanesDeTroncal(f) {
    var cfg = configVlanPuerto(f);
    if (cfg.modo !== "troncal") { return []; }
    var uso = S.vlanesUso || (Escenarios.vlanesAsignadas ? Escenarios.vlanesAsignadas(S.topologia) : []);
    return uso.filter(function (v) { return v !== 1 && (cfg.permitidas === null || cfg.permitidas.indexOf(v) >= 0); });
  }

  // Los puertos de un switch con VLAN, con puntitos del lado de afuera del equipo: la distancia que se corre un rótulo.
  function extraRotuloPuntos(d, iface) {
    return esSwitchVlan(d) && vlanesDeTroncal(iface).length ? 9 : 0;
  }

  // Una fila de puntitos junto al puerto, uno por VLAN, del color de cada una. Con más de tres, los dos primeros y una cruz.
  // Si los puertos están muy juntos, se achican.
  function dibujarPuntosTroncal(g, p, ids, espacio) {
    var svgNS = "http://www.w3.org/2000/svg";
    var celdas = ids.length <= 3 ? ids : [ids[0], ids[1], "+"];
    var ancho = Math.max(4, Math.min(12, espacio - 1));
    var paso = ancho / Math.max(celdas.length, 1);
    var radio = Math.min(2.1, paso / 2);
    var y = p.y + (p.y < 0 ? -(8 + radio) : 8 + radio);
    var gr = document.createElementNS(svgNS, "g");
    gr.setAttribute("class", "puntosvlan");
    gr.setAttribute("aria-hidden", "true");
    gr.setAttribute("pointer-events", "none");
    celdas.forEach(function (celda, i) {
      var x = p.x - paso * (celdas.length - 1) / 2 + i * paso;
      if (celda === "+") {
        [[x - radio * 1.2, y, x + radio * 1.2, y], [x, y - radio * 1.2, x, y + radio * 1.2]].forEach(function (c) {
          var l = document.createElementNS(svgNS, "line");
          l.setAttribute("x1", c[0]); l.setAttribute("y1", c[1]); l.setAttribute("x2", c[2]); l.setAttribute("y2", c[3]);
          l.setAttribute("stroke-width", "1"); pintarSvg(l, "stroke", "var(--sim-tenue)");
          gr.appendChild(l);
        });
        return;
      }
      var c = document.createElementNS(svgNS, "circle");
      c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", radio);
      pintarSvg(c, "fill", colorVlan(celda));
      gr.appendChild(c);
    });
    g.appendChild(gr);
    // Hasta dónde llega la fila, para que el rótulo del equipo no la tape.
    return p.y < 0 ? y - radio : y + radio;
  }

  // Los colores del tema (var(--sim-…)) van como estilo: en un atributo SVG no todos los navegadores
  // resuelven las variables.
  function pintarSvg(nodo, nombre, valor) {
    if ((nombre === "fill" || nombre === "stroke") && String(valor).indexOf("var(") === 0) { nodo.style[nombre] = valor; }
    else { nodo.setAttribute(nombre, valor); }
  }

  /* Centro del puerto de una interfaz, en coordenadas de mundo: el mismo
   * punto donde se dibuja el rectángulo del puerto sobre cada nodo. Si la
   * interfaz no existe, se vuelve al centro del equipo para no perder el cable. */
  function puntoPuerto(disp, idIf) {
    var lista = disp.interfaces || [];
    for (var i = 0; i < lista.length; i++) {
      if (lista[i].id === idIf) {
        return posicionPuerto(disp, i, lista.length);
      }
    }
    return { x: disp.x, y: disp.y };
  }

  /* ---------------- Trazo de un cable ----------------
   * Dos cables entre los mismos equipos pueden caer uno sobre otro (switches a la misma altura y bocas de la misma
   * fila) y verse como uno solo. El primero va recto; los que coinciden con otro se curvan, primero hacia afuera de
   * los equipos y después hacia el otro lado. Un trazo es una lista de puntos, de la punta «a» a la «b»: dos si va
   * recto. Todo lo que sigue a un cable (franjas, asas, resalte, DHCP, rótulo) sale de acá. */
  var APARTE_CABLE = 18;   // cuánto se aparta, en el medio, cada cable que se curva
  var CABLES_PEGADOS = 9;  // dos líneas más cerca que esto se ven como una
  var AFUERA_CLARO = 13;   // a partir de acá las dos bocas están del mismo lado de sus equipos

  // Hacia dónde se curva: perpendicular al cable y, si las bocas están en una fila, hacia afuera de los equipos.
  function normalDeCable(pa, pb, da, db) {
    var dx = pb.x - pa.x, dy = pb.y - pa.y, largo = Math.sqrt(dx * dx + dy * dy) || 1;
    var n = { x: -dy / largo, y: dx / largo };
    var afuera = n.x * (pa.x + pb.x - da.x - db.x) / 2 + n.y * (pa.y + pb.y - da.y - db.y) / 2;
    // Si las bocas no están del mismo lado (no hay un «afuera»), hacia abajo o a la izquierda: el rótulo del cable
    // recto va arriba y a la derecha. Da lo mismo de qué punta salga el cable.
    var abajoIzquierda = n.y - n.x;
    var alReves = Math.abs(afuera) > AFUERA_CLARO ? afuera < 0 : (Math.abs(abajoIzquierda) > 0.01 ? abajoIzquierda < 0 : n.y < 0);
    return alReves ? { x: -n.x, y: -n.y } : n;
  }

  function puntosDeCurva(pa, pb, n, aparte) {
    if (!aparte) { return [pa, pb]; }
    var puntos = [];
    for (var i = 0; i <= 16; i++) {
      var t = i / 16, c = 4 * t * (1 - t) * aparte;
      puntos.push({ x: pa.x + (pb.x - pa.x) * t + n.x * c, y: pa.y + (pb.y - pa.y) * t + n.y * c });
    }
    return puntos;
  }

  function distanciaATrazo(p, puntos) {
    var menor = Infinity;
    for (var i = 0; i + 1 < puntos.length; i++) {
      var a = puntos[i], dx = puntos[i + 1].x - a.x, dy = puntos[i + 1].y - a.y, largo = dx * dx + dy * dy;
      var t = largo ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / largo)) : 0;
      menor = Math.min(menor, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    }
    return menor;
  }

  // Qué parte de un trazo corre pegada a otro.
  function parteJunto(uno, otro) {
    var junto = 0;
    for (var i = 1; i < 20; i++) { if (distanciaATrazo(puntoEnRecorrido(uno, i / 20), otro) < CABLES_PEGADOS) { junto += 1; } }
    return junto / 19;
  }

  // Se ven como uno si al menos la mitad de alguno (en la práctica, del más corto) corre junto al otro.
  function trazosPegados(uno, otro) { return parteJunto(uno, otro) >= 0.5 || parteJunto(otro, uno) >= 0.5; }

  // Los trazos de los cables entre dos equipos, en el orden de la red: recto y, si coincide con uno anterior, 1, -1,
  // 2, -2… veces lo que se aparta.
  function trazosDelPar(cables) {
    var puestos = [], porId = {};
    cables.forEach(function (c) {
      var n = normalDeCable(c.pa, c.pb, c.da, c.db), trazo = null;
      for (var k = 0; k <= 2 * cables.length; k++) {
        trazo = puntosDeCurva(c.pa, c.pb, n, (k % 2 ? (k + 1) / 2 : -k / 2) * APARTE_CABLE);
        if (!puestos.some(function (otro) { return trazosPegados(trazo, otro); })) { break; }
      }
      puestos.push(trazo);
      porId[c.id] = trazo;
    });
    return porId;
  }

  // Se calculan una vez por par mientras sus cables no cambien de lugar: cada redibujo los pide cable por cable.
  var trazosGuardados = {};

  function trazoEnlace(e) {
    var a = buscarDisp(e.a.dispositivo), b = buscarDisp(e.b.dispositivo);
    if (!a || !b) { return null; }
    var recto = function () { return [puntoPuerto(a, e.a.interfaz), puntoPuerto(b, e.b.interfaz)]; };
    if (e.tipo === "wireless") { return recto(); }
    var par = [e.a.dispositivo, e.b.dispositivo].sort().join("|");
    var cables = (S.topologia.enlaces || []).filter(function (x) {
      return x.tipo !== "wireless" && [x.a.dispositivo, x.b.dispositivo].sort().join("|") === par;
    });
    // Un cable solo entre sus equipos va recto.
    if (cables.length < 2) { return recto(); }
    cables = cables.map(function (x) {
      var da = buscarDisp(x.a.dispositivo), db = buscarDisp(x.b.dispositivo);
      return { id: x.id, da: da, db: db, pa: puntoPuerto(da, x.a.interfaz), pb: puntoPuerto(db, x.b.interfaz) };
    });
    var firma = cables.map(function (c) { return [c.id, c.pa.x, c.pa.y, c.pb.x, c.pb.y, c.da.x, c.da.y, c.db.x, c.db.y].join(" "); }).join(";");
    var guardado = trazosGuardados[par];
    if (!guardado || guardado.firma !== firma) { guardado = trazosGuardados[par] = { firma: firma, trazos: trazosDelPar(cables) }; }
    return guardado.trazos[e.id] || recto();
  }

  // El pedazo de un trazo entre dos fracciones del recorrido.
  function parteTrazo(puntos, desde, hasta) {
    var n = puntos.length - 1;
    var medios = puntos.filter(function (p, i) { return i / n > desde && i / n < hasta; });
    return [puntoEnRecorrido(puntos, desde)].concat(medios, [puntoEnRecorrido(puntos, hasta)]);
  }

  function ponerTrazo(nodo, puntos) {
    if (nodo.tagName === "polyline") {
      nodo.setAttribute("points", puntos.map(function (p) { return p.x + "," + p.y; }).join(" "));
      return;
    }
    nodo.setAttribute("x1", puntos[0].x); nodo.setAttribute("y1", puntos[0].y);
    nodo.setAttribute("x2", puntos[1].x); nodo.setAttribute("y2", puntos[1].y);
  }

  // La línea de un trazo: <line> si va recto, <polyline> si se curva.
  function nodoTrazo(puntos) {
    var nodo = document.createElementNS("http://www.w3.org/2000/svg", puntos.length === 2 ? "line" : "polyline");
    if (puntos.length > 2) { nodo.setAttribute("fill", "none"); nodo.setAttribute("stroke-linejoin", "round"); }
    ponerTrazo(nodo, puntos);
    return nodo;
  }

  // Los rótulos de los cables entre dos equipos, ya en el lienzo: cada uno se corre, alejándose de su cable, hasta no
  // pisar a los anteriores. Sólo cuando alguno va curvado: los pares rectos se escriben como siempre.
  function separarRotulos(rotulos) {
    var puestos = [];
    rotulos.forEach(function (r) {
      var caja = r.nodo.getBBox();
      function pisa(q) { return caja.x < q.x + q.width && q.x < caja.x + caja.width && caja.y + 2 < q.y + q.height && q.y + 2 < caja.y + caja.height; }
      for (var i = 0; i < 2 * rotulos.length && puestos.some(pisa); i++) {
        r.nodo.setAttribute("y", Number(r.nodo.getAttribute("y")) + (r.abajo ? 1 : -1) * caja.height);
        caja = r.nodo.getBBox();
      }
      puestos.push(caja);
    });
  }

  function renderLienzo() {
    ocultarFicha();
    actualizarLienzoVacio();
    // El botón refleja el modo aunque se haya salido por Esc, por Cancelar o
    // tocando un equipo.
    if (S.botonCable) {
      S.botonCable.classList.toggle("activo", !!S.herramientaCable);
      S.botonCable.setAttribute("aria-pressed", String(!!S.herramientaCable));
    }
    actualizarHerramientasFalla();
    var svgNS = "http://www.w3.org/2000/svg";
    S.vlanesUso = Escenarios.vlanesAsignadas ? Escenarios.vlanesAsignadas(S.topologia) : [];
    // Los cables que cierran un bucle de capa 2 (sin STP): se marcan en su rótulo y en su cartel.
    S.enlacesEnBucle = {};
    try {
      if (S.estado && Motor.buclesL2 && !sinAvisosDeDiseno()) { Motor.buclesL2(S.estado).forEach(function (b) { b.enlaces.forEach(function (id) { S.enlacesEnBucle[id] = true; }); }); }
    } catch (eBucle) { S.enlacesEnBucle = {}; }
    while (S.capaEnlaces.firstChild) { S.capaEnlaces.removeChild(S.capaEnlaces.firstChild); }
    while (S.capaNodos.firstChild) { S.capaNodos.removeChild(S.capaNodos.firstChild); }
    var porId = {};
    (S.topologia.dispositivos || []).forEach(function (d) { porId[d.id] = d; });

    // Dominios: una franja ancha y translúcida debajo de cada cable, con el
    // color de su dominio.
    if (S.cuentaDominios) { S.cuentaDominios.textContent = ""; }
    // Redes IP: cada cable con la red mayoritaria de su segmento.
    var redesVista = S.verDominios === "redes" ? calcularRedesIp() : null;
    S.franjasRedes = [];
    if (redesVista) {
      (S.topologia.enlaces || []).forEach(function (en) {
        var tramos = tramosRedesDeEnlace(redesVista, en);
        var tr = tramoEnlace(en, en.a.dispositivo);
        if (!tr) { return; }
        var n = tramos.length;
        tramos.forEach(function (redes, i) {
          if (!redes.length) { return; }
          var t0 = i / n, t1 = (i + 1) / n;
          var franja = nodoTrazo(parteTrazo(tr, t0, t1));
          franja.setAttribute("stroke", redes[0].color);
          franja.setAttribute("stroke-width", "14"); franja.setAttribute("stroke-linecap", n > 1 ? "butt" : "round");
          var tt = document.createElementNS(svgNS, "title");
          tt.textContent = "Red " + redes.map(function (r) { return r.red + "/" + r.prefijo; }).join(" y ");
          franja.appendChild(tt);
          S.capaEnlaces.appendChild(franja);
          S.franjasRedes.push({ nodo: franja, claves: redes.map(function (r) { return r.clave; }) });
        });
      });
      resaltarRed(S.redResaltada);
      if (S.cuentaDominios) { S.cuentaDominios.textContent = redesVista.lista.length + (redesVista.lista.length === 1 ? " red" : " redes"); }
    }
    dibujarLeyendaRedes(redesVista);
    var calculados = null;
    if (S.verDominios && S.verDominios !== "redes" && S.estado && Motor.dominios) {
      calculados = dominiosActuales();
      var doms = (calculados && calculados[S.verDominios]) || [];
      var palabra = S.verDominios === "colision" ? "colisión" : "broadcast";
      // Un cable troncal está en un dominio de broadcast por cada VLAN que lleva: se parte en tramos iguales, uno por dominio.
      var dominiosDe = {}, ordenCables = [];
      doms.forEach(function (dom, k) {
        dom.enlaces.forEach(function (idE) {
          if (!dominiosDe[idE]) { dominiosDe[idE] = []; ordenCables.push(idE); }
          dominiosDe[idE].push({ dom: dom, k: k });
        });
      });
      ordenCables.forEach(function (idE) {
        var en = buscarEnlace(idE);
        var tr = en && tramoEnlace(en, en.a.dispositivo);
        if (!tr) { return; }
        var lista = dominiosDe[idE], n = lista.length;
        lista.forEach(function (it, i) {
          var t0 = i / n, t1 = (i + 1) / n;
          var franja = nodoTrazo(parteTrazo(tr, t0, t1));
          franja.setAttribute("stroke", COLORES_DOM[it.k % COLORES_DOM.length]);
          franja.setAttribute("stroke-width", "14"); franja.setAttribute("stroke-linecap", n > 1 ? "butt" : "round");
          franja.setAttribute("opacity", "0.35");
          var tt = document.createElementNS(svgNS, "title");
          tt.textContent = "Dominio de " + palabra + " " + (it.k + 1) + (palabra === "broadcast" && it.dom.vlan && it.dom.vlan !== 1 ? " (" + textoVlan(it.dom.vlan) + ")" : "") +
            ": " + it.dom.dispositivos.map(nombreDe).join(", ");
          franja.appendChild(tt);
          S.capaEnlaces.appendChild(franja);
        });
      });
      if (S.cuentaDominios) { S.cuentaDominios.textContent = doms.length + (doms.length === 1 ? " dominio" : " dominios"); }
    }
    actualizarContadores(calculados);

    // Los cables que unen los mismos dos equipos (dos cables entre switches) escalonan sus rótulos para no pisarse.
    var paralelos = {}, rotulosPar = {};
    (S.topologia.enlaces || []).forEach(function (e) {
      var a = porId[e.a.dispositivo], b = porId[e.b.dispositivo];
      if (!a || !b) { return; }
      var parClave = [e.a.dispositivo, e.b.dispositivo].sort().join("|");
      var lugarParalelo = paralelos[parClave] || 0;
      paralelos[parClave] = lugarParalelo + 1;
      var g = document.createElementNS(svgNS, "g");
      g.setAttribute("class", "enlace");
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", mayus(cableTexto(e)) + (nombreCable(e) !== e.id ? ", «" + nombreCable(e) + "»" : "") + ", " + palabraCable(e.tipo) + ", " + (enlaceEnFalla(e) ? "cortado en vivo" : (e.estado === "up" ? "activo" : "caído")) +
        ", del " + puertoTexto(e.a.dispositivo, e.a.interfaz).replace(/^el /, "") +
        " al " + puertoTexto(e.b.dispositivo, e.b.interfaz).replace(/^el /, "") +
        (textoVlanEnlace(e) ? ", " + textoVlanEnlace(e) : "") + (S.enlacesEnBucle && S.enlacesEnBucle[e.id] ? ", " + TEXTO_BUCLE : ""));
      var trazo = trazoEnlace(e), curvado = trazo.length > 2;
      var pa = trazo[0], pb = trazo[trazo.length - 1];
      var x1 = pa.x, y1 = pa.y, x2 = pb.x, y2 = pb.y;
      var dib;
      if (e.tipo === "wireless") {
        dib = document.createElementNS(svgNS, "path");
        var mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - 30;
        dib.setAttribute("d", "M" + x1 + " " + y1 + " Q" + mx + " " + my + " " + x2 + " " + y2);
        dib.setAttribute("fill", "none");
        // Wireless: puntos redondos. Los guiones largos quedan para "caído".
        dib.setAttribute("stroke-dasharray", "1 7");
        dib.setAttribute("stroke-linecap", "round");
      } else {
        dib = nodoTrazo(trazo);
      }
      pintarSvg(dib, "stroke", colorEnlace(e));
      dib.setAttribute("stroke-width", e.tipo === "fibra" ? 5 : 3);
      var brillo = null;
      if (e.tipo === "fibra") {
        // La fibra se distingue por la forma: trazo grueso con un brillo
        // debajo. El color queda para el estado del enlace.
        brillo = nodoTrazo(trazo);
        pintarSvg(brillo, "stroke", colorEnlace(e));
        brillo.setAttribute("stroke-width", 11);
        brillo.setAttribute("stroke-linecap", "round");
        brillo.setAttribute("opacity", "0.25");
        g.appendChild(brillo);
        dib.setAttribute("stroke-linecap", "round");
      }
      // El estado no depende sólo del color (verde y rojo se confunden con
      // daltonismo): un enlace caído además se dibuja con guiones largos.
      var sinSenal = sinSenalPon(e);
      if ((enlaceCaido(e) || sinSenal) && e.tipo !== "wireless") {
        dib.setAttribute("stroke-dasharray", "12 8");
        dib.setAttribute("stroke-linecap", "butt");
        if (brillo) { brillo.setAttribute("stroke-dasharray", "12 8"); brillo.setAttribute("stroke-linecap", "butt"); }
      }
      if (S.enlaceSel === e.id) { dib.setAttribute("stroke-width", e.tipo === "fibra" ? 7 : 5); }
      // VLAN. Un troncal es una doble línea neutra (se distingue sin depender del color); un cable caído o sin señal
      // conserva su rojo y sus guiones. Un cable de acceso toma el color de su VLAN, o dos mitades si sus puntas están en
      // VLAN distintas; con un dominio elegido en «Dominios» manda el color del dominio y el trazo queda como siempre.
      var dib2 = null, centro = null;
      var vlanCable = e.tipo === "wireless" ? null : infoVlanEnlace(e);
      if (vlanCable) {
        var malo = enlaceCaido(e) || sinSenal;
        var elegido = S.enlaceSel === e.id;
        if (vlanCable.troncal) {
          pintarSvg(dib, "stroke", malo ? "var(--sim-mal)" : "var(--sim-tenue)");
          dib.setAttribute("stroke-width", elegido ? 11 : 8);
          centro = nodoTrazo(trazo);
          centro.setAttribute("stroke-width", elegido ? 6 : 4);
          centro.setAttribute("pointer-events", "none");
          pintarSvg(centro, "stroke", "var(--sim-fondo)");
        } else if (!malo && !S.verDominios) {
          var ca = vlanCable.accesos[0] !== null ? colorVlan(vlanCable.accesos[0]) : null;
          var cb = vlanCable.accesos[1] !== null ? colorVlan(vlanCable.accesos[1]) : null;
          var distintas = vlanCable.accesos[0] !== null && vlanCable.accesos[1] !== null && vlanCable.accesos[0] !== vlanCable.accesos[1];
          if (distintas) {
            var mitadA = parteTrazo(trazo, 0, 0.5), mitadB = parteTrazo(trazo, 0.5, 1);
            ponerTrazo(dib, mitadA);
            pintarSvg(dib, "stroke", ca || colorEnlace(e));
            if (brillo) {
              ponerTrazo(brillo, mitadA);
              pintarSvg(brillo, "stroke", ca || colorEnlace(e));
              var brillo2 = nodoTrazo(mitadB);
              brillo2.setAttribute("stroke-width", 11); brillo2.setAttribute("stroke-linecap", "round"); brillo2.setAttribute("opacity", "0.25");
              pintarSvg(brillo2, "stroke", cb || colorEnlace(e));
              g.appendChild(brillo2);
            }
            dib2 = nodoTrazo(mitadB);
            dib2.setAttribute("stroke-width", dib.getAttribute("stroke-width"));
            pintarSvg(dib2, "stroke", cb || colorEnlace(e));
            if (dib.getAttribute("stroke-linecap")) { dib2.setAttribute("stroke-linecap", dib.getAttribute("stroke-linecap")); }
          } else if (ca || cb) {
            pintarSvg(dib, "stroke", ca || cb);
            if (brillo) { pintarSvg(brillo, "stroke", ca || cb); }
          }
        }
      }
      // Un cable que cierra un bucle de capa 2 lleva un halo ámbar debajo (no con un dominio elegido: ahí manda su color).
      if (S.enlacesEnBucle && S.enlacesEnBucle[e.id] && !S.verDominios && e.tipo !== "wireless") {
        var haloBucle = nodoTrazo(trazo);
        haloBucle.setAttribute("stroke-width", "12"); haloBucle.setAttribute("stroke-linecap", "round"); haloBucle.setAttribute("opacity", "0.4");
        haloBucle.setAttribute("pointer-events", "none");
        pintarSvg(haloBucle, "stroke", "var(--sim-aviso)");
        g.insertBefore(haloBucle, g.firstChild);
      }
      g.appendChild(dib);
      if (dib2) { g.appendChild(dib2); }
      if (centro) { g.appendChild(centro); }
      var mid = document.createElementNS(svgNS, "text");
      if (!curvado) {
        mid.setAttribute("x", (x1 + x2) / 2 + 6); mid.setAttribute("y", (y1 + y2) / 2 - 6 - lugarParalelo * 14);
      } else {
        // El rótulo de un cable curvado va del lado de afuera de su curva, donde no pisa a los otros.
        var panza = puntoEnRecorrido(trazo, 0.5), haciaX = panza.x - (x1 + x2) / 2, haciaY = panza.y - (y1 + y2) / 2;
        var alCostado = Math.abs(haciaX) > Math.abs(haciaY);
        // Arriba o abajo de la curva va centrado, para no llegar a los nombres de los equipos.
        mid.setAttribute("x", panza.x + (alCostado ? (haciaX < 0 ? -6 : 6) : 0));
        mid.setAttribute("y", panza.y + (!alCostado && haciaY > 0 ? (S.presentacion ? 17 * escalaRotulos() : 14) : -6));
        mid.setAttribute("text-anchor", !alCostado ? "middle" : (haciaX < 0 ? "end" : "start"));
      }
      mid.setAttribute("font-size", S.presentacion ? String(Math.round(15 * escalaRotulos())) : "12");
      pintarSvg(mid, "fill", colorEnlace(e));
      mid.textContent = nombreCable(e) + (enlaceEnFalla(e) ? " \u26A1 cortado en vivo" : (e.estado === "down" ? " (caído)"
        : ""));
      if (S.enlacesEnBucle && S.enlacesEnBucle[e.id]) {
        mid.textContent += " · bucle";
        pintarSvg(mid, "fill", "var(--sim-aviso)");
      }
      if (sinSenal) {
        mid.textContent = sinSenal.codigo === "D37" ? "faltan " + sinSenal.ctx.faltan + " dB" : "mal conectado";
        var haciaA = Motor.esOnt(buscarDisp(e.a.dispositivo)) ? 0.35 : (Motor.esOnt(buscarDisp(e.b.dispositivo)) ? 0.65 : 0.5);
        var enCable = puntoEnRecorrido(trazo, haciaA);
        mid.setAttribute("x", enCable.x + 6);
        mid.setAttribute("y", enCable.y - 6);
      }
      // Al proyectar, los nombres de enlace sólo estorban: quedan los caídos.
      if (!S.presentacion || enlaceCaido(e) || sinSenal) {
        g.appendChild(mid);
        var delPar = rotulosPar[parClave] || (rotulosPar[parClave] = { curvas: false, rotulos: [] });
        delPar.curvas = delPar.curvas || curvado;
        delPar.rotulos.push({ nodo: mid, abajo: Number(mid.getAttribute("y")) > puntoEnRecorrido(trazo, 0.5).y });
      }
      g.addEventListener("pointerenter", function (ev) { mostrarTipEnlace(ev, e); });
      g.addEventListener("pointerleave", ocultarTip);
      g.addEventListener("focus", function () { mostrarTipEnlace(puntoDe(g), e); });
      g.addEventListener("blur", ocultarTip);
      if (S.moviendoExtremo && S.moviendoExtremo.enlace === e.id) { g.setAttribute("opacity", "0.35"); }
      g.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (S.herramientaFalla === "enlace") { alternarFalla("enlace", e.id); return; }
        if (S.moviendoExtremo) { return; }
        seleccionarEnlace(e.id);
        if (esCelular()) { abrirHoja("configurar"); }
      });
      g.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault(); ev.stopPropagation();
          if (S.herramientaFalla === "enlace") { alternarFalla("enlace", e.id); } else { seleccionarEnlace(e.id); }
        }
      });
      S.capaEnlaces.appendChild(g);
    });
    Object.keys(rotulosPar).forEach(function (k) { if (rotulosPar[k].curvas) { separarRotulos(rotulosPar[k].rotulos); } });

    var etiquetas = [];
    (S.topologia.dispositivos || []).forEach(function (d) {
      var g = document.createElementNS(svgNS, "g");
      g.setAttribute("class", "nodo");
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("data-id", d.id);
      g.setAttribute("aria-label", (d.nombre || d.id) + ", " + nombreTipo(claveDe(d)) + ", " + lineasResumen(d).join(", ") +
        (equipoEnFalla(d) ? ", apagado en vivo" : (d.encendido ? "" : ", apagado")) + ". Flechas: mover.");
      g.setAttribute("transform", "translate(" + d.x + " " + d.y + ")");
      var halo = null;
      if (S.seleccionado === d.id || S.seleccion.indexOf(d.id) >= 0) {
        halo = document.createElementNS(svgNS, "rect");
        halo.setAttribute("class", "seleccion");
        halo.setAttribute("x", -34); halo.setAttribute("y", -32);
        halo.setAttribute("width", 68); halo.setAttribute("height", 64);
        halo.setAttribute("rx", 10);
        halo.setAttribute("fill", "none");
        pintarSvg(halo, "stroke", "var(--sim-acento)");
        halo.setAttribute("stroke-width", 2);
        halo.setAttribute("stroke-dasharray", "5 3");
        g.appendChild(halo);
      }
      var cuerpo = document.createElementNS(svgNS, "g");
      cuerpo.innerHTML = icono(claveDe(d));
      if (equipoApagado(d)) { cuerpo.setAttribute("opacity", "0.4"); }
      g.appendChild(cuerpo);
      if (equipoEnFalla(d)) {
        var rayo = document.createElementNS(svgNS, "text");
        rayo.setAttribute("x", -26); rayo.setAttribute("y", -12);
        rayo.setAttribute("font-size", "18"); pintarSvg(rayo, "fill", "var(--sim-mal)");
        pintarSvg(rayo, "stroke", "var(--sim-fondo)"); rayo.setAttribute("stroke-width", "3");
        rayo.setAttribute("paint-order", "stroke");
        rayo.textContent = "\u26A1";
        g.appendChild(rayo);
      }

      // Los rótulos de puertos van en la capa de los cables, al final: por
      // encima de los cables y por debajo de los equipos, así el fondo del
      // rótulo de otro equipo los tapa si se cruzan.
      var rotulosNodo = [], gRot = null, puntosAbajoNodo = 0;
      if (S.rotulosPuertos && (d.interfaces || []).length) {
        gRot = document.createElementNS(svgNS, "g");
        gRot.setAttribute("class", "rotulos");
        gRot.setAttribute("data-id", d.id);
        gRot.setAttribute("transform", "translate(" + d.x + " " + d.y + ")");
        if (equipoApagado(d)) { gRot.setAttribute("opacity", "0.4"); }
        S.capaEnlaces.appendChild(gRot);
      }
      (d.interfaces || []).forEach(function (iface, idx) {
        var p = posicionPuerto({ id: d.id, x: 0, y: 0, tipo: d.tipo, modelo: d.modelo }, idx, d.interfaces.length);
        var c = document.createElementNS(svgNS, "rect");
        c.setAttribute("x", p.x - 5); c.setAttribute("y", p.y - 5);
        c.setAttribute("width", 10); c.setAttribute("height", 10);
        c.setAttribute("class", "puerto");
        c.setAttribute("tabindex", "0");
        c.setAttribute("role", "button");
        var enBridge = enElBridge(d, iface);
        if (enBridge) { c.setAttribute("class", "puerto enbridge"); c.style.strokeWidth = "2.5"; }
        var vecinos = vecinosDePuerto(d, iface);
        c.setAttribute("aria-label", d.id + ":" + iface.id + ", " + descripcionPuerto(d, iface) + (vecinos.length ? ", " + textoVecinos(vecinos) : ""));
        var ocupado = !!enlaceEnPuerto(d.id, iface.id);
        var comparte = puertoAdmiteMultiplesEnlaces(d, iface);
        pintarSvg(c, "fill", !iface.habilitada ? "var(--sim-apagado)" : (ocupado ? "var(--sim-acento)" : "var(--sim-panel)"));
        // Sin <title>: el navegador abriría su propio cartel encima del cartel del puerto.
        if (gRot) { rotulosNodo.push(crearRotuloPuerto(gRot, d, iface, p)); }
        // Redes IP: el puerto de una interfaz con aviso lleva el color de su propia red.
        var redPuerto = redesVista && redesVista.porMiembro[d.id + "|" + iface.id];
        if (redPuerto && redPuerto.miembro.avisos.length) {
          c.style.stroke = redPuerto.red.color;
          c.style.strokeWidth = "3";
        }
        // VLAN: un puerto de acceso en otra VLAN que la 1 lleva el color de su VLAN, de relleno si tiene cable y está
        // habilitado y de borde si no (así se sigue viendo si está libre); un troncal, sus puntitos.
        if (esSwitchVlan(d)) {
          var cfgVlan = configVlanPuerto(iface);
          if (cfgVlan.modo === "acceso" && colorVlan(cfgVlan.id)) {
            c.style.stroke = colorVlan(cfgVlan.id);
            c.style.strokeWidth = "2.5";
            if (ocupado && iface.habilitada) { pintarSvg(c, "fill", colorVlan(cfgVlan.id)); }
          } else if (cfgVlan.modo === "troncal") {
            var idsTroncal = vlanesDeTroncal(iface);
            if (idsTroncal.length) {
              // El espacio entre este puerto y el de al lado, en la misma fila, para achicar los puntitos si hace falta.
              var vecinoIdx = idx + 1 < d.interfaces.length ? idx + 1 : idx - 1;
              var pVecino = vecinoIdx >= 0 ? posicionPuerto({ id: d.id, x: 0, y: 0, tipo: d.tipo, modelo: d.modelo }, vecinoIdx, d.interfaces.length) : null;
              var espacio = pVecino && pVecino.y === p.y ? Math.abs(pVecino.x - p.x) : 14;
              var extremo = dibujarPuntosTroncal(g, p, idsTroncal, espacio);
              if (p.y > 0) { puntosAbajoNodo = Math.max(puntosAbajoNodo, extremo); }
            }
          }
        }
        if (S.herramientaCable || S.cableOrigen) {
          // Sin origen todavía, sirve cualquier puerto habilitado y libre (el
          // tipo de cable se ajusta a él); con origen, además, el mismo medio.
          var comp = !S.cableOrigen
            ? (iface.habilitada && (!ocupado || comparte))
            : (iface.medio === S.cableTipo && (!ocupado || comparte) && iface.id !== undefined);
          c.setAttribute("opacity", comp ? "1" : "0.3");
          c.setAttribute("stroke-width", comp ? "2" : "1");
          c.style.strokeWidth = "";
        } else if (S.moviendoExtremo) {
          var em = buscarEnlace(S.moviendoExtremo.enlace);
          var sirve = !!em && !motivoPuertoInvalido(em, S.moviendoExtremo.lado, d, iface);
          c.setAttribute("opacity", sirve ? "1" : "0.3");
          c.setAttribute("stroke-width", sirve ? "2" : "1");
          c.style.strokeWidth = "";
        }
        c.addEventListener("pointerenter", function (ev) {
          mostrarTipPuerto(ev, d, iface);
        });
        c.addEventListener("pointerleave", function (ev) {
          ocultarTip();
          // Del puerto de vuelta al equipo: no hay otro aviso de que el puntero volvió.
          if (ev.relatedTarget && g.contains(ev.relatedTarget)) { entrarAlEquipo(ev, d); }
        });
        c.addEventListener("focus", function () { mostrarTipPuerto(puntoDe(c), d, iface); });
        c.addEventListener("blur", ocultarTip);
        c.addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (S.herramientaFalla === "equipo") { alternarFalla("equipo", d.id); return; }
          // Soltar un equipo arrastrado desde un puerto no arranca un cable.
          if (S.nodoArrastrado) { S.nodoArrastrado = false; return; }
          clicPuerto(d, iface);
        });
        c.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            if (S.herramientaFalla === "equipo") { alternarFalla("equipo", d.id); } else { clicPuerto(d, iface); }
          }
        });
        // Con la herramienta de cable activa, cada puerto suma un área de
        // toque invisible más grande (10 px es poco para un dedo). Mide 28 px
        // de alto y lo que deje la separación con los vecinos, para no
        // pisarlos. Fuera del modo cable no existe: taparía el ícono.
        if (S.herramientaCable || S.cableOrigen || S.moviendoExtremo) {
          var dpT = disposicionPuertos(d, d.interfaces.length);
          var arribaT = idx < dpT.arriba;
          var enLado = arribaT ? dpT.arriba : d.interfaces.length - dpT.arriba;
          var anchoToque = Math.max(10, Math.min(28, (arribaT ? dpT.anchoArriba : dpT.anchoAbajo) / Math.max(1, enLado)));
          var toque = document.createElementNS(svgNS, "rect");
          toque.setAttribute("x", p.x - anchoToque / 2); toque.setAttribute("y", p.y - 14);
          toque.setAttribute("width", anchoToque); toque.setAttribute("height", 28);
          toque.setAttribute("fill", "transparent");
          toque.setAttribute("class", "toque");
          toque.setAttribute("aria-hidden", "true");
          toque.addEventListener("click", function (ev) {
            ev.stopPropagation();
            clicPuerto(d, iface);
          });
          g.appendChild(toque);
        }
        g.appendChild(c);
      });

      // La etiqueta va después de los puertos: queda por encima en el orden
      // de dibujado y arranca debajo del borde inferior de los marcadores.
      var etq = crearEtiqueta(g, d);
      etq.halo = halo;
      etq.rotulos = rotulosNodo;
      etq.puntosAbajo = puntosAbajoNodo;
      etiquetas.push(etq);

      g.addEventListener("pointerenter", function (ev) { entrarAlEquipo(ev, d); });
      g.addEventListener("pointerleave", salirDelEquipo);
      // Sólo el foco del equipo mismo: el de sus puertos muestra el del puerto.
      g.addEventListener("focus", function () {
        if (!(S.navegando && mostrarFicha(d.id))) { mostrarTipNodo(puntoDe(g), d); }
      });
      g.addEventListener("blur", salirDelEquipo);
      g.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (S.herramientaFalla === "equipo") { alternarFalla("equipo", d.id); return; }
        // En modo cableado, tocar el equipo fuera de sus puertos es salir del
        // modo: se selecciona el equipo y se avisa.
        if ((S.herramientaCable || S.cableOrigen) && !S.colocando && !S.moviendoExtremo) {
          salirModoCable(d);
          return;
        }
        if (S.colocando || S.herramientaCable || S.moviendoExtremo) { return; }
        // El clic con que termina el arrastre de varios no deja elegido sólo a uno.
        if (S.arrastreGrupo) { S.arrastreGrupo = false; return; }
        if (ev.shiftKey) { alternarEnSeleccion(d.id); return; }
        seleccionar(d.id);
        if (esCelular()) { abrirHoja("configurar"); }
      });
      g.addEventListener("keydown", function (ev) {
        if (ev.target !== g) { return; }
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          if (S.herramientaFalla === "equipo") { alternarFalla("equipo", d.id); return; }
          // Como con el clic: en modo cableado, el equipo saca del modo.
          if ((S.herramientaCable || S.cableOrigen) && !S.colocando && !S.moviendoExtremo) {
            salirModoCable(d);
          } else if (ev.shiftKey) {
            alternarEnSeleccion(d.id);
          } else {
            seleccionar(d.id);
          }
          enfocarNodo(d.id);
          return;
        }
        if (moverConTeclado(d, ev)) { ev.preventDefault(); ev.stopPropagation(); }
      });
      g.addEventListener("pointerdown", function (ev) { arrastreNodo(ev, d, g); });
      S.capaNodos.appendChild(g);
    });
    resolverSolapes(etiquetas);
    ajustarAltoLeyendas();
    dibujarAsas();
    reubicarAnim();
    aplicarVista();
    actualizarCelular();
  }

  /* ---------------- Etiquetas del lienzo ---------------- */

  // Los puertos ocupan el perímetro del ícono (±26 px) con marcadores de
  // 10 px: la etiqueta arranca 6 px por debajo del borde del marcador.
  var ETIQUETA_TOP = 26 + 5 + 6;
  var ETIQUETA_MIN = 14;

  function crearEtiqueta(g, d) {
    var svgNS = "http://www.w3.org/2000/svg";
    var grupo = document.createElementNS(svgNS, "g");
    grupo.setAttribute("class", "etiqueta");
    // Modo presentación: todo el rótulo crece un 25 %.
    var escala = (S.presentacion ? 1.25 : 1) * escalaRotulos();
    var textos = [d.nombre || d.id].concat(lineasResumen(d));
    var lineas = textos.map(function (t, i) {
      var fondo = document.createElementNS(svgNS, "rect");
      fondo.setAttribute("class", "fondoetq");
      fondo.setAttribute("rx", 3);
      var txt = document.createElementNS(svgNS, "text");
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("fill", "currentColor");
      if (i === 0) { txt.setAttribute("font-weight", "600"); } else { txt.setAttribute("class", "mono"); }
      txt.textContent = t;
      grupo.appendChild(fondo);
      grupo.appendChild(txt);
      return { fondo: fondo, texto: txt, tam: Math.round((i === 0 ? 16 : 14) * escala * 10) / 10 };
    });
    g.appendChild(grupo);
    return { d: d, grupo: grupo, lineas: lineas, dy: 0, caja: null, minimo: ETIQUETA_MIN * escalaRotulos(), paso: 2 * escalaRotulos() };
  }

  // El armado de un rótulo va en tres tiempos para no alternar lecturas y
  // escrituras de layout: fijar tamaños (escritura), medir (lectura) y
  // ubicar (escritura).
  function fijarTamanos(e) {
    e.lineas.forEach(function (l) { l.texto.setAttribute("font-size", l.tam); });
  }

  // El ancho sale del texto real; si el lienzo no está visible y el
  // navegador no puede medir, se estima.
  function medirEtiqueta(e) {
    e.lineas.forEach(function (l) {
      var w = 0;
      try { w = l.texto.getComputedTextLength(); } catch (err) { w = 0; }
      l.ancho = w || l.texto.textContent.length * l.tam * 0.58;
    });
  }

  function ubicarEtiqueta(e) {
    var y = ETIQUETA_TOP + (e.base || 0) + e.dy, ancho = 0, pad = 3;
    e.lineas.forEach(function (l) {
      var w = l.ancho;
      l.texto.setAttribute("y", Math.round(y + l.tam * 0.85));
      l.fondo.setAttribute("x", Math.round(-w / 2 - pad));
      l.fondo.setAttribute("y", Math.round(y - pad + 1));
      l.fondo.setAttribute("width", Math.round(w + pad * 2));
      l.fondo.setAttribute("height", Math.round(l.tam * 1.1 + pad * 2 - 2));
      ancho = Math.max(ancho, w + pad * 2);
      y += l.tam * 1.2;
    });
    e.caja = { x1: -ancho / 2, x2: ancho / 2, y1: ETIQUETA_TOP + (e.base || 0) + e.dy - pad, y2: y + pad };
    return e.caja;
  }

  function maquetarEtiqueta(e) {
    fijarTamanos(e);
    medirEtiqueta(e);
    return ubicarEtiqueta(e);
  }

  function cajaMundo(e) {
    return { x1: e.d.x + e.caja.x1, x2: e.d.x + e.caja.x2, y1: e.d.y + e.caja.y1, y2: e.d.y + e.caja.y2 };
  }

  function seSolapan(a, b) {
    return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  }

  // Una pasada: de arriba hacia abajo, cada etiqueta que pisa a una ya
  // ubicada baja un escalón de tipografía (sin pasar del mínimo) y, si
  // todavía choca, se desplaza hacia abajo lo justo para despejarla.
  function resolverSolapes(etiquetas) {
    // Rótulos de puertos: el del equipo arranca debajo de los que cuelgan
    // hacia abajo. Los de otros equipos no lo corren: son tiras finas, y un
    // rótulo lejos de su equipo se lee peor que un cruce chico.
    etiquetas.forEach(function (e) {
      e.base = 0;
      (e.rotulos || []).forEach(function (r) {
        if (r.lado !== "arriba") { e.base = Math.max(e.base, cajaRotuloPuerto(r).y2 + 3 - ETIQUETA_TOP); }
      });
      // Y debajo de los puntitos de los troncales.
      if (e.puntosAbajo) { e.base = Math.max(e.base, e.puntosAbajo + 3 - ETIQUETA_TOP); }
    });
    etiquetas.forEach(fijarTamanos);
    etiquetas.forEach(medirEtiqueta);
    etiquetas.forEach(ubicarEtiqueta);
    var orden = etiquetas.slice().sort(function (a, b) { return (a.d.y - b.d.y) || (a.d.x - b.d.x); });
    var ubicadas = [];
    orden.forEach(function (e) {
      var choca = function () {
        var c = cajaMundo(e);
        for (var i = 0; i < ubicadas.length; i++) {
          var o = cajaMundo(ubicadas[i]);
          if (seSolapan(c, o)) { return o; }
        }
        return null;
      };
      var otra = choca();
      // Primero se achica de a un escalón hasta el mínimo: un rótulo más
      // chico pero junto a su equipo se lee mejor que uno desplazado.
      while (otra && e.lineas.some(function (l) { return l.tam > e.minimo; })) {
        e.lineas.forEach(function (l) { l.tam = Math.max(e.minimo, l.tam - e.paso); });
        maquetarEtiqueta(e);
        otra = choca();
      }
      var vueltas = 0;
      while (otra && vueltas < 6) {
        e.dy += otra.y2 - cajaMundo(e).y1 + 2;
        ubicarEtiqueta(e);
        otra = choca();
        vueltas++;
      }
      ubicadas.push(e);
    });
    // El recuadro de selección abarca el ícono y todo su rótulo.
    etiquetas.forEach(function (e) {
      if (e.halo && e.caja) {
        var ancho = Math.max(68, Math.round(e.caja.x2 - e.caja.x1) + 8);
        e.halo.setAttribute("x", -ancho / 2);
        e.halo.setAttribute("width", ancho);
        e.halo.setAttribute("height", Math.round(e.caja.y2 + 32 + 4));
      }
    });
  }

  function mostrarTipNodo(ev, d) {
    ocultarFicha();
    var prim = primeraIp(d);
    if (Motor.esSplitter(d)) {
      S.tooltip.innerHTML = "<b>" + escapar(d.nombre || d.id) + "</b> (splitter " + (d.modelo === "1x32" ? "1:32" : "1:8") + ")<br>" +
        "pasivo: sin IP ni energía";
      S.tooltip.style.display = "block";
      posicionarTip(ev);
      return;
    }
    S.tooltip.innerHTML = "<b>" + escapar(d.nombre || d.id) + "</b> (" + escapar(d.tipo) + ")<br>" +
      (prim ? escapar(prim.ip + "/" + prim.prefijo) : "sin IP") + "<br>" +
      (equipoEnFalla(d) ? "apagado en vivo" : (d.encendido ? "encendido" : "apagado"));
    S.tooltip.style.display = "block";
    posicionarTip(ev);
  }

  /* ---------------- Velocidad de los enlaces ---------------- */

  var TEXTO_GPON = "GPON: 2,5 Gbps de bajada y 1,25 de subida, compartidos";

  // Lo que anda cada cable ahora, con las fallas en vivo aplicadas. Se calcula al pedirlo y
  // reconstruirEstado lo descarta.
  function velocidadCable(e) {
    if (!S.velocidades) { S.velocidades = Motor.velocidades(topologiaSimulada()); }
    return S.velocidades[e.id] || { clase: "sin-enlace", mbps: null, limitan: [] };
  }

  // Hasta 999 en Mbps; desde 1000, en Gbps con coma y un decimal: «100 Mbps», «1 Gbps», «2,5 Gbps», «1,2 Gbps».
  function textoMbps(mbps) {
    return mbps < 1000 ? mbps + " Mbps" : String(Math.round(mbps / 100) / 10).replace(".", ",") + " Gbps";
  }

  // Cómo se llama lo que fija la capacidad de un puerto en cada medio: la tecnología del cobre, el módulo
  // de la fibra y el estándar del Wi-Fi.
  var NOMBRES_CAPACIDAD = {
    ethernet: { 100: "Fast Ethernet", 1000: "Gigabit Ethernet", 2500: "2,5 Gigabit", 5000: "5 Gigabit", 10000: "10 Gigabit" },
    fibra: { 1000: "SFP", 10000: "SFP+" },
    wireless: { 11: "802.11b", 54: "802.11g", 300: "802.11n", 867: "802.11ac", 1201: "802.11ax" }
  };
  var ROTULO_CAPACIDAD = { ethernet: "Tecnología", fibra: "Módulo", wireless: "Estándar Wi-Fi" };

  // «Fast Ethernet (100 Mbps)», «SFP+, 10 Gbps» o «802.11n (300 Mbps)».
  function textoCapacidad(medio, mbps) {
    var nombre = NOMBRES_CAPACIDAD[medio][mbps];
    return medio === "fibra" ? nombre + ", " + textoMbps(mbps) : nombre + " (" + textoMbps(mbps) + ")";
  }

  // La velocidad de un cable en una línea: «velocidad 100 Mbps», «sin enlace» o la de GPON.
  function lineaVelocidad(e, rotulo) {
    var v = velocidadCable(e);
    if (v.clase === "gpon") { return TEXTO_GPON; }
    return rotulo + (v.mbps !== null ? textoMbps(v.mbps) : "sin enlace");
  }

  // Quién limita: el tope que se eligió, o lo que lleva el puerto según su medio.
  function textoLimitante(x, mbps) {
    var nombre = NOMBRES_CAPACIDAD[x.medio][x.capacidad];
    var quien = x.interfaz + " de " + nombreDe(x.dispositivo);
    if (x.tope) { return quien + ", que tiene elegido «Hasta " + textoMbps(mbps) + "»"; }
    if (x.medio === "fibra") { return quien + ", con módulo " + nombre + " de " + textoMbps(x.capacidad); }
    return quien + ", de " + (x.medio === "wireless" ? "estándar " : "tecnología ") + textoCapacidad(x.medio, x.capacidad);
  }

  // Quién decide la velocidad de un cable que negocia.
  function motivoVelocidad(v) {
    var lentos = v.limitan.map(function (x) { return textoLimitante(x, v.mbps); }).join("; y ");
    var texto;
    if (v.hub) {
      texto = "Un hub repite bits: todo su dominio de colisión anda a la velocidad del puerto más lento. " +
        (lentos ? "Acá lo frena " + lentos + "." : "Acá no hay ninguno por debajo de los " + textoMbps(v.mbps) + " del hub.");
    } else {
      texto = lentos ? "La limita " + lentos + "." : "Las dos puntas llegan a " + textoMbps(v.mbps) + ".";
    }
    if (v.medio === "fibra") { texto += " En la realidad la fibra no negocia: la velocidad la fija el módulo de cada punta, y el simulador toma la menor."; }
    if (v.medio === "wireless") { texto += " Son velocidades teóricas de una antena 2×2: dentro del alcance, la distancia no las cambia."; }
    return texto;
  }

  // Lo que tarda en salir por el cable una trama de 1500 bytes (12 000 bits).
  function textoTransmision(mbps) {
    var us = 12000 / mbps;
    return us >= 1000 ? textoDb(us / 1000) + " ms" : textoDb(us) + " µs";
  }

  function textoVelocidadPuerto(d, iface) {
    var maximo = Motor.maximoPuerto(d, iface);
    if (maximo === null) { return ""; }
    var anuncia = Motor.velocidadPuerto(d, iface);
    return "velocidad: hasta " + textoMbps(anuncia) + (anuncia < maximo ? " (tope elegido)" : "");
  }

  function mostrarTipPuerto(ev, d, iface) {
    ocultarFicha();
    var vecinos = vecinosDePuerto(d, iface);
    var velocidad = textoVelocidadPuerto(d, iface);
    S.tooltip.innerHTML = "<b>" + escapar((d.nombre || d.id) + " · " + iface.id) + "</b><br>" + escapar(descripcionPuerto(d, iface)) +
      (velocidad ? "<br>" + escapar(velocidad) : "") +
      (vecinos.length === 1 ? "<br>" + escapar(textoVecinos(vecinos)) : "") +
      (vecinos.length > 1 ? "<br>conectado a " + vecinos.length + " equipos:<br>" + vecinos.map(escapar).join("<br>") : "");
    S.tooltip.style.display = "block";
    posicionarTip(ev);
  }

  function mostrarTipEnlace(ev, e) {
    ocultarFicha();
    var d = "";
    if (e.tipo === "wireless") {
      var a = buscarDisp(e.a.dispositivo), b = buscarDisp(e.b.dispositivo);
      if (a && b) {
        var dist = Math.round(Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2)));
        var umbral = (S.estado && S.estado.umbralWireless) || (Motor.umbralWireless || 250);
        d = "<br>distancia " + dist + " / máxima " + umbral;
      }
    }
    S.tooltip.innerHTML = "<b>" + escapar(nombreCable(e)) + "</b> " + escapar(e.tipo) + "<br>" +
      escapar(lineaVelocidad(e, "velocidad ")) + (velocidadCable(e).clase === "gpon" ? "<br>retardo " : ", retardo ") +
      escapar(String(e.retardoMs)) + " ms<br>estado " + (enlaceEnFalla(e) ? "cortado en vivo" : escapar(e.estado)) + d +
      (esCablePon(e) ? "<br>longitud " + textoDb(kmDeCable(e)) + " km" : "") +
      (sinSenalPon(e) ? "<br>" + escapar(sinSenalPon(e).detalle) : "") +
      (textoVlanEnlace(e) ? "<br>" + escapar(textoVlanEnlace(e)) : "") +
      (S.enlacesEnBucle && S.enlacesEnBucle[e.id] ? "<br><b>Ojo:</b> " + escapar(TEXTO_BUCLE) : "");
    S.tooltip.style.display = "block";
    posicionarTip(ev);
  }

  function posicionarTip(ev) {
    var rect = S.tooltip.parentElement.getBoundingClientRect();
    var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    // Se mide en la esquina, para que el borde no lo angoste.
    S.tooltip.style.left = "0px"; S.tooltip.style.top = "0px";
    var ancho = S.tooltip.offsetWidth, alto = S.tooltip.offsetHeight;
    // Va abajo a la derecha del puntero; si no entra (un AP con muchos clientes), se corre adentro o va arriba.
    var arriba = y + 12 + alto > rect.height - 4 ? y - 12 - alto : y + 12;
    S.tooltip.style.left = Math.max(4, Math.min(x + 12, rect.width - ancho - 4)) + "px";
    S.tooltip.style.top = Math.max(4, arriba) + "px";
  }

  function ocultarTip() { S.tooltip.style.display = "none"; }

  // Con el teclado no hay puntero: el tooltip se ubica junto al elemento enfocado.
  function puntoDe(n) {
    var r = n.getBoundingClientRect();
    return { clientX: r.right, clientY: r.top };
  }

  /* ---------------- Ficha del equipo ----------------
   * Con el puntero quieto sobre un equipo, o al llegar con Tab, el cartel corto
   * deja lugar a una ficha: direcciones y los puertos dibujados como bocas. Sólo
   * muestra lo que ya se puede leer en el inspector: sin avisos ni veredictos. */

  var DEMORA_FICHA = 350;
  var FICHA_MAX_BOCAS = 16;
  var FICHA_BOCAS_LIBRES = 4;
  var TIPOS_CON_PUERTA = ["pc", "servidor", "camara", "iot"];

  // Las direcciones cargadas: [interfaz, dirección, es por DHCP].
  function direccionesDe(d) {
    var lineas = [];
    (d.interfaces || []).forEach(function (f) {
      // Los puertos del bridge no tienen IP propia.
      if (enElBridge(d, f)) { return; }
      var dhcp = f.modo === "dhcp";
      if (f.ip) {
        var sinPrefijo = f.prefijo === null || f.prefijo === undefined || f.prefijo === "";
        lineas.push([f.id, f.ip + (sinPrefijo ? "" : "/" + f.prefijo), dhcp]);
      } else if (dhcp) { lineas.push([f.id, "DHCP sin IP", false]); }
    });
    if (d.tipo === "router" && d.bridge && d.bridge.ip) { lineas.push(["bridge", d.bridge.ip + "/" + d.bridge.prefijo, false]); }
    if (d.tipo === "router" && Escenarios.subinterfacesVirtuales) {
      Escenarios.subinterfacesVirtuales(d).forEach(function (x) {
        if (x.ip) { lineas.push([x.id, x.ip + "/" + x.prefijo, false]); }
      });
    }
    return lineas;
  }

  // Con muchos puertos van los que tienen cable o IP; el resto se cuenta.
  function bocasDe(d) {
    var todas = d.interfaces || [];
    // Cableando se suman, además, las primeras bocas que sirven para el cable.
    var utiles = 0;
    var visibles = todas.length > FICHA_MAX_BOCAS
      ? todas.filter(function (f) {
        if (extremosDe(d, f).length || f.ip) { return true; }
        if (utiles < FICHA_BOCAS_LIBRES && bocaDisponible(d, f) === true) { utiles += 1; return true; }
        return false;
      }) : todas;
    var libres = 0, deshabilitados = 0;
    todas.forEach(function (f) {
      if (visibles.indexOf(f) >= 0) { return; }
      if (f.habilitada) { libres += 1; } else { deshabilitados += 1; }
    });
    var resto = [];
    if (libres) { resto.push(libres + (libres === 1 ? " libre" : " libres")); }
    if (deshabilitados) { resto.push(deshabilitados + (deshabilitados === 1 ? " deshabilitado" : " deshabilitados")); }
    return { visibles: visibles, resto: resto.join(", ") };
  }

  // El dibujo de una boca: RJ45 con sus contactos y luces, la ranura de un módulo de fibra, el
  // conector verde de un puerto PON o una antena.
  function dibujoBoca(d, f) {
    var chapa = "<rect class='chapa' x='1' y='1' width='42' height='34' rx='5'/>";
    // Un splitter es pasivo: no tiene luces.
    var luces = Motor.esSplitter(d) ? "" : "<rect class='led enlace' x='4' y='4' width='6' height='3' rx='1'/>" +
      "<rect class='led actividad' x='34' y='4' width='6' height='3' rx='1'/>";
    var centro;
    if (f.medio === "wireless") {
      centro = "<path class='antena' d='M22 29V19M15 19a9 9 0 0 1 14 0M10 14a16 16 0 0 1 24 0'/>" +
        "<circle class='hueco' cx='22' cy='29' r='3'/>";
    } else if (f.medio === "fibra" && (Motor.esOlt(d) || Motor.esOnt(d) || Motor.esSplitter(d))) {
      centro = "<rect x='12' y='9' width='20' height='21' rx='3' fill='#16a34a'/><rect class='hueco' x='16' y='13' width='12' height='13' rx='2'/>" +
        "<circle cx='22' cy='19.5' r='2.4' fill='#e2e8f0'/>";
    } else if (f.medio === "fibra") {
      centro = "<rect class='hueco' x='6' y='11' width='32' height='18' rx='2'/>" +
        "<circle cx='15' cy='20' r='4.5' fill='#1d4ed8'/><circle cx='29' cy='20' r='4.5' fill='#1d4ed8'/>" +
        "<circle cx='15' cy='20' r='1.6' fill='#e2e8f0'/><circle cx='29' cy='20' r='1.6' fill='#e2e8f0'/>";
    } else {
      var contactos = "";
      for (var i = 0; i < 8; i++) { contactos += "M" + (16.4 + i * 1.6).toFixed(1) + " 10v5"; }
      centro = "<path class='hueco' d='M8 31V14h6V9h16v5h6v17z'/><path class='contacto' d='" + contactos + "'/>";
    }
    return "<svg viewBox='0 0 44 36' aria-hidden='true' focusable='false'>" + chapa + luces + centro +
      "<path class='tacha' d='M9 9L35 31M35 9L9 31'/></svg>";
  }

  function bocaHtml(d, f, redes) {
    var estado = estadoPuerto(d, f);
    var cables = extremosDe(d, f);
    // Los cables caídos de un punto de acceso se cuentan aparte.
    var activos = cables.filter(function (x) { return !enlaceCaido(x.enlace); });
    var caidos = cables.length - activos.length;
    var vecino = estado;
    if (estado === "ocupado" || estado === "AP activo") {
      vecino = activos.length > 1 ? activos.length + " equipos" : nombreDe(activos[0].dispositivo);
    }
    // En renglón aparte, para que un nombre largo no lo deje afuera.
    var aparte = caidos && estado === "AP activo" ? "<span class='cortados'>y " + caidos + (caidos === 1 ? " cortado" : " cortados") + "</span>" : "";
    // La luz de enlace pide energía y un puerto habilitado en las dos puntas, y señal si es óptico.
    var sinEnergia = Motor.esSplitter(d) || equipoApagado(d);
    var conLuz = !sinEnergia && f.habilitada && activos.some(function (x) {
      var otro = buscarDisp(x.dispositivo), puerto = otro && buscarIface(otro, x.interfaz);
      return !!puerto && puerto.habilitada && !equipoApagado(otro) && !sinSenalPon(x.enlace);
    });
    var sinSenal = !conLuz && activos.some(function (x) { return !!sinSenalPon(x.enlace); });
    var punta = redes && redes.porMiembro[d.id + "|" + f.id];
    var sirve = bocaDisponible(d, f);
    var origen = S.cableOrigen && S.cableOrigen.dispositivo === d.id && S.cableOrigen.interfaz === f.id;
    // VLAN: un puerto de acceso (que no sea de la VLAN 1) con el color de su VLAN; un troncal, con puntitos.
    var cfgV = esSwitchVlan(d) ? configVlanPuerto(f) : null;
    var colorV = cfgV && cfgV.modo === "acceso" ? colorVlan(cfgV.id) : null;
    var idsV = cfgV && cfgV.modo === "troncal" ? vlanesDeTroncal(f) : [];
    var puntosV = "";
    if (idsV.length) {
      puntosV = "<span class='puntosvlan' role='img' aria-label='" + escapar(textoVlanPuerto(d, f)) + "'>" + (idsV.length <= 3 ? idsV : idsV.slice(0, 2)).map(function (v) {
        return "<i style='background:" + colorVlan(v) + "'></i>";
      }).join("") + (idsV.length > 3 ? "<b>+</b>" : "") + "</span>";
    }
    var estilo = [];
    if (punta) { estilo.push("--red:" + punta.red.color); }
    if (colorV) { estilo.push("--vlan:" + colorV); }
    return "<div class='boca " + (estado === "AP activo" ? "ap" : estado) + (enElBridge(d, f) ? " enbridge" : "") +
      (sirve === false ? " nosirve" : "") + (origen ? " origen" : "") +
      (conLuz ? " conluz" : "") + (sinSenal ? " sinsenal" : "") + (sinEnergia ? " sinenergia" : "") +
      (punta ? " conred" : "") + (colorV ? " convlan" : "") + "'" + (estilo.length ? " style='" + estilo.join(";") + "'" : "") +
      " data-puerto='" + escapar(f.id) + "'" + (textoVlanPuerto(d, f) ? " title='" + escapar(textoVlanPuerto(d, f)) + "'" : "") + ">" +
      "<span class='nombre mono'>" + escapar(f.id) + "</span><span class='conector'>" + dibujoBoca(d, f) + "</span>" + puntosV +
      (colorV ? "<span class='vlan'>" + escapar(textoVlan(cfgV.id)) + "</span>" : "") +
      (punta ? "<span class='franja' style='background:" + punta.red.color + "'></span>" : "") +
      "<span class='vecino'>" + escapar(vecino) + "</span>" + aparte + "</div>";
  }

  // Si una boca sirve para el cable que se está armando o la punta que se está moviendo;
  // null fuera de esos modos. Como en el lienzo, pero además descarta el puerto deshabilitado,
  // que daría D01.
  function bocaDisponible(d, f) {
    if (S.moviendoExtremo) {
      var em = buscarEnlace(S.moviendoExtremo.enlace);
      return !!em && !motivoPuertoInvalido(em, S.moviendoExtremo.lado, d, f);
    }
    if (!S.herramientaCable && !S.cableOrigen) { return null; }
    var o = S.cableOrigen;
    if (o && o.dispositivo === d.id && o.interfaz === f.id) { return true; }
    var libre = !enlaceEnPuerto(d.id, f.id) || puertoAdmiteMultiplesEnlaces(d, f);
    return f.habilitada && libre && (!o || f.medio === S.cableTipo);
  }

  function ayudaBocas() {
    if (S.moviendoExtremo) { return "Elegí la boca nueva para la punta del cable."; }
    if (S.cableOrigen) { return "Elegí la boca donde termina el cable."; }
    if (S.herramientaCable) { return "Elegí la boca donde empieza el cable."; }
    return "Clic en una boca libre para conectar un cable, o en una ocupada para ver el cable.";
  }

  function fichaHtml(d, columnas) {
    var splitter = Motor.esSplitter(d);
    var clave = claveDe(d);
    // La pestaña de carpeta: el lado derecho baja en curva hasta el cuerpo.
    var h = "<div class='pestana'><b>" + escapar(d.nombre || d.id) + "</b><span class='tipo'>· " + escapar(nombreTipo(clave)) + "</span>" +
      "<svg class='solapa' viewBox='0 0 22 30' preserveAspectRatio='none' aria-hidden='true' focusable='false'>" +
      "<path class='relleno' d='M0 .6C14 .6 8 29.4 22 29.4V32H0z'/><path class='borde' d='M0 .6C14 .6 8 29.4 22 29.4'/></svg></div>";
    h += "<div class='cuerpo'><div class='cabeza'><svg class='dibujo" + (equipoApagado(d) && !splitter ? " sinenergia" : "") +
      "' viewBox='-27 -17 54 34' aria-hidden='true' focusable='false'>" + icono(clave) + "</svg><div class='datos'>";
    var luz = splitter ? "" : (equipoEnFalla(d) ? " falla" : (d.encendido ? " encendida" : ""));
    h += "<div class='estado'><span class='luz" + luz + "'></span>" + (splitter ? "pasivo: sin IP ni energía"
      : (equipoEnFalla(d) ? "apagado en vivo" : (d.encendido ? "encendido" : "apagado"))) + "</div>";
    if (!splitter) {
      var dirs = direccionesDe(d);
      var conPuerta = TIPOS_CON_PUERTA.indexOf(d.tipo) >= 0;
      dirs.forEach(function (x) {
        h += "<div class='dir'><span class='mono'>" + escapar(x[0]) + "</span><span class='mono'>" + escapar(x[1]) + "</span>" +
          (x[2] ? "<span class='tenue'>DHCP</span>" : "") + "</div>";
      });
      if (d.tipo !== "switch-l2") {
        if (!dirs.length) { h += "<div class='dir tenue'>sin IP</div>"; }
        [["puerta de enlace", d.gateway], ["DNS", d.dns]].forEach(function (x) {
          if (!x[1] && !conPuerta) { return; }
          h += "<div class='dir'><span class='tenue'>" + x[0] + "</span><span class='mono'>" + escapar(x[1] || "—") + "</span></div>";
        });
      }
    }
    h += "</div></div>";
    var bocas = bocasDe(d);
    var redes = S.verDominios === "redes" ? calcularRedesIp() : null;
    if (bocas.visibles.length || bocas.resto) {
      h += "<div class='frente'>";
      if (bocas.visibles.length) {
        h += "<div class='bocas' style='--columnas:" + Math.min(columnas, bocas.visibles.length) + "'>" +
          bocas.visibles.map(function (f) { return bocaHtml(d, f, redes); }).join("") + "</div>";
      }
      if (bocas.resto) { h += "<div class='resto tenue'>" + (bocas.visibles.length ? "y " : "") + bocas.resto + "</div>"; }
      if (bocas.visibles.length) { h += "<div class='ayudaboca'>" + escapar(ayudaBocas()) + "</div>"; }
      h += "</div>";
    }
    return h + "</div>";
  }

  // Cuántas bocas entran a lo ancho: de 3 a 8. Cero si ni el mínimo entra.
  function columnasFicha(ancho, bocas) {
    var letra = parseFloat(getComputedStyle(S.ficha).fontSize) || 12;
    // Se descuentan los márgenes del cuerpo y del frente.
    var caben = Math.floor((ancho - 45 + 2) / (5.8 * letra + 2));
    if (caben < Math.min(3, bocas)) { return 0; }
    return Math.max(1, Math.min(8, caben));
  }

  // Al costado del equipo (derecha, izquierda, abajo o arriba), sin taparlo, dentro
  // del lienzo y debajo de la barra. Devuelve si encontró lugar.
  function ubicarFicha(d, g) {
    var zona = S.ficha.parentElement.getBoundingClientRect();
    var caja = g.getBoundingClientRect();
    var margen = 6, sep = 8;
    var area = { x1: margen, y1: margenVista(), x2: zona.width - margen, y2: zona.height - margen };
    var eq = { x1: caja.left - zona.left, y1: caja.top - zona.top, x2: caja.right - zona.left, y2: caja.bottom - zona.top };
    // Un equipo que quedó fuera de la vista no tiene al lado dónde ponerla.
    if (eq.x2 <= 0 || eq.x1 >= zona.width || eq.y2 <= area.y1 || eq.y1 >= zona.height) { return false; }
    function entre(v, min, max) { return Math.max(min, Math.min(v, max)); }
    function alCostado(h) { return entre((eq.y1 + eq.y2 - h) / 2, area.y1, area.y2 - h); }
    function centrada(w) { return entre((eq.x1 + eq.x2 - w) / 2, area.x1, area.x2 - w); }
    var lados = [
      { ancho: area.x2 - eq.x2 - sep, en: function (w, h) { return { x: eq.x2 + sep, y: alCostado(h) }; } },
      { ancho: eq.x1 - sep - area.x1, en: function (w, h) { return { x: eq.x1 - sep - w, y: alCostado(h) }; } },
      { ancho: area.x2 - area.x1, en: function (w) { return { x: centrada(w), y: eq.y2 + sep }; } },
      { ancho: area.x2 - area.x1, en: function (w, h) { return { x: centrada(w), y: eq.y1 - sep - h }; } }
    ];
    var bocas = bocasDe(d).visibles.length;
    var st = S.ficha.style;
    var tipo = claveDe(d) === "router-8" ? "router" : claveDe(d);
    if (!COLORES_ICONO[tipo]) { tipo = "iot"; }
    st.setProperty("--tipo-claro", COLORES_ICONO[tipo][1]);
    st.setProperty("--tipo-oscuro", COLORES_ICONO_OSCURO[tipo]);
    st.display = "block";
    // Primero entera en cualquiera de los lados; si no, compacta.
    var formas = ["fichaequipo", "fichaequipo compacta"];
    for (var j = 0; j < formas.length; j++) {
      for (var i = 0; i < lados.length; i++) {
        var ancho = Math.floor(lados[i].ancho);
        if (ancho < 160) { continue; }
        S.ficha.className = formas[j];
        var columnas = columnasFicha(ancho, bocas);
        if (bocas && !columnas) { continue; }
        S.ficha.innerHTML = fichaHtml(d, columnas);
        // Se mide en la esquina, para que el borde no la angoste.
        st.left = "0px"; st.top = "0px"; st.maxWidth = ancho + "px";
        var cabeza = S.ficha.querySelector(".cabeza"), frente = S.ficha.querySelector(".frente");
        if (frente && frente.offsetTop >= cabeza.offsetTop + cabeza.offsetHeight) { S.ficha.className += " apilada"; }
        if (S.ficha.scrollWidth > S.ficha.clientWidth + 1) { continue; }
        var w = S.ficha.offsetWidth, h = S.ficha.offsetHeight;
        var p = lados[i].en(w, h);
        if (p.x >= area.x1 - 0.5 && p.y >= area.y1 - 0.5 && p.x + w <= area.x2 + 0.5 && p.y + h <= area.y2 + 0.5) {
          st.left = p.x + "px"; st.top = p.y + "px";
          return true;
        }
      }
    }
    st.display = "none";
    return false;
  }

  // Mientras se coloca un equipo o se corta algo, la ficha taparía el destino. Cableando sí
  // aparece: sus bocas se eligen más fácil que los puertos del lienzo. En el celular no hay lugar.
  function fichaPermitida() {
    return !(S.colocando || S.herramientaFalla) && !esCelular() &&
      !S.raiz.querySelector("dialog[open]");
  }

  function nodoDe(id) {
    var nodos = S.capaNodos.querySelectorAll("g.nodo");
    for (var i = 0; i < nodos.length; i++) {
      if (nodos[i].getAttribute("data-id") === id) { return nodos[i]; }
    }
    return null;
  }

  // Muestra ya la ficha de un equipo en lugar del cartel. Devuelve si pudo.
  function mostrarFicha(id) {
    ocultarFicha();
    var d = buscarDisp(id), g = d && nodoDe(id);
    if (!g || !fichaPermitida() || !ubicarFicha(d, g)) { return false; }
    S.fichaDe = id;
    S.ficha.classList.toggle("cableando", enModoCable());
    ocultarTip();
    return true;
  }

  function enModoCable() { return !!(S.herramientaCable || S.cableOrigen || S.moviendoExtremo); }

  // La ficha sigue abierta mientras el puntero esté sobre su equipo o sobre ella; cableando,
  // sobre sus bocas, para no tapar los puertos de otros equipos.
  function punteroSobreFicha(ev) {
    if (!fichaVisible() || typeof ev.clientX !== "number") { return false; }
    var zona = enModoCable() ? S.ficha.querySelector(".frente") : S.ficha;
    if (!zona) { return false; }
    var r = zona.getBoundingClientRect();
    return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
  }

  function fichaVisible() { return !!S.ficha && S.ficha.style.display !== "none"; }

  // Al salir del equipo la ficha espera un momento: así se llega a ella con el puntero.
  var GRACIA_FICHA = 300;
  function programarCierre() {
    if (S.cierreTemporizador) { clearTimeout(S.cierreTemporizador); }
    S.cierreTemporizador = setTimeout(ocultarFicha, GRACIA_FICHA);
  }

  function cancelarCierre() {
    if (S.cierreTemporizador) { clearTimeout(S.cierreTemporizador); }
    S.cierreTemporizador = null;
  }

  // Si la ficha está por cerrarse porque el puntero salió (lo usa el Autotest).
  function fichaCerrando() { return fichaVisible() && !!S.cierreTemporizador; }

  // Clic en una boca: la libre empieza o termina un cable, como el puerto del lienzo; la ocupada,
  // fuera de esos modos, elige su cable.
  function clicBoca(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest(".boca") : null;
    var d = b && buscarDisp(S.fichaDe), f = d && buscarIface(d, b.getAttribute("data-puerto"));
    if (!f) { return; }
    ev.stopPropagation();
    var cables = extremosDe(d, f);
    var enModo = S.herramientaCable || S.cableOrigen || S.moviendoExtremo;
    ocultarFicha();
    if (!enModo && cables.length && !puertoAdmiteMultiplesEnlaces(d, f)) {
      seleccionarEnlace(cables[0].enlace.id);
      return;
    }
    clicPuerto(d, f);
  }

  // Oculta la ficha y anula la que estaba por salir.
  function ocultarFicha() {
    cancelarCierre();
    if (S.fichaTemporizador) { clearTimeout(S.fichaTemporizador); }
    S.fichaTemporizador = null;
    S.fichaPendiente = null;
    if (S.ficha) { S.ficha.style.display = "none"; }
  }

  function programarFicha(id) {
    ocultarFicha();
    // Descartada con Esc o con un clic: no vuelve hasta que el puntero salga del equipo.
    if (S.fichaDescartada === id || !fichaPermitida()) { return; }
    S.fichaPendiente = id;
    S.fichaTemporizador = setTimeout(function () { mostrarFicha(id); }, DEMORA_FICHA);
  }

  // El contenido de la ficha de un equipo, entre o no en la ventana (lo usa el Autotest).
  function htmlFicha(id) {
    var d = buscarDisp(id);
    return d ? fichaHtml(d, 8) : "";
  }

  // La vista del lienzo; con un argumento, la repone (lo usa el Autotest).
  function vista(v) {
    if (v) { S.vista = { x: v.x, y: v.y, k: v.k }; aplicarVista(); }
    return { x: S.vista.x, y: S.vista.y, k: S.vista.k };
  }

  // El equipo cuya ficha está por salir (lo usa el Autotest).
  function fichaPendiente() { return S.fichaPendiente || null; }

  // El puntero entró a un equipo: el cartel corto sale ya y la ficha, enseguida. En
  // ese orden: el cartel anula la ficha pendiente.
  function entrarAlEquipo(ev, d) {
    S.punteroEn = d.id;
    // Volvió desde su propia ficha: queda abierta.
    if (fichaVisible() && S.fichaDe === d.id) { cancelarCierre(); return; }
    mostrarTipNodo(ev, d);
    // Con un dedo, o arrastrando, no hay ficha.
    if (ev.pointerType !== "touch" && !ev.buttons) { programarFicha(d.id); }
  }

  function salirDelEquipo(ev) {
    ocultarTip();
    if (ev && ev.type === "pointerleave" && fichaVisible()) { programarCierre(); return; }
    ocultarFicha();
  }

  function equipoBajo(ev) {
    var g = ev.target && ev.target.closest ? ev.target.closest("g.nodo") : null;
    return g ? g.getAttribute("data-id") : null;
  }

  // Navegar es haber llegado con Tab: el foco que repone la aplicación (al mover con
  // las flechas) o que deja un clic no abre la ficha.
  function teclaParaFicha(ev) {
    S.navegando = ev.key === "Tab";
    if (ev.key !== "Escape") { return; }
    S.fichaDescartada = S.punteroEn || null;
    // Con la ficha a la vista, Esc sólo la cierra: si siguiera de largo, el redibujado le
    // sacaría el foco a quien llegó con el teclado.
    if (fichaVisible() && !enModoCable()) { ev.preventDefault(); ev.stopPropagation(); }
    ocultarFicha();
  }

  function botonParaFicha(ev) {
    S.navegando = false;
    // Lo que se aprieta en la ficha es suyo: no la cierra.
    if (S.ficha && S.ficha.contains(ev.target)) { return; }
    S.fichaDescartada = equipoBajo(ev);
    ocultarFicha();
  }

  // Se escucha en el documento: el nodo se recrea al redibujar y el viejo no avisa que el puntero salió.
  function punteroParaFicha(ev) {
    S.punteroEn = equipoBajo(ev);
    if (fichaVisible()) {
      if (S.punteroEn === S.fichaDe || punteroSobreFicha(ev)) { cancelarCierre(); }
      else if (!S.cierreTemporizador) { programarCierre(); }
    }
    if (S.fichaDescartada && S.punteroEn !== S.fichaDescartada) { S.fichaDescartada = null; }
  }

  /* ---------------- Interacción: paleta, nodos, cable ---------------- */

  function arrastrePaleta(ev, tipo, item) {
    ev.preventDefault();
    var fant = el("div", "fantasma", escapar(tipo));
    S.raiz.appendChild(fant);
    fant.style.left = ev.clientX + "px"; fant.style.top = ev.clientY + "px";
    var movido = false;
    function mover(e2) {
      fant.style.left = (e2.clientX + 8) + "px"; fant.style.top = (e2.clientY + 8) + "px";
      movido = true;
    }
    function soltar(e2) {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      fant.remove();
      var rect = S.svg.getBoundingClientRect();
      if (e2.clientX >= rect.left && e2.clientX <= rect.right && e2.clientY >= rect.top && e2.clientY <= rect.bottom) {
        var p = aMundo(e2);
        agregarDispositivo(tipo, p.x, p.y);
      } else if (!movido) {
        armarColocacion(tipo, item);
      }
    }
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
  }

  function armarColocacion(tipo, item) {
    S.colocando = tipo;
    S.herramientaFalla = null;
    var todos = S.paleta.querySelectorAll(".palitem");
    for (var i = 0; i < todos.length; i++) { todos[i].classList.remove("armado"); }
    if (item) { item.classList.add("armado"); }
    registrar("paleta", "Clic en el lienzo para colocar: " + tipo + ". Esc cancela.");
  }

  function arrastreNodo(ev, d, gNodo) {
    if (ev.button === 1 || S.arrastrandoFondo) { return; }
    ev.stopPropagation();
    var inicio = { x: ev.clientX, y: ev.clientY, dx: d.x, dy: d.y };
    var movio = false;
    // Si el equipo se arrastra agarrado de un puerto, el clic que llega al
    // soltar no tiene que arrancar un cable (ver el clic del puerto).
    S.nodoArrastrado = false;
    if (S.colocando || S.herramientaCable || S.herramientaFalla === "equipo") { return; }
    // Si el equipo es parte de una selección de varios, se mueven todos juntos.
    var grupo = S.seleccion.indexOf(d.id) >= 0 ? S.seleccion.map(buscarDisp).filter(Boolean) : [d];
    var origenes = grupo.map(function (x) { return { d: x, x: x.x, y: x.y }; });
    S.arrastreGrupo = false;
    function mover(e2) {
      var k = S.vista.k;
      if (!S.nodoArrastrado && (Math.abs(e2.clientX - inicio.x) > 3 || Math.abs(e2.clientY - inicio.y) > 3)) {
        S.nodoArrastrado = true;
        // Mover se deshace con Ctrl+Z: el paso se guarda al empezar a moverse de verdad.
        empujarHistorial();
      }
      if (!S.nodoArrastrado) { return; }
      var dx = (e2.clientX - inicio.x) / k, dy = (e2.clientY - inicio.y) / k;
      movio = true;
      origenes.forEach(function (o) {
        o.d.x = Math.round((o.x + dx) / 10) * 10; o.d.y = Math.round((o.y + dy) / 10) * 10;
        var g = o.d === d ? gNodo : S.capaNodos.querySelector("g.nodo[data-id='" + o.d.id + "']");
        if (g) { g.setAttribute("transform", "translate(" + o.d.x + " " + o.d.y + ")"); }
        var gRot = S.capaEnlaces.querySelector("g.rotulos[data-id='" + o.d.id + "']");
        if (gRot) { gRot.setAttribute("transform", "translate(" + o.d.x + " " + o.d.y + ")"); }
      });
      if (grupo.length > 1 && S.nodoArrastrado) { S.arrastreGrupo = true; }
    }
    function soltar() {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      if (movio) { reconstruirEstado(); renderLienzo(); renderPropiedades(); }
    }
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
  }

  function cablearLienzo(zona, svg) {
    svg.addEventListener("pointerdown", function (ev) {
      // Un recuadro que terminó afuera del lienzo no se traga este clic.
      S.huboRecuadro = false;
      if (S.colocando) {
        var p = aMundo(ev);
        agregarDispositivo(S.colocando, p.x, p.y);
        S.colocando = null;
        var todos = S.paleta.querySelectorAll(".palitem");
        for (var i = 0; i < todos.length; i++) { todos[i].classList.remove("armado"); }
        return;
      }
      if (ev.button === 0 && ev.shiftKey && ev.target === svg && !S.herramientaCable && !S.herramientaFalla && !S.moviendoExtremo) {
        var p0 = aMundo(ev);
        var rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        rect.setAttribute("class", "recuadro");
        rect.setAttribute("fill", "none"); rect.setAttribute("stroke-width", 1.5); rect.setAttribute("stroke-dasharray", "4 3");
        pintarSvg(rect, "stroke", "var(--sim-acento)");
        S.capaAsas.appendChild(rect);
        S.recuadro = { x: p0.x, y: p0.y, rect: rect };
        return;
      }
      if (ev.button === 1 || ev.target === svg) {
        S.abajo = { x: ev.clientX, y: ev.clientY, vx: S.vista.x, vy: S.vista.y };
        S.arrastrandoFondo = true;
        S.huboPaneo = false;
      }
    });
    window.addEventListener("pointermove", function (ev) {
      if (S.recuadro) {
        var p = aMundo(ev), r = S.recuadro;
        r.rect.setAttribute("x", Math.min(r.x, p.x)); r.rect.setAttribute("y", Math.min(r.y, p.y));
        r.rect.setAttribute("width", Math.abs(p.x - r.x)); r.rect.setAttribute("height", Math.abs(p.y - r.y));
        r.fin = p;
        return;
      }
      if (S.moviendoExtremo) { actualizarLineaTemporal(ev); }
      if (S.abajo) {
        if (Math.abs(ev.clientX - S.abajo.x) > 3 || Math.abs(ev.clientY - S.abajo.y) > 3) { S.huboPaneo = true; }
        S.vista.x = S.abajo.vx + (ev.clientX - S.abajo.x);
        S.vista.y = S.abajo.vy + (ev.clientY - S.abajo.y);
        aplicarVista();
      }
    });
    window.addEventListener("pointerup", function () {
      S.abajo = null; S.arrastrandoFondo = false;
      if (!S.recuadro) { return; }
      var r = S.recuadro;
      S.recuadro = null;
      if (r.rect.parentNode) { r.rect.parentNode.removeChild(r.rect); }
      // El clic que llega al soltar no tiene que deshacer la selección.
      S.huboRecuadro = true;
      if (!r.fin) { return; }
      var x1 = Math.min(r.x, r.fin.x), x2 = Math.max(r.x, r.fin.x), y1 = Math.min(r.y, r.fin.y), y2 = Math.max(r.y, r.fin.y);
      var dentro = (S.topologia.dispositivos || []).filter(function (d) { return d.x >= x1 && d.x <= x2 && d.y >= y1 && d.y <= y2; })
        .map(function (d) { return d.id; });
      seleccionarVarios(seleccionados().concat(dentro.filter(function (id) { return seleccionados().indexOf(id) < 0; })));
    });
    svg.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      S.vista.k = Math.min(3, Math.max(zoomMinimo(), S.vista.k * (ev.deltaY < 0 ? 1.1 : 0.9)));
      aplicarVista();
      if (S.presentacion) { renderLienzo(); }
    }, { passive: false });
    zona.addEventListener("dragover", function (ev) { ev.preventDefault(); });
    zona.addEventListener("drop", function (ev) {
      ev.preventDefault();
      var f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (f) { importarTextoDeArchivo(f); }
    });
    svg.addEventListener("click", function () {
      if (S.huboRecuadro) { S.huboRecuadro = false; return; }
      if (S.moviendoExtremo) { cancelarMovimiento(); return; }
      if (S.herramientaFalla) {
        // El clic con que termina un paneo no es una salida.
        if (S.huboPaneo) { S.huboPaneo = false; return; }
        S.herramientaFalla = null;
        registrar("falla", "Herramienta de falla en vivo desactivada al tocar el fondo.");
        avisar("Saliste de la herramienta de fallas. Las fallas aplicadas siguen; «Restaurar todo» las quita.");
        renderLienzo();
        return;
      }
      if (!S.herramientaCable && !S.colocando) { seleccionar(null); }
    });
    // Alternativa de teclado al paneo y al zoom con el mouse.
    svg.addEventListener("keydown", function (ev) {
      if (ev.target !== svg) { return; }
      var paso = ev.shiftKey ? 120 : 40;
      var dx = { ArrowLeft: paso, ArrowRight: -paso }[ev.key] || 0;
      var dy = { ArrowUp: paso, ArrowDown: -paso }[ev.key] || 0;
      if (dx || dy) {
        ev.preventDefault();
        S.vista.x += dx; S.vista.y += dy; aplicarVista();
        return;
      }
      if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); accionLienzo("mas"); }
      else if (ev.key === "-") { ev.preventDefault(); accionLienzo("menos"); }
    });
  }

  /* ---------------- Celular: hojas inferiores ---------------- */

  function esCelular() {
    try { return !!(window.matchMedia && window.matchMedia(MQ_CELULAR).matches); }
    catch (e) { return false; }
  }

  // Las hojas reutilizan los paneles de escritorio: al abrir se mudan
  // adentro de la hoja y al cerrar vuelven a su lugar.
  function abrirHoja(tipo) {
    if (!S.hojaEl) { return; }
    // Al cerrarse, el foco vuelve a lo que la abrió (si se pasa de una hoja a
    // otra, sigue valiendo el origen de la primera).
    if (S.hojaEl.hidden) { S.hojaOrigen = document.activeElement; }
    devolverPaneles();
    S.hoja = tipo;
    S.hojaCuerpo.innerHTML = "";
    if (tipo === "agregar") {
      S.hojaTitulo.textContent = "Agregar";
      S.hojaCuerpo.appendChild(el("h3", "", "Dispositivos"));
      var grilla = el("div", "gridagregar");
      TIPOS.forEach(function (t) {
        var b = boton("");
        b.innerHTML = "<svg viewBox='-24 -20 48 40' aria-hidden='true' focusable='false'>" + icono(t.tipo) + "</svg><span>" + escapar(t.etiqueta) + "</span>";
        b.addEventListener("click", function () {
          armarColocacion(t.tipo, null);
          cerrarHoja();
          avisar(t.etiqueta + " armado · tocá el lienzo para colocarlo");
        });
        grilla.appendChild(b);
      });
      S.hojaCuerpo.appendChild(grilla);
      S.hojaCuerpo.appendChild(el("h3", "", "Cable"));
      var grillaCable = el("div", "gridagregar");
      [["ethernet", "Cobre", "<line x1='-18' y1='0' x2='18' y2='0' style='stroke:var(--sim-ok)' stroke-width='3'/>"],
       ["fibra", "Fibra", "<line x1='-18' y1='0' x2='18' y2='0' style='stroke:var(--sim-ok)' stroke-width='9' opacity='.3'/><line x1='-18' y1='0' x2='18' y2='0' style='stroke:var(--sim-ok)' stroke-width='5'/>"],
       ["wireless", "Wireless", "<line x1='-18' y1='0' x2='18' y2='0' style='stroke:var(--sim-ok)' stroke-width='3' stroke-dasharray='1 6' stroke-linecap='round'/>"]].forEach(function (c) {
        var b = boton("");
        b.innerHTML = "<svg viewBox='-24 -20 48 40' aria-hidden='true' focusable='false'>" + c[2] + "</svg><span>" + c[1] + "</span>";
        b.addEventListener("click", function () {
          S.cableTipo = c[0]; S.herramientaCable = true; S.herramientaFalla = null; S.cableOrigen = null; S.colocando = null;
          cerrarHoja();
          renderLienzo();
          avisar("Cable " + c[1].toLowerCase() + " armado · tocá dos puertos");
        });
        grillaCable.appendChild(b);
      });
      S.hojaCuerpo.appendChild(grillaCable);
      S.hojaCuerpo.appendChild(el("p", "", "<small>Verde: activo; rojo y cortado: caído. La forma del trazo indica el medio.</small>"));
    } else if (tipo === "configurar") {
      var d = S.seleccionado ? buscarDisp(S.seleccionado) : null;
      var eHoja = !d && S.enlaceSel ? buscarEnlace(S.enlaceSel) : null;
      S.hojaTitulo.textContent = d ? (d.nombre || d.id) : (eHoja ? mayus(cableTexto(eHoja)) : (textoEnunciado() ? "Enunciado" : "Configurar"));
      S.hojaCuerpo.appendChild(S.prop);
      renderPropiedades();
    } else {
      S.hojaTitulo.textContent = "Ping";
      S.pestañaInf = "simulacion";
      S.hojaCuerpo.appendChild(S.inf);
      renderInferior();
    }
    S.hojaEl.hidden = false;
    fondoInerte(true);
    actualizarCelular();
    try { S.hojaCerrar.focus(); } catch (e) { /* sin foco: se sigue igual */ }
  }

  // Con la hoja abierta, lo de atrás no se puede tocar ni recorrer con Tab.
  // El aviso para el lector de pantalla queda afuera: tiene que seguir hablando.
  function fondoInerte(si) {
    if (!si) {
      (S.inertes || []).forEach(function (n) { n.inert = false; n.removeAttribute("inert"); });
      S.inertes = [];
      return;
    }
    if (S.inertes && S.inertes.length) { return; }
    S.inertes = [];
    Array.prototype.forEach.call(S.raiz.children, function (n) {
      if (n === S.hojaEl || n === S.anuncio) { return; }
      n.inert = true;
      n.setAttribute("inert", "");
      S.inertes.push(n);
    });
  }

  // Tab y Mayús+Tab dan la vuelta dentro de la hoja, también donde no hay inert.
  function cicloHoja(ev) {
    if (ev.key !== "Tab" || S.hojaEl.hidden) { return; }
    var lista = Array.prototype.filter.call(enfocables(S.hojaEl), function (n) {
      return n.tabIndex >= 0 && !n.disabled && n.offsetParent !== null;
    });
    if (!lista.length) { return; }
    var primero = lista[0], ultimo = lista[lista.length - 1];
    if (ev.shiftKey && document.activeElement === primero) { ev.preventDefault(); ultimo.focus(); }
    else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primero.focus(); }
  }

  function devolverPaneles() {
    if (S.prop && S.cuerpo && S.prop.parentNode !== S.cuerpo) { S.cuerpo.appendChild(S.prop); }
    if (S.inf && S.cuerpo && S.inf.parentNode !== S.raiz) {
      S.raiz.insertBefore(S.inf, S.cuerpo.nextSibling);
    }
  }

  function cerrarHoja() {
    if (!S.hojaEl || S.hojaEl.hidden) { return; }
    devolverPaneles();
    S.hoja = null;
    S.hojaEl.hidden = true;
    S.hojaCuerpo.innerHTML = "";
    fondoInerte(false);
    actualizarCelular();
    var origen = S.hojaOrigen;
    S.hojaOrigen = null;
    if (origen && origen !== document.body && document.contains(origen)) {
      try { origen.focus({ preventScroll: true }); } catch (e) { /* sin foco: se sigue igual */ }
    }
  }

  // Aviso para el panel de propiedades: lo que dice el diseño y lo que simula la falla en vivo no
  // coinciden, y el diseño no se toca desde ahí.
  function avisoFallaEnVivo(tipo, id) {
    var mapa = tipo === "enlace" ? S.fallasVivas.enlaces : S.fallasVivas.equipos;
    if (!mapa[id]) { return null; }
    var caja = el("div", "advertencia",
      "\u26A1 " + (tipo === "enlace" ? "Cortado" : "Apagado") + " en vivo: la simulación lo trata como " +
      (tipo === "enlace" ? "caído" : "apagado") + ", aunque el diseño diga otra cosa. ");
    var b = boton("Restaurar");
    b.addEventListener("click", function () { alternarFalla(tipo, id); });
    caja.appendChild(b);
    return caja;
  }

  function actualizarHerramientasFalla() {
    if (S.botonCortar) {
      S.botonCortar.classList.toggle("activo", S.herramientaFalla === "enlace");
      S.botonCortar.setAttribute("aria-pressed", String(S.herramientaFalla === "enlace"));
      S.botonApagar.classList.toggle("activo", S.herramientaFalla === "equipo");
      S.botonApagar.setAttribute("aria-pressed", String(S.herramientaFalla === "equipo"));
      S.botonRestaurar.disabled = !hayFallasVivas();
      var ahora = Object.keys(S.fallasVivas.enlaces).map(function (id) { return id + " cortado"; })
        .concat(Object.keys(S.fallasVivas.equipos).map(function (id) { return nombreDe(id) + " apagado"; }));
      S.leyendaFallas.textContent = ahora.length
        ? "⚡ En vivo: " + ahora.join(", ") + ". El diseño no cambió."
        : "No cambian el diseño.";
    }
    if (S.svg) { S.svg.classList.toggle("modo-falla", !!S.herramientaFalla); }
  }

  function alternarModoFalla(tipo) {
    S.herramientaFalla = S.herramientaFalla === tipo ? null : tipo;
    if (S.herramientaFalla) { S.herramientaCable = false; S.cableOrigen = null; S.colocando = null; }
    registrar("falla", S.herramientaFalla
      ? "Herramienta de falla en vivo activada: " + (tipo === "enlace" ? "cortar cables" : "apagar equipos") + "."
      : "Herramienta de falla en vivo desactivada.");
    if (S.herramientaFalla) {
      avisar(tipo === "enlace" ? "Hacé clic en un cable para cortarlo; otro clic lo restaura." : "Hacé clic en un equipo para apagarlo; otro clic lo enciende.");
    }
    renderLienzo();
  }

  // Corta o restaura un cable (tipo «enlace») o apaga o enciende un equipo (tipo «equipo»), sólo en la
  // simulación. Devuelve true si cambió algo.
  function alternarFalla(tipo, id) {
    var esEnlace = tipo === "enlace";
    var elem = esEnlace ? buscarEnlace(id) : buscarDisp(id);
    if (!elem) { return false; }
    var mapa = esEnlace ? S.fallasVivas.enlaces : S.fallasVivas.equipos;
    var quien = esEnlace ? cableTexto(elem) : (elem.nombre || elem.id);
    var hora = new Date().toLocaleTimeString();
    var texto, esFalla;
    if (mapa[id]) {
      delete mapa[id];
      var sigueCaido = esEnlace ? elem.estado !== "up" : !elem.encendido;
      esFalla = false;
      texto = "\u26A1 " + (esEnlace ? mayus(quien) + " restaurado" : quien + " encendido") + " (" + hora + ")" +
        (sigueCaido ? ", pero sigue " + (esEnlace ? "caído" : "apagado") + " en el diseño" : "");
    } else {
      if (!esEnlace && Motor.esSplitter(elem)) {
        avisar("Un splitter no tiene alimentación: no se puede apagar. Para dejarlo sin señal, cortá el cable de su entrada.");
        return false;
      }
      if (esEnlace ? elem.estado !== "up" : !elem.encendido) {
        avisar((esEnlace ? mayus(quien) + " ya está caído" : quien + " ya está apagado") + " en el diseño: no hace falta cortarlo.");
        return false;
      }
      mapa[id] = true;
      esFalla = true;
      texto = "\u26A1 " + (esEnlace ? mayus(quien) + " cortado" : quien + " apagado") + " (" + hora + ")";
    }
    reconstruirEstado();
    renderLienzo();
    // El panel abierto muestra el estado de la simulación: avisos, tablas y el cartel de la falla.
    renderPropiedadesConservando();
    registrar("falla", texto);
    consolaAgregar(texto, esFalla);
    avisar(texto + (esFalla ? ". Repetí la prueba para ver el efecto." : ""));
    return true;
  }

  function restaurarTodasLasFallas() {
    if (!hayFallasVivas()) { return; }
    var cuantas = Object.keys(S.fallasVivas.enlaces).length + Object.keys(S.fallasVivas.equipos).length;
    S.fallasVivas = { enlaces: {}, equipos: {} };
    reconstruirEstado();
    renderLienzo();
    renderPropiedadesConservando();
    var texto = "\u26A1 Se restauraron las fallas en vivo (" + cuantas + ") (" + new Date().toLocaleTimeString() + ")";
    registrar("falla", texto);
    consolaAgregar(texto, false);
    avisar(texto);
  }

  function salirModoCable(d) {
    var pendiente = S.cableOrigen ? buscarDisp(S.cableOrigen.dispositivo) : null;
    S.herramientaCable = false; S.cableOrigen = null;
    registrar("cable", "Herramienta de cable desactivada al tocar " + (d.nombre || d.id) + ".");
    seleccionar(d.id);
    renderLienzo();
    avisar("Saliste del modo cableado" + (pendiente ? " (el cable que empezaste en " + (pendiente.nombre || pendiente.id) + " quedó sin hacer)" : "") +
      ". Para seguir conectando, tocá un puerto.");
  }

  function desarmarHerramientas() {
    S.colocando = null; S.herramientaCable = false; S.herramientaFalla = null; S.cableOrigen = null;
    var todos = S.paleta ? S.paleta.querySelectorAll(".palitem") : [];
    for (var i = 0; i < todos.length; i++) { todos[i].classList.remove("armado"); }
  }

  function cancelarHerramientas() {
    desarmarHerramientas();
    renderLienzo();
    avisar("Listo, se canceló.");
  }

  // Mensaje breve sobre el lienzo; también se anuncia al lector de pantalla.
  function avisar(texto) {
    if (!S.aviso) { return; }
    S.aviso.textContent = texto;
    S.aviso.hidden = false;
    anunciar(texto);
    clearTimeout(S.temporizadorAviso);
    var duracion = Math.min(9000, Math.max(2800, String(texto).length * 55));
    S.temporizadorAviso = setTimeout(function () { S.aviso.hidden = true; }, duracion);
  }

  function actualizarCelular() {
    if (S.botonAgregar) {
      S.botonAgregar.textContent = (S.colocando || S.herramientaCable) ? "Cancelar" : "+ Agregar";
    }
    if (S.pista) { S.pista.hidden = !!(S.seleccionado || S.hoja || S.colocando || S.herramientaCable); }
  }

  // Colocación desde el teclado: el equipo aparece en el centro de lo que se
  // ve del lienzo, con el foco puesto en él para moverlo con las flechas.
  function colocarEnCentro(tipo) {
    var rect = S.svg.getBoundingClientRect();
    var x = (rect.width / 2 - S.vista.x) / S.vista.k;
    var y = (rect.height / 2 - S.vista.y) / S.vista.k;
    agregarDispositivo(tipo, x, y);
    enfocarNodo(S.seleccionado);
  }

  function enfocarNodo(id) {
    if (!id) { return; }
    var nodos = S.capaNodos.querySelectorAll("g.nodo");
    for (var i = 0; i < nodos.length; i++) {
      if (nodos[i].getAttribute("data-id") === id) {
        try { nodos[i].focus(); } catch (e) { /* SVG sin foco programático: se sigue igual */ }
        return;
      }
    }
  }

  // Mover un equipo con las flechas: la alternativa de teclado al arrastre.
  function moverConTeclado(d, ev) {
    var paso = ev.shiftKey ? 50 : 10;
    var dx = { ArrowLeft: -paso, ArrowRight: paso }[ev.key] || 0;
    var dy = { ArrowUp: -paso, ArrowDown: paso }[ev.key] || 0;
    if (!dx && !dy) { return false; }
    empujarHistorialSuave();
    var grupo = S.seleccion.indexOf(d.id) >= 0 ? S.seleccion.map(buscarDisp).filter(Boolean) : [d];
    grupo.forEach(function (x) { x.x += dx; x.y += dy; });
    reconstruirEstado();
    renderLienzo();
    enfocarNodo(d.id);
    return true;
  }

  /* ---------------- Mover la punta de un cable ----------------
   * Clic en el asa de una punta: queda pegada al puntero. Clic en un puerto
   * válido: el cable se reconecta ahí. Esc o clic en el fondo: se cancela. */

  function extremoOtro(lado) { return lado === "a" ? "b" : "a"; }

  function enlacesEnPuerto(idDisp, idIf) {
    return (S.topologia.enlaces || []).filter(function (x) {
      return (x.a.dispositivo === idDisp && x.a.interfaz === idIf) ||
        (x.b.dispositivo === idDisp && x.b.interfaz === idIf);
    });
  }

  // null si el puerto sirve para esa punta; si no, el motivo en palabras.
  function motivoPuertoInvalido(e, lado, d, iface) {
    var otro = e[extremoOtro(lado)];
    if (d.id === otro.dispositivo && iface.id === otro.interfaz) {
      return "Las dos puntas del cable no pueden ir al mismo puerto.";
    }
    if (iface.medio !== e.tipo) {
      return "Ese cable es " + palabraCable(e.tipo) + " y " + puertoTexto(d.id, iface.id) + " es " + palabraCable(iface.medio) +
        ": cada puerto acepta un solo tipo de cable.";
    }
    if (!iface.habilitada) {
      return mayus(puertoTexto(d.id, iface.id)) + " está deshabilitado: habilitalo primero en la pestaña Interfaces.";
    }
    var otros = enlacesEnPuerto(d.id, iface.id).filter(function (x) { return x.id !== e.id; });
    if (otros.length && !puertoAdmiteMultiplesEnlaces(d, iface)) {
      return mayus(puertoTexto(d.id, iface.id)) + " ya tiene " + cableTexto(otros[0]) + ".";
    }
    return null;
  }

  function iniciarMovimiento(idEnlace, lado) {
    S.moviendoExtremo = { enlace: idEnlace, lado: lado };
    S.herramientaCable = false; S.herramientaFalla = null; S.cableOrigen = null; S.colocando = null;
    renderLienzo();
    avisar("Hacé clic en el puerto nuevo para esta punta del cable (Esc cancela).");
  }

  function cancelarMovimiento() {
    if (!S.moviendoExtremo) { return; }
    S.moviendoExtremo = null;
    S.lineaTemporal = null;
    renderLienzo();
  }

  function aplicarMovimiento(e, lado, idDisp, idIf) {
    var antes = e[lado].dispositivo + ":" + e[lado].interfaz;
    empujarHistorial();
    e[lado] = { dispositivo: idDisp, interfaz: idIf };
    S.moviendoExtremo = null;
    S.lineaTemporal = null;
    reconstruirEstado(); renderTodo();
    registrar("cable", "Cable " + nombreCable(e) + ": la punta pasó de " + antes + " a " + idDisp + ":" + idIf + ".");
    avisar("Cable movido: ahora llega a " + nombreDe(idDisp) + " por " + idIf + ".");
  }

  function moverExtremo(d, iface) {
    var m = S.moviendoExtremo;
    var e = buscarEnlace(m.enlace);
    if (!e) { cancelarMovimiento(); return; }
    var actual = e[m.lado];
    if (actual.dispositivo === d.id && actual.interfaz === iface.id) { cancelarMovimiento(); return; }
    var motivo = motivoPuertoInvalido(e, m.lado, d, iface);
    // Si el puerto no sirve, la punta sigue pegada para elegir otro.
    if (motivo) { avisar(motivo); return; }
    aplicarMovimiento(e, m.lado, d.id, iface.id);
  }

  // Línea punteada desde la punta fija hasta el puntero.
  function actualizarLineaTemporal(ev) {
    var m = S.moviendoExtremo;
    var e = m && buscarEnlace(m.enlace);
    if (!e) { return; }
    var fija = e[extremoOtro(m.lado)];
    var dFija = buscarDisp(fija.dispositivo);
    if (!dFija) { return; }
    var desde = puntoPuerto(dFija, fija.interfaz);
    var hasta = aMundo(ev);
    if (!S.lineaTemporal || !S.lineaTemporal.isConnected) {
      S.lineaTemporal = document.createElementNS("http://www.w3.org/2000/svg", "line");
      pintarSvg(S.lineaTemporal, "stroke", "var(--sim-acento)");
      S.lineaTemporal.setAttribute("stroke-width", 3);
      S.lineaTemporal.setAttribute("stroke-dasharray", "8 6");
      S.lineaTemporal.setAttribute("pointer-events", "none");
      S.capaAsas.appendChild(S.lineaTemporal);
    }
    S.lineaTemporal.setAttribute("x1", desde.x); S.lineaTemporal.setAttribute("y1", desde.y);
    S.lineaTemporal.setAttribute("x2", hasta.x); S.lineaTemporal.setAttribute("y2", hasta.y);
  }

  // Asas en las dos puntas del cable seleccionado, un poco corridas hacia el
  // centro del cable para que el puerto siga a la vista.
  function dibujarAsas() {
    var svgNS = "http://www.w3.org/2000/svg";
    while (S.capaAsas.firstChild) { S.capaAsas.removeChild(S.capaAsas.firstChild); }
    S.lineaTemporal = null;
    var e = S.enlaceSel ? buscarEnlace(S.enlaceSel) : null;
    if (!e) { return; }
    var trazo = trazoEnlace(e);
    if (!trazo) { return; }
    var pa = trazo[0], pb = trazo[trazo.length - 1];
    [["a", pa, pb, e.a], ["b", pb, pa, e.b]].forEach(function (t) {
      var lado = t[0], aqui = t[1], alla = t[2], punta = t[3];
      var dx = alla.x - aqui.x, dy = alla.y - aqui.y;
      var largo = Math.sqrt(dx * dx + dy * dy) || 1;
      var corr = Math.min(16, largo / 3);
      var activa = S.moviendoExtremo && S.moviendoExtremo.enlace === e.id && S.moviendoExtremo.lado === lado;
      var asa = document.createElementNS(svgNS, "circle");
      var sitio = puntoEnRecorrido(trazo, lado === "a" ? corr / largo : 1 - corr / largo);
      asa.setAttribute("cx", sitio.x);
      asa.setAttribute("cy", sitio.y);
      asa.setAttribute("r", 8);
      asa.setAttribute("class", "asa");
      pintarSvg(asa, "fill", activa ? "var(--sim-acento)" : "var(--sim-panel)");
      pintarSvg(asa, "stroke", "var(--sim-acento)");
      asa.setAttribute("stroke-width", 3);
      asa.setAttribute("tabindex", "0");
      asa.setAttribute("role", "button");
      asa.setAttribute("aria-label", "Mover la punta de " + cableTexto(e) + " que está en " + puertoTexto(punta.dispositivo, punta.interfaz));
      var tit = document.createElementNS(svgNS, "title");
      tit.textContent = "Mover esta punta: clic acá y después en el puerto nuevo";
      asa.appendChild(tit);
      var accion = function (ev) {
        ev.stopPropagation();
        if (activa) { cancelarMovimiento(); } else { iniciarMovimiento(e.id, lado); }
      };
      asa.addEventListener("click", accion);
      asa.addEventListener("pointerdown", function (ev) { ev.stopPropagation(); });
      asa.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); accion(ev); }
      });
      S.capaAsas.appendChild(asa);
    });
  }

  // Los mensajes de la herramienta de cable van al registro y también a un
  // aviso en pantalla: la consola no siempre está a la vista.
  function avisoCable(codigo, texto) {
    registrar(codigo, texto);
    avisar(texto);
  }

  function clicPuerto(d, iface) {
    if (S.moviendoExtremo) { moverExtremo(d, iface); return; }
    // Fuera del modo cable, tocar un puerto lo activa y ya deja ese puerto
    // como origen. Con otra herramienta en curso, la hoja del celular abierta
    // o en presentación, no. Un puerto deshabilitado u ocupado avisa sin dejar
    // el modo activado y sin código D: no hubo un cable que fallara.
    var desdePuerto = false;
    var enModo = !!(S.herramientaCable || S.cableOrigen);
    var ocupado = !!enlaceEnPuerto(d.id, iface.id) && !puertoAdmiteMultiplesEnlaces(d, iface);
    if (!enModo) {
      if (S.colocando || S.herramientaFalla || S.presentacion || S.hoja) { return; }
      if (iface.habilitada && !ocupado) {
        S.herramientaCable = true;
        desdePuerto = true;
        registrar("cable", "Herramienta de cable activada al tocar " + puertoTexto(d.id, iface.id) + ".");
      }
    }
    if (!iface.habilitada) {
      avisoCable(enModo ? "D01" : "cable", mayus(puertoTexto(d.id, iface.id)) + " está deshabilitado: habilitalo en la pestaña Interfaces.");
      S.cableOrigen = null;
      renderLienzo();
      return;
    }
    if (!S.cableOrigen) {
      // Un puerto ocupado no sirve de origen: se avisa ya, no al tocar el segundo.
      if (ocupado) {
        avisoCable(enModo ? "D02" : "cable", mayus(puertoTexto(d.id, iface.id)) + " ya tiene un cable" +
          (enModo ? ". Elegí uno libre." : ": para conectar, tocá uno libre."));
        renderLienzo();
        return;
      }
      // El tipo de cable se ajusta al primer puerto: si es una wlan, el cable
      // es wireless. Si la otra punta es de otro medio, sigue el D03.
      var ajustado = iface.medio !== S.cableTipo;
      if (ajustado) {
        S.cableTipo = iface.medio;
        if (S.selectCable) { S.selectCable.value = iface.medio; }
      }
      S.cableOrigen = { dispositivo: d.id, interfaz: iface.id, desdePuerto: desdePuerto };
      avisoCable("cable", "Cable " + palabraCable(S.cableTipo) + " desde " + (d.nombre || d.id) + " (" + iface.id + "): elegí el otro puerto." +
        (ajustado ? " El tipo de cable se ajustó a ese puerto." : "") +
        (desdePuerto ? " Tocá un equipo o Esc para cancelar." : ""));
      renderLienzo();
      return;
    }
    var o = S.cableOrigen;
    if (o.dispositivo === d.id && o.interfaz === iface.id) {
      S.cableOrigen = null;
      // Si el modo lo abrió este mismo puerto, volver a tocarlo lo cierra.
      if (o.desdePuerto) {
        S.herramientaCable = false;
        registrar("cable", "Herramienta de cable desactivada al volver a tocar " + puertoTexto(d.id, iface.id) + ".");
        avisar("Cable cancelado.");
      }
      renderLienzo(); return;
    }
    var od = buscarDisp(o.dispositivo);
    var oi = od ? buscarIface(od, o.interfaz) : null;
    if (!oi) { S.cableOrigen = null; renderLienzo(); return; }
    var origenComparte = puertoAdmiteMultiplesEnlaces(od, oi);
    var destinoComparte = puertoAdmiteMultiplesEnlaces(d, iface);
    if (enlaceEnPuerto(d.id, iface.id) && !destinoComparte) {
      avisoCable("D02", mayus(puertoTexto(d.id, iface.id)) + " ya tiene un cable. Elegí uno libre.");
      S.cableOrigen = null; renderLienzo(); return;
    }
    if (enlaceEnPuerto(o.dispositivo, o.interfaz) && !origenComparte) {
      avisoCable("D02", mayus(puertoTexto(o.dispositivo, o.interfaz)) + " ya tiene un cable. Elegí uno libre.");
      S.cableOrigen = null; renderLienzo(); return;
    }
    if (oi.medio !== S.cableTipo || iface.medio !== S.cableTipo) {
      avisoCable("D03", "Ese cable no va: " + (oi.medio === iface.medio
        ? "los dos puertos son " + palabraCable(oi.medio) + " y el cable es " + palabraCable(S.cableTipo) + "."
        : "un puerto es " + palabraCable(oi.medio) + " y el otro " + palabraCable(iface.medio) + ". Cada puerto acepta un solo tipo de cable."));
      S.cableOrigen = null; renderLienzo(); return;
    }
    empujarHistorial();
    var n = (S.topologia.enlaces || []).length + 1;
    var nuevo = {
      id: idUnicoEnlace("l" + n),
      a: { dispositivo: o.dispositivo, interfaz: o.interfaz },
      b: { dispositivo: d.id, interfaz: iface.id },
      tipo: S.cableTipo, estado: "up",
      retardoMs: S.cableTipo === "wireless" ? 3 : 1
    };
    // La velocidad de un cable sale de sus puertos: no se escribe.
    S.topologia.enlaces.push(nuevo);
    S.cableOrigen = null;
    reconstruirEstado(); renderLienzo(); renderPropiedades();
    var extra = "";
    if (S.enlacesEnBucle && S.enlacesEnBucle[nuevo.id]) {
      extra = " Ojo: este cable cierra un bucle de capa 2. Sin STP, en un equipo real sería una tormenta de broadcast; el simulador usa un camino sin vueltas y deja de respaldo los cables que sobran.";
    }
    if (nuevo.tipo === "wireless") {
      var dist = Math.round(Math.sqrt(Math.pow(od.x - d.x, 2) + Math.pow(od.y - d.y, 2)));
      var umbral = (S.estado && S.estado.umbralWireless) || 250;
      if (dist > umbral) { extra += " Ojo: están a " + dist + " m y el alcance es de " + umbral + " m, así que la señal no va a llegar."; }
    }
    avisoCable("cable", "Cable " + palabraCable(nuevo.tipo) + " conectado entre " + nombreDe(o.dispositivo) + " (" + o.interfaz + ") y " +
      (d.nombre || d.id) + " (" + iface.id + ")." + extra);
  }

  function idUnicoEnlace(base) {
    var id = base, n = 1;
    var existe = function (x) { return !!buscarEnlace(x); };
    while (existe(id)) { n += 1; id = base + "-" + n; }
    return id;
  }

  function agregarDispositivo(clave, x, y) {
    empujarHistorial();
    var equipo = equipoDeClave(clave);
    var tipo = equipo.tipo;
    var nombre = nombreAutomatico(clave);
    var id = idUnico(nombre.toLowerCase().replace(/[^a-z0-9]+/g, "") || "eq");
    var gx = Math.round(x / 10) * 10, gy = Math.round(y / 10) * 10;
    var lista = S.topologia.dispositivos || [];
    var ocupado = true, intentos = 0;
    while (ocupado && intentos < 20) {
      ocupado = false;
      for (var i = 0; i < lista.length; i++) {
        if (Math.abs(lista[i].x - gx) < 60 && Math.abs(lista[i].y - gy) < 60) {
          ocupado = true; gx += 40; gy += 30; break;
        }
      }
      intentos += 1;
    }
    var nuevo = {
      id: id, tipo: tipo, nombre: nombre, x: gx, y: gy,
      encendido: true, interfaces: interfacesPorDefecto(clave),
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    if (equipo.modelo) { nuevo.modelo = equipo.modelo; }
    // Como un firewall real: lo que entra desde internet se bloquea, salvo
    // las respuestas de lo que salió (estado).
    if (equipo.modelo === "firewall") { nuevo.reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", entrada: "wan" }]; }
    if (tipo === "servidor") { nuevo.servicios = { dns: { zona: "red.local", recursivo: true, registros: [] } }; }
    if (equipo.modelo === "ont") { nuevo.bridge = { ip: null, prefijo: 24 }; }
    lista.push(nuevo);
    S.guias[id] = true;
    delete S.guiaPaso[id];
    S.pestañaProps = "config";
    reconstruirEstado(); renderTodo();
    seleccionar(id);
    registrar("topologia", "Se agregó " + nombre + " (" + tipo + ").");
  }

  /* ---------------- Enunciado ---------------- */

  function textoEnunciado() {
    var t = S.topologia && S.topologia.enunciado;
    return typeof t === "string" ? t.trim() : "";
  }

  // En el celular el panel no está a la vista: se dice dónde leerlo. Quien avisa otra cosa al abrir
  // una red lo agrega al final.
  function avisoEnunciado() {
    return textoEnunciado() && esCelular() ? "Esta red tiene un enunciado: tocá Configurar para leerlo." : "";
  }

  // Un renglón es un párrafo; los seguidos que empiezan con «1. » arman una lista numerada. El texto
  // viene de un archivo: va siempre escapado.
  function bloqueEnunciado(texto) {
    var caja = el("section", "simenunciado");
    caja.setAttribute("aria-label", "Enunciado");
    caja.appendChild(el("h2", "", "Enunciado"));
    var lista = null;
    texto.split(/\r?\n/).forEach(function (renglon) {
      var linea = renglon.trim();
      if (!linea) { lista = null; return; }
      var item = /^(\d{1,3})[.)]\s+(.*)$/.exec(linea);
      if (item) {
        if (!lista) { lista = el("ol", ""); lista.setAttribute("start", item[1]); caja.appendChild(lista); }
        lista.appendChild(el("li", "", escapar(item[2])));
        return;
      }
      lista = null;
      var rotulo = /^(Situación|Qué hacer|Cómo comprobarlo):(.*)$/.exec(linea);
      caja.appendChild(el("p", "", rotulo ? "<b>" + rotulo[1] + ":</b>" + escapar(rotulo[2]) : escapar(linea)));
    });
    return caja;
  }

  // El panel muestra una cosa por vez: para volver al enunciado se suelta la selección.
  function verEnunciado() {
    cancelarMovimiento();
    S.seleccionado = null; S.enlaceSel = null; S.seleccion = [];
    renderLienzo(); renderPropiedades(); refrescarCalculo();
    S.prop.scrollTop = 0;
    if (S.hoja === "configurar") { S.hojaTitulo.textContent = "Enunciado"; S.hojaCuerpo.scrollTop = 0; }
    // El botón desaparece al redibujar: el foco pasa a lo que se vino a leer.
    var caja = S.prop.querySelector(".simenunciado");
    if (caja) { caja.tabIndex = -1; try { caja.focus({ preventScroll: true }); } catch (e) { /* sin foco: se sigue igual */ } }
  }

  /* ---------------- Guía de configuración ---------------- */

  // En un laboratorio, un desafío o el modo Docente la guía no aparece: encontrar qué falta es el ejercicio.
  function guiaPermitida() {
    var esc = S.topologia.escenario;
    var ejercicio = !!(esc && (esc.ejercicio || (esc.fallas || []).length || (esc.objetivos || []).length ||
      (esc.requerimientos || []).length || (esc.sectores || []).length));
    return S.modo !== "docente" && S.modo !== "desafio" && !ejercicio;
  }

  function bloqueGuia(d) {
    if (!d || S.guias[d.id] === undefined || !guiaPermitida()) { return null; }
    if (!S.guias[d.id]) {
      var bVer = boton("Ver la guía de configuración", "simguia-ver verguia");
      bVer.addEventListener("click", function () { S.guias[d.id] = true; renderPropiedades(); });
      return bVer;
    }
    var pasos = Motor.guiaDeEquipo(S.topologia, d.id);
    var caja = el("section", "simguia");
    caja.setAttribute("aria-label", "Guía de configuración de " + (d.nombre || d.id));
    var hechos = pasos.filter(function (p) { return p.hecho; }).length;
    caja.appendChild(el("h3", "", "Guía de configuración <span>" + hechos + " de " + pasos.length + " pasos</span>"));
    var pendientes = pasos.filter(function (p) { return !p.hecho; });
    var obligatorios = pendientes.filter(function (p) { return !p.opcional; });
    var actual = pendientes.filter(function (p) { return p.id === S.guiaPaso[d.id]; })[0] || obligatorios[0] || null;
    var lista = el("ol", "");
    pasos.forEach(function (p) {
      var li = el("li", p.hecho ? "hecho" : (actual === p ? "actual" : ""));
      li.setAttribute("data-paso", p.id);
      if (p.hecho) {
        li.innerHTML = "<span aria-hidden='true'>✓ </span>" + escapar(p.titulo) + "<span class='oculto-visual'> (hecho)</span>";
      } else {
        var b = boton((actual === p ? "→ " : "○ ") + p.titulo + (p.opcional ? " (opcional)" : ""));
        if (actual === p) { b.setAttribute("aria-current", "step"); }
        b.addEventListener("click", function () { irAlPaso(d, p); });
        li.appendChild(b);
        if (actual === p) { li.appendChild(el("p", "", escapar(p.motivo))); }
      }
      lista.appendChild(li);
    });
    caja.appendChild(lista);
    if (!obligatorios.length) {
      caja.appendChild(el("p", "lista", "Lo básico está. Probalo con un ping: el recorrido dice si algo no coincide."));
    }
    var bOcultar = boton("Ocultar la guía", "ocultar");
    bOcultar.addEventListener("click", function () { S.guias[d.id] = false; renderPropiedades(); });
    caja.appendChild(bOcultar);
    return caja;
  }

  // Lo escrito en un campo cambia la guía sin redibujar el panel, que le sacaría el foco al campo.
  function actualizarGuia() {
    if (!S.prop || !S.topologia) { return; }
    var vieja = S.prop.querySelector(".simguia");
    if (!vieja) { return; }
    var nueva = bloqueGuia(S.seleccionado ? buscarDisp(S.seleccionado) : null);
    if (!nueva) { vieja.parentNode.removeChild(vieja); return; }
    var conFocoEnGuia = vieja.contains(document.activeElement);
    conFoco(S.prop, function () { vieja.parentNode.replaceChild(nueva, vieja); });
    if (!conFocoEnGuia) { return; }
    var destino = nueva.querySelector("button");
    if (destino) { destino.focus(); }
  }

  // Abre la pestaña del paso y deja el foco en su campo.
  function irAlPaso(d, p) {
    S.guiaPaso[d.id] = p.id;
    if (p.pestana) { S.pestañaProps = p.pestana; }
    if (p.pestana === "config" && p.interfaz) { S.interfazEditada[d.id] = p.interfaz; }
    renderPropiedades();
    // Sin campo al que ir, el foco se queda en el paso: el panel se acaba de redibujar.
    var destino = campoDelPaso(d, p) || S.prop.querySelector(".simguia li[data-paso='" + p.id + "'] button");
    if (!destino) { return; }
    try {
      destino.focus();
      destino.scrollIntoView({ block: "nearest" });
    } catch (e) { /* se sigue igual */ }
  }

  function campoDelPaso(d, p) {
    function porRotulo(inicio) {
      var rotulos = S.prop.querySelectorAll("label");
      for (var i = 0; i < rotulos.length; i++) {
        if (rotulos[i].textContent.indexOf(inicio) === 0 && rotulos[i].htmlFor) { return document.getElementById(rotulos[i].htmlFor); }
      }
      return null;
    }
    function marcado(clave) { return S.prop.querySelector("[data-guia='" + clave + "']"); }
    if (p.campo === "ip") { return porRotulo("Dirección IP"); }
    if (p.campo === "gateway") { return porRotulo("Puerta de enlace predeterminada"); }
    if (p.campo === "dns") { return porRotulo("DNS"); }
    if (p.campo === "encendido") { return marcado("encendido"); }
    if (p.campo === "habilitada") { return marcado("hab-" + p.interfaz); }
    if (p.campo === "nat") { return marcado("nat-" + p.interfaz); }
    if (p.campo === "radio") { return marcado("radio-" + p.interfaz); }
    if (p.campo === "bridge") { return S.prop.querySelector("[data-foco='bridge-" + p.interfaz + "']"); }
    if (p.campo === "subinterfaces") {
      // La primera subinterfaz del puerto que todavía no tiene IP; si todas la tienen, la primera.
      var campos = S.prop.querySelectorAll("[data-guia^='subif-" + p.interfaz + ".']");
      for (var k = 0; k < campos.length; k++) { if (!campos[k].value) { return campos[k]; } }
      return campos[0] || S.prop.querySelector("[data-guia='subif-nueva-" + p.interfaz + "']");
    }
    if (p.campo === "ruta" || p.campo === "ruta-nueva") {
      var rutas = d.rutas || [], porDefecto = p.campo === "ruta";
      for (var i = 0; i < rutas.length; i++) {
        if (!rutas[i].siguienteSalto && (!porDefecto || Number(rutas[i].prefijo) === 0)) { return marcado("salto-" + i); }
      }
      return marcado(porDefecto ? "ruta-defecto" : "ruta-nueva");
    }
    return null;
  }

  function borrarSeleccion() {
    if (S.enlaceSel) {
      empujarHistorial();
      var borrado = buscarEnlace(S.enlaceSel);
      S.topologia.enlaces = (S.topologia.enlaces || []).filter(function (e) { return e.id !== S.enlaceSel; });
      registrar("topologia", "Se borró el enlace " + (borrado ? nombreCable(borrado) : S.enlaceSel) + ".");
      S.enlaceSel = null;
    } else if (seleccionados().length > 1) {
      var borrar = seleccionados();
      empujarHistorial();
      S.topologia.dispositivos = (S.topologia.dispositivos || []).filter(function (d) { return borrar.indexOf(d.id) < 0; });
      S.topologia.enlaces = (S.topologia.enlaces || []).filter(function (e) {
        return borrar.indexOf(e.a.dispositivo) < 0 && borrar.indexOf(e.b.dispositivo) < 0;
      });
      registrar("topologia", "Se borraron " + borrar.length + " equipos.");
      S.seleccion = [];
    } else if (S.seleccionado) {
      empujarHistorial();
      var id = S.seleccionado;
      S.topologia.dispositivos = (S.topologia.dispositivos || []).filter(function (d) { return d.id !== id; });
      S.topologia.enlaces = (S.topologia.enlaces || []).filter(function (e) {
        return e.a.dispositivo !== id && e.b.dispositivo !== id;
      });
      registrar("topologia", "Se borró el dispositivo " + id + ".");
      S.seleccionado = null;
    } else { return; }
    reconstruirEstado(); renderTodo();
  }

  /* ---------------- Historial, atajos, modos ---------------- */

  function empujarHistorial() {
    anotarPaso(pasoActual());
  }

  // Guarda en el historial la red como estaba antes de un cambio: deja de haber qué rehacer.
  function anotarPaso(paso) {
    S.deshacer.push(paso);
    if (S.deshacer.length > 60) { S.deshacer.shift(); }
    S.rehacer = [];
  }

  function deshacer() {
    if (!S.deshacer.length) { return; }
    S.rehacer.push(pasoActual());
    restaurarDelHistorial(S.deshacer.pop());
  }

  function rehacer() {
    if (!S.rehacer.length) { return; }
    S.deshacer.push(pasoActual());
    restaurarDelHistorial(S.rehacer.pop());
  }

  function pasoActual() {
    return { red: S.redActual, texto: JSON.stringify(S.topologia) };
  }

  // Si el paso es de otra red, se olvida lo que era de la que estaba y la dirección deja de nombrar
  // el ejemplo.
  function restaurarDelHistorial(paso) {
    var otraRed = paso.red !== S.redActual;
    if (otraRed) {
      olvidarRed();
      anotarEnlaceEjemplo();
      S.redActual = paso.red;
    }
    S.topologia = JSON.parse(paso.texto);
    var quedan = seleccionados();
    if (S.seleccion.length) { S.seleccion = quedan.length > 1 ? quedan : []; if (quedan.length === 1) { S.seleccionado = quedan[0]; } }
    if (S.seleccionado && !buscarDisp(S.seleccionado)) { S.seleccionado = null; }
    reconstruirEstado(); recontarNombres(); renderTodo();
    // La vista era la de la red que había: ésta podría quedar fuera de la pantalla.
    if (otraRed) { ajustarVista(); }
  }

  function atajos(ev) {
    if (confirmarAbierto()) {
      if (ev.key === "Escape" && S.confirmar.classList.contains("sinmodal")) { cerrarConfirmar(); }
      return;
    }
    if (imagenAbierta()) {
      if (ev.key === "Escape" && S.dialogoImagen.classList.contains("sinmodal")) { cerrarImagen(); }
      return;
    }
    if (atajosAbierto()) {
      if (ev.key === "Escape" && S.dialogoAtajos.classList.contains("sinmodal")) { cerrarAtajos(); }
      return;
    }
    // Con «Acerca de» abierta, las teclas son de la ventana. Esc la cierra el navegador; si no tiene
    // <dialog>, se cierra acá.
    if (acercaAbierta()) {
      if (ev.key === "Escape" && S.acerca.classList.contains("sinmodal")) { cerrarAcerca(); }
      return;
    }
    var mod = ev.ctrlKey || ev.metaKey;
    var foco = document.activeElement;
    var escribiendo = !!foco && (foco.tagName === "INPUT" || foco.tagName === "TEXTAREA");
    if (mod && escribiendo && /^[zy]$/i.test(ev.key)) { return; }
    if (mod && ev.key.toLowerCase() === "z" && !ev.shiftKey) { ev.preventDefault(); deshacer(); return; }
    if (mod && (ev.key.toLowerCase() === "y" || (ev.key.toLowerCase() === "z" && ev.shiftKey))) { ev.preventDefault(); rehacer(); return; }
    var enCampo = !!foco && (escribiendo || foco.tagName === "SELECT" || foco.isContentEditable);
    // Si hay texto marcado (la consola, una tabla), Ctrl+C copia ese texto, como siempre.
    var hayTexto = false;
    try { hayTexto = !!window.getSelection && String(window.getSelection()).length > 0; } catch (e0) { hayTexto = false; }
    if (mod && !ev.altKey && !enCampo) {
      var tecla = ev.key.toLowerCase();
      if (tecla === "c" && !hayTexto) { ev.preventDefault(); copiarSeleccion(); return; }
      if (tecla === "x" && !hayTexto) { ev.preventDefault(); cortar(); return; }
      if (tecla === "v") { ev.preventDefault(); pegar(); return; }
      if (tecla === "d") { ev.preventDefault(); duplicar(); return; }
      if (tecla === "a" && !hayTexto) {
        ev.preventDefault();
        seleccionarVarios((S.topologia.dispositivos || []).map(function (d) { return d.id; }));
        return;
      }
    }
    if (ev.key === "?" && !enCampo && !mod) { ev.preventDefault(); abrirAtajos(); return; }
    if (ev.key === "Delete" || ev.key === "Backspace") {
      var t = document.activeElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) { return; }
      ev.preventDefault(); borrarSeleccion(); return;
    }
    if (ev.key === "Escape") {
      if (S.moviendoExtremo) { cancelarMovimiento(); return; }
      if (S.hoja) { cerrarHoja(); return; }
      S.colocando = null; S.cableOrigen = null; S.herramientaCable = false; S.herramientaFalla = null;
      renderLienzo(); return;
    }
    if (ev.key.toLowerCase() === "f" && !mod && !ev.altKey) {
      var a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT")) { return; }
      alternarPresentacion();
    }
  }

  function alternarPresentacion() {
    S.presentacion = !S.presentacion;
    S.presExpandida = false;
    S.raiz.classList.toggle("presentacion", S.presentacion);
    if (S.botonPres) {
      S.botonPres.textContent = S.presentacion ? "Salir (F)" : "Presentación (F)";
      S.botonPres.setAttribute("aria-pressed", String(S.presentacion));
    }
    renderLienzo();
    renderInferior();
    // Al proyectar, la topología entra entera; al salir vuelve la vista que
    // había.
    if (S.presentacion) {
      S.vistaPrevia = { x: S.vista.x, y: S.vista.y, k: S.vista.k };
      ajustarVista();
      renderLienzo();
    } else if (S.vistaPrevia) {
      S.vista = S.vistaPrevia;
      S.vistaPrevia = null;
      aplicarVista();
      renderLienzo();
    }
  }

  function alternarTema() {
    aplicarTema(S.tema === "oscuro" ? "claro" : "oscuro");
    // Se guarda sólo lo que se elige con el botón.
    guardarPreferencia(CLAVE_TEMA, S.tema);
    // Desde acá el tema ya no es el inicial (lo mira el Autotest).
    if (S.botonTema) { S.botonTema.setAttribute("data-elegido", "1"); }
  }

  // Única entrada para cambiar el tema: la raíz, el botón y lo que queda
  // fuera de la raíz (la barra del navegador y el fondo de la página).
  function aplicarTema(tema) {
    var t = TEMAS[tema] ? tema : "claro";
    S.tema = t;
    S.raiz.classList.toggle("oscuro", t === "oscuro");
    if (S.botonTema) {
      S.botonTema.textContent = t === "oscuro" ? "Tema claro" : "Tema oscuro";
      S.botonTema.setAttribute("aria-pressed", String(t === "oscuro"));
    }
    var meta = document.querySelector("meta[name=theme-color]");
    if (meta) { meta.setAttribute("content", TEMAS[t].meta); }
    document.documentElement.style.colorScheme = TEMAS[t].esquema;
    document.documentElement.style.background = TEMAS[t].fondo;
  }

  /* ---------------- Panel derecho ---------------- */

  function renderPropiedades() {
    conFoco(S.prop, dibujarPropiedades);
  }

  // Redibuja el panel sin perder lo escrito y todavía sin confirmar (un servicio o una subinterfaz a
  // medio cargar, un valor inválido): vuelve a poner lo que la persona tocó y el dibujo nuevo no trae.
  // Los controles se reconocen como en el foco, por tipo y nombre.
  function renderPropiedadesConservando() {
    function controles() {
      var vistos = {};
      return Array.prototype.map.call(S.prop.querySelectorAll("input,select,textarea"), function (n) {
        var firma = firmaFoco(n);
        vistos[firma] = (vistos[firma] || 0) + 1;
        return { nodo: n, clave: firma + "|" + vistos[firma] };
      });
    }
    function esMarca(n) { return n.type === "checkbox" || n.type === "radio"; }
    var escrito = {};
    controles().forEach(function (c) {
      if (c.nodo.getAttribute("data-tocado")) { escrito[c.clave] = esMarca(c.nodo) ? c.nodo.checked : c.nodo.value; }
    });
    renderPropiedades();
    controles().forEach(function (c) {
      if (!(c.clave in escrito)) { return; }
      var n = c.nodo, valor = escrito[c.clave];
      if ((esMarca(n) ? n.checked : n.value) === valor) { return; }
      if (esMarca(n)) { n.checked = valor; } else { n.value = valor; }
      // Los eventos vuelven a validar el valor y a acomodar los campos que dependen de él.
      n.dispatchEvent(new Event("input", { bubbles: true }));
      if (n.tagName === "SELECT" || esMarca(n)) { n.dispatchEvent(new Event("change", { bubbles: true })); }
    });
  }

  function dibujarPropiedades() {
    if (S.prefijoPrueba && S.prefijoPrueba.dispositivo !== S.seleccionado) { S.prefijoPrueba = null; }
    var c = S.prop;
    c.innerHTML = "";
    var enunciado = textoEnunciado();
    if (enunciado && (S.seleccionado || S.enlaceSel || S.seleccion.length > 1)) {
      var bEnun = boton("← Ver el enunciado", "verenunciado");
      bEnun.addEventListener("click", verEnunciado);
      c.appendChild(bEnun);
    }
    if (S.enlaceSel && !S.seleccionado) {
      var e = buscarEnlace(S.enlaceSel);
      if (!e) { S.enlaceSel = null; }
      else {
        c.appendChild(el("h2", "", escapar(mayus(cableTexto(e)))));
        var avisoCable = avisoFallaEnVivo("enlace", e.id);
        if (avisoCable) { c.appendChild(avisoCable); }
        // Otro cable no puede verse igual: ni con el mismo nombre ni con un identificador ajeno.
        var nombreRepetido = function (v) {
          var t = v.trim();
          return !!t && (S.topologia.enlaces || []).some(function (o) { return o !== e && (o.id === t || nombreCable(o) === t); });
        };
        var inpNombre = campoTexto(c, "Nombre", e.nombre || "", function (v) {
          if (v.trim()) { e.nombre = v.trim(); } else { delete e.nombre; }
          reconstruirEstado(); renderLienzo();
          // La pestaña Captura nombra los cables.
          if (S.pestañaInf === "captura") { renderInferior(); }
        }, function (v) { return !nombreRepetido(v); });
        inpNombre.addEventListener("input", function () {
          avisoNombre.hidden = !nombreRepetido(inpNombre.value);
        });
        inpNombre.maxLength = 40;
        inpNombre.placeholder = e.id;
        var avisoNombre = el("p", "advertencia", "Otro cable ya se ve con ese nombre: elegí uno distinto.");
        avisoNombre.hidden = true;
        c.appendChild(avisoNombre);
        c.appendChild(el("p", "leyenda", "Se ve sobre el cable. Si lo dejás vacío, figura su identificador: " + escapar(e.id) + "."));
        var sel = document.createElement("select");
        sel.innerHTML = "<option value='up'>activo</option><option value='down'>caído</option>";
        sel.value = e.estado;
        sel.addEventListener("change", function () { empujarHistorial(); e.estado = sel.value; reconstruirEstado(); renderTodo(); });
        c.appendChild(etiqueta("Estado", sel)); c.appendChild(sel);
        ["a", "b"].forEach(function (lado) {
          var selX = document.createElement("select");
          (S.topologia.dispositivos || []).forEach(function (dev) {
            (dev.interfaces || []).forEach(function (f) {
              if (f.medio !== e.tipo) { return; }
              var esActual = e[lado].dispositivo === dev.id && e[lado].interfaz === f.id;
              var motivo = esActual ? null : motivoPuertoInvalido(e, lado, dev, f);
              var op = document.createElement("option");
              op.value = dev.id + ":" + f.id;
              op.textContent = (dev.nombre || dev.id) + " · " + f.id + (esActual ? " (actual)" : (motivo ? " (no disponible)" : ""));
              op.disabled = !!motivo;
              selX.appendChild(op);
            });
          });
          selX.value = e[lado].dispositivo + ":" + e[lado].interfaz;
          selX.addEventListener("change", function () {
            var corte = selX.value.indexOf(":");
            aplicarMovimiento(e, lado, selX.value.slice(0, corte), selX.value.slice(corte + 1));
          });
          c.appendChild(etiqueta("Punta " + lado.toUpperCase(), selX));
          c.appendChild(selX);
        });
        c.appendChild(el("p", "leyenda", "Para mover una punta también podés hacer clic en su asa redonda, en el lienzo, y después en el puerto nuevo."));
        var extra = "";
        if (e.tipo === "wireless") {
          var da = buscarDisp(e.a.dispositivo), db = buscarDisp(e.b.dispositivo);
          if (da && db) {
            var dist = Math.round(Math.sqrt(Math.pow(da.x - db.x, 2) + Math.pow(da.y - db.y, 2)));
            var umbral = (S.estado && S.estado.umbralWireless) || 250;
            extra = "<br>Distancia: " + dist + " m (máximo " + umbral + " m)" + (dist > umbral ? ": fuera de alcance" : "");
          }
        }
        c.appendChild(el("p", "", escapar(nombreDe(e.a.dispositivo) + " (" + e.a.interfaz + ")") + " — " +
          escapar(nombreDe(e.b.dispositivo) + " (" + e.b.interfaz + ")") +
          "<br>Tipo: " + escapar(palabraCable(e.tipo)) + "<br>" + escapar(lineaVelocidad(e, "Velocidad: ")) + extra));
        var velocidad = velocidadCable(e);
        if (velocidad.clase === "negociada") {
          c.appendChild(el("p", "leyenda", escapar(motivoVelocidad(velocidad)) + " Una trama de 1500 bytes tarda " +
            textoTransmision(velocidad.mbps) + " en transmitirse a esa velocidad (sin contar la latencia)."));
        }
        if (esCablePon(e)) { campoLongitudPon(c, e); }
        // Calidad del enlace (QoS): la usa el ping de varios paquetes.
        c.appendChild(el("p", "leyenda", "<b>Calidad del enlace</b>: la latencia es lo que tarda en cruzarlo; el jitter, cuánto varía; la pérdida, qué parte de los paquetes no llega."));
        [["retardoMs", "Latencia (ms)", 0, 1000], ["jitterMs", "Jitter (ms)", 0, 1000], ["perdidaPct", "Pérdida (%)", 0, 100]].forEach(function (cfg) {
          var inp = document.createElement("input");
          inp.type = "number"; inp.min = String(cfg[2]); inp.max = String(cfg[3]); inp.step = "1";
          inp.value = e[cfg[0]] !== undefined && e[cfg[0]] !== null ? e[cfg[0]] : 0;
          inp.addEventListener("change", function () {
            var n = Number(inp.value);
            if (!(n >= cfg[2] && n <= cfg[3])) { avisar(cfg[1] + ": va de " + cfg[2] + " a " + cfg[3] + "."); inp.value = e[cfg[0]] || 0; return; }
            empujarHistorial();
            e[cfg[0]] = n;
            reconstruirEstado();
            registrar("calidad", cfg[1] + " del cable " + nombreCable(e) + ": " + n + ".");
          });
          c.appendChild(etiqueta(cfg[1], inp)); c.appendChild(inp);
        });
        var bB = boton("Borrar cable (Supr)", "borrar");
        bB.addEventListener("click", borrarSeleccion);
        c.appendChild(bB);
        return;
      }
    }
    if (seleccionados().length > 1) { panelVarios(c); return; }
    var d = S.seleccionado ? buscarDisp(S.seleccionado) : null;
    if (!d) {
      c.innerHTML = "";
      if (enunciado) { c.appendChild(bloqueEnunciado(enunciado)); }
      c.appendChild(el("div", "", (enunciado ? "" : "<h2>Propiedades</h2>") +
        "<p style='font-size:13px'>Seleccioná un equipo o un cable del lienzo para configurarlo. Con el teclado: Tab hasta el equipo y Enter.</p>"));
      return;
    }
    var guia = bloqueGuia(d);
    if (guia) { c.appendChild(guia); }
    var tabs = el("div", "tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Propiedades de " + (d.nombre || d.id));
    var nombres = [["config", "Configuración"], ["ifs", "Interfaces"], ["rutas", "Rutas"], ["filtrado", "Filtrado"], ["nat", "NAT"], ["dhcp", "DHCP"], ["estado", "Estado"]];
    if (d.tipo !== "router") {
      nombres = nombres.filter(function (p) { return ["rutas", "filtrado", "nat", "dhcp"].indexOf(p[0]) < 0; });
    }
    if (d.tipo === "splitter") { nombres = [["config", "Configuración"]]; }
    if (d.tipo === "servidor") { nombres.splice(2, 0, ["servicios", "Servicios"], ["dns", "DNS"]); }
    if (!nombres.some(function (p) { return p[0] === S.pestañaProps; })) { S.pestañaProps = "config"; }
    var idPanel = armarPestañas(tabs, nombres, S.pestañaProps, "prop", function (clave) { S.pestañaProps = clave; renderPropiedades(); });
    c.appendChild(tabs);
    c.appendChild(el("h2", "", escapar(d.nombre || d.id) + " <small>" + escapar(nombreTipo(claveDe(d))) + "</small>"));

    var panel = el("div", "");
    marcarPanel(panel, idPanel, "prop", S.pestañaProps);
    c.appendChild(panel);
    if (S.pestañaProps === "config") { panelConfig(panel, d); }
    else if (S.pestañaProps === "ifs") { panelInterfaces(panel, d); }
    else if (S.pestañaProps === "rutas") { panelRutas(panel, d); }
    else if (S.pestañaProps === "filtrado") { panelFiltrado(panel, d); }
    else if (S.pestañaProps === "nat") { panelNat(panel, d); }
    else if (S.pestañaProps === "dhcp") { panelDhcp(panel, d); }
    else if (S.pestañaProps === "dns") { panelDnsServidor(panel, d); }
    else if (S.pestañaProps === "servicios") { panelServicios(panel, d); }
    else { panelEstado(panel, d); }

    var bDup = boton("Duplicar (Ctrl+D)", "duplicar");
    bDup.title = "Una copia al lado, con otro nombre y sin dirección IP";
    bDup.addEventListener("click", duplicar);
    c.appendChild(bDup);
    var bBorrar = boton("Borrar dispositivo (Supr)", "borrar");
    bBorrar.addEventListener("click", borrarSeleccion);
    c.appendChild(bBorrar);
  }

  function panelVarios(c) {
    var ids = seleccionados();
    c.appendChild(el("h2", "", ids.length + " equipos elegidos"));
    c.appendChild(el("p", "", escapar(ids.map(nombreDe).join(", ")) + "."));
    c.appendChild(el("p", "leyenda", "Arrastrá cualquiera para moverlos juntos. Shift+clic suma o quita un equipo; " +
      "con Shift podés arrastrar un recuadro sobre el fondo. Las copias salen con otro nombre y sin dirección IP."));
    [["Duplicar (Ctrl+D)", "duplicar", duplicar], ["Copiar (Ctrl+C)", "copiar", copiarSeleccion],
      ["Borrar los " + ids.length + " (Supr)", "borrar", borrarSeleccion]].forEach(function (b) {
      var bt = boton(b[0], b[1]);
      bt.addEventListener("click", b[2]);
      c.appendChild(bt);
    });
  }

  /* ---------------- Selección de varios, copiar, pegar y duplicar ---------------- */

  function seleccionados() {
    var ids = S.seleccion.length ? S.seleccion : (S.seleccionado ? [S.seleccionado] : []);
    return ids.filter(function (id) { return !!buscarDisp(id); });
  }

  // Con dos o más, la selección va en S.seleccion; con uno, es la de siempre.
  function seleccionarVarios(ids) {
    S.moviendoExtremo = null;
    S.enlaceSel = null;
    if (ids.length > 1) { S.seleccion = ids.slice(); S.seleccionado = null; }
    else { S.seleccion = []; S.seleccionado = ids[0] || null; }
    renderLienzo();
    renderPropiedades();
    refrescarCalculo();
  }

  function alternarEnSeleccion(id) {
    var ids = seleccionados();
    var i = ids.indexOf(id);
    if (i >= 0) { ids.splice(i, 1); } else { ids.push(id); }
    seleccionarVarios(ids);
  }

  function copiarSeleccion() {
    var ids = seleccionados();
    if (!ids.length) { avisar("Elegí uno o más equipos para copiar."); return false; }
    S.portapapeles = Escenarios.copiarEquipos(S.topologia, ids);
    S.pegadas = 0;
    avisar(ids.length === 1 ? "Copiado: " + nombreDe(ids[0]) + ". Ctrl+V lo pega." : "Copiados " + ids.length + " equipos. Ctrl+V los pega.");
    return true;
  }

  // Las copias van a la derecha del grupo copiado, sin encimarse con los originales (ni con las
  // copias anteriores, si se pega varias veces).
  function pegarCopia(copia, veces) {
    var xs = copia.dispositivos.map(function (d) { return Number(d.x) || 0; });
    var paso = Math.max.apply(null, xs) - Math.min.apply(null, xs) + 190;
    var corrimiento = paso * veces;
    // Más a la derecha, hasta que ninguna copia caiga encima de un equipo que ya está.
    var ocupado = function (dx) {
      return copia.dispositivos.some(function (c) {
        return (S.topologia.dispositivos || []).some(function (o) { return Math.abs(o.x - (c.x + dx)) < 120 && Math.abs(o.y - c.y) < 90; });
      });
    };
    for (var intento = 0; intento < 50 && ocupado(corrimiento); intento++) { corrimiento += 190; }
    empujarHistorial();
    var nuevos = Escenarios.pegarEquipos(S.topologia, copia, corrimiento, 0);
    nuevos.forEach(function (id) { S.guias[id] = true; });
    reconstruirEstado();
    recontarNombres();
    renderTodo();
    seleccionarVarios(nuevos);
    if (!seVen(nuevos)) { ajustarVista(); }
    registrar("topologia", "Se pegaron " + nuevos.length + " equipos: " + nuevos.map(nombreDe).join(", ") + ".");
    avisar((nuevos.length === 1 ? nombreDe(nuevos[0]) + " quedó" : "Quedaron " + nuevos.length + " equipos") + " sin dirección IP: cargá una nueva.");
  }

  function pegar() {
    if (!S.portapapeles || !S.portapapeles.dispositivos.length) { avisar("No hay nada copiado: elegí equipos y apretá Ctrl+C."); return; }
    S.pegadas += 1;
    pegarCopia(S.portapapeles, S.pegadas);
  }

  // ¿Los equipos están dentro de lo que se ve del lienzo?
  function seVen(ids) {
    var r = S.svg.getBoundingClientRect();
    return ids.every(function (id) {
      var d = buscarDisp(id);
      var x = S.vista.x + d.x * S.vista.k, y = S.vista.y + d.y * S.vista.k;
      return x > 30 && y > margenVista() && x < r.width - 30 && y < r.height - 60;
    });
  }

  function cortar() {
    if (copiarSeleccion()) { borrarSeleccion(); }
  }

  // Duplicar no toca lo copiado.
  function duplicar() {
    var ids = seleccionados();
    if (!ids.length) { avisar("Elegí uno o más equipos para duplicar."); return; }
    pegarCopia(Escenarios.copiarEquipos(S.topologia, ids), 1);
  }

  function ordenarRed() {
    if (!(S.topologia.dispositivos || []).length) { avisar("El lienzo está vacío: no hay nada para ordenar."); return; }
    empujarHistorial();
    Escenarios.ordenarTopologia(S.topologia, (Motor && Motor.UMBRAL_WIRELESS) || 250);
    reconstruirEstado();
    renderTodo();
    ajustarVista();
    registrar("topologia", "Se ordenó la red por niveles.");
    avisar("Red ordenada por niveles, desde internet hacia los equipos. Deshacer la deja como estaba.");
  }

  /* ---------------- Ventana de atajos ---------------- */

  var ATAJOS = [
    ["Ctrl+Z · Ctrl+Y", "deshacer · rehacer"],
    ["Supr", "borrar lo elegido"],
    ["Shift+clic", "sumar o quitar un equipo de la selección"],
    ["Shift+arrastrar el fondo", "elegir con un recuadro"],
    ["Ctrl+A", "elegir todos los equipos"],
    ["Ctrl+C · Ctrl+X · Ctrl+V", "copiar · cortar · pegar"],
    ["Ctrl+D", "duplicar"],
    ["Flechas (Shift: más)", "mover lo elegido · la vista, sobre el fondo"],
    ["+ · −", "zoom"],
    ["Enter en la paleta", "agregar en el centro"],
    ["Esc", "cancelar"],
    ["F", "modo presentación"],
    ["?", "esta ventana"]
  ];

  function armarAtajos() {
    var d = el("dialog", "confirmar atajos");
    d.setAttribute("aria-labelledby", "atajos-titulo");
    d.appendChild(el("h2", "", "Atajos de teclado")).id = "atajos-titulo";
    d.appendChild(el("div", "teclas", ATAJOS.map(function (a) {
      return "<span>" + a[0].split(" · ").map(function (k) { return "<kbd>" + escapar(k) + "</kbd>"; }).join(" · ") + "</span><span>" + escapar(a[1]) + "</span>";
    }).join("")));
    var fila = el("div", "botones");
    var cerrar = boton("Cerrar", "cancelar");
    cerrar.addEventListener("click", cerrarAtajos);
    fila.appendChild(cerrar);
    d.appendChild(fila);
    var empezoAfuera = false;
    d.addEventListener("pointerdown", function (ev) { empezoAfuera = ev.target === d && fueraDe(d, ev); });
    d.addEventListener("click", function (ev) { if (ev.target === d && empezoAfuera) { cerrarAtajos(); } });
    return d;
  }

  function atajosAbierto() { return !!S.dialogoAtajos && S.dialogoAtajos.hasAttribute("open"); }

  function cerrarAtajos() {
    if (!atajosAbierto()) { return; }
    if (typeof S.dialogoAtajos.close === "function") { S.dialogoAtajos.close(); } else { S.dialogoAtajos.removeAttribute("open"); }
  }

  function abrirAtajos() {
    var d = S.dialogoAtajos;
    if (!d || atajosAbierto()) { return; }
    ocultarTip();
    ocultarFicha();
    if (typeof d.showModal === "function") { d.showModal(); }
    else { d.classList.add("sinmodal"); d.setAttribute("open", ""); }
    d.querySelector("button.cancelar").focus();
  }

  function campoTexto(c, titulo, valor, alCambiar, validar, esDireccion) {
    var inp = document.createElement("input");
    inp.type = "text";
    inp.id = idCampo("prop");
    if (esDireccion) { campoDireccion(inp, titulo.toLowerCase().replace(/[^a-z]+/g, "-")); }
    else { inp.setAttribute("autocomplete", "off"); }
    var lab = etiqueta(titulo, inp);
    inp.value = valor === null || valor === undefined ? "" : String(valor);
    vincularCampoTexto(inp, alCambiar, validar);
    c.appendChild(lab); c.appendChild(inp);
    return inp;
  }

  // Lo que se escribe de una vez en un campo es un solo paso de Deshacer: se anota con el primer
  // cambio que de verdad cambia la red, y el próximo, después de volver a entrar al campo.
  function vincularCampoTexto(inp, alCambiar, validar) {
    var anotado = false;
    inp.addEventListener("focus", function () { anotado = false; });
    inp.addEventListener("change", function () { anotado = false; });
    inp.addEventListener("input", function () {
      var ok = validar ? validar(inp.value) : true;
      inp.classList.toggle("invalido", !ok);
      inp.setAttribute("aria-invalid", String(!ok));
      if (!ok) { return; }
      var previo = anotado ? null : pasoActual();
      alCambiar(inp.value);
      if (previo && JSON.stringify(S.topologia) !== previo.texto) { anotarPaso(previo); anotado = true; }
    });
  }

  var MODELOS_UI = {
    router: [["", "Router estándar (g0/0, fib0…)"], ["8-puertos", "Router tipo MikroTik (ether1, sfp1…)"], ["firewall", "Firewall (wan, lan, dmz)"]],
    "switch-l2": [["", "Switch de 8 puertos"], ["24-puertos", "Switch de 24 puertos"], ["48-puertos", "Switch de 48 puertos"], ["hub", "Hub de 8 puertos"],
      ["olt", "OLT de fibra (up1, pon0)"]],
    splitter: [["", "Splitter 1:8"], ["1x32", "Splitter 1:32"]]
  };
  MODELOS_UI.router.push(["ont", "ONT de fibra (pon0, lan1…)"]);

  // El splitter no tiene nada que configurar: se muestra qué hace y qué hay en cada puerto.
  function panelSplitter(c, d) {
    c.appendChild(el("p", "", "Reparte la luz de la entrada entre sus salidas, sin energía y sin IP. Cada copia llega más débil: resta " +
      (d.modelo === "1x32" ? "17,5" : "10,5") + " dB. Lo que sube de una ONT va sólo hacia la OLT."));
    var usados = (d.interfaces || []).map(function (f) {
      var e = enlaceEnPuerto(d.id, f.id);
      if (!e) { return null; }
      var otro = e.a.dispositivo === d.id && e.a.interfaz === f.id ? e.b : e.a;
      return "<li><b>" + escapar(f.id) + "</b>: " + escapar(nombreDe(otro.dispositivo) + " (" + otro.interfaz + ")") + "</li>";
    }).filter(Boolean);
    c.appendChild(el("p", "", "<b>Puertos con cable</b>"));
    c.appendChild(el("ul", "", usados.length ? usados.join("") : "<li>Ninguno.</li>"));
  }

  function panelConfig(c, d) {
    campoTexto(c, "Nombre", d.nombre, function (v) {
      d.nombre = v; renderLienzo();
    });
    if (MODELOS_UI[d.tipo]) {
      // El modelo cambia el estilo de los puertos (router) o su cantidad
      // (switch), sin borrar el equipo ni sus cables.
      var selModelo = document.createElement("select");
      MODELOS_UI[d.tipo].forEach(function (m) {
        var op = document.createElement("option");
        op.value = m[0]; op.textContent = m[1];
        selModelo.appendChild(op);
      });
      selModelo.value = d.modelo || "";
      selModelo.addEventListener("change", function () {
        var copia = clonar(S.topologia);
        var res = Escenarios.cambiarModelo(copia, d.id, selModelo.value || null);
        if (!res.ok) { avisar(res.error); selModelo.value = d.modelo || ""; return; }
        empujarHistorial();
        S.topologia = copia;
        delete S.interfazEditada[d.id];
        reconstruirEstado(); renderTodo();
        registrar("topologia", (d.nombre || d.id) + " pasa a ser " + selModelo.options[selModelo.selectedIndex].textContent + ".");
      });
      c.appendChild(etiqueta("Modelo", selModelo)); c.appendChild(selModelo);
    }
    if (d.tipo === "splitter") { panelSplitter(c, d); return; }
    if (Motor.esOnt(d)) { c.appendChild(el("p", "senalpon", "<b>Señal óptica:</b> " + escapar(textoSenalOnt(d)))); }
    var habiles = (d.interfaces || []).filter(function (f) { return f.habilitada; });
    var principal = primeraIp(d);
    var selIf = document.createElement("select");
    (d.interfaces || []).forEach(function (f) {
      var op = document.createElement("option");
      op.value = f.id; op.textContent = f.id + " (" + f.medio + (enElBridge(d, f) ? ", en el bridge" : "") + ")";
      selIf.appendChild(op);
    });
    var conBridge = d.tipo === "router" && !!d.bridge;
    if (conBridge) {
      var opB = document.createElement("option");
      opB.value = "bridge"; opB.textContent = "bridge (sus puertos conmutan entre sí)";
      selIf.appendChild(opB);
    }
    // Una subinterfaz no es una opción del selector: se edita su puerto.
    var idPrincipal = principal ? (principal.padre || principal.id) : null;
    var interfazInicial = S.interfazEditada[d.id] || (conBridge && d.bridge.ip ? "bridge" : null) ||
      (idPrincipal || (d.interfaces[0] && d.interfaces[0].id));
    if (interfazInicial === "bridge" && !conBridge) { interfazInicial = idPrincipal || (d.interfaces[0] && d.interfaces[0].id); }
    if (interfazInicial) { selIf.value = interfazInicial; }
    c.appendChild(etiqueta("Interfaz que se edita", selIf)); c.appendChild(selIf);
    var esBridge = conBridge && selIf.value === "bridge";
    var editada = esBridge ? d.bridge : (buscarIface(d, selIf.value) || d.interfaces[0]);
    selIf.addEventListener("change", function () {
      S.interfazEditada[d.id] = selIf.value;
      renderPropiedades();
    });
    if (!editada) { return; }
    var miembro = !esBridge && enElBridge(d, editada);
    if (miembro) {
      c.appendChild(el("p", "tenue", escapar(editada.id) + " está en el bridge: no lleva IP propia. La IP del bridge se edita eligiendo «bridge» " +
        "en esta lista o en la pestaña Interfaces."));
    }

    if (!esBridge && !miembro) {
      var selModo = document.createElement("select");
      selModo.innerHTML = "<option value='estatico'>estática</option><option value='dhcp'>DHCP</option>";
      selModo.value = editada.modo || "estatico";
      selModo.addEventListener("change", function () {
        // Pedir por DHCP ya guarda el historial y vuelve a dibujar todo.
        if (selModo.value === "dhcp") { solicitarDhcp(d.id, editada.id); return; }
        empujarHistorial(); editada.modo = selModo.value;
        reconstruirEstado(); renderTodo();
      });
      c.appendChild(etiqueta("Modo", selModo)); c.appendChild(selModo);
    }

    if (!miembro) {
      campoTexto(c, esBridge ? "Dirección IP del bridge" : "Dirección IP", editada.ip || "", function (v) {
        editada.ip = v.trim() === "" ? null : v.trim();
        reconstruirEstado(); renderLienzo(); refrescarCalculo();
      }, function (v) { return v.trim() === "" || Red.esIpValida(v.trim()); }, true);

      var selM = document.createElement("select");
      for (var p = 8; p <= 30; p++) {
        var op = document.createElement("option");
        op.value = String(p);
        op.textContent = "/" + p + " — " + Red.prefijoAMascara(p);
        selM.appendChild(op);
      }
      selM.value = String(editada.prefijo);
      selM.addEventListener("change", function () {
        empujarHistorial(); editada.prefijo = parseInt(selM.value, 10);
        reconstruirEstado(); renderTodo();
      });
      c.appendChild(etiqueta("Máscara (prefijo y decimal)", selM)); c.appendChild(selM);
    }
    void habiles;

    if (d.tipo !== "switch-l2") {
      campoTexto(c, "Puerta de enlace predeterminada", d.gateway || "", function (v) {
        d.gateway = v.trim() === "" ? null : v.trim();
        reconstruirEstado(); renderLienzo(); refrescarCalculo();
      }, function (v) { return v.trim() === "" || Red.esIpValida(v.trim()); }, true);
      campoTexto(c, "DNS", d.dns || "", function (v) {
        d.dns = v.trim() === "" ? null : v.trim();
        reconstruirEstado();
      }, function (v) { return v.trim() === "" || Red.esIpValida(v.trim()); }, true);
      if (d.tipo === "router") {
        // Como en una red hogareña: el router recibe las consultas y las pasa a su DNS.
        var labReenvio = el("label", "enlinea");
        var chkReenvio = document.createElement("input");
        chkReenvio.type = "checkbox"; chkReenvio.checked = d.reenviaDns === true;
        chkReenvio.addEventListener("change", function () {
          empujarHistorial(); d.reenviaDns = chkReenvio.checked; reconstruirEstado();
        });
        labReenvio.appendChild(chkReenvio);
        labReenvio.appendChild(document.createTextNode("Reenviar consultas DNS a su servidor DNS"));
        c.appendChild(labReenvio);
      }
    }
    var avisoEquipo = avisoFallaEnVivo("equipo", d.id);
    if (avisoEquipo) { c.appendChild(avisoEquipo); }
    var labE = el("label", "enlinea");
    var chk = document.createElement("input");
    chk.type = "checkbox"; chk.checked = !!d.encendido;
    chk.setAttribute("data-guia", "encendido");
    chk.addEventListener("change", function () {
      empujarHistorial(); d.encendido = chk.checked; reconstruirEstado(); renderTodo();
    });
    labE.appendChild(chk); labE.appendChild(document.createTextNode("Encendido"));
    c.appendChild(labE);
  }

  var temporizadorSuave = null;
  function empujarHistorialSuave() {
    if (temporizadorSuave) { return; }
    empujarHistorial();
    temporizadorSuave = setTimeout(function () { temporizadorSuave = null; }, 1500);
  }

  var PALABRA_SELECTOR_MEDIO = [["ethernet", "cobre"], ["fibra", "fibra"], ["wireless", "inalámbrico"]];

  // En routers y firewalls los puertos se eligen: medio de cada uno, quitar
  // y agregar. Un puerto con cable no cambia de medio ni se quita.
  function editarPuertos(c, d) {
    var editable = d.tipo === "router";
    if (!editable) { return null; }
    var max = Escenarios.PUERTOS_ROUTER_MAX || 16;
    var pie = el("div", "agregarpuerto");
    var selNuevo = document.createElement("select");
    PALABRA_SELECTOR_MEDIO.forEach(function (m) {
      var op = document.createElement("option"); op.value = m[0]; op.textContent = m[1]; selNuevo.appendChild(op);
    });
    var bAgregar = boton("Agregar puerto");
    bAgregar.disabled = d.interfaces.length >= max;
    if (bAgregar.disabled) { bAgregar.title = "Un router puede tener hasta " + max + " puertos"; }
    bAgregar.addEventListener("click", function () {
      var id = Escenarios.nombrePuertoLibre(d, selNuevo.value);
      if (!id) { return; }
      empujarHistorial();
      var nuevo = { id: id, nombre: id, medio: selNuevo.value, habilitada: selNuevo.value !== "wireless", modo: "estatico", ip: null, prefijo: 24, mac: null };
      if (selNuevo.value === "wireless") { nuevo.modoRadio = "ap"; }
      d.interfaces.push(nuevo);
      reconstruirEstado(); renderTodo();
      registrar("topologia", "Se agregó el puerto " + id + " a " + (d.nombre || d.id) + ".");
    });
    pie.appendChild(etiqueta("Medio del puerto nuevo", selNuevo));
    pie.appendChild(selNuevo);
    pie.appendChild(bAgregar);
    return pie;
  }

  function controlesPuerto(fila, d, f, enl) {
    if (d.tipo !== "router") { return; }
    var selMedio = document.createElement("select");
    PALABRA_SELECTOR_MEDIO.forEach(function (m) {
      var op = document.createElement("option"); op.value = m[0]; op.textContent = m[1]; selMedio.appendChild(op);
    });
    selMedio.value = f.medio;
    selMedio.disabled = !!enl;
    selMedio.title = enl ? "Desconectá el cable para cambiar el medio" : "Medio del puerto " + f.id;
    selMedio.setAttribute("aria-label", "Medio del puerto " + f.id);
    selMedio.addEventListener("change", function () {
      empujarHistorial();
      f.medio = selMedio.value;
      // La capacidad y el tope eran de otro medio.
      delete f.maxMbps; delete f.velocidadMbps;
      if (f.medio === "wireless") { f.modoRadio = f.modoRadio || "ap"; } else { delete f.modoRadio; }
      var seFueron = f.medio === "wireless" ? descartarSubinterfaces(d, f) : 0;
      reconstruirEstado(); renderTodo();
      registrar("topologia", "El puerto " + f.id + " de " + (d.nombre || d.id) + " pasa a ser " + palabraCable(f.medio) + "." +
        (seFueron ? " Se quitaron sus subinterfaces: un puerto inalámbrico no las tiene." : ""));
    });
    fila.appendChild(selMedio);
    var bQuitar = boton("Quitar");
    bQuitar.disabled = !!enl || d.interfaces.length <= 1;
    bQuitar.title = enl ? "Desconectá el cable para quitar el puerto" : (d.interfaces.length <= 1 ? "El router necesita al menos un puerto" : "Quitar el puerto " + f.id);
    bQuitar.setAttribute("aria-label", "Quitar el puerto " + f.id);
    bQuitar.addEventListener("click", function () {
      empujarHistorial();
      descartarSubinterfaces(d, f);
      d.interfaces = d.interfaces.filter(function (x) { return x !== f; });
      if (S.interfazEditada[d.id] === f.id) { delete S.interfazEditada[d.id]; }
      var texto = "Se quitó el puerto " + f.id + " de " + (d.nombre || d.id) + ".";
      if (d.bridge && !d.interfaces.some(function (x) { return x.enBridge; })) {
        delete d.bridge;
        texto += " El bridge quedó sin puertos y se quitó.";
        Escenarios.renombrarReferencias(S.topologia, d.id, { bridge: null });
        avisar(texto);
      }
      reconstruirEstado(); renderTodo();
      registrar("topologia", texto);
    });
    fila.appendChild(bQuitar);
  }

  function enElBridge(d, f) {
    return !!d && d.tipo === "router" && !!d.bridge && !!f && !!f.enBridge;
  }

  // Bridge del router (como en RouterOS): los puertos marcados conmutan entre sí como un switch interno
  // y comparten una sola IP, la del bridge.
  function seccionBridge(c, d) {
    var miembros = (d.interfaces || []).filter(function (f) { return f.enBridge; }).map(function (f) { return f.id; });
    var caja = el("div", "bridge");
    caja.setAttribute("data-foco", "bridge");
    caja.appendChild(el("h3", "", "Bridge"));
    if (!d.bridge) {
      caja.appendChild(el("p", "tenue", "Sin bridge: cada puerto es ruteado y lleva su propia red. Marcá «en el bridge» en dos o más puertos " +
        "para que conmuten entre sí como un switch y compartan una sola IP, como en la configuración de fábrica de un MikroTik."));
      c.appendChild(caja);
      return;
    }
    caja.appendChild(el("p", "tenue", "Puertos en el bridge: " + escapar(miembros.join(", ") || "ninguno") + ". Entre ellos la trama pasa como en un " +
      "switch, sin enrutar; hacia los demás puertos, el router enruta desde la IP del bridge."));
    campoTexto(caja, "IP del bridge", d.bridge.ip || "", function (v) {
      d.bridge.ip = v.trim() === "" ? null : v.trim();
      reconstruirEstado(); renderLienzo(); refrescarCalculo();
    }, function (v) { return v.trim() === "" || Red.esIpValida(v.trim()); }, true);
    var selM = document.createElement("select");
    for (var p = 8; p <= 30; p++) {
      var op = document.createElement("option");
      op.value = String(p);
      op.textContent = "/" + p + " — " + Red.prefijoAMascara(p);
      selM.appendChild(op);
    }
    selM.value = String(d.bridge.prefijo);
    selM.addEventListener("change", function () {
      empujarHistorial(); d.bridge.prefijo = parseInt(selM.value, 10);
      reconstruirEstado(); renderTodo();
    });
    caja.appendChild(etiqueta("Máscara del bridge", selM)); caja.appendChild(selM);
    c.appendChild(caja);
  }

  // Meter o sacar un puerto del bridge. Al entrar pierde su IP, que pasa a ser la del bridge si no tenía una.
  function alternarBridge(d, f, adentro) {
    empujarHistorial();
    var texto;
    if (adentro) {
      var descartadas = descartarSubinterfaces(d, f);
      f.enBridge = true;
      var nuevo = !d.bridge;
      if (nuevo) { d.bridge = { ip: null, prefijo: f.ip ? f.prefijo : 24 }; }
      if (f.ip) {
        if (!d.bridge.ip) { d.bridge.ip = f.ip; d.bridge.prefijo = f.prefijo; }
        texto = f.id + " entró al bridge de " + (d.nombre || d.id) + ". Su IP " + f.ip + "/" + f.prefijo +
          (d.bridge.ip === f.ip ? " pasó a ser la del bridge." : " se borró: en el bridge, la IP va en el bridge.");
        f.ip = null;
      } else {
        texto = f.id + " entró al bridge de " + (d.nombre || d.id) + "." + (nuevo ? " Cargá la IP del bridge." : "");
      }
      if (f.nat) {
        delete f.nat;
        texto += " Se le quitó el NAT: el tráfico sale por el bridge.";
      }
      if (descartadas) { texto += " Se quitaron sus subinterfaces: van en un puerto ruteado."; }
      // Lo que entraba por este puerto ahora entra por el bridge.
      var cambio = {};
      cambio[f.id] = "bridge";
      Escenarios.renombrarReferencias(S.topologia, d.id, cambio);
    } else {
      delete f.enBridge;
      texto = f.id + " salió del bridge de " + (d.nombre || d.id) + ": ahora es un puerto ruteado y necesita su propia IP.";
      if (!(d.interfaces || []).some(function (x) { return x.enBridge; })) {
        delete d.bridge;
        texto += " El bridge quedó sin puertos y se quitó.";
        // Lo que entraba por el bridge ahora entra por el puerto que quedó.
        Escenarios.renombrarReferencias(S.topologia, d.id, { bridge: f.id });
      }
    }
    reconstruirEstado(); renderTodo();
    registrar("bridge", texto);
    avisar(texto);
  }

  /* ---------------- VLAN en un switch ----------------
   * Cada puerto es de acceso (una VLAN, sin etiqueta) o troncal (varias VLAN con la etiqueta 802.1Q; la nativa
   * va sin etiqueta). Sin configurar, es de acceso en la VLAN 1. Un valor inválido se marca en el campo con su
   * motivo y no se aplica. No hay VLAN en un hub ni en una OLT. */
  function esSwitchVlan(d) {
    return !!d && d.tipo === "switch-l2" && d.modelo !== "hub" && d.modelo !== "olt";
  }

  function nombreDeVlan(id) {
    var v = ((S.topologia && S.topologia.vlanes) || []).filter(function (x) { return x && x.id === id; })[0];
    return v && v.nombre ? v.nombre : null;
  }

  function textoVlan(id) {
    var n = nombreDeVlan(id);
    return "VLAN " + id + (n ? " (" + n + ")" : "");
  }

  // Cómo se nombra un puerto de switch en la lista: nada si está como viene de fábrica (acceso, VLAN 1).
  function resumenVlanPuerto(f) {
    var v = f.vlan;
    if (v && v.modo === "troncal") {
      return "troncal " + (Array.isArray(v.permitidas) ? Escenarios.textoVlanes(v.permitidas) || "sin ninguna VLAN" : "con todas las VLAN") + ", nativa " + (v.nativa || 1);
    }
    var id = v && v.modo === "acceso" ? v.id : 1;
    return id === 1 ? "" : "acceso, " + textoVlan(id);
  }

  function seccionVlan(c, d) {
    var caja = el("div", "bridge");
    caja.setAttribute("data-foco", "vlan");
    caja.appendChild(el("h3", "", "VLAN"));
    caja.appendChild(el("p", "tenue", "Cada puerto es de <b>acceso</b> (una VLAN, sin etiqueta) o <b>troncal</b> (<i>trunk</i>: varias VLAN con la etiqueta " +
      "802.1Q; la nativa va sin etiqueta). Sin configurar, todos están en la VLAN 1. Dos VLAN distintas no se ven sin un router. " +
      "Los nombres valen para toda la red."));
    var nombres = (S.topologia.vlanes || []).slice().sort(function (a, b) { return a.id - b.id; });
    var largoMax = Escenarios.FORMATO.LARGO_NOMBRE_VLAN;
    nombres.forEach(function (v) {
      var fila = el("div", "filaif vlannombre", "<span class='datos'><b>VLAN " + v.id + "</b></span>");
      var inNom = document.createElement("input");
      inNom.type = "text"; inNom.value = v.nombre || ""; inNom.className = "nombrevlan"; inNom.maxLength = largoMax;
      inNom.setAttribute("autocomplete", "off"); inNom.setAttribute("aria-label", "Nombre de la VLAN " + v.id);
      vincularCampoTexto(inNom, function (txt) { v.nombre = txt.trim(); renderLienzo(); },
        function (txt) { return txt.trim().length >= 1 && txt.trim().length <= largoMax; });
      fila.appendChild(inNom);
      var bQ = boton("Quitar");
      bQ.setAttribute("aria-label", "Quitar el nombre de la VLAN " + v.id);
      bQ.addEventListener("click", function () {
        empujarHistorial();
        S.topologia.vlanes = S.topologia.vlanes.filter(function (x) { return x !== v; });
        if (!S.topologia.vlanes.length) { delete S.topologia.vlanes; }
        renderTodo();
        registrar("VLAN", "Se quitó el nombre de la VLAN " + v.id + ".");
      });
      fila.appendChild(bQ);
      caja.appendChild(fila);
    });
    var form = el("div", "nuevavlan");
    var inId = document.createElement("input"); inId.type = "text"; inId.placeholder = "p. ej. 10…"; inId.setAttribute("aria-label", "Número de la VLAN a nombrar");
    inId.setAttribute("autocomplete", "off");
    var inNombre = document.createElement("input"); inNombre.type = "text"; inNombre.placeholder = "p. ej. Ventas…"; inNombre.maxLength = largoMax;
    inNombre.setAttribute("aria-label", "Nombre de la VLAN"); inNombre.setAttribute("autocomplete", "off");
    var bA = boton("Nombrar");
    bA.addEventListener("click", function () {
      var n = Escenarios.leerVlan(inId.value);
      if (n.error) { avisar(n.error); return; }
      var nom = inNombre.value.trim();
      if (!nom) { avisar("Escribí el nombre de la VLAN " + n.valor + "."); return; }
      if ((S.topologia.vlanes || []).some(function (x) { return x.id === n.valor; })) { avisar("La VLAN " + n.valor + " ya tiene nombre: cambialo en su fila."); return; }
      empujarHistorial();
      S.topologia.vlanes = (S.topologia.vlanes || []).concat([{ id: n.valor, nombre: nom.slice(0, largoMax) }]);
      renderTodo();
      registrar("VLAN", "La VLAN " + n.valor + " se llama " + nom.slice(0, largoMax) + ".");
    });
    [inId, inNombre, bA].forEach(function (x) { form.appendChild(x); });
    caja.appendChild(form);
    c.appendChild(caja);
  }

  // El modo y la VLAN de un puerto de switch, en la fila del puerto.
  function controlesVlan(fila, d, f, refrescarResumen) {
    var troncal = !!f.vlan && f.vlan.modo === "troncal";
    var selModo = document.createElement("select");
    selModo.innerHTML = "<option value='acceso'>acceso</option><option value='troncal'>troncal</option>";
    selModo.value = troncal ? "troncal" : "acceso";
    selModo.setAttribute("aria-label", "Modo de VLAN del puerto " + f.id);
    selModo.title = "Acceso: una sola VLAN, sin etiqueta. Troncal (trunk): varias VLAN con la etiqueta 802.1Q; la nativa va sin etiqueta.";
    selModo.addEventListener("change", function () {
      empujarHistorial();
      if (selModo.value === "troncal") { f.vlan = { modo: "troncal" }; } else { delete f.vlan; }
      reconstruirEstado(); renderTodo();
      registrar("VLAN", (d.nombre || d.id) + ":" + f.id + (selModo.value === "troncal" ? " es troncal (lleva todas las VLAN, nativa 1)." : " vuelve a ser de acceso en la VLAN 1."));
    });
    fila.appendChild(selModo);
    var motivos = [];
    function campo(valor, placeholder, aria, ancho, analizar, aplicar) {
      var motivo = el("span", "motivo");
      motivo.id = idCampo("motivo"); motivo.hidden = true;
      motivos.push(motivo);
      var inp = document.createElement("input");
      inp.type = "text"; inp.value = valor; inp.placeholder = placeholder; inp.className = ancho;
      inp.setAttribute("autocomplete", "off"); inp.setAttribute("aria-label", aria + " " + f.id);
      inp.setAttribute("aria-describedby", motivo.id);
      vincularCampoTexto(inp, function (v) { aplicar(analizar(v)); reconstruirEstado(); renderLienzo(); refrescarResumen(); },
        function (v) {
          var r = analizar(v);
          motivo.textContent = r.error ? aria + " " + f.id + ": " + r.error.charAt(0).toLowerCase() + r.error.slice(1) : "";
          motivo.hidden = !r.error;
          return !r.error;
        });
      fila.appendChild(inp);
    }
    if (troncal) {
      campo(Escenarios.textoVlanes(f.vlan.permitidas), Array.isArray(f.vlan.permitidas) && !f.vlan.permitidas.length ? "ninguna" : "todas", "VLAN permitidas del puerto", "vlanes", Escenarios.leerVlanes,
        function (r) { if (r.lista) { f.vlan.permitidas = r.lista; } else { delete f.vlan.permitidas; } });
      campo(f.vlan.nativa ? String(f.vlan.nativa) : "", "nativa 1", "VLAN nativa del puerto", "vlan", function (v) {
        return v.trim() === "" ? { valor: null } : Escenarios.leerVlan(v);
      }, function (r) { if (r.valor) { f.vlan.nativa = r.valor; } else { delete f.vlan.nativa; } });
    } else {
      var id = f.vlan && f.vlan.modo === "acceso" ? f.vlan.id : 1;
      campo(String(id), "VLAN", "VLAN del puerto", "vlan", Escenarios.leerVlan,
        function (r) { if (r.valor === 1) { delete f.vlan; } else { f.vlan = { modo: "acceso", id: r.valor }; } });
    }
    motivos.forEach(function (m) { fila.appendChild(m); });
  }

  /* ---------------- Subinterfaces de un router (router-on-a-stick) ----------------
   * Un puerto ruteado puede llevar una subinterfaz por VLAN ("g0/0.10"): recibe lo que llega con la etiqueta 802.1Q de
   * esa VLAN y tiene su propia IP, que es la puerta de enlace de la VLAN. Si el puerto tiene IP, es la de la VLAN
   * nativa. No hay en un puerto del bridge, en uno inalámbrico ni en una ONT. */
  function admiteSubinterfaces(d, f) {
    return !!d && d.tipo === "router" && d.modelo !== "ont" && !!f && !enElBridge(d, f) && f.medio !== "wireless";
  }

  // Las subinterfaces de un puerto se van con él (lo meten en el bridge, lo hacen inalámbrico o lo quitan): también las
  // reglas de filtrado que entraban por ellas. Devuelve cuántas se descartaron.
  function descartarSubinterfaces(d, f) {
    var subs = Array.isArray(f.subinterfaces) ? f.subinterfaces : [];
    subs.forEach(function (s) {
      var cambio = {};
      cambio[f.id + "." + s.vlan] = null;
      Escenarios.renombrarReferencias(S.topologia, d.id, cambio);
    });
    delete f.subinterfaces;
    return subs.length;
  }

  function opcionesMascara(sel, prefijo) {
    for (var p = 8; p <= 30; p++) {
      var op = document.createElement("option");
      op.value = String(p);
      op.textContent = "/" + p + " — " + Red.prefijoAMascara(p);
      sel.appendChild(op);
    }
    sel.value = String(prefijo);
  }

  function bloqueSubinterfaces(d, f) {
    var subs = Array.isArray(f.subinterfaces) ? f.subinterfaces : [];
    var clave = d.id + ":" + f.id;
    S.subifAbiertas = S.subifAbiertas || {};
    var det = document.createElement("details");
    det.className = "subifs";
    det.open = subs.length > 0 || !!S.subifAbiertas[clave];
    det.addEventListener("toggle", function () { S.subifAbiertas[clave] = det.open; });
    var sum = document.createElement("summary");
    sum.textContent = "Subinterfaces de " + f.id + (subs.length ? " (" + subs.length + ")" : "");
    sum.title = "Una subinterfaz por VLAN en este puerto, que tiene que ir a un troncal: el router enruta entre VLAN por un solo cable.";
    det.appendChild(sum);
    subs.slice().sort(function (a, b) { return a.vlan - b.vlan; }).forEach(function (s) {
      var id = f.id + "." + s.vlan;
      var fila = el("div", "filaif", "<span class='datos'><b>" + escapar(id) + "</b> · " + escapar(textoVlan(s.vlan)) + "</span>");
      var inIp = document.createElement("input");
      inIp.type = "text"; inIp.value = s.ip || ""; inIp.placeholder = "IP…"; inIp.className = "ipsubif";
      inIp.setAttribute("aria-label", "IP de la subinterfaz " + id);
      inIp.setAttribute("data-guia", "subif-" + id);
      campoDireccion(inIp, "subif-" + id);
      vincularCampoTexto(inIp, function (v) {
        s.ip = v.trim() === "" ? null : v.trim();
        reconstruirEstado(); renderLienzo(); refrescarCalculo();
      }, function (v) { return v.trim() === "" || Red.esIpValida(v.trim()); });
      fila.appendChild(inIp);
      var selM = document.createElement("select");
      opcionesMascara(selM, s.prefijo);
      selM.setAttribute("aria-label", "Máscara de la subinterfaz " + id);
      selM.addEventListener("change", function () {
        empujarHistorial(); s.prefijo = parseInt(selM.value, 10);
        reconstruirEstado(); renderTodo();
      });
      fila.appendChild(selM);
      var bQ = boton("Quitar");
      bQ.setAttribute("aria-label", "Quitar la subinterfaz " + id);
      bQ.addEventListener("click", function () {
        empujarHistorial();
        f.subinterfaces = f.subinterfaces.filter(function (x) { return x !== s; });
        if (!f.subinterfaces.length) { delete f.subinterfaces; }
        var cambio = {}; cambio[id] = null;
        Escenarios.renombrarReferencias(S.topologia, d.id, cambio);
        reconstruirEstado(); renderTodo();
        registrar("VLAN", "Se quitó la subinterfaz " + id + " de " + (d.nombre || d.id) + ".");
      });
      fila.appendChild(bQ);
      det.appendChild(fila);
    });
    var form = el("div", "nuevasubif");
    var inVlan = document.createElement("input"); inVlan.type = "text"; inVlan.placeholder = "VLAN…"; inVlan.setAttribute("autocomplete", "off");
    inVlan.setAttribute("aria-label", "VLAN de la nueva subinterfaz de " + f.id);
    inVlan.setAttribute("data-guia", "subif-nueva-" + f.id);
    var inIpN = document.createElement("input"); inIpN.type = "text"; inIpN.placeholder = "IP…";
    inIpN.setAttribute("aria-label", "IP de la nueva subinterfaz de " + f.id);
    campoDireccion(inIpN, "subif-nueva-" + f.id);
    var selMN = document.createElement("select");
    opcionesMascara(selMN, 24);
    selMN.setAttribute("aria-label", "Máscara de la nueva subinterfaz de " + f.id);
    var bA = boton("Agregar subinterfaz");
    bA.setAttribute("aria-label", "Agregar una subinterfaz a " + f.id);
    bA.addEventListener("click", function () {
      var n = Escenarios.leerVlan(inVlan.value);
      if (n.error) { avisar(n.error); return; }
      var ipN = inIpN.value.trim();
      if (ipN !== "" && !Red.esIpValida(ipN)) { avisar("«" + ipN + "» no es una IP (cuatro números de 0 a 255 separados por puntos)."); return; }
      if ((f.subinterfaces || []).some(function (x) { return x.vlan === n.valor; })) { avisar(f.id + " ya tiene una subinterfaz de la VLAN " + n.valor + "."); return; }
      if ((d.interfaces || []).some(function (x) { return x.id === f.id + "." + n.valor; })) { avisar("El router ya tiene un puerto llamado " + f.id + "." + n.valor + "."); return; }
      empujarHistorial();
      f.subinterfaces = (f.subinterfaces || []).concat([{ vlan: n.valor, ip: ipN === "" ? null : ipN, prefijo: parseInt(selMN.value, 10) }]);
      S.subifAbiertas[clave] = true;
      reconstruirEstado(); renderTodo();
      registrar("VLAN", "Subinterfaz " + f.id + "." + n.valor + " en " + (d.nombre || d.id) + (ipN ? " con la IP " + ipN + "/" + selMN.value : "") + ".");
    });
    [inVlan, inIpN, selMN, bA].forEach(function (x) { form.appendChild(x); });
    det.appendChild(form);
    return det;
  }

  // Un selector con su rótulo, en la fila de un puerto.
  function selectorDePuerto(fila, rotulo, tipo, f, opciones, valor, alElegir) {
    var sel = document.createElement("select");
    sel.innerHTML = opciones.map(function (o) { return "<option value='" + o[0] + "'>" + escapar(o[1]) + "</option>"; }).join("");
    sel.value = valor;
    sel.className = "velocidad";
    sel.setAttribute("aria-label", rotulo + " del puerto " + f.id);
    sel.setAttribute("data-guia", tipo + "-" + f.id);
    sel.addEventListener("change", function () { alElegir(sel.value); });
    var lab = el("label", "enlinea velocidad");
    lab.appendChild(document.createTextNode(rotulo));
    lab.appendChild(sel);
    fila.appendChild(lab);
  }

  // Lo que lleva un puerto de cobre, de fibra o de Wi-Fi: su tecnología, módulo o estándar, y en el cobre un
  // tope menor. Un hub o un puerto GPON no tienen nada que elegir.
  function controlesVelocidad(fila, d, f) {
    if (!Motor.puedeElegirCapacidad(d, f)) { return; }
    var medio = f.medio, capacidad = Motor.maximoPuerto(d, f), fabrica = Motor.capacidadDeFabrica(d, f);
    var rotulo = ROTULO_CAPACIDAD[medio];
    var partes = function (mbps) { return NOMBRES_CAPACIDAD[medio][mbps] + ", " + textoMbps(mbps); };
    var opciones = [["", "De fábrica (" + partes(fabrica) + ")"]].concat(Motor.CAPACIDADES[medio].filter(function (n) { return n !== fabrica; }).map(function (n) { return [String(n), textoCapacidad(medio, n)]; }));
    selectorDePuerto(fila, rotulo, "cap", f, opciones, f.maxMbps !== undefined && Motor.CAPACIDADES[medio].indexOf(f.maxMbps) >= 0 && f.maxMbps !== fabrica ? String(f.maxMbps) : "", function (valor) {
      empujarHistorial();
      if (valor) { f.maxMbps = Number(valor); } else { delete f.maxMbps; }
      reconstruirEstado(); renderTodo();
      registrar("velocidad", rotulo + " del puerto " + f.id + " de " + (d.nombre || d.id) + ": " + (f.maxMbps ? textoCapacidad(medio, f.maxMbps) : "la de fábrica") + ".");
    });
    if (!Motor.puedeElegir(d, f)) { return; }
    var topes = Motor.TOPES.filter(function (n) { return n < capacidad; }).reverse();
    var anuncia = Motor.velocidadPuerto(d, f);
    selectorDePuerto(fila, "Velocidad", "vel", f, [["", "Automática (hasta " + textoMbps(capacidad) + ")"]].concat(topes.map(function (n) { return [String(n), "Hasta " + textoMbps(n)]; })),
      anuncia < capacidad ? String(anuncia) : "", function (valor) {
        empujarHistorial();
        if (valor) { f.velocidadMbps = Number(valor); } else { delete f.velocidadMbps; }
        reconstruirEstado(); renderTodo();
        registrar("velocidad", "Puerto " + f.id + " de " + (d.nombre || d.id) + ": velocidad " + (valor ? "hasta " + textoMbps(Number(valor)) + "." : "automática."));
      });
  }

  function panelInterfaces(c, d) {
    if (d.tipo === "router") { seccionBridge(c, d); }
    if (esSwitchVlan(d)) { seccionVlan(c, d); }
    (d.interfaces || []).forEach(function (f) {
      var fila = el("div", "filaif");
      var enl = enlaceEnPuerto(d.id, f.id);
      // Con el puerto de destino: en el celular no hay cartel al pasar por encima.
      var vecinos = vecinosDePuerto(d, f);
      function htmlDatos() {
        var resumenVlan = esSwitchVlan(d) ? resumenVlanPuerto(f) : "";
        var fija = Motor.puedeElegirCapacidad(d, f) ? null : Motor.maximoPuerto(d, f);
        return "<b>" + escapar(f.id) + "</b> · " + escapar(palabraCable(f.medio)) + (fija ? " · Velocidad: " + textoMbps(fija) : "") +
          "<br>" + (f.ip ? escapar(f.ip + "/" + f.prefijo) + " · " : "") + (vecinos.length ? escapar(textoVecinos(vecinos)) : "sin cable") +
          (resumenVlan ? " · " + escapar(resumenVlan) : "") +
          (estadoPuerto(d, f) === "cortado" ? " · <b>cortado</b>" : "");
      }
      var spanDatos = el("span", "datos", htmlDatos());
      fila.appendChild(spanDatos);
      if (f.medio === "wireless") {
        // Modo de radio (Parche 1): ap sostiene la celda, cliente se asocia a
        // un ap, bridge une dos puntos.
        var selR = document.createElement("select");
        selR.innerHTML = "<option value='ap'>ap</option><option value='cliente'>cliente</option><option value='bridge'>bridge</option>";
        selR.value = f.modoRadio || ((d.tipo === "ap" || d.tipo === "router") ? "ap" : "cliente");
        selR.addEventListener("change", function () {
          empujarHistorial(); f.modoRadio = selR.value;
          reconstruirEstado(); renderTodo();
          registrar("radio", "Interfaz " + d.id + ":" + f.id + " en modo " + selR.value + ".");
        });
        var labR = etiqueta("Modo de radio de " + f.id, selR);
        labR.className = "oculto-visual";
        fila.appendChild(labR);
        selR.setAttribute("data-guia", "radio-" + f.id);
        fila.appendChild(selR);
      }
      var labH = el("label", "enlinea");
      var sw = document.createElement("input");
      sw.type = "checkbox"; sw.checked = !!f.habilitada;
      sw.setAttribute("data-guia", "hab-" + f.id);
      sw.addEventListener("change", function () {
        empujarHistorial(); f.habilitada = sw.checked;
        reconstruirEstado(); renderTodo();
        registrar("D01", "Interfaz " + d.id + ":" + f.id + (sw.checked ? " habilitada." : " deshabilitada a propósito."));
      });
      labH.appendChild(sw);
      labH.appendChild(document.createTextNode("habilitada"));
      labH.setAttribute("title", "Deshabilitarla produce D01");
      fila.appendChild(labH);
      if (esSwitchVlan(d)) { controlesVlan(fila, d, f, function () { spanDatos.innerHTML = htmlDatos(); }); }
      if (d.tipo === "router") {
        // NAT de salida: lo que sale por este puerto con IP privada se va
        // con la IP de este puerto. En un puerto del bridge no se aplica.
        var labN = el("label", "enlinea");
        if (enElBridge(d, f)) { labN.style.display = "none"; }
        var cbNat = document.createElement("input");
        cbNat.type = "checkbox"; cbNat.checked = !!f.nat;
        cbNat.setAttribute("data-guia", "nat-" + f.id);
        cbNat.addEventListener("change", function () {
          empujarHistorial();
          if (cbNat.checked) { f.nat = true; } else { delete f.nat; }
          reconstruirEstado(); renderTodo();
          registrar("NAT", "NAT " + (cbNat.checked ? "activado" : "desactivado") + " en " + (d.nombre || d.id) + ":" + f.id + ".");
        });
        labN.appendChild(cbNat);
        labN.appendChild(document.createTextNode("NAT"));
        labN.setAttribute("title", "NAT al salir por este puerto: el router cambia la IP privada de origen por la IP de este puerto, " +
          "y a la respuesta la traduce de vuelta. Se activa en el puerto que va a internet; sin NAT, la respuesta de internet no vuelve (D28).");
        fila.appendChild(labN);
        var labB = el("label", "enlinea");
        var cbB = document.createElement("input");
        cbB.type = "checkbox"; cbB.checked = !!f.enBridge;
        cbB.setAttribute("data-foco", "bridge-" + f.id);
        cbB.addEventListener("change", function () { alternarBridge(d, f, cbB.checked); });
        labB.appendChild(cbB);
        labB.appendChild(document.createTextNode("en el bridge"));
        labB.setAttribute("title", "Los puertos del bridge conmutan entre sí como un switch y comparten la IP del bridge.");
        fila.appendChild(labB);
      }
      controlesPuerto(fila, d, f, enl);
      controlesVelocidad(fila, d, f);
      c.appendChild(fila);
      if (admiteSubinterfaces(d, f)) { c.appendChild(bloqueSubinterfaces(d, f)); }
    });
    var pie = editarPuertos(c, d);
    if (pie) { c.appendChild(pie); }
  }

  // Puertos en escucha del servidor: los del catálogo con casillas y los
  // propios en una lista.
  function panelServicios(c, d) {
    d.servicios = d.servicios || {};
    var lista = d.servicios.escuchando || [];
    function escucha(prot, puerto) { return lista.some(function (x) { return x.protocolo === prot && Number(x.puerto) === puerto; }); }
    function guardar(texto) { d.servicios.escuchando = lista; reconstruirEstado(); registrar("servicios", texto); renderPropiedades(); }
    c.appendChild(el("p", "tenue", "Un servicio es un programa que escucha en un puerto. El cliente se conecta a IP:puerto."));
    var catalogo = (Motor.SERVICIOS_CONOCIDOS || []).filter(function (x) { return x.id !== "dns"; });
    catalogo.forEach(function (x) {
      var lab = el("label", "enlinea");
      var cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = escucha(x.protocolo, x.puerto);
      cb.addEventListener("change", function () {
        empujarHistorial();
        if (cb.checked) { lista.push({ protocolo: x.protocolo, puerto: x.puerto, nombre: x.nombre }); }
        else { lista = lista.filter(function (y) { return !(y.protocolo === x.protocolo && Number(y.puerto) === x.puerto); }); }
        guardar(x.nombre + (cb.checked ? " activado" : " desactivado") + " en " + (d.nombre || d.id) + ".");
      });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(x.nombre + " (" + x.protocolo.toUpperCase() + " " + x.puerto + ")"));
      lab.style.display = "block";
      c.appendChild(lab);
    });
    c.appendChild(el("p", "", "DNS (UDP 53): " + (d.servicios.dns ? "<b>activo</b>, con la zona " + escapar(d.servicios.dns.zona || "—") + "." : "no da DNS (se activa en la pestaña DNS).")));
    var propios = lista.filter(function (x) { return !catalogo.some(function (k) { return k.protocolo === x.protocolo && k.puerto === Number(x.puerto); }); });
    c.appendChild(el("h3", "", "Otros servicios"));
    if (!propios.length) { c.appendChild(el("p", "tenue", "Ninguno. Por ejemplo, una intranet en TCP 8080.")); }
    propios.forEach(function (x) {
      var fila = el("div", "filaif", "<span class='datos'>" + escapar(x.nombre || "Servicio") + " · " + escapar(x.protocolo.toUpperCase() + " " + x.puerto) + "</span>");
      var bQ = boton("Quitar");
      bQ.addEventListener("click", function () {
        empujarHistorial();
        lista = lista.filter(function (y) { return y !== x; });
        guardar("Se quitó " + (x.nombre || "un servicio") + " de " + (d.nombre || d.id) + ".");
      });
      fila.appendChild(bQ);
      c.appendChild(fila);
    });
    var form = el("div", "nuevoservicio");
    var inNom = document.createElement("input"); inNom.type = "text"; inNom.placeholder = "p. ej. Intranet…"; inNom.setAttribute("aria-label", "Nombre del servicio");
    var selP = document.createElement("select"); selP.innerHTML = "<option value='tcp'>TCP</option><option value='udp'>UDP</option>"; selP.setAttribute("aria-label", "Protocolo");
    var inPu = document.createElement("input"); inPu.type = "number"; inPu.min = "1"; inPu.max = "65535"; inPu.placeholder = "p. ej. 8080…"; inPu.setAttribute("aria-label", "Puerto");
    var bA = boton("Agregar");
    bA.addEventListener("click", function () {
      var n = Number(inPu.value);
      if (!(n >= 1 && n <= 65535) || Math.floor(n) !== n) { avisar("El puerto va de 1 a 65535."); return; }
      if (escucha(selP.value, n) || (selP.value === "udp" && n === 53 && d.servicios.dns)) { avisar("Ese puerto ya lo atiende otro servicio."); return; }
      empujarHistorial();
      lista.push({ protocolo: selP.value, puerto: n, nombre: inNom.value.trim() || (selP.value.toUpperCase() + " " + n) });
      guardar("Se agregó " + selP.value.toUpperCase() + " " + n + " en " + (d.nombre || d.id) + ".");
    });
    [inNom, selP, inPu, bA].forEach(function (x) { form.appendChild(x); });
    c.appendChild(form);
  }

  // La zona y los registros del servidor DNS, editables. Cada registro
  // muestra a su lado el error que le encuentra la validación.
  function panelDnsServidor(c, d) {
    var dns = d.servicios && d.servicios.dns;
    if (!dns) {
      var bActivar = boton("Activar el servicio DNS");
      bActivar.addEventListener("click", function () {
        empujarHistorial();
        d.servicios = d.servicios || {};
        d.servicios.dns = { zona: "red.local", recursivo: true, registros: [] };
        reconstruirEstado(); renderPropiedades();
      });
      c.appendChild(el("p", "", "Este servidor no da el servicio de DNS."));
      c.appendChild(bActivar);
      return;
    }
    function guardar(texto) {
      reconstruirEstado();
      if (texto) { registrar("DNS", texto); }
    }
    campoTexto(c, "Zona (el dominio del que es autoritativo)", dns.zona || "", function (v) {
      dns.zona = v.trim().toLowerCase(); guardar();
    }, function (v) { return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(v.trim()); });
    var labRec = el("label", "enlinea");
    var cbRec = document.createElement("input");
    cbRec.type = "checkbox"; cbRec.checked = dns.recursivo !== false;
    cbRec.addEventListener("change", function () {
      empujarHistorial(); dns.recursivo = cbRec.checked;
      guardar((d.nombre || d.id) + (cbRec.checked ? " resuelve" : " ya no resuelve") + " nombres de afuera.");
    });
    labRec.appendChild(cbRec);
    labRec.appendChild(document.createTextNode("Resolver nombres de afuera (recursivo)"));
    labRec.setAttribute("title", "Si no conoce un nombre, le pregunta a la raíz, al TLD y al autoritativo, y guarda la respuesta en su caché.");
    c.appendChild(labRec);

    var errores = {};
    try {
      (Escenarios.validarTopologia(S.topologia).errores || []).forEach(function (e) {
        var m = /servicios\.dns\.registros\[(\d+)\]/.exec(e.campo || "");
        if (m && (e.campo || "").indexOf("dispositivos." + d.id + ".") === 0) { (errores[m[1]] = errores[m[1]] || []).push(e.mensaje); }
      });
    } catch (e) { /* sin validación: se edita igual */ }

    var lista = el("div", "registrosdns");
    var zona = dns.zona || "red.local";
    (dns.registros || []).forEach(function (x, k) {
      var fila = el("div", "fila");
      var inNombre = document.createElement("input");
      inNombre.type = "text"; inNombre.value = x.nombre || ""; inNombre.placeholder = "p. ej. www." + zona + "…"; inNombre.className = "nombre";
      inNombre.setAttribute("aria-label", "Nombre del registro " + (k + 1));
      var selTipo = document.createElement("select");
      (Motor.TIPOS_REGISTRO || ["A", "CNAME", "MX", "NS", "PTR"]).forEach(function (t) {
        var op = document.createElement("option"); op.value = t; op.textContent = t; selTipo.appendChild(op);
      });
      selTipo.value = x.tipo || "A";
      selTipo.setAttribute("aria-label", "Tipo del registro " + (k + 1));
      var inValor = document.createElement("input");
      inValor.type = "text"; inValor.value = x.valor || "";
      inValor.placeholder = x.tipo === "A" || !x.tipo ? "p. ej. 192.168.1.10…" : "p. ej. otro." + zona + "…";
      inValor.setAttribute("aria-label", "Valor del registro " + (k + 1));
      var inPrio = document.createElement("input");
      inPrio.type = "number"; inPrio.min = "0"; inPrio.className = "prio"; inPrio.value = x.prioridad !== undefined && x.prioridad !== null ? x.prioridad : "";
      inPrio.placeholder = "10…"; inPrio.hidden = x.tipo !== "MX";
      inPrio.setAttribute("aria-label", "Prioridad del MX " + (k + 1));
      function cambiar() {
        empujarHistorial();
        x.nombre = inNombre.value.trim().toLowerCase().replace(/\.$/, "");
        x.tipo = selTipo.value;
        x.valor = inValor.value.trim().toLowerCase().replace(/\.$/, "");
        if (x.tipo === "MX") { x.prioridad = inPrio.value === "" ? 10 : Number(inPrio.value); } else { delete x.prioridad; }
        guardar();
      }
      [inNombre, inValor, inPrio].forEach(function (inp) { inp.addEventListener("change", function () { cambiar(); renderPropiedades(); }); });
      selTipo.addEventListener("change", function () { cambiar(); renderPropiedades(); });
      var bQuitar = boton("Quitar");
      bQuitar.setAttribute("aria-label", "Quitar el registro " + (k + 1));
      bQuitar.addEventListener("click", function () {
        empujarHistorial();
        dns.registros.splice(k, 1);
        guardar("Se quitó un registro DNS de " + (d.nombre || d.id) + ".");
        renderPropiedades();
      });
      var celdaValor = el("span", "valor");
      celdaValor.appendChild(inPrio); celdaValor.appendChild(inValor);
      fila.appendChild(inNombre); fila.appendChild(selTipo); fila.appendChild(celdaValor); fila.appendChild(bQuitar);
      lista.appendChild(fila);
      if (errores[k]) {
        inNombre.classList.add("invalido"); inValor.classList.add("invalido");
        lista.appendChild(el("div", "errreg", escapar(errores[k].join(" "))));
      }
    });
    if (!(dns.registros || []).length) {
      lista.appendChild(el("p", "tenue", "Sin registros. Por ejemplo: <code>www." + escapar(zona) + "</code> tipo A con la IP de un equipo."));
    }
    c.appendChild(lista);
    var bAgregar = boton("Agregar registro");
    bAgregar.addEventListener("click", function () {
      empujarHistorial();
      dns.registros = dns.registros || [];
      dns.registros.push({ nombre: "", tipo: "A", valor: "" });
      guardar();
      renderPropiedades();
      var nombres = S.prop ? S.prop.querySelectorAll(".registrosdns .fila input.nombre") : [];
      if (nombres.length) { try { nombres[nombres.length - 1].focus(); } catch (e) { /* sin foco */ } }
    });
    c.appendChild(bAgregar);
    c.appendChild(el("p", "tenue", "A: nombre → IP · CNAME: alias de otro nombre · MX: servidor de correo del dominio · NS: servidor DNS del dominio."));
  }

  function panelRutas(c, d) {
    if (d.tipo !== "router") { c.appendChild(el("p", "", "Sólo los routers tienen tabla de rutas.")); return; }
    var tabla = el("div", "");
    (d.rutas || []).forEach(function (r, i) {
      var fila = el("div", "filaif", "<span>" + escapar(r.destino + "/" + r.prefijo) + " vía " + escapar(r.siguienteSalto || "directa") + "</span>");
      var b = boton("Quitar");
      b.addEventListener("click", function () { empujarHistorial(); d.rutas.splice(i, 1); reconstruirEstado(); renderPropiedades(); });
      fila.appendChild(b);
      tabla.appendChild(fila);
    });
    c.appendChild(tabla);
    var bDef = boton("Agregar ruta por defecto 0.0.0.0/0");
    bDef.addEventListener("click", function () {
      empujarHistorial();
      d.rutas.push({ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "" });
      reconstruirEstado(); renderPropiedades();
    });
    bDef.setAttribute("data-guia", "ruta-defecto");
    c.appendChild(bDef);
    var bUna = boton("Agregar ruta");
    bUna.setAttribute("data-guia", "ruta-nueva");
    bUna.addEventListener("click", function () {
      empujarHistorial();
      d.rutas.push({ destino: "10.0.0.0", prefijo: 24, siguienteSalto: "" });
      reconstruirEstado(); renderPropiedades();
    });
    c.appendChild(bUna);
    (d.rutas || []).forEach(function (r, i) {
      campoTexto(c, "Destino", r.destino, function (v) { r.destino = v.trim(); reconstruirEstado(); }, function (v) { return Red.esIpValida(v.trim()); }, true);
      campoTexto(c, "Prefijo (0–32)", String(r.prefijo), function (v) {
        var n = parseInt(v, 10);
        if (!isNaN(n)) { r.prefijo = n; reconstruirEstado(); }
      });
      campoTexto(c, "Siguiente salto", r.siguienteSalto || "", function (v) {
        r.siguienteSalto = v.trim() === "" ? null : v.trim(); reconstruirEstado();
      }, function (v) { return v.trim() === "" || Red.esIpValida(v.trim()); }, true).setAttribute("data-guia", "salto-" + i);
    });
  }

  function esCidr(texto) {
    var m = /^(.+)\/(\d{1,2})$/.exec(String(texto || "").trim());
    return !!m && Red.esIpValida(m[1]) && parseInt(m[2], 10) <= 32;
  }

  // Reglas de filtrado del router: una lista en orden; gana la primera que
  // coincide y lo que no coincide con ninguna pasa.
  function panelFiltrado(c, d) {
    if (!Array.isArray(d.reglas)) { d.reglas = []; }
    c.appendChild(el("p", "",
      "<span style='font-size:13px'>" + (Motor.esFirewall(d)
        ? "El firewall revisa contra estas reglas los paquetes que reenvía, en orden: gana la primera que coincide. " +
          "Además <b>recuerda las conversaciones</b>: la respuesta de un paquete que dejó pasar vuelve sin revisarse. "
        : "El router revisa cada paquete que reenvía contra estas reglas, en orden: gana la primera que coincide. " +
          "No recuerda conversaciones: una regla puede frenar también la respuesta. ") +
      "Una regla mira el origen y el destino (redes como 10.45.7.0/26; 0.0.0.0/0 es cualquiera) y, si se los indicás, el protocolo, " +
      "el puerto de destino y por qué puerto entra el paquete. Lo que no coincide con ninguna lo decide la política por defecto.</span>"));
    if (d.reglas.length === 0) {
      c.appendChild(el("p", "", "Sin reglas: " + (Motor.esFirewall(d) ? "el firewall" : "el router") + " deja pasar todo lo que sabe enrutar."));
    }
    d.reglas.forEach(function (r, i) {
      var completa = esCidr(r.origen) && esCidr(r.destino);
      var texto = (i + 1) + ". " + (r.accion === "permitir" ? "Permitir" : "Bloquear") + " " +
        (r.protocolo ? r.protocolo.toUpperCase() + (r.puerto ? " " + r.puerto : "") + " " : "") +
        (r.origen || "?") + " → " + (r.destino || "?") + (r.entrada ? " (entra por " + r.entrada + ")" : "") +
        (completa ? "" : " (incompleta: no se aplica)");
      var fila = el("div", "filaif", "<span class='datos'>" + escapar(texto) + "</span>");
      if (i > 0) {
        var bSubir = boton("Subir");
        bSubir.setAttribute("aria-label", "Subir la regla " + (i + 1));
        bSubir.addEventListener("click", function () {
          empujarHistorial();
          var mov = d.reglas.splice(i, 1)[0];
          d.reglas.splice(i - 1, 0, mov);
          reconstruirEstado(); renderPropiedades();
        });
        fila.appendChild(bSubir);
      }
      var bQuitar = boton("Quitar");
      bQuitar.setAttribute("aria-label", "Quitar la regla " + (i + 1));
      bQuitar.addEventListener("click", function () { empujarHistorial(); d.reglas.splice(i, 1); reconstruirEstado(); renderPropiedades(); });
      fila.appendChild(bQuitar);
      c.appendChild(fila);
      var sel = document.createElement("select");
      [["bloquear", "Bloquear"], ["permitir", "Permitir"]].forEach(function (op) {
        var o = document.createElement("option");
        o.value = op[0]; o.textContent = op[1];
        if ((r.accion || "bloquear") === op[0]) { o.selected = true; }
        sel.appendChild(o);
      });
      sel.addEventListener("change", function () { empujarHistorial(); r.accion = sel.value; reconstruirEstado(); renderPropiedades(); });
      c.appendChild(etiqueta("Regla " + (i + 1) + ": acción", sel));
      c.appendChild(sel);
      campoTexto(c, "Regla " + (i + 1) + ": red de origen", r.origen, function (v) {
        r.origen = v.trim(); reconstruirEstado();
      }, esCidr, true);
      campoTexto(c, "Regla " + (i + 1) + ": red de destino", r.destino, function (v) {
        r.destino = v.trim(); reconstruirEstado();
      }, esCidr, true);
      // Protocolo, puerto de destino y puerto de entrada: opcionales.
      var extra = el("div", "reglaextra");
      var selProt = document.createElement("select");
      [["", "Cualquier protocolo"], ["icmp", "ICMP (ping)"], ["tcp", "TCP"], ["udp", "UDP"]].forEach(function (op) {
        var o = document.createElement("option"); o.value = op[0]; o.textContent = op[1]; selProt.appendChild(o);
      });
      selProt.value = r.protocolo || "";
      selProt.setAttribute("aria-label", "Regla " + (i + 1) + ": protocolo");
      selProt.addEventListener("change", function () {
        empujarHistorial();
        if (selProt.value) { r.protocolo = selProt.value; } else { delete r.protocolo; }
        if (r.protocolo !== "tcp" && r.protocolo !== "udp") { delete r.puerto; }
        reconstruirEstado(); renderPropiedades();
      });
      extra.appendChild(selProt);
      if (r.protocolo === "tcp" || r.protocolo === "udp") {
        var inPuerto = document.createElement("input");
        inPuerto.type = "number"; inPuerto.min = "1"; inPuerto.max = "65535"; inPuerto.placeholder = "puerto…";
        inPuerto.value = r.puerto || "";
        inPuerto.setAttribute("aria-label", "Regla " + (i + 1) + ": puerto de destino");
        inPuerto.addEventListener("change", function () {
          empujarHistorial();
          var n = Number(inPuerto.value);
          if (inPuerto.value === "") { delete r.puerto; } else if (n >= 1 && n <= 65535) { r.puerto = n; } else { avisar("El puerto va de 1 a 65535."); }
          reconstruirEstado(); renderPropiedades();
        });
        extra.appendChild(inPuerto);
      }
      var selEnt = document.createElement("select");
      var oCual = document.createElement("option"); oCual.value = ""; oCual.textContent = "Entra por cualquier puerto"; selEnt.appendChild(oCual);
      (d.interfaces || []).forEach(function (f) {
        if (enElBridge(d, f)) { return; }
        var o = document.createElement("option"); o.value = f.id; o.textContent = "Entra por " + f.id; selEnt.appendChild(o);
      });
      if (d.bridge) {
        var oB = document.createElement("option"); oB.value = "bridge"; oB.textContent = "Entra por el bridge"; selEnt.appendChild(oB);
      }
      selEnt.value = r.entrada || "";
      selEnt.setAttribute("aria-label", "Regla " + (i + 1) + ": puerto por el que entra el paquete");
      selEnt.addEventListener("change", function () {
        empujarHistorial();
        if (selEnt.value) { r.entrada = selEnt.value; } else { delete r.entrada; }
        reconstruirEstado(); renderPropiedades();
      });
      extra.appendChild(selEnt);
      c.appendChild(extra);
    });
    var labPol = el("label", "", "Si ninguna regla coincide");
    var selPol = document.createElement("select");
    selPol.innerHTML = "<option value='permitir'>Permitir (política por defecto)</option><option value='bloquear'>Bloquear (política por defecto)</option>";
    selPol.value = d.politica === "bloquear" ? "bloquear" : "permitir";
    selPol.id = idCampo("politica"); labPol.htmlFor = selPol.id;
    selPol.addEventListener("change", function () {
      empujarHistorial();
      if (selPol.value === "bloquear") { d.politica = "bloquear"; } else { delete d.politica; }
      reconstruirEstado(); renderPropiedades();
      registrar("filtrado", "Política por defecto de " + (d.nombre || d.id) + ": " + selPol.value + ".");
    });
    c.appendChild(labPol);
    c.appendChild(selPol);
    var bAgregar = boton("Agregar regla");
    bAgregar.addEventListener("click", function () {
      empujarHistorial();
      d.reglas.push({ accion: "bloquear", origen: "", destino: "" });
      reconstruirEstado(); renderPropiedades();
    });
    c.appendChild(bAgregar);
  }

  // Las dos caras del NAT (SRE-1021): qué puertos cambian el origen de lo
  // que sale (se marca en Interfaces) y qué puertos públicos se redirigen
  // hacia un equipo de adentro.
  function panelNat(c, d) {
    var lista = Array.isArray(d.redirecciones) ? d.redirecciones : [];
    var conNat = (d.interfaces || []).filter(function (f) { return f.nat; });
    c.appendChild(el("p", "", "<span style='font-size:13px'><b>NAT de origen.</b> Lo que sale a internet por un puerto con NAT " +
      "lleva como origen la IP de ese puerto, y la respuesta se traduce de vuelta. Se marca en la pestaña Interfaces.</span>"));
    c.appendChild(el("p", "", conNat.length
      ? "Hacen NAT: " + conNat.map(function (f) { return escapar(f.id) + (f.ip ? " (" + escapar(f.ip) + ")" : ""); }).join(", ") + "."
      : "Ningún puerto hace NAT: sin eso, las redirecciones no se aplican."));
    c.appendChild(el("p", "", "<span style='font-size:13px'><b>Redirección de puertos (NAT de destino).</b> Lo que llega a la IP de un puerto " +
      "con NAT por un protocolo y un puerto se reenvía a un equipo de adentro, en el puerto que elijas. Así se publica un servidor con IP privada. " +
      "El ping a esa IP lo sigue respondiendo " + (Motor.esFirewall(d) ? "el firewall" : "el router") + ".</span>"));
    if (lista.length === 0) {
      c.appendChild(el("p", "", "Sin redirecciones: lo que llega de afuera a su IP pública lo atiende " + (Motor.esFirewall(d) ? "el firewall" : "el router") + ", que no da servicios."));
    }
    function numero(r, clave, nombre, i) {
      var inp = document.createElement("input");
      inp.type = "number"; inp.min = "1"; inp.max = "65535"; inp.placeholder = "puerto…";
      inp.value = r[clave] || "";
      inp.setAttribute("aria-label", "Redirección " + (i + 1) + ": " + nombre);
      inp.addEventListener("change", function () {
        var n = Number(inp.value);
        if (n >= 1 && n <= 65535 && Math.floor(n) === n) { empujarHistorial(); r[clave] = n; reconstruirEstado(); renderPropiedades(); }
        else { avisar("El puerto va de 1 a 65535."); inp.value = r[clave] || ""; }
      });
      return inp;
    }
    lista.forEach(function (r, i) {
      var completa = (r.protocolo === "tcp" || r.protocolo === "udp") && r.puerto && r.puertoInterno && Red.esIpValida(r.ipInterna || "");
      var texto = (i + 1) + ". " + String(r.protocolo || "?").toUpperCase() + " " + (r.puerto || "?") + " → " + (r.ipInterna || "?") + ":" +
        (r.puertoInterno || "?") + (completa ? "" : " (incompleta: no se aplica)");
      var fila = el("div", "filaif", "<span class='datos'>" + escapar(texto) + "</span>");
      var bQuitar = boton("Quitar");
      bQuitar.setAttribute("aria-label", "Quitar la redirección " + (i + 1));
      bQuitar.addEventListener("click", function () { empujarHistorial(); d.redirecciones.splice(i, 1); reconstruirEstado(); renderPropiedades(); });
      fila.appendChild(bQuitar);
      c.appendChild(fila);
      var extra = el("div", "reglaextra");
      var selProt = document.createElement("select");
      [["tcp", "TCP"], ["udp", "UDP"]].forEach(function (op) {
        var o = document.createElement("option"); o.value = op[0]; o.textContent = op[1]; selProt.appendChild(o);
      });
      selProt.value = r.protocolo === "udp" ? "udp" : "tcp";
      selProt.setAttribute("aria-label", "Redirección " + (i + 1) + ": protocolo");
      selProt.addEventListener("change", function () { empujarHistorial(); r.protocolo = selProt.value; reconstruirEstado(); renderPropiedades(); });
      extra.appendChild(selProt);
      extra.appendChild(numero(r, "puerto", "puerto público", i));
      extra.appendChild(numero(r, "puertoInterno", "puerto interno", i));
      c.appendChild(extra);
      campoTexto(c, "Redirección " + (i + 1) + ": IP interna", r.ipInterna, function (v) {
        r.ipInterna = v.trim(); reconstruirEstado();
      }, function (v) { return Red.esIpValida(String(v).trim()); }, true);
    });
    var bAgregar = boton("Agregar redirección");
    bAgregar.addEventListener("click", function () {
      empujarHistorial();
      if (!Array.isArray(d.redirecciones)) { d.redirecciones = []; }
      d.redirecciones.push({ protocolo: "tcp", puerto: 80, ipInterna: "", puertoInterno: 80 });
      reconstruirEstado(); renderPropiedades();
      registrar("nat", "Redirección nueva en " + (d.nombre || d.id) + ".");
    });
    c.appendChild(bAgregar);
  }

  function panelDhcp(c, d) {
    if (d.tipo !== "router") { c.appendChild(el("p", "", "Sólo los routers son servidores DHCP.")); return; }
    var cfg = d.dhcp || { habilitado: false, desde: "", hasta: "", prefijo: 24, gateway: "" };
    var chk = document.createElement("input");
    chk.type = "checkbox"; chk.checked = !!cfg.habilitado;
    var lab = el("label", "enlinea");
    chk.addEventListener("change", function () {
      empujarHistorial(); cfg.habilitado = chk.checked; d.dhcp = cfg;
      reconstruirEstado(); renderPropiedades();
    });
    lab.appendChild(chk); lab.appendChild(document.createTextNode("Servidor DHCP habilitado"));
    c.appendChild(lab);
    [["desde", "Desde"], ["hasta", "Hasta"], ["gateway", "Puerta de enlace que entrega"]].forEach(function (par) {
      campoTexto(c, par[1], cfg[par[0]] || "", function (v) {
        cfg[par[0]] = v.trim(); d.dhcp = cfg; reconstruirEstado();
      }, function (v) { return v.trim() === "" || Red.esIpValida(v.trim()); }, true);
    });
    campoTexto(c, "Prefijo", String(cfg.prefijo === undefined ? 24 : cfg.prefijo), function (v) {
      var n = parseInt(v, 10);
      if (!isNaN(n) && n >= 0 && n <= 32) { cfg.prefijo = n; d.dhcp = cfg; reconstruirEstado(); }
    });
    if (S.estado) {
      Motor.avisosDhcp(S.estado, d.id).forEach(function (a) {
        c.appendChild(el("div", "advertencia", escapar(a)));
      });
    }
    var conc = (S.estado && S.estado.concesiones && S.estado.concesiones[d.id]) || {};
    var claves = Object.keys(conc);
    c.appendChild(el("p", "", "<b>Concesiones otorgadas:</b> " + (claves.length
      ? claves.map(function (ip) { return escapar(ip + " → " + nombreDe(conc[ip].cliente)); }).join(", ")
      : "ninguna")));
  }

  // Un laboratorio (una red con objetivos) no avisa sus fallas plantadas, en ningún modo: encontrarlas es
  // el ejercicio. El modo Docente tampoco. Vale para la pestaña Estado y para las marcas del lienzo.
  function esLaboratorioAbierto() {
    var esc = S.topologia && S.topologia.escenario;
    return !!(esc && esc.objetivos && esc.objetivos.length);
  }

  function sinAvisosDeDiseno() {
    return S.modo === "docente" || esLaboratorioAbierto();
  }

  function panelEstado(c, d) {
    var prim = primeraIp(d);
    c.appendChild(el("p", "", "MAC: " + escapar(prim ? (prim.mac || "—") : "—") + "<br>Enlace: " +
      escapar((function () {
        if (!prim) { return "sin interfaz con IP"; }
        var e = enlaceEnPuerto(d.id, prim.padre || prim.id);
        return e ? (nombreCable(e) + " (" + (enlaceEnFalla(e) ? "cortado en vivo" : e.estado) + ")") : "sin cable";
      })())));
    if (S.estado) {
      var arp = [];
      try { arp = Motor.tablaArp(S.estado, d.id) || []; } catch (e) { arp = []; }
      c.appendChild(el("p", "", "<b>Tabla ARP:</b><br>" + (arp.length ? escapar(arp.map(function (x) { return x.ip + " → " + x.mac; }).join(", ")) : "vacía")));
      if (d.tipo === "switch-l2" && d.modelo === "hub") {
        c.appendChild(el("p", "", "<b>Tabla MAC:</b> un hub no tiene. Repite cada trama por todos sus puertos, sin mirar la MAC."));
      } else if (d.tipo === "switch-l2" || (d.tipo === "router" && d.bridge)) {
        var mac = [];
        try { mac = Motor.tablaMac(S.estado, d.id) || []; } catch (e) { mac = []; }
        // Con VLAN, cada fila dice la suya: la misma MAC puede estar en dos VLAN.
        var conVlan = mac.some(function (x) { return x.vlan && x.vlan !== 1; });
        c.appendChild(el("p", "", "<b>Tabla MAC" + (d.tipo === "router" ? " del bridge" : "") + ":</b><br>" +
          (mac.length ? escapar(mac.map(function (x) { return x.mac + " → " + x.puerto + (conVlan ? " (VLAN " + (x.vlan || 1) + ")" : ""); }).join(", ")) : "vacía")));
      }
      var esLaboratorio = esLaboratorioAbierto();
      var sinAvisos = sinAvisosDeDiseno();
      var avisos = [];
      try {
        avisos = sinAvisos ? [] : (Motor.advertenciasDe(S.estado, d.id) || []);
      } catch (e) { avisos = []; }
      if (sinAvisos) {
        c.appendChild(el("p", "", (esLaboratorio ? "En un laboratorio" : "En modo Docente") +
          " no se muestran avisos: encontrar el problema es parte del ejercicio."));
      } else if (avisos.length) {
        avisos.forEach(function (a) {
          c.appendChild(el("div", "advertencia", "<b>" + escapar(a.titulo) + "</b> <small>" + escapar(a.codigo) + "</small><br>" +
            escapar(a.explicacion) + "<br><i>" + escapar(a.sugerencia) + "</i>"));
        });
      } else {
        c.appendChild(el("p", "", "Sin advertencias de configuración."));
      }
    }
  }

  /* ---------------- Franja inferior ---------------- */

  function renderInferior() {
    conFoco(S.inf, dibujarInferior);
  }

  // «Resolver nombres reales»: va en la barra de pestañas, que tiene lugar, y no en la fila de
  // controles del ping, que ya está justa. Dice qué sale a la red mientras está prendido.
  function interruptorDnsReal() {
    var caja = el("span", "dnsreal");
    var chk = document.createElement("input");
    chk.type = "checkbox"; chk.checked = S.dnsRealActivo;
    chk.setAttribute("data-foco", "dnsreal");
    chk.addEventListener("change", function () {
      activarDnsReal(chk.checked);
    });
    var lab = el("label", "enlinea");
    lab.appendChild(chk);
    lab.appendChild(document.createTextNode(" Resolver nombres reales (requiere internet)"));
    lab.title = "Los nombres que la simulación no conoce se consultan a Cloudflare (cloudflare-dns.com) por DNS sobre HTTPS. " +
      "Es una consulta real por internet. Se apaga al recargar la página o al abrir otra red.";
    caja.appendChild(lab);
    if (S.dnsRealActivo) {
      var nota = el("span", "dnsreal-nota", "⚠ consulta a Cloudflare por internet");
      nota.id = idCampo("dnsreal-nota");
      chk.setAttribute("aria-describedby", nota.id);
      nota.title = lab.title;
      caja.appendChild(nota);
    }
    return caja;
  }

  function activarDnsReal(activo) {
    S.dnsRealActivo = activo;
    if (!activo) {
      S.dnsRealGeneracion += 1; S.dnsRealOcupado = false; S.dnsReal = {};
      reconstruirEstado();
    }
    registrar("DNS", activo
      ? "DNS real activado: los nombres que la simulación no conozca se consultan a Cloudflare."
      : "DNS real desactivado: no se hace ninguna consulta por la red.");
    renderInferior();
  }

  function dibujarInferior() {
    var c = S.inf;
    c.innerHTML = "";
    var compacta = S.presentacion && !S.presExpandida;
    c.classList.toggle("compacta", compacta);
    if (compacta) { renderEstadoPresentacion(c); return; }
    var barra = el("div", "tabs");
    var lista = el("div", "");
    lista.setAttribute("role", "tablist");
    lista.setAttribute("aria-label", "Paneles de la franja inferior");
    lista.style.display = "flex";
    lista.style.gap = "4px";
    // Laboratorio: sólo en modo Docente, donde se arman fallas y objetivos.
    if (S.pestañaInf === "laboratorio" && S.modo !== "docente") { S.pestañaInf = "simulacion"; }
    var pestañas = [["simulacion", "Simulación"], ["captura", "Captura"], ["dhcp", "DHCP"], ["calculo", "Cálculo de subred"], ["ayuda", "Ayuda"]];
    if (S.modo === "docente") { pestañas.push(["laboratorio", "Laboratorio"]); }
    var idPanel = armarPestañas(lista, pestañas, S.pestañaInf, "inf", function (clave) { S.pestañaInf = clave; renderInferior(); });
    barra.appendChild(lista);
    barra.appendChild(el("span", "espacio"));
    // La versión va en esta fila y no en el panel: la Ayuda entra justa, sin scroll.
    if (S.pestañaInf === "ayuda") {
      barra.appendChild(el("span", "version", "OpenRedLab " + escapar(Escenarios.VERSION_APP) +
        " · <a href='https://opentecnologia.ar' target='_blank' rel='noopener'>Open Tecnología</a>"));
    }
    if (S.pestañaInf === "simulacion") { barra.appendChild(interruptorDnsReal()); }
    var selV = document.createElement("select");
    selV.innerHTML = "<option value='lenta'>lenta</option><option value='normal'>normal</option><option value='rapida'>rápida</option>";
    selV.value = S.velocidad;
    selV.addEventListener("change", function () { S.velocidad = selV.value; });
    barra.appendChild(interruptorAnimacion());
    // La etiqueta y su lista van juntas: en una ventana angosta bajan de renglón las dos.
    var velocidad = el("span", "velocidad");
    velocidad.appendChild(etiqueta("Velocidad", selV));
    velocidad.appendChild(selV);
    barra.appendChild(velocidad);
    var colapsado = S.inf.classList.contains("colapsado");
    var bCol = boton(S.presentacion ? "Volver a una línea" : (colapsado ? "Expandir" : "Colapsar"));
    bCol.setAttribute("aria-expanded", String(!colapsado));
    bCol.setAttribute("data-foco", "colapsar");
    bCol.addEventListener("click", function () {
      if (S.presentacion) { S.presExpandida = false; renderInferior(); return; }
      S.inf.classList.toggle("colapsado");
      renderInferior();
    });
    barra.appendChild(bCol);
    c.appendChild(barra);
    if (colapsado) {
      // Sin panel dibujado, las pestañas no controlan nada.
      lista.querySelectorAll("[aria-controls]").forEach(function (b) { b.removeAttribute("aria-controls"); });
      return;
    }
    var cuerpo = el("div", "cuerpoinf");
    marcarPanel(cuerpo, idPanel, "inf", S.pestañaInf);
    c.appendChild(cuerpo);
    if (S.pestañaInf === "simulacion") { panelSimulacion(cuerpo); }
    else if (S.pestañaInf === "captura") { panelCaptura(cuerpo); }
    else if (S.pestañaInf === "dhcp") { panelDhcpInf(cuerpo); }
    else if (S.pestañaInf === "calculo") { panelCalculo(cuerpo); }
    else if (S.pestañaInf === "laboratorio") { panelLaboratorio(cuerpo); }
    else { panelAyuda(cuerpo); }
  }

  // Modo presentación: la franja queda en una línea de estado para que la
  // topología entre entera en pantalla.
  function renderEstadoPresentacion(c) {
    var fila = el("div", "estadopres");
    var bExp = boton("Expandir simulación");
    bExp.setAttribute("data-foco", "colapsar");
    bExp.addEventListener("click", function () { S.presExpandida = true; renderInferior(); });
    fila.appendChild(bExp);
    fila.appendChild(el("span", "", escapar(resumenUltimoPing())));
    fila.appendChild(el("span", "espacio"));
    fila.appendChild(el("span", "", "F para salir · flechas sobre el lienzo para desplazarlo"));
    c.appendChild(fila);
  }

  function resumenUltimoPing() {
    var u = S.ultimo;
    if (!u) { return "Todavía no se hizo ningún ping."; }
    if (u.colision) {
      return "Transmitir a la vez: " + nombreDe(u.a) + " y " + nombreDe(u.b) + " · " +
        (u.res.exito ? resumenColision(u.res) : u.res.diagnostico.titulo);
    }
    var que = u.dns ? "Última consulta DNS: " : (u.conexion ? "Última conexión: " : "Último ping: ");
    var base = que + nombreDe(u.origen) + " → " + u.destino + " · ";
    if (u.res.exito && (u.dns || u.conexion)) { return base + "éxito"; }
    if (u.res.exito) {
      var r = u.res.respuestas[0] || { ms: 1 };
      return base + "éxito en " + r.ms + " ms · " + cantidadSaltos(u.res) + " saltos";
    }
    var dg = u.res.diagnostico;
    return base + "falla" + (dg ? " " + dg.codigo + " · " + dg.titulo : "");
  }

  function nombreDe(id) {
    var d = buscarDisp(id);
    return d ? (d.nombre || d.id) : id;
  }

  var PALABRA_CABLE = { ethernet: "de cobre", fibra: "de fibra", wireless: "inalámbrico" };

  function palabraCable(medio) {
    return PALABRA_CABLE[medio] || medio;
  }

  // "el puerto fa0/2 de SW-Admin"
  function puertoTexto(idDisp, idIf) {
    return "el puerto " + idIf + " de " + nombreDe(idDisp);
  }

  // "el cable entre PC-Admin y SW-Admin"
  function cableTexto(e) {
    return (e.tipo === "wireless" ? "el enlace inalámbrico entre " : "el cable entre ") +
      nombreDe(e.a.dispositivo) + " y " + nombreDe(e.b.dispositivo);
  }

  // Cómo se llama un cable a la vista: el nombre que se le puso o, si no tiene, su identificador.
  function nombreCable(e) { return (e && typeof e.nombre === "string" && e.nombre.trim()) || (e ? e.id : ""); }

  function mayus(t) { return t.charAt(0).toUpperCase() + t.slice(1); }

  // Recorrido del paquete por nombre de equipo, sin repeticiones seguidas.
  function rutaNombres(res) {
    var nombres = [];
    (res.saltos || []).forEach(function (s) {
      var n = nombreDe(s.dispositivo);
      if (nombres[nombres.length - 1] !== n) { nombres.push(n); }
    });
    return nombres;
  }

  function cantidadSaltos(res) {
    return Math.max(0, rutaNombres(res).length - 1);
  }

  function opcionesEquipos(sel, excluirSwitches) {
    (S.topologia.dispositivos || []).forEach(function (d) {
      if (excluirSwitches && (d.tipo === "switch-l2" || d.tipo === "splitter")) { return; }
      var op = document.createElement("option");
      op.value = d.id; op.textContent = d.nombre || d.id;
      sel.appendChild(op);
    });
  }

  /* ---------------- DNS real: nombres de internet por DNS sobre HTTPS ----------------
   * Es lo único que esta página manda por la red, y sólo si el alumno prendió «Resolver nombres
   * reales». El Motor no sabe de red: acá se pregunta, se valida y se le entrega la respuesta. Una
   * política de seguridad en el <head> deja a la página llegar a ese único host. */
  var DOH_URL = "https://cloudflare-dns.com/dns-query";
  var DOH_TIPOS = ["A", "CNAME", "MX", "NS"];
  var DOH_TIEMPO_MS = 5000;
  var DOH_MAX_BYTES = 16384;
  var DOH_MAX_POR_MINUTO = 10;
  var DOH_TTL_MAX = 300;

  // Un nombre público y válido; nunca una IP ni un nombre de una red privada.
  function nombreConsultable(nombre) {
    var n = String(nombre || "").trim().toLowerCase().replace(/\.$/, "");
    if (!Motor.nombreDnsValido(n) || Red.esIpValida(n)) { return null; }
    if (Motor.SUFIJOS_RESERVADOS.indexOf(n.split(".").pop()) >= 0) { return null; }
    return n;
  }

  function inyectarDnsReal() {
    if (!S.estado || !S.dnsRealActivo) { return; }
    var ahora = Date.now();
    Object.keys(S.dnsReal).forEach(function (clave) {
      var e = S.dnsReal[clave];
      if (e.vence <= ahora) { delete S.dnsReal[clave]; return; }
      var partes = clave.split("|");
      Motor.cargarDnsReal(S.estado, partes[0], partes[1], e.resultado);
    });
  }

  // De la respuesta JSON del servicio a lo que el Motor valida y guarda.
  function guardarRespuestaDnsReal(nombre, tipo, datos) {
    if (!datos || typeof datos !== "object" || (datos.Status !== 0 && datos.Status !== 3)) { return { ok: false, motivo: "servicio" }; }
    var tipos = { 1: "A", 5: "CNAME", 15: "MX", 2: "NS" };
    var registros = [];
    (Array.isArray(datos.Answer) ? datos.Answer.slice(0, 50) : []).forEach(function (a) {
      if (!a || typeof a !== "object" || typeof a.name !== "string" || typeof a.data !== "string" || a.data.length > 255) { return; }
      var t = tipos[a.type];
      if (!t) { return; }
      var r = { nombre: a.name, tipo: t, valor: a.data, ttl: a.TTL };
      if (t === "MX") {
        var m = /^(\d{1,5}) (\S+)$/.exec(a.data);
        // «0 .» es un MX nulo: el dominio declara que no recibe correo, es decir, no tiene MX.
        if (!m || m[2] === ".") { return; }
        r.prioridad = Number(m[1]); r.valor = m[2];
      }
      registros.push(r);
    });
    // Status 3 es «no existe»; Status 0 sin registros del tipo pedido es «existe, pero sin ese tipo».
    var rcode = datos.Status === 3 ? 3 : 0;
    var guardado = S.estado ? Motor.cargarDnsReal(S.estado, nombre, tipo, { rcode: rcode, registros: registros }) : { ok: false };
    if (!guardado.ok) { return { ok: false, motivo: "formato" }; }
    var ttl = rcode === 3 || !guardado.registros.length ? 60 : DOH_TTL_MAX;
    guardado.registros.forEach(function (r) { ttl = Math.min(ttl, r.ttl); });
    S.dnsReal[nombre + "|" + tipo] = { resultado: { rcode: rcode, registros: guardado.registros }, vence: Date.now() + Math.max(ttl, 10) * 1000 };
    var texto = "Consulta real a Cloudflare (DNS sobre HTTPS): " + nombre + " tipo " + tipo + " \u2192 " +
      (rcode === 3 ? "no existe" : (guardado.registros.length ? guardado.registros.map(textoRegistroUI).join("; ") : "existe, sin registros de ese tipo"));
    registrar("DNS", texto);
    consolaAgregar(texto);
    return { ok: true };
  }

  // Lee el cuerpo hasta el tope y lo corta: no hay que cargarlo entero para descartarlo.
  function leerAcotado(r) {
    if (!r.body || typeof r.body.getReader !== "function") {
      return r.text().then(function (t) { if (t.length > DOH_MAX_BYTES) { throw new Error("grande"); } return t; });
    }
    var lector = r.body.getReader();
    var decodificador = new TextDecoder("utf-8");
    var texto = "", bytes = 0;
    function leer() {
      return lector.read().then(function (paso) {
        if (paso.done) { return texto + decodificador.decode(); }
        bytes += paso.value.length;
        if (bytes > DOH_MAX_BYTES) { lector.cancel(); throw new Error("grande"); }
        texto += decodificador.decode(paso.value, { stream: true });
        return leer();
      });
    }
    return leer();
  }

  // Siempre termina con { ok, motivo }: nunca falla ni se cuelga.
  function consultarDnsReal(nombre, tipo) {
    var generacion = S.dnsRealGeneracion;
    return new Promise(function (resolver) {
      var n = nombreConsultable(nombre);
      var t = String(tipo || "").toUpperCase();
      if (!n || DOH_TIPOS.indexOf(t) < 0) { resolver({ ok: false, motivo: "nombre" }); return; }
      var guardado = S.dnsReal[n + "|" + t];
      var ahora = Date.now();
      if (guardado && guardado.vence > ahora) { inyectarDnsReal(); resolver({ ok: true }); return; }
      S.dnsRealPeticiones = S.dnsRealPeticiones.filter(function (x) { return ahora - x < 60000; });
      if (S.dnsRealPeticiones.length >= DOH_MAX_POR_MINUTO) { resolver({ ok: false, motivo: "limite" }); return; }
      if (typeof fetch !== "function") { resolver({ ok: false, motivo: "sin-red" }); return; }
      S.dnsRealPeticiones.push(ahora);
      var control = typeof AbortController === "function" ? new AbortController() : null;
      var reloj = setTimeout(function () { if (control) { control.abort(); } }, DOH_TIEMPO_MS);
      var url = DOH_URL + "?" + new URLSearchParams({ name: n, type: t }).toString();
      fetch(url, {
        method: "GET", headers: { accept: "application/dns-json" }, credentials: "omit", referrerPolicy: "no-referrer",
        redirect: "error", cache: "no-store", mode: "cors", signal: control ? control.signal : undefined
      }).then(function (r) {
        if (!r.ok) { throw new Error("http"); }
        if (Number(r.headers.get("content-length")) > DOH_MAX_BYTES) { throw new Error("grande"); }
        return leerAcotado(r);
      }).then(function (texto) {
        // Se apagó el interruptor o se abrió otra red mientras tanto: no se usa ni se anota nada.
        if (generacion !== S.dnsRealGeneracion || !S.dnsRealActivo) { resolver({ ok: false, motivo: "cancelado" }); return; }
        resolver(guardarRespuestaDnsReal(n, t, JSON.parse(texto)));
      }).catch(function (e) {
        var motivo = e instanceof SyntaxError ? "formato" : (e && (e.message === "http" || e.message === "grande") ? e.message : "sin-red");
        resolver({ ok: false, motivo: motivo });
      }).then(function () { clearTimeout(reloj); });
    });
  }

  function avisarFallaDnsReal(r) {
    var texto = {
      "sin-red": "No se pudo consultar el DNS real (¿hay conexión a internet?). Se usa sólo el DNS simulado.",
      "http": "El servicio de DNS real no pudo responder. Se usa sólo el DNS simulado.",
      "servicio": "El servicio de DNS real no pudo resolver ese nombre. Se usa sólo el DNS simulado.",
      "formato": "La respuesta del DNS real no se pudo usar. Se usa sólo el DNS simulado.",
      "grande": "La respuesta del DNS real era demasiado grande y se descartó. Se usa sólo el DNS simulado.",
      "limite": "Hiciste muchas consultas reales seguidas (máximo " + DOH_MAX_POR_MINUTO + " por minuto). Esperá un poco."
    }[r.motivo] || "No se pudo consultar el DNS real. Se usa sólo el DNS simulado.";
    if (r.motivo === "cancelado") { return; }
    avisar(texto);
    consolaAgregar(texto, true);
    registrar("DNS", texto);
  }

  function pendienteDnsReal(r) {
    var res = r && r.res ? r.res : r;
    return res && res.nombreSinResolver ? res.nombreSinResolver : null;
  }

  // Calcula con la simulación y, si un nombre de internet no se conocía y el alumno prendió el DNS real,
  // lo consulta afuera y repite el cálculo. Con el interruptor apagado es síncrono y no toca la red.
  function conDnsReal(calcular, textoError, alTerminar) {
    var primero;
    try { primero = calcular(); }
    catch (e) { registrar("error", textoError + e.message); return; }
    var pendiente = S.dnsRealActivo ? pendienteDnsReal(primero) : null;
    if (!pendiente || !nombreConsultable(pendiente.nombre)) { alTerminar(primero); return; }
    var generacion = S.dnsRealGeneracion;
    S.dnsRealOcupado = true;
    avisar("Consultando " + pendiente.nombre + " en el DNS real (Cloudflare)…");
    consultarDnsReal(pendiente.nombre, pendiente.tipo).then(function (r) {
      if (generacion !== S.dnsRealGeneracion) { return; }
      S.dnsRealOcupado = false;
      var res = primero;
      if (r.ok) {
        try { res = calcular(); }
        catch (e) { registrar("error", textoError + e.message); return; }
      } else {
        avisarFallaDnsReal(r);
      }
      alTerminar(res);
    });
  }

  // Ejecuta una prueba que puede nombrar un equipo y recuerda cómo repetirla, para el botón del DNS real.
  function probar(calcular, textoError, mostrar) {
    function repetir() {
      if (!S.estado) { reconstruirEstado(); }
      conDnsReal(calcular, textoError, function (res) {
        mostrar(res);
        if (S.ultimo) { S.ultimo.repetir = repetir; }
      });
    }
    repetir();
  }

  // Con el interruptor apagado, un nombre que la simulación no conoce se puede preguntar afuera desde el
  // mismo diagnóstico. Sólo sale a la red si se aprieta.
  function botonDnsReal() {
    var pendiente = pendienteDnsReal(S.ultimo && S.ultimo.res);
    if (S.dnsRealActivo || !pendiente || !nombreConsultable(pendiente.nombre)) { return null; }
    // La prueba de otra red, o de un equipo que ya no está, no se puede repetir.
    if (S.ultimo.otraRed || !buscarDisp(S.ultimo.origen)) { return null; }
    var b = boton("Consultar en el DNS real (Cloudflare)", "irconfig consultareal");
    b.title = "Prende «Resolver nombres reales (requiere internet)», pregunta " + pendiente.nombre + " y repite la prueba";
    b.addEventListener("click", function () {
      var repetir = S.ultimo && S.ultimo.repetir;
      if (!S.ultimo || !buscarDisp(S.ultimo.origen)) { avisar("El equipo de origen ya no está en la red."); return; }
      activarDnsReal(true);
      // El botón desaparece al redibujar: el foco pasa al interruptor que acaba de prender.
      var sw = S.inf.querySelector("[data-foco=dnsreal]");
      if (sw) { try { sw.focus(); } catch (e) { /* se sigue igual */ } }
      if (repetir) { repetir(); }
    });
    return b;
  }

  function panelSimulacion(c) {
    c.classList.add("sim");
    var ctrl = el("div", "simctrl");
    var selO = document.createElement("select");
    opcionesEquipos(selO);
    if (S.origenElegido && buscarDisp(S.origenElegido)) { selO.value = S.origenElegido; }
    else if (S.seleccionado) { selO.value = S.seleccionado; }
    selO.addEventListener("change", function () { S.origenElegido = selO.value; });
    var selD = document.createElement("input");
    selD.type = "text";
    campoDireccion(selD, "destino");
    selD.setAttribute("inputmode", "url");
    selD.placeholder = "p. ej. 10.45.7.122 o google.com…";
    selD.value = S.ultimoDestino || "";
    var enDns = S.modoSim === "dns";
    // Dos herramientas sobre el mismo origen: el ping y la consulta DNS
    // (como nslookup), con el tipo de registro.
    var modos = el("div", "modosim");
    modos.setAttribute("role", "group");
    modos.setAttribute("aria-label", "Herramienta");
    [["ping", "Ping"], ["dns", "Consultar DNS"], ["conectar", "Conectar"], ["colision", "Transmitir a la vez"]].forEach(function (m) {
      var b = boton(m[1], (S.modoSim || "ping") === m[0] ? "activo" : "");
      b.setAttribute("aria-pressed", String((S.modoSim || "ping") === m[0]));
      b.addEventListener("click", function () {
        if ((S.modoSim || "ping") === m[0]) { return; }
        S.modoSim = m[0]; renderInferior();
      });
      modos.appendChild(b);
    });
    ctrl.appendChild(modos);
    if (enDns) {
      selD.placeholder = "p. ej. google.com o www.oficina.local…";
      selD.value = S.ultimoNombre || "";
    }
    var selTipoDns = document.createElement("select");
    (Motor.TIPOS_REGISTRO || ["A", "CNAME", "MX", "NS", "PTR"]).forEach(function (t) {
      var op = document.createElement("option"); op.value = t; op.textContent = t; selTipoDns.appendChild(op);
    });
    selTipoDns.value = S.tipoDns || "A";
    selTipoDns.addEventListener("change", function () { S.tipoDns = selTipoDns.value; });
    var enConectar = S.modoSim === "conectar";
    var enColision = S.modoSim === "colision";
    // Transmitir a la vez: dos equipos que envían tramas, no los que las reenvían.
    var selB = document.createElement("select");
    if (enColision) {
      if (!S.estado) { reconstruirEstado(); }
      var emisores = equiposQueTransmiten();
      var idA = equipoInicialColision(emisores);
      var idB = S.colisionB && S.colisionB !== idA && emisores.some(function (d) { return d.id === S.colisionB; })
        ? S.colisionB : companeroDeColision(idA, emisores);
      [[selO, idA], [selB, idB]].forEach(function (par) {
        par[0].innerHTML = "";
        emisores.forEach(function (d) {
          var op = document.createElement("option"); op.value = d.id; op.textContent = d.nombre || d.id; par[0].appendChild(op);
        });
        if (par[1]) { par[0].value = par[1]; }
      });
      selO.setAttribute("data-foco", "equipo-a");
      selO.addEventListener("change", function () { renderInferior(); });
      selB.addEventListener("change", function () { S.colisionB = selB.value; });
    }
    if (enConectar) {
      selD.placeholder = "IP o nombre, p. ej. www.google.com…";
      selD.value = S.ultimoConectar || "";
    }
    // Servicio: los del catálogo o un puerto a mano.
    var selServ = document.createElement("select");
    (Motor.SERVICIOS_CONOCIDOS || []).forEach(function (x) {
      var op = document.createElement("option"); op.value = x.protocolo + ":" + x.puerto;
      op.textContent = x.nombre + " (" + x.protocolo.toUpperCase() + " " + x.puerto + ")"; selServ.appendChild(op);
    });
    var opOtro = document.createElement("option"); opOtro.value = "otro"; opOtro.textContent = "Otro puerto…"; selServ.appendChild(opOtro);
    selServ.value = S.servicioConectar || "tcp:80";
    var selProt = document.createElement("select");
    selProt.innerHTML = "<option value='tcp'>TCP</option><option value='udp'>UDP</option>";
    selProt.value = S.protConectar || "tcp";
    var inPuerto = document.createElement("input");
    inPuerto.type = "number"; inPuerto.min = "1"; inPuerto.max = "65535"; inPuerto.className = "puerto";
    inPuerto.value = S.puertoConectar || "8080";
    // Lo escrito sobrevive a cambiar de herramienta o de servicio.
    selD.addEventListener("input", function () {
      if (enConectar) { S.ultimoConectar = selD.value; } else if (enDns) { S.ultimoNombre = selD.value; } else { S.ultimoDestino = selD.value; }
    });
    selServ.addEventListener("change", function () { S.servicioConectar = selServ.value; renderInferior(); });
    selProt.addEventListener("change", function () { S.protConectar = selProt.value; });
    inPuerto.addEventListener("change", function () { S.puertoConectar = inPuerto.value; });
    var bPing = enDns ? boton("Consultar", "primario") : (enConectar ? boton("Conectar", "primario conectar")
      : (enColision ? boton("Transmitir", "primario") : boton("Ping", "primario")));
    if (enColision) {
      ctrl.appendChild(etiqueta("Equipo A", selO)); ctrl.appendChild(selO);
      ctrl.appendChild(etiqueta("Equipo B", selB)); ctrl.appendChild(selB);
    } else {
      ctrl.appendChild(etiqueta("Origen", selO)); ctrl.appendChild(selO);
      ctrl.appendChild(el("span", "flecha", "→")).setAttribute("aria-hidden", "true");
      ctrl.appendChild(etiqueta(enDns ? "Nombre" : "Destino", selD)); ctrl.appendChild(selD);
    }
    if (enDns) { ctrl.appendChild(etiqueta("Tipo", selTipoDns)); ctrl.appendChild(selTipoDns); }
    // Cuántos paquetes manda el ping: como el ping real, 4 por defecto.
    var selCant = document.createElement("select");
    [["1", "1 paquete"], ["4", "4 paquetes"], ["10", "10 paquetes"], ["50", "50 paquetes"]].forEach(function (o) {
      var op = document.createElement("option"); op.value = o[0]; op.textContent = o[1]; selCant.appendChild(op);
    });
    selCant.value = String(S.cantPing || 4);
    selCant.addEventListener("change", function () { S.cantPing = Number(selCant.value); });
    if (!enDns && !enConectar && !enColision) { ctrl.appendChild(etiqueta("Paquetes", selCant)); ctrl.appendChild(selCant); }
    if (enConectar) {
      ctrl.appendChild(etiqueta("Servicio", selServ)); ctrl.appendChild(selServ);
      if (selServ.value === "otro") {
        ctrl.appendChild(etiqueta("Protocolo", selProt)); ctrl.appendChild(selProt);
        ctrl.appendChild(etiqueta("Puerto", inPuerto)); ctrl.appendChild(inPuerto);
      }
    }
    ctrl.appendChild(bPing);
    if (enDns) {
      var bVaciar = boton("Vaciar caché");
      bVaciar.title = "Borra lo que guardaron los servidores DNS: la próxima consulta vuelve a preguntarle a la jerarquía";
      bVaciar.addEventListener("click", function () {
        if (S.estado && Motor.vaciarCacheDns) { Motor.vaciarCacheDns(S.estado); }
        registrar("DNS", "Se vació la caché de los servidores DNS.");
        avisar("Caché DNS vaciada: la próxima consulta vuelve a preguntarle a la jerarquía.");
      });
      ctrl.appendChild(bVaciar);
    }
    ctrl.appendChild(el("span", "espacio"));
    // Los botones están siempre en el mismo lugar; si no aplican, quedan
    // deshabilitados en lugar de desaparecer.
    var esc = S.topologia.escenario;
    // Tres casos: un desafío verifica el diseño VLSM pedido; una red con
    // objetivos, los objetivos; una red armada sin enunciado, su propio
    // diseño. En un desafío el botón se destaca: es lo que el alumno busca.
    var conObjetivos = !!(esc && esc.objetivos && esc.objetivos.length);
    var bVer = esDesafioActual() ? boton("Verificar diseño VLSM", "primario")
      : (conObjetivos ? boton("Verificar") : boton("Verificar diseño"));
    bVer.disabled = !conObjetivos && !esDesafioActual() && !(S.topologia.dispositivos || []).length;
    if (bVer.disabled) { bVer.title = "Armá una red para verificar su diseño"; }
    else if (esDesafioActual() && conObjetivos) { bVer.title = "Verifica el diseño VLSM y los objetivos"; }
    else if (!esDesafioActual() && !conObjetivos) { bVer.title = "Revisa las subredes, los solapamientos y las puertas de enlace de tu red"; }
    var hayResultado = !!(S.ultimo || S.ultimaVerif);
    var bCopiar = boton("Copiar registro");
    var bExp = boton("Exportar registro");
    bCopiar.disabled = !hayResultado;
    bExp.disabled = !hayResultado;
    [bVer, bCopiar, bExp].forEach(function (b) { ctrl.appendChild(b); });
    c.appendChild(ctrl);
    c.appendChild(renderResultado());

    function ocupadoPorDnsReal() {
      if (!S.dnsRealOcupado) { return false; }
      avisar("Esperá: todavía se está consultando el DNS real.");
      return true;
    }

    function hacerConsulta() {
      if (ocupadoPorDnsReal()) { return; }
      S.ultimoNombre = selD.value;
      S.origenElegido = selO.value;
      if (!S.estado) { reconstruirEstado(); }
      var origen = selO.value, nombre = selD.value.trim(), tipoDns = selTipoDns.value;
      probar(function () { return Motor.consultarDns(S.estado, origen, nombre, tipoDns); },
        "La consulta DNS falló por un error interno: ",
        function (res) { mostrarConsulta(res, origen, nombre, tipoDns); });
    }

    function mostrarConsulta(res, origen, nombre, tipoDns) {
      S.ultimo = { origen: origen, destino: nombre, res: res, dns: true, tipo: tipoDns };
      capturarTramas(res.tramas);
      S.panelRes = "ping";
      S.verTodos = true;
      S.verTramas = false;
      if (res.exito) {
        consolaAgregar("Servidor: " + res.respuesta.servidor);
        consolaAgregar(res.respuesta.autoritativa ? "Respuesta autoritativa:" : "Respuesta no autoritativa" + (res.respuesta.desdeCache ? " (desde la caché):" : ":"));
        res.respuesta.registros.forEach(function (x) { consolaAgregar(textoRegistroUI(x)); });
      } else if (res.diagnostico) {
        consolaAgregar("La consulta de " + nombre + " falló: " + res.diagnostico.titulo + " (" + res.diagnostico.codigo + ")", true);
      }
      registrar("DNS", "Consulta " + tipoDns + " de " + nombre + " desde " + nombreDe(origen) + ": " +
        (res.exito ? res.respuesta.registros.map(textoRegistroUI).join("; ") : (res.diagnostico ? res.diagnostico.codigo : "falló")));
      renderInferior();
      animarTramas(res);
    }

    function hacerConexion() {
      if (ocupadoPorDnsReal()) { return; }
      S.ultimoConectar = selD.value;
      S.origenElegido = selO.value;
      if (!S.estado) { reconstruirEstado(); }
      var prot, puerto;
      if (selServ.value === "otro") { prot = selProt.value; puerto = Number(inPuerto.value); }
      else { prot = selServ.value.split(":")[0]; puerto = Number(selServ.value.split(":")[1]); }
      var origen = selO.value, destino = selD.value.trim();
      probar(function () { return Motor.conectar(S.estado, origen, destino, prot, puerto); },
        "La conexión falló por un error interno: ",
        function (res) { mostrarConexion(res, origen, destino, prot, puerto); });
    }

    function mostrarConexion(res, origen, destino, prot, puerto) {
      S.ultimo = { origen: origen, destino: destino, res: res, conexion: true, protocolo: prot, puerto: puerto };
      capturarTramas(res.tramas);
      S.panelRes = "ping";
      S.verTodos = true;
      S.verTramas = false;
      if (res.exito) {
        consolaAgregar("Conexión " + prot.toUpperCase() + " " + res.socket.cliente + " ↔ " + res.socket.servidor + " (" + res.servicio + ")");
      } else if (res.diagnostico) {
        consolaAgregar("La conexión a " + destino + ":" + puerto + " falló: " + res.diagnostico.titulo + " (" + res.diagnostico.codigo + ")", true);
      }
      registrar("conexion", "Conexión " + prot.toUpperCase() + " de " + nombreDe(origen) + " a " + destino + ":" + puerto + ": " +
        (res.exito ? "establecida" : (res.diagnostico ? res.diagnostico.codigo : "falló")));
      renderInferior();
      animarTramas(res);
    }

    function hacerPing() {
      if (S.modoSim === "dns") { hacerConsulta(); return; }
      if (S.modoSim === "conectar") { hacerConexion(); return; }
      if (S.modoSim === "colision") { hacerColision(); return; }
      if (ocupadoPorDnsReal()) { return; }
      S.ultimoDestino = selD.value;
      S.origenElegido = selO.value;
      if (!S.estado) { reconstruirEstado(); }
      S.semillaPing = (S.semillaPing || 0) + 1;
      var origen = selO.value, destino = selD.value.trim(), cantidad = Number(selCant.value), semilla = S.semillaPing;
      probar(function () { return Motor.pingRepetido(S.estado, origen, destino, { cantidad: cantidad, semilla: semilla }); },
        "El ping falló por un error interno: ",
        function (qos) { mostrarPing(qos, origen, destino); });
    }

    function hacerColision() {
      if (ocupadoPorDnsReal()) { return; }
      if (!S.estado) { reconstruirEstado(); }
      if (!S.estado) { avisar("La topología tiene errores: no se puede simular."); return; }
      var a = selO.value, b = selB.value;
      S.origenElegido = a;
      // Cada prueba usa una semilla nueva: las esperas cambian de una a otra, como en la red real.
      S.semillaColision = (S.semillaColision || 0) + 1;
      var res;
      try { res = Motor.transmitirALaVez(S.estado, a, b, { semilla: S.semillaColision }); }
      catch (e) { registrar("error", "La prueba falló por un error interno: " + e.message); return; }
      mostrarColision(res, a, b);
    }

    function mostrarColision(res, a, b) {
      S.ultimo = { origen: res.equipo || a, destino: nombreDe(b), res: res, colision: true, a: a, b: b };
      S.panelRes = "ping";
      S.verTodos = true;
      S.verTramas = false;
      consolaAgregar("Transmitir a la vez: " + nombreDe(a) + " y " + nombreDe(b));
      (res.intentos || []).forEach(function (i) {
        consolaAgregar("Colisión " + i.n + ": " + nombreDe(a) + " espera " + i.esperaA + ", " + nombreDe(b) + " espera " + i.esperaB +
          " (0 a " + i.rango + ")" + (i.colision ? " → chocan otra vez" : ""), i.colision);
      });
      if (res.diagnostico) { consolaAgregar(res.diagnostico.titulo, true); }
      else { consolaAgregar(resumenColision(res)); }
      registrar("colision", nombreDe(a) + " y " + nombreDe(b) + " transmiten a la vez: " +
        (res.diagnostico ? res.diagnostico.titulo : resumenColision(res)));
      renderInferior();
      try { animarColision(res); }
      catch (e2) { registrar("animacion", "Error en animación: " + e2.message); }
    }

    function mostrarPing(qos, origen, destino) {
      var res = qos.res;
      animador.detener();
      pintarPing(origen, destino, res, qos);
      var animado = false;
      try {
        var saltos = res.saltos || [];
        animado = animador.animar(res.tramas, res.exito || !saltos.length ? null : { falla: saltos[saltos.length - 1] });
      } catch (e) {
        registrar("animacion", "Error en animación: " + e.message);
      }
      if (!animado) { animarPing(res); }
    }
    bPing.addEventListener("click", hacerPing);
    selD.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); hacerPing(); }
    });
    bCopiar.addEventListener("click", function () {
      var texto = textoRegistro();
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(texto).then(function () {
            registrar("registro", "Registro copiado al portapapeles.");
            anunciar("Registro copiado al portapapeles.");
          }).catch(function () { mostrarTextoCopiable(c, texto); });
        } else { throw new Error("sin portapapeles"); }
      } catch (e) {
        mostrarTextoCopiable(c, texto);
      }
    });
    bExp.addEventListener("click", function () {
      try {
        var blob = new Blob([textoRegistro()], { type: "text/plain" });
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "registro-simulador.txt";
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      } catch (e) { registrar("registro", "No se pudo exportar el registro."); }
    });
    bVer.addEventListener("click", verificarActual);
    if (S.enfocarPing) {
      S.enfocarPing = false;
      try { bPing.focus(); } catch (e) { /* sin foco: se sigue igual */ }
    }
  }

  /* ---------------- Captura (al estilo Wireshark) ---------------- */

  var PROTOS_TCP = ["TCP", "HTTP", "HTTPS", "SSH", "FTP", "SMTP"];

  function transporteDe(t) {
    if (t.protocolo === "ICMP") { return "ICMP"; }
    if (PROTOS_TCP.indexOf(t.protocolo) >= 0) { return "TCP"; }
    return "UDP";
  }

  // Filtro: palabras separadas por espacios (todas tienen que cumplirse):
  // icmp, tcp, udp, dns, http…, ip.addr==, ip.src==, ip.dst==, tcp.port==,
  // udp.port==. Devuelve null si alguna no se entiende.
  function armarFiltro(texto) {
    // «vlan == 10» y «vlan==10» valen lo mismo.
    var partes = String(texto || "").toLowerCase().replace(/\s*==\s*/g, "==").replace(/&&|\band\b/g, " ").split(/\s+/).filter(Boolean);
    var pruebas = [];
    for (var i = 0; i < partes.length; i++) {
      var x = partes[i];
      var m = /^(ip\.addr|ip\.src|ip\.dst|tcp\.port|udp\.port|port)==(.+)$/.exec(x);
      if (m) {
        var v = m[2];
        if (m[1] === "ip.addr") { pruebas.push(function (v) { return function (t) { return t.ipOrigen === v || t.ipDestino === v; }; }(v)); }
        else if (m[1] === "ip.src") { pruebas.push(function (v) { return function (t) { return t.ipOrigen === v; }; }(v)); }
        else if (m[1] === "ip.dst") { pruebas.push(function (v) { return function (t) { return t.ipDestino === v; }; }(v)); }
        else {
          var pr = m[1] === "port" ? null : m[1].split(".")[0].toUpperCase();
          pruebas.push(function (v, pr) { return function (t) {
            return (!pr || transporteDe(t) === pr) && (String(t.puertoOrigen) === v || String(t.puertoDestino) === v);
          }; }(v, pr));
        }
      } else if (x === "vlan") {
        pruebas.push(function (t, vlan) { return !!vlan; });
      } else if (/^vlan==\d+$/.test(x)) {
        pruebas.push(function (n) { return function (t, vlan) { return vlan === n; }; }(Number(x.slice(6))));
      } else if (["icmp", "tcp", "udp"].indexOf(x) >= 0) {
        pruebas.push(function (x) { return function (t) { return transporteDe(t) === x.toUpperCase(); }; }(x));
      } else if (["dns", "http", "https", "ssh", "ftp", "smtp"].indexOf(x) >= 0) {
        pruebas.push(function (x) { return function (t) { return t.protocolo === x.toUpperCase(); }; }(x));
      } else {
        return null;
      }
    }
    return function (t, vlan) { return pruebas.every(function (f) { return f(t, vlan); }); };
  }

  function detalleCapas(t, vlan) {
    var cap = [];
    if (t.medio === "internet") {
      // El cruce de internet no es una trama: son muchos saltos entre routers
      // de los proveedores, cada uno con su trama, que no se dibujan.
      cap.push("<b>Cruce de internet</b> de " + escapar(nombreDe(t.de.dispositivo)) + " a " + escapar(nombreDe(t.a.dispositivo)) +
        ": el paquete pasa por los routers de los proveedores, y en cada salto lleva una trama distinta.");
    } else {
      cap.push("<b>Trama (capa 2)</b> MAC " + escapar(t.macOrigen || "?") + " → " + escapar(t.macDestino || "?") +
        " · de " + escapar(nombreDe(t.de.dispositivo)) + " a " + escapar(nombreDe(t.a.dispositivo)) +
        (t.atraviesa && t.atraviesa.length ? " (cruza " + t.atraviesa.map(function (id) { return escapar(nombreDe(id)); }).join(", ") + ")" : ""));
    }
    // Entre la trama y el paquete: la etiqueta 802.1Q, si el cable la lleva.
    if (vlan) { cap.push("<b>802.1Q</b>: " + escapar(textoVlan(vlan)) + ", prioridad 0"); }
    cap.push("<b>Paquete IP (capa 3)</b> " + escapar(t.ipOrigen) + " → " + escapar(t.ipDestino) + " · TTL " + t.ttl);
    var tr = transporteDe(t);
    if (tr === "ICMP") {
      cap.push("<b>ICMP</b> " + escapar(t.info || t.mensaje || ""));
    } else if (tr === "TCP") {
      cap.push("<b>Segmento TCP (capa 4)</b> puerto " + t.puertoOrigen + " → " + t.puertoDestino +
        (t.flags ? " · [" + escapar(t.flags) + "]" : "") + (t.seq !== undefined && t.seq !== null ? " · Seq=" + t.seq : "") + (t.ack ? " · Ack=" + t.ack : ""));
    } else {
      cap.push("<b>Datagrama UDP (capa 4)</b> puerto " + t.puertoOrigen + " → " + t.puertoDestino);
    }
    if (t.protocolo !== "ICMP" && t.protocolo !== "TCP" && t.protocolo !== "UDP") {
      cap.push("<b>" + escapar(t.protocolo) + " (capa 7)</b> " + escapar(t.datos || t.info || ""));
    } else if (t.datos) {
      cap.push("<b>Datos</b> " + escapar(t.datos));
    }
    return cap.map(function (x) { return "<div>" + x + "</div>"; }).join("");
  }

  function panelCaptura(c) {
    c.classList.add("captura");
    var cap = S.captura;
    if (cap.enlace && !buscarEnlace(cap.enlace)) { cap.enlace = ""; }
    var ctrl = el("div", "simctrl");
    var selE = document.createElement("select");
    var oT = document.createElement("option"); oT.value = ""; oT.textContent = "Todos los cables"; selE.appendChild(oT);
    (S.topologia.enlaces || []).forEach(function (e) {
      var o = document.createElement("option"); o.value = e.id;
      o.textContent = nombreDe(e.a.dispositivo) + " ↔ " + nombreDe(e.b.dispositivo) + " (" + nombreCable(e) + ")";
      selE.appendChild(o);
    });
    if (!cap.activa && !cap.paquetes.length && S.enlaceSel && buscarEnlace(S.enlaceSel)) { cap.enlace = S.enlaceSel; }
    selE.value = cap.enlace;
    selE.disabled = cap.activa;
    selE.addEventListener("change", function () { cap.enlace = selE.value; });
    ctrl.appendChild(etiqueta("Cable", selE)); ctrl.appendChild(selE);
    var bIni = boton(cap.activa ? "Detener" : "Iniciar captura", cap.activa ? "" : "primario");
    bIni.addEventListener("click", function () {
      cap.activa = !cap.activa;
      registrar("captura", cap.activa ? "Captura iniciada en " + (cap.enlace ? nombreCable(buscarEnlace(cap.enlace)) : "todos los cables") + "." : "Captura detenida.");
      renderInferior();
    });
    ctrl.appendChild(bIni);
    var bLim = boton("Limpiar");
    bLim.disabled = !cap.paquetes.length;
    bLim.addEventListener("click", function () { cap.paquetes = []; cap.n = 0; cap.sel = null; cap.descartados = 0; cap.desplazamiento = 0; cap.focoPendiente = null; renderInferior(); });
    ctrl.appendChild(bLim);
    var inF = document.createElement("input");
    inF.type = "text"; inF.value = cap.filtro; inF.className = "filtrocap";
    inF.placeholder = "Filtro: icmp, tcp, dns, vlan==10, ip.addr==10.0.0.1, tcp.port==80…";
    inF.setAttribute("autocomplete", "off");
    ctrl.appendChild(etiqueta("Filtro", inF)); ctrl.appendChild(inF);
    var filtro = armarFiltro(cap.filtro);
    inF.classList.toggle("invalido", !filtro);
    inF.addEventListener("change", function () { cap.filtro = inF.value; cap.sel = null; cap.desplazamiento = 0; renderInferior(); });
    var visibles = filtro ? cap.paquetes.filter(function (p) { return filtro(p.t, p.vlan); }) : [];
    ctrl.appendChild(el("span", "tenue", cap.paquetes.length + (cap.paquetes.length === 1 ? " paquete" : " paquetes") +
      (cap.filtro && filtro ? " · " + visibles.length + " con el filtro" : "") +
      (cap.descartados ? " · se muestran los últimos " + MAX_CAPTURA : "") + (cap.activa ? " · capturando…" : "")));
    c.appendChild(ctrl);

    var cuerpo = el("div", "simres");
    var lista = el("div", "recorrido");
    lista.appendChild(el("div", "cab", "<span>Paquetes" + (cap.enlace ? " en " + escapar(nombreCable(buscarEnlace(cap.enlace)) || cap.enlace) : " en todos los cables") + "</span>"));
    var cont = el("div", "pasos");
    if (!filtro) {
      cont.appendChild(el("p", "", "El filtro no se entiende. Usá palabras como icmp, tcp, udp, dns o http, y expresiones como ip.addr==10.45.7.66, tcp.port==80 o vlan==10 (vlan sola, las tramas con etiqueta 802.1Q), separadas por espacios."));
    } else if (!cap.paquetes.length) {
      cont.appendChild(el("p", "", cap.activa
        ? "Capturando. Hacé un ping, una consulta DNS o una conexión en la pestaña Simulación: lo que pase por " + (cap.enlace ? "este cable" : "los cables") + " aparece acá."
        : "Elegí un cable (o todos) y apretá <b>Iniciar captura</b>. Después hacé pings, consultas DNS y conexiones en Simulación."));
    } else {
      var tabla = el("table", "tablacap");
      tabla.setAttribute("role", "grid");
      tabla.setAttribute("aria-label", "Paquetes capturados");
      tabla.setAttribute("aria-rowcount", String(visibles.length + 1));
      tabla.setAttribute("translate", "no");
      tabla.innerHTML = "<thead><tr><th>N.º</th><th>Origen</th><th>Destino</th><th>Protocolo</th><th>Info</th>" +
        (cap.enlace ? "" : "<th>Tramo</th>") + "</tr></thead>";
      var tb = document.createElement("tbody");
      var columnas = cap.enlace ? 5 : 6;
      function fila(p, k) {
        var t = p.t;
        var tr = document.createElement("tr");
        tr.className = (p.n === cap.sel ? "sel " : "") + "p-" + transporteDe(t).toLowerCase();
        tr.tabIndex = 0;
        tr.setAttribute("aria-rowindex", String(k + 2));
        tr.setAttribute("aria-selected", String(p.n === cap.sel));
        tr.setAttribute("data-foco", "cap-" + p.n);
        tr.innerHTML = "<td>" + p.n + "</td><td>" + escapar(t.ipOrigen) + "</td><td>" + escapar(t.ipDestino) + "</td><td>" +
          escapar(t.protocolo || "ICMP") + "</td><td>" +
          (p.vlan ? "<span class='etq'" + (colorVlan(p.vlan) ? " style='border-left-color:" + colorVlan(p.vlan) + "'" : "") + ">[VLAN " + p.vlan + "]</span> " : "") +
          escapar(t.info || t.mensaje || "") + "</td>" +
          (cap.enlace ? "" : "<td>" + escapar(nombreDe(t.de.dispositivo) + " → " + nombreDe(t.a.dispositivo) + (t.medio === "internet" ? " (cruza internet)" : "")) + "</td>");
        function elegir() { cap.sel = p.n; cap.focoPendiente = "cap-" + p.n; renderInferior(); resaltarTrama(t); }
        tr.addEventListener("click", elegir);
        tr.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); elegir(); }
        });
        return tr;
      }
      if (visibles.length <= CAPTURA_SIN_VENTANA) {
        visibles.forEach(function (p, k) { tb.appendChild(fila(p, k)); });
        cap.focoPendiente = null;
      } else {
        ventanaCaptura(cont, tabla, tb, visibles, fila, columnas);
      }
      // Con las flechas se pasa de un paquete a otro (también a los que todavía no se dibujaron).
      tb.addEventListener("keydown", function (ev) {
        var paso = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[ev.key];
        if (ev.key === "Home") { paso = -visibles.length; } else if (ev.key === "End") { paso = visibles.length; }
        var actual = document.activeElement && document.activeElement.getAttribute("aria-rowindex");
        if (!paso || !actual) { return; }
        ev.preventDefault();
        var k = Math.max(0, Math.min(visibles.length - 1, Number(actual) - 2 + paso));
        var destino = visibles[k];
        if (tabla._mostrar) { tabla._mostrar(k); }
        var tr = tb.querySelector("[data-foco='cap-" + destino.n + "']");
        if (tr) { tr.focus(); }
      });
      tabla.appendChild(tb);
      cont.appendChild(tabla);
    }
    lista.appendChild(cont);
    cuerpo.appendChild(lista);
    var lado = el("div", "lado");
    var elegido = cap.paquetes.filter(function (p) { return p.n === cap.sel; })[0];
    lado.appendChild(el("div", "detallecap", elegido
      ? "<b>Paquete " + elegido.n + "</b>" + detalleCapas(elegido.t, elegido.vlan)
      : "<span class='tenue'>Tocá un paquete para ver sus capas: la trama, el paquete IP, el segmento y los datos de la aplicación.</span>"));
    cuerpo.appendChild(lado);
    c.appendChild(cuerpo);
  }

  // Si el portapapeles no está disponible, el texto queda seleccionado en
  // pantalla para copiarlo a mano.
  function mostrarTextoCopiable(c, texto) {
    var ta = document.createElement("textarea");
    ta.value = texto; ta.rows = 6; ta.style.width = "100%";
    ta.setAttribute("aria-label", "Registro para copiar");
    c.appendChild(ta); ta.select();
    registrar("registro", "El portapapeles falló: el texto quedó seleccionado abajo.");
  }

  /* ---------------- Resultado: reposo, ping, verificación ---------------- */

  /* ---------------- Transmitir a la vez (CSMA/CD) ---------------- */

  // Los equipos que envían tramas propias: ni conmutadores ni la nube.
  function equiposQueTransmiten() {
    return (S.topologia.dispositivos || []).filter(function (d) { return !Motor.esConmutador(d) && !Motor.esSplitter(d) && d.tipo !== "internet"; });
  }

  function dominiosDeColision() {
    try { return S.estado ? Motor.dominios(S.estado).colision : []; } catch (e) { return []; }
  }

  function cuelgaDeHub(dominio) {
    return dominio.dispositivos.some(function (id) { var d = buscarDisp(id); return d && Motor.esHub(d); });
  }

  // Los que hoy pueden transmitir (encendidos y con un enlace que pasa); si no hay ninguno, todos.
  function preferirActivos(lista) {
    var activos = S.estado ? lista.filter(function (d) { return Motor.puedeTransmitir(S.estado, d.id); }) : [];
    return activos.length ? activos : lista;
  }

  function equipoInicialColision(emisores) {
    function vale(id) { return emisores.some(function (d) { return d.id === id; }); }
    if (S.origenElegido && vale(S.origenElegido)) { return S.origenElegido; }
    if (S.seleccionado && vale(S.seleccionado)) { return S.seleccionado; }
    var activos = preferirActivos(emisores);
    var enHub = null;
    dominiosDeColision().filter(cuelgaDeHub).forEach(function (dom) {
      dom.dispositivos.forEach(function (id) { if (!enHub && activos.some(function (d) { return d.id === id; })) { enHub = id; } });
    });
    return enHub || (activos[0] ? activos[0].id : "");
  }

  // Un equipo que comparta el dominio de colisión de A (primero, el de un hub): ahí la prueba muestra algo.
  function companeroDeColision(idA, emisores) {
    var doms = dominiosDeColision().filter(function (d) { return d.dispositivos.indexOf(idA) >= 0; });
    doms.sort(function (x, y) { return (cuelgaDeHub(y) ? 1 : 0) - (cuelgaDeHub(x) ? 1 : 0); });
    var candidatos = preferirActivos(emisores.filter(function (d) { return d.id !== idA; }));
    for (var i = 0; i < doms.length; i++) {
      for (var j = 0; j < candidatos.length; j++) {
        if (doms[i].dispositivos.indexOf(candidatos[j].id) >= 0) { return candidatos[j].id; }
      }
    }
    return candidatos[0] ? candidatos[0].id : "";
  }

  function resumenColision(res) {
    if (res.resultado === "colision") {
      return "Las dos tramas llegaron después de " + res.colisiones + (res.colisiones === 1 ? " colisión." : " colisiones.");
    }
    if (res.resultado === "sin-colision") {
      return res.ruta.length > 2 ? "Sin colisión: cada equipo está en su propio dominio."
        : "Sin colisión: es un enlace punto a punto en full dúplex.";
    }
    if (res.resultado === "csma-ca") { return "Wi-Fi: las colisiones se evitan (CSMA/CA)."; }
    return "No comparten el medio: sus tramas no se cruzan.";
  }

  function tarjetaColision(res) {
    var a = nombreDe(S.ultimo.a), b = nombreDe(S.ultimo.b);
    var html = "<b>" + (res.resultado === "colision" || res.resultado === "sin-colision" ? "✓ " : "") + escapar(resumenColision(res)) + "</b>";
    if (res.intentos.length) {
      html += "<table class='intentos'><caption>Espera elegida tras cada colisión, en ranuras</caption><tr><th>Colisión</th><th>Entre</th><th>" +
        escapar(a) + "</th><th>" + escapar(b) + "</th></tr>" +
        res.intentos.map(function (i) {
          return "<tr" + (i.colision ? " class='choca'" : "") + "><td>" + i.n + "</td><td>0 y " + i.rango + "</td><td>" + i.esperaA +
            "</td><td>" + i.esperaB + "</td></tr>";
        }).join("") + "</table>";
    }
    return el("div", res.resultado === "colision" ? "banda-ok conperdida" : "banda-ok", html);
  }

  // La animación de la prueba: una fase por evento del Motor. Mismo manejo que la del DORA.
  // `dibujada` guarda la fase y el avance del último cuadro, para rehacerlo si se mueven equipos.
  var colAnim = { token: 0, activo: false, pausado: false, res: null, i: 0, t: 0, paso: null, dibujada: null };
  var COLOR_ESTACION = { a: "var(--sim-an-pedido)", b: "var(--sim-an-equipob)" };

  function avisarEstadoColision() {
    if (!S.raiz) { return; }
    var b = S.raiz.querySelector('[data-foco="pausa-col"]');
    if (b) { b.textContent = colAnim.pausado ? "\u25B6 Reanudar" : "\u23F8 Pausar"; }
  }

  // Resalta el paso de la fase en curso: el último que apunta a ella o a una anterior.
  function marcarPasoColision(i) {
    if (!S.raiz) { return; }
    var filas = S.raiz.querySelectorAll(".recorrido [data-evento]");
    var actual = null;
    Array.prototype.forEach.call(filas, function (f) {
      f.classList.remove("actual");
      if (i >= 0 && Number(f.getAttribute("data-evento")) <= i) { actual = f; }
    });
    if (!actual) { colAnim.paso = null; return; }
    actual.classList.add("actual");
    // Al cambiar de paso, la lista lo trae a la vista (sin mover la página); después se puede recorrer a mano.
    if (colAnim.paso === actual) { return; }
    colAnim.paso = actual;
    var lista = actual.parentNode;
    var fila = actual.getBoundingClientRect(), caja = lista.getBoundingClientRect();
    if (fila.top < caja.top || fila.bottom > caja.bottom) { lista.scrollTop += fila.top - caja.top - 4; }
  }

  function detenerColision() {
    if (!colAnim) { return; }
    colAnim.token++;
    colAnim.activo = false;
    colAnim.pausado = false;
    colAnim.dibujada = null;
    marcarPasoColision(-1);
    avisarEstadoColision();
  }

  function puntosDeRuta(ids) {
    return ids.map(buscarDisp).filter(Boolean).map(function (d) { return { x: d.x, y: d.y - 30 }; });
  }

  // Cada tramo que la animación recorre sigue teniendo sus dos equipos y su cable.
  function rutasVigentes(res) {
    var enlaces = (S.topologia && S.topologia.enlaces) || [];
    function unidos(x, y) {
      return enlaces.some(function (e) {
        return (e.a.dispositivo === x && e.b.dispositivo === y) || (e.a.dispositivo === y && e.b.dispositivo === x);
      });
    }
    return (res.eventos || []).every(function (e) {
      return (e.rutas || []).every(function (r) {
        var ids = r.ids || r;
        return ids.every(function (id, i) { return !!buscarDisp(id) && (i === 0 || unidos(ids[i - 1], id)); });
      });
    });
  }

  // Si al editar la red desaparece algo de la última prueba (un equipo o un cable), se la descarta.
  // Las fallas en vivo no la descartan: no cambian el diseño.
  function descartarColisionObsoleta() {
    var u = S.ultimo;
    if (!u || !u.colision) { return; }
    if (buscarDisp(u.a) && buscarDisp(u.b) && rutasVigentes(u.res)) { return; }
    limpiarAnim();
    S.ultimo = null;
  }

  function puntoEnRuta(puntos, avance) {
    if (puntos.length < 2) { return puntos[0]; }
    var tramos = puntos.length - 1;
    var pos = Math.max(0, Math.min(avance, 1)) * tramos;
    var i = Math.min(Math.floor(pos), tramos - 1);
    var f = pos - i;
    return { x: puntos[i].x + (puntos[i + 1].x - puntos[i].x) * f, y: puntos[i].y + (puntos[i + 1].y - puntos[i].y) * f };
  }

  function nodoAnim(etiquetaSvg, atributos, texto) {
    var n = document.createElementNS("http://www.w3.org/2000/svg", etiquetaSvg);
    Object.keys(atributos).forEach(function (k) { pintarSvg(n, k, atributos[k]); });
    if (texto !== undefined) { n.textContent = texto; }
    S.capaAnim.appendChild(n);
    return n;
  }

  function puntoColision(p, color, dx, dy) {
    if (!p) { return; }
    nodoAnim("circle", { r: 7, fill: color, stroke: "var(--sim-fondo)", "stroke-width": 2, cx: p.x + (dx || 0), cy: p.y + (dy || 0), "class": "paquete-col" });
  }

  function rotuloColision(x, y, texto, color) {
    nodoAnim("text", { x: x, y: y, "text-anchor": "middle", "font-size": 14, "font-weight": 700, fill: color, stroke: "var(--sim-fondo)",
      "stroke-width": 3, "paint-order": "stroke", "class": "rotulo-col" }, texto);
  }

  // `sinMarcar`: sólo se rehace el dibujo (al mover equipos); la lista de pasos no se toca ni se desplaza.
  function dibujarFaseColision(i, avance, sinMarcar) {
    var res = colAnim.res;
    var e = res && res.eventos[i];
    if (!e || !S.capaAnim) { return; }
    vaciarCapaAnim();
    colAnim.dibujada = { i: i, avance: avance };
    if (e.tipo === "envio" || e.tipo === "duplex") {
      e.rutas.forEach(function (r) {
        // En full dúplex las dos señales se cruzan: van apenas separadas para que se vean las dos.
        var corr = e.tipo === "duplex" ? (r.quien === "a" ? -7 : 7) : 0;
        puntoColision(puntoEnRuta(puntosDeRuta(r.ids), avance), COLOR_ESTACION[r.quien], 0, corr);
      });
    } else if (e.tipo === "colision") {
      e.rutas.forEach(function (ids) { puntoColision(puntoEnRuta(puntosDeRuta(ids), avance), "var(--sim-an-cierre)"); });
      var hub = buscarDisp(e.en);
      if (hub) {
        nodoAnim("text", { x: hub.x, y: hub.y - 22, "text-anchor": "middle", "font-size": 40, fill: "var(--sim-mal)", stroke: "var(--sim-fondo)",
          "stroke-width": 2, "paint-order": "stroke", "class": "choque-col" }, "\u2737");
        rotuloColision(hub.x, hub.y - 66, "Colisión " + e.numero + " · jam", "var(--sim-mal)");
      }
    } else if (e.tipo === "espera") {
      [["a", res.a, e.esperaA], ["b", res.b, e.esperaB]].forEach(function (q) {
        var d = buscarDisp(q[1]);
        if (!d) { return; }
        // La cuenta baja con el tiempo de la fase, a la par en las dos estaciones.
        var quedan = Math.max(0, q[2] - Math.floor(avance * Math.max(e.esperaA, e.esperaB, 1)));
        rotuloColision(d.x, d.y - 40, "espera " + q[2] + (avance > 0 && avance < 1 && q[2] ? " (" + (quedan === 1 ? "queda " : "quedan ") + quedan + ")" : ""), COLOR_ESTACION[q[0]]);
      });
    } else if (e.tipo === "entrega") {
      e.rutas.forEach(function (ids) { puntoColision(puntoEnRuta(puntosDeRuta(ids), avance), COLOR_ESTACION[e.quien]); });
      var destino = buscarDisp(e.destino);
      if (destino && avance >= 1) { rotuloColision(destino.x, destino.y - 52, "\u2713 la recibe", "var(--sim-ok)"); }
    }
    if (!sinMarcar) { marcarPasoColision(i); }
  }

  // Cuánto dura cada fase, en pasos de la velocidad elegida.
  function duracionFase(e) {
    var tramos = 1;
    (e.rutas || []).forEach(function (r) { tramos = Math.max(tramos, (r.ids || r).length - 1); });
    if (e.tipo === "espera") { return 2 + Math.min(Math.max(e.esperaA, e.esperaB), 8) * 0.3; }
    return tramos + 0.6;
  }

  function arrancarColision() {
    var miToken = ++colAnim.token;
    colAnim.activo = true;
    var ultimo = null;
    function cuadro(t) {
      if (miToken !== colAnim.token || !colAnim.activo) { return; }
      try {
        if (ultimo === null) { ultimo = t; }
        if (!colAnim.pausado) { colAnim.t += Math.min(t - ultimo, 100) * animador.velocidad; }
        ultimo = t;
        var e = colAnim.res.eventos[colAnim.i];
        var total = duracionFase(e) * msVelocidad();
        // Los últimos 0,6 pasos de cada fase quedan quietos, para poder leerla.
        var movimiento = total - 0.6 * msVelocidad();
        dibujarFaseColision(colAnim.i, Math.min(colAnim.t / movimiento, 1));
        if (colAnim.t >= total) {
          if (colAnim.i + 1 >= colAnim.res.eventos.length) { colAnim.activo = false; return; }
          colAnim.i += 1;
          colAnim.t = 0;
        }
      } catch (err) {
        detenerColision();
        registrar("animacion", "Error en animación: " + err.message);
        return;
      }
      requestAnimationFrame(cuadro);
    }
    requestAnimationFrame(cuadro);
  }

  // Prepara la capa del lienzo para la prueba, cancelando cualquier otra animación.
  function tomarLienzo(res) {
    detenerColision();
    detenerDhcp();
    animador.detener();
    S.animToken++;
    vaciarCapaAnim();
    colAnim.res = res;
    colAnim.i = 0;
    colAnim.t = 0;
  }

  function animarColision(res) {
    tomarLienzo(res);
    if (!res || !res.eventos || !res.eventos.length) { return; }
    if (sinAnimacion()) {
      // Sin animación: queda a la vista la primera colisión (o el envío, si no la hay).
      var i = 0;
      res.eventos.some(function (e, k) { if (e.tipo === "colision") { i = k; return true; } return false; });
      colAnim.i = i;
      dibujarFaseColision(i, res.eventos[i].tipo === "duplex" ? 0.5 : 1);
      return;
    }
    arrancarColision();
  }

  // Clic en un paso: la animación sigue desde su fase.
  function irAFaseColision(res, i) {
    if (!res || i < 0 || i >= res.eventos.length) { return; }
    tomarLienzo(res);
    colAnim.i = i;
    if (sinAnimacion()) { dibujarFaseColision(i, res.eventos[i].tipo === "duplex" ? 0.5 : 1); return; }
    dibujarFaseColision(i, 0);
    arrancarColision();
    avisarEstadoColision();
  }

  function controlesColision(res) {
    var ctl = {
      get pausado() { return colAnim.pausado; },
      get velocidad() { return animador.velocidad; },
      alternarPausa: function () {
        if (colAnim.activo) { colAnim.pausado = !colAnim.pausado; }
        avisarEstadoColision();
      },
      repetir: function () { animarColision(res); },
      establecerVelocidad: function (f) { animador.establecerVelocidad(f); }
    };
    var hayChoque = res.eventos.some(function (e) { return e.tipo === "colision"; });
    return controlesAnimacion(ctl, "pausa-col", hayChoque ? ["equipoA", "equipoB", "choque", "jam"] : ["equipoA", "equipoB"]);
  }

  function renderResultado() {
    var cont = el("div", "simres");
    if (S.panelRes === "verificacion" && S.ultimaVerif) { return renderVerificacion(cont); }
    if (!S.ultimo) {
      cont.appendChild(el("div", "vacio",
        "<b>Elegí un origen y un destino, y apretá Ping</b>" +
        "Vas a ver el recorrido paso a paso: cada cosa que el sistema operativo verifica antes de mandar el paquete. " +
        "Si algo falla, acá se indica cuál de esos pasos se rompió y por qué.<br>" +
        "Antes de configurar una IP, mirá la pestaña <b style='display:inline;font-size:inherit'>Cálculo de subred</b>."));
      return cont;
    }
    var res = S.ultimo.res;
    cont.appendChild(renderRecorrido(res));
    var lado = el("div", "lado");
    // Con el resultado a la vista, la consola va en su propia columna, sea un
    // éxito o un diagnóstico: debajo de la tarjeta quedaba fuera de la vista.
    var conConsola = false;
    if (S.ultimo.colision) {
      lado.appendChild(res.exito ? tarjetaColision(res) : renderDiagnostico(res.diagnostico));
      conConsola = true;
    } else if (S.ultimo.conexion) {
      // El socket y los segmentos, uno por línea: → del cliente, ← del servidor.
      var lineas = (res.segmentos || []).map(function (x) {
        var flecha = x.de === "cliente" ? "→" : "←";
        var cab = x.protocolo === "udp" ? "UDP" : x.flags;
        var numeros = x.protocolo === "tcp" ? " seq=" + x.seq + (x.ack ? " ack=" + x.ack : "") : "";
        return escapar(flecha + " " + cab + " " + x.puertoOrigen + "→" + x.puertoDestino + numeros + (x.datos ? " «" + x.datos + "»" : ""));
      });
      if (res.exito) {
        var sk = res.socket;
        lado.appendChild(el("div", "banda-ok",
          "<b>✓ " + escapar(res.servicio) + ": conexión " + (S.ultimo.protocolo === "tcp" ? "establecida y cerrada" : "por datagramas") + "</b>" +
          "<div>Socket: " + escapar(sk.cliente) + " ↔ " + escapar(sk.servidor) +
          (sk.vistoPorServidor !== sk.cliente ? " · el servidor la ve desde " + escapar(sk.vistoPorServidor) + " (NAT)" : "") + "</div>" +
          "<div class='segmentos'>" + lineas.join("<br>") + "</div>"));
        conConsola = true;
      } else {
        var dgC = renderDiagnostico(res.diagnostico);
        if (lineas.length) { dgC.appendChild(el("div", "segmentos", lineas.join("<br>"))); }
        lado.appendChild(dgC);
        conConsola = true;
      }
    } else if (S.ultimo.dns && res.exito) {
      // Respuesta como la de nslookup: quién respondió, si es autoritativa
      // y los registros, con la cadena de CNAME.
      var resp = res.respuesta;
      lado.appendChild(el("div", "banda-ok",
        "<b>✓ " + escapar(S.ultimo.destino) + " (" + escapar(S.ultimo.tipo) + ")</b>" +
        "<div>Servidor: " + escapar(resp.servidor) + " · " +
        (resp.autoritativa ? "respuesta autoritativa" : "respuesta no autoritativa" + (resp.desdeCache ? ", desde la caché" : "")) + "</div>" +
        "<div class='ruta'>" + resp.registros.map(function (x) { return escapar(textoRegistroUI(x)); }).join("<br>") + "</div>"));
      conConsola = true;
    } else if (res.exito && S.ultimo.qos && S.ultimo.qos.diagnostico) {
      // El camino existe, pero se perdieron todos los paquetes (D32).
      lado.appendChild(renderDiagnostico(S.ultimo.qos.diagnostico));
      conConsola = true;
    } else if (res.exito) {
      var r = res.respuestas[0] || { ms: 1, ttl: 64 };
      var ruta = rutaNombres(res);
      var q = S.ultimo.qos && S.ultimo.qos.cantidad > 1 ? S.ultimo.qos.estadisticas : null;
      lado.appendChild(el("div", q && q.perdidos ? "banda-ok conperdida" : "banda-ok",
        (q
          ? "<b>✓ Volvieron " + q.recibidos + " de " + q.enviados + " paquetes" + (q.perdidos ? " (" + q.porcentajePerdida + " % de pérdida)" : "") + ".</b>" +
            "<div>Mínimo " + q.minimo + " ms · media " + q.promedio + " ms · máximo " + q.maximo + " ms" +
            (q.maximo > q.minimo ? " · variación (jitter) " + (q.maximo - q.minimo) + " ms" : "") + "</div>"
          : "<b>✓ El eco volvió en " + r.ms + " ms.</b>") +
        "<div class='ruta'>" + escapar(ruta.join(" → ")) + " · " + cantidadSaltos(res) + " saltos · TTL " + r.ttl + "</div>"));
      conConsola = true;
    } else {
      lado.appendChild(renderDiagnostico(res.diagnostico));
      conConsola = true;
    }
    cont.appendChild(lado);
    if (conConsola) {
      var col = el("div", "colconsola");
      col.appendChild(renderConsola());
      cont.appendChild(col);
    }
    return cont;
  }

  function textoRegistroUI(x) {
    return x.nombre + "  " + x.tipo + "  " + (x.tipo === "MX" && x.prioridad !== undefined ? x.prioridad + " " : "") + x.valor;
  }

  function renderDiagnostico(dg) {
    if (!dg) { return el("div", "diagnostico", "<span class='tit'>El ping falló sin diagnóstico.</span>"); }
    var caja = el("div", "diagnostico",
      "<span class='tit'>" + escapar(dg.titulo) + "</span>" +
      (dg.codigo && dg.codigo !== "ENTRADA" ? "<span class='cod' title='Código del diagnóstico'>" + escapar(dg.codigo) + "</span>" : "") +
      "<div>" + escapar(dg.explicacion) + "</div>" +
      "<div class='rev'><b>Sugerencia:</b> " + escapar(dg.sugerencia) + "</div>");
    var bReal = botonDnsReal();
    if (bReal) { caja.appendChild(bReal); }
    var origen = S.ultimo && S.ultimo.origen;
    if (origen && buscarDisp(origen) && dg.codigo !== "ENTRADA") {
      var bIr = boton("Ir a configurar " + nombreDe(origen), "irconfig");
      bIr.addEventListener("click", function () {
        seleccionar(origen);
        if (esCelular()) { abrirHoja("configurar"); return; }
        var primero = S.prop.querySelector("input,select");
        if (primero) { try { primero.focus(); } catch (e) { /* se sigue igual */ } }
      });
      caja.appendChild(bIr);
    }
    return caja;
  }

  function resumenPaso(p) {
    var lineas = String(p.detalle || "").split("\n").filter(function (l) { return l.trim() !== ""; });
    return lineas.length ? lineas[lineas.length - 1].trim() : "";
  }

  var PASOS_CLAVE = /^(Consultar al servidor DNS|Responder (con autoridad|desde la caché|al cliente)|Decidir si el destino|Buscar ruta|Traducir la dirección|Llegar a internet|Comprobar que la respuesta|(Respuesta: )?(Subida por turnos|Bajada en difusión))/;

  // «Capa 2 · Enlace», con el nombre TCP/IP y la unidad de datos al pasar
  // el mouse. Los pasos de configuración no son de ninguna capa.
  function etiquetaCapa(capa) {
    var c = capa && Motor.CAPAS ? Motor.CAPAS[capa] : null;
    if (!c) { return ""; }
    return "<span class='capa' title='" + escapar("Modelo OSI: capa " + capa + ", " + c.osi + ". Modelo TCP/IP: " + c.tcpip +
      ". Lo que viaja: " + c.pdu + ".") + "'>Capa " + capa + " · " + escapar(c.osi) + "</span>";
  }

  var PALABRA_MEDIO = { ethernet: "cobre", fibra: "fibra", wireless: "inalámbrico", internet: "internet (cruza las redes de los proveedores)" };

  // Cable resaltado mientras se señala una trama: el tramo completo, con
  // los switches que cruza.
  function resaltarTrama(t) {
    quitarResalteTrama();
    if (!S.capaAnim) { return; }
    var svgNS = "http://www.w3.org/2000/svg";
    var g = document.createElementNS(svgNS, "g");
    g.setAttribute("class", "resalte-trama");
    g._trama = t;
    (t.enlaces || []).forEach(function (id) {
      var e = buscarEnlace(id);
      var tr = e && tramoEnlace(e, e.a.dispositivo);
      if (!tr) { return; }
      var l = nodoTrazo(tr);
      pintarSvg(l, "stroke", "var(--sim-resalte)"); l.setAttribute("stroke-width", "7");
      l.setAttribute("stroke-linecap", "round"); l.setAttribute("opacity", "0.75");
      g.appendChild(l);
    });
    S.capaAnim.appendChild(g);
  }

  function quitarResalteTrama() {
    if (!S.capaAnim) { return; }
    var viejos = S.capaAnim.querySelectorAll(".resalte-trama");
    for (var i = 0; i < viejos.length; i++) { viejos[i].parentNode.removeChild(viejos[i]); }
  }

  // Una línea por trama: quién la manda, a quién, por qué medio, qué
  // switches cruza sin cambiarla, y qué cambió respecto del salto anterior.
  function renderTramas(res, lista) {
    var tramas = res.tramas || [];
    lista.appendChild(el("p", "nota-ttl", "Cada línea es una trama entre dos equipos IP; adentro va el paquete IP con el mensaje ICMP. " +
      "TTL: cuántos routers más puede cruzar el paquete (cada router le resta uno)."));
    var anterior = {};
    var cuenta = { ida: 0, vuelta: 0 };
    tramas.forEach(function (t, iTrama) {
      cuenta[t.sentido] += 1;
      var prev = anterior[t.sentido];
      var cambiaMac = !prev || prev.macOrigen !== t.macOrigen || prev.macDestino !== t.macDestino;
      var cambiaIp = prev && (prev.ipOrigen !== t.ipOrigen || prev.ipDestino !== t.ipDestino);
      var cambiaTtl = prev && prev.ttl !== t.ttl;
      var partes = [escapar(nombreDe(t.de.dispositivo)) + " → " + escapar(nombreDe(t.a.dispositivo))];
      if (t.medio) { partes.push("por " + (PALABRA_MEDIO[t.medio] || escapar(t.medio))); }
      if (t.vlan) {
        var cv = colorVlan(t.vlan);
        var cablesEtq = (t.etiquetadaEn || []).map(function (id) { var en = buscarEnlace(id); return escapar(en ? nombreCable(en) : id); });
        partes.push("<span class='etq'" + (cv ? " style='border-left-color:" + cv + "'" : "") + ">etiqueta 802.1Q: " + escapar(textoVlan(t.vlan)) + "</span>" +
          (cablesEtq.length ? " en " + (cablesEtq.length > 1 ? "los cables " : "el cable ") + cablesEtq.join(" y ") : ""));
      }
      if (t.atraviesa && t.atraviesa.length) {
        var hubs = t.atraviesa.filter(function (id) { var x = buscarDisp(id); return x && x.tipo === "switch-l2" && x.modelo === "hub"; });
        partes.push("pasa por " + t.atraviesa.map(function (id) { return escapar(nombreDe(id)); }).join(" y ") +
          (t.atraviesa.length > 1 ? ", que no cambian" : ", que no cambia") + (t.vlan ? " las direcciones de la trama" : " la trama") +
          (hubs.length ? " (" + (hubs.length > 1 ? "los hubs la repiten" : "el hub la repite") + " por todos sus puertos)" : ""));
      }
      if (prev) {
        var cambia = [], queda = [];
        (cambiaMac ? cambia : queda).push("MAC");
        (cambiaIp ? cambia : queda).push("IP");
        (cambiaTtl ? cambia : queda).push("TTL");
        function enumerar(l) { return l.length > 1 ? l.slice(0, -1).join(", ") + " y " + l[l.length - 1] : l[0]; }
        partes.push((cambia.length ? "<span class='cambia'>cambia: " + enumerar(cambia) + "</span>" : "") +
          (cambia.length && queda.length ? " · " : "") +
          (queda.length ? "<span class='queda'>se mantiene: " + enumerar(queda) + "</span>" : ""));
      }
      partes.push("TTL " + t.ttl);
      var fila = el("div", "trama",
        "<span class='sent'>" + (t.sentido === "ida" ? "Ida " : "Vuelta ") + cuenta[t.sentido] + "</span>" + partes.join(" · "));
      fila.tabIndex = 0;
      fila.setAttribute("data-trama", String(iTrama));
      fila.setAttribute("role", "button");
      fila.title = "Clic para ver esta trama en la animación";
      fila.addEventListener("click", function () { animador.irATrama(iTrama); });
      fila.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); animador.irATrama(iTrama); }
      });
      fila.addEventListener("mouseenter", function () { resaltarTrama(t); });
      fila.addEventListener("focus", function () { resaltarTrama(t); });
      fila.addEventListener("mouseleave", quitarResalteTrama);
      fila.addEventListener("blur", quitarResalteTrama);
      lista.appendChild(fila);
      if (S.verEncabezados) {
        // Las capas anidadas: la trama contiene al paquete, que contiene al
        // mensaje. Lo que cambió respecto de la trama anterior, resaltado.
        function campo(texto, cambio) { return cambio ? "<mark>" + escapar(texto) + "</mark>" : escapar(texto); }
        lista.appendChild(el("div", "",
          "<span class='enc' title='Capa 2: trama'><b>Trama</b>MAC " + campo(t.macOrigen || "?", cambiaMac) + " → " +
          campo(t.macDestino || "?", cambiaMac) + (t.vlan ? " · 802.1Q: " + escapar(textoVlan(t.vlan)) : "") +
          "<span class='enc' title='Capa 3: paquete'><b>Paquete IP</b>" + campo(t.ipOrigen, cambiaIp) + " → " + campo(t.ipDestino, cambiaIp) +
          " · TTL " + campo(String(t.ttl), cambiaTtl) +
          "<span class='enc' title='Va dentro del paquete IP'><b>ICMP</b>" + escapar(t.mensaje.replace("ICMP ", "")) + "</span></span></span>"));
      }
      anterior[t.sentido] = t;
    });
    marcarTramaActual(animador.tramaActual());
  }

  function marcarTramaActual(idxTrama) {
    if (!S.raiz) { return; }
    var filas = S.raiz.querySelectorAll(".recorrido .trama");
    for (var i = 0; i < filas.length; i++) {
      filas[i].classList.toggle("actual", idxTrama >= 0 && filas[i].getAttribute("data-trama") === String(idxTrama));
    }
  }

  // Pausa, repetir y velocidad; sirven al animador de paquetes y al del DORA.
  // `ctl` expone pausado, velocidad, alternarPausa, repetir y establecerVelocidad.
  function controlesAnimacion(ctl, clave, leyenda) {
    var caja = el("span", "ctl-anim", "");
    var bPausa = boton(ctl.pausado ? "\u25B6 Reanudar" : "\u23F8 Pausar");
    bPausa.setAttribute("data-foco", clave);
    bPausa.addEventListener("click", function () { ctl.alternarPausa(); });
    var bRep = boton("\u21BB Repetir");
    bRep.setAttribute("data-foco", clave.replace("pausa", "repetir"));
    bRep.addEventListener("click", function () { ctl.repetir(); });
    var sel = document.createElement("select");
    sel.setAttribute("aria-label", "Velocidad de la animación");
    [0.5, 1, 2, 4].forEach(function (f) {
      var o = document.createElement("option");
      o.value = String(f); o.textContent = "\u00D7" + f;
      if (f === ctl.velocidad) { o.selected = true; }
      sel.appendChild(o);
    });
    sel.addEventListener("change", function () { ctl.establecerVelocidad(Number(sel.value)); });
    caja.appendChild(bPausa); caja.appendChild(bRep); caja.appendChild(sel);
    (leyenda || []).forEach(function (k) {
      caja.appendChild(el("span", "ley", "<i style='background:" + ROTULO_TRAMA[k][0] + "'></i>" + ROTULO_TRAMA[k][1]));
    });
    return caja;
  }

  function pasoDeAnimacion(linea, res, i) {
    linea.setAttribute("data-evento", String(i));
    linea.setAttribute("role", "button");
    linea.tabIndex = 0;
    linea.title = "Clic para ver este momento en la animación";
    linea.addEventListener("click", function () { irAFaseColision(res, i); });
    linea.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); irAFaseColision(res, i); }
    });
  }

  function renderRecorrido(res) {
    var caja = el("div", "recorrido");
    var pasos = res.pasos || [];
    var fallo = -1;
    pasos.forEach(function (p, i) { if (!p.ok && fallo < 0) { fallo = i; } });
    var tramas = res.tramas || [];
    var enTramas = S.verTramas && tramas.length > 0;
    // «Transmitir a la vez» trae eventos: sus pasos se animan y no son verificaciones.
    var esColision = !!res.eventos;
    var cab = el("div", "cab", "<span>" + (enTramas ? "Cómo viaja el paquete" : "Recorrido paso a paso") + "</span>");
    if (enTramas) {
      cab.appendChild(el("span", "", tramas.length + (tramas.length === 1 ? " trama" : " tramas")));
    } else if (esColision) {
      if (res.exito) {
        cab.appendChild(el("span", res.colisiones ? "mal" : "ok", res.colisiones
          ? res.colisiones + (res.colisiones === 1 ? " colisión" : " colisiones")
          : { "csma-ca": "CSMA/CA", "separados": "no comparten el medio" }[res.resultado] || "sin colisión"));
      }
    } else if (res.exito) {
      cab.appendChild(el("span", "ok", pasos.length + " de " + pasos.length + " verificaciones correctas"));
    } else if (fallo >= 0) {
      cab.appendChild(el("span", "mal", "se detuvo en el paso " + pasos[fallo].n));
    }
    caja.appendChild(cab);
    var lista = el("div", "pasos");
    var visibles = [];
    if (enTramas) {
      renderTramas(res, lista);
    } else if (!pasos.length) {
      var sinPasos = "No se recorrió ningún paso.";
      if (esColision && res.diagnostico) { sinPasos = "La prueba no se hizo: " + escapar(res.diagnostico.titulo) + "."; }
      else if (res.diagnostico && res.diagnostico.codigo === "ENTRADA") { sinPasos = "No se recorrió ningún paso: la dirección de destino no es válida."; }
      lista.appendChild(el("p", "", sinPasos));
    } else if (S.verTodos) {
      visibles = pasos;
    } else if (res.exito) {
      visibles = pasos.filter(function (p) { return PASOS_CLAVE.test(p.titulo); });
      // En el resumen, la subida y la bajada de GPON se explican una vez, no otra con la respuesta.
      visibles = visibles.filter(function (p) {
        return !(/\(GPON\)$/.test(p.titulo) && p.titulo.indexOf("Respuesta: ") === 0 &&
          visibles.some(function (q) { return "Respuesta: " + q.titulo === p.titulo; }));
      });
    } else {
      visibles = pasos.slice(Math.max(0, fallo - 1), fallo + 1);
    }
    visibles.forEach(function (p) {
      if (p.ok) {
        var resumen = resumenPaso(p);
        var evento = esColision && p.evento !== undefined ? res.eventos[p.evento] : null;
        var choca = !!evento && evento.tipo === "colision";
        var linea = el("div", choca ? "linpaso choca" : "linpaso",
          "<span class='marca' aria-hidden='true'>" + (choca ? "\u2737" : (esColision ? "•" : "✓")) + "</span>" + etiquetaCapa(p.capa) +
          "<b>" + p.n + ".</b> " + escapar(p.titulo) + (resumen ? " — " + escapar(resumen) : ""));
        if (evento) { pasoDeAnimacion(linea, res, p.evento); }
        lista.appendChild(linea);
      } else {
        var f = el("div", "pasofallo",
          "<span class='marca' aria-hidden='true'>✗</span>" + etiquetaCapa(p.capa) + "<b>" + p.n + ". " + escapar(p.titulo) + "</b>");
        var pre = document.createElement("pre");
        // En el resumen van la primera línea del detalle (la cuenta) y la
        // última (la conclusión); los binarios, en "Ver los pasos".
        var det = String(p.detalle || "").split("\n");
        pre.textContent = (S.verTodos || det.length <= 2 ? det : [det[0], det[det.length - 1]]).join("\n");
        f.appendChild(pre);
        lista.appendChild(f);
      }
    });
    caja.appendChild(lista);
    var pie = el("div", "pie");
    if (esColision && res.eventos.length && !sinAnimacion()) { pie.appendChild(controlesColision(res)); }
    if (!res.exito && fallo >= 0 && !S.verTodos && !enTramas) {
      pie.appendChild(el("span", "", "los pasos siguientes no se llegaron a verificar"));
    }
    if (tramas.length && !sinAnimacion()) { pie.appendChild(controlesAnimacion(animador, "pausa", leyendaTramas(tramas))); }
    if (tramas.length) {
      var bTramas = boton(enTramas ? "Ver los pasos" : "Cómo viaja el paquete (" + tramas.length + (tramas.length === 1 ? " trama)" : " tramas)"));
      bTramas.setAttribute("data-foco", "tramas");
      bTramas.addEventListener("click", function () { S.verTramas = !S.verTramas; quitarResalteTrama(); renderInferior(); });
      pie.appendChild(bTramas);
    }
    if (enTramas) {
      var bEnc = boton(S.verEncabezados ? "Ocultar los encabezados" : "Ver los encabezados");
      bEnc.setAttribute("aria-expanded", String(!!S.verEncabezados));
      bEnc.setAttribute("data-foco", "encabezados");
      bEnc.addEventListener("click", function () { S.verEncabezados = !S.verEncabezados; renderInferior(); });
      pie.appendChild(bEnc);
    }
    if (!enTramas && !esColision && (pasos.length > visibles.length || S.verTodos)) {
      var bTodos = boton(S.verTodos ? "Ver resumen" : "Ver los " + pasos.length + " pasos");
      bTodos.setAttribute("data-foco", "todos");
      bTodos.addEventListener("click", function () { S.verTodos = !S.verTodos; renderInferior(); });
      pie.appendChild(bTodos);
    }
    if (pie.childNodes.length) { caja.appendChild(pie); }
    return caja;
  }

  // Requisitos opcionales del diseño libre: el bloque a repartir y los
  // hosts de cada sector. Se guardan en la red (escenario.diseno), así viajan
  // al exportar, y al cambiarlos se vuelve a verificar.
  function guardarRequisito(campo, clave, valor) {
    empujarHistorial();
    var esc = S.topologia.escenario || (S.topologia.escenario = {});
    var diseno = esc.diseno || (esc.diseno = { bloqueBase: null, hosts: {} });
    if (!diseno.hosts) { diseno.hosts = {}; }
    if (campo === "bloque") { diseno.bloqueBase = valor || null; }
    else if (valor) { diseno.hosts[clave] = valor; }
    else { delete diseno.hosts[clave]; }
    reconstruirEstado();
    verificarActual();
  }

  function renderDisenoLibre(inf, cab, lista) {
    var errores = inf.resumen.errores, advertencias = inf.resumen.advertencias;
    cab.appendChild(el("span", errores ? "mal" : "ok", (errores ? errores + (errores === 1 ? " error" : " errores") : "sin errores") +
      (advertencias ? ", " + advertencias + (advertencias === 1 ? " advertencia" : " advertencias") : "")));
    var filaBloque = el("div", "requisito");
    filaBloque.appendChild(el("span", "nota", "Cada puerto de router, con sus switches, es un sector. " +
      "Para controlar también si alcanzan las direcciones, cargá los hosts de cada sector y el bloque:"));
    var inBloque = document.createElement("input");
    inBloque.type = "text"; inBloque.placeholder = "p. ej. 10.45.7.0/24…"; inBloque.value = inf.bloqueBase || "";
    inBloque.addEventListener("change", function () {
      var v = inBloque.value.trim();
      if (v && !/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(v)) { avisar("Escribí el bloque como red/prefijo, por ejemplo 10.45.7.0/24."); return; }
      guardarRequisito("bloque", null, v);
    });
    filaBloque.appendChild(etiqueta("Bloque a repartir (opcional)", inBloque));
    filaBloque.appendChild(inBloque);
    lista.appendChild(filaBloque);
    var grilla = el("div", "sectores");
    lista.appendChild(grilla);
    inf.porSector.forEach(function (sec) {
      var fila = el("div", sec.ok ? "linpaso" : "pasofallo",
        "<span class='marca' aria-hidden='true'>" + (sec.ok ? "✓" : "✗") + "</span><b>" + escapar(sec.sector) + "</b>");
      var inHosts = document.createElement("input");
      inHosts.type = "number"; inHosts.min = "0"; inHosts.className = "hosts";
      inHosts.value = sec.hosts || "";
      inHosts.setAttribute("aria-label", "Hosts que necesita " + sec.sector);
      inHosts.addEventListener("change", function () {
        var n = parseInt(inHosts.value, 10);
        guardarRequisito("hosts", sec.id, isNaN(n) || n <= 0 ? null : n);
      });
      fila.appendChild(document.createTextNode(" "));
      fila.appendChild(inHosts);
      fila.appendChild(el("span", "tenue", " hosts necesarios"));
      sec.hallazgos.forEach(function (h) {
        fila.appendChild(el("div", "", "<small>" + escapar(h.nivel + ": " + h.mensaje) + "</small>"));
      });
      grilla.appendChild(fila);
    });
  }

  function renderVerificacion(cont) {
    var v = S.ultimaVerif;
    var caja = el("div", "recorrido");
    var titulo = v.libre ? "Diseño de la red"
      : (v.vlsm && v.res ? "Diseño VLSM y objetivos" : (v.vlsm ? "Diseño VLSM" : "Objetivos del escenario"));
    var cab = el("div", "cab", "<span>" + titulo + "</span>");
    var lista = el("div", "pasos");
    if (v.error) {
      lista.appendChild(el("p", "", escapar(v.error)));
    }
    if (v.libre) { renderDisenoLibre(v.libre, cab, lista); }
    if (v.vlsm) {
      var errores = v.vlsm.resumen.errores, advertencias = v.vlsm.resumen.advertencias;
      var estado = (errores ? errores + (errores === 1 ? " error" : " errores") : "sin errores") +
        (advertencias ? ", " + advertencias + (advertencias === 1 ? " advertencia" : " advertencias") : "");
      if (v.res) { lista.appendChild(el("div", "", "<b>Diseño VLSM</b> — " + escapar(estado))); }
      else { cab.appendChild(el("span", errores ? "mal" : "ok", estado)); }
      var grillaVlsm = el("div", "sectores");
      lista.appendChild(grillaVlsm);
      v.vlsm.porSector.forEach(function (sec) {
        grillaVlsm.appendChild(el("div", sec.ok ? "linpaso" : "pasofallo",
          "<span class='marca' aria-hidden='true'>" + (sec.ok ? "✓" : "✗") + "</span><b>" + escapar(sec.sector) + "</b>" +
          sec.hallazgos.map(function (h) { return "<br><small>" + escapar(h.nivel + ": " + h.mensaje) + "</small>"; }).join("")));
      });
    }
    if (v.res) {
      var cumplidos = v.res.filter(function (r) { return r.cumple; }).length;
      var estadoObj = cumplidos + " de " + v.res.length + " cumplidos";
      if (v.vlsm) { lista.appendChild(el("div", "", "<b>Objetivos</b> — " + escapar(estadoObj))); }
      else { cab.appendChild(el("span", cumplidos === v.res.length ? "ok" : "mal", estadoObj)); }
      v.res.forEach(function (r) {
        var o = r.objetivo;
        var espera = o.esperado === "falla"
          ? (o.codigo && Motor.CATALOGO[o.codigo]
            ? "se espera que no llegue: " + Motor.CATALOGO[o.codigo].titulo.toLowerCase() + ", " + o.codigo
            : "se espera que no llegue")
          : "se espera que llegue";
        // Cada tipo de objetivo se describe a su manera.
        var que = o.tipo === "conectar"
          ? nombreDe(o.origen) + " → " + (o.destino || "?") + " " + String(o.protocolo || "tcp").toUpperCase() + " " + (o.puerto || "?")
          : (o.tipo === "resolver"
            ? nombreDe(o.origen) + " resuelve " + (o.nombre || "?") + (o.valor ? " (" + o.valor + ")" : "")
            : nombreDe(o.origen) + " → " + (o.destino || "?"));
        if (o.tipo === "conectar") { espera = espera.replace("que llegue", "que se conecte").replace("que no llegue", "que no se conecte"); }
        if (o.tipo === "resolver") { espera = espera.replace("que llegue", "que se resuelva").replace("que no llegue", "que no se resuelva"); }
        var hecho = o.tipo === "conectar" ? "se conectó" : (o.tipo === "resolver" ? "se resolvió" : "el ping llegó");
        var obtenido = r.cumple ? " — cumple"
          : r.sinProbar ? " — no se pudo probar: " + r.titulo
          : (r.codigo ? " — no cumple: " + r.titulo + (r.codigo !== "VALOR" ? " (" + r.codigo + ")" : "")
            : (o.esperado === "falla" ? " — no cumple: " + hecho : " — no cumple"));
        lista.appendChild(el("div", r.cumple ? "linpaso" : "pasofallo",
          "<span class='marca' aria-hidden='true'>" + (r.cumple ? "✓" : "✗") + "</span><b>" +
          escapar(que) + "</b> (" + escapar(espera) + ")" + escapar(obtenido) +
          (o.descripcion ? "<br><small>" + escapar(o.descripcion) + "</small>" : "")));
      });
    }
    caja.insertBefore(cab, caja.firstChild);
    caja.appendChild(lista);
    cont.appendChild(caja);
    var lado = el("div", "lado");
    lado.appendChild(renderConsola());
    cont.appendChild(lado);
    return cont;
  }

  /* ---------------- Consola ---------------- */

  function consolaAgregar(texto, error) {
    S.lineasConsola.push({ texto: texto, error: !!error });
    if (S.lineasConsola.length > 200) { S.lineasConsola.shift(); }
    refrescarConsola();
  }

  function refrescarConsola() {
    var cons = S.consola;
    if (!cons || !cons.isConnected) { return; }
    cons.innerHTML = S.lineasConsola.length
      ? S.lineasConsola.map(function (l) {
        return l.error ? "<span class='error'>" + escapar(l.texto) + "</span>" : escapar(l.texto);
      }).join("\n")
      : "La consola muestra el ping y el diagnóstico.";
    cons.scrollTop = cons.scrollHeight;
  }

  function renderConsola() {
    var cons = el("pre", "consola");
    cons.setAttribute("translate", "no");
    cons.setAttribute("aria-label", "Consola");
    S.consola = cons;
    setTimeout(refrescarConsola, 0);
    return cons;
  }

  // La captura guarda los últimos MAX_CAPTURA paquetes: en una clase larga la
  // tabla se redibuja entera y, sin tope, la pestaña se pone lenta.
  var MAX_CAPTURA = 500;

  // Hasta esta cantidad de paquetes la tabla se dibuja entera; con más, sólo las filas a la vista.
  var CAPTURA_SIN_VENTANA = 50;
  var ALTO_FILA_CAPTURA = 22;

  // Dibuja en la tabla sólo las filas que se ven (más un margen) y dos filas vacías que ocupan el lugar
  // del resto, así la barra de desplazamiento sigue midiendo la captura entera. Recuerda dónde quedó.
  function ventanaCaptura(cont, tabla, tb, visibles, fila, columnas) {
    var cap = S.captura;
    var margen = 15;
    tabla.classList.add("ventana");
    // El que se desplaza es el primer antepasado con barra (en la franja, el cuerpo de la pestaña).
    function desplazable() {
      for (var e = tabla.parentElement; e && e !== document.body; e = e.parentElement) {
        var oy = getComputedStyle(e).overflowY;
        if ((oy === "auto" || oy === "scroll") && e.scrollHeight > e.clientHeight + 1) { return e; }
      }
      return cont;
    }
    var pintado = "";
    // El alto real de una fila (puede ser más de 22 px con letra grande); se mide al dibujar.
    var altoFila = ALTO_FILA_CAPTURA;
    // La fila con el foco se dibuja siempre, aunque quede lejos de la vista: si no, el foco se perdería.
    var kFoco = null;
    tb.addEventListener("focusin", function (ev) {
      var i = ev.target && ev.target.getAttribute && ev.target.getAttribute("aria-rowindex");
      if (i) { kFoco = Number(i) - 2; }
    });
    tb.addEventListener("focusout", function (ev) {
      if (ev.relatedTarget && !tb.contains(ev.relatedTarget)) { kFoco = null; }
    });
    function pintar() {
      var sc = desplazable();
      var arriba = Math.max(0, sc.getBoundingClientRect().top - tb.getBoundingClientRect().top);
      var alto = sc.clientHeight || 400;
      var desde = Math.max(0, Math.floor(arriba / altoFila) - margen);
      var hasta = Math.min(visibles.length, Math.ceil((arriba + alto) / altoFila) + margen);
      var conFoco = kFoco !== null && kFoco < visibles.length && (kFoco < desde || kFoco >= hasta) ? kFoco : null;
      var clave = desde + ":" + hasta + ":" + conFoco + ":" + altoFila;
      if (pintado === clave) { return; }
      pintado = clave;
      var foco = document.activeElement && tb.contains(document.activeElement) ? document.activeElement : null;
      // Tramos a dibujar, en orden, con filas vacías en los huecos.
      var tramos = [[desde, hasta]];
      if (conFoco !== null) { tramos.push([conFoco, conFoco + 1]); tramos.sort(function (x, y) { return x[0] - y[0]; }); }
      var nuevas = document.createDocumentFragment();
      var pos = 0;
      tramos.forEach(function (t) {
        if (t[0] > pos) { nuevas.appendChild(relleno(t[0] - pos)); }
        for (var k = t[0]; k < t[1]; k++) {
          // La fila con el foco se reusa tal cual: así no se pierde.
          nuevas.appendChild(foco && Number(foco.getAttribute("aria-rowindex")) - 2 === k ? foco : fila(visibles[k], k));
        }
        pos = t[1];
      });
      if (pos < visibles.length) { nuevas.appendChild(relleno(visibles.length - pos)); }
      Array.prototype.slice.call(tb.childNodes).forEach(function (n) { if (n !== foco) { tb.removeChild(n); } });
      tb.appendChild(nuevas);
      if (foco && document.activeElement !== foco) { foco.focus({ preventScroll: true }); }
    }
    function relleno(filas) {
      var tr = document.createElement("tr");
      tr.className = "relleno";
      tr.setAttribute("aria-hidden", "true");
      var td = document.createElement("td");
      td.colSpan = columnas;
      td.style.height = (filas * altoFila) + "px";
      tr.appendChild(td);
      return tr;
    }
    // Lleva la fila k a la vista (la usan las flechas).
    tabla._mostrar = function (k) {
      var sc = desplazable();
      var y = tb.getBoundingClientRect().top - sc.getBoundingClientRect().top + k * altoFila;
      if (y < 0) { sc.scrollTop += y; }
      else if (y + altoFila > sc.clientHeight) { sc.scrollTop += y + altoFila - sc.clientHeight; }
      pintar();
    };
    // Primero se dibuja un tramo; ya en la página se busca quién se desplaza, se vuelve adonde estaba y
    // se redibuja con el alto real. El que se desplaza puede sobrevivir al redibujo: guarda una sola escucha.
    // El primer tramo ya es el de donde estaba la vista, así el foco vuelve a su fila al redibujar.
    var inicio0 = Math.max(0, Math.floor((cap.desplazamiento || 0) / ALTO_FILA_CAPTURA) - 2 * margen);
    var fin0 = Math.min(visibles.length, inicio0 + 40 + 3 * margen);
    if (inicio0 > 0) { tb.appendChild(relleno(inicio0)); }
    for (var k0 = inicio0; k0 < fin0; k0++) { tb.appendChild(fila(visibles[k0], k0)); }
    if (fin0 < visibles.length) { tb.appendChild(relleno(visibles.length - fin0)); }
    requestAnimationFrame(function () {
      if (!tabla.isConnected) { return; }
      var sc = desplazable();
      var real = tb.querySelector("tr:not(.relleno)");
      if (real && real.offsetHeight) { altoFila = real.offsetHeight; }
      sc._pintarCaptura = pintar;
      sc._tablaCaptura = tabla;
      // Si cambia el tamaño (ventana, giro del celular, franja), se vuelven a calcular las filas a la vista.
      if (!sc._tamanoCaptura && typeof ResizeObserver === "function") {
        sc._tamanoCaptura = new ResizeObserver(function () {
          if (sc._tablaCaptura && sc._tablaCaptura.isConnected && sc._pintarCaptura) { sc._pintarCaptura(); }
        });
        sc._tamanoCaptura.observe(sc);
      }
      if (!sc._escuchaCaptura) {
        sc._escuchaCaptura = true;
        var pedido = false;
        sc.addEventListener("scroll", function () {
          // Otra pestaña usa el mismo cuerpo: sólo cuenta mientras la tabla siga en la página.
          if (!sc._tablaCaptura || !sc._tablaCaptura.isConnected) { return; }
          S.captura.desplazamiento = sc.scrollTop;
          if (pedido) { return; }
          pedido = true;
          requestAnimationFrame(function () { pedido = false; if (sc._pintarCaptura) { sc._pintarCaptura(); } });
        });
      }
      // También en 0: tras Limpiar o un filtro nuevo, la tabla vuelve al principio.
      sc.scrollTop = cap.desplazamiento || 0;
      pintado = "";
      pintar();
      // Si al redibujar la fila elegida no estaba, el foco vuelve ahora.
      if (cap.focoPendiente) {
        var f = tb.querySelector("[data-foco='" + cap.focoPendiente + "']");
        // Al redibujar, el foco pudo quedar en la franja o en la página: vuelve a la fila elegida.
        var act = document.activeElement;
        if (f && (!act || act === document.body || act === S.inf || (!tb.contains(act) && S.inf && S.inf.contains(act) && act.tagName !== "INPUT" &&
            act.tagName !== "SELECT" && act.tagName !== "BUTTON"))) { f.focus({ preventScroll: true }); }
        cap.focoPendiente = null;
      }
    });
  }

  function capturarTramas(lista) {
    var cap = S.captura;
    if (!cap.activa) { return; }
    (lista || []).forEach(function (t) {
      if (cap.enlace && (t.enlaces || []).indexOf(cap.enlace) < 0) { return; }
      cap.n += 1;
      // Con un cable elegido, la trama se ve etiquetada si ese cable la lleva así; con todos, si viaja etiquetada en alguno.
      var etiquetada = t.vlan ? (cap.enlace ? ((t.etiquetadaEn || []).indexOf(cap.enlace) >= 0 ? t.vlan : null) : t.vlan) : null;
      cap.paquetes.push({ n: cap.n, t: t, vlan: etiquetada });
    });
    var sobra = cap.paquetes.length - MAX_CAPTURA;
    if (sobra > 0) {
      cap.paquetes.splice(0, sobra);
      cap.descartados = (cap.descartados || 0) + sobra;
      if (cap.sel !== null && cap.sel <= cap.paquetes[0].n - 1) { cap.sel = null; }
    }
  }

  function pintarPing(origen, destino, res, qos) {
    capturarTramas((res.tramasPrevias || []).concat(res.tramas || []));
    S.ultimo = { origen: origen, destino: destino, res: res, qos: qos || null };
    S.panelRes = "ping";
    S.verTodos = false;
    S.verTramas = false;
    if (res.exito && qos && qos.estadisticas) {
      var est = qos.estadisticas;
      var desde = res.ipResuelta || destino;
      if (res.ipResuelta) { consolaAgregar("Haciendo ping a " + destino + " [" + res.ipResuelta + "]"); }
      qos.respuestas.forEach(function (x) {
        if (x.perdido) { consolaAgregar("Tiempo de espera agotado para esta solicitud.", true); }
        else { consolaAgregar("Respuesta desde " + desde + ": bytes=32 tiempo=" + x.ms + "ms TTL=" + x.ttl); }
      });
      consolaAgregar("Estadísticas: " + est.enviados + " enviados, " + est.recibidos + " recibidos, " + est.perdidos + " perdidos (" +
        est.porcentajePerdida + " % perdidos).");
      if (est.recibidos) {
        consolaAgregar("Tiempos: mínimo = " + est.minimo + " ms, máximo = " + est.maximo + " ms, media = " + est.promedio + " ms.");
      }
      anunciar("Ping a " + destino + ": volvieron " + est.recibidos + " de " + est.enviados + " paquetes" +
        (est.recibidos ? ", media de " + est.promedio + " milisegundos." : "."));
    } else if (res.exito) {
      var r = res.respuestas[0] || { ttl: 64, ms: 1 };
      if (res.ipResuelta) { consolaAgregar("Haciendo ping a " + destino + " [" + res.ipResuelta + "]"); }
      consolaAgregar("Respuesta desde " + (res.ipResuelta || destino) + ": bytes=32 tiempo=" + r.ms + "ms TTL=" + r.ttl);
      consolaAgregar("Estadísticas: 1 enviados, 1 recibidos, 0 perdidos.");
      anunciar("Ping a " + destino + ": el eco volvió en " + r.ms + " milisegundos.");
    } else {
      consolaAgregar("El ping de " + nombreDe(origen) + " a " + destino + " falló.", true);
      if (res.diagnostico) {
        consolaAgregar(res.diagnostico.titulo + " (" + res.diagnostico.codigo + ")", true);
      }
      anunciar("Ping a " + destino + " falló" + (res.diagnostico ? ": " + res.diagnostico.titulo : "") + ".");
    }
    registrar("resultado",
      "Ping " + origen + " → " + destino + ": " + (res.exito ? "éxito." : ("falla " + (res.diagnostico ? res.diagnostico.codigo : "") + ".")));
    S.enfocarPing = true;
    renderInferior();
    renderLienzo(); renderPropiedades();
  }

  // Hay un diseño VLSM para verificar cuando el escenario declara sus
  // sectores; el modo elegido en la barra no alcanza: sin sectores no hay
  // contra qué comparar.
  function sectoresPedidos(esc) {
    return esc ? (esc.requerimientos || esc.sectores || []).length : 0;
  }

  function esDesafioActual() {
    return sectoresPedidos(S.topologia.escenario) > 0;
  }

  // Verifica lo que el escenario pida: el diseño VLSM si es un desafío, los
  // objetivos de ping si los trae, o las dos cosas.
  function verificarActual() {
    var esc = S.topologia.escenario;
    var conObjetivos = !!(esc && esc.objetivos && esc.objetivos.length);
    var desafio = esDesafioActual();
    S.ultimaVerif = {};
    // Sin objetivos ni desafío se verifica el diseño propio. En una red con
    // objetivos no: sus fallas están plantadas y el informe las delataría.
    if (!conObjetivos && !desafio) {
      if (!(S.topologia.dispositivos || []).length) {
        S.ultimaVerif.error = "Armá una red para verificar su diseño.";
      } else {
        try { S.ultimaVerif.libre = Escenarios.verificarDiseno(S.topologia); }
        catch (e) { S.ultimaVerif.error = "No se pudo verificar el diseño: " + e.message; }
      }
    }
    if (desafio) {
      try { S.ultimaVerif.vlsm = Escenarios.verificarDesafio(S.topologia, esc || {}); }
      catch (e) { S.ultimaVerif.error = "No se pudo verificar el diseño: " + e.message; }
    }
    if (conObjetivos) {
      if (!S.estado) { reconstruirEstado(); }
      try { S.ultimaVerif.res = Escenarios.verificarObjetivos(S.estado, esc.objetivos); }
      catch (e) { S.ultimaVerif.error = "No se pudo verificar: " + e.message; }
      // Cada objetivo es un ping: queda en la consola como si se hubiera hecho a mano.
      if (S.ultimaVerif.res) {
        var n = S.ultimaVerif.res.length;
        consolaAgregar("Verificando " + n + (n === 1 ? " objetivo" : " objetivos") + " del escenario:");
        S.ultimaVerif.res.forEach(function (r) {
          var o = r.objetivo;
          if (!o || o.tipo !== "ping") { return; }
          consolaAgregar((r.cumple ? "✓ " : "✗ ") + "ping " + nombreDe(o.origen) + " → " + (o.destino || "?") + ": " +
            (r.sinProbar ? "no se pudo probar — " + r.titulo : r.codigo ? "no llegó — " + r.titulo + " (" + r.codigo + ")" : "llegó"), !r.cumple);
        });
      }
    }
    S.panelRes = "verificacion";
    renderInferior();
    var partes = [];
    if (S.ultimaVerif.libre) {
      var errLibre = S.ultimaVerif.libre.resumen.errores;
      partes.push("diseño de la red " + (errLibre ? "con " + errLibre + (errLibre === 1 ? " error" : " errores") : "sin errores"));
    }
    if (S.ultimaVerif.vlsm) {
      var errores = S.ultimaVerif.vlsm.resumen.errores;
      partes.push("diseño VLSM " + (errores ? "con " + errores + (errores === 1 ? " error" : " errores") : "sin errores"));
    }
    if (S.ultimaVerif.res) {
      var ok = S.ultimaVerif.res.filter(function (r) { return r.cumple; }).length;
      partes.push(ok + " de " + S.ultimaVerif.res.length + " objetivos cumplidos");
    }
    anunciar(S.ultimaVerif.error || ("Verificación: " + partes.join(", ") + "."));
  }

  /* ---------------- Laboratorio (modo Docente) ----------------
   * Editores de fallas, objetivos y sectores sobre el escenario de la red
   * abierta, y la comparación de la red sana con la del alumno. Los campos
   * salen del catálogo de Escenarios: acá no se sabe nada de cada tipo. */
  function escenarioLab() {
    if (!S.topologia.escenario || typeof S.topologia.escenario !== "object") {
      S.topologia.escenario = { modo: "docente" };
    }
    return S.topologia.escenario;
  }

  // Sin crear: dibujar la pestaña no debe tocar la red.
  function sectoresLab(crear) {
    var esc = crear ? escenarioLab() : (S.topologia.escenario || {});
    if (Array.isArray(esc.requerimientos)) { return esc.requerimientos; }
    if (Array.isArray(esc.sectores)) { return esc.sectores; }
    if (crear) { esc.requerimientos = []; return esc.requerimientos; }
    return [];
  }

  // Después de cada cambio: la red se rearma y la franja se vuelve a dibujar.
  function cambioLab(texto) {
    reconstruirEstado();
    actualizarBotonAlumno();
    actualizarCinta();
    renderInferior();
    if (texto) { registrar("laboratorio", texto); }
  }

  function avisosHtml(problemas) {
    return problemas.map(function (p) { return "<div class='avisolab'>⚠ " + escapar(p) + "</div>"; }).join("");
  }

  function panelLaboratorio(c) {
    c.classList.add("lab");
    var esc = S.topologia.escenario || {};
    var rev = Escenarios.revisarEscenario(S.topologia);
    var conProblemas = function (lista) { return lista.filter(function (p) { return p.length; }).length; };
    var ctrl = el("div", "simctrl");
    var secs = el("div", "modosim");
    secs.setAttribute("role", "group");
    secs.setAttribute("aria-label", "Parte del laboratorio");
    var actual = S.seccionLab || "fallas";
    [["fallas", "Fallas (" + (esc.fallas || []).length + ")"], ["objetivos", "Objetivos (" + (esc.objetivos || []).length + ")"],
      ["desafio", "Desafío VLSM (" + sectoresLab(false).length + ")"], ["enunciado", "Enunciado"], ["verificar", "Verificar"]].forEach(function (s) {
      var b = boton(s[1], actual === s[0] ? "activo" : "");
      b.setAttribute("aria-pressed", String(actual === s[0]));
      b.setAttribute("data-foco", "lab-" + s[0]);
      b.addEventListener("click", function () { S.seccionLab = s[0]; S.itemLab = 0; renderInferior(); });
      secs.appendChild(b);
    });
    ctrl.appendChild(secs);
    ctrl.appendChild(el("span", "espacio"));
    var nProb = conProblemas(rev.fallas) + conProblemas(rev.objetivos) + conProblemas(rev.sectores) + (rev.bloque ? 1 : 0);
    ctrl.appendChild(el("span", nProb ? "tenue avisolab" : "tenue",
      nProb ? "⚠ " + nProb + (nProb === 1 ? " ítem con problemas" : " ítems con problemas") : "Las fallas, objetivos y sectores coinciden con la red."));
    c.appendChild(ctrl);
    var cuerpo = el("div", "simres");
    c.appendChild(cuerpo);
    if (actual === "fallas") {
      editorItems(cuerpo, "fallas", Escenarios.TIPOS_FALLA, Escenarios.nuevaFalla, Escenarios.textoFalla, rev.fallas,
        "Fallas que se aplican al exportar para el alumno", "falla");
    } else if (actual === "objetivos") {
      editorItems(cuerpo, "objetivos", Escenarios.TIPOS_OBJETIVO, Escenarios.nuevoObjetivo, Escenarios.textoObjetivo, rev.objetivos,
        "Objetivos que el alumno verifica", "objetivo");
    } else if (actual === "desafio") {
      editorDesafio(cuerpo, rev);
    } else if (actual === "enunciado") {
      editorEnunciado(cuerpo);
    } else {
      verificarLaboratorio(cuerpo, rev);
    }
  }

  // El texto que lee quien abre la red: viaja con el archivo, también en el del alumno.
  function editorEnunciado(cuerpo) {
    var caja = el("div", "editorenunciado");
    var area = document.createElement("textarea");
    area.value = typeof S.topologia.enunciado === "string" ? S.topologia.enunciado : "";
    area.setAttribute("data-foco", "enunciado");
    area.placeholder = "Situación: …\nQué hacer:\n1. …\nCómo comprobarlo: …";
    area.addEventListener("change", function () {
      empujarHistorial();
      var hay = !!area.value.trim();
      if (hay) { S.topologia.enunciado = area.value; } else { delete S.topologia.enunciado; }
      renderPropiedades();
      registrar("laboratorio", hay ? "Se cambió el enunciado." : "Se quitó el enunciado.");
    });
    caja.appendChild(etiqueta("Enunciado que lee el alumno al abrir la red (también en su versión exportada). " +
      "Un renglón por párrafo; los que empiezan con «1. » se ven como lista. " +
      "Si la red no tiene fallas, objetivos ni sectores, repartí el archivo de Exportar.", area));
    caja.appendChild(area);
    cuerpo.appendChild(caja);
  }

  // Lista numerada a la izquierda; formulario del elegido a la derecha.
  function editorItems(cuerpo, clave, catalogo, nuevo, texto, problemas, titulo, palabra) {
    var items = (S.topologia.escenario && S.topologia.escenario[clave]) || [];
    if (S.itemLab >= items.length) { S.itemLab = items.length - 1; }
    if (!(S.itemLab >= 0)) { S.itemLab = 0; }
    var caja = el("div", "recorrido");
    var cab = el("div", "cab", "<span>" + escapar(titulo) + "</span>");
    var selNuevo = document.createElement("select");
    selNuevo.setAttribute("aria-label", "Agregar " + palabra);
    selNuevo.innerHTML = "<option value=''>+ Agregar " + palabra + "…</option>";
    catalogo.forEach(function (t) {
      var o = document.createElement("option"); o.value = t.tipo; o.textContent = t.nombre; selNuevo.appendChild(o);
    });
    selNuevo.addEventListener("change", function () {
      if (!selNuevo.value) { return; }
      empujarHistorial();
      var esc = escenarioLab();
      if (!Array.isArray(esc[clave])) { esc[clave] = []; }
      esc[clave].push(nuevo(S.topologia, selNuevo.value));
      S.itemLab = esc[clave].length - 1;
      cambioLab("Se agregó " + (palabra === "falla" ? "una falla" : "un objetivo") + " al laboratorio.");
    });
    cab.appendChild(selNuevo);
    caja.appendChild(cab);
    var lista = el("div", "pasos");
    if (!items.length) {
      lista.appendChild(el("p", "tenue", palabra === "falla"
        ? "Sin fallas. Armá y probá la red sana; después agregá las fallas que el alumno tiene que encontrar."
        : "Sin objetivos. Un objetivo dice qué tiene que funcionar (o fallar) cuando el alumno termine."));
    }
    items.forEach(function (it, i) {
      var p = problemas[i] || [];
      var fila = el("div", "labfila" + (i === S.itemLab ? " sel" : "") + (p.length ? " conproblema" : ""));
      var bSel = boton((i + 1) + ". " + texto(S.topologia, it) + (p.length ? " ⚠" : ""), "labtexto");
      bSel.setAttribute("aria-pressed", String(i === S.itemLab));
      if (p.length) { bSel.title = p.join(" "); }
      bSel.addEventListener("click", function () { S.itemLab = i; renderInferior(); });
      fila.appendChild(bSel);
      if (i > 0) {
        var bSubir = boton("↑");
        bSubir.setAttribute("aria-label", "Subir " + (palabra === "falla" ? "la falla " : "el objetivo ") + (i + 1));
        bSubir.addEventListener("click", function () {
          empujarHistorial();
          var arr = escenarioLab()[clave];
          arr.splice(i - 1, 0, arr.splice(i, 1)[0]);
          S.itemLab = i - 1;
          cambioLab();
        });
        fila.appendChild(bSubir);
      }
      var bQuitar = boton("✕");
      bQuitar.setAttribute("aria-label", "Quitar " + (palabra === "falla" ? "la falla " : "el objetivo ") + (i + 1));
      bQuitar.addEventListener("click", function () {
        empujarHistorial();
        escenarioLab()[clave].splice(i, 1);
        cambioLab("Se quitó " + (palabra === "falla" ? "la falla " : "el objetivo ") + (i + 1) + " del laboratorio.");
      });
      fila.appendChild(bQuitar);
      lista.appendChild(fila);
    });
    caja.appendChild(lista);
    cuerpo.appendChild(caja);
    var lado = el("div", "lado formlab");
    var it = items[S.itemLab];
    if (it) {
      formularioItem(lado, it, catalogo, problemas[S.itemLab] || [], palabra, S.itemLab);
    } else {
      lado.appendChild(el("p", "tenue", palabra === "falla"
        ? "Cada falla cambia algo de la red cuando se exporta para el alumno: un puerto, una ruta, una puerta de enlace, un servicio. " +
          "La red que ves sigue sana: es la solución."
        : "Los objetivos se verifican con el botón Verificar de Simulación (el alumno) y en la sección Verificar de acá (vos)."));
    }
    cuerpo.appendChild(lado);
  }

  function formularioItem(lado, it, catalogo, problemas, palabra, indice) {
    var tipo = null;
    catalogo.forEach(function (t) { if (t.tipo === it.tipo) { tipo = t; } });
    var cab = el("div", "cablab", "<b>" + (palabra === "falla" ? "Falla " : "Objetivo ") + (indice + 1) + "</b>");
    var selTipo = document.createElement("select");
    selTipo.setAttribute("aria-label", "Tipo de " + palabra);
    catalogo.forEach(function (t) {
      var o = document.createElement("option"); o.value = t.tipo; o.textContent = t.nombre;
      if (t.tipo === it.tipo) { o.selected = true; }
      selTipo.appendChild(o);
    });
    selTipo.addEventListener("change", function () {
      empujarHistorial();
      // Otro tipo: se conservan el equipo, el origen, el destino y la
      // descripción, sólo si el tipo nuevo los usa.
      var nuevo = { tipo: selTipo.value };
      var usa = [];
      catalogo.forEach(function (t) {
        if (t.tipo === selTipo.value) { t.campos.forEach(function (c) { usa.push(c.clave); }); }
      });
      ["dispositivo", "origen", "destino", "descripcion"].forEach(function (k) {
        if (it[k] !== undefined && usa.indexOf(k) >= 0) { nuevo[k] = it[k]; }
      });
      var arr = escenarioLab()[palabra === "falla" ? "fallas" : "objetivos"];
      var base = palabra === "falla" ? Escenarios.nuevaFalla(S.topologia, selTipo.value) : Escenarios.nuevoObjetivo(S.topologia, selTipo.value);
      Object.keys(nuevo).forEach(function (k) { base[k] = nuevo[k]; });
      arr[indice] = Escenarios.completarItem(S.topologia, base, catalogo);
      cambioLab();
    });
    cab.appendChild(selTipo);
    lado.appendChild(cab);
    if (!tipo) { lado.appendChild(el("div", "", avisosHtml(problemas))); return; }
    var campos = el("div", "camposlab");
    tipo.campos.forEach(function (campo) {
      if (campo.soloSi && Escenarios.leerCampo(it, campo.soloSi.clave) !== campo.soloSi.valor) { return; }
      var caja = el("div", "campolab" + (campo.clase === "texto" ? " ancho" : ""));
      var ops = Escenarios.opcionesCampo(S.topologia, it, campo);
      var control;
      if (ops) {
        control = document.createElement("select");
        var elegida = -1;
        ops.forEach(function (o, k) { if (o.elegida && elegida < 0) { elegida = k; } });
        if (elegida < 0) {
          var actual = Escenarios.leerCampo(it, campo.clave);
          var o0 = document.createElement("option");
          o0.value = "";
          o0.textContent = actual === undefined || actual === null || actual === "" ? "— elegí —" : "«" + actual + "» (no corresponde)";
          control.appendChild(o0);
        }
        ops.forEach(function (o, k) {
          var op = document.createElement("option"); op.value = String(k); op.textContent = o.texto;
          if (k === elegida) { op.selected = true; }
          control.appendChild(op);
        });
        if (!ops.length) { control.disabled = true; }
        control.addEventListener("change", function () {
          if (control.value === "") { return; }
          empujarHistorial();
          Escenarios.aplicarParche(it, ops[Number(control.value)].parche);
          // Otro equipo: sus puertos, rutas o servicios son otros.
          Escenarios.completarItem(S.topologia, it, catalogo);
          cambioLab();
        });
      } else {
        control = document.createElement("input");
        control.type = ["prefijo", "puerto", "numero"].indexOf(campo.clase) >= 0 ? "number" : "text";
        var v = Escenarios.leerCampo(it, campo.clave);
        control.value = v === undefined || v === null ? "" : String(v);
        control.setAttribute("autocomplete", "off");
        if (campo.clase === "destino") {
          var dl = document.createElement("datalist");
          dl.id = idCampo("destinos-lab");
          Escenarios.sugerenciasDestino(S.topologia).forEach(function (s) {
            var o = document.createElement("option"); o.value = s.valor; o.label = s.texto; dl.appendChild(o);
          });
          caja.appendChild(dl);
          control.setAttribute("list", dl.id);
        }
        if (Escenarios.normalizarCampo(campo, control.value).error && control.value !== "") { control.classList.add("invalido"); }
        control.addEventListener("change", function () {
          var n = Escenarios.normalizarCampo(campo, control.value);
          if (n.error && control.value.trim() !== "") { control.classList.add("invalido"); avisar(n.error); return; }
          empujarHistorial();
          Escenarios.escribirCampo(it, campo.clave, n.error ? null : n.valor);
          cambioLab();
        });
      }
      caja.appendChild(etiqueta(campo.etiqueta, control));
      caja.appendChild(control);
      campos.appendChild(caja);
    });
    lado.appendChild(campos);
    if (problemas.length) { lado.appendChild(el("div", "", avisosHtml(problemas))); }
  }

  // Candidatos a miembro de un sector: equipos finales y puertos de router.
  function candidatosSector() {
    var lista = [];
    (S.topologia.dispositivos || []).forEach(function (d) {
      if (d.tipo === "internet" || d.tipo === "switch-l2" || d.tipo === "ap" || d.tipo === "splitter") { return; }
      if (d.tipo === "router") {
        (d.interfaces || []).forEach(function (f) { lista.push({ valor: d.id + ":" + f.id, texto: (d.nombre || d.id) + " " + f.id }); });
      } else {
        lista.push({ valor: d.id, texto: d.nombre || d.id });
      }
    });
    return lista;
  }

  function textoMiembro(m) {
    var t = String(m);
    var corte = t.indexOf(":");
    return corte >= 0 ? nombreDe(t.slice(0, corte)) + " " + t.slice(corte + 1) : nombreDe(t);
  }

  function editorDesafio(cuerpo, rev) {
    var sectores = sectoresLab(false);
    var caja = el("div", "recorrido");
    var cab = el("div", "cab", "<span>Sectores del desafío</span>");
    var bArmar = boton("Armar desde la red");
    bArmar.title = "Un sector por cada puerto de router con su LAN; después cargás los nombres y los hosts";
    bArmar.addEventListener("click", function () {
      var hallados = Escenarios.detectarSectores(S.topologia);
      if (!hallados.length) { avisar("No hay sectores para armar: conectá equipos a los puertos de un router."); return; }
      empujarHistorial();
      var esc = escenarioLab();
      delete esc.sectores;
      // Los equipos finales van por su nombre; los routers, por puerto.
      esc.requerimientos = hallados.map(function (s) {
        return { sector: s.sector, hosts: 0, dispositivos: s.dispositivos.map(function (m) {
          var id = m.split(":")[0];
          var d = buscarDisp(id);
          return d && d.tipo !== "router" ? id : m;
        }) };
      });
      cambioLab("Se armaron " + hallados.length + " sectores desde la red. Faltan los hosts de cada uno.");
    });
    var bAgregar = boton("+ Sector");
    bAgregar.addEventListener("click", function () {
      empujarHistorial();
      var arr = sectoresLab(true);
      arr.push({ sector: "Sector " + (arr.length + 1), hosts: 0, dispositivos: [] });
      cambioLab();
    });
    var botones = el("span", "botoneslab");
    botones.appendChild(bArmar); botones.appendChild(bAgregar);
    cab.appendChild(botones);
    caja.appendChild(cab);
    var lista = el("div", "pasos");
    if (!sectores.length) {
      lista.appendChild(el("p", "tenue", "Sin sectores: no es un desafío VLSM. Armalos desde la red o agregalos de a uno."));
    }
    var candidatos = candidatosSector();
    sectores.forEach(function (s, i) {
      var p = rev.sectores[i] || [];
      var fila = el("div", "labsector" + (p.length ? " conproblema" : ""));
      var inNom = document.createElement("input");
      inNom.type = "text"; inNom.className = "nomsector"; inNom.value = s.sector || s.nombre || "";
      inNom.setAttribute("aria-label", "Nombre del sector " + (i + 1));
      inNom.addEventListener("change", function () {
        empujarHistorial();
        if (s.nombre !== undefined && s.sector === undefined) { s.nombre = inNom.value.trim(); } else { s.sector = inNom.value.trim(); }
        cambioLab();
      });
      fila.appendChild(inNom);
      var inHosts = document.createElement("input");
      inHosts.type = "number"; inHosts.min = "0"; inHosts.className = "hosts"; inHosts.value = s.hosts || "";
      inHosts.setAttribute("aria-label", "Hosts que necesita el sector " + (i + 1));
      inHosts.addEventListener("change", function () {
        var n = parseInt(inHosts.value, 10);
        empujarHistorial();
        s.hosts = isNaN(n) || n < 0 ? 0 : n;
        cambioLab();
      });
      fila.appendChild(inHosts);
      fila.appendChild(el("span", "tenue", "hosts"));
      var miembros = s.dispositivos || s.equipos || [];
      miembros.forEach(function (m, k) {
        var ficha = boton(textoMiembro(m) + " ✕", "ficha");
        ficha.setAttribute("aria-label", "Sacar " + textoMiembro(m) + " del sector " + (i + 1));
        ficha.addEventListener("click", function () { empujarHistorial(); miembros.splice(k, 1); cambioLab(); });
        fila.appendChild(ficha);
      });
      var selM = document.createElement("select");
      selM.setAttribute("aria-label", "Agregar equipo o puerto al sector " + (i + 1));
      selM.innerHTML = "<option value=''>+ equipo o puerto</option>";
      candidatos.forEach(function (cand) {
        if (miembros.indexOf(cand.valor) >= 0) { return; }
        var o = document.createElement("option"); o.value = cand.valor; o.textContent = cand.texto; selM.appendChild(o);
      });
      selM.addEventListener("change", function () {
        if (!selM.value) { return; }
        empujarHistorial();
        if (!s.dispositivos && !s.equipos) { s.dispositivos = miembros; }
        miembros.push(selM.value);
        cambioLab();
      });
      fila.appendChild(selM);
      var bQ = boton("✕");
      bQ.setAttribute("aria-label", "Quitar el sector " + (i + 1));
      bQ.addEventListener("click", function () { empujarHistorial(); sectoresLab(false).splice(i, 1); cambioLab(); });
      fila.appendChild(bQ);
      lista.appendChild(fila);
      if (p.length) { lista.appendChild(el("div", "", avisosHtml(p))); }
    });
    caja.appendChild(lista);
    cuerpo.appendChild(caja);
    var lado = el("div", "lado formlab");
    var esc = S.topologia.escenario || {};
    var inB = document.createElement("input");
    inB.type = "text"; inB.placeholder = "p. ej. 10.45.7.0/24…";
    inB.value = esc.bloqueBase || esc.bloque || "";
    inB.addEventListener("change", function () {
      var v = inB.value.trim();
      if (v && !/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(v)) { inB.classList.add("invalido"); avisar("Escribí el bloque como red/prefijo, por ejemplo 10.45.7.0/24."); return; }
      empujarHistorial();
      var e = escenarioLab();
      delete e.bloque;
      if (v) { e.bloqueBase = v; } else { delete e.bloqueBase; }
      cambioLab();
    });
    var campo = el("div", "campolab");
    campo.appendChild(etiqueta("Bloque a repartir", inB));
    campo.appendChild(inB);
    lado.appendChild(campo);
    if (rev.bloque) { lado.appendChild(el("div", "", avisosHtml([rev.bloque]))); }
    lado.appendChild(el("p", "tenue", "Armá la red con tu solución y probala. Al exportar para el alumno, la red sale " +
      "<b>sin direccionar</b>: se borran IP, máscaras, puertas de enlace, rutas, DHCP y DNS (la nube de Internet queda como está). " +
      "El alumno reparte el bloque entre los sectores y lo verifica en el modo Desafío."));
    cuerpo.appendChild(lado);
  }

  function celdaResultado(r) {
    if (!r) { return "<td>—</td>"; }
    return "<td class='" + (r.cumple ? "ok" : "mal") + "'" + (r.titulo ? " title=\"" + escapar(r.titulo) + "\"" : "") + ">" +
      (r.cumple ? "✓ cumple" : "✗ " + escapar(r.sinProbar ? "sin probar" : r.codigo && r.codigo !== "VALOR" ? r.codigo : (r.codigo === "VALOR" ? "otro valor" : "no cumple"))) + "</td>";
  }

  function verificarLaboratorio(cuerpo, rev) {
    var cmp = Escenarios.compararLaboratorio(S.topologia);
    var esc = S.topologia.escenario || {};
    var caja = el("div", "recorrido");
    var cab = el("div", "cab", "<span>Cada objetivo en la red sana (tu solución) y en la del alumno (con las fallas)</span>");
    caja.appendChild(cab);
    var lista = el("div", "pasos");
    if (!cmp.objetivos.length) {
      lista.appendChild(el("p", "tenue", "Sin objetivos para verificar."));
    } else {
      var tabla = el("table", "tablalab");
      tabla.innerHTML = "<thead><tr><th>Objetivo</th><th>Sana</th><th>Alumno</th></tr></thead>";
      var tb = document.createElement("tbody");
      cmp.objetivos.forEach(function (x, i) {
        var tr = document.createElement("tr");
        tr.innerHTML = "<td>" + (i + 1) + ". " + escapar(Escenarios.textoObjetivo(S.topologia, x.objetivo)) + "</td>" +
          celdaResultado(x.sana) + celdaResultado(x.alumno);
        tb.appendChild(tr);
      });
      tabla.appendChild(tb);
      lista.appendChild(tabla);
    }
    (esc.fallas || []).forEach(function (f, k) {
      var rotos = cmp.porFalla[k] || [];
      lista.appendChild(el("div", rotos.length ? "linpaso" : "linpaso tenue",
        "<b>Falla " + (k + 1) + "</b> · " + escapar(Escenarios.textoFalla(S.topologia, f)) + " → " +
        (rotos.length ? "rompe " + (rotos.length === 1 ? "el objetivo " : "los objetivos ") + rotos.map(function (n) { return n + 1; }).join(", ")
          : "no rompe ningún objetivo")));
    });
    caja.appendChild(lista);
    cuerpo.appendChild(caja);
    var lado = el("div", "lado formlab");
    var nRev = rev.fallas.concat(rev.objetivos, rev.sectores).filter(function (p) { return p.length; }).length + (rev.bloque ? 1 : 0);
    var avisos = cmp.advertencias.slice();
    if (nRev) { avisos.unshift(nRev + (nRev === 1 ? " ítem nombra" : " ítems nombran") + " algo que no está en la red o está incompleto: revisalos en su sección."); }
    if (cmp.desafio && !cmp.desafio.resumen.errores) { lado.appendChild(el("div", "linpaso", "<span class='marca'>✓</span>El diseño VLSM de tu solución cumple el desafío.")); }
    if (!avisos.length && (cmp.objetivos.length || cmp.desafio)) {
      lado.appendChild(el("div", "linpaso", "<span class='marca'>✓</span>El laboratorio está bien armado: en tu solución se cumple todo" +
        ((esc.fallas || []).length ? " y cada falla rompe al menos un objetivo." : ".")));
    } else if (!avisos.length) {
      lado.appendChild(el("p", "tenue", "Cargá fallas y objetivos (o los sectores de un desafío) para verificar el laboratorio."));
    }
    lado.appendChild(el("div", "", avisosHtml(avisos)));
    cuerpo.appendChild(lado);
  }

  /* Cálculo de subred atado al seleccionado, con binario en dos colores. */
  function panelCalculo(c) {
    var caja = el("div", "calc");
    c.appendChild(caja);
    caja.appendChild(armarDeslizador());
    var contenido = el("div", "");
    caja.appendChild(contenido);
    S.cajaCalculo = contenido;
    refrescarCalculo();
  }

  // «¿Y si fuera /26?»: probar un prefijo corre la frontera entre red y host sin tocar el equipo.
  function armarDeslizador() {
    var caja = el("div", "deslizador");
    caja.hidden = true;
    var rango = document.createElement("input");
    rango.type = "range"; rango.min = "0"; rango.max = "32"; rango.step = "1";
    rango.setAttribute("aria-label", "Probar otro prefijo");
    rango.setAttribute("data-foco", "prefijo-prueba");
    var salida = document.createElement("output");
    var volver = boton("", "volver");
    volver.hidden = true;
    rango.addEventListener("input", function () {
      var d = S.deslizador;
      var n = Number(rango.value);
      S.prefijoPrueba = n === d.real ? null : { clave: d.clave, dispositivo: S.seleccionado, prefijo: n };
      refrescarCalculo();
    });
    volver.addEventListener("click", function () { S.prefijoPrueba = null; refrescarCalculo(); rango.focus(); });
    var rotulo = el("span", "tenue", "Probar prefijo");
    [rotulo, rango, salida, volver].forEach(function (n) { caja.appendChild(n); });
    S.deslizador = { caja: caja, rango: rango, salida: salida, volver: volver, real: null, clave: null };
    return caja;
  }

  // La línea que rotula las dos partes: mide lo mismo que los 32 bits con sus puntos y marca el corte
  // en la misma columna. Si un rótulo no entra en su parte, se acorta.
  function reglaDeBits(corte) {
    var total = 35, izquierda = Math.max(0, Math.min(total, corte)), derecha = total - izquierda;
    function rotulo(largo, corto, lugar) { return lugar >= largo.length ? largo : (lugar >= corto.length ? corto : ""); }
    var red = rotulo("bits de red", "red", izquierda), host = rotulo("bits de host", "host", derecha);
    var antes = red + "\u2500".repeat(izquierda - red.length);
    var despues = "\u2500".repeat(derecha - host.length) + host;
    return antes + (derecha ? "<span class='corte'>" + despues.charAt(0) + "</span>" + despues.slice(1) : "");
  }

  function binarioColoreado(binario, corte) {
    var plano = String(binario || "").replace(/\./g, "");
    var conPuntos = "";
    for (var i = 0; i < 32; i++) {
      conPuntos += plano[i] || "0";
      if (i === 7 || i === 15 || i === 23) { conPuntos += "."; }
    }
    var corteAjust = corte;
    var html = "";
    for (var j = 0; j < conPuntos.length; j++) {
      var ch = conPuntos[j];
      // En /8, /16 y /24 el corte cae sobre un punto: la línea va ahí.
      if (ch === ".") { html += j === corteAjust ? "<span class='corte'>.</span>" : "."; continue; }
      var bit = j - (j > 26 ? 3 : (j > 17 ? 2 : (j > 8 ? 1 : 0)));
      var clase = bit < (S.corteBits !== undefined ? S.corteBits : 24) ? "red" : "host";
      var marca = (j === corteAjust) ? " corte" : "";
      html += "<span class='" + clase + marca + "'>" + ch + "</span>";
    }
    return html;
  }

  function refrescarCalculo() {
    var caja = S.cajaCalculo;
    if (!caja) { return; }
    // Sin nada que calcular, no hay prefijo para probar.
    if (S.deslizador) { S.deslizador.caja.hidden = true; }
    var d = S.seleccionado ? buscarDisp(S.seleccionado) : null;
    if (!d) { caja.innerHTML = "<p>Seleccioná un dispositivo para ver su cálculo.</p>"; return; }
    var prim = primeraIp(d) || (d.interfaces || [])[0];
    if (!prim) { caja.innerHTML = "<p>El dispositivo no tiene interfaces.</p>"; return; }
    var ip = prim.ip || "";
    var pref = prim.prefijo;
    var gw = d.gateway || "";
    // La prueba vale para ese puerto y ese prefijo: otro equipo, u otra configuración, la descartan.
    var clave = [d.id, prim.id, ip, pref].join("|");
    if (S.prefijoPrueba && S.prefijoPrueba.clave !== clave) { S.prefijoPrueba = null; }
    var real = pref;
    if (S.prefijoPrueba) { pref = S.prefijoPrueba.prefijo; }
    var det = null;
    try { det = (ip && Red.esIpValida(ip)) ? Red.desglose(ip, pref, gw) : null; } catch (e) { det = null; }
    if (!det) {
      caja.innerHTML = "<p><b>" + escapar(d.nombre || d.id) + "</b>: escribí una IP válida en Configuración para ver el desglose. Prefijo actual: /" + escapar(String(pref)) + ".</p>";
      return;
    }
    S.corteBits = det.bitsRed;
    var des = S.deslizador;
    if (des) {
      des.caja.hidden = false;
      des.real = real; des.clave = clave;
      des.rango.value = String(pref);
      des.rango.setAttribute("aria-valuetext", "/" + pref + ", máscara " + det.mascaraDecimal);
      des.salida.textContent = "/" + pref;
      des.volver.hidden = !S.prefijoPrueba;
      des.volver.textContent = "Volver a /" + real;
    }
    // Tres tarjetas lado a lado, para que entre en la franja sin scroll:
    // el binario, el resultado y la comprobación de la puerta de enlace.
    var html = "<p class='cab'><b>Cálculo de subred — " + escapar(d.nombre || d.id) + "</b>" +
      (prim.id ? ", " + escapar(prim.id) : "") +
      (S.prefijoPrueba
        ? " <span class='probando'>· probando /" + pref + ": el equipo sigue con /" + escapar(String(real)) + "</span></p>"
        : " <span class='tenue'>· atado al equipo seleccionado, se actualiza mientras escribís</span></p>");
    html += "<div class='tarjetas'>";
    html += "<section><h3>IP y máscara en binario</h3><div class='grid'>";
    html += "<span>IP</span><span class='binario'>" + escapar(det.ip) + " &nbsp; Prefijo /" + det.prefijo + "</span>";
    html += "<span>Máscara</span><span class='binario'>" + escapar(det.mascaraDecimal) + "</span>";
    var cl = Red.clase(det.ip);
    if (cl) {
      var TIPO_IP = { privada: "privada", publica: "pública", cgnat: "compartida (CGNAT)", loopback: "loopback", apipa: "autoasignada (APIPA)" };
      var tipoIp = TIPO_IP[Red.clasificar(det.ip)];
      html += "<span>Clase</span><span>" + (cl.prefijoClasico
        ? "<b>" + cl.letra + "</b>" + (tipoIp ? " · " + tipoIp : "") + " <span class='tenue'>(con clases usaría /" + cl.prefijoClasico +
          "; hoy se usa CIDR: /" + det.prefijo + ")</span>"
        : "<b>" + cl.letra + "</b> <span class='tenue'>(" + (cl.letra === "D" ? "multicast" : "reservada") + ": no se asigna a equipos)</span>") +
        "</span>";
    }
    html += "</div>";
    html += "<div class='binario bits'>IP&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;" + binarioColoreado(det.ipBinario, det.cortePosicion) + "<br>";
    html += "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;" + reglaDeBits(det.cortePosicion) + "<br>";
    // "IP" más seis espacios y "Máscara" más uno ocupan lo mismo: los bits quedan alineados.
    html += "Máscara&nbsp;" + binarioColoreado(det.mascaraBinaria, det.cortePosicion) + "</div></section>";
    html += "<section><h3>Resultado</h3><div class='grid'>";
    html += "<span>Dirección de red</span><span>" + escapar(det.direccionDeRed) + "</span>";
    html += "<span>Broadcast</span><span>" + escapar(det.broadcast) + "</span>";
    html += "<span>Rango de hosts</span><span>" + escapar(det.rangoTexto || "—") + "</span>";
    html += "<span>Cantidad de hosts</span><span>" + escapar(String(det.cantidadHosts)) + "</span>";
    html += "</div>";
    if (det.advertencia) { html += "<div class='advertencia'>" + escapar(det.advertencia) + "</div>"; }
    html += "</section>";
    // El AND de la propia IP se muestra siempre; la comparación con el
    // gateway, sólo si el equipo tiene uno.
    html += "<section><h3>¿Tu puerta de enlace está en tu red?</h3>";
    html += "Tu IP " + escapar(det.ip) + " «AND» máscara → " + escapar((det.gateway && det.gateway.andIp) || det.direccionDeRed) + "<br>";
    if (det.gateway) {
      html += "Puerta de enlace " + escapar(det.gateway.ip) + " «AND» máscara → " + escapar(det.gateway.andGateway || "?") +
        "<div class='veredicto'>" + escapar(det.gateway.veredicto) + "</div>";
    } else if (d.tipo === "internet") {
      html += "Internet no usa puerta de enlace: responde por las direcciones públicas.";
    } else if (d.tipo === "router") {
      html += "Un router no usa puerta de enlace para sus propias redes: para las demás decide con su tabla de rutas.";
    } else {
      html += "Sin puerta de enlace: este equipo solo puede comunicarse con los de su propia red.";
    }
    html += "</section></div>";
    caja.innerHTML = html;
  }

  // Sólo los hosts piden dirección: routers, switches, AP y la nube no.
  function esClienteDhcp(d) {
    return !!d && ["router", "switch-l2", "ap", "internet", "splitter"].indexOf(d.tipo) < 0;
  }

  function panelDhcpInf(c) {
    c.innerHTML = "";
    c.appendChild(el("p", "titulodhcp", "<b>DHCP</b> <span style='font-size:12px'>— la animación DORA recorre los cables del lienzo.</span>"));
    var clientes = (S.topologia.dispositivos || []).filter(esClienteDhcp);
    if (!clientes.length) {
      c.appendChild(el("p", "", "Agregá una PC (u otro equipo final) para pedir una dirección por DHCP."));
      return;
    }
    var sel = S.dhcpSel || {};
    var inicial = buscarDisp(sel.equipo) || buscarDisp(S.seleccionado);
    if (!esClienteDhcp(inicial)) { inicial = clientes[0]; }
    var selC = document.createElement("select");
    clientes.forEach(function (d) {
      var op = document.createElement("option");
      op.value = d.id; op.textContent = (d.nombre || d.id);
      selC.appendChild(op);
    });
    selC.value = inicial.id;
    var selI = document.createElement("select");
    function cargarIfaces(preferida) {
      selI.innerHTML = "";
      var d = buscarDisp(selC.value);
      var lista = (d && d.interfaces) || [];
      lista.forEach(function (f) {
        var op = document.createElement("option");
        op.value = f.id; op.textContent = f.id + (enlaceEnPuerto(d.id, f.id) ? "" : " (sin cable)");
        selI.appendChild(op);
      });
      var conCable = lista.filter(function (f) { return enlaceEnPuerto(d.id, f.id); })[0];
      if (preferida && buscarIface(d, preferida)) { selI.value = preferida; }
      else if (conCable) { selI.value = conCable.id; }
    }
    cargarIfaces(sel.equipo === inicial.id ? sel.interfaz : null);
    function recordar() { S.dhcpSel = { equipo: selC.value, interfaz: selI.value }; }
    selC.addEventListener("change", function () { cargarIfaces(null); recordar(); });
    selI.addEventListener("change", recordar);
    var b = boton("Solicitar dirección (DORA)", "primario");
    var out = el("div", "");
    out.setAttribute("aria-live", "polite");
    var fila = el("div", "simctrl");
    fila.appendChild(etiqueta("Equipo", selC)); fila.appendChild(selC);
    fila.appendChild(etiqueta("Interfaz", selI)); fila.appendChild(selI);
    fila.appendChild(b);
    c.appendChild(fila); c.appendChild(out);
    // El resultado vive en S.ultimoDhcp: renderTodo() rehace este panel y lo
    // vuelve a mostrar.
    var u = S.ultimoDhcp;
    if (u && u.equipo === selC.value && u.interfaz === selI.value) {
      out.innerHTML = htmlResultadoDhcp(u.res, u.equipo);
      var filasDora = out.querySelectorAll(".dora .paso");
      Array.prototype.forEach.call(filasDora, function (fila, k) {
        fila.setAttribute("data-msg", String(k));
        fila.setAttribute("role", "button");
        fila.tabIndex = 0;
        fila.title = "Clic para ver este mensaje en la animación";
        fila.addEventListener("click", function () { irAMensajeDhcp(u.res, k); });
        fila.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); irAMensajeDhcp(u.res, k); }
        });
      });
      if (!sinAnimacion() && filasDora.length) { out.insertBefore(controlesDhcp(u.res), out.firstChild); }
      marcarMensajeDhcp(dhcpAnim.res === u.res ? dhcpAnim.dibujado : -1);
    }
    b.addEventListener("click", function () {
      recordar();
      pedirDhcp(selC.value, selI.value);
    });
  }

  // Pide una dirección, guarda el resultado y anima el DORA. Lo usan el
  // panel inferior y el selector de modo del panel de propiedades.
  function pedirDhcp(idDisp, idIf) {
    if (!S.estado) { reconstruirEstado(); }
    if (!S.estado) { avisar("La topología tiene errores: no se puede simular DHCP."); return null; }
    var res;
    try { res = Motor.dhcpSolicitar(S.estado, idDisp, idIf); }
    catch (e) { registrar("D16", "DHCP falló: " + e.message); avisar("DHCP falló: " + e.message); return null; }
    empujarHistorial();
    var topologiaAnterior = S.topologia;
    S.topologia = Motor.topologiaDe(S.estado);
    restaurarFallasVivas(S.topologia, topologiaAnterior);
    reconstruirEstado();
    S.dhcpSel = { equipo: idDisp, interfaz: idIf };
    S.ultimoDhcp = { equipo: idDisp, interfaz: idIf, res: res };
    renderTodo();
    avisar(res.exito
      ? nombreDe(idDisp) + " obtuvo " + res.ip + "/" + res.prefijo + " por DHCP."
      : nombreDe(idDisp) + " no obtuvo dirección por DHCP" + (res.ip ? " (quedó en " + res.ip + ")" : "") + ".");
    animarDhcp(res);
    return res;
  }

  function textoMensajeDhcp(m, res) {
    var o = escapar(nombreDe(m.origen));
    var d = escapar(nombreDe(m.destino));
    if (m.tipo === "discover") {
      return "<b>DISCOVER</b> — " + o + " pregunta en difusión a toda su red: ¿hay algún servidor DHCP?";
    }
    if (m.tipo === "offer") {
      var aceptada = res.exito && res.servidor === m.origen;
      return "<b>OFFER</b> — " + o + " le ofrece <b>" + escapar(m.ip) + "</b> a " + d +
        " (en difusión: " + d + " todavía no tiene IP)" +
        (res.mensajes.filter(function (x) { return x.tipo === "offer"; }).length > 1
          ? (aceptada ? " · <b>aceptada</b>" : " · descartada") : "");
    }
    if (m.tipo === "request") {
      return "<b>REQUEST</b> — " + o + " anuncia en difusión que acepta la oferta de " +
        escapar(nombreDe(m.servidor)) + " (" + escapar(m.ip) + ")";
    }
    if (m.tipo === "ack") {
      return "<b>ACK</b> — " + o + " confirma: " + escapar(m.ip + "/" + res.prefijo) + " queda concedida a " + d;
    }
    return "<b>" + escapar(String(m.tipo).toUpperCase()) + "</b> " + o + " → " + d;
  }

  function htmlResultadoDhcp(res, idDisp) {
    // Los pasos DORA en dos columnas: entran en la franja sin scroll.
    var html = "<div class='dora'>" + (res.mensajes || []).map(function (m) {
      var descartada = m.tipo === "offer" && res.exito && res.servidor !== m.origen;
      return "<div class='paso " + (descartada ? "" : "ok") + "'>" + textoMensajeDhcp(m, res) + "</div>";
    }).join("") + "</div>";
    if (res.exito) {
      html += "<p>Dirección otorgada a " + escapar(nombreDe(idDisp)) + ": <b>" + escapar(res.ip + "/" + res.prefijo) +
        "</b>, puerta de enlace " + escapar(res.gateway || "—") + ".</p>";
    } else {
      var dg = res.diagnostico;
      html += "<div class='diagnostico'><span class='tit'>" + escapar(dg ? dg.titulo : "No se obtuvo una IP por DHCP") + "</span>" +
        (dg ? "<span class='cod' title='Código del diagnóstico'>" + escapar(dg.codigo) + "</span>" : "") +
        "<div>" + escapar(dg ? dg.explicacion : "") + "</div>" +
        (dg && dg.sugerencia ? "<div class='rev'><b>Sugerencia:</b> " + escapar(dg.sugerencia) + "</div>" : "") + "</div>";
    }
    (res.avisos || []).forEach(function (a) {
      html += "<div class='advertencia'>" + escapar(a) + "</div>";
    });
    return html;
  }

  // Ayuda en cuatro tarjetas lado a lado, para que entre en la franja sin
  // scroll. Todo lo que dice tiene que poder hacerse en el simulador.
  function panelAyuda(c) {
    c.innerHTML = "";
    var caja = el("div", "ayuda");
    caja.appendChild(el("p", "manuales", "<b>Manuales:</b> " + enlaceExterno(URL_GUIA_ALUMNO, "Guía del alumno") + " · " +
      enlaceExterno(URL_GUIA_DOCENTE, "Guía para docentes") + " · " + enlaceExterno(URL_SITIO + "docs/guia-ia.html", "Armar una red con una IA") +
      " <span>(se abren en otra pestaña; necesitan internet)</span>"));
    caja.appendChild(el("section", "",
      "<h3>Cómo empezar</h3><ol>" +
      "<li>Arrastrá equipos desde la paleta, o abrí <i>Ejemplos…</i> o <i>Importar</i>.</li>" +
      "<li>Tocá un puerto y después otro para unirlos con un cable.</li>" +
      "<li>Seleccioná cada equipo y cargá IP, máscara y puerta de enlace: fuera de los ejercicios, al agregarlo una guía dice qué falta.</li>" +
      "<li>Probá con <i>Ping</i>: si falla, el recorrido dice dónde y por qué. <i>Animar</i> apaga el movimiento.</li>" +
      "<li><i>Verificar</i> revisa tu diseño y los objetivos del ejercicio. <i>Nueva red</i> empieza de cero.</li></ol>"));
    caja.appendChild(el("section", "",
      "<h3>Ideas clave</h3><ul>" +
      "<li>Cada equipo hace <b>«AND»</b> entre su máscara y las dos IP: misma red, entrega directa; si no, a la puerta de enlace.</li>" +
      "<li>La puerta de enlace va <b>en la misma red</b> que el equipo.</li>" +
      "<li>El switch no enruta: entre subredes hace falta un router.</li>" +
      "<li>Una <b>VLAN</b> parte un switch en redes de capa 2 que no se ven entre sí. Un puerto de <b>acceso</b> está en una VLAN; uno <b>troncal</b> (<i>trunk</i>, 802.1Q) lleva varias con una etiqueta, menos la <b>nativa</b>, que va sin ella. Entre VLAN hace falta un router, con una <b>subinterfaz</b> por VLAN. Los colores y el cartel de cada puerto dicen cuál es cuál.</li>" +
      "<li>El ping va y vuelve: la <b>respuesta</b> también necesita ruta.</li>" +
      "<li>/24 es 255.255.255.0 (<i>Probar prefijo</i> compara otros).</li>" +
      "<li>La cuenta de dominios no cambia con un cable caído.</li>" +
      "<li>Con el puntero quieto sobre un equipo, o al llegar con <i>Tab</i>, aparece su <i>ficha</i>: direcciones y a dónde lleva cada puerto. <i>Esc</i> la cierra.</li>" +
      "<li>Arriba del lienzo, <i>Puertos</i> rotula cada puerto con su nombre (a qué equipo lleva se ve al pasar sobre el puerto), y <i>Redes IP</i> (en <i>Dominios</i>) pinta la red de cada segmento y avisa la que no encaja.</li></ul>"));
    caja.appendChild(el("section", "",
      "<h3>Topologías y alcance</h3><ul>" +
      "<li><b>Estrella:</b> todo pasa por un switch central.</li>" +
      "<li><b>Bus:</b> un medio compartido (acá, un hub).</li>" +
      "<li><b>Malla:</b> varios caminos entre nodos.</li>" +
      "<li><b>Anillo</b> y <b>árbol</b>: con los mismos equipos.</li>" +
      "<li>Alcance: <b>PAN</b>, <b>LAN</b>, <b>MAN</b>, <b>WAN</b>.</li></ul>" +
      "<p style='margin:2px 0 0'>Hay ejemplos de cada una en <i>Ejemplos…</i>.</p>"));
    caja.appendChild(el("section", "",
      "<h3>Teclado y mouse</h3><div class='teclas'>" +
      "<span><kbd>Ctrl</kbd>+<kbd>Z</kbd> · <kbd>Ctrl</kbd>+<kbd>Y</kbd></span><span>deshacer · rehacer</span>" +
      "<span><kbd>Supr</kbd></span><span>borra lo seleccionado</span>" +
      "<span><kbd>Esc</kbd></span><span>cancela</span>" +
      "<span><kbd>F</kbd></span><span>modo presentación</span>" +
      "<span>Fondo · <kbd>+</kbd> <kbd>−</kbd></span><span>mover la vista · zoom</span>" +
      "<span><kbd>Tab</kbd> y flechas</span><span>elegir y mover equipos</span>" +
      "<span><kbd>←</kbd> <kbd>→</kbd> en pestañas</span><span>cambiar de panel</span>" +
      "<span><kbd>Enter</kbd> en la paleta</span><span>agregar al centro</span>" +
      "<span>Punta del cable</span><span>clic en ella y en el puerto nuevo</span>" +
      "<span><kbd>Shift</kbd>+clic</span><span>elegir varios equipos</span>" +
      "<span><kbd>Ctrl</kbd>+<kbd>C</kbd> <kbd>V</kbd> <kbd>D</kbd></span><span>copiar · pegar · duplicar</span>" +
      "<span><kbd>?</kbd></span><span>todos los atajos</span>" +
      "</div>"));
    var alcance = (Motor && Motor.UMBRAL_WIRELESS) || 250;
    caja.appendChild(el("section", "",
      "<h3>Qué simplifica el simulador</h3><ul>" +
      "<li>Rutas a mano (sin OSPF, BGP ni RIP); sin STP ni IPv6.</li>" +
      "<li>Sin STP: dos cables entre los mismos switches (o un anillo) forman un bucle de capa 2 y el simulador lo avisa. Cada trama va por un camino sin vueltas y los cables que sobran quedan de respaldo, por si ese camino se corta: no suma los enlaces (no hay agregación) ni arma una tormenta de broadcast.</li>" +
      "<li>VLAN: sin VTP, DTP ni STP por VLAN, sin QinQ y sin switch de capa 3 (enruta el router, con subinterfaces); los nombres valen para toda la red, y el hub repite la etiqueta.</li>" +
      "<li>NAT de salida y redirección de puertos; DHCP, un rango por router; wireless, sólo distancia (" + alcance + " m; la escala del dibujo es aproximada).</li>" +
      "<li>Reglas: red, protocolo, puerto y entrada.</li>" +
      "<li>TCP sin retransmisiones ni congestión; la QoS es latencia, jitter y pérdida por cable.</li>" +
      "<li>El ping no choca en el hub (las colisiones, en <i>Transmitir a la vez</i>); la captura no muestra ARP ni DHCP.</li>" +
      "<li>Velocidad de los enlaces: informativa (no cambia ningún resultado); sin dúplex ni módulos de fibra que no coincidan, un hub anda a 100 Mbps como máximo y el Wi-Fi usa valores teóricos de una antena 2×2 que no bajan con la distancia.</li>" +
      "<li>GPON sin longitudes de onda ni ranging; valores ópticos didácticos.</li>" +
      "<li>Internet: una sola para todas las nubes; jerarquía DNS y algunos sitios (IP ilustrativas).</li></ul>"));
    c.appendChild(caja);
  }

  /* ---------------- Animaciones sobre el lienzo ---------------- */

  function msVelocidad() {
    if (S.velocidad === "lenta") { return 900; }
    if (S.velocidad === "rapida") { return 250; }
    return 500;
  }

  function puntoEn(d) {
    return { x: d ? d.x : 0, y: d ? d.y : 0 };
  }

  function vaciarCapaAnim() {
    // Lo que había en la capa ya no está: el ping de respaldo no se vuelve a dibujar.
    pingRespaldo = null;
    while (S.capaAnim.firstChild) { S.capaAnim.removeChild(S.capaAnim.firstChild); }
  }

  // renderLienzo rehace cables y equipos; lo que quedó en la capa de animación (el DORA, la
  // prueba de colisión o el paquete) se rehace también, si no queda colgado donde estaban.
  function reubicarAnim() {
    if (!S.capaAnim || !dhcpAnim || !colAnim || !animador) { return; }
    try {
      // El cable resaltado desde la lista de tramas o la captura también va al lugar nuevo.
      var resalte = S.capaAnim.querySelector(".resalte-trama");
      var trama = resalte && resalte._trama;
      if (dhcpAnim.dibujado >= 0 && dhcpAnim.msgs[dhcpAnim.dibujado]) { dibujarMensajeDhcp(dhcpAnim.dibujado, true); }
      if (colAnim.dibujada && !colAnim.activo) { dibujarFaseColision(colAnim.dibujada.i, colAnim.dibujada.avance, true); }
      animador.reubicar();
      if (pingRespaldo && pingRespaldo.terminado) { dibujarFinPing(pingRespaldo.res); }
      if (trama) { resaltarTrama(trama); }
    } catch (e) { registrar("animacion", "Error al reubicar la animación: " + e.message); }
  }

  function limpiarAnim() {
    detenerColision();
    detenerDhcp();
    if (animador) { animador.detener(); }
    vaciarCapaAnim();
  }

  // DNS y Conectar: el mismo animador del ping, trama por trama. Si la operación falló, el
  // paquete termina en rojo y la ✗ marca dónde se cortó o quién rechazó.
  function animarTramas(res) {
    try { animador.animar(res.tramas, res.exito ? null : { falla: true }); }
    catch (e) { registrar("animacion", "Error en animación: " + e.message); }
  }

  // Ping de respaldo, para cuando el animador no tiene tramas. El estado vive acá para que, si se
  // mueven los equipos, el punto y la ✗ finales vuelvan a su lugar (reubicarAnim).
  var pingRespaldo = null;

  // Los puntos de los saltos con las posiciones de ahora; null si se borró alguno de esos equipos.
  function puntosPing(resultado) {
    var puntos = [];
    for (var i = 0; i < resultado.saltos.length; i++) {
      var d = buscarDisp(resultado.saltos[i].dispositivo);
      if (!d) { return null; }
      puntos.push(puntoEn(d));
    }
    return puntos;
  }

  function quitarNodosPing() {
    if (!pingRespaldo) { return; }
    pingRespaldo.nodos.forEach(function (n) { if (n.parentNode) { n.parentNode.removeChild(n); } });
    pingRespaldo.nodos = [];
  }

  function nodoPing(etiquetaSvg, atributos, texto) {
    var n = nodoAnim(etiquetaSvg, atributos, texto);
    pingRespaldo.nodos.push(n);
    return n;
  }

  // Cuadro final: el punto sobre el último equipo alcanzado y, si falló, la ✗.
  function dibujarFinPing(resultado) {
    quitarNodosPing();
    var puntos = puntosPing(resultado);
    if (!puntos) { pingRespaldo = null; return; }
    var fin = puntos[puntos.length - 1];
    if (puntos.length < 2 && !resultado.exito) {
      nodoPing("circle", { cx: fin.x, cy: fin.y - 30, r: 8, fill: "var(--sim-mal)" });
      return;
    }
    nodoPing("circle", { r: 7, fill: resultado.exito ? "var(--sim-ok)" : "var(--sim-mal)", stroke: "var(--sim-fondo)", "stroke-width": 2, cx: fin.x, cy: fin.y - 30 });
    if (!resultado.exito) { nodoPing("text", { x: fin.x + 10, y: fin.y - 24, "font-size": 18, fill: "var(--sim-mal)" }, "\u2717"); }
  }

  function animarPing(resultado) {
    var miToken = ++S.animToken;
    limpiarAnim();
    if (!resultado || !resultado.saltos || !resultado.saltos.length) { return; }
    var puntos0 = puntosPing(resultado);
    if (!puntos0) { return; }
    var estado = pingRespaldo = { res: resultado, terminado: false, nodos: [] };
    if (puntos0.length < 2 || sinAnimacion()) {
      estado.terminado = true;
      dibujarFinPing(resultado);
      if (!resultado.exito) { destellar({ x: puntos0[puntos0.length - 1].x, y: puntos0[puntos0.length - 1].y - 30 }); }
      return;
    }
    var marca = nodoPing("circle", { r: 7, fill: resultado.exito ? "var(--sim-ok)" : "var(--sim-mal)", stroke: "var(--sim-fondo)", "stroke-width": 2,
      cx: puntos0[0].x, cy: puntos0[0].y - 30 });
    var tramo = 0;
    var t0 = null;
    var dur = msVelocidad();
    function cuadro(t) {
      if (miToken !== S.animToken || pingRespaldo !== estado) { return; }
      if (t0 === null) { t0 = t; }
      // Las posiciones se leen en cada cuadro: si se mueve un equipo, el punto sigue el camino nuevo.
      var puntos = puntosPing(resultado);
      if (!puntos) { quitarNodosPing(); pingRespaldo = null; return; }
      var avance = (t - t0) / dur;
      if (avance >= 1) {
        tramo += 1; t0 = t;
        if (tramo >= puntos.length - 1) {
          estado.terminado = true;
          dibujarFinPing(resultado);
          if (!resultado.exito) { destellar({ x: puntos[puntos.length - 1].x, y: puntos[puntos.length - 1].y - 30 }); }
          return;
        }
        avance = 0;
      }
      var a = puntos[tramo], b = puntos[tramo + 1];
      marca.setAttribute("cx", a.x + (b.x - a.x) * avance);
      marca.setAttribute("cy", (a.y + (b.y - a.y) * avance) - 30);
      requestAnimationFrame(cuadro);
    }
    requestAnimationFrame(cuadro);
    registrar("animacion", "Animación del ping sobre " + resultado.saltos.length + " saltos (" + S.velocidad + ", cancelable con Esc o nuevo ping).");
  }

  // El trazo de un enlace en el sentido desde→hacia: la misma geometría con la que renderLienzo dibuja el cable.
  function tramoEnlace(e, idDesde) {
    var puntos = trazoEnlace(e);
    if (!puntos) { return null; }
    return e.a.dispositivo === idDesde ? puntos : puntos.slice().reverse();
  }

  // Ondas de una trama que inunda: los enlaces se ordenan por distancia (en
  // saltos) al equipo que la emite, y cada onda avanza un enlace más.
  function ondasDifusion(idOrigen, idsEnlaces) {
    var pendientes = idsEnlaces.map(buscarEnlace).filter(Boolean);
    var alcanzados = {}; alcanzados[idOrigen] = true;
    var ondas = [];
    while (pendientes.length) {
      var onda = [], resto = [];
      pendientes.forEach(function (e) {
        if (alcanzados[e.a.dispositivo]) { onda.push({ e: e, desde: e.a.dispositivo }); }
        else if (alcanzados[e.b.dispositivo]) { onda.push({ e: e, desde: e.b.dispositivo }); }
        else { resto.push(e); }
      });
      if (!onda.length) { break; }
      onda.forEach(function (x) { alcanzados[x.e.a.dispositivo] = true; alcanzados[x.e.b.dispositivo] = true; });
      ondas.push(onda.map(function (x) { return tramoEnlace(x.e, x.desde); }).filter(Boolean));
      pendientes = resto;
    }
    return ondas;
  }

  function etiquetaDhcp(m) {
    var t = String(m.tipo).toUpperCase();
    if (m.ip && m.tipo !== "request") { t += " " + m.ip; }
    return t + (m.difusion ? " (difusión)" : "");
  }

  // Animación del DORA: un mensaje por vez, con sus ondas de difusión. El estado vive acá, y no
  // en el panel, porque el panel se rehace con cada renderTodo y sus controles tienen que
  // encontrar la animación en curso.
  var dhcpAnim = { token: 0, activo: false, pausado: false, res: null, msgs: [], i: 0, tMsg: 0, ondas: [], dibujado: -1, puntos: [] };

  function avisarEstadoDhcp() {
    if (!S.raiz) { return; }
    var b = S.raiz.querySelector('[data-foco="pausa-dhcp"]');
    if (b) { b.textContent = dhcpAnim.pausado ? "\u25B6 Reanudar" : "\u23F8 Pausar"; }
  }

  function marcarMensajeDhcp(k) {
    if (!S.raiz) { return; }
    var filas = S.raiz.querySelectorAll(".dora .paso");
    for (var j = 0; j < filas.length; j++) {
      filas[j].classList.toggle("actual", k >= 0 && filas[j].getAttribute("data-msg") === String(k));
    }
  }

  function quitarPuntosDhcp() {
    dhcpAnim.puntos.forEach(function (c) { if (c.parentNode) { c.parentNode.removeChild(c); } });
    dhcpAnim.puntos = [];
  }

  function detenerDhcp() {
    if (!dhcpAnim) { return; }
    dhcpAnim.token++;
    dhcpAnim.activo = false;
    dhcpAnim.pausado = false;
    dhcpAnim.puntos = [];
    dhcpAnim.dibujado = -1;
    marcarMensajeDhcp(-1);
    avisarEstadoDhcp();
  }

  function colorDhcp(m) {
    if (m.tipo === "offer" && dhcpAnim.res.exito && dhcpAnim.res.servidor !== m.origen) { return "var(--sim-an-otro)"; }
    // Cliente en azul, servidor en violeta: el verde ya es el de los cables en up.
    return (m.tipo === "discover" || m.tipo === "request") ? "var(--sim-an-cliente)" : "var(--sim-an-servidor)";
  }

  function lineaAnim(puntos, color, ancho, punteada) {
    var l = nodoTrazo(puntos);
    pintarSvg(l, "stroke", color); l.setAttribute("stroke-width", ancho);
    l.setAttribute("stroke-linecap", "round");
    if (punteada) { l.setAttribute("stroke-dasharray", "6 5"); l.setAttribute("opacity", "0.7"); }
    S.capaAnim.appendChild(l);
  }

  // Dibujo fijo de un mensaje: la inundación punteada, el camino útil en trazo firme y el
  // nombre del mensaje sobre quien lo emite. Deja en dhcpAnim.ondas lo que se va a animar.
  function dibujarMensajeDhcp(k, silencioso) {
    vaciarCapaAnim();
    dhcpAnim.puntos = [];
    var m = dhcpAnim.msgs[k];
    var color = colorDhcp(m);
    var svgNS = "http://www.w3.org/2000/svg";
    var ondas = ondasDifusion(m.origen, (m.inundados && m.inundados.length) ? m.inundados : (m.enlaces || []));
    ondas.forEach(function (onda) { onda.forEach(function (t) { lineaAnim(t, color, 2, true); }); });
    var actual = m.origen;
    (m.enlaces || []).forEach(function (id) {
      var e = buscarEnlace(id);
      var t = e && tramoEnlace(e, actual);
      if (!t) { return; }
      lineaAnim(t, color, 4, false);
      actual = e.a.dispositivo === actual ? e.b.dispositivo : e.a.dispositivo;
    });
    var o = buscarDisp(m.origen);
    if (o) {
      var tx = document.createElementNS(svgNS, "text");
      tx.setAttribute("x", o.x + 14); tx.setAttribute("y", o.y - 38);
      tx.setAttribute("font-size", "14"); tx.setAttribute("font-weight", "700");
      pintarSvg(tx, "fill", color); pintarSvg(tx, "stroke", "var(--sim-fondo)");
      tx.setAttribute("stroke-width", "3"); tx.setAttribute("paint-order", "stroke");
      tx.textContent = etiquetaDhcp(m);
      S.capaAnim.appendChild(tx);
    }
    dhcpAnim.ondas = ondas;
    dhcpAnim.dibujado = k;
    // Al mover equipos sólo se rehace el dibujo: el panel marca su fila según el resultado que muestra.
    if (silencioso) { return; }
    marcarMensajeDhcp(k);
    registrar("dhcp", "DORA sobre el lienzo: " + etiquetaDhcp(m) + ", " + nombreDe(m.origen) + " \u2192 " +
      (m.destino === "broadcast" ? "toda la red" : nombreDe(m.destino)) + ".");
  }

  function arrancarDhcp() {
    var miToken = ++dhcpAnim.token;
    dhcpAnim.activo = true;
    var ultimo = null;
    var svgNS = "http://www.w3.org/2000/svg";
    function cuadro(t) {
      if (miToken !== dhcpAnim.token || !dhcpAnim.activo) { return; }
      try {
        if (ultimo === null) { ultimo = t; }
        // Con la pestaña oculta rAF se frena: sin tope, al volver saltaría varios mensajes.
        if (!dhcpAnim.pausado) { dhcpAnim.tMsg += Math.min(t - ultimo, 100) * animador.velocidad; }
        ultimo = t;
        var dur = msVelocidad();
        var total = (dhcpAnim.ondas.length + 1) * dur;
        if (dhcpAnim.tMsg >= total) {
          if (dhcpAnim.i + 1 >= dhcpAnim.msgs.length) {
            quitarPuntosDhcp();
            dhcpAnim.activo = false;
            return;
          }
          dhcpAnim.i += 1;
          dhcpAnim.tMsg = 0;
          dibujarMensajeDhcp(dhcpAnim.i);
        }
        quitarPuntosDhcp();
        var onda = Math.floor(dhcpAnim.tMsg / dur);
        if (onda < dhcpAnim.ondas.length) {
          var avance = (dhcpAnim.tMsg - onda * dur) / dur;
          var color = colorDhcp(dhcpAnim.msgs[dhcpAnim.i]);
          dhcpAnim.ondas[onda].forEach(function (tr) {
            var c = document.createElementNS(svgNS, "circle");
            c.setAttribute("r", 7); pintarSvg(c, "fill", color);
            pintarSvg(c, "stroke", "var(--sim-fondo)"); c.setAttribute("stroke-width", 2);
            var aqui = puntoEnRecorrido(tr, avance);
            c.setAttribute("cx", aqui.x);
            c.setAttribute("cy", aqui.y);
            S.capaAnim.appendChild(c);
            dhcpAnim.puntos.push(c);
          });
        }
      } catch (e) {
        detenerDhcp();
        registrar("animacion", "Error en animación: " + e.message);
        return;
      }
      requestAnimationFrame(cuadro);
    }
    requestAnimationFrame(cuadro);
  }

  function animarDhcp(resultado) {
    detenerColision();
    detenerDhcp();
    animador.detener();
    S.animToken++;
    vaciarCapaAnim();
    var msgs = (resultado && resultado.mensajes) || [];
    dhcpAnim.res = resultado;
    dhcpAnim.msgs = msgs;
    dhcpAnim.i = 0;
    dhcpAnim.tMsg = 0;
    dhcpAnim.ondas = [];
    dhcpAnim.dibujado = -1;
    marcarMensajeDhcp(-1);
    if (!msgs.length) { return; }
    if (sinAnimacion()) {
      // Sin animación: queda dibujado el último mensaje con su recorrido.
      dhcpAnim.i = msgs.length - 1;
      dibujarMensajeDhcp(dhcpAnim.i);
      return;
    }
    dibujarMensajeDhcp(0);
    arrancarDhcp();
  }

  // Clic en un mensaje de la lista: la animación sigue desde ese mensaje.
  function irAMensajeDhcp(res, k) {
    var msgs = (res && res.mensajes) || [];
    if (k < 0 || k >= msgs.length) { return; }
    detenerColision();
    animador.detener();
    S.animToken++;
    dhcpAnim.res = res;
    dhcpAnim.msgs = msgs;
    dhcpAnim.i = k;
    dhcpAnim.tMsg = 0;
    dibujarMensajeDhcp(k);
    // Sin animación sólo se muestra el cuadro de ese mensaje.
    if (!sinAnimacion()) {
      dhcpAnim.pausado = false;
      if (!dhcpAnim.activo) { arrancarDhcp(); }
      avisarEstadoDhcp();
    }
  }

  function controlesDhcp(res) {
    var ctl = {
      get pausado() { return dhcpAnim.pausado; },
      get velocidad() { return animador.velocidad; },
      alternarPausa: function () {
        if (dhcpAnim.activo) { dhcpAnim.pausado = !dhcpAnim.pausado; }
        avisarEstadoDhcp();
      },
      repetir: function () { animarDhcp(res); },
      establecerVelocidad: function (f) { animador.establecerVelocidad(f); }
    };
    return controlesAnimacion(ctl, "pausa-dhcp", []);
  }

  function solicitarDhcp(idDisp, idIf) {
    S.pestañaInf = "dhcp";
    return pedirDhcp(idDisp, idIf);
  }

  /* ----------- AnimadorPaquetes: paquetes que viajan sobre la topología ---------- */

  // Qué representa cada trama y con qué color se anima: pedido y respuesta según el sentido;
  // en TCP, además, la apertura (SYN), el cierre (FIN) y el rechazo (RST o un «no existe»).
  var ROTULO_TRAMA = {
    pedido: ["var(--sim-an-pedido)", "pedido"],
    respuesta: ["var(--sim-an-respuesta)", "respuesta"],
    apertura: ["var(--sim-an-apertura)", "apertura"],
    cierre: ["var(--sim-an-cierre)", "cierre"],
    rechazo: ["var(--sim-mal)", "rechazo"],
    equipoA: ["var(--sim-an-pedido)", "equipo A"],
    equipoB: ["var(--sim-an-equipob)", "equipo B"],
    choque: ["var(--sim-mal)", "colisión"],
    jam: ["var(--sim-an-cierre)", "jam"]
  };

  function clasificarTrama(t, ctx) {
    if (t.protocolo === "TCP") {
      var f = String(t.flags || "");
      if (/RST/.test(f)) { return "rechazo"; }
      if (/FIN/.test(f)) { ctx.fase = "cierre"; }
      else if (/PSH/.test(f)) { ctx.fase = "datos"; }
      else if (/SYN/.test(f)) { ctx.fase = "apertura"; }
      if (ctx.fase === "cierre" || ctx.fase === "apertura") { return ctx.fase; }
    } else if (t.protocolo === "DNS" && /no existe/i.test(String(t.mensaje || ""))) {
      return "rechazo";
    }
    return t.sentido === "vuelta" ? "respuesta" : "pedido";
  }

  function leyendaTramas(tramas) {
    var ctx = {}, vistos = {}, orden = [];
    (tramas || []).forEach(function (t) {
      var k = clasificarTrama(t, ctx);
      if (!vistos[k]) { vistos[k] = true; orden.push(k); }
    });
    return orden;
  }

  // Lo que dice la etiqueta del paquete: qué mensaje es, en pocas letras.
  function rotuloTrama(t) {
    var mensaje = String(t.mensaje || ""), vuelta = t.sentido === "vuelta";
    if (t.protocolo === "ICMP") { return mensaje.replace(/^ICMP /, "").slice(0, 24) || "ICMP"; }
    if (t.protocolo === "TCP" && t.flags) { return String(t.flags); }
    if (t.protocolo === "DNS") {
      if (/no existe/i.test(mensaje)) { return "DNS no existe"; }
      if (/sin datos/i.test(mensaje)) { return "DNS sin datos"; }
      // Por el sentido: la respuesta repite el nombre preguntado, que puede decir «consulta».
      return vuelta ? "DNS respuesta" : "DNS consulta";
    }
    return (t.protocolo || "datos") + (vuelta ? " respuesta" : " pedido");
  }

  function mostrarLeyendaAnim(claves) {
    var caja = S.leyendaAnim;
    if (!caja) { return; }
    caja.hidden = !claves || !claves.length;
    caja.innerHTML = (claves || []).map(function (k) {
      return "<span><i style='background:" + ROTULO_TRAMA[k][0] + "'></i>" + ROTULO_TRAMA[k][1] + "</span>";
    }).join("");
    ajustarAltoLeyendas();
  }

  // Un anillo que se abre donde la prueba falló. Sin animación alcanza con la ✗.
  function destellar(p) {
    if (sinAnimacion() || !S.capaAnim) { return; }
    var anillo = nodoAnim("circle", { cx: p.x, cy: p.y, r: 8, "class": "destello-falla" });
    var t0 = null;
    function cuadro(t) {
      if (anillo.parentNode !== S.capaAnim) { return; }
      if (t0 === null) { t0 = t; }
      var k = (t - t0) / 900;
      if (k >= 1) { S.capaAnim.removeChild(anillo); return; }
      anillo.setAttribute("r", 8 + 30 * k);
      anillo.setAttribute("opacity", 1 - k);
      requestAnimationFrame(cuadro);
    }
    requestAnimationFrame(cuadro);
  }

  function AnimadorPaquetes() {
    this.tramas = [];
    this.timeline = [];
    this.marca = null;
    this.cruz = null;
    this.falla = null;
    this.avisado = -1;
    this.alCambiar = null;
    this.alEstado = null;
    this.miToken = 0;
    this.activo = false;
    this.pausado = false;
    this.tActual = 0;
    this.velocidad = 1;
    this.idxActual = 0;
    this.ultimoAvance = 0;
  }

  /* La bajada de GPON es difusión: desde el primer splitter después de la OLT, una copia viaja hacia
   * cada una de las otras ONT mientras la trama sigue hacia la suya. Devuelve { desde, copias }: el
   * punto del recorrido donde arrancan y, por cada una, los equipos por los que pasa. */
  function copiasDeBajada(ids) {
    if (!S.estado) { return null; }
    var desde = -1, olt = null;
    for (var i = 0; i + 1 < ids.length; i++) {
      if (Motor.esOlt(buscarDisp(ids[i])) && Motor.esSplitter(buscarDisp(ids[i + 1]))) { olt = ids[i]; desde = i + 1; }
    }
    if (desde < 0) { return null; }
    // La ONT que se queda con la trama es la primera después de los splitters.
    var hasta = desde;
    while (hasta < ids.length && Motor.esSplitter(buscarDisp(ids[hasta]))) { hasta++; }
    var destino = buscarDisp(ids[hasta]);
    if (!destino || !Motor.esOnt(destino)) { return null; }
    var raiz = ids[desde], copias = [];
    (buscarDisp(olt).interfaces || []).filter(function (f) { return f.medio === "fibra"; }).forEach(function (f) {
      var onts = Motor.ontsDe(S.estado, olt, f.id);
      if (onts.indexOf(destino.id) < 0) { return; }
      onts.forEach(function (id) {
        if (id === destino.id) { return; }
        // De la ONT hacia arriba, por la entrada de cada splitter, hasta el primero.
        var camino = [id], actual = id, puerto = null, vistos = {};
        while (actual !== raiz && !vistos[actual]) {
          vistos[actual] = true;
          var d = buscarDisp(actual);
          puerto = Motor.esSplitter(d) ? "in" : ((d.interfaces || []).filter(function (x) { return x.medio === "fibra"; })[0] || {}).id;
          var e = enlaceEnPuerto(actual, puerto);
          if (!e) { return; }
          actual = e.a.dispositivo === actual && e.a.interfaz === puerto ? e.b.dispositivo : e.a.dispositivo;
          camino.unshift(actual);
        }
        if (actual === raiz) { copias.push({ ids: camino }); }
      });
    });
    return copias.length ? { desde: desde, hasta: hasta, copias: copias } : null;
  }

  // El punto a una fracción del recorrido de varios tramos.
  function puntoEnRecorrido(puntos, avance) {
    var tramos = puntos.length - 1;
    var pos = Math.max(0, Math.min(avance, 1)) * tramos;
    var i = Math.min(Math.floor(pos), tramos - 1);
    var f = pos - i;
    var a = puntos[i], b = puntos[i + 1];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  AnimadorPaquetes.prototype.quitarCopias = function () {
    (this.nodosCopias || []).forEach(function (n) { if (n.parentNode) { n.parentNode.removeChild(n); } });
    this.nodosCopias = [];
  };

  AnimadorPaquetes.prototype.dibujarCopias = function (item, avance) {
    this.quitarCopias();
    if (!item.copias) { return; }
    var tramos = item.puntos.length - 1;
    var parte = (Math.max(0, Math.min(avance, 1)) * tramos - item.desdeCopias) / (item.hastaCopias - item.desdeCopias);
    if (!(parte >= 0)) { return; }
    var self = this;
    item.copias.forEach(function (copia) {
      var puntos = copia.ids.map(function (id) { return buscarDisp(id); }).filter(Boolean).map(puntoEn);
      if (puntos.length < 2) { return; }
      var p = puntoEnRecorrido(puntos, parte);
      var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("r", 5); c.setAttribute("cx", p.x); c.setAttribute("cy", p.y - 30);
      pintarSvg(c, "fill", item.color); pintarSvg(c, "stroke", "var(--sim-fondo)");
      c.setAttribute("opacity", "0.45"); c.setAttribute("class", "paquete-copia");
      S.capaAnim.appendChild(c);
      self.nodosCopias.push(c);
    });
  };

  // Las tramas del Motor traen de/a (y `atraviesa`); los pasos textuales no.
  AnimadorPaquetes.prototype.parsear = function (tramas) {
    var self = this;
    var seg = msVelocidad();
    var t = 0;
    var ctx = {};
    this.timeline = [];
    (tramas || []).forEach(function (tr, idx) {
      if (!tr || !tr.de || !tr.a) { return; }
      var clave = clasificarTrama(tr, ctx);
      var ids = [tr.de.dispositivo].concat((tr.atraviesa || []).map(function (x) {
        return x && typeof x === "object" ? x.dispositivo : x;
      })).concat([tr.a.dispositivo]);
      var puntos = [];
      ids.forEach(function (id) {
        var d = buscarDisp(id);
        if (d) { puntos.push(puntoEn(d)); }
      });
      if (puntos.length < 2) { return; }
      var dur = seg * (puntos.length - 1);
      var item = { idx: idx, color: ROTULO_TRAMA[clave][0], negativa: clave === "rechazo", rotulo: rotuloTrama(tr), ids: ids, puntos: puntos, tiempoInicio: t, tiempoFin: t + dur };
      var bajada = copiasDeBajada(ids);
      if (bajada) { item.desdeCopias = bajada.desde; item.hastaCopias = bajada.hasta; item.copias = bajada.copias; }
      self.timeline.push(item);
      t += dur;
    });
  };

  AnimadorPaquetes.prototype.dibujarEn = function (idx, avance) {
    var item = this.timeline[idx];
    if (!item || !S.capaAnim) { return; }
    var svgNS = "http://www.w3.org/2000/svg";
    if (!this.marca || this.marca.parentNode !== S.capaAnim) {
      this.marca = document.createElementNS(svgNS, "circle");
      this.marca.setAttribute("r", 6);
      pintarSvg(this.marca, "stroke", "var(--sim-fondo)");
      this.marca.setAttribute("stroke-width", 1.5);
      this.marca.setAttribute("class", "paquete-anim");
      S.capaAnim.appendChild(this.marca);
    }
    this.ultimoAvance = avance;
    var tramos = item.puntos.length - 1;
    var pos = Math.max(0, Math.min(avance, 1)) * tramos;
    var i = Math.min(Math.floor(pos), tramos - 1);
    var f = pos - i;
    var a = item.puntos[i], b = item.puntos[i + 1];
    this.dibujarCopias(item, avance);
    pintarSvg(this.marca, "fill", item.color);
    this.marca.style.color = item.color;
    var x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f - 30;
    this.marca.setAttribute("cx", x);
    this.marca.setAttribute("cy", y);
    if (!this.activo || sinAnimacion()) { this.quitarAdornos(); return; }
    // La estela no dobla en las esquinas: arranca, como mucho, en el equipo del que sale este tramo.
    var cola = Math.max(0, f - 0.35);
    this.dibujarEstela(item.color, { x: a.x + (b.x - a.x) * cola, y: a.y + (b.y - a.y) * cola - 30 }, { x: x, y: y });
    this.dibujarRotulo(item, x, y);
    // El paquete queda encima de su estela.
    S.capaAnim.appendChild(this.marca);
  };

  AnimadorPaquetes.prototype.dibujarEstela = function (color, de, a) {
    if (!this.estela || this.estela.parentNode !== S.capaAnim) {
      this.degrade = nodoAnim("linearGradient", { id: "sim-estela", gradientUnits: "userSpaceOnUse" });
      [0, 1].forEach(function (i) {
        var parada = document.createElementNS("http://www.w3.org/2000/svg", "stop");
        parada.setAttribute("offset", i); parada.setAttribute("stop-opacity", i ? 0.85 : 0);
        this.degrade.appendChild(parada);
      }, this);
      this.estela = nodoAnim("line", { "class": "estela-anim", stroke: "url(#sim-estela)" });
    }
    Array.prototype.forEach.call(this.degrade.childNodes, function (parada) { parada.style.stopColor = color; });
    [this.degrade, this.estela].forEach(function (n) {
      n.setAttribute("x1", de.x); n.setAttribute("y1", de.y); n.setAttribute("x2", a.x); n.setAttribute("y2", a.y);
    });
  };

  AnimadorPaquetes.prototype.dibujarRotulo = function (item, x, y) {
    if (!this.rotulo || this.rotulo.parentNode !== S.capaAnim) {
      this.rotulo = nodoAnim("g", { "class": "rotulo-anim" });
      var fondo = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      var texto = document.createElementNS("http://www.w3.org/2000/svg", "text");
      texto.setAttribute("text-anchor", "middle");
      this.rotulo.appendChild(fondo); this.rotulo.appendChild(texto);
      this.rotulo.textoDe = null;
    }
    var caja = this.rotulo.firstChild, letras = this.rotulo.lastChild;
    if (this.rotulo.textoDe !== item) {
      this.rotulo.textoDe = item;
      letras.textContent = item.rotulo;
      var ancho = Math.ceil(letras.getComputedTextLength()) + 14;
      pintarSvg(caja, "stroke", item.color);
      caja.setAttribute("x", -ancho / 2); caja.setAttribute("y", -13); caja.setAttribute("width", ancho);
      caja.setAttribute("height", 18); caja.setAttribute("rx", 6);
    }
    this.rotulo.setAttribute("transform", "translate(" + x + " " + (y - 19) + ")");
  };

  AnimadorPaquetes.prototype.quitarAdornos = function () {
    [this.estela, this.degrade, this.rotulo].forEach(function (n) { if (n && n.parentNode) { n.parentNode.removeChild(n); } });
    this.estela = this.degrade = this.rotulo = null;
  };

  // El paquete llegó al final del recorrido (o a donde se cortó).
  AnimadorPaquetes.prototype.terminar = function () {
    this.activo = false;
    this.pausado = false;
    if (this.timeline.length) {
      this.idxActual = this.timeline.length - 1;
      this.dibujarEn(this.idxActual, 1);
    }
    mostrarLeyendaAnim(null);
    var donde = this.marcarFalla();
    if (donde) { destellar(donde); }
  };

  // Devuelve true si tomó a su cargo la animación del ping. Con `opciones.falla`
  // el paquete termina en rojo y con ✗ en el último equipo que alcanzó.
  AnimadorPaquetes.prototype.animar = function (tramas, opciones) {
    this.tramas = tramas || [];
    this.falla = opciones && opciones.falla ? opciones.falla : null;
    S.animToken++;
    limpiarAnim();
    this.parsear(this.tramas);
    if (!this.timeline.length) { return false; }
    this.tActual = 0;
    this.idxActual = 0;
    this.avisado = -1;
    if (sinAnimacion()) {
      this.idxActual = this.timeline.length - 1;
      this.dibujarEn(this.idxActual, 1);
      this.marcarFalla();
      this.avisar(this.idxActual);
      return true;
    }
    this.arrancar();
    registrar("animacion", "Animación de " + this.timeline.length + " tramas sobre la topología.");
    return true;
  };

  AnimadorPaquetes.prototype.arrancar = function () {
    var self = this;
    var miToken = ++this.miToken;
    this.activo = true;
    mostrarLeyendaAnim(leyendaTramas(this.tramas));
    var total = this.timeline[this.timeline.length - 1].tiempoFin;
    var ultimo = null;
    function cuadro(t) {
      if (miToken !== self.miToken || !self.activo) { return; }
      try {
        if (ultimo === null) { ultimo = t; }
        // Con la pestaña oculta rAF se frena: sin tope, al volver saltaría al final.
        if (!self.pausado) { self.tActual += Math.min(t - ultimo, 100) * self.velocidad; }
        ultimo = t;
        var tt = Math.min(self.tActual, total);
        var idx = self.timeline.length - 1;
        for (var i = 0; i < self.timeline.length; i++) {
          if (tt < self.timeline[i].tiempoFin) { idx = i; break; }
        }
        self.idxActual = idx;
        var it = self.timeline[idx];
        self.dibujarEn(idx, (tt - it.tiempoInicio) / (it.tiempoFin - it.tiempoInicio));
        self.avisar(idx);
        if (self.tActual >= total) {
          self.terminar();
          return;
        }
      } catch (e) {
        self.detener();
        registrar("animacion", "Error en animación: " + e.message);
        return;
      }
      requestAnimationFrame(cuadro);
    }
    requestAnimationFrame(cuadro);
  };

  AnimadorPaquetes.prototype.avisar = function (pos) {
    if (pos === this.avisado) { return; }
    this.avisado = pos;
    if (this.alCambiar) { this.alCambiar(this.timeline[pos] ? this.timeline[pos].idx : -1); }
  };

  // Un ping que se cortó termina como siempre: marca roja y ✗ en el equipo donde paró.
  AnimadorPaquetes.prototype.marcarFalla = function () {
    var ult = this.timeline[this.timeline.length - 1];
    if (!this.falla || !S.capaAnim || !ult) { return; }
    var neg = null;
    this.timeline.forEach(function (it) { if (it.negativa) { neg = it; } });
    var d = neg ? neg.puntos[0] : ult.puntos[ult.puntos.length - 1];
    var svgNS = "http://www.w3.org/2000/svg";
    if (this.marca) { pintarSvg(this.marca, "fill", "var(--sim-mal)"); this.marca.style.color = "var(--sim-mal)"; }
    this.quitarCruz();
    var cruz = document.createElementNS(svgNS, "text");
    cruz.setAttribute("x", d.x + 10); cruz.setAttribute("y", d.y - 24);
    cruz.setAttribute("font-size", "18"); pintarSvg(cruz, "fill", "var(--sim-mal)");
    cruz.textContent = "\u2717";
    S.capaAnim.appendChild(cruz);
    this.cruz = cruz;
    return { x: d.x, y: d.y - 30 };
  };

  // Se movió algún equipo: los recorridos toman las posiciones nuevas. Si la animación
  // ya terminó, el paquete y la ✗ se vuelven a ubicar donde quedaron. Si se borró un equipo
  // del recorrido, la animación se descarta: el paquete y la ✗ ya no tienen dónde ir.
  AnimadorPaquetes.prototype.reubicar = function () {
    if (!this.timeline.length) { return; }
    var nuevos = [];
    var vigente = this.timeline.every(function (it) {
      var puntos = [];
      var completo = it.ids.every(function (id) { var d = buscarDisp(id); if (d) { puntos.push(puntoEn(d)); } return !!d; });
      nuevos.push(puntos);
      return completo;
    });
    if (!vigente) { this.detener(); return; }
    this.timeline.forEach(function (it, k) { it.puntos = nuevos[k]; });
    if (this.activo || !this.marca || this.marca.parentNode !== S.capaAnim) { return; }
    this.dibujarEn(this.idxActual, this.ultimoAvance);
    if (this.cruz) { this.marcarFalla(); }
  };

  AnimadorPaquetes.prototype.quitarCruz = function () {
    if (this.cruz && this.cruz.parentNode) { this.cruz.parentNode.removeChild(this.cruz); }
    this.cruz = null;
  };

  AnimadorPaquetes.prototype.alternarPausa = function () {
    if (this.activo) { this.pausado = !this.pausado; }
    this.avisarEstado();
    return this.pausado;
  };

  AnimadorPaquetes.prototype.avisarEstado = function () {
    if (this.alEstado) { this.alEstado(); }
  };

  AnimadorPaquetes.prototype.establecerVelocidad = function (factor) { this.velocidad = factor > 0 ? factor : 1; };

  // Salta al inicio de una trama (índice dentro de res.tramas) y sigue desde ahí.
  AnimadorPaquetes.prototype.irATrama = function (idxTrama) {
    for (var pos = 0; pos < this.timeline.length; pos++) {
      if (this.timeline[pos].idx !== idxTrama) { continue; }
      this.quitarCruz();
      if (this.marca) { pintarSvg(this.marca, "fill", this.timeline[pos].color); }
      this.idxActual = pos;
      this.tActual = this.timeline[pos].tiempoInicio;
      this.dibujarEn(pos, 0);
      this.avisar(pos);
      // Sin animación sólo se muestra el cuadro de esa trama.
      if (!this.activo && !sinAnimacion()) {
        this.pausado = false;
        this.arrancar();
      }
      this.avisarEstado();
      return;
    }
  };

  AnimadorPaquetes.prototype.repetir = function () {
    if (this.tramas.length) { this.animar(this.tramas, { falla: this.falla }); }
  };

  AnimadorPaquetes.prototype.tramaActual = function () {
    var it = this.timeline[this.idxActual];
    return it ? it.idx : -1;
  };

  AnimadorPaquetes.prototype.detener = function () {
    this.miToken++;
    this.activo = false;
    this.pausado = false;
    if (this.marca && this.marca.parentNode) { this.marca.parentNode.removeChild(this.marca); }
    this.marca = null;
    this.quitarAdornos();
    mostrarLeyendaAnim(null);
    this.quitarCopias();
    this.quitarCruz();
    this.timeline = [];
    this.avisarEstado();
  };

  var animador = new AnimadorPaquetes();
  animador.alCambiar = marcarTramaActual;
  animador.alEstado = function () {
    var b = S.raiz && S.raiz.querySelector('.recorrido [data-foco="pausa"]');
    if (b) { b.textContent = animador.pausado ? "\u25B6 Reanudar" : "\u23F8 Pausar"; }
  };

  /* ---------------- Acerca de ---------------- */

  var URL_REPO = "https://github.com/fhleonardi/openredlab";
  var URL_SITIO = "https://fhleonardi.github.io/openredlab/";
  // Las guías se publican junto al simulador, generadas desde docs/*.md. La dirección es completa
  // para que sirvan también desde una copia descargada.
  var URL_GUIA_ALUMNO = URL_SITIO + "docs/guia-rapida-alumno.html";
  var URL_GUIA_DOCENTE = URL_SITIO + "docs/guia-docente.html";
  // El texto de la licencia MIT, que debe acompañar a cada copia: es el mismo para las dos obras.
  var TEXTO_MIT = [
    "Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the \"Software\"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:",
    "The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.",
    "THE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE."
  ];

  function enlaceExterno(url, texto) {
    return "<a href='" + url + "' target='_blank' rel='noopener'>" + texto + "</a>";
  }

  function armarAcerca() {
    var d = el("dialog", "acerca");
    d.setAttribute("aria-labelledby", "acerca-titulo");
    var cab = el("div", "cabacerca",
      "<img class='logo' src='" + LOGO_BLANCO + "' alt=''>" +
      "<div><h2 id='acerca-titulo'>Acerca de OpenRedLab</h2>" +
      "<p>Versión " + escapar(Escenarios.VERSION_APP) + "</p></div>");
    var cerrar = boton("✕", "cerraracerca");
    cerrar.setAttribute("aria-label", "Cerrar");
    cerrar.addEventListener("click", cerrarAcerca);
    cab.appendChild(cerrar);
    d.appendChild(cab);
    var cuerpo = el("div", "cuerpoacerca",
      "<p>Simulador de redes para aprender direccionamiento IP, subredes y diagnóstico. Es un solo archivo: " +
      "anda sin instalar nada y sin conexión.</p>" +
      "<h3>Manuales</h3><ul>" +
      "<li>" + enlaceExterno(URL_GUIA_ALUMNO, "Guía del alumno") + ": cómo armar, probar y diagnosticar una red.</li>" +
      "<li>" + enlaceExterno(URL_GUIA_DOCENTE, "Guía para docentes") + ": uso en clase, laboratorios y desafíos.</li>" +
      "<li>" + enlaceExterno(URL_SITIO + "docs/guia-ia.html", "Armar una red con una IA") + ": para que un asistente escriba el archivo de una red o de un laboratorio.</li></ul>" +
      "<h3>Quién lo hace</h3>" +
      "<p>Francisco Leonardi con " + enlaceExterno("https://opentecnologia.ar", "Open Tecnología") +
      " (Gualeguaychú, Entre Ríos). Nació para la cátedra de redes y se publica como código abierto para que " +
      "cualquier docente o alumno lo use y lo mejore.</p>" +
      "<h3>Código y licencia</h3><ul>" +
      "<li>Repositorio: " + enlaceExterno(URL_REPO, "github.com/fhleonardi/openredlab") + "</li>" +
      "<li>En línea: " + enlaceExterno(URL_SITIO, "fhleonardi.github.io/openredlab") + "</li>" +
      "<li>" + enlaceExterno(URL_REPO + "/blob/main/CHANGELOG.md", "Qué cambió en cada versión") + "</li>" +
      "<li>" + enlaceExterno(URL_REPO + "/issues", "Reportar un problema") + ": adjuntá la red (<i>Exportar</i>) y los pasos para repetirlo.</li>" +
      "<li>Licencia MIT © 2026 Francisco Leonardi.</li></ul>" +
      "<h3>Tus datos</h3>" +
      "<p>La red se guarda sólo en este navegador, y en los archivos que exportes. Lo que hacés no sale a " +
      "internet, salvo que actives <i>Resolver nombres reales</i> (o uses <i>Consultar en el DNS real</i>): " +
      "en ese caso el nombre que quieras resolver se le pregunta a Cloudflare.</p>" +
      "<h3>Bibliografía</h3><ul>" +
      "<li>Stallings, W. <cite>Comunicaciones y redes de computadores</cite> (Pearson, 2011).</li>" +
      "<li>Tanenbaum, A., Feamster, N. y Wetherall, D. <cite lang='en'>Computer Networks</cite> (Pearson, 2021).</li>" +
      "<li>Kurose, J. y Ross, K. <cite lang='en'>Computer Networking: A Top-Down Approach</cite> (9.ª ed.).</li>" +
      "<li>Sanders, C. <cite lang='en'>Practical Packet Analysis</cite> (3.ª ed.).</li></ul>" +
      "<h3>Terceros</h3>" +
      "<p>Los iconos de PC, servidor, firewall, internet, cámara, punto de acceso e IoT son de " +
      enlaceExterno("https://tabler.io/icons", "Tabler Icons") + " (v3.49.0, licencia MIT, © 2020-2026 Paweł Kuna). " +
      "Los de router, switch y hub son propios.</p>" +
      "<details><summary>Texto de la licencia MIT</summary><div class='licencia' lang='en' translate='no'>" +
      "<p>Copyright (c) 2026 Francisco Leonardi (OpenRedLab)<br>Copyright (c) 2020-2026 Paweł Kuna (Tabler Icons)</p>" +
      TEXTO_MIT.map(function (p) { return "<p>" + escapar(p) + "</p>"; }).join("") + "</div></details>");
    // Con el teclado se puede desplazar el texto.
    cuerpo.tabIndex = 0;
    d.appendChild(cuerpo);
    // Tocar afuera cierra. Se mira dónde empezó el toque: soltar afuera al seleccionar texto no cierra.
    var empezoAfuera = false;
    d.addEventListener("pointerdown", function (ev) { empezoAfuera = ev.target === d; });
    d.addEventListener("click", function (ev) { if (ev.target === d && empezoAfuera) { cerrarAcerca(); } });
    return d;
  }

  // Se mira el atributo: un navegador sin <dialog> no tiene la propiedad «open».
  function acercaAbierta() { return !!S.acerca && S.acerca.hasAttribute("open"); }

  function abrirAcerca() {
    var d = S.acerca;
    if (!d || acercaAbierta()) { return; }
    ocultarTip();
    ocultarFicha();
    if (typeof d.showModal === "function") { d.showModal(); }
    else { d.classList.add("sinmodal"); d.setAttribute("open", ""); }
    d.querySelector(".cuerpoacerca").scrollTop = 0;
  }

  function cerrarAcerca() {
    if (!acercaAbierta()) { return; }
    if (typeof S.acerca.close === "function") { S.acerca.close(); } else { S.acerca.removeAttribute("open"); }
  }

  /* ---------------- Exportar la red como imagen ---------------- */

  // Lo que se pasa del estilo calculado al SVG exportado: así no depende de las clases ni de las
  // variables del tema, y se ve igual en cualquier visor.
  var ESTILOS_IMAGEN = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap",
    "stroke-linejoin", "stroke-opacity", "opacity", "font-family", "font-size", "font-weight", "font-style",
    "text-anchor", "dominant-baseline", "paint-order", "visibility"];

  // El SVG de la red, sin los paneles, la selección ni la animación, y siempre con los colores del tema
  // claro, que se imprime y se lee mejor. Devuelve null si no hay nada para dibujar.
  function imagenSvg() {
    if (!(S.topologia.dispositivos || []).length || !S.capaMundo) { return null; }
    var svgNS = "http://www.w3.org/2000/svg";
    var oscuro = S.raiz.classList.contains("oscuro");
    if (oscuro) { S.raiz.classList.remove("oscuro"); }
    // Lo que se está haciendo en pantalla (un equipo o cable elegido, la herramienta de cable, una punta
    // que se mueve, el tamaño de los rótulos del modo presentación) no va a la imagen: se dibuja sin eso,
    // se copia, y se vuelve a dibujar como estaba.
    var guardado = { seleccionado: S.seleccionado, seleccion: S.seleccion, enlaceSel: S.enlaceSel, herramientaCable: S.herramientaCable,
      cableOrigen: S.cableOrigen, moviendoExtremo: S.moviendoExtremo, presentacion: S.presentacion, redResaltada: S.redResaltada,
      vista: { x: S.vista.x, y: S.vista.y, k: S.vista.k } };
    S.seleccionado = null; S.seleccion = []; S.enlaceSel = null; S.herramientaCable = null; S.cableOrigen = null;
    S.moviendoExtremo = null; S.presentacion = false; S.redResaltada = null;
    // Los rótulos se miden con el zoom de la pantalla: se dibujan al 100 % para que midan lo mismo siempre.
    S.vista = { x: 0, y: 0, k: 1 };
    aplicarVista();
    renderLienzo();
    try {
      var caja = null;
      [S.capaEnlaces, S.capaNodos].forEach(function (capa) {
        var b = capa.getBBox();
        if (!b.width && !b.height) { return; }
        caja = caja ? { x1: Math.min(caja.x1, b.x), y1: Math.min(caja.y1, b.y), x2: Math.max(caja.x2, b.x + b.width), y2: Math.max(caja.y2, b.y + b.height) }
          : { x1: b.x, y1: b.y, x2: b.x + b.width, y2: b.y + b.height };
      });
      if (!caja) { return null; }
      var margen = 24, titulo = 44;
      var nombre = String(S.topologia.nombre || "Red");
      var estiloRaiz = getComputedStyle(S.raiz);
      var fondo = estiloRaiz.getPropertyValue("--sim-fondo").trim() || "#ffffff";
      var texto = estiloRaiz.getPropertyValue("--sim-texto").trim() || "#000000";
      // Con «Redes IP», la leyenda va a la derecha del dibujo, sin tapar equipos.
      var vistaRedes = S.verDominios === "redes" ? calcularRedesIp() : null;
      var leyenda = vistaRedes ? leyendaSvg(vistaRedes.lista, texto,
        estiloRaiz.getPropertyValue("--sim-tenue").trim() || texto, estiloRaiz.getPropertyValue("--sim-mal").trim() || "#c00", vistaRedes) : null;
      var anchoDibujo = caja.x2 - caja.x1 + 2 * margen;
      var ancho = Math.ceil(Math.max(anchoDibujo + (leyenda ? leyenda.ancho + margen : 0), anchoTexto(nombre) + 2 * margen));
      var alto = Math.ceil(Math.max(caja.y2 - caja.y1, leyenda ? leyenda.alto : 0) + 2 * margen + titulo);
      var out = document.createElementNS(svgNS, "svg");
      out.setAttribute("xmlns", svgNS);
      out.setAttribute("width", ancho); out.setAttribute("height", alto);
      out.setAttribute("viewBox", "0 0 " + ancho + " " + alto);
      out.setAttribute("font-family", "system-ui,'Segoe UI',Roboto,Arial,sans-serif");
      var bg = document.createElementNS(svgNS, "rect");
      bg.setAttribute("width", "100%"); bg.setAttribute("height", "100%"); bg.setAttribute("fill", fondo);
      out.appendChild(bg);
      var tit = document.createElementNS(svgNS, "text");
      tit.setAttribute("x", margen); tit.setAttribute("y", margen + 10);
      tit.setAttribute("font-size", "18"); tit.setAttribute("font-weight", "700"); tit.setAttribute("fill", texto);
      tit.textContent = nombre;
      out.appendChild(tit);
      var dibujo = document.createElementNS(svgNS, "g");
      var dx = ((leyenda ? anchoDibujo : ancho) - (caja.x2 - caja.x1)) / 2 - caja.x1;
      dibujo.setAttribute("transform", "translate(" + dx + " " + (margen + titulo - caja.y1) + ")");
      [S.capaEnlaces, S.capaNodos].forEach(function (capa) { dibujo.appendChild(copiarConEstilo(capa)); });
      out.appendChild(dibujo);
      if (leyenda) {
        leyenda.nodo.setAttribute("transform", "translate(" + Math.round(anchoDibujo) + " " + (margen + titulo) + ")");
        out.appendChild(leyenda.nodo);
      }
      Array.prototype.forEach.call(out.querySelectorAll(".seleccion,title"), function (n) { n.parentNode.removeChild(n); });
      Array.prototype.forEach.call(out.querySelectorAll("*"), function (n) {
        ["class", "tabindex", "role", "aria-label", "aria-hidden", "data-id", "focusable", "pointer-events"].forEach(function (a) { n.removeAttribute(a); });
      });
      return new XMLSerializer().serializeToString(out);
    } finally {
      if (oscuro) { S.raiz.classList.add("oscuro"); }
      Object.keys(guardado).forEach(function (k) { S[k] = guardado[k]; });
      aplicarVista();
      renderLienzo();
    }
  }

  // La leyenda de redes IP para la imagen: desplegada y sin resaltado.
  function leyendaSvg(lista, colorTexto, colorTenue, colorAviso, vista) {
    var svgNS = "http://www.w3.org/2000/svg";
    var g = document.createElementNS(svgNS, "g");
    var y = 0, ancho = 0;
    function linea(txt, x, tam, color, peso) {
      var t = document.createElementNS(svgNS, "text");
      t.setAttribute("x", x); t.setAttribute("y", y + tam);
      t.setAttribute("font-size", tam); t.setAttribute("fill", color);
      if (peso) { t.setAttribute("font-weight", peso); }
      t.textContent = txt;
      g.appendChild(t);
      ancho = Math.max(ancho, x + anchoTexto(txt, tam, peso || "400"));
      y += tam + 5;
    }
    linea("Redes IP", 0, 14, colorTexto, "700");
    y += 2;
    if (!lista.length) { linea("Ninguna interfaz conectada tiene IP.", 0, 12, colorTenue); }
    lista.forEach(function (r) {
      var muestra = document.createElementNS(svgNS, "rect");
      muestra.setAttribute("x", 0); muestra.setAttribute("y", y + 2);
      muestra.setAttribute("width", 12); muestra.setAttribute("height", 12); muestra.setAttribute("rx", 3);
      muestra.setAttribute("fill", r.color);
      g.appendChild(muestra);
      linea(r.clave, 20, 13, colorTexto, "600");
      if (vista && vlanesTexto(r, vista)) { linea(vlanesTexto(r, vista), 20, 12, colorTexto, "600"); }
      linea(miembrosTexto(r), 20, 12, colorTenue);
      avisosTexto(r).forEach(function (a) { linea("\u26A0 " + a, 20, 12, colorAviso, "600"); });
      y += 4;
    });
    return { nodo: g, ancho: Math.ceil(ancho), alto: Math.ceil(y) };
  }

  // Lo que mide un texto de la imagen (por defecto, el título), con la misma letra.
  function anchoTexto(texto, tam, peso) {
    var t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("font-size", String(tam || 18)); t.setAttribute("font-weight", peso || "700");
    t.setAttribute("font-family", "system-ui,'Segoe UI',Roboto,Arial,sans-serif");
    t.textContent = texto;
    S.svg.appendChild(t);
    var w = t.getComputedTextLength() || texto.length * 12;
    S.svg.removeChild(t);
    return Math.ceil(w) + 4;
  }

  // Copia profunda de un nodo del lienzo con el estilo calculado de cada elemento escrito en él.
  function copiarConEstilo(original) {
    var copia = original.cloneNode(true);
    var de = [original].concat(Array.prototype.slice.call(original.querySelectorAll("*")));
    var a = [copia].concat(Array.prototype.slice.call(copia.querySelectorAll("*")));
    for (var i = 0; i < de.length; i++) {
      var calc = getComputedStyle(de[i]);
      var estilo = [];
      ESTILOS_IMAGEN.forEach(function (p) {
        var v = calc.getPropertyValue(p);
        if (v && v !== "normal" && v !== "auto") { estilo.push(p + ":" + v); }
      });
      a[i].removeAttribute("style");
      if (calc.display === "none") { estilo.push("display:none"); }
      if (estilo.length) { a[i].setAttribute("style", estilo.join(";")); }
    }
    return copia;
  }

  function armarDialogoImagen() {
    var d = el("dialog", "confirmar imagen");
    d.setAttribute("aria-labelledby", "imagen-titulo");
    d.appendChild(el("h2", "", "Exportar la red como imagen")).id = "imagen-titulo";
    d.appendChild(el("p", "", "Se baja toda la red, con su nombre arriba, sin los paneles y con los colores del tema claro."));
    var formatos = el("div", "formatos");
    [["png", "PNG", "para un documento o una presentación"], ["svg", "SVG", "se agranda sin perder nitidez"]].forEach(function (f) {
      var b = boton("", "formato");
      b.setAttribute("data-formato", f[0]);
      b.innerHTML = "<b>" + f[1] + "</b><small>" + f[2] + "</small>";
      b.addEventListener("click", function () { cerrarImagen(); exportarImagen(f[0]); });
      formatos.appendChild(b);
    });
    d.appendChild(formatos);
    var fila = el("div", "botones");
    var no = boton("Cancelar", "cancelar");
    no.addEventListener("click", cerrarImagen);
    fila.appendChild(no);
    d.appendChild(fila);
    var empezoAfuera = false;
    d.addEventListener("pointerdown", function (ev) { empezoAfuera = ev.target === d && fueraDe(d, ev); });
    d.addEventListener("click", function (ev) { if (ev.target === d && empezoAfuera) { cerrarImagen(); } });
    return d;
  }

  function imagenAbierta() { return !!S.dialogoImagen && S.dialogoImagen.hasAttribute("open"); }

  function cerrarImagen() {
    if (!imagenAbierta()) { return; }
    if (typeof S.dialogoImagen.close === "function") { S.dialogoImagen.close(); } else { S.dialogoImagen.removeAttribute("open"); }
  }

  function pedirImagen() {
    var d = S.dialogoImagen;
    if (!d || imagenAbierta()) { return; }
    if (!(S.topologia.dispositivos || []).length) { avisar("El lienzo está vacío: no hay nada para exportar."); return; }
    ocultarTip();
    ocultarFicha();
    if (typeof d.showModal === "function") { d.showModal(); }
    else { d.classList.add("sinmodal"); d.setAttribute("open", ""); }
    d.querySelector("button[data-formato=png]").focus();
  }

  function descargarBlob(blob, nombreArchivo) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nombreArchivo;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  // Al doble, salvo que pase los 8000 px de lado o los 16 millones de píxeles: más que eso, un
  // celular no lo puede dibujar y la imagen sale en blanco.
  function escalaPng(ancho, alto) {
    return Math.min(2, 8000 / Math.max(ancho, alto, 1), Math.sqrt(16000000 / Math.max(ancho * alto, 1)));
  }

  // PNG al doble de resolución, para que se lea bien impreso; si es muy grande, a menos.
  function exportarImagen(formato) {
    var svg;
    try { svg = imagenSvg(); }
    catch (e) { registrar("exportar", "No se pudo armar la imagen: " + e.message); avisar("No se pudo exportar la imagen."); return; }
    if (!svg) { avisar("El lienzo está vacío: no hay nada para exportar."); return; }
    var base = nombreDeArchivo(S.topologia.nombre || "red");
    if (formato === "svg") {
      descargarBlob(new Blob([svg], { type: "image/svg+xml" }), base + ".svg");
      registrar("exportar", "Se exportó la red como imagen SVG.");
      return;
    }
    var img = new Image();
    img.onload = function () {
      try {
        var escala = escalaPng(img.width, img.height);
        var lienzo = document.createElement("canvas");
        lienzo.width = Math.max(1, Math.round(img.width * escala)); lienzo.height = Math.max(1, Math.round(img.height * escala));
        var ctx = lienzo.getContext("2d");
        if (!ctx) { throw new Error("el navegador no pudo crear la imagen"); }
        ctx.scale(escala, escala);
        ctx.drawImage(img, 0, 0);
        lienzo.toBlob(function (blob) {
          if (!blob) { avisar("No se pudo exportar la imagen."); return; }
          descargarBlob(blob, base + ".png");
          registrar("exportar", "Se exportó la red como imagen PNG.");
        }, "image/png");
      } catch (e) { registrar("exportar", "No se pudo armar el PNG: " + e.message); avisar("No se pudo exportar la imagen."); }
    };
    img.onerror = function () { avisar("No se pudo exportar la imagen."); };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  /* ---------------- Nueva red ---------------- */

  // Se pregunta antes de limpiar: quien no conoce Deshacer no tiene que perder su red de un toque.
  function armarConfirmar() {
    var d = el("dialog", "confirmar");
    d.setAttribute("aria-labelledby", "confirmar-titulo");
    d.setAttribute("aria-describedby", "confirmar-texto");
    d.appendChild(el("h2", "", "¿Limpiar el lienzo?")).id = "confirmar-titulo";
    d.appendChild(el("p", "", "")).id = "confirmar-texto";
    var fila = el("div", "botones");
    var no = boton("Cancelar", "cancelar");
    no.addEventListener("click", cerrarConfirmar);
    var si = boton("Limpiar", "limpiar");
    si.addEventListener("click", limpiarLienzo);
    fila.appendChild(no); fila.appendChild(si);
    d.appendChild(fila);
    // Tocar afuera es cancelar.
    var empezoAfuera = false;
    d.addEventListener("pointerdown", function (ev) { empezoAfuera = ev.target === d && fueraDe(d, ev); });
    d.addEventListener("click", function (ev) { if (ev.target === d && empezoAfuera) { cerrarConfirmar(); } });
    return d;
  }

  // El margen interior de la ventana también la tiene por destino del toque: se mira la posición.
  function fueraDe(d, ev) {
    var r = d.getBoundingClientRect();
    return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
  }

  function confirmarAbierto() { return !!S.confirmar && S.confirmar.hasAttribute("open"); }

  function cerrarConfirmar() {
    if (!confirmarAbierto()) { return; }
    if (typeof S.confirmar.close === "function") { S.confirmar.close(); } else { S.confirmar.removeAttribute("open"); }
  }

  // ¿Hay algo cargado? El modo no cuenta, y tampoco las listas ni los campos vacíos.
  function tieneDatos(valor) {
    if (Array.isArray(valor)) { return valor.length > 0; }
    if (valor && typeof valor === "object") {
      return Object.keys(valor).some(function (k) { return k !== "modo" && tieneDatos(valor[k]); });
    }
    return !!valor;
  }

  function pedirNuevaRed() {
    var d = S.confirmar;
    if (!d || confirmarAbierto()) { return; }
    var equipos = (S.topologia.dispositivos || []).length;
    var hayEjercicio = tieneDatos(S.topologia.escenario);
    var hayEnunciado = !!textoEnunciado();
    if (!equipos && !hayEjercicio && !hayEnunciado) { avisar("El lienzo ya está vacío."); return; }
    var partes = [];
    if (equipos) {
      partes.push((equipos === 1 ? "Se quita el equipo del lienzo" : "Se quitan los " + equipos + " equipos del lienzo") +
        ((S.topologia.enlaces || []).length ? " y sus cables." : "."));
    }
    var extras = [];
    if (hayEnunciado) { extras.push("el enunciado"); }
    if (hayEjercicio) { extras.push("lo cargado para el ejercicio de esta red (objetivos, fallas, sectores o bloque)"); }
    if (extras.length) { partes.push((equipos ? "También se quita " : "Se quita ") + extras.join(" y ") + "."); }
    partes.push("Lo podés recuperar con Deshacer.");
    d.querySelector("p").textContent = partes.join(" ");
    ocultarTip();
    ocultarFicha();
    if (typeof d.showModal === "function") { d.showModal(); }
    else { d.classList.add("sinmodal"); d.setAttribute("open", ""); }
    d.querySelector("button.cancelar").focus();
  }

  function limpiarLienzo() {
    cerrarConfirmar();
    desarmarHerramientas();
    S.moviendoExtremo = null;
    guardarRed();
    // Un lienzo vacío no muestra resultados, consola ni capturas de lo que se quitó.
    S.ultimo = null; S.ultimoDhcp = null; S.lineasConsola = [];
    var cap = S.captura;
    cap.activa = false; cap.enlace = ""; cap.paquetes = []; cap.n = 0; cap.sel = null; cap.descartados = 0; cap.desplazamiento = 0; cap.focoPendiente = null;
    // En el celular el menú taparía el lienzo recién vaciado.
    S.barra.classList.remove("menuabierto");
    S.barra.querySelector(".menucel").setAttribute("aria-expanded", "false");
    cargarTopologiaAjustada({ version: Escenarios.VERSION_FORMATO, nombre: "Red nueva", dispositivos: [], enlaces: [], escenario: null });
    registrar("topologia", "Se limpió el lienzo.");
    avisar("Lienzo vacío. Deshacer trae la red anterior.");
  }

  function esEnlaceAcerca(hash) { return /^#acerca[.,;:)]*$/i.test(hash); }

  // La dirección puede pedir la ventana «Acerca de» o un ejemplo.
  function seguirEnlace(ev) {
    // La pregunta hablaba de la red que había.
    cerrarConfirmar();
    cerrarImagen();
    cerrarAtajos();
    if (!esEnlaceAcerca(location.hash)) {
      cerrarAcerca();
      seguirEnlaceAEjemplo();
      return;
    }
    // «#acerca» no queda en la dirección: vuelve a ser la de antes. Así sigue nombrando el ejemplo
    // abierto y «Atrás» del navegador no lo vuelve a cargar encima del trabajo.
    var antes = ev && ev.oldURL && ev.oldURL.indexOf("#") >= 0 ? ev.oldURL.slice(ev.oldURL.indexOf("#")) : "";
    if (esEnlaceAcerca(antes)) { antes = ""; }
    try { history.replaceState(null, "", antes || location.pathname + location.search); }
    catch (e) { /* sin permiso para cambiar la dirección: queda como estaba */ }
    abrirAcerca();
  }

  /* ---------------- Ejemplos y enlaces a un ejemplo ---------------- */

  function ejemploDe(id) {
    for (var i = 0; i < Escenarios.EJEMPLOS.length; i++) {
      if (Escenarios.EJEMPLOS[i].id === id) { return Escenarios.EJEMPLOS[i]; }
    }
    return null;
  }

  function abrirEjemplo(ej) {
    S.ejemploPedido = null;
    cargarTopologiaAjustada(clonar(ej.topologia), ej.id);
    registrar("ejemplo", "Se cargó el ejemplo " + ej.nombre);
  }

  // «…#ejemplo=mikrotik»: la dirección nombra el ejemplo abierto, así se puede compartir. Al abrir
  // cualquier otra red, el nombre se quita. replaceState no agrega entradas al historial ni avisa
  // con hashchange.
  function anotarEnlaceEjemplo(id) {
    if (!id && location.hash.indexOf("#ejemplo=") !== 0) { return; }
    try { history.replaceState(null, "", id ? "#ejemplo=" + id : location.pathname + location.search); }
    catch (e) { /* hay navegadores que no lo permiten en un archivo local: se sigue sin cambiar la dirección */ }
  }

  // Abre el ejemplo que pide la dirección. Si el lienzo está vacío y hay una red guardada, no la pisa:
  // ofrece las dos cosas y elige el usuario. Si había una red en el lienzo, Deshacer la trae de vuelta.
  function seguirEnlaceAEjemplo() {
    if (S.ejemploPedido) { S.ejemploPedido = null; actualizarLienzoVacio(); }
    var m = /^#ejemplo=(.*)$/.exec(location.hash);
    if (!m) { return; }
    // Un enlace pegado en un texto puede llegar con mayúsculas o con el punto final de la oración.
    var id = m[1].toLowerCase().replace(/[.,;:)]+$/, "");
    var ej = ejemploDe(id);
    if (!ej) { avisar("El enlace pide un ejemplo que no existe: «" + m[1] + "». Elegí uno en «Ejemplos…»."); return; }
    var habia = (S.topologia.dispositivos || []).length > 0;
    if (!habia && (S.trabajoPrevio || S.guardadoIlegible)) {
      S.ejemploPedido = ej;
      actualizarLienzoVacio();
      anunciar("El enlace abre el ejemplo " + ej.nombre + ". Hay una red guardada: elegí qué hacer.");
      return;
    }
    abrirEjemplo(ej);
    if (habia) { avisar(("Se abrió el ejemplo «" + ej.nombre + "». Con Deshacer volvés a la red anterior. " + avisoEnunciado()).trim()); }
  }

  /* ---------------- Registro, persistencia, importar/exportar ---------------- */

  function registrar(codigo, texto) {
    var linea = "[" + momentoAbs() + " " + momentoRel() + "] " + codigo + " — " + texto;
    S.registro.push(linea);
    if (S.registro.length > 400) {
      S.registro.shift();
      S.registroDescartadas++;
    }
    if (typeof codigo === "string" && /^D\d/.test(codigo)) {
      consolaAgregar(codigo + " — " + texto, true);
    }
  }

  function textoRegistro() {
    var lineas = S.registro.slice();
    if (S.registroDescartadas > 0) {
      lineas.unshift("[AVISO] Registro truncado: se descartaron " + S.registroDescartadas +
        " entradas anteriores; sólo se conservan las últimas 400.");
    }
    return lineas.join("\n");
  }

  // Con el lienzo vacío se explica cómo empezar y, si quedó trabajo de la
  // sesión anterior, se ofrece recuperarlo: no se carga solo, porque en una
  // PC compartida del laboratorio el siguiente no tiene por qué verlo.
  function actualizarLienzoVacio() {
    if (!S.lienzoVacio) { return; }
    var hayEquipos = (S.topologia.dispositivos || []).length > 0;
    if (hayEquipos) {
      // El ofrecimiento del enlace se dejó de lado: la dirección ya no nombra la red que hay.
      if (S.ejemploPedido) { S.ejemploPedido = null; anotarEnlaceEjemplo(); }
      S.trabajoPrevio = null; S.guardadoIlegible = false;
    }
    S.lienzoVacio.hidden = hayEquipos;
    if (hayEquipos) { return; }
    S.lienzoVacio.innerHTML = "<b>Lienzo vacío</b>Arrastrá un dispositivo desde la paleta, o abrí una red con " +
      "<i>Ejemplos…</i> o <i>Importar</i>.";
    if (S.ejemploPedido) {
      var pedido = S.ejemploPedido;
      var cajaEnlace = el("div", "recuperar", "El enlace abre el ejemplo «" + escapar(pedido.nombre) + "»." +
        (S.trabajoPrevio ? " Si lo abrís, reemplaza a la red guardada." : "") +
        (S.guardadoIlegible ? " Hay una red guardada que esta versión no puede leer: si abrís el ejemplo, se reemplaza." : ""));
      var filaEnlace = el("div", "");
      var bAbrir = boton("Abrir el ejemplo", "primario");
      bAbrir.setAttribute("data-foco", "abrir-enlace");
      bAbrir.addEventListener("click", function () { abrirEjemplo(pedido); });
      filaEnlace.appendChild(bAbrir);
      cajaEnlace.appendChild(filaEnlace);
      S.lienzoVacio.appendChild(cajaEnlace);
    }
    if (S.trabajoPrevio) {
      var n = (S.trabajoPrevio.dispositivos || []).length;
      var caja = el("div", "recuperar", "Hay una red guardada de la sesión anterior" +
        (S.trabajoPrevio.nombre ? ", «" + escapar(S.trabajoPrevio.nombre) + "»" : "") +
        " (" + (n ? n + (n === 1 ? " equipo" : " equipos") : "sólo el enunciado") + ").");
      var fila = el("div", "");
      var bRec = boton("Recuperar el trabajo anterior", "primario");
      bRec.addEventListener("click", function () {
        var previo = S.trabajoPrevio;
        S.trabajoPrevio = null;
        cargarTopologiaAjustada(previo);
        registrar("guardado", "Se recuperó el trabajo de la sesión anterior.");
        avisar(("Se recuperó el trabajo de la sesión anterior. " + avisoEnunciado()).trim());
      });
      var bDes = boton("Descartar");
      bDes.addEventListener("click", function () {
        S.trabajoPrevio = null;
        try { localStorage.removeItem("simuladorRedes.topologia"); } catch (e) { /* sin almacenamiento: se sigue igual */ }
        actualizarLienzoVacio();
        anunciar("Se descartó el trabajo guardado.");
      });
      fila.appendChild(bRec); fila.appendChild(bDes);
      caja.appendChild(fila);
      S.lienzoVacio.appendChild(caja);
    }
  }

  // Equipos o un enunciado escrito: cualquiera de los dos es trabajo que no se tiene que perder.
  function hayQueGuardar(t) {
    return !!((t.dispositivos || []).length || (typeof t.enunciado === "string" && t.enunciado.trim()));
  }

  function guardarRed() {
    // Un lienzo vacío no pisa lo guardado: sigue disponible para recuperarlo.
    if (!hayQueGuardar(S.topologia)) { return; }
    try {
      localStorage.setItem("simuladorRedes.topologia", JSON.stringify(S.topologia));
    } catch (e) {
      if (!S.avisoGuardado) {
        S.avisoGuardado = true;
        registrar("guardado", "El navegador bloqueó el autoguardado; la aplicación sigue andando sin guardar.");
      }
    }
  }

  function autoguardar() {
    var previa = null;
    try { previa = localStorage.getItem("simuladorRedes.topologia"); }
    catch (e) { /* sin almacenamiento: se sigue igual */ }
    if (previa && (!S.topologia || !hayQueGuardar(S.topologia))) {
      var imp = null;
      try { imp = Escenarios.recuperar(previa); } catch (e1) { /* se trata como ilegible */ }
      if (!imp || !imp.ok) { S.guardadoIlegible = true; }
      else if (hayQueGuardar(imp.topologia)) { S.trabajoPrevio = imp.topologia; }
    }
    setInterval(guardarRed, 30000);
    window.addEventListener("beforeunload", guardarRed);
  }

  function importarPorArchivo() {
    var inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".json,application/json";
    inp.addEventListener("change", function () {
      if (inp.files && inp.files[0]) { importarTextoDeArchivo(inp.files[0]); }
    });
    inp.click();
  }

  function importarTextoDeArchivo(archivo) {
    var lector = new FileReader();
    lector.onload = function () {
      var res;
      try { res = Escenarios.importar(String(lector.result)); }
      catch (e) {
        registrar("importar", "Archivo inválido: " + e.message);
        avisar("No se pudo abrir el archivo: tiene datos que el simulador no puede leer.");
        return;
      }
      if (!res.ok) {
        registrar("importar", "El archivo no pasó la validación: " + res.errores.map(function (x) { return x.mensaje; }).join(" | "));
        // En pantalla, el primer problema y cuántos más hay: el resto queda en el registro.
        var otros = res.errores.length - 1;
        avisar("No se pudo abrir el archivo. " + res.errores[0].mensaje +
          (otros ? " (Y " + otros + (otros === 1 ? " problema más.)" : " problemas más.)") : ""));
        return;
      }
      cargarTopologiaAjustada(res.topologia);
      registrar("importar", "Topología importada: " + (res.topologia.nombre || "sin nombre") + ".");
    };
    lector.readAsText(archivo);
  }

  function descargarTexto(texto, nombreArchivo) {
    var blob = new Blob([texto], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nombreArchivo;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function exportarActual() {
    try { descargarTexto(Escenarios.exportar(S.topologia), "topologia.json"); }
    catch (e) { registrar("exportar", "No se pudo exportar."); }
  }

  // Nombre de archivo a partir del nombre de la red: "Lab 1 — Un solo problema" → "lab-1-un-solo-problema".
  function nombreDeArchivo(texto) {
    var base = String(texto || "laboratorio").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return base || "laboratorio";
  }

  function exportarParaAlumnoActual() {
    var esc = S.topologia.escenario || {};
    var fallas = (esc.fallas || []).length;
    try {
      descargarTexto(Escenarios.exportarParaAlumno(S.topologia), nombreDeArchivo(S.topologia.nombre) + "-ALUMNO.json");
      var sectores = (esc.requerimientos || esc.sectores || []).length;
      var texto = "Se exportó la versión del alumno: " + fallas + (fallas === 1 ? " falla aplicada" : " fallas aplicadas") +
        " y " + (esc.objetivos || []).length + " objetivos, sin la lista de fallas" +
        (sectores ? "; desafío de " + sectores + " sectores, con la red sin direccionar." : ".");
      registrar("exportar", texto);
      avisar(texto);
    } catch (e) { registrar("exportar", "No se pudo exportar la versión del alumno: " + e.message); }
  }

  /* ---------------- API pública ---------------- */

  function actualizarBotonAlumno() {
    if (!S.botonAlumno) { return; }
    var escA = S.topologia.escenario;
    var hayLab = !!(escA && ((escA.fallas || []).length || (escA.objetivos || []).length ||
      (escA.requerimientos || escA.sectores || []).length));
    S.botonAlumno.hidden = S.modo !== "docente";
    S.botonAlumno.disabled = !hayLab;
    S.botonAlumno.title = hayLab ? "Baja la red con las fallas aplicadas y sin la lista de fallas (en un desafío, sin direccionar), para repartir"
      : "Esta red no tiene fallas, objetivos ni sectores: no es un laboratorio";
  }

  // Qué clase de ejercicio es la red abierta, o null. No depende del modo elegido en la barra.
  function ejercicioAbierto() {
    var esc = S.topologia && S.topologia.escenario;
    if (!esc) { return null; }
    var sectores = sectoresPedidos(esc);
    var objetivos = (esc.objetivos || []).length;
    var fallas = (esc.fallas || []).length;
    if (!sectores && !objetivos && !fallas && !esc.ejercicio) { return null; }
    function cuantos(n, uno, varios) { return n + " " + (n === 1 ? uno : varios); }
    var partes = [];
    if (sectores) { partes.push(cuantos(sectores, "sector para direccionar", "sectores para direccionar")); }
    if (objetivos) { partes.push(cuantos(objetivos, "objetivo por cumplir", "objetivos por cumplir")); }
    if (fallas) { partes.push("versión del docente, con " + cuantos(fallas, "falla sin aplicar", "fallas sin aplicar")); }
    if (!partes.length) { partes.push("hay algo roto en la red: encontralo"); }
    var verificar = sectores ? "Verificar diseño VLSM" : (objetivos ? "Verificar" : "");
    return {
      vlsm: !!sectores,
      tipo: sectores ? "Desafío VLSM" : "Laboratorio",
      detalle: partes.join(" · "),
      como: verificar ? "Se comprueba con «" + verificar + "», en la pestaña Simulación." : ""
    };
  }

  function actualizarCinta() {
    if (!S.cinta) { return; }
    var ej = ejercicioAbierto();
    S.cinta.hidden = !ej;
    if (!ej) { S.cinta.innerHTML = ""; return; }
    S.cinta.classList.toggle("vlsm", ej.vlsm);
    var nombre = String(S.topologia.nombre || "").trim();
    S.cinta.innerHTML = "<b>" + ej.tipo + "</b>" +
      (nombre ? "<span class='nombre' title='" + escapar(nombre) + "'>" + escapar(nombre) + "</span>" : "") +
      "<span>" + escapar(ej.detalle) + "</span>" +
      (ej.como ? "<span class='como'>" + escapar(ej.como) + "</span>" : "");
  }

  function renderTodo() {
    actualizarBotonAlumno();
    actualizarCinta();
    renderLienzo();
    renderPropiedades();
    renderInferior();
    refrescarCalculo();
    var botones = S.raiz.querySelectorAll("[data-modo]");
    for (var i = 0; i < botones.length; i++) {
      var esActivo = botones[i].getAttribute("data-modo") === S.modo;
      botones[i].classList.toggle("activo", esActivo);
      botones[i].setAttribute("aria-pressed", String(esActivo));
    }
  }

  // Lo que abre el usuario (un ejemplo, un archivo importado, el trabajo
  // recuperado) aparece entero en la vista. cargarTopologia sola no mueve la
  // vista: la usa el Autotest para devolver la red tal como estaba.
  function cargarTopologiaAjustada(topologia, idEjemplo) {
    anotarEnlaceEjemplo(idEjemplo);
    // Abrir otra red se puede deshacer: la que había queda en el historial.
    var historial = S.deshacer;
    if ((S.topologia.dispositivos || []).length || S.topologia.escenario || textoEnunciado()) { historial = historial.concat([pasoActual()]).slice(-60); }
    cargarTopologia(topologia);
    S.deshacer = historial;
    ajustarVista();
    if (S.prop) { S.prop.scrollTop = 0; }
    if (avisoEnunciado()) { avisar(avisoEnunciado()); }
  }

  // Cambia la red del lienzo: se corta la animación en curso, no queda una prueba que repetir sobre
  // ella y se descartan las fallas en vivo, el DNS real y la selección.
  function olvidarRed() {
    S.guias = {}; S.guiaPaso = {};
    S.prefijoPrueba = null;
    S.seleccion = [];
    if (S.capaAnim) { S.animToken++; limpiarAnim(); }
    if (S.ultimo && S.ultimo.colision) { S.ultimo = null; }
    if (S.ultimo) { S.ultimo.otraRed = true; }
    // La verificación también: sus campos escribirían en la red que llega.
    S.ultimaVerif = null; S.panelRes = "ping";
    S.fallasVivas = { enlaces: {}, equipos: {} };
    S.herramientaFalla = null;
    S.dnsRealActivo = false; S.dnsReal = {}; S.dnsRealOcupado = false; S.dnsRealGeneracion += 1;
    S.seleccionado = null; S.enlaceSel = null;
  }

  function cargarTopologia(topologia) {
    olvidarRed();
    S.redesAbiertas += 1; S.redActual = S.redesAbiertas;
    S.topologia = clonar(topologia);
    S.deshacer = []; S.rehacer = [];
    reconstruirEstado();
    recontarNombres();
    renderTodo();
  }

  function topologiaActual() {
    return clonar(S.topologia);
  }

  function seleccionarEnlace(idEnlace) {
    S.moviendoExtremo = null;
    S.seleccionado = null;
    S.seleccion = [];
    S.enlaceSel = idEnlace;
    renderLienzo();
    renderPropiedades();
  }

  function seleccionar(idDispositivo) {
    S.moviendoExtremo = null;
    S.seleccion = [];
    if (idDispositivo && idDispositivo !== S.seleccionado && claveDe(buscarDisp(idDispositivo)) === "firewall") {
      S.pestañaProps = "filtrado";
    }
    S.seleccionado = idDispositivo;
    S.enlaceSel = null;
    renderLienzo();
    renderPropiedades();
    refrescarCalculo();
  }

  function setModo(modo) {
    S.modo = modo;
    // Desafío abre Simulación: ahí está "Verificar diseño VLSM".
    if (modo === "subredes") { S.pestañaInf = "calculo"; }
    else { S.pestañaInf = "simulacion"; }
    renderTodo();
    registrar("modo", "Modo " + modo + ". La topología cargada no cambió." +
      (modo === "docente" ? " No se muestran avisos de configuración." : ""));
  }

  return {
    iniciar: iniciar,
    cargarTopologia: cargarTopologia,
    topologiaActual: topologiaActual,
    imagenSvg: imagenSvg,
    redesIp: redesIp,
    // La ficha de un equipo, sin esperar al puntero; las usan las pruebas.
    mostrarFicha: mostrarFicha,
    ocultarFicha: ocultarFicha,
    fichaPendiente: fichaPendiente,
    fichaCerrando: fichaCerrando,
    htmlFicha: htmlFicha,
    vista: vista,
    escalaPng: escalaPng,
    seleccionar: seleccionar,
    seleccionarEnlace: seleccionarEnlace,
    animarPing: animarPing,
    animadorPaquetes: function () { return animador; },
    animarDhcp: animarDhcp,
    // Suma tramas a la captura activa, como cualquier ping o conexión; lo usa el Autotest.
    capturarTramas: capturarTramas,
    setModo: setModo,
    // Cortar o restaurar un cable ("enlace") o apagar o encender un equipo ("equipo") en la simulación,
    // sin tocar el diseño; lo usa el Autotest.
    alternarFalla: alternarFalla,
    fallasEnVivo: function () {
      return { enlaces: Object.keys(S.fallasVivas.enlaces), equipos: Object.keys(S.fallasVivas.equipos) };
    },
    registrar: registrar
  };
})();
