/* capa3-escenarios.js — Capa 3: persistencia, ejemplos y verificación.
 *
 * Objeto global `Escenarios` con las firmas del §5 del BASE.
 * JavaScript vanilla, sin DOM, sin dependencias. Usa los objetos globales
 * `Red` (capa 1) y `Motor` (capa 2): acá no se recalcula nada de
 * direccionamiento ni se diagnostica nada a mano.
 *
 * Decisiones:
 * - `validarTopologia` devuelve todos los errores juntos, no sólo el primero,
 *   y cada mensaje nombra el id o campo problemático para que el docente
 *   pueda corregirlo a mano en el JSON.
 * - El juego de interfaces de cada dispositivo se valida contra la tabla
 *   del §4 del BASE de forma exacta (mismos ids y mismos medios): el
 *   hardware es fijo, como en un equipo real.
 * - `aplicarFallas` nunca muta el original: trabaja sobre una copia profunda.
 * - `exportarParaAlumno` aplica las fallas y elimina la clave `fallas`, de
 *   modo que el archivo del alumno es una red que simplemente viene mal
 *   configurada, sin nada que espiar.
 * - `verificarDesafio` lee los `requerimientos` del escenario (también
 *   acepta `sectores`) y deriva la subred de cada sector de las IP y
 *   máscaras que el alumno configuró en los equipos: verifica la respuesta
 *   del alumno, no lo que declara el enunciado.
 */

var Escenarios = (function () {
  "use strict";

  /* ---------------- Tablas fijas ---------------- */

  // Versión de la app (semver). Cada PR que toca una capa la sube y suma su
  // entrada en CHANGELOG.md; el ensamblador controla que coincidan.
  var VERSION_APP = "1.31.1";

  // Versión del formato de archivo que escribe esta capa. Sube sólo si un
  // campo existente cambia o desaparece, y cada subida trae su migración.
  var VERSION_FORMATO = 1;

  // MIGRACIONES[n] lleva un archivo del formato n al n+1. Hoy hay uno solo.
  var MIGRACIONES = {};

  // Tipos de dispositivo reconocidos (§4 del BASE, más el punto de acceso).
  var TIPOS_VALIDOS = ["pc", "servidor", "switch-l2", "router", "camara", "iot", "ap", "internet", "splitter"];

  // Medios y tipos de enlace reconocidos.
  var MEDIOS_VALIDOS = ["ethernet", "fibra", "wireless"];

  // Lo que puede traer un puerto: `velocidadMbps`, el tope que anuncia al negociar, y `maxMbps`, su capacidad
  // (la tecnología del cobre, el módulo de la fibra o el estándar del Wi-Fi). Las listas son las del Motor.
  var VELOCIDADES_PUERTO = Motor.TOPES.slice();
  var CAPACIDADES_PUERTO = Object.keys(Motor.CAPACIDADES).reduce(function (todas, medio) {
    Motor.CAPACIDADES[medio].forEach(function (v) { if (todas.indexOf(v) < 0) { todas.push(v); } });
    return todas;
  }, []).sort(function (a, b) { return a - b; });

  // Juego de interfaces esperado por tipo: ids y medios exactos.
  var INTERFACES_ESPERADAS = {
    // Un servidor se conecta por cable, como un equipo de sala de servidores.
    servidor: [
      { id: "eth0", medio: "ethernet" }
    ],
    pc: [
      { id: "eth0", medio: "ethernet" },
      { id: "wlan0", medio: "wireless" }
    ],
    camara: [
      { id: "eth0", medio: "ethernet" },
      { id: "wlan0", medio: "wireless" }
    ],
    iot: [
      { id: "wlan0", medio: "wireless" }
    ],
    router: [
      { id: "g0/0", medio: "ethernet" },
      { id: "g0/1", medio: "ethernet" },
      { id: "fib0", medio: "fibra" },
      { id: "wlan0", medio: "wireless" }
    ],
    "switch-l2": [
      { id: "fa0/1", medio: "ethernet" },
      { id: "fa0/2", medio: "ethernet" },
      { id: "fa0/3", medio: "ethernet" },
      { id: "fa0/4", medio: "ethernet" },
      { id: "fa0/5", medio: "ethernet" },
      { id: "fa0/6", medio: "ethernet" },
      { id: "fa0/7", medio: "ethernet" },
      { id: "fa0/8", medio: "ethernet" },
      { id: "fib0", medio: "fibra" }
    ],
    // Internet: una nube con un solo puerto hacia el router o firewall de salida.
    internet: [
      { id: "eth0", medio: "ethernet" }
    ],
    // Punto de acceso: bridge de capa 2 entre el aire y el cable.
    ap: [
      { id: "wlan0", medio: "wireless" },
      { id: "eth0", medio: "ethernet" }
    ]
  };

  // Splitter óptico: una entrada y sus salidas. Sin modelo es 1:8.
  function puertosSplitter(n) {
    var lista = [{ id: "in", medio: "fibra" }];
    for (var i = 1; i <= n; i++) { lista.push({ id: "out" + i, medio: "fibra" }); }
    return lista;
  }
  INTERFACES_ESPERADAS.splitter = puertosSplitter(8);
  var MODELOS_SPLITTER = { "1x32": puertosSplitter(32) };

  // Modelos de router. El estándar es el de la tabla del §4; el de 8
  // puertos replica un equipo de oficina (por ejemplo, un MikroTik): cada
  // puerto es una interfaz ruteada que puede tener su propia subred.
  var MODELOS_ROUTER = {
    "8-puertos": [
      { id: "ether1", medio: "ethernet" },
      { id: "ether2", medio: "ethernet" },
      { id: "ether3", medio: "ethernet" },
      { id: "ether4", medio: "ethernet" },
      { id: "ether5", medio: "ethernet" },
      { id: "ether6", medio: "ethernet" },
      { id: "ether7", medio: "ethernet" },
      { id: "ether8", medio: "ethernet" },
      { id: "sfp1", medio: "fibra" },
      { id: "wlan1", medio: "wireless" }
    ],
    // Firewall: un router con estado (deja volver las respuestas de lo que
    // permitió) y puertos con nombre de rol.
    firewall: [
      { id: "wan", medio: "ethernet" },
      { id: "lan1", medio: "ethernet" },
      { id: "lan2", medio: "ethernet" },
      { id: "lan3", medio: "ethernet" },
      { id: "dmz", medio: "ethernet" }
    ],
    // ONT: el router que el proveedor de fibra deja en la casa.
    ont: [
      { id: "pon0", medio: "fibra" },
      { id: "lan1", medio: "ethernet" },
      { id: "lan2", medio: "ethernet" },
      { id: "lan3", medio: "ethernet" },
      { id: "lan4", medio: "ethernet" },
      { id: "wlan0", medio: "wireless" }
    ]
  };

  // Los routers y firewalls admiten cualquier juego de puertos, dentro de
  // este rango; el modelo sólo da el juego inicial y el estilo de nombres.
  var PUERTOS_ROUTER_MIN = 1;
  var PUERTOS_ROUTER_MAX = 16;

  // Switches de 24 y 48 puertos, además del estándar de 8.
  function puertosSwitch(n) {
    var lista = [];
    for (var i = 1; i <= n; i++) { lista.push({ id: "fa0/" + i, medio: "ethernet" }); }
    lista.push({ id: "fib0", medio: "fibra" });
    return lista;
  }
  // El hub repite todo por todos sus puertos: 8 de cobre, sin fibra.
  function puertosHub() {
    var lista = [];
    for (var i = 1; i <= 8; i++) { lista.push({ id: "fa0/" + i, medio: "ethernet" }); }
    return lista;
  }
  // La OLT trabaja como un switch: un puerto PON hacia los splitters y uno de subida.
  var MODELOS_SWITCH = {
    "24-puertos": puertosSwitch(24), "48-puertos": puertosSwitch(48), hub: puertosHub(),
    olt: [{ id: "up1", medio: "ethernet" }, { id: "pon0", medio: "fibra" }]
  };

  /* ---------------- Servidor DNS ----------------
   * servicios.dns = { zona, recursivo, registros: [{ nombre, tipo, valor,
   * prioridad?, ttl? }] }. El servidor es autoritativo de su zona: los
   * registros tienen que ser de esa zona. */
  var TIPOS_REGISTRO = ["A", "CNAME", "MX", "NS", "PTR"];

  function esNombreDominio(texto) {
    return typeof texto === "string" &&
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(texto);
  }

  function dentroDeZona(nombre, zona) {
    return nombre === zona || nombre.slice(-(zona.length + 1)) === "." + zona;
  }

  // Puertos en escucha de un servidor: { protocolo, puerto, nombre }.
  function validarEscuchando(d, etiqueta, anotar) {
    var lista = d.servicios && d.servicios.escuchando;
    if (lista === undefined || lista === null) { return; }
    var campo = etiqueta + ".servicios.escuchando";
    if (d.tipo !== "servidor") {
      anotar(campo, "Sólo un servidor atiende servicios en puertos, y \"" + d.id + "\" es " + d.tipo + ".");
      return;
    }
    if (!Array.isArray(lista)) {
      anotar(campo, "Los servicios del servidor \"" + d.id + "\" tienen que ser una lista.");
      return;
    }
    var vistos = {};
    lista.forEach(function (x, i) {
      var c = campo + "[" + i + "]";
      var quien = "El servicio " + (i + 1) + " del servidor \"" + d.id + "\"";
      if (!x || (x.protocolo !== "tcp" && x.protocolo !== "udp")) {
        anotar(c + ".protocolo", quien + " tiene que ser tcp o udp.");
        return;
      }
      var n = Number(x.puerto);
      if (!(n >= 1 && n <= 65535) || Math.floor(n) !== n) {
        anotar(c + ".puerto", quien + " tiene el puerto " + JSON.stringify(x.puerto) + ": va de 1 a 65535.");
        return;
      }
      var clave = x.protocolo + n;
      if (vistos[clave]) {
        anotar(c + ".puerto", quien + " repite " + x.protocolo.toUpperCase() + " " + n + ": un puerto lo atiende un solo servicio.");
      }
      vistos[clave] = true;
    });
  }

  // El nombre que se le puso a un cable, listo para anteponer: «Troncal: ».
  var LARGO_NOMBRE_CABLE = 40;
  function prefijoNombreCable(e) {
    return e && typeof e.nombre === "string" && e.nombre.trim() ? e.nombre.trim() + ": " : "";
  }

  // Calidad del enlace: latencia, jitter y pérdida.
  function validarCalidad(e, anotar) {
    var campo = "enlaces." + e.id;
    var km = e.distanciaKm;
    if (km !== undefined && km !== null && !(typeof km === "number" && km >= 0 && km <= 100)) {
      anotar(campo + ".distanciaKm", "La longitud del cable \"" + e.id + "\" tiene que ser un número de kilómetros, de 0 a 100.");
    }
    if (e.retardoMs !== undefined && e.retardoMs !== null && !(Number(e.retardoMs) >= 0)) {
      anotar(campo + ".retardoMs", "La latencia del cable \"" + e.id + "\" tiene que ser un número de milisegundos (0 o más).");
    }
    if (e.jitterMs !== undefined && e.jitterMs !== null && !(Number(e.jitterMs) >= 0)) {
      anotar(campo + ".jitterMs", "El jitter del cable \"" + e.id + "\" tiene que ser un número de milisegundos (0 o más).");
    }
    if (e.perdidaPct !== undefined && e.perdidaPct !== null && !(Number(e.perdidaPct) >= 0 && Number(e.perdidaPct) <= 100)) {
      anotar(campo + ".perdidaPct", "La pérdida del cable \"" + e.id + "\" es un porcentaje: va de 0 a 100.");
    }
  }

  function validarServiciosDns(d, etiqueta, anotar) {
    validarEscuchando(d, etiqueta, anotar);
    var dns = d.servicios && d.servicios.dns;
    if (d.servicios === undefined || d.servicios === null || dns === undefined || dns === null) {
      return;
    }
    var campo = etiqueta + ".servicios.dns";
    if (d.tipo !== "servidor") {
      anotar(campo, "Sólo un servidor da el servicio de DNS, y \"" + d.id + "\" es " + d.tipo + ".");
      return;
    }
    if (!esNombreDominio(dns.zona)) {
      anotar(campo + ".zona", "La zona DNS del servidor \"" + d.id + "\" tiene que ser un nombre de dominio, por ejemplo oficina.local.");
    }
    if (dns.recursivo !== undefined && typeof dns.recursivo !== "boolean") {
      anotar(campo + ".recursivo", "El servidor \"" + d.id + "\" no indica bien si resuelve nombres de afuera (va true o false).");
    }
    if (!Array.isArray(dns.registros)) {
      anotar(campo + ".registros", "Los registros DNS del servidor \"" + d.id + "\" tienen que ser una lista.");
      return;
    }
    dns.registros.forEach(function (reg, i) {
      var c = campo + ".registros[" + i + "]";
      var quien = "El registro " + (i + 1) + " del servidor \"" + d.id + "\"";
      if (!reg || !esNombreDominio(reg.nombre)) {
        anotar(c + ".nombre", quien + " no tiene un nombre válido (por ejemplo www.oficina.local).");
        return;
      }
      if (esNombreDominio(dns.zona) && !dentroDeZona(reg.nombre, dns.zona)) {
        anotar(c + ".nombre", quien + " (" + reg.nombre + ") no pertenece a la zona " + dns.zona + ".");
      }
      if (TIPOS_REGISTRO.indexOf(reg.tipo) < 0) {
        anotar(c + ".tipo", quien + " tiene un tipo que no existe: puede ser " + TIPOS_REGISTRO.join(", ") + ".");
        return;
      }
      if (reg.tipo === "A" && !Red.esIpValida(String(reg.valor || ""))) {
        anotar(c + ".valor", quien + " es de tipo A: su valor tiene que ser una IP.");
      } else if (reg.tipo !== "A" && (!esNombreDominio(reg.valor) || Red.esIpValida(reg.valor))) {
        anotar(c + ".valor", quien + " es de tipo " + reg.tipo + ": su valor tiene que ser un nombre, no una IP.");
      }
      if (reg.prioridad !== undefined && reg.prioridad !== null && (reg.tipo !== "MX" || !(Number(reg.prioridad) >= 0))) {
        anotar(c + ".prioridad", quien + ": la prioridad sólo va en un MX y es un número.");
      }
      if (reg.ttl !== undefined && reg.ttl !== null && !(Number(reg.ttl) > 0)) {
        anotar(c + ".ttl", quien + ": el TTL tiene que ser una cantidad de segundos mayor que cero.");
      }
    });
  }

  function interfacesEsperadas(dispositivo) {
    if (dispositivo.tipo === "router" && dispositivo.modelo && MODELOS_ROUTER[dispositivo.modelo]) {
      return MODELOS_ROUTER[dispositivo.modelo];
    }
    if (dispositivo.tipo === "switch-l2" && dispositivo.modelo && MODELOS_SWITCH[dispositivo.modelo]) {
      return MODELOS_SWITCH[dispositivo.modelo];
    }
    if (dispositivo.tipo === "splitter" && dispositivo.modelo && MODELOS_SPLITTER[dispositivo.modelo]) {
      return MODELOS_SPLITTER[dispositivo.modelo];
    }
    return INTERFACES_ESPERADAS[dispositivo.tipo] || [];
  }

  /* Estilo de nombres de los puertos de un router, según su modelo:
   * estándar g0/0, fib0, wlan0; tipo MikroTik ether1, sfp1, wlan1;
   * firewall wan, lan1, dmz…, sfp1, wlan1. */
  var ESTILOS_PUERTOS = {
    estandar: { ethernet: ["g0/", 0], fibra: ["fib", 0], wireless: ["wlan", 0] },
    "8-puertos": { ethernet: ["ether", 1], fibra: ["sfp", 1], wireless: ["wlan", 1] },
    firewall: { ethernet: ["lan", 1], fibra: ["sfp", 1], wireless: ["wlan", 1] },
    ont: { ethernet: ["lan", 1], fibra: ["pon", 0], wireless: ["wlan", 0] }
  };

  function estiloDe(dispositivo) {
    return ESTILOS_PUERTOS[(dispositivo && dispositivo.modelo) || "estandar"] || ESTILOS_PUERTOS.estandar;
  }

  // Primer nombre libre para un puerto nuevo de ese medio.
  function nombrePuertoLibre(dispositivo, medio, ocupados) {
    var regla = estiloDe(dispositivo)[medio] || ["p", 1];
    var usados = {};
    (dispositivo.interfaces || []).forEach(function (f) { usados[f.id] = true; });
    (ocupados || []).forEach(function (id) { usados[id] = true; });
    for (var n = regla[1]; n < regla[1] + 100; n++) {
      if (!usados[regla[0] + n]) { return regla[0] + n; }
    }
    return null;
  }

  /* Cambia el modelo de un router (o de un switch) sobre la topología dada.
   * En un router, los puertos se renombran al estilo nuevo en el mismo
   * orden, conservando medio, IP y cables; también se actualizan las
   * referencias "equipo:puerto" del escenario. En un switch, el juego de
   * puertos pasa a ser el del modelo, y no se puede quitar uno con cable.
   * Devuelve { ok, error }. */
  function cambiarModelo(topologia, idDispositivo, modeloNuevo) {
    var d = buscarDispositivo(topologia, idDispositivo);
    if (!d) { return { ok: false, error: "No existe el equipo." }; }
    modeloNuevo = modeloNuevo || null;
    var conCable = function (idIf) {
      return (topologia.enlaces || []).some(function (e) {
        return (e.a.dispositivo === d.id && e.a.interfaz === idIf) || (e.b.dispositivo === d.id && e.b.interfaz === idIf);
      });
    };
    if (d.tipo === "switch-l2" || d.tipo === "splitter") {
      var modelos = d.tipo === "splitter" ? MODELOS_SPLITTER : MODELOS_SWITCH;
      if (modeloNuevo && !modelos[modeloNuevo]) {
        return { ok: false, error: "Ese modelo de " + (d.tipo === "splitter" ? "splitter" : "switch") + " no existe." };
      }
      var juego = modeloNuevo ? modelos[modeloNuevo] : INTERFACES_ESPERADAS[d.tipo];
      var quedan = {};
      juego.forEach(function (p) { quedan[p.id] = true; });
      var conflicto = d.interfaces.filter(function (f) { return !quedan[f.id] && conCable(f.id); });
      if (conflicto.length) {
        return { ok: false, error: "Desconectá primero los cables de " + conflicto.map(function (f) { return f.id; }).join(", ") +
          ": esos puertos no existen en el modelo nuevo." };
      }
      var actuales = {};
      d.interfaces.forEach(function (f) { actuales[f.id] = f; });
      d.interfaces = juego.map(function (p) {
        return actuales[p.id] || { id: p.id, nombre: p.id, medio: p.medio, habilitada: true, modo: "estatico", ip: null, prefijo: 24, mac: null };
      });
      if (modeloNuevo) { d.modelo = modeloNuevo; } else { delete d.modelo; }
      // Un hub y una OLT no tienen VLAN: sus puertos las pierden (la interfaz no deja editarlas ahí).
      if (modeloNuevo === "hub" || modeloNuevo === "olt") { d.interfaces.forEach(function (f) { delete f.vlan; }); }
      return { ok: true };
    }
    if (d.tipo !== "router") { return { ok: false, error: "Sólo los routers y los switches tienen modelo." }; }
    if (modeloNuevo && !MODELOS_ROUTER[modeloNuevo]) { return { ok: false, error: "Ese modelo de router no existe." }; }
    if (modeloNuevo === "ont" && !d.interfaces.some(function (f) { return f.medio === "fibra"; })) {
      if (d.interfaces.length >= PUERTOS_ROUTER_MAX) {
        return { ok: false, error: "Una ONT necesita un puerto de fibra y este router ya tiene todos sus puertos: quitá uno primero." };
      }
      d.interfaces.unshift({ id: "pon-nuevo", nombre: "pon-nuevo", medio: "fibra", habilitada: true, modo: "estatico", ip: null, prefijo: 24, mac: null });
    }
    if (modeloNuevo) { d.modelo = modeloNuevo; } else { delete d.modelo; }
    // Nombres nuevos, en orden y por medio. El firewall llama "wan" a su
    // primer puerto de cobre.
    var asignados = [];
    var cambios = {};
    var primerCobre = true;
    d.interfaces.forEach(function (f) {
      var nuevo;
      if (modeloNuevo === "firewall" && f.medio === "ethernet" && primerCobre) {
        nuevo = "wan";
      } else {
        nuevo = nombrePuertoLibre({ modelo: d.modelo, interfaces: [] }, f.medio, asignados.concat(["wan"]));
      }
      if (f.medio === "ethernet") { primerCobre = false; }
      asignados.push(nuevo);
      cambios[f.id] = nuevo;
    });
    d.interfaces.forEach(function (f) { f.id = cambios[f.id]; f.nombre = f.id; });
    (topologia.enlaces || []).forEach(function (e) {
      ["a", "b"].forEach(function (lado) {
        if (e[lado].dispositivo === d.id && cambios[e[lado].interfaz]) { e[lado].interfaz = cambios[e[lado].interfaz]; }
      });
    });
    renombrarReferencias(topologia, d.id, cambios);
    return { ok: true, cambios: cambios };
  }

  // Lo que nombra puertos de un equipo (el escenario y la entrada de sus reglas) sigue a los puertos
  // renombrados. Un cambio a null borra la entrada de la regla (vale para cualquier puerto).
  function renombrarReferencias(topologia, idDispositivo, cambiosPuertos) {
    var dev = buscarDispositivo(topologia, idDispositivo);
    // Una subinterfaz sigue a su puerto: si g0/0 pasa a ser ether1, g0/0.10 pasa a ser ether1.10.
    var cambios = {};
    Object.keys(cambiosPuertos).forEach(function (k) { cambios[k] = cambiosPuertos[k]; });
    ((dev && dev.interfaces) || []).forEach(function (f) {
      var viejo = Object.keys(cambiosPuertos).filter(function (k) { return cambiosPuertos[k] === f.id && k !== f.id; })[0];
      if (viejo === undefined) { return; }
      (Array.isArray(f.subinterfaces) ? f.subinterfaces : []).forEach(function (s) {
        if (s && esVlanValida(s.vlan)) { cambios[viejo + "." + s.vlan] = f.id + "." + s.vlan; }
      });
    });
    var conNombre = {};
    Object.keys(cambios).forEach(function (k) { if (cambios[k]) { conNombre[k] = cambios[k]; } });
    renombrarEnEscenario(topologia.escenario, idDispositivo, conNombre);
    var d = buscarDispositivo(topologia, idDispositivo);
    ((d && Array.isArray(d.reglas)) ? d.reglas : []).forEach(function (r) {
      if (!r || !r.entrada || !Object.prototype.hasOwnProperty.call(cambios, r.entrada)) { return; }
      if (cambios[r.entrada]) { r.entrada = cambios[r.entrada]; } else { delete r.entrada; }
    });
  }

  // Las referencias "equipo:puerto" del escenario siguen al puerto renombrado.
  function renombrarEnEscenario(escenario, idDispositivo, cambios) {
    if (!escenario || typeof escenario !== "object") { return; }
    function nueva(ref) {
      var texto = String(ref);
      var corte = texto.indexOf(":");
      if (corte < 0 || texto.slice(0, corte) !== idDispositivo) { return ref; }
      var puerto = texto.slice(corte + 1);
      return cambios[puerto] ? idDispositivo + ":" + cambios[puerto] : ref;
    }
    normalizarSectores(escenario).forEach(function (sec) {
      ["dispositivos", "equipos", "ids", "equiposIds", "hostsLista"].forEach(function (campo) {
        if (Array.isArray(sec[campo])) { sec[campo] = sec[campo].map(nueva); }
      });
    });
    if (escenario.diseno && escenario.diseno.hosts) {
      var hosts = {};
      Object.keys(escenario.diseno.hosts).forEach(function (clave) {
        hosts[clave.split("+").map(nueva).sort().join("+")] = escenario.diseno.hosts[clave];
      });
      escenario.diseno.hosts = hosts;
    }
  }

  // Modo de radio efectivo de una interfaz wireless. Si no está declarado se
  // usa el valor inicial por tipo (ap en puntos de acceso y routers, cliente
  // en el resto), igual que hace el Motor.
  function modoEfectivo(topologia, idDispositivo, idInterfaz) {
    var dev = buscarDispositivo(topologia, idDispositivo);
    var iface = buscarInterfaz(dev, idInterfaz);
    if (!iface || iface.medio !== "wireless") {
      return null;
    }
    if (iface.modoRadio === "ap" || iface.modoRadio === "cliente" || iface.modoRadio === "bridge") {
      return iface.modoRadio;
    }
    if (dev && (dev.tipo === "ap" || dev.tipo === "router")) {
      return "ap";
    }
    return "cliente";
  }

  /* ---------------- Utilidades internas ---------------- */

  // Copia profunda por JSON: las topologías son sólo datos, sin funciones.
  function clonar(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  var PALABRA_MEDIO = { ethernet: "de cobre", fibra: "de fibra", wireless: "inalámbrico" };

  function palabraMedio(medio) {
    return PALABRA_MEDIO[medio] || String(medio);
  }

  function esEnteroPrefijo(valor) {
    return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 && valor <= 32;
  }

  function textoNoVacio(valor) {
    return typeof valor === "string" && valor.trim() !== "";
  }

  function buscarDispositivo(topologia, idDispositivo) {
    if (!topologia || !topologia.dispositivos) {
      return null;
    }
    for (var i = 0; i < topologia.dispositivos.length; i++) {
      if (topologia.dispositivos[i].id === idDispositivo) {
        return topologia.dispositivos[i];
      }
    }
    return null;
  }

  function buscarInterfaz(dispositivo, idInterfaz) {
    if (!dispositivo || !dispositivo.interfaces) {
      return null;
    }
    for (var i = 0; i < dispositivo.interfaces.length; i++) {
      if (dispositivo.interfaces[i].id === idInterfaz) {
        return dispositivo.interfaces[i];
      }
    }
    return null;
  }

  function buscarEnlace(topologia, idEnlace) {
    if (!topologia || !topologia.enlaces) {
      return null;
    }
    for (var i = 0; i < topologia.enlaces.length; i++) {
      if (topologia.enlaces[i].id === idEnlace) {
        return topologia.enlaces[i];
      }
    }
    return null;
  }

  // El bridge de un router visto como una interfaz más (la que crea el Motor), o null.
  function interfazBridge(dispositivo) {
    if (!dispositivo || dispositivo.tipo !== "router" || !dispositivo.bridge || typeof dispositivo.bridge !== "object") { return null; }
    return { id: "bridge", nombre: "bridge", medio: "bridge", habilitada: true, ip: dispositivo.bridge.ip || null, prefijo: dispositivo.bridge.prefijo };
  }

  function esVlanValida(v) {
    return typeof v === "number" && Math.floor(v) === v && v >= 1 && v <= 4094;
  }

  // Router-on-a-stick: las subinterfaces que declara un puerto ("eth0.10") vistas como interfaces más, las
  // que crea el Motor. Una repetida, con una VLAN inválida o en un puerto del bridge o inalámbrico no cuenta
  // (el validador la rechaza).
  function subinterfacesVirtuales(dispositivo) {
    var lista = [];
    if (!dispositivo || dispositivo.tipo !== "router" || !Array.isArray(dispositivo.interfaces)) { return lista; }
    dispositivo.interfaces.forEach(function (f) {
      if (!f || !Array.isArray(f.subinterfaces) || f.enBridge || f.medio === "wireless") { return; }
      f.subinterfaces.forEach(function (s) {
        if (!s || typeof s !== "object" || !esVlanValida(s.vlan)) { return; }
        var id = f.id + "." + s.vlan;
        if (lista.some(function (x) { return x.id === id; })) { return; }
        lista.push({ id: id, nombre: id, medio: "vlan", padre: f.id, vlan: s.vlan, habilitada: f.habilitada !== false,
          ip: s.ip || null, prefijo: s.prefijo, nat: !!s.nat });
      });
    });
    return lista;
  }

  function subinterfazVirtual(dispositivo, idInterfaz) {
    return subinterfacesVirtuales(dispositivo).filter(function (x) { return x.id === idInterfaz; })[0] || null;
  }

  // Las interfaces con IP posible de un equipo: sus puertos, salvo los del bridge, el bridge y las subinterfaces.
  function interfacesConIp(dispositivo) {
    var lista = (dispositivo.interfaces || []).filter(function (f) { return !(f.enBridge && interfazBridge(dispositivo)); });
    var b = interfazBridge(dispositivo);
    return (b ? lista.concat([b]) : lista).concat(subinterfacesVirtuales(dispositivo));
  }

  // Primera interfaz con IP válida: primero entre las habilitadas, si no
  // entre todas. Sirve para saber con qué dirección se presenta un equipo.
  function primeraIpDe(dispositivo) {
    if (!dispositivo || !dispositivo.interfaces) {
      return null;
    }
    var i;
    var interfaces = interfacesConIp(dispositivo);
    for (i = 0; i < interfaces.length; i++) {
      var a = interfaces[i];
      if (a.habilitada && textoNoVacio(a.ip) && Red.esIpValida(a.ip)) {
        return { interfaz: a, ip: a.ip.trim(), prefijo: a.prefijo };
      }
    }
    for (i = 0; i < interfaces.length; i++) {
      var b = interfaces[i];
      if (textoNoVacio(b.ip) && Red.esIpValida(b.ip)) {
        return { interfaz: b, ip: b.ip.trim(), prefijo: b.prefijo };
      }
    }
    return null;
  }

  /* ---------------- Validación e importación ---------------- */

  // Bridge de un router (como en RouterOS): "bridge": { ip, prefijo } en el router y "enBridge": true en
  // cada puerto miembro. La IP va en el bridge; sus puertos no llevan IP. La IP puede faltar, como en
  // cualquier puerto (por ejemplo, en un desafío sin direccionar).
  function validarBridge(d, etiqueta, anotar) {
    var nombre = "\"" + d.id + "\"";
    var miembros = d.interfaces.filter(function (f) { return f && f.enBridge === true; });
    d.interfaces.forEach(function (f) {
      if (f && f.enBridge !== undefined && f.enBridge !== null && typeof f.enBridge !== "boolean") {
        anotar(etiqueta + ".interfaces." + f.id + ".enBridge", "El puerto " + f.id + " del equipo " + nombre + " no indica bien si está en el bridge (va true o false).");
      }
    });
    var hayBridge = d.bridge !== undefined && d.bridge !== null;
    if ((hayBridge || miembros.length) && d.tipo !== "router") {
      anotar(etiqueta + ".bridge", "Sólo los routers tienen bridge, y " + nombre + " es " + d.tipo + ".");
      return;
    }
    if (!hayBridge) {
      if (miembros.length) {
        anotar(etiqueta + ".bridge", "El router " + nombre + " tiene puertos marcados en el bridge (" + miembros.map(function (f) { return f.id; }).join(", ") +
          "), pero no tiene bridge: falta configurarlo con su IP y su máscara.");
      }
      return;
    }
    if (typeof d.bridge !== "object" || Array.isArray(d.bridge)) {
      anotar(etiqueta + ".bridge", "El bridge del router " + nombre + " no tiene el formato correcto.");
      return;
    }
    if (d.bridge.ip !== undefined && d.bridge.ip !== null && String(d.bridge.ip).trim() !== "" && !Red.esIpValida(String(d.bridge.ip))) {
      anotar(etiqueta + ".bridge.ip", "El bridge del router " + nombre + " tiene una IP que no es válida (" + JSON.stringify(d.bridge.ip) + ").");
    }
    if (!esEnteroPrefijo(d.bridge.prefijo)) {
      anotar(etiqueta + ".bridge.prefijo", "El bridge del router " + nombre + " tiene un prefijo inválido: tiene que ser un número entre 0 y 32.");
    }
    if (!miembros.length) {
      anotar(etiqueta + ".bridge", "El bridge del router " + nombre + " no tiene puertos: marcá al menos uno «en el bridge».");
    }
    if (buscarInterfaz(d, "bridge")) {
      anotar(etiqueta + ".interfaces.bridge", "El router " + nombre + " tiene un puerto llamado bridge, que es el nombre reservado de su bridge.");
    }
    miembros.forEach(function (f) {
      if (f.nat === true) {
        anotar(etiqueta + ".interfaces." + f.id + ".nat", "El puerto " + f.id + " del router " + nombre + " está en el bridge y tiene NAT: " +
          "el tráfico sale por el bridge, así que el NAT de ese puerto no se aplica. El NAT va en el puerto que da a internet.");
      }
      if (f.ip !== undefined && f.ip !== null && String(f.ip).trim() !== "") {
        anotar(etiqueta + ".interfaces." + f.id + ".ip", "El puerto " + f.id + " del router " + nombre + " está en el bridge y tiene la IP " + f.ip +
          ": la IP va en el bridge, no en sus puertos.");
      }
    });
  }

  /* VLAN (802.1Q): en un puerto de switch, "vlan": { modo: "acceso", id } o { modo: "troncal", permitidas?, nativa? };
   * en un puerto ruteado de router, "subinterfaces": [{ vlan, ip, prefijo, nat? }]. Sin esos campos el puerto es
   * de acceso en la VLAN 1. Los ids de VLAN van de 1 a 4094. */
  function validarVlan(d, etiqueta, anotar) {
    var nombre = "\"" + d.id + "\"";
    var puedeVlan = d.tipo === "switch-l2" && d.modelo !== "hub" && d.modelo !== "olt";
    d.interfaces.forEach(function (f) {
      if (!f || !textoNoVacio(f.id)) { return; }
      var base = etiqueta + ".interfaces." + f.id;
      var vlan = f.vlan;
      if (vlan !== undefined && vlan !== null) {
        if (!puedeVlan) {
          anotar(base + ".vlan", "Sólo los puertos de un switch (no los de un hub ni una OLT) tienen VLAN, y " + f.id + " es de " +
            (d.tipo === "switch-l2" ? "un " + (d.modelo === "hub" ? "hub" : "una OLT") : "el equipo " + nombre + ", que es " + d.tipo) + ".");
        } else if (!esObjeto(vlan)) {
          anotar(base + ".vlan", "La VLAN del puerto " + f.id + " del switch " + nombre + " no tiene el formato correcto.");
        } else if (vlan.modo === "acceso") {
          if (!esVlanValida(vlan.id)) {
            anotar(base + ".vlan.id", "El puerto " + f.id + " del switch " + nombre + " es de acceso en una VLAN inválida (" + JSON.stringify(vlan.id) +
              "): va de 1 a 4094.");
          }
        } else if (vlan.modo === "troncal") {
          if (vlan.permitidas !== undefined && vlan.permitidas !== null) {
            if (!Array.isArray(vlan.permitidas) || !vlan.permitidas.length) {
              anotar(base + ".vlan.permitidas", "El troncal " + f.id + " del switch " + nombre + " no permite ninguna VLAN: la lista tiene que traer al menos una (o ninguna lista, para permitirlas todas).");
            } else if (!vlan.permitidas.every(esVlanValida)) {
              anotar(base + ".vlan.permitidas", "El troncal " + f.id + " del switch " + nombre + " permite una VLAN inválida: van de 1 a 4094.");
            }
          }
          if (vlan.nativa !== undefined && vlan.nativa !== null && !esVlanValida(vlan.nativa)) {
            anotar(base + ".vlan.nativa", "El troncal " + f.id + " del switch " + nombre + " tiene una VLAN nativa inválida (" + JSON.stringify(vlan.nativa) + "): va de 1 a 4094.");
          }
        } else {
          anotar(base + ".vlan.modo", "El puerto " + f.id + " del switch " + nombre + " tiene un modo de VLAN que no existe: puede ser acceso o troncal.");
        }
      }
      var subs = f.subinterfaces;
      if (subs === undefined || subs === null) { return; }
      if (d.tipo !== "router") {
        anotar(base + ".subinterfaces", "Sólo los routers tienen subinterfaces, y " + nombre + " es " + d.tipo + ".");
        return;
      }
      if (!Array.isArray(subs)) {
        anotar(base + ".subinterfaces", "Las subinterfaces del puerto " + f.id + " del router " + nombre + " no tienen el formato correcto (tiene que ser una lista).");
        return;
      }
      if (subs.length && f.enBridge === true) {
        anotar(base + ".subinterfaces", "El puerto " + f.id + " del router " + nombre + " está en el bridge y no puede tener subinterfaces: van en un puerto ruteado.");
      } else if (subs.length && f.medio === "wireless") {
        anotar(base + ".subinterfaces", "El puerto " + f.id + " del router " + nombre + " es inalámbrico y no puede tener subinterfaces.");
      }
      var vistas = {};
      subs.forEach(function (s, k) {
        var cs = base + ".subinterfaces[" + k + "]";
        if (!esObjeto(s)) { anotar(cs, "La subinterfaz " + (k + 1) + " del puerto " + f.id + " del router " + nombre + " no tiene el formato correcto."); return; }
        if (!esVlanValida(s.vlan)) {
          anotar(cs + ".vlan", "Una subinterfaz del puerto " + f.id + " del router " + nombre + " tiene una VLAN inválida (" + JSON.stringify(s.vlan) + "): va de 1 a 4094.");
        } else if (vistas[s.vlan]) {
          anotar(cs + ".vlan", "El puerto " + f.id + " del router " + nombre + " tiene dos subinterfaces de la VLAN " + s.vlan + ".");
        } else {
          vistas[s.vlan] = true;
          if (buscarInterfaz(d, f.id + "." + s.vlan)) {
            anotar(cs + ".vlan", "El router " + nombre + " ya tiene un puerto llamado " + f.id + "." + s.vlan + ", que es el nombre de esa subinterfaz.");
          }
        }
        if (s.ip !== undefined && s.ip !== null && String(s.ip).trim() !== "" && !Red.esIpValida(String(s.ip))) {
          anotar(cs + ".ip", "La subinterfaz " + f.id + "." + s.vlan + " del router " + nombre + " tiene una IP que no es válida (" + JSON.stringify(s.ip) + ").");
        }
        if (!esEnteroPrefijo(s.prefijo)) {
          anotar(cs + ".prefijo", "La subinterfaz " + f.id + "." + s.vlan + " del router " + nombre + " tiene un prefijo inválido: tiene que ser un número entre 0 y 32.");
        }
        if (s.nat !== undefined && s.nat !== null && typeof s.nat !== "boolean") {
          anotar(cs + ".nat", "La subinterfaz " + f.id + "." + s.vlan + " del router " + nombre + " no indica bien si hace NAT (va true o false).");
        }
      });
    });
  }

  // Lo que se escribe en el campo de VLAN permitidas de un troncal: «10,20,30-35». Vacío o «todas» es sin lista (las
  // lleva todas). Devuelve { lista } (ordenada y sin repetidas, o null si son todas) o { error }.
  function leerVlanes(texto) {
    var t = String(texto === undefined || texto === null ? "" : texto).trim().toLowerCase();
    if (t === "" || t === "todas") { return { lista: null }; }
    var ids = [];
    var partes = t.split(/[,\s]+/).filter(function (x) { return x !== ""; });
    var mal = { error: "Escribí VLAN de 1 a 4094 separadas por comas, por ejemplo 10,20,30-35 (o «todas»)." };
    for (var i = 0; i < partes.length; i++) {
      var m = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(partes[i]);
      if (!m) { return mal; }
      var desde = Number(m[1]), hasta = m[2] === undefined ? desde : Number(m[2]);
      if (!esVlanValida(desde) || !esVlanValida(hasta) || hasta < desde) { return mal; }
      for (var k = desde; k <= hasta; k++) { if (ids.indexOf(k) < 0) { ids.push(k); } }
    }
    return { lista: ids.sort(function (a, b) { return a - b; }) };
  }

  // La lista de VLAN como se escribe: [10,20,30,31,32] → «10,20,30-32».
  function textoVlanes(lista) {
    if (!Array.isArray(lista)) { return ""; }
    var orden = lista.filter(esVlanValida).sort(function (a, b) { return a - b; }).filter(function (v, k, todas) { return v !== todas[k - 1]; });
    var partes = [];
    for (var i = 0; i < orden.length; i++) {
      var j = i;
      while (j + 1 < orden.length && orden[j + 1] === orden[j] + 1) { j += 1; }
      partes.push(j - i >= 2 ? orden[i] + "-" + orden[j] : (j > i ? orden[i] + "," + orden[j] : String(orden[i])));
      i = j;
    }
    return partes.join(",");
  }

  // Un número de VLAN escrito en un campo: { valor } o { error }.
  function leerVlan(texto) {
    var t = String(texto === undefined || texto === null ? "" : texto).trim();
    var n = /^\d{1,4}$/.test(t) ? Number(t) : NaN;
    return esVlanValida(n) ? { valor: n } : { error: "La VLAN va de 1 a 4094." };
  }

  // Los nombres de las VLAN valen para toda la red (no hay VTP): "vlanes": [{ id, nombre }].
  var LARGO_NOMBRE_VLAN = 30;
  function validarVlanes(obj, anotar) {
    if (obj.vlanes === undefined || obj.vlanes === null) { return; }
    if (!Array.isArray(obj.vlanes)) {
      anotar("vlanes", "Los nombres de las VLAN no tienen el formato correcto (tiene que ser una lista).");
      return;
    }
    var vistos = {};
    obj.vlanes.forEach(function (v, k) {
      var campo = "vlanes[" + k + "]";
      if (!esObjeto(v)) { anotar(campo, "El nombre de VLAN " + (k + 1) + " no tiene el formato correcto."); return; }
      if (!esVlanValida(v.id)) {
        anotar(campo + ".id", "Un nombre de VLAN tiene un número inválido (" + JSON.stringify(v.id) + "): va de 1 a 4094.");
      } else if (vistos[v.id]) {
        anotar(campo + ".id", "La VLAN " + v.id + " tiene dos nombres.");
      } else {
        vistos[v.id] = true;
      }
      if (typeof v.nombre !== "string" || !v.nombre.trim() || v.nombre.length > LARGO_NOMBRE_VLAN) {
        anotar(campo + ".nombre", "La VLAN " + (esVlanValida(v.id) ? v.id : "sin número") + " necesita un nombre de hasta " + LARGO_NOMBRE_VLAN + " letras.");
      }
    });
  }

  /* El escenario puede estar a medio armar (listas vacías, ítems sin completar):
   * de eso avisa «Verificar». Acá sólo se mira la forma, porque la app recorre
   * estas listas y se rompe si no lo son (SRE-1748). */
  var LISTAS_ESCENARIO = ["fallas", "objetivos", "requerimientos", "sectores", "sectors"];
  var LISTAS_SECTOR = ["dispositivos", "equipos", "ids", "equiposIds", "hostsLista"];

  function validarEscenario(esc, anotar) {
    function falta(v) { return v === undefined || v === null; }
    function revisarLista(valor, nombre, campo, deSectores) {
      if (falta(valor)) { return; }
      if (!Array.isArray(valor)) {
        anotar(campo, "En el escenario, \"" + nombre + "\" tiene que ser una lista (puede estar vacía: []).");
        return;
      }
      valor.forEach(function (x, i) {
        var quien = "En el escenario, el elemento " + (i + 1) + " de \"" + nombre + "\"";
        if (!esObjeto(x)) {
          anotar(campo + "[" + i + "]", quien + " tiene que ser un objeto, y es " + (Array.isArray(x) ? "una lista" : JSON.stringify(x)) + ".");
          return;
        }
        if (!deSectores) { return; }
        LISTAS_SECTOR.forEach(function (clave) {
          if (!falta(x[clave]) && !Array.isArray(x[clave])) {
            anotar(campo + "[" + i + "]." + clave, quien + " tiene \"" + clave + "\" que no es una lista.");
          }
        });
      });
    }
    if (falta(esc)) { return; }
    // Formato viejo: el escenario es directamente la lista de sectores.
    if (Array.isArray(esc)) { revisarLista(esc, "escenario", "escenario", true); return; }
    if (!esObjeto(esc)) {
      anotar("escenario", "El campo \"escenario\" tiene que ser un objeto, o null si la red no es un ejercicio.");
      return;
    }
    LISTAS_ESCENARIO.forEach(function (clave) {
      revisarLista(esc[clave], clave, "escenario." + clave, clave !== "fallas" && clave !== "objetivos");
    });
    if (falta(esc.diseno)) { return; }
    if (!esObjeto(esc.diseno)) {
      anotar("escenario.diseno", "En el escenario, \"diseno\" tiene que ser un objeto.");
    } else if (!falta(esc.diseno.hosts) && !esObjeto(esc.diseno.hosts)) {
      anotar("escenario.diseno.hosts", "En el escenario, \"diseno.hosts\" tiene que ser un objeto (sector: cantidad).");
    }
  }

  function esObjeto(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

  // El resto de la validación recorre estas listas dando por hecho que traen objetos.
  function validarElementos(dispositivos, enlaces, anotar) {
    dispositivos.forEach(function (d, i) {
      if (!esObjeto(d)) { anotar("dispositivos[" + i + "]", "El equipo " + (i + 1) + " de la lista no es un objeto."); return; }
      (Array.isArray(d.interfaces) ? d.interfaces : []).forEach(function (f, k) {
        if (!esObjeto(f)) {
          anotar("dispositivos[" + i + "].interfaces[" + k + "]", "El puerto " + (k + 1) + " del equipo \"" + d.id + "\" no es un objeto.");
        }
      });
    });
    enlaces.forEach(function (e, i) {
      if (!esObjeto(e)) { anotar("enlaces[" + i + "]", "El cable " + (i + 1) + " de la lista no es un objeto."); }
    });
  }

  function validarTopologia(obj) {
    var errores = [];

    function anotar(campo, mensaje) {
      errores.push({ campo: campo, mensaje: mensaje });
    }

    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      anotar("topologia", "El archivo no tiene el formato de una red del simulador.");
      return { ok: false, errores: errores };
    }

    // Versión presente y soportada.
    if (obj.version === undefined || obj.version === null) {
      anotar("version", "El archivo no indica su versión: puede no ser un archivo del simulador.");
    } else if (obj.version !== VERSION_FORMATO) {
      anotar("version", "El archivo es de una versión del simulador que esta no reconoce (versión " + JSON.stringify(obj.version) + ").");
    }

    // Sin mutar el objeto recibido: se trabaja sobre listas locales.
    var listaDispositivos = Array.isArray(obj.dispositivos) ? obj.dispositivos : null;
    var listaEnlaces = Array.isArray(obj.enlaces) ? obj.enlaces : null;
    if (!listaDispositivos) {
      anotar("dispositivos", "El archivo no trae la lista de equipos.");
      listaDispositivos = [];
    }
    if (!listaEnlaces) {
      anotar("enlaces", "El archivo no trae la lista de cables.");
      listaEnlaces = [];
    }
    var previos = errores.length;
    validarElementos(listaDispositivos, listaEnlaces, anotar);
    if (errores.length > previos) { return { ok: false, errores: errores }; }

    // Ids de dispositivo únicos en toda la topología.
    var vistosDisp = {};
    var i;
    for (i = 0; i < listaDispositivos.length; i++) {
      var dev = listaDispositivos[i];
      var idDev = dev && dev.id;
      if (!textoNoVacio(idDev)) {
        anotar("dispositivos[" + i + "].id", "Hay un equipo sin identificador.");
        continue;
      }
      if (vistosDisp[idDev]) {
        anotar("dispositivos", "Hay dos equipos con el mismo identificador (\"" + idDev + "\").");
      } else {
        vistosDisp[idDev] = true;
      }
    }

    // Por dispositivo: tipo, interfaces, IPs y prefijos.
    for (i = 0; i < listaDispositivos.length; i++) {
      var d = listaDispositivos[i];
      if (!d || !textoNoVacio(d.id)) {
        continue;
      }
      var etiqueta = "dispositivos." + d.id;

      if (TIPOS_VALIDOS.indexOf(d.tipo) < 0) {
        anotar(etiqueta + ".tipo", "El equipo \"" + d.id + "\" es de un tipo que el simulador no conoce (" + JSON.stringify(d.tipo) + "). " +
          "Los tipos válidos son PC, router, switch, cámara, IoT, punto de acceso, servidor, internet y splitter.");
        continue;
      }
      if (typeof d.encendido !== "boolean") {
        anotar(etiqueta + ".encendido", "El equipo \"" + d.id + "\" no indica bien si está encendido (va true o false).");
      }
      if (typeof d.x !== "number" || !isFinite(d.x) || typeof d.y !== "number" || !isFinite(d.y)) {
        anotar(etiqueta, "El equipo \"" + d.id + "\" no tiene una posición válida en el lienzo (x e y tienen que ser números).");
      }

      if (!Array.isArray(d.interfaces)) {
        anotar(etiqueta + ".interfaces", "El equipo \"" + d.id + "\" no trae sus puertos.");
        continue;
      }

      // Ids de interfaz únicos dentro del dispositivo.
      var vistasIf = {};
      var j;
      for (j = 0; j < d.interfaces.length; j++) {
        var iface = d.interfaces[j];
        var idIf = iface && iface.id;
        if (!textoNoVacio(idIf)) {
          anotar(etiqueta + ".interfaces[" + j + "].id", "Un puerto del equipo \"" + d.id + "\" no tiene nombre.");
          continue;
        }
        if (vistasIf[idIf]) {
          anotar(etiqueta + ".interfaces", "El equipo \"" + d.id + "\" tiene dos puertos llamados \"" + idIf + "\".");
        } else {
          vistasIf[idIf] = true;
        }
      }

      // Juego de interfaces coherente con la tabla del §4 del BASE.
      if (d.modelo !== undefined && d.modelo !== null) {
        if (d.tipo !== "router" && d.tipo !== "switch-l2" && d.tipo !== "splitter") {
          anotar(etiqueta + ".modelo", "Solo los routers, los switches y los splitters tienen modelo, y \"" + d.id + "\" es " + d.tipo + ".");
        } else if (d.tipo === "splitter" && !MODELOS_SPLITTER[d.modelo]) {
          anotar(etiqueta + ".modelo", "El splitter \"" + d.id + "\" tiene un modelo que no existe: puede ser 1:8 (sin modelo) o \"1x32\".");
        } else if (d.tipo === "router" && !MODELOS_ROUTER[d.modelo]) {
          anotar(etiqueta + ".modelo", "El router \"" + d.id + "\" tiene un modelo que no existe: puede ser el estándar (sin modelo), \"8-puertos\", \"firewall\" o \"ont\".");
        } else if (d.tipo === "switch-l2" && !MODELOS_SWITCH[d.modelo]) {
          anotar(etiqueta + ".modelo", "El switch \"" + d.id + "\" tiene un modelo que no existe: puede ser el estándar (sin modelo), \"24-puertos\", \"48-puertos\", \"hub\" o \"olt\".");
        }
      }
      var esperadas = interfacesEsperadas(d);
      var nombresEsperados = esperadas.map(function (e) { return e.id; }).join(", ");
      if (d.tipo === "router") {
        // Los routers y firewalls tienen puertos libres: sólo se controla la
        // cantidad (los nombres únicos y los medios se revisan aparte).
        if (d.interfaces.length < PUERTOS_ROUTER_MIN || d.interfaces.length > PUERTOS_ROUTER_MAX) {
          anotar(etiqueta + ".interfaces", "El router \"" + d.id + "\" tiene " + d.interfaces.length + " puertos: puede tener entre " +
            PUERTOS_ROUTER_MIN + " y " + PUERTOS_ROUTER_MAX + ".");
        }
      } else if (d.interfaces.length !== esperadas.length) {
        anotar(etiqueta + ".interfaces", "El equipo \"" + d.id + "\" (" + d.tipo + ") no tiene los puertos esperados: " + nombresEsperados + ".");
      } else {
        for (j = 0; j < esperadas.length; j++) {
          var esp = esperadas[j];
          var real = buscarInterfaz(d, esp.id);
          if (!real) {
            anotar(etiqueta + ".interfaces", "Al equipo \"" + d.id + "\" le falta el puerto " + esp.id + " (tendría que tener " + nombresEsperados + ").");
          } else if (real.medio !== esp.medio) {
            anotar(etiqueta + ".interfaces." + esp.id, "El puerto " + esp.id + " del equipo \"" + d.id + "\" tendría que ser " + palabraMedio(esp.medio) + ".");
          }
        }
      }

      // IPs, prefijos y máscaras de cada interfaz.
      for (j = 0; j < d.interfaces.length; j++) {
        var f = d.interfaces[j];
        if (!f || !textoNoVacio(f.id)) {
          continue;
        }
        var campoBase = etiqueta + ".interfaces." + f.id;
        if (typeof f.habilitada !== "boolean") {
          anotar(campoBase + ".habilitada", "El puerto " + f.id + " del equipo \"" + d.id + "\" no indica bien si está habilitado (va true o false).");
        }
        if (f.ip !== undefined && f.ip !== null && String(f.ip).trim() !== "") {
          if (!Red.esIpValida(String(f.ip))) {
            anotar(campoBase + ".ip", "El puerto " + f.id + " del equipo \"" + d.id + "\" tiene una IP que no es válida (" + JSON.stringify(f.ip) + ").");
          }
        }
        if (!esEnteroPrefijo(f.prefijo)) {
          anotar(campoBase + ".prefijo", "El puerto " + f.id + " del equipo \"" + d.id + "\" tiene un prefijo inválido: tiene que ser un número entre 0 y 32.");
        } else {
          var mascaraDerivada = Red.prefijoAMascara(f.prefijo);
          if (mascaraDerivada === null || !Red.esMascaraValida(mascaraDerivada)) {
            anotar(campoBase + ".prefijo", "El puerto " + f.id + " del equipo \"" + d.id + "\" tiene una máscara inválida (prefijo " + f.prefijo + ").");
          }
        }
        if (f.mascara !== undefined && f.mascara !== null && String(f.mascara).trim() !== "") {
          if (!Red.esMascaraValida(String(f.mascara))) {
            anotar(campoBase + ".mascara", "El puerto " + f.id + " del equipo \"" + d.id + "\" tiene una máscara inválida: los unos no son contiguos.");
          }
        }
        if (f.medio !== undefined && MEDIOS_VALIDOS.indexOf(f.medio) < 0) {
          anotar(campoBase + ".medio", "El puerto " + f.id + " del equipo \"" + d.id + "\" es de un medio que no existe (" + JSON.stringify(f.medio) + "): puede ser ethernet, fibra o wireless.");
        }
        if (f.velocidadMbps !== undefined && f.velocidadMbps !== null && VELOCIDADES_PUERTO.indexOf(f.velocidadMbps) < 0) {
          anotar(campoBase + ".velocidadMbps", "El puerto " + f.id + " del equipo \"" + d.id + "\" tiene una velocidad que no existe (" +
            JSON.stringify(f.velocidadMbps) + "): puede ser 10, 100, 1000, 2500, 5000 o 10000, o no estar.");
        }
        if (f.maxMbps !== undefined && f.maxMbps !== null && CAPACIDADES_PUERTO.indexOf(f.maxMbps) < 0) {
          anotar(campoBase + ".maxMbps", "El puerto " + f.id + " del equipo \"" + d.id + "\" tiene una capacidad que no existe (" +
            JSON.stringify(f.maxMbps) + "): un puerto de cobre admite 100, 1000, 2500, 5000 o 10000; uno de fibra, 1000 o 10000; " +
            "uno inalámbrico, 11, 54, 300, 867 o 1201; o puede no estar.");
        }
        // El modo de radio sólo existe en interfaces wireless.
        if (f.modoRadio !== undefined && f.modoRadio !== null && String(f.modoRadio).trim() !== "") {
          if (f.medio !== "wireless") {
            anotar(campoBase + ".modoRadio", "El modo de radio solo se usa en puertos inalámbricos, y " + f.id + " del equipo \"" + d.id + "\" es " + palabraMedio(f.medio) + ".");
          } else if (["ap", "cliente", "bridge"].indexOf(f.modoRadio) < 0) {
            anotar(campoBase + ".modoRadio", "El puerto " + f.id + " del equipo \"" + d.id + "\" tiene un modo de radio que no existe: puede ser ap, cliente o bridge.");
          }
        }
        // NAT de salida: sólo en puertos de router o firewall.
        if (f.nat !== undefined && f.nat !== null) {
          if (typeof f.nat !== "boolean") {
            anotar(campoBase + ".nat", "El puerto " + f.id + " del equipo \"" + d.id + "\" no indica bien si hace NAT (va true o false).");
          } else if (f.nat && d.tipo !== "router") {
            anotar(campoBase + ".nat", "Sólo los routers y los firewalls hacen NAT, y \"" + d.id + "\" es " + d.tipo + ".");
          }
        }
      }

      validarBridge(d, etiqueta, anotar);
      validarVlan(d, etiqueta, anotar);

      // Puerta de enlace y DNS, cuando están presentes.
      if (d.gateway !== undefined && d.gateway !== null && String(d.gateway).trim() !== "") {
        if (!Red.esIpValida(String(d.gateway))) {
          anotar(etiqueta + ".gateway", "La puerta de enlace del equipo \"" + d.id + "\" no es una IP válida (" + JSON.stringify(d.gateway) + ").");
        }
      }
      if (d.dns !== undefined && d.dns !== null && String(d.dns).trim() !== "") {
        if (!Red.esIpValida(String(d.dns))) {
          anotar(etiqueta + ".dns", "El servidor DNS del equipo \"" + d.id + "\" no es una IP válida (" + JSON.stringify(d.dns) + ").");
        }
      }
      // Reenvío de DNS: sólo un router lo puede hacer, y es un sí o un no.
      if (d.reenviaDns !== undefined && d.reenviaDns !== null) {
        if (typeof d.reenviaDns !== "boolean") {
          anotar(etiqueta + ".reenviaDns", "El equipo \"" + d.id + "\" no indica bien si reenvía el DNS (va true o false).");
        } else if (d.reenviaDns && d.tipo !== "router") {
          anotar(etiqueta + ".reenviaDns", "Sólo un router reenvía el DNS, y \"" + d.id + "\" es " + d.tipo + ".");
        }
      }
      validarServiciosDns(d, etiqueta, anotar);

      // Rutas de los routers.
      if (d.rutas !== undefined && d.rutas !== null) {
        if (!Array.isArray(d.rutas)) {
          anotar(etiqueta + ".rutas", "La tabla de rutas del router \"" + d.id + "\" no tiene el formato correcto (tiene que ser una lista).");
        } else {
          for (var r = 0; r < d.rutas.length; r++) {
            var ruta = d.rutas[r];
            var campoRuta = etiqueta + ".rutas[" + r + "]";
            if (!ruta || !Red.esIpValida(String(ruta.destino || ""))) {
              anotar(campoRuta, "Una ruta del router \"" + d.id + "\" tiene un destino que no es una IP válida.");
            }
            if (!ruta || !esEnteroPrefijo(ruta.prefijo)) {
              anotar(campoRuta, "Una ruta del router \"" + d.id + "\" tiene un prefijo inválido: tiene que ser un número entre 0 y 32.");
            }
            if (ruta && ruta.siguienteSalto !== undefined && ruta.siguienteSalto !== null && String(ruta.siguienteSalto).trim() !== "") {
              if (!Red.esIpValida(String(ruta.siguienteSalto))) {
                anotar(campoRuta, "Una ruta del router \"" + d.id + "\" tiene un siguiente salto que no es una IP válida (" + JSON.stringify(ruta.siguienteSalto) + ").");
              }
            }
          }
        }
      }

      // Reglas de filtrado de los routers: acción y dos redes en formato CIDR.
      if (d.reglas !== undefined && d.reglas !== null) {
        if (!Array.isArray(d.reglas)) {
          anotar(etiqueta + ".reglas", "Las reglas de filtrado del router \"" + d.id + "\" no tienen el formato correcto (tiene que ser una lista).");
        } else {
          if (d.reglas.length > 0 && d.tipo !== "router") {
            anotar(etiqueta + ".reglas", "Solo los routers tienen reglas de filtrado, y \"" + d.id + "\" es " + d.tipo + ".");
          }
          for (var g = 0; g < d.reglas.length; g++) {
            var regla = d.reglas[g];
            var campoRegla = etiqueta + ".reglas[" + g + "]";
            if (!regla || (regla.accion !== "bloquear" && regla.accion !== "permitir")) {
              anotar(campoRegla, "La regla " + (g + 1) + " de \"" + d.id + "\" tiene que decir si bloquea o permite.");
            }
            if (!regla || typeof regla.origen !== "string" || !parsearBloque(regla.origen)) {
              anotar(campoRegla, "La regla " + (g + 1) + " de \"" + d.id + "\" tiene un origen inválido: va una red como 10.45.7.0/26 (0.0.0.0/0 es cualquiera).");
            }
            if (!regla || typeof regla.destino !== "string" || !parsearBloque(regla.destino)) {
              anotar(campoRegla, "La regla " + (g + 1) + " de \"" + d.id + "\" tiene un destino inválido: va una red como 10.45.7.0/24 (0.0.0.0/0 es cualquiera).");
            }
            if (regla && regla.protocolo && ["icmp", "tcp", "udp"].indexOf(regla.protocolo) < 0) {
              anotar(campoRegla + ".protocolo", "La regla " + (g + 1) + " de \"" + d.id + "\" tiene un protocolo que no existe: puede ser icmp, tcp o udp (o ninguno, para cualquiera).");
            }
            if (regla && regla.puerto !== undefined && regla.puerto !== null && regla.puerto !== "") {
              var np = Number(regla.puerto);
              if (regla.protocolo !== "tcp" && regla.protocolo !== "udp") {
                anotar(campoRegla + ".puerto", "La regla " + (g + 1) + " de \"" + d.id + "\" tiene un puerto, pero los puertos son de TCP o UDP: elegí uno de esos protocolos.");
              } else if (!(np >= 1 && np <= 65535) || Math.floor(np) !== np) {
                anotar(campoRegla + ".puerto", "La regla " + (g + 1) + " de \"" + d.id + "\" tiene un puerto inválido: va de 1 a 65535.");
              }
            }
            var puertoEntrada = regla && regla.entrada ? (buscarInterfaz(d, regla.entrada) || subinterfazVirtual(d, regla.entrada)) : null;
            if (puertoEntrada && puertoEntrada.enBridge && d.bridge) {
              anotar(campoRegla + ".entrada", "La regla " + (g + 1) + " de \"" + d.id + "\" dice que el paquete entra por " + regla.entrada +
                ", que está en el bridge: lo que llega por sus puertos entra al router por el bridge. Elegí «bridge».");
            }
            if (regla && regla.entrada && !puertoEntrada && !(regla.entrada === "bridge" && d.bridge)) {
              anotar(campoRegla + ".entrada", "La regla " + (g + 1) + " de \"" + d.id + "\" dice que el paquete entra por " + regla.entrada + ", pero ese puerto no existe.");
            }
          }
        }
      }

      // Redirecciones de puertos (NAT de destino) de los routers.
      if (d.redirecciones !== undefined && d.redirecciones !== null) {
        if (!Array.isArray(d.redirecciones)) {
          anotar(etiqueta + ".redirecciones", "Las redirecciones de puertos de \"" + d.id + "\" no tienen el formato correcto (tiene que ser una lista).");
        } else {
          if (d.redirecciones.length > 0 && d.tipo !== "router") {
            anotar(etiqueta + ".redirecciones", "Sólo los routers y los firewalls redirigen puertos, y \"" + d.id + "\" es " + d.tipo + ".");
          }
          d.redirecciones.forEach(function (r, k) {
            var campoR = etiqueta + ".redirecciones[" + k + "]";
            var nro = "La redirección " + (k + 1) + " de \"" + d.id + "\"";
            function puertoOk(x) { var n = Number(x); return n >= 1 && n <= 65535 && Math.floor(n) === n; }
            if (!r || (r.protocolo !== "tcp" && r.protocolo !== "udp")) { anotar(campoR + ".protocolo", nro + " tiene que ser de TCP o de UDP."); }
            if (!r || !puertoOk(r.puerto)) { anotar(campoR + ".puerto", nro + " tiene un puerto público inválido: va de 1 a 65535."); }
            if (!r || typeof r.ipInterna !== "string" || !Red.esIpValida(r.ipInterna)) { anotar(campoR + ".ipInterna", nro + " no tiene una IP interna válida."); }
            if (!r || !puertoOk(r.puertoInterno)) { anotar(campoR + ".puertoInterno", nro + " tiene un puerto interno inválido: va de 1 a 65535."); }
          });
        }
      }

      if (d.politica !== undefined && d.politica !== null && d.politica !== "permitir" && d.politica !== "bloquear") {
        anotar(etiqueta + ".politica", "La política por defecto de \"" + d.id + "\" tiene que ser permitir o bloquear.");
      }

      // Servidor DHCP, cuando está configurado.
      if (d.dhcp !== undefined && d.dhcp !== null) {
        var cfg = d.dhcp;
        if (cfg.habilitado) {
          if (!Red.esIpValida(String(cfg.desde || "")) || !Red.esIpValida(String(cfg.hasta || ""))) {
            anotar(etiqueta + ".dhcp", "El rango del servidor DHCP de \"" + d.id + "\" no es válido: revisá las direcciones desde y hasta.");
          }
          if (!esEnteroPrefijo(cfg.prefijo)) {
            anotar(etiqueta + ".dhcp", "La máscara del servidor DHCP de \"" + d.id + "\" no es válida.");
          }
        }
      }
    }

    // Enlaces: extremos existentes, modos de radio compatibles, medios
    // compatibles y, salvo en puertos ap, sin reusar interfaces.
    var usoPuertos = {};
    var vistosEnlaces = {};
    for (i = 0; i < listaEnlaces.length; i++) {
      var e = listaEnlaces[i];
      var idE = (e && e.id) || ("enlaces[" + i + "]");
      if (!e || !textoNoVacio(e.id)) {
        anotar("enlaces[" + i + "].id", "Hay un cable sin identificador.");
      } else if (vistosEnlaces[e.id]) {
        anotar("enlaces", "Hay dos cables con el mismo identificador (\"" + e.id + "\").");
      } else {
        vistosEnlaces[e.id] = true;
      }
      if (!e || !e.a || !e.b) {
        anotar("enlaces." + idE, "El cable \"" + idE + "\" no tiene sus dos puntas.");
        continue;
      }
      if (e.nombre !== undefined && e.nombre !== null && typeof e.nombre !== "string") {
        anotar("enlaces." + idE + ".nombre", "El nombre del cable \"" + idE + "\" tiene que ser un texto entre comillas.");
      } else if (typeof e.nombre === "string" && e.nombre.length > LARGO_NOMBRE_CABLE) {
        anotar("enlaces." + idE + ".nombre", "El nombre del cable \"" + idE + "\" es muy largo: van hasta " + LARGO_NOMBRE_CABLE + " caracteres.");
      }
      validarCalidad(e, anotar);
      var sinTipo = e.tipo === undefined || e.tipo === null;
      if (sinTipo) {
        anotar("enlaces." + idE + ".tipo", "El cable \"" + idE + "\" no tiene la propiedad \"tipo\": va \"ethernet\", \"fibra\" o \"wireless\".");
      }
      if (e.estado === undefined || e.estado === null) {
        anotar("enlaces." + idE + ".estado", "El cable \"" + idE + "\" no tiene la propiedad \"estado\": va \"up\" (activo) o \"down\" (caído).");
      } else if (e.estado !== "up" && e.estado !== "down") {
        anotar("enlaces." + idE + ".estado", "El cable \"" + idE + "\" tiene un estado que no existe (" + JSON.stringify(e.estado) +
          "): va \"up\" (activo) o \"down\" (caído).");
      }
      var devA = buscarDispositivo(obj, e.a.dispositivo);
      var devB = buscarDispositivo(obj, e.b.dispositivo);
      var ifA = devA ? buscarInterfaz(devA, e.a.interfaz) : null;
      var ifB = devB ? buscarInterfaz(devB, e.b.interfaz) : null;
      if (!devA) {
        anotar("enlaces." + idE, "El cable \"" + idE + "\" va a un equipo que no existe (\"" + e.a.dispositivo + "\").");
      } else if (!ifA) {
        anotar("enlaces." + idE, "El cable \"" + idE + "\" va al puerto " + e.a.interfaz + " de \"" + e.a.dispositivo + "\", que no existe.");
      }
      if (!devB) {
        anotar("enlaces." + idE, "El cable \"" + idE + "\" va a un equipo que no existe (\"" + e.b.dispositivo + "\").");
      } else if (!ifB) {
        anotar("enlaces." + idE, "El cable \"" + idE + "\" va al puerto " + e.b.interfaz + " de \"" + e.b.dispositivo + "\", que no existe.");
      }

      // Uso acumulado por puerto: un puerto ap sostiene un enlace por cliente.
      var claves = [];
      if (devA && ifA) {
        claves.push(e.a.dispositivo + ":" + e.a.interfaz);
      }
      if (devB && ifB) {
        claves.push(e.b.dispositivo + ":" + e.b.interfaz);
      }
      for (var k = 0; k < claves.length; k++) {
        if (!usoPuertos[claves[k]]) {
          usoPuertos[claves[k]] = [];
        }
        usoPuertos[claves[k]].push(idE);
      }

      // Medios compatibles con el tipo del enlace.
      if (!sinTipo && MEDIOS_VALIDOS.indexOf(e.tipo) < 0) {
        anotar("enlaces." + idE, "El cable \"" + idE + "\" es de un tipo que no existe (" + JSON.stringify(e.tipo) + "): puede ser ethernet, fibra o wireless.");
      } else if (!sinTipo && ifA && ifB) {
        if (e.tipo !== ifA.medio || e.tipo !== ifB.medio) {
          anotar("enlaces." + idE, (ifA.medio === ifB.medio
            ? "El cable \"" + idE + "\" es " + palabraMedio(e.tipo) + ", pero los dos puertos son " + palabraMedio(ifA.medio) +
              ": el tipo de cable tiene que coincidir con el de los puertos."
            : "El cable \"" + idE + "\" une un puerto " + palabraMedio(ifA.medio) + " con uno " + palabraMedio(ifB.medio) +
              ": cada puerto acepta un solo tipo de cable."));
        } else if (e.tipo === "wireless") {
          // Pares válidos: cliente contra ap, o bridge contra bridge.
          var modoA = modoEfectivo(obj, e.a.dispositivo, e.a.interfaz);
          var modoB = modoEfectivo(obj, e.b.dispositivo, e.b.interfaz);
          var parOk = (modoA === "ap" && modoB === "cliente") ||
            (modoA === "cliente" && modoB === "ap") ||
            (modoA === "bridge" && modoB === "bridge");
          if (!parOk) {
            // Un texto por par, igual que la explicación de D18 en capa 2.
            if (modoA === "cliente" && modoB === "cliente") {
              anotar("enlaces." + idE, "El enlace inalámbrico \"" + idE + "\" une dos equipos en modo cliente: uno tiene que ser punto de acceso (ap).");
            } else if (modoA === "ap" && modoB === "ap") {
              anotar("enlaces." + idE, "El enlace inalámbrico \"" + idE + "\" une dos puntos de acceso (ap): un cliente se conecta a un punto de acceso, " +
                "pero dos puntos no se conectan entre sí. Para unirlos punto a punto, los dos en modo bridge.");
            } else {
              anotar("enlaces." + idE, "El enlace inalámbrico \"" + idE + "\" une modos que no combinan (" +
                modoA + " con " + modoB + "): solo funcionan cliente con ap, o bridge con bridge.");
            }
          }
        }
      }
    }

    // Conteo por puerto: cobre y fibra admiten un solo enlace; un puerto
    // wireless en modo ap admite uno por cliente asociado.
    Object.keys(usoPuertos).forEach(function (clave) {
      var ids = usoPuertos[clave];
      if (ids.length < 2) {
        return;
      }
      var partes = clave.split(":");
      var devId = partes[0];
      var ifId = partes.slice(1).join(":");
      var dev = buscarDispositivo(obj, devId);
      var iface = buscarInterfaz(dev, ifId);
      var esAp = iface && iface.medio === "wireless" && modoEfectivo(obj, devId, ifId) === "ap";
      var todosWireless = ids.every(function (idL) {
        var enl = buscarEnlace(obj, idL);
        return enl && enl.tipo === "wireless";
      });
      if (!(esAp && todosWireless)) {
        anotar("enlaces." + ids[1], "El puerto " + clave.split(":").slice(1).join(":") + " de \"" + clave.split(":")[0] + "\" tiene dos cables (\"" + ids[0] + "\" y \"" + ids[1] + "\"): " +
          "un puerto de cobre o de fibra admite uno solo.");
      }
    });

    validarVlanes(obj, anotar);
    validarEscenario(obj.escenario, anotar);
    if (obj.enunciado !== undefined && obj.enunciado !== null && typeof obj.enunciado !== "string") {
      anotar("enunciado", "El campo \"enunciado\" tiene que ser un texto entre comillas.");
    }

    return { ok: errores.length === 0, errores: errores };
  }

  // La velocidad de un cable de cobre, de fibra o inalámbrico no se lee del archivo: se calcula con sus
  // puertos, y se anota al escribirlo. Los de la red óptica (GPON) conservan su valor.
  function anotarVelocidades(topologia) {
    if (!topologia || !Array.isArray(topologia.dispositivos) || !Array.isArray(topologia.enlaces)) { return; }
    var calculadas;
    // Un cable mal armado (sin puntas) lo informa la validación al importar; acá no tiene que impedir exportar.
    try { calculadas = Motor.velocidades(topologia); } catch (err) { return; }
    topologia.enlaces.forEach(function (e) {
      var v = e && calculadas[e.id];
      if (v && v.nominal !== null) { e.velocidadMbps = v.mbps !== null ? v.mbps : v.nominal; }
    });
  }

  // El archivo anota con qué versión de la app se hizo. Es informativo: la
  // validación no lo exige ni lo revisa.
  function conGenerador(topologia) {
    var copia = clonar(topologia);
    if (copia && typeof copia === "object" && !Array.isArray(copia)) {
      copia.generador = "OpenRedLab " + VERSION_APP;
      anotarVelocidades(copia);
    }
    return copia;
  }

  function exportar(topologia) {
    return JSON.stringify(conGenerador(topologia), null, 2);
  }

  // Lleva un archivo de su formato al formato `hasta`, salto por salto, sobre
  // un clon. Un formato que no es entero o un salto sin migración es un error.
  function migrarCon(obj, tabla, hasta) {
    if (!obj || typeof obj !== "object" || typeof obj.version !== "number" || obj.version % 1 !== 0) {
      return { ok: true, topologia: obj, errores: [] };
    }
    var copia = clonar(obj);
    while (copia.version < hasta) {
      var paso = tabla[copia.version];
      if (typeof paso !== "function") {
        return {
          ok: false,
          topologia: null,
          errores: [{ campo: "version", mensaje: "No hay cómo actualizar un archivo del formato " + copia.version + " al " + (copia.version + 1) + "." }]
        };
      }
      copia = paso(copia);
      copia.version += 1;
    }
    return { ok: true, topologia: copia, errores: [] };
  }

  function migrarTopologia(obj) {
    return migrarCon(obj, MIGRACIONES, VERSION_FORMATO);
  }

  // Un archivo de un formato más nuevo no se puede abrir: se dice con qué se hizo y qué hacer.
  function errorFormatoNuevo(obj) {
    var quien = (typeof obj.generador === "string" && obj.generador.trim()) ? obj.generador.trim() : "";
    var mensaje = quien
      ? "Este archivo se hizo con " + quien + ", más nuevo que este (" + VERSION_APP + "). Abrilo en la versión publicada del simulador."
      : "Este archivo es de un formato más nuevo (" + obj.version + ") que el de este simulador (" + VERSION_APP + ", formato " + VERSION_FORMATO + "). Abrilo en la versión publicada del simulador.";
    return { campo: "version", mensaje: mensaje };
  }

  function importar(texto) {
    var parsed = null;
    try {
      parsed = JSON.parse(texto);
    } catch (err) {
      return {
        ok: false,
        topologia: null,
        errores: [{ campo: "json", mensaje: "El archivo no es un JSON válido: " + (err && err.message ? err.message : "sintaxis rota") + "." }]
      };
    }
    if (parsed && typeof parsed === "object" && typeof parsed.version === "number" && parsed.version > VERSION_FORMATO) {
      return { ok: false, topologia: null, errores: [errorFormatoNuevo(parsed)] };
    }
    var migrada = migrarTopologia(parsed);
    if (!migrada.ok) {
      return { ok: false, topologia: null, errores: migrada.errores };
    }
    var validacion = validarTopologia(migrada.topologia);
    if (!validacion.ok) {
      return { ok: false, topologia: null, errores: validacion.errores };
    }
    return { ok: true, topologia: migrada.topologia, errores: [] };
  }

  /* La red autoguardada es la que estaba en pantalla, y algunos editores guardan lo
   * que se está escribiendo (un registro DNS, una regla, una redirección, el DHCP):
   * eso no puede costar la red. */
  var A_MEDIO_ESCRIBIR = /^dispositivos\..+\.(servicios\.dns\.registros\[\d+\]|reglas\[\d+\]|redirecciones\[\d+\]|dhcp$)/;

  /* Lo que una versión anterior abría y guardaba y hoy no pasa: un cable sin un estado
   * válido se comportaba como caído, y de un escenario o una lista mal formados se
   * descarta sólo la parte rota. */
  function repararGuardado(topo) {
    function objetos(contenedor, clave) {
      if (!contenedor || contenedor[clave] === undefined || contenedor[clave] === null) { return []; }
      if (!Array.isArray(contenedor[clave])) { delete contenedor[clave]; return []; }
      contenedor[clave] = contenedor[clave].filter(esObjeto);
      return contenedor[clave];
    }
    if (!esObjeto(topo)) { return; }
    if (topo.enunciado !== undefined && typeof topo.enunciado !== "string") { delete topo.enunciado; }
    (Array.isArray(topo.enlaces) ? topo.enlaces : []).forEach(function (e) {
      if (esObjeto(e) && e.estado !== "up") { e.estado = "down"; }
      if (esObjeto(e) && e.nombre !== undefined && (typeof e.nombre !== "string" || e.nombre.length > LARGO_NOMBRE_CABLE)) { delete e.nombre; }
    });
    (Array.isArray(topo.dispositivos) ? topo.dispositivos : []).forEach(function (d) {
      if (!esObjeto(d)) { return; }
      if (Array.isArray(d.reglas)) { objetos(d, "reglas"); }
      if (Array.isArray(d.redirecciones)) { objetos(d, "redirecciones"); }
      if (d.servicios && d.servicios.dns && Array.isArray(d.servicios.dns.registros)) { objetos(d.servicios.dns, "registros"); }
    });
    function sectores(lista) {
      lista.forEach(function (s) {
        LISTAS_SECTOR.forEach(function (clave) {
          if (s[clave] !== undefined && s[clave] !== null && !Array.isArray(s[clave])) { delete s[clave]; }
        });
      });
    }
    var esc = topo.escenario;
    if (esc === undefined || esc === null) { return; }
    if (Array.isArray(esc)) { topo.escenario = esc.filter(esObjeto); sectores(topo.escenario); return; }
    if (!esObjeto(esc)) { topo.escenario = null; return; }
    LISTAS_ESCENARIO.forEach(function (clave) {
      var lista = objetos(esc, clave);
      if (clave !== "fallas" && clave !== "objetivos") { sectores(lista); }
    });
    if (esc.diseno !== undefined && esc.diseno !== null) {
      if (!esObjeto(esc.diseno)) { delete esc.diseno; }
      else if (esc.diseno.hosts !== undefined && esc.diseno.hosts !== null && !esObjeto(esc.diseno.hosts)) { delete esc.diseno.hosts; }
    }
  }

  function recuperar(texto) {
    var res = importar(texto);
    if (res.ok) { return res; }
    var migrada;
    try { migrada = migrarTopologia(JSON.parse(texto)); } catch (e) { return res; }
    if (!migrada.ok) { return res; }
    repararGuardado(migrada.topologia);
    var quedan = validarTopologia(migrada.topologia).errores.filter(function (e) { return !A_MEDIO_ESCRIBIR.test(e.campo); });
    return quedan.length ? res : { ok: true, topologia: migrada.topologia, errores: [] };
  }

  /* ---------------- Modo docente: fallas ---------------- */

  function fallaMascara(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (!dev) {
      return;
    }
    var iface = buscarInterfaz(dev, falla.interfaz);
    if (!iface) {
      return;
    }
    iface.prefijo = falla.prefijo;
  }

  function fallaInterfaz(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (!dev) {
      return;
    }
    var iface = buscarInterfaz(dev, falla.interfaz);
    if (!iface) {
      return;
    }
    iface.habilitada = false;
  }

  // El puerto de un switch con VLAN que nombra la falla, o null.
  function puertoVlanDe(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    return esSwitchVlan(dev) ? buscarInterfaz(dev, falla.interfaz) : null;
  }

  // Un puerto de acceso queda en otra VLAN. En un troncal no hace nada (la revisión lo avisa).
  function fallaVlanCambiada(copia, falla) {
    var iface = puertoVlanDe(copia, falla);
    if (!iface || modoVlanDe(iface) !== "acceso" || !esVlanValida(falla.vlan)) { return; }
    iface.vlan = { modo: "acceso", id: falla.vlan };
  }

  // Un troncal deja de permitir una VLAN. Sin lista, permitía todas: queda la lista de las que se usan, sin ésa.
  function fallaVlanNoPermitida(copia, falla) {
    var iface = puertoVlanDe(copia, falla);
    if (!iface || modoVlanDe(iface) !== "troncal" || !esVlanValida(falla.vlan)) { return; }
    var lista = Array.isArray(iface.vlan.permitidas) ? iface.vlan.permitidas : vlanesEnUsoDe(copia);
    if (lista.indexOf(falla.vlan) < 0) { return; }
    iface.vlan.permitidas = lista.filter(function (v) { return v !== falla.vlan; });
  }

  // Una punta del troncal queda con otra VLAN nativa.
  function fallaVlanNativa(copia, falla) {
    var iface = puertoVlanDe(copia, falla);
    if (!iface || modoVlanDe(iface) !== "troncal" || !esVlanValida(falla.nativa)) { return; }
    iface.vlan.nativa = falla.nativa;
  }

  function fallaRuta(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (!dev || !Array.isArray(dev.rutas)) {
      return;
    }
    dev.rutas = dev.rutas.filter(function (r) {
      if (!r) {
        return false;
      }
      // Coincidencia exacta, o misma red normalizada con igual prefijo.
      if (r.destino === falla.destino && r.prefijo === falla.prefijo) {
        return false;
      }
      try {
        var redR = Red.direccionDeRed(r.destino, r.prefijo);
        var redF = Red.direccionDeRed(falla.destino, falla.prefijo);
        if (redR !== null && redR === redF && r.prefijo === falla.prefijo) {
          return false;
        }
      } catch (err) {
        // Si Red falla con datos rotos, se conserva la ruta.
      }
      return true;
    });
  }

  function fallaIpDuplicada(copia, falla) {
    var fuente = buscarDispositivo(copia, falla.copiarDe);
    var destino = buscarDispositivo(copia, falla.dispositivo);
    if (!fuente || !destino) {
      return;
    }
    var ipFuente = primeraIpDe(fuente);
    if (!ipFuente) {
      return;
    }
    // Destino: la primera interfaz habilitada con IP, si no la primera con
    // IP, si no la eth0/wlan0 habilitada que corresponda.
    var elegida = null;
    var i;
    for (i = 0; i < destino.interfaces.length; i++) {
      var a = destino.interfaces[i];
      if (a.habilitada && textoNoVacio(a.ip)) {
        elegida = a;
        break;
      }
    }
    if (!elegida) {
      for (i = 0; i < destino.interfaces.length; i++) {
        if (textoNoVacio(destino.interfaces[i].ip)) {
          elegida = destino.interfaces[i];
          break;
        }
      }
    }
    if (!elegida) {
      for (i = 0; i < destino.interfaces.length; i++) {
        if (destino.interfaces[i].habilitada) {
          elegida = destino.interfaces[i];
          break;
        }
      }
    }
    if (!elegida) {
      return;
    }
    elegida.ip = ipFuente.ip;
    elegida.prefijo = ipFuente.prefijo;
  }

  function fallaGateway(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (!dev) {
      return;
    }
    dev.gateway = falla.gateway;
  }

  function fallaEnlace(copia, falla) {
    var e = buscarEnlace(copia, falla.enlace);
    if (!e) {
      return;
    }
    e.estado = "down";
  }

  // Fallas de servicios: NAT, DNS, puertos y filtrado.
  function fallaNat(copia, falla) {
    var iface = buscarInterfaz(buscarDispositivo(copia, falla.dispositivo), falla.interfaz);
    if (iface) { delete iface.nat; }
  }

  function fallaRedireccion(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (!dev || !Array.isArray(dev.redirecciones)) { return; }
    dev.redirecciones = dev.redirecciones.filter(function (r) {
      return !(r && r.protocolo === falla.protocolo && Number(r.puerto) === Number(falla.puerto));
    });
  }

  function fallaDns(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (dev) { dev.dns = falla.dns || null; }
  }

  function fallaRegistroDns(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    var dns = dev && dev.servicios && dev.servicios.dns;
    if (!dns || !Array.isArray(dns.registros)) { return; }
    dns.registros = dns.registros.filter(function (x) {
      // tipoRegistro, porque «tipo» ya es el tipo de falla.
      return !(x.nombre === falla.nombre && (!falla.tipoRegistro || x.tipo === falla.tipoRegistro));
    });
  }

  function fallaServicio(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (!dev || !dev.servicios) { return; }
    var puerto = Number(falla.puerto);
    if (falla.protocolo === "udp" && puerto === 53) { delete dev.servicios.dns; }
    if (Array.isArray(dev.servicios.escuchando)) {
      dev.servicios.escuchando = dev.servicios.escuchando.filter(function (x) {
        return !(x.protocolo === falla.protocolo && Number(x.puerto) === puerto);
      });
    }
  }

  function fallaRegla(copia, falla) {
    var dev = buscarDispositivo(copia, falla.dispositivo);
    if (!dev || dev.tipo !== "router" || !falla.regla) { return; }
    if (!Array.isArray(dev.reglas)) { dev.reglas = []; }
    var pos = typeof falla.posicion === "number" ? Math.max(0, Math.min(falla.posicion, dev.reglas.length)) : 0;
    dev.reglas.splice(pos, 0, clonar(falla.regla));
  }

  function aplicarFallas(topologia) {
    var copia = clonar(topologia);
    var fallas = (copia.escenario && copia.escenario.fallas) || [];
    for (var i = 0; i < fallas.length; i++) {
      var f = fallas[i];
      if (!f || !f.tipo) {
        continue;
      }
      if (f.tipo === "mascara-incorrecta") {
        fallaMascara(copia, f);
      } else if (f.tipo === "interfaz-deshabilitada") {
        fallaInterfaz(copia, f);
      } else if (f.tipo === "ruta-faltante") {
        fallaRuta(copia, f);
      } else if (f.tipo === "ip-duplicada") {
        fallaIpDuplicada(copia, f);
      } else if (f.tipo === "gateway-incorrecto") {
        fallaGateway(copia, f);
      } else if (f.tipo === "enlace-caido") {
        fallaEnlace(copia, f);
      } else if (f.tipo === "nat-faltante") {
        fallaNat(copia, f);
      } else if (f.tipo === "redireccion-faltante") {
        fallaRedireccion(copia, f);
      } else if (f.tipo === "dns-incorrecto") {
        fallaDns(copia, f);
      } else if (f.tipo === "registro-dns-borrado") {
        fallaRegistroDns(copia, f);
      } else if (f.tipo === "servicio-detenido") {
        fallaServicio(copia, f);
      } else if (f.tipo === "regla-agregada") {
        fallaRegla(copia, f);
      } else if (f.tipo === "vlan-cambiada") {
        fallaVlanCambiada(copia, f);
      } else if (f.tipo === "vlan-no-permitida") {
        fallaVlanNoPermitida(copia, f);
      } else if (f.tipo === "vlan-nativa-distinta") {
        fallaVlanNativa(copia, f);
      }
    }
    return copia;
  }

  // Archivo del alumno: fallas ya aplicadas sobre las configuraciones y sin
  // la clave `fallas`. Conserva los objetivos y, en un desafío, los sectores
  // y el bloque; en ese caso borra el direccionamiento, que es el ejercicio.
  function exportarParaAlumno(topologia) {
    var copia = aplicarFallas(topologia);
    if (copia.escenario && typeof copia.escenario === "object") {
      var esc = copia.escenario;
      var sectores = normalizarSectores(esc);
      copia.escenario = { objetivos: esc.objetivos || [] };
      // Sin objetivos ni sectores, la lista de fallas era lo único que decía que es un ejercicio.
      if (!sectores.length && !copia.escenario.objetivos.length && (esc.fallas || []).length) { copia.escenario.ejercicio = true; }
      if (sectores.length) {
        copia.escenario.modo = "desafio";
        if (bloqueDe(esc)) { copia.escenario.bloqueBase = bloqueDe(esc); }
        copia.escenario.requerimientos = clonar(sectores);
        vaciarDireccionamiento(copia);
      }
    }
    return JSON.stringify(conGenerador(copia), null, 2);
  }

  /* ---------------- Objetivos ---------------- */

  function verificarObjetivos(estado, objetivos) {
    if (!Array.isArray(objetivos)) {
      return [];
    }
    var resultados = [];
    for (var i = 0; i < objetivos.length; i++) {
      var obj = objetivos[i];
      // Tres tipos: ping, conectar (IP o nombre, protocolo y puerto) y
      // resolver (un nombre, con el valor esperado si se pide).
      var res = null;
      // Un objetivo a medio completar no impide verificar los demás.
      try {
        if (obj && obj.tipo === "ping") {
          res = Motor.ping(estado, obj.origen, obj.destino);
        } else if (obj && obj.tipo === "conectar" && Motor.conectar) {
          res = Motor.conectar(estado, obj.origen, obj.destino, obj.protocolo || "tcp", Number(obj.puerto));
        } else if (obj && obj.tipo === "resolver" && Motor.consultarDns) {
          res = Motor.consultarDns(estado, obj.origen, obj.nombre, obj.tipoRegistro || "A");
          if (res.exito && obj.valor && !res.respuesta.registros.some(function (x) { return x.valor === obj.valor; })) {
            res = { exito: false, diagnostico: { codigo: "VALOR", titulo: "El nombre se resolvió, pero a otro valor (" +
              res.respuesta.registros.map(function (x) { return x.valor; }).join(", ") + ")" } };
          }
        }
      } catch (err) {
        resultados.push({ objetivo: obj, cumple: false, codigo: null, sinProbar: true, titulo: "No se pudo probar este objetivo" });
        continue;
      }
      // Un dato mal cargado no es una falla de la red: ni se cumple ni se falla.
      if (res && res.diagnostico && res.diagnostico.codigo === "ENTRADA") {
        resultados.push({ objetivo: obj, cumple: false, codigo: null, sinProbar: true, titulo: res.diagnostico.titulo });
        continue;
      }
      if (!res) {
        resultados.push({ objetivo: obj, cumple: false, codigo: null });
        continue;
      }
      var codigo = res.exito ? null : (res.diagnostico ? res.diagnostico.codigo : null);
      var cumple;
      if (obj.esperado === "falla") {
        // Un objetivo puede exigir la causa: fallar por otra razón no cumple.
        cumple = !res.exito && (!obj.codigo || codigo === obj.codigo);
      } else {
        cumple = !!res.exito;
      }
      resultados.push({
        objetivo: obj, cumple: cumple, codigo: codigo,
        titulo: res.exito || !res.diagnostico ? null : res.diagnostico.titulo
      });
    }
    return resultados;
  }

  /* ---------------- Modo desafío: verificación VLSM ---------------- */

  // Acepta "10.45.7.0/24" o un objeto con red y prefijo en varias formas.
  function parsearBloque(valor) {
    if (typeof valor === "string" && valor.indexOf("/") >= 0) {
      var partes = valor.split("/");
      var red = partes[0].trim();
      var pref = parseInt(partes[1], 10);
      if (Red.esIpValida(red) && esEnteroPrefijo(pref)) {
        return { red: Red.direccionDeRed(red, pref), prefijo: pref };
      }
      return null;
    }
    if (valor && typeof valor === "object") {
      var r = valor.red || valor.subred || valor.direccion || valor.network || valor.bloque || valor.base;
      var p = valor.prefijo;
      if (typeof r === "string" && r.indexOf("/") >= 0) {
        return parsearBloque(r);
      }
      if (typeof r === "string" && esEnteroPrefijo(p) && Red.esIpValida(r)) {
        return { red: Red.direccionDeRed(r, p), prefijo: p };
      }
    }
    return null;
  }

  function normalizarSectores(escenario) {
    if (Array.isArray(escenario)) {
      return escenario;
    }
    if (escenario && Array.isArray(escenario.requerimientos)) {
      return escenario.requerimientos;
    }
    if (escenario && Array.isArray(escenario.sectores)) {
      return escenario.sectores;
    }
    if (escenario && Array.isArray(escenario.sectors)) {
      return escenario.sectors;
    }
    return [];
  }

  function nombreSector(sector, indice) {
    return sector.nombre || sector.sector || ("Sector " + (indice + 1));
  }

  function hostsPedidos(sector) {
    var v = sector.hosts;
    if (v === undefined) {
      v = sector.hostsNecesarios;
    }
    if (v === undefined) {
      v = sector.hostsPedidos;
    }
    if (v === undefined) {
      v = sector.minHosts;
    }
    if (v === undefined) {
      v = sector.cantidadHosts;
    }
    if (v === undefined) {
      v = sector.equiposNecesarios;
    }
    return typeof v === "number" ? v : 0;
  }

  function equiposSector(sector) {
    var v = sector.dispositivos || sector.equipos || sector.ids || sector.equiposIds || sector.hostsLista;
    return Array.isArray(v) ? v : [];
  }

  /* Resuelve una entrada del sector: "pc-admin" (la primera interfaz
   * habilitada con IP) o "r1:g0/0" (esa interfaz). Devuelve la IP y el
   * prefijo que el alumno configuró, o null en ip si no hay dirección. */
  function resolverEntrada(topologia, entrada) {
    var texto = String(entrada);
    var corte = texto.indexOf(":");
    var idDisp = corte >= 0 ? texto.slice(0, corte) : texto;
    var idIf = corte >= 0 ? texto.slice(corte + 1) : null;
    var disp = buscarDispositivo(topologia, idDisp);
    if (!disp) {
      return { etiqueta: texto, error: "El desafío nombra al equipo \"" + idDisp + "\", que no está en la red." };
    }
    var iface = null;
    if (idIf !== null) {
      iface = buscarInterfaz(disp, idIf) || (idIf === "bridge" ? interfazBridge(disp) : null) || subinterfazVirtual(disp, idIf);
      if (!iface) {
        return { etiqueta: texto, error: "El desafío nombra el puerto " + idIf + " de " + (disp.nombre || disp.id) + ", que no existe." };
      }
    } else {
      var prim = primeraIpDe(disp);
      iface = prim ? prim.interfaz : null;
    }
    var conIp = !!iface && iface.habilitada !== false && textoNoVacio(iface.ip) &&
      Red.esIpValida(iface.ip.trim()) && esEnteroPrefijo(iface.prefijo);
    return {
      etiqueta: (disp.nombre || disp.id) + (idIf !== null ? ", puerto " + idIf : ""),
      dispositivo: disp,
      esInterfazDeclarada: idIf !== null,
      ip: conIp ? iface.ip.trim() : null,
      prefijo: conIp ? iface.prefijo : null
    };
  }

  /* El modo desafío verifica lo que el alumno configuró en los equipos, no
   * lo que declara el escenario: la subred de cada sector se deriva de las
   * IP y máscaras de sus interfaces. El informe dice qué está mal y por qué,
   * nunca cuál sería la dirección correcta. */
  function verificarDesafio(topologia, escenario, opciones) {
    var libre = !!(opciones && opciones.libre);
    var baseCruda = escenario ? (escenario.bloqueBase || escenario.bloque || escenario.base || escenario.redBase || escenario.cidr) : null;
    var base = parsearBloque(baseCruda);
    // Compatibilidad: el escenario puede traer red y prefijo sueltos arriba.
    if (!base && escenario && typeof escenario === "object") {
      base = parsearBloque({ red: escenario.red || escenario.subred, prefijo: escenario.prefijo });
    }
    var lista = normalizarSectores(escenario);
    var infos = [];
    var i;

    function hallazgo(info, nivel, mensaje) {
      info.hallazgos.push({ nivel: nivel, mensaje: mensaje });
    }

    for (i = 0; i < lista.length; i++) {
      var s = lista[i] || {};
      var info = {
        nombre: nombreSector(s, i),
        hosts: hostsPedidos(s),
        miembros: [],
        red: null,
        prefijo: null,
        hallazgos: []
      };
      var entradas = equiposSector(s);
      for (var e = 0; e < entradas.length; e++) {
        var m = resolverEntrada(topologia, entradas[e]);
        if (m.error) {
          hallazgo(info, "error", m.error);
          continue;
        }
        info.miembros.push(m);
      }
      var direccionados = info.miembros.filter(function (x) { return x.ip !== null; });
      if (direccionados.length === 0) {
        hallazgo(info, "error", "Ningún equipo de este sector tiene IP todavía.");
      } else {
        // 0. Un sector direccionado a medias no está resuelto: cada integrante
        // sin IP se nombra. El puerto del router es la puerta de enlace.
        info.miembros.forEach(function (m) {
          if (m.ip !== null) { return; }
          hallazgo(info, "error", m.esInterfazDeclarada && m.dispositivo.tipo === "router"
            ? m.etiqueta + " todavía no tiene IP: es la puerta de enlace del sector, y sin ella nadie sale de su red."
            : m.etiqueta + " todavía no tiene IP.");
        });
        info.red = Red.direccionDeRed(direccionados[0].ip, direccionados[0].prefijo);
        info.prefijo = direccionados[0].prefijo;
        // 1. Todos los equipos del sector en la misma subred.
        for (var k = 1; k < direccionados.length; k++) {
          var otro = direccionados[k];
          var redOtro = Red.direccionDeRed(otro.ip, otro.prefijo);
          if (redOtro !== info.red || otro.prefijo !== info.prefijo) {
            hallazgo(info, "error", "Los equipos del sector no están en la misma subred: " +
              direccionados[0].etiqueta + " está en " + info.red + "/" + info.prefijo + " y " +
              otro.etiqueta + " en " + redOtro + "/" + otro.prefijo + ".");
            break;
          }
        }
      }
      info.direccionados = direccionados;
      infos.push(info);
    }

    var inicioBase = null;
    var finBase = null;
    if (base) {
      inicioBase = Red.aNumero(base.red);
      var bcastBase = Red.broadcast(base.red, base.prefijo);
      finBase = bcastBase === null ? null : Red.aNumero(bcastBase);
    }

    for (i = 0; i < infos.length; i++) {
      var cur = infos[i];
      if (cur.red === null) {
        continue;
      }
      var etiquetaRed = cur.red + "/" + cur.prefijo;

      // 2. La subred cae dentro del bloque base.
      if (!base || inicioBase === null || finBase === null) {
        // En el diseño libre nadie fijó un bloque: no hay contra qué comparar.
        if (!libre) {
          hallazgo(cur, "error", "El desafío no indica el bloque de direcciones a repartir.");
        }
      } else {
        var ini = Red.aNumero(cur.red);
        var fin = Red.aNumero(Red.broadcast(cur.red, cur.prefijo));
        if (ini < inicioBase || fin > finBase) {
          hallazgo(cur, "error", "La subred " + etiquetaRed + " se sale del bloque asignado (" + base.red + "/" + base.prefijo + ").");
        }
      }

      // 3. Alineación. IP AND máscara siempre da una red alineada; lo que
      // revela el error es dónde el alumno hizo arrancar la subred. Por la
      // convención de la cátedra, el gateway (la interfaz del router del
      // sector) es la primera dirección asignable: la subred que el alumno
      // pensó arranca una dirección antes.
      // Si hay varios routers (un enlace entre dos), la referencia es el de
      // IP más baja: es el que ocupa la primera dirección asignable.
      var referencia = null;
      for (var r = 0; r < cur.direccionados.length; r++) {
        var cand = cur.direccionados[r];
        if (cand.esInterfazDeclarada && cand.dispositivo.tipo === "router" &&
            (!referencia || Red.aNumero(cand.ip) < Red.aNumero(referencia.ip))) {
          referencia = cand;
        }
      }
      if (referencia && cur.prefijo < 31) {
        var bloque = Red.tamanoBloque(cur.prefijo);
        var inicioPensado = Red.aNumero(referencia.ip) - 1;
        if (inicioPensado % bloque !== 0) {
          hallazgo(cur, "error", "La subred no está alineada: si la puerta de enlace " + referencia.ip + " (" +
            referencia.etiqueta + ") es la primera dirección asignable, la subred empezaría en " + Red.aTexto(inicioPensado) +
            ", que no es múltiplo de " + bloque + " (el tamaño de un bloque /" + cur.prefijo + ").");
        }
      }

      // 4. El prefijo alcanza para los hosts pedidos.
      var disponibles = Red.cantidadHosts(cur.prefijo);
      if (cur.prefijo === 31) {
        disponibles = 2;
      }
      if (cur.hosts > 0 && disponibles < cur.hosts) {
        hallazgo(cur, "error", "Una /" + cur.prefijo + " alcanza para " + disponibles +
          " equipos, y el sector necesita " + cur.hosts + ".");
      }

      // 5. Ninguna IP configurada es la de red ni la de broadcast.
      for (var d = 0; d < cur.direccionados.length; d++) {
        var md = cur.direccionados[d];
        if (md.prefijo < 31 && !Red.esAsignable(md.ip, md.prefijo)) {
          var rol = Red.esDireccionDeRed(md.ip, md.prefijo) ? "la dirección de red" : "la dirección de broadcast";
          hallazgo(cur, "error", md.etiqueta + " tiene " + md.ip + ", que es " + rol +
            " de su subred: no se puede asignar a un equipo.");
        }
      }
    }

    // 6. Ninguna subred se solapa con la de otro sector.
    for (i = 0; i < infos.length; i++) {
      for (var j = i + 1; j < infos.length; j++) {
        var a = infos[i];
        var b = infos[j];
        if (a.red === null || b.red === null) {
          continue;
        }
        if (Red.solapan(a.red, a.prefijo, b.red, b.prefijo)) {
          hallazgo(a, "error", "Se superpone con la subred de " + b.nombre + ", " + b.red + "/" + b.prefijo + ": comparten direcciones.");
          hallazgo(b, "error", "Se superpone con la subred de " + a.nombre + ", " + a.red + "/" + a.prefijo + ": comparten direcciones.");
        }
      }
    }

    for (i = 0; i < infos.length; i++) {
      var sec = infos[i];
      if (sec.red === null) {
        continue;
      }
      // 7. El gateway de cada equipo pertenece a su subred y, si el sector
      // declaró la interfaz de un router, coincide con su IP.
      var ipsRouter = sec.direccionados.filter(function (x) {
        return x.esInterfazDeclarada && x.dispositivo.tipo === "router";
      }).map(function (x) { return x.ip; });
      for (var q = 0; q < sec.direccionados.length; q++) {
        var eq = sec.direccionados[q];
        var tipo = eq.dispositivo.tipo;
        if (tipo === "router" || tipo === "switch-l2" || tipo === "ap" || tipo === "splitter") {
          continue;
        }
        var gw = eq.dispositivo.gateway;
        if (!textoNoVacio(gw)) {
          if (ipsRouter.length > 0) {
            hallazgo(sec, "error", eq.etiqueta + " no tiene puerta de enlace.");
          }
          continue;
        }
        gw = gw.trim();
        if (!Red.esIpValida(gw) || !Red.mismaRed(eq.ip, gw, eq.prefijo)) {
          hallazgo(sec, "error", "La puerta de enlace de " + eq.etiqueta + " (" + gw + ") está fuera de su subred.");
        } else if (ipsRouter.length > 0 && ipsRouter.indexOf(gw) < 0) {
          hallazgo(sec, "error", "La puerta de enlace de " + eq.etiqueta + " (" + gw + ") no es la IP del router de su sector.");
        }
      }

      // 8. Advertencia, no error, si el bloque desperdicia más del 60 %.
      var ofrecidos = sec.prefijo >= 31 ? 2 : Red.cantidadHosts(sec.prefijo);
      if (sec.hosts > 0 && ofrecidos >= sec.hosts && ofrecidos > 0) {
        var desperdicio = (ofrecidos - sec.hosts) / ofrecidos;
        if (desperdicio > 0.6) {
          hallazgo(sec, "advertencia", "La subred es más grande de lo necesario: el sector pide " + sec.hosts +
            " equipos y una /" + sec.prefijo + " tiene " + ofrecidos + " (se desperdicia el " +
            Math.round(desperdicio * 100) + " %).");
        }
      }
    }

    var errores = 0;
    var advertencias = 0;
    var porSector = infos.map(function (inf) {
      var cantErrores = inf.hallazgos.filter(function (h) { return h.nivel === "error"; }).length;
      var cantAvisos = inf.hallazgos.filter(function (h) { return h.nivel !== "error"; }).length;
      errores += cantErrores;
      advertencias += cantAvisos;
      return { sector: inf.nombre, ok: cantErrores === 0, hallazgos: inf.hallazgos };
    });

    return { resumen: { errores: errores, advertencias: advertencias }, porSector: porSector };
  }

  /* ---------------- Diseño libre ----------------
   * Una red armada sin enunciado también se puede verificar: cada dominio de
   * difusión que tiene equipos es un sector. Lo único que no se deduce de la
   * red es cuántos hosts pide cada sector y de qué bloque se reparte; el
   * alumno puede cargarlos en escenario.diseno = { bloqueBase, hosts: {id: n} }. */

  function esConmutadorEsc(d) {
    return !!d && (d.tipo === "switch-l2" || d.tipo === "ap" || d.tipo === "splitter");
  }

  function detectarSectores(topologia) {
    var estado = Motor.crearEstado(topologia);
    var visto = {};
    var sectores = [];
    (topologia.dispositivos || []).forEach(function (dev) {
      if (esConmutadorEsc(dev) || dev.tipo === "internet") { return; }
      (dev.interfaces || []).forEach(function (f) {
        var clave = dev.id + ":" + f.id;
        if (visto[clave] || f.habilitada === false) { return; }
        var conCable = (topologia.enlaces || []).some(function (e) {
          return (e.a.dispositivo === dev.id && e.a.interfaz === f.id) || (e.b.dispositivo === dev.id && e.b.interfaz === f.id);
        });
        if (!conCable) { return; }
        var claves = Motor.puertosDelSegmento(estado, dev.id, f.id);
        claves.forEach(function (k) { visto[k] = true; });
        var miembros = [], routers = [], conmutadores = [], tocaInternet = false;
        claves.forEach(function (k) {
          var corte = k.indexOf(":");
          var d = buscarDispositivo(topologia, k.slice(0, corte));
          if (!d) { return; }
          if (d.tipo === "internet") { tocaInternet = true; return; }
          if (esConmutadorEsc(d)) {
            if (conmutadores.indexOf(d) < 0) { conmutadores.push(d); }
            return;
          }
          // Los puertos del bridge conmutan: el router está en la red por su interfaz bridge.
          var puertoK = buscarInterfaz(d, k.slice(corte + 1));
          if (puertoK && puertoK.enBridge && interfazBridge(d)) { return; }
          miembros.push(k);
          if (d.tipo === "router") { routers.push({ d: d, puerto: k.slice(corte + 1), clave: k }); }
        });
        // El tramo hacia Internet es del proveedor, no del diseño del alumno.
        if (tocaInternet || miembros.length === 0) { return; }
        var nombre;
        if (routers.length >= 2 && routers.length === miembros.length && conmutadores.length === 0) {
          nombre = "Enlace " + routers.map(function (r) { return r.d.nombre || r.d.id; }).join(" — ");
        } else {
          nombre = routers.length
            ? routers.map(function (r) { return (r.d.nombre || r.d.id) + " " + r.puerto; }).join(" / ")
            : "Red de " + (buscarDispositivo(topologia, miembros[0].split(":")[0]).nombre || miembros[0]);
          if (conmutadores.length) { nombre += " · " + (conmutadores[0].nombre || conmutadores[0].id); }
        }
        var id = (routers.length ? routers.map(function (r) { return r.clave; }) : [miembros[0]]).sort().join("+");
        sectores.push({ id: id, sector: nombre, dispositivos: miembros });
      });
    });
    return sectores;
  }

  function verificarDiseno(topologia) {
    var diseno = (topologia.escenario && topologia.escenario.diseno) || {};
    var hosts = diseno.hosts || {};
    var sectores = detectarSectores(topologia);
    var informe = verificarDesafio(topologia, {
      bloqueBase: diseno.bloqueBase || null,
      requerimientos: sectores.map(function (s) {
        return { sector: s.sector, hosts: hosts[s.id] || 0, dispositivos: s.dispositivos };
      })
    }, { libre: true });
    informe.porSector.forEach(function (p, i) {
      p.id = sectores[i].id;
      p.hosts = hosts[sectores[i].id] || null;
    });
    informe.bloqueBase = diseno.bloqueBase || null;
    return informe;
  }

  /* ---------------- Editores del modo Docente ----------------
   * Catálogo de fallas y objetivos para armar laboratorios en pantalla.
   * Cada campo tiene una clase: las de lista sacan sus opciones de la red
   * abierta (opcionesCampo), cada una con el parche que se aplica al ítem;
   * las de texto se normalizan con normalizarCampo. La interfaz dibuja los
   * campos sin saber nada de cada tipo. Una clave con punto ("regla.origen")
   * es un campo dentro de un objeto del ítem. */
  var CAMPO_EQUIPO = { clave: "dispositivo", etiqueta: "Equipo", clase: "dispositivo" };
  var TIPOS_FALLA = [
    { tipo: "mascara-incorrecta", nombre: "Máscara incorrecta", campos: [
      CAMPO_EQUIPO,
      { clave: "interfaz", etiqueta: "Puerto", clase: "interfaz", filtro: "conIp" },
      { clave: "prefijo", etiqueta: "Prefijo que queda", clase: "prefijo" }] },
    { tipo: "interfaz-deshabilitada", nombre: "Puerto deshabilitado", campos: [
      CAMPO_EQUIPO,
      { clave: "interfaz", etiqueta: "Puerto", clase: "interfaz" }] },
    { tipo: "ruta-faltante", nombre: "Ruta faltante", campos: [
      { clave: "dispositivo", etiqueta: "Router", clase: "dispositivo", filtro: "router" },
      { clave: "ruta", etiqueta: "Ruta que se borra", clase: "ruta" }] },
    { tipo: "ip-duplicada", nombre: "IP duplicada", campos: [
      { clave: "dispositivo", etiqueta: "Equipo que queda con la IP repetida", clase: "dispositivo", filtro: "host" },
      { clave: "copiarDe", etiqueta: "Copia la IP de", clase: "dispositivo", filtro: "conIp" }] },
    { tipo: "gateway-incorrecto", nombre: "Puerta de enlace incorrecta", campos: [
      { clave: "dispositivo", etiqueta: "Equipo", clase: "dispositivo", filtro: "host" },
      { clave: "gateway", etiqueta: "Puerta de enlace que queda", clase: "ip" }] },
    { tipo: "enlace-caido", nombre: "Cable caído", campos: [
      { clave: "enlace", etiqueta: "Cable", clase: "enlace" }] },
    { tipo: "nat-faltante", nombre: "Sin NAT", campos: [
      { clave: "dispositivo", etiqueta: "Router", clase: "dispositivo", filtro: "router" },
      { clave: "interfaz", etiqueta: "Puerto con NAT", clase: "interfaz", filtro: "nat" }] },
    { tipo: "redireccion-faltante", nombre: "Sin redirección", campos: [
      { clave: "dispositivo", etiqueta: "Router o firewall", clase: "dispositivo", filtro: "redireccion" },
      { clave: "redireccion", etiqueta: "Redirección que se borra", clase: "redireccion" }] },
    { tipo: "dns-incorrecto", nombre: "DNS incorrecto", campos: [
      { clave: "dispositivo", etiqueta: "Equipo", clase: "dispositivo", filtro: "host" },
      { clave: "dns", etiqueta: "DNS que queda (vacío: ninguno)", clase: "ipOpcional", opcional: true }] },
    { tipo: "registro-dns-borrado", nombre: "Registro DNS borrado", campos: [
      { clave: "dispositivo", etiqueta: "Servidor DNS", clase: "dispositivo", filtro: "dns" },
      { clave: "registro", etiqueta: "Registro que se borra", clase: "registro" }] },
    { tipo: "servicio-detenido", nombre: "Servicio detenido", campos: [
      { clave: "dispositivo", etiqueta: "Servidor", clase: "dispositivo", filtro: "servicios" },
      { clave: "servicio", etiqueta: "Servicio que se detiene", clase: "servicio" }] },
    { tipo: "regla-agregada", nombre: "Regla de filtrado agregada", campos: [
      { clave: "dispositivo", etiqueta: "Router o firewall", clase: "dispositivo", filtro: "router" },
      { clave: "regla.accion", etiqueta: "Acción", clase: "accion" },
      { clave: "regla.origen", etiqueta: "Red de origen", clase: "cidr" },
      { clave: "regla.destino", etiqueta: "Red de destino", clase: "cidr" },
      { clave: "regla.protocolo", etiqueta: "Protocolo", clase: "protocoloRegla", opcional: true },
      { clave: "regla.puerto", etiqueta: "Puerto de destino", clase: "puerto", opcional: true },
      { clave: "regla.entrada", etiqueta: "Entra por", clase: "interfaz", opcional: true },
      { clave: "posicion", etiqueta: "Lugar en la lista (0: primera)", clase: "numero", opcional: true }] },
    { tipo: "vlan-cambiada", nombre: "Puerto en otra VLAN", campos: [
      { clave: "dispositivo", etiqueta: "Switch", clase: "dispositivo", filtro: "switchVlan" },
      { clave: "interfaz", etiqueta: "Puerto de acceso", clase: "interfaz", filtro: "acceso" },
      { clave: "vlan", etiqueta: "VLAN en la que queda", clase: "vlan" }] },
    { tipo: "vlan-no-permitida", nombre: "VLAN fuera del troncal", campos: [
      { clave: "dispositivo", etiqueta: "Switch", clase: "dispositivo", filtro: "switchVlan" },
      { clave: "interfaz", etiqueta: "Puerto troncal", clase: "interfaz", filtro: "troncal" },
      { clave: "vlan", etiqueta: "VLAN que deja de pasar", clase: "vlan" }] },
    { tipo: "vlan-nativa-distinta", nombre: "VLAN nativa distinta", campos: [
      { clave: "dispositivo", etiqueta: "Switch", clase: "dispositivo", filtro: "switchVlan" },
      { clave: "interfaz", etiqueta: "Puerto troncal", clase: "interfaz", filtro: "troncal" },
      { clave: "nativa", etiqueta: "VLAN nativa que queda", clase: "vlan" }] }
  ];
  var CAMPOS_RESULTADO = [
    { clave: "esperado", etiqueta: "Se espera", clase: "esperado" },
    { clave: "codigo", etiqueta: "Por esta causa", clase: "codigo", opcional: true, soloSi: { clave: "esperado", valor: "falla" } },
    { clave: "descripcion", etiqueta: "Descripción para el alumno", clase: "texto", opcional: true }
  ];
  var CAMPO_ORIGEN = { clave: "origen", etiqueta: "Desde", clase: "dispositivo", filtro: "conIp" };
  var TIPOS_OBJETIVO = [
    { tipo: "ping", nombre: "Ping", campos: [CAMPO_ORIGEN,
      { clave: "destino", etiqueta: "Hacia (IP o nombre)", clase: "destino" }].concat(CAMPOS_RESULTADO) },
    { tipo: "conectar", nombre: "Conectar a un servicio", campos: [CAMPO_ORIGEN,
      { clave: "destino", etiqueta: "Hacia (IP o nombre)", clase: "destino" },
      { clave: "protocolo", etiqueta: "Protocolo", clase: "protocolo" },
      { clave: "puerto", etiqueta: "Puerto", clase: "puerto" }].concat(CAMPOS_RESULTADO) },
    { tipo: "resolver", nombre: "Resolver un nombre", campos: [CAMPO_ORIGEN,
      { clave: "nombre", etiqueta: "Nombre", clase: "nombre" },
      { clave: "tipoRegistro", etiqueta: "Tipo de registro", clase: "tipoRegistro", porDefecto: "A" },
      { clave: "valor", etiqueta: "Valor esperado (opcional)", clase: "texto", opcional: true }].concat(CAMPOS_RESULTADO) }
  ];
  // Las clases cuyo parche toca otras claves del ítem.
  var CLAVES_PARCHE = { ruta: ["destino", "prefijo"], registro: ["nombre"], servicio: ["protocolo", "puerto"], redireccion: ["protocolo", "puerto"] };
  // Clases cuyas opciones son una lista; el resto se escribe.
  var CLASES_LISTA = ["dispositivo", "interfaz", "enlace", "ruta", "registro", "servicio", "redireccion", "esperado", "codigo",
    "protocolo", "protocoloRegla", "tipoRegistro", "accion"];

  // «Puerto con NAT» → «puerto con NAT»: las siglas quedan como están.
  function minusculaInicial(texto) {
    return texto.charAt(0).toLowerCase() + texto.slice(1);
  }

  function tipoDe(catalogo, tipo) {
    for (var i = 0; i < catalogo.length; i++) { if (catalogo[i].tipo === tipo) { return catalogo[i]; } }
    return null;
  }

  function leerCampo(item, clave) {
    var partes = clave.split(".");
    var v = item;
    for (var i = 0; i < partes.length; i++) {
      if (!v || typeof v !== "object") { return undefined; }
      v = v[partes[i]];
    }
    return v;
  }

  // Un valor null o "" borra el campo (un campo opcional vacío no se guarda).
  function escribirCampo(item, clave, valor) {
    var partes = clave.split(".");
    var o = item;
    for (var i = 0; i < partes.length - 1; i++) {
      if (!o[partes[i]] || typeof o[partes[i]] !== "object") { o[partes[i]] = {}; }
      o = o[partes[i]];
    }
    var ultima = partes[partes.length - 1];
    if (valor === null || valor === undefined || valor === "") { delete o[ultima]; } else { o[ultima] = valor; }
  }

  function aplicarParche(item, parche) {
    Object.keys(parche).forEach(function (k) { escribirCampo(item, k, parche[k]); });
    return item;
  }

  function nombreDisp(topologia, id) {
    var d = buscarDispositivo(topologia, id);
    return d ? (d.nombre || d.id) : String(id);
  }

  function esHostEditor(d) {
    return d.tipo !== "router" && d.tipo !== "switch-l2" && d.tipo !== "ap" && d.tipo !== "internet" && d.tipo !== "splitter";
  }

  function pasaFiltroEquipo(d, filtro) {
    if (!d || d.tipo === "internet") { return false; }
    if (filtro === "router") { return d.tipo === "router"; }
    if (filtro === "host") { return esHostEditor(d); }
    if (filtro === "conIp") { return d.tipo !== "switch-l2" && d.tipo !== "ap" && !!primeraIpDe(d); }
    if (filtro === "dns") { return !!(d.servicios && d.servicios.dns); }
    if (filtro === "servicios") { return serviciosDe(d).length > 0; }
    if (filtro === "redireccion") { return d.tipo === "router" && Array.isArray(d.redirecciones) && d.redirecciones.length > 0; }
    if (filtro === "switchVlan") { return esSwitchVlan(d); }
    return true;
  }

  // Un switch que entiende VLAN: no el hub ni la OLT.
  function esSwitchVlan(d) {
    return !!d && d.tipo === "switch-l2" && d.modelo !== "hub" && d.modelo !== "olt";
  }

  // El modo efectivo de un puerto de switch: sin "vlan" es de acceso en la VLAN 1.
  function modoVlanDe(f) {
    return f && f.vlan && f.vlan.modo === "troncal" ? "troncal" : "acceso";
  }

  function tieneCable(topologia, idDispositivo, idInterfaz) {
    return (topologia.enlaces || []).some(function (e) {
      return e && ((e.a.dispositivo === idDispositivo && e.a.interfaz === idInterfaz) || (e.b.dispositivo === idDispositivo && e.b.interfaz === idInterfaz));
    });
  }

  // Las VLAN que alguien tiene puestas: las de acceso, las nativas y las de las subinterfaces. Una que sólo figura
  // en la lista de un troncal no la usa nadie.
  function vlanesAsignadasDe(topologia) { return listarVlanes(topologia, false); }

  // Las VLAN que aparecen en la red: las asignadas y además las permitidas en los troncales.
  function vlanesEnUsoDe(topologia) { return listarVlanes(topologia, true); }

  function listarVlanes(topologia, conPermitidas) {
    var lista = [];
    function sumar(v) { if (esVlanValida(v) && lista.indexOf(v) < 0) { lista.push(v); } }
    (topologia.dispositivos || []).forEach(function (d) {
      (d.interfaces || []).forEach(function (f) {
        (Array.isArray(f.subinterfaces) ? f.subinterfaces : []).forEach(function (s) { if (s) { sumar(s.vlan); } });
        if (!esSwitchVlan(d)) { return; }
        if (modoVlanDe(f) === "acceso") { sumar(f.vlan && f.vlan.id ? f.vlan.id : 1); return; }
        sumar(f.vlan.nativa || 1);
        if (conPermitidas) { (Array.isArray(f.vlan.permitidas) ? f.vlan.permitidas : []).forEach(sumar); }
      });
    });
    return lista.sort(function (a, b) { return a - b; });
  }

  // Los servicios que se pueden detener: los que escucha y el DNS (UDP 53).
  function serviciosDe(d) {
    var lista = [];
    var s = d && d.servicios;
    if (!s) { return lista; }
    (Array.isArray(s.escuchando) ? s.escuchando : []).forEach(function (x) {
      lista.push({ protocolo: x.protocolo, puerto: Number(x.puerto), nombre: x.nombre || "" });
    });
    if (s.dns && !lista.some(function (x) { return x.protocolo === "udp" && x.puerto === 53; })) {
      lista.push({ protocolo: "udp", puerto: 53, nombre: "DNS" });
    }
    return lista;
  }

  function textoInterfaz(f) {
    var extra = [];
    if (f.vlan && f.vlan.modo === "acceso") { extra.push("VLAN " + f.vlan.id); }
    if (f.vlan && f.vlan.modo === "troncal") { extra.push("troncal" + (Array.isArray(f.vlan.permitidas) ? " " + (textoVlanes(f.vlan.permitidas) || "ninguna") : "") + ", nativa " + (f.vlan.nativa || 1)); }
    if (textoNoVacio(f.ip)) { extra.push(f.ip + "/" + f.prefijo); }
    if (f.nat) { extra.push("NAT"); }
    if (f.habilitada === false) { extra.push("deshabilitado"); }
    return f.id + (extra.length ? " (" + extra.join(", ") + ")" : "");
  }

  // Opciones de un campo de lista: [{texto, parche, elegida}], o null si el
  // campo se escribe. Las que dependen del equipo usan item.dispositivo.
  function opcionesCampo(topologia, item, campo) {
    if (CLASES_LISTA.indexOf(campo.clase) < 0) { return null; }
    var lista = [];
    function op(texto, parche) { lista.push({ texto: texto, parche: parche }); }
    function simple(valor, texto) { var p = {}; p[campo.clave] = valor; op(texto, p); }
    var dev = buscarDispositivo(topologia, item.dispositivo);
    var c = campo.clase;
    if (c === "dispositivo") {
      // Los equipos finales primero: son el origen habitual de una prueba.
      var equipos = (topologia.dispositivos || []).filter(function (d) { return pasaFiltroEquipo(d, campo.filtro); });
      equipos.filter(esHostEditor).concat(equipos.filter(function (d) { return !esHostEditor(d); })).forEach(function (d) {
        simple(d.id, d.nombre || d.id);
      });
    } else if (c === "interfaz") {
      if (campo.opcional) { simple(null, "Cualquier puerto"); }
      var deEntrada = campo.clave === "regla.entrada";
      ((dev && dev.interfaces) || []).forEach(function (f) {
        if (campo.filtro === "conIp" && !textoNoVacio(f.ip)) { return; }
        if (campo.filtro === "nat" && !f.nat) { return; }
        if (campo.filtro === "acceso" && (!esSwitchVlan(dev) || modoVlanDe(f) !== "acceso" || !tieneCable(topologia, dev.id, f.id))) { return; }
        if (campo.filtro === "troncal" && (!esSwitchVlan(dev) || modoVlanDe(f) !== "troncal")) { return; }
        if (deEntrada && f.enBridge && interfazBridge(dev)) { return; }
        simple(f.id, textoInterfaz(f));
      });
      if (deEntrada && interfazBridge(dev)) { simple("bridge", "bridge"); }
      if (deEntrada) { subinterfacesVirtuales(dev).forEach(function (f) { simple(f.id, textoInterfaz(f)); }); }
    } else if (c === "enlace") {
      (topologia.enlaces || []).forEach(function (e) {
        simple(e.id, prefijoNombreCable(e) +
          nombreDisp(topologia, e.a.dispositivo) + " (" + e.a.interfaz + ") — " +
          nombreDisp(topologia, e.b.dispositivo) + " (" + e.b.interfaz + ")");
      });
    } else if (c === "ruta") {
      ((dev && dev.rutas) || []).forEach(function (r) {
        if (!r) { return; }
        op(r.destino + "/" + r.prefijo + " por " + (r.siguienteSalto || "?"), { destino: r.destino, prefijo: r.prefijo });
      });
    } else if (c === "registro") {
      var regs = (dev && dev.servicios && dev.servicios.dns && dev.servicios.dns.registros) || [];
      regs.forEach(function (x) {
        op(x.nombre + " " + x.tipo + " " + x.valor, { nombre: x.nombre, tipoRegistro: x.tipo });
      });
    } else if (c === "servicio") {
      serviciosDe(dev).forEach(function (x) {
        op(x.protocolo.toUpperCase() + " " + x.puerto + (x.nombre ? " (" + x.nombre + ")" : ""), { protocolo: x.protocolo, puerto: x.puerto });
      });
    } else if (c === "redireccion") {
      ((dev && dev.redirecciones) || []).forEach(function (r) {
        if (!r) { return; }
        op(String(r.protocolo || "?").toUpperCase() + " " + r.puerto + " → " + r.ipInterna + ":" + r.puertoInterno, { protocolo: r.protocolo, puerto: r.puerto });
      });
    } else if (c === "esperado") {
      simple("exito", "Que funcione");
      simple("falla", "Que falle");
    } else if (c === "codigo") {
      simple(null, "Por cualquier causa");
      Object.keys(Motor.CATALOGO).sort().forEach(function (k) { simple(k, k + " — " + Motor.CATALOGO[k].titulo); });
    } else if (c === "protocolo") {
      simple("tcp", "TCP");
      simple("udp", "UDP");
    } else if (c === "protocoloRegla") {
      simple(null, "Cualquier protocolo");
      simple("icmp", "ICMP (ping)");
      simple("tcp", "TCP");
      simple("udp", "UDP");
    } else if (c === "tipoRegistro") {
      TIPOS_REGISTRO.forEach(function (t) { simple(t, t); });
    } else if (c === "accion") {
      simple("bloquear", "Bloquear");
      simple("permitir", "Permitir");
    }
    lista.forEach(function (o) {
      o.elegida = Object.keys(o.parche).every(function (k) {
        var actual = leerCampo(item, k);
        // Sin valor, un campo con valor por defecto vale eso (resolver: A).
        if ((actual === undefined || actual === null || actual === "") && campo.porDefecto !== undefined && k === campo.clave) {
          actual = campo.porDefecto;
        }
        var nuevo = o.parche[k];
        if (nuevo === null) { return actual === undefined || actual === null || actual === ""; }
        // Una falla de registro sin tipo borra el nombre con todos sus tipos.
        if (c === "registro" && k === "tipoRegistro" && (actual === undefined || actual === null)) { return true; }
        return String(actual) === String(nuevo);
      });
    });
    return lista;
  }

  // Valor de un campo que se escribe: {valor} o {error}.
  function normalizarCampo(campo, texto) {
    var t = String(texto === undefined || texto === null ? "" : texto).trim();
    if (t === "") {
      return campo.opcional ? { valor: null } : { error: "Falta: " + minusculaInicial(campo.etiqueta) + "." };
    }
    var c = campo.clase;
    if (c === "prefijo") {
      var p = Number(t.replace(/^\//, ""));
      return esEnteroPrefijo(p) ? { valor: p } : { error: "El prefijo va de 0 a 32." };
    }
    if (c === "ip" || c === "ipOpcional") {
      return Red.esIpValida(t) ? { valor: t } : { error: "«" + t + "» no es una IP (cuatro números de 0 a 255 separados por puntos)." };
    }
    if (c === "cidr") {
      var b = parsearBloque(t);
      return b ? { valor: t } : { error: "Escribí la red como red/prefijo, por ejemplo 10.45.7.0/26 (0.0.0.0/0 es cualquiera)." };
    }
    if (c === "puerto") {
      var n = Number(t);
      return Math.floor(n) === n && n >= 1 && n <= 65535 ? { valor: n } : { error: "El puerto va de 1 a 65535." };
    }
    if (c === "vlan") {
      var vl = Number(t);
      return esVlanValida(vl) ? { valor: vl } : { error: "La VLAN va de 1 a 4094." };
    }
    if (c === "numero") {
      var k = Number(t);
      return Math.floor(k) === k && k >= 0 ? { valor: k } : { error: "Escribí un número entero, 0 o más." };
    }
    if (c === "nombre") {
      return esNombreDominio(t) ? { valor: t.toLowerCase() } : { error: "«" + t + "» no es un nombre de dominio (por ejemplo www.oficina.local)." };
    }
    return { valor: t };
  }

  // Completa los campos de lista vacíos o que ya no existen con la primera
  // opción; se usa al crear un ítem y al cambiar el equipo.
  function completarItem(topologia, item, catalogo) {
    var t = tipoDe(catalogo, item.tipo);
    if (!t) { return item; }
    t.campos.forEach(function (campo) {
      var ops = opcionesCampo(topologia, item, campo);
      if (!ops || !ops.length) { return; }
      if (ops.some(function (o) { return o.elegida; })) { return; }
      if (campo.opcional) { return; }
      aplicarParche(item, ops[0].parche);
    });
    return item;
  }

  var DEFECTOS = {
    "mascara-incorrecta": { prefijo: 30 },
    "regla-agregada": { regla: { accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0" } },
    ping: { esperado: "exito" },
    conectar: { protocolo: "tcp", puerto: 80, esperado: "exito" },
    resolver: { tipoRegistro: "A", esperado: "exito" }
  };

  function nuevaFalla(topologia, tipo) {
    return completarItem(topologia, aplicarParche({ tipo: tipo }, clonar(DEFECTOS[tipo] || {})), TIPOS_FALLA);
  }

  function nuevoObjetivo(topologia, tipo) {
    return completarItem(topologia, aplicarParche({ tipo: tipo }, clonar(DEFECTOS[tipo] || {})), TIPOS_OBJETIVO);
  }

  // Un renglón para la lista del editor.
  function textoFalla(topologia, f) {
    var t = tipoDe(TIPOS_FALLA, f && f.tipo);
    if (!t) { return "Falla de tipo desconocido (" + (f && f.tipo) + ")"; }
    var quien = f.dispositivo ? nombreDisp(topologia, f.dispositivo) : "";
    var e;
    var detalle = {
      "mascara-incorrecta": quien + " " + (f.interfaz || "?") + " queda en /" + f.prefijo,
      "interfaz-deshabilitada": quien + " " + (f.interfaz || "?"),
      "ruta-faltante": quien + " pierde la ruta a " + f.destino + "/" + f.prefijo,
      "ip-duplicada": quien + " toma la IP de " + nombreDisp(topologia, f.copiarDe),
      "gateway-incorrecto": quien + " con puerta de enlace " + (f.gateway || "?"),
      "enlace-caido": (e = buscarEnlace(topologia, f.enlace))
        ? prefijoNombreCable(e) + nombreDisp(topologia, e.a.dispositivo) + " — " + nombreDisp(topologia, e.b.dispositivo) : String(f.enlace),
      "nat-faltante": quien + " " + (f.interfaz || "?"),
      "redireccion-faltante": quien + ": " + String(f.protocolo || "?").toUpperCase() + " " + f.puerto,
      "dns-incorrecto": quien + " con DNS " + (f.dns || "ninguno"),
      "registro-dns-borrado": quien + ": " + f.nombre + (f.tipoRegistro ? " " + f.tipoRegistro : ""),
      "servicio-detenido": quien + ": " + String(f.protocolo || "?").toUpperCase() + " " + f.puerto,
      "vlan-cambiada": quien + " " + (f.interfaz || "?") + " pasa a la VLAN " + (f.vlan || "?"),
      "vlan-no-permitida": quien + " " + (f.interfaz || "?") + " deja de permitir la VLAN " + (f.vlan || "?"),
      "vlan-nativa-distinta": quien + " " + (f.interfaz || "?") + " con la VLAN nativa " + (f.nativa || "?"),
      "regla-agregada": quien + ": " + (f.regla ? (f.regla.accion === "permitir" ? "permitir " : "bloquear ") +
        (f.regla.protocolo ? String(f.regla.protocolo).toUpperCase() + (f.regla.puerto ? " " + f.regla.puerto : "") + " " : "") +
        f.regla.origen + " → " + f.regla.destino : "?")
    }[f.tipo];
    return t.nombre + " · " + detalle;
  }

  function textoObjetivo(topologia, o) {
    if (!o) { return "?"; }
    var desde = nombreDisp(topologia, o.origen);
    var hacia = o.destino || "?";
    var que = o.tipo === "conectar" ? desde + " → " + hacia + " " + String(o.protocolo || "tcp").toUpperCase() + " " + (o.puerto || "?")
      : (o.tipo === "resolver" ? desde + " resuelve " + (o.nombre || "?") + (o.valor ? " (" + o.valor + ")" : "")
        : desde + " → " + hacia);
    var espera = o.esperado === "falla" ? "que falle" + (o.codigo ? " (" + o.codigo + ")" : "") : "que funcione";
    var t = tipoDe(TIPOS_OBJETIVO, o.tipo);
    return (t ? t.nombre : "Objetivo") + " · " + que + " · " + espera;
  }

  // IP de la red para sugerir destinos: [{valor, texto}].
  function sugerenciasDestino(topologia) {
    var lista = [];
    (topologia.dispositivos || []).forEach(function (d) {
      interfacesConIp(d).forEach(function (f) {
        if (textoNoVacio(f.ip)) { lista.push({ valor: f.ip, texto: (d.nombre || d.id) + " " + f.id }); }
      });
      var regs = (d.servicios && d.servicios.dns && d.servicios.dns.registros) || [];
      regs.forEach(function (x) {
        if (x.tipo === "A" || x.tipo === "CNAME") { lista.push({ valor: x.nombre, texto: "nombre en " + (d.nombre || d.id) }); }
      });
    });
    return lista;
  }

  // Problemas de un ítem contra la red: lo que falta y lo que no existe.
  function problemasItem(topologia, item, catalogo, queEs) {
    var t = tipoDe(catalogo, item && item.tipo);
    if (!t) { return ["Tipo de " + queEs + " desconocido: «" + (item && item.tipo) + "»."]; }
    var problemas = [];
    var sinEquipo = false;
    t.campos.forEach(function (campo) {
      if (campo.soloSi && leerCampo(item, campo.soloSi.clave) !== campo.soloSi.valor) { return; }
      // Sin el equipo, sus puertos, rutas o registros no se pueden revisar.
      if (sinEquipo && ["interfaz", "ruta", "registro", "servicio", "redireccion"].indexOf(campo.clase) >= 0) { return; }
      var ops = opcionesCampo(topologia, item, campo);
      if (ops) {
        var claves = CLAVES_PARCHE[campo.clase] || [campo.clave];
        var vacio = claves.every(function (k) { var v = leerCampo(item, k); return v === undefined || v === null || v === ""; });
        if (vacio) {
          if (campo.opcional || campo.porDefecto !== undefined) { return; }
          problemas.push(ops.length ? "Falta: " + minusculaInicial(campo.etiqueta) + "."
            : minusculaInicial(campo.etiqueta).replace(/^./, function (x) { return x.toUpperCase(); }) + ": no hay ninguno para elegir" +
              (item.dispositivo ? " en " + nombreDisp(topologia, item.dispositivo) : "") + ".");
          return;
        }
        if (ops.some(function (o) { return o.elegida; })) { return; }
        problemas.push(problemaReferencia(topologia, item, campo));
        if (campo.clave === "dispositivo") { sinEquipo = true; }
        return;
      }
      var n = normalizarCampo(campo, leerCampo(item, campo.clave));
      if (n.error) { problemas.push(n.error); }
    });
    return problemas;
  }

  function problemaReferencia(topologia, item, campo) {
    var c = campo.clase;
    var valor = leerCampo(item, campo.clave);
    var quien = nombreDisp(topologia, item.dispositivo);
    if (c === "dispositivo") {
      var d = buscarDispositivo(topologia, valor);
      if (!d) { return "El equipo «" + valor + "» no está en la red."; }
      var que = { router: "un router", host: "una PC, un servidor u otro equipo final", conIp: "un equipo con IP",
        dns: "un servidor DNS", servicios: "un servidor con servicios", redireccion: "un router con redirecciones de puertos",
        switchVlan: "un switch con VLAN (no un hub ni una OLT)" }[campo.filtro] || "un equipo válido";
      return (d.nombre || d.id) + " no es " + que + ".";
    }
    if (c === "interfaz") {
      var dev = buscarDispositivo(topologia, item.dispositivo);
      var f = dev && (buscarInterfaz(dev, valor) || (campo.clave === "regla.entrada" ? (valor === "bridge" ? interfazBridge(dev) : subinterfazVirtual(dev, valor)) : null));
      if (!f) { return "El puerto " + valor + " no existe en " + quien + "."; }
      if (campo.filtro === "nat") { return "El puerto " + valor + " de " + quien + " no tiene NAT: la falla no cambiaría nada."; }
      if (campo.filtro === "conIp") { return "El puerto " + valor + " de " + quien + " no tiene IP."; }
      if (campo.filtro === "acceso" && modoVlanDe(f) !== "acceso") { return "El puerto " + valor + " de " + quien + " no es de acceso, es troncal: la falla no cambiaría nada."; }
      if (campo.filtro === "troncal" && modoVlanDe(f) !== "troncal") { return "El puerto " + valor + " de " + quien + " no es troncal, es de acceso: la falla no cambiaría nada."; }
    }
    if (c === "enlace") { return "El cable «" + valor + "» no está en la red."; }
    if (c === "ruta") { return quien + " no tiene la ruta a " + item.destino + "/" + item.prefijo + ": la falla no cambiaría nada."; }
    if (c === "registro") { return quien + " no tiene el registro " + item.nombre + (item.tipoRegistro ? " " + item.tipoRegistro : "") + "."; }
    if (c === "servicio") { return quien + " no escucha en " + String(item.protocolo).toUpperCase() + " " + item.puerto + ": la falla no cambiaría nada."; }
    if (c === "redireccion") { return quien + " no redirige " + String(item.protocolo).toUpperCase() + " " + item.puerto + ": la falla no cambiaría nada."; }
    return campo.etiqueta + ": «" + valor + "» no es una opción válida.";
  }

  function bloqueDe(escenario) {
    return escenario ? (escenario.bloqueBase || escenario.bloque || escenario.base || escenario.redBase || escenario.cidr || null) : null;
  }

  function revisarEscenario(topologia) {
    var esc = (topologia && topologia.escenario) || {};
    var informe = { fallas: [], objetivos: [], sectores: [], bloque: null };
    // Un campo en null equivale a no tenerlo: «sin DNS» es lo mismo.
    function sinNulos(clave, valor) { return valor === null ? undefined : valor; }
    var redValida = validarTopologia(topologia).ok;
    (esc.fallas || []).forEach(function (f) {
      var p = problemasItem(topologia, f, TIPOS_FALLA, "falla");
      if (!p.length) {
        var sola = clonar(topologia);
        sola.escenario = { fallas: [f] };
        var antes = clonar(topologia);
        antes.escenario = sola.escenario;
        var aplicada = aplicarFallas(sola);
        // Una falla bien armada que no cambia nada (el puerto ya estaba
        // deshabilitado, el gateway ya era ése) no le plantea nada al alumno.
        if (JSON.stringify(aplicada, sinNulos) === JSON.stringify(antes, sinNulos)) {
          p.push("La falla no cambiaría nada en la red.");
        } else if (redValida) {
          // Y una que deja la red inválida da un archivo del alumno que no
          // se puede importar (por ejemplo, una regla ICMP con puerto).
          validarTopologia(aplicada).errores.forEach(function (e) {
            p.push("Con esta falla el archivo del alumno no se podría abrir: " + e.mensaje);
          });
        }
      }
      informe.fallas.push(p);
    });
    (esc.objetivos || []).forEach(function (o) {
      informe.objetivos.push(problemasItem(topologia, o, TIPOS_OBJETIVO, "objetivo"));
    });
    var sectores = normalizarSectores(esc);
    sectores.forEach(function (s, i) {
      var p = [];
      if (!textoNoVacio(s.sector || s.nombre)) { p.push("Falta el nombre del sector."); }
      if (!(hostsPedidos(s) > 0)) { p.push("Faltan los hosts que necesita " + nombreSector(s, i) + "."); }
      var miembros = equiposSector(s);
      if (!miembros.length) { p.push(nombreSector(s, i) + " no tiene equipos ni puertos."); }
      miembros.forEach(function (m) {
        var r = resolverEntrada(topologia, m);
        if (r.error) { p.push(r.error); }
      });
      informe.sectores.push(p);
    });
    var bloque = bloqueDe(esc);
    if (sectores.length && !bloque) { informe.bloque = "Falta el bloque a repartir (por ejemplo 10.45.7.0/24)."; }
    else if (bloque && !parsearBloque(bloque)) { informe.bloque = "El bloque «" + bloque + "» no es red/prefijo."; }
    return informe;
  }

  // La red sana (la solución) contra la del alumno (con las fallas).
  function compararLaboratorio(topologia) {
    var esc = (topologia && topologia.escenario) || {};
    var objetivos = esc.objetivos || [];
    var fallas = esc.fallas || [];
    // Cada objetivo por separado: uno mal cargado no arrastra a los demás.
    function verificar(topo) {
      var estado = null;
      try { estado = Motor.crearEstado(topo); } catch (e) { estado = null; }
      return objetivos.map(function (o) {
        try { if (estado) { return verificarObjetivos(estado, [o])[0]; } } catch (e) { /* abajo */ }
        return { objetivo: o, cumple: false, codigo: null, sinProbar: true, titulo: "No se pudo probar este objetivo" };
      });
    }
    var sana = verificar(topologia);
    var alumno = verificar(aplicarFallas(topologia));
    var porFalla = fallas.map(function (f) {
      var t = clonar(topologia);
      t.escenario = { fallas: [f], objetivos: objetivos };
      var r = verificar(aplicarFallas(t));
      var rotos = [];
      r.forEach(function (x, i) { if (sana[i].cumple && !x.cumple) { rotos.push(i); } });
      return rotos;
    });
    var advertencias = [];
    if (fallas.length && !objetivos.length) {
      advertencias.push("Hay fallas pero ningún objetivo: el alumno no tiene cómo saber qué tiene que andar.");
    }
    sana.forEach(function (x, i) {
      if (!x.cumple) { advertencias.push("El objetivo " + (i + 1) + " no se cumple en la red sana: revisá la solución o el objetivo."); }
    });
    if (fallas.length && objetivos.length && alumno.every(function (x) { return x.cumple; })) {
      advertencias.push("Con las fallas aplicadas se cumplen todos los objetivos: el alumno no tiene nada que arreglar.");
    }
    if (objetivos.length) {
      porFalla.forEach(function (rotos, k) {
        if (!rotos.length) { advertencias.push("La falla " + (k + 1) + " no rompe ningún objetivo: el alumno no la va a notar."); }
      });
    }
    var desafio = null;
    if (normalizarSectores(esc).length) {
      try {
        desafio = verificarDesafio(topologia, esc);
        if (desafio.resumen.errores) {
          advertencias.push("El diseño VLSM de la red sana tiene " + desafio.resumen.errores +
            (desafio.resumen.errores === 1 ? " error" : " errores") + ": la solución no cumple el desafío.");
        }
      } catch (e) { advertencias.push("No se pudo verificar el desafío: " + e.message); }
    }
    return {
      objetivos: objetivos.map(function (o, i) { return { objetivo: o, sana: sana[i], alumno: alumno[i] }; }),
      porFalla: porFalla,
      advertencias: advertencias,
      desafio: desafio
    };
  }

  // En un desafío el alumno direcciona la red: se borra lo que puso el docente.
  function vaciarDireccionamiento(topologia) {
    (topologia.dispositivos || []).forEach(function (d) {
      if (d.tipo === "internet") { return; }
      (d.interfaces || []).forEach(function (f) { f.ip = null; f.prefijo = 24; });
      d.gateway = null;
      d.dns = null;
      d.rutas = [];
      d.dhcp = null;
      if (Array.isArray(d.redirecciones)) { d.redirecciones = []; }
      if (d.bridge && typeof d.bridge === "object") { d.bridge.ip = null; d.bridge.prefijo = 24; }
    });
    return topologia;
  }

  /* ---------------- Constructores de ejemplos ----------------
   * Se arman con ayudantes para garantizar el juego exacto de interfaces
   * de la tabla del §4 del BASE. Las coordenadas dejan cerca sólo el par
   * inalámbrico (alcance 250); el resto es disposición de aula. */

  function interfaz(id, medio, ip, prefijo, habilitada) {
    return {
      id: id,
      nombre: id,
      medio: medio,
      habilitada: habilitada,
      modo: "estatico",
      ip: ip,
      prefijo: prefijo
    };
  }

  function armarPc(id, nombre, x, y, ipEth, prefEth, gateway) {
    return {
      id: id,
      tipo: "pc",
      nombre: nombre,
      x: x,
      y: y,
      encendido: true,
      interfaces: [
        interfaz("eth0", "ethernet", ipEth, prefEth, ipEth !== null),
        interfaz("wlan0", "wireless", null, 24, false)
      ],
      gateway: gateway,
      dns: "8.8.8.8",
      rutas: [],
      dhcp: null
    };
  }

  function armarPcWifi(id, nombre, x, y, ipWifi, prefWifi, gateway) {
    return {
      id: id,
      tipo: "pc",
      nombre: nombre,
      x: x,
      y: y,
      encendido: true,
      interfaces: [
        interfaz("eth0", "ethernet", null, 24, false),
        interfaz("wlan0", "wireless", ipWifi, prefWifi, true)
      ],
      gateway: gateway,
      dns: "8.8.8.8",
      rutas: [],
      dhcp: null
    };
  }

  function armarCamara(id, nombre, x, y, ip, prefijo, gateway) {
    return {
      id: id,
      tipo: "camara",
      nombre: nombre,
      x: x,
      y: y,
      encendido: true,
      interfaces: [
        interfaz("eth0", "ethernet", ip, prefijo, true),
        interfaz("wlan0", "wireless", null, 24, false)
      ],
      gateway: gateway,
      dns: "8.8.8.8",
      rutas: [],
      dhcp: null
    };
  }

  function armarIot(id, nombre, x, y, ip, prefijo, gateway) {
    return {
      id: id,
      tipo: "iot",
      nombre: nombre,
      x: x,
      y: y,
      encendido: true,
      interfaces: [
        interfaz("wlan0", "wireless", ip, prefijo, true)
      ],
      gateway: gateway,
      dns: "8.8.8.8",
      rutas: [],
      dhcp: null
    };
  }

  function armarSwitch(id, nombre, x, y) {
    var lista = [];
    for (var i = 1; i <= 8; i++) {
      lista.push(interfaz("fa0/" + i, "ethernet", null, 24, true));
    }
    lista.push(interfaz("fib0", "fibra", null, 24, true));
    return {
      id: id,
      tipo: "switch-l2",
      nombre: nombre,
      x: x,
      y: y,
      encendido: true,
      interfaces: lista,
      gateway: null,
      dns: null,
      rutas: [],
      dhcp: null
    };
  }

  function armarRouter(id, nombre, x, y, g00, p00, g01, p01, fib, pFib, gateway, rutas) {
    return {
      id: id,
      tipo: "router",
      nombre: nombre,
      x: x,
      y: y,
      encendido: true,
      interfaces: [
        interfaz("g0/0", "ethernet", g00, p00, g00 !== null),
        interfaz("g0/1", "ethernet", g01, p01, g01 !== null),
        interfaz("fib0", "fibra", fib, pFib, fib !== null),
        interfaz("wlan0", "wireless", null, 24, false)
      ],
      gateway: gateway,
      dns: null,
      rutas: rutas || [],
      dhcp: null
    };
  }

  function armarAp(id, nombre, x, y) {
    var celda = interfaz("wlan0", "wireless", null, 24, true);
    celda.modoRadio = "ap";
    return {
      id: id,
      tipo: "ap",
      nombre: nombre,
      x: x,
      y: y,
      encendido: true,
      interfaces: [
        celda,
        interfaz("eth0", "ethernet", null, 24, true)
      ],
      gateway: null,
      dns: null,
      rutas: [],
      dhcp: null
    };
  }

  function armarEnlace(id, aDev, aIf, bDev, bIf, tipo, extra) {
    extra = extra || {};
    var enlace = {
      id: id,
      a: { dispositivo: aDev, interfaz: aIf },
      b: { dispositivo: bDev, interfaz: bIf },
      tipo: tipo,
      estado: "up",
      velocidadMbps: extra.velocidadMbps !== undefined
        ? extra.velocidadMbps
        : (tipo === "fibra" ? 1000 : 100),
      retardoMs: extra.retardoMs !== undefined ? extra.retardoMs : 1
    };
    if (extra.distanciaKm !== undefined) { enlace.distanciaKm = extra.distanciaKm; }
    return enlace;
  }

  function topologiaBasica() {
    return {
      version: 1,
      nombre: "Básica: dos PC y un switch",
      dispositivos: [
        armarPc("pc1", "PC-1", 120, 200, "192.168.1.10", 24, null),
        armarPc("pc2", "PC-2", 120, 340, "192.168.1.20", 24, null),
        armarSwitch("sw1", "SW1", 340, 270)
      ],
      enlaces: [
        armarEnlace("l1", "pc1", "eth0", "sw1", "fa0/1", "ethernet"),
        armarEnlace("l2", "pc2", "eth0", "sw1", "fa0/2", "ethernet")
      ],
      escenario: null
    };
  }

  // Dos switches unidos por dos cables: un bucle de capa 2 (sin STP). El simulador usa un cable y deja el otro de respaldo.
  // Velocidad del enlace (SRE-1776): limita el switch, dos PC directas llegan a 1000 y un hub anda a la del
  // más lento.
  function topologiaVelocidad() {
    var sw1 = armarSwitch("sw1", "SW1", 300, 250);
    buscarInterfaz(sw1, "fib0").maxMbps = 10000;
    var sw2 = armarSwitch("sw2", "SW2", 300, 600);
    ["fa0/1", "fa0/2"].forEach(function (p) { buscarInterfaz(sw2, p).maxMbps = 1000; });
    buscarInterfaz(sw2, "fib0").maxMbps = 10000;
    var ap = armarAp("ap1", "AP-1", 440, 760);
    buscarInterfaz(ap, "wlan0").maxMbps = 867;
    var pc8 = armarPcWifi("pc8", "PC-8", 600, 760, "192.168.1.18", 24, null);
    buscarInterfaz(pc8, "wlan0").maxMbps = 300;
    var hub = armarSwitch("h1", "HUB-1", 620, 250);
    hub.modelo = "hub";
    hub.interfaces = hub.interfaces.filter(function (f) { return f.medio === "ethernet"; });
    var lenta = armarPc("pc6", "PC-6", 720, 430, "192.168.1.16", 24, null);
    lenta.interfaces[0].velocidadMbps = 10;
    return {
      version: 1,
      nombre: "Velocidad del enlace",
      dispositivos: [
        sw1,
        armarPc("pc1", "PC-1", 140, 80, "192.168.1.11", 24, null),
        armarPc("pc2", "PC-2", 420, 80, "192.168.1.12", 24, null),
        hub,
        armarPc("pc5", "PC-5", 520, 430, "192.168.1.15", 24, null),
        lenta,
        armarPc("pc3", "PC-3", 60, 430, "192.168.2.13", 24, null),
        armarPc("pc4", "PC-4", 200, 430, "192.168.2.14", 24, null),
        sw2,
        armarPc("pc7", "PC-7", 160, 760, "192.168.1.17", 24, null),
        ap,
        pc8
      ],
      enlaces: [
        armarEnlace("l1", "pc1", "eth0", "sw1", "fa0/1", "ethernet"),
        armarEnlace("l2", "pc2", "eth0", "sw1", "fa0/2", "ethernet"),
        armarEnlace("l3", "h1", "fa0/8", "sw1", "fa0/8", "ethernet"),
        armarEnlace("l4", "pc5", "eth0", "h1", "fa0/1", "ethernet"),
        armarEnlace("l5", "pc6", "eth0", "h1", "fa0/2", "ethernet"),
        armarEnlace("l6", "pc3", "eth0", "pc4", "eth0", "ethernet"),
        armarEnlace("l7", "sw1", "fib0", "sw2", "fib0", "fibra"),
        armarEnlace("l8", "pc7", "eth0", "sw2", "fa0/1", "ethernet"),
        armarEnlace("l9", "ap1", "eth0", "sw2", "fa0/2", "ethernet"),
        armarEnlace("l10", "ap1", "wlan0", "pc8", "wlan0", "wireless", { retardoMs: 3 })
      ],
      escenario: null
    };
  }

  function topologiaDosCables() {
    return {
      version: 1,
      nombre: "Dos cables entre dos switches",
      dispositivos: [
        armarPc("pc1", "PC-1", 120, 200, "192.168.1.10", 24, null),
        armarSwitch("sw1", "SW1", 340, 200),
        armarSwitch("sw2", "SW2", 620, 200),
        armarPc("pc2", "PC-2", 840, 200, "192.168.1.20", 24, null)
      ],
      enlaces: [
        armarEnlace("a1", "pc1", "eth0", "sw1", "fa0/1", "ethernet"),
        // Un cable por las bocas de arriba y otro por las de abajo, para que no queden uno encima del otro.
        armarEnlace("c1", "sw1", "fa0/5", "sw2", "fa0/1", "ethernet"),
        armarEnlace("c2", "sw1", "fa0/7", "sw2", "fa0/7", "ethernet"),
        armarEnlace("a2", "pc2", "eth0", "sw2", "fa0/5", "ethernet")
      ],
      escenario: null
    };
  }

  function topologiaDosSubredes() {
    return {
      version: 1,
      nombre: "Dos subredes y un router",
      dispositivos: [
        armarPc("pc1", "PC-1", 100, 140, "192.168.1.10", 25, "192.168.1.1"),
        armarPc("pc2", "PC-2", 100, 280, "192.168.1.20", 25, "192.168.1.1"),
        armarSwitch("sw1", "SW1", 280, 210),
        armarRouter("r1", "R1", 470, 210, "192.168.1.1", 25, "192.168.1.129", 25, null, 24, null, []),
        armarSwitch("sw2", "SW2", 660, 210),
        armarPc("pc3", "PC-3", 840, 140, "192.168.1.140", 25, "192.168.1.129"),
        armarPc("pc4", "PC-4", 840, 280, "192.168.1.150", 25, "192.168.1.129")
      ],
      enlaces: [
        armarEnlace("l1", "pc1", "eth0", "sw1", "fa0/1", "ethernet"),
        armarEnlace("l2", "pc2", "eth0", "sw1", "fa0/2", "ethernet"),
        armarEnlace("l3", "r1", "g0/0", "sw1", "fa0/3", "ethernet"),
        armarEnlace("l4", "r1", "g0/1", "sw2", "fa0/1", "ethernet"),
        armarEnlace("l5", "pc3", "eth0", "sw2", "fa0/2", "ethernet"),
        armarEnlace("l6", "pc4", "eth0", "sw2", "fa0/3", "ethernet")
      ],
      escenario: null
    };
  }

  function topologiaComplejo() {
    // Coordenadas por franjas: Wi-Fi arriba (y 80), routers y fibra (y 250),
    // Administración y cámaras en el medio (y 430), AP y servidor abajo
    // (y 610). En una misma franja nadie queda a menos de 180 px.
    // Router inalámbrico: r1 sostiene la celda Wi-Fi de huéspedes (10.45.7.0/26).
    var r1 = armarRouter("r1", "R1", 290, 250, "10.45.7.65", 27, "10.45.7.97", 28, "10.45.7.129", 30, null,
      [{ destino: "10.45.7.120", prefijo: 29, siguienteSalto: "10.45.7.130" }]);
    r1.interfaces[3].modoRadio = "ap";
    r1.interfaces[3].habilitada = true;
    r1.interfaces[3].ip = "10.45.7.1";
    r1.interfaces[3].prefijo = 26;
    var pcWifi = armarPcWifi("pc-wifi", "PC-Huéspedes", 170, 80, "10.45.7.10", 26, "10.45.7.1");
    pcWifi.interfaces[1].modoRadio = "cliente";
    var iot1 = armarIot("iot1", "IOT-Huéspedes", 410, 80, "10.45.7.20", 26, "10.45.7.1");
    iot1.interfaces[0].modoRadio = "cliente";
    // Punto de acceso: extiende al aire la subred de Administración (/27),
    // no crea una subred nueva.
    var apAdmin = armarAp("ap-admin", "AP-Admin", 230, 610);
    var wifiMovil = interfaz("wlan0", "wireless", "10.45.7.67", 27, true);
    wifiMovil.modoRadio = "cliente";
    var pcMovil = {
      id: "pc-movil",
      tipo: "pc",
      nombre: "Notebook-Admin",
      x: 50,
      y: 610,
      encendido: true,
      interfaces: [
        interfaz("eth0", "ethernet", null, 24, false),
        wifiMovil
      ],
      gateway: "10.45.7.65",
      dns: "8.8.8.8",
      rutas: [],
      dhcp: null
    };
    var r2 = armarRouter("r2", "R2", 800, 250, "10.45.7.121", 29, null, 24, "10.45.7.130", 30, null,
      [
        { destino: "10.45.7.0", prefijo: 26, siguienteSalto: "10.45.7.129" },
        { destino: "10.45.7.64", prefijo: 27, siguienteSalto: "10.45.7.129" },
        { destino: "10.45.7.96", prefijo: 28, siguienteSalto: "10.45.7.129" }
      ]);
    var lWifiPc = armarEnlace("l-wifi-pc", "r1", "wlan0", "pc-wifi", "wlan0", "wireless",
      { velocidadMbps: 54, retardoMs: 3 });
    var lWifiIot = armarEnlace("l-wifi-iot", "r1", "wlan0", "iot1", "wlan0", "wireless",
      { velocidadMbps: 54, retardoMs: 3 });
    var lApNb = armarEnlace("l-ap-nb", "ap-admin", "wlan0", "pc-movil", "wlan0", "wireless",
      { velocidadMbps: 54, retardoMs: 3 });
    return {
      version: 1,
      nombre: "Complejo turístico con cinco sectores",
      dispositivos: [
        pcWifi,
        iot1,
        armarPc("pc-admin", "PC-Admin", 50, 430, "10.45.7.66", 27, "10.45.7.65"),
        armarSwitch("sw-admin", "SW-Admin", 230, 430),
        // Los routers no llevan gateway: cada uno reenvía por su propia tabla
        // de rutas, y así una ruta faltante se nota (D11 o D12).
        r1,
        armarCamara("cam1", "CAM-Entrada", 620, 430, "10.45.7.100", 28, "10.45.7.97"),
        armarSwitch("sw-cam", "SW-Cámaras", 430, 430),
        r2,
        armarSwitch("sw-srv", "SW-Servidores", 800, 430),
        armarPc("srv1", "Servidor", 800, 610, "10.45.7.122", 29, "10.45.7.121"),
        apAdmin,
        pcMovil
      ],
      enlaces: [
        lWifiPc,
        lWifiIot,
        armarEnlace("l-admin-pc", "pc-admin", "eth0", "sw-admin", "fa0/1", "ethernet"),
        armarEnlace("l-admin-r1", "r1", "g0/0", "sw-admin", "fa0/2", "ethernet"),
        armarEnlace("l-cam-pc", "cam1", "eth0", "sw-cam", "fa0/1", "ethernet"),
        armarEnlace("l-cam-r1", "r1", "g0/1", "sw-cam", "fa0/2", "ethernet"),
        armarEnlace("l-srv-pc", "srv1", "eth0", "sw-srv", "fa0/1", "ethernet"),
        armarEnlace("l-srv-r2", "r2", "g0/0", "sw-srv", "fa0/2", "ethernet"),
        armarEnlace("l-r1-r2", "r1", "fib0", "r2", "fib0", "fibra"),
        armarEnlace("l-ap-sw", "ap-admin", "eth0", "sw-admin", "fa0/3", "ethernet"),
        lApNb
      ],
      escenario: null
    };
  }

  function topologiaComplejoRoto() {
    var base = topologiaComplejo();
    base.nombre = "Complejo turístico roto (plantilla docente)";
    base.escenario = {
      modo: "docente",
      fallas: [
        { tipo: "gateway-incorrecto", dispositivo: "pc-admin", gateway: "10.45.7.200" },
        { tipo: "ruta-faltante", dispositivo: "r1", destino: "10.45.7.120", prefijo: 29 },
        { tipo: "enlace-caido", enlace: "l-srv-r2" }
      ],
      objetivos: [
        { tipo: "ping", origen: "pc-admin", destino: "10.45.7.122", esperado: "exito" },
        // Antes esperaba "falla" porque el gateway 10.45.7.1 no existía; con
        // la celda en r1 el camino anda y el laboratorio roto lo rompe igual
        // (falta la ruta en r1), así que el objetivo es que ande al reparar.
        { tipo: "ping", origen: "iot1", destino: "10.45.7.122", esperado: "exito" }
      ]
    };
    return base;
  }

  // El complejo sin direccionar: el alumno configura IP, máscaras, gateways
  // y rutas, y el modo desafío verifica su diseño VLSM.
  function topologiaDesafioComplejo() {
    var base = topologiaComplejo();
    base.nombre = "Desafío VLSM — Complejo turístico";
    base.dispositivos.forEach(function (d) {
      d.gateway = null;
      d.rutas = [];
      d.dhcp = null;
      d.interfaces.forEach(function (f) {
        f.ip = null;
        f.prefijo = 24;
      });
    });
    base.escenario = {
      modo: "desafio",
      bloqueBase: "10.45.7.0/24",
      requerimientos: [
        { sector: "Wi-Fi de huéspedes", hosts: 60, dispositivos: ["pc-wifi", "iot1", "r1:wlan0"] },
        { sector: "Administración", hosts: 25, dispositivos: ["pc-admin", "r1:g0/0"] },
        { sector: "Cámaras (CCTV)", hosts: 12, dispositivos: ["cam1", "r1:g0/1"] },
        { sector: "Servidores", hosts: 3, dispositivos: ["srv1", "r2:g0/0"] },
        { sector: "Enlace R1 — R2", hosts: 2, dispositivos: ["r1:fib0", "r2:fib0"] }
      ]
    };
    return base;
  }

  function topologiaRouter8() {
    var ifs = ["ether1", "ether2", "ether3", "ether4", "ether5", "ether6", "ether7", "ether8"].map(function (id) {
      return interfaz(id, "ethernet", null, 24, true);
    });
    ifs.push(interfaz("sfp1", "fibra", null, 24, true));
    var wlan = interfaz("wlan1", "wireless", null, 24, false);
    wlan.modoRadio = "ap";
    ifs.push(wlan);
    ifs[1].ip = "192.168.10.1";
    ifs[2].ip = "192.168.20.1";
    ifs[3].ip = "192.168.30.1";
    var router = {
      id: "r1", tipo: "router", modelo: "8-puertos", nombre: "R-Oficina",
      x: 400, y: 120, encendido: true, interfaces: ifs,
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    return {
      version: 1,
      nombre: "Router de 8 puertos",
      dispositivos: [
        router,
        armarPc("pc-adm", "PC-Administración", 130, 330, "192.168.10.10", 24, "192.168.10.1"),
        armarPc("pc-ven", "PC-Ventas", 330, 330, "192.168.20.10", 24, "192.168.20.1"),
        armarSwitch("sw-aula", "SW-Aula", 590, 330),
        armarPc("pc-a1", "PC-Aula1", 500, 510, "192.168.30.11", 24, "192.168.30.1"),
        armarPc("pc-a2", "PC-Aula2", 700, 510, "192.168.30.12", 24, "192.168.30.1")
      ],
      enlaces: [
        armarEnlace("l-adm", "r1", "ether2", "pc-adm", "eth0", "ethernet"),
        armarEnlace("l-ven", "r1", "ether3", "pc-ven", "eth0", "ethernet"),
        armarEnlace("l-aula", "r1", "ether4", "sw-aula", "fa0/1", "ethernet"),
        armarEnlace("l-a1", "pc-a1", "eth0", "sw-aula", "fa0/2", "ethernet"),
        armarEnlace("l-a2", "pc-a2", "eth0", "sw-aula", "fa0/3", "ethernet")
      ],
      escenario: null
    };
  }

  // Como un MikroTik recién sacado de la caja: ether1 hacia internet con NAT y el resto de la LAN en un
  // bridge con una sola IP y DHCP. ether6 queda afuera, ruteado, con los servidores.
  function topologiaMikrotik() {
    var ifs = ["ether1", "ether2", "ether3", "ether4", "ether5", "ether6", "ether7", "ether8"].map(function (id) {
      return interfaz(id, "ethernet", null, 24, true);
    });
    ifs.push(interfaz("sfp1", "fibra", null, 24, true));
    var wlan = interfaz("wlan1", "wireless", null, 24, true);
    wlan.modoRadio = "ap";
    ifs.push(wlan);
    ifs[0].ip = "200.45.8.2";
    ifs[0].prefijo = 30;
    ifs[0].nat = true;
    [1, 2, 3, 4, 9].forEach(function (k) { ifs[k].enBridge = true; });
    ifs[5].ip = "10.0.6.1";
    var router = {
      id: "r1", tipo: "router", modelo: "8-puertos", nombre: "MikroTik", x: 400, y: 150, encendido: true, interfaces: ifs,
      bridge: { ip: "192.168.88.1", prefijo: 24 },
      gateway: null, dns: null, rutas: [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.8.1" }],
      dhcp: { habilitado: true, desde: "192.168.88.10", hasta: "192.168.88.254", prefijo: 24, gateway: "192.168.88.1" }
    };
    var nube = {
      id: "nube", tipo: "internet", nombre: "Internet", x: 400, y: 20, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "200.45.8.1", 30, true)],
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    var pc1 = armarPc("pc1", "PC-1", 170, 440, "192.168.88.11", 24, "192.168.88.1");
    var pc2 = armarPc("pc2", "PC-2", 360, 460, "192.168.88.12", 24, "192.168.88.1");
    // PC-3 recibió su dirección por DHCP del bridge.
    var pc3 = armarPc("pc3", "PC-3", 550, 440, "192.168.88.10", 24, "192.168.88.1");
    pc3.interfaces[0].modo = "dhcp";
    var notebook = armarPcWifi("notebook", "Notebook", 190, 230, "192.168.88.13", 24, "192.168.88.1");
    var srv = {
      id: "srv", tipo: "servidor", nombre: "Servidor", x: 720, y: 330, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "10.0.6.10", 24, true)],
      gateway: "10.0.6.1", dns: null, rutas: [], dhcp: null,
      servicios: { escuchando: [{ protocolo: "tcp", puerto: 80, nombre: "HTTP" }] }
    };
    return {
      version: 1,
      nombre: "MikroTik de fábrica",
      dispositivos: [router, nube, pc1, pc2, pc3, notebook, srv],
      enlaces: [
        armarEnlace("l-wan", "r1", "ether1", "nube", "eth0", "ethernet"),
        armarEnlace("l-pc1", "r1", "ether2", "pc1", "eth0", "ethernet"),
        armarEnlace("l-pc2", "r1", "ether3", "pc2", "eth0", "ethernet"),
        armarEnlace("l-pc3", "r1", "ether4", "pc3", "eth0", "ethernet"),
        armarEnlace("l-wifi", "r1", "wlan1", "notebook", "wlan0", "wireless"),
        armarEnlace("l-srv", "r1", "ether6", "srv", "eth0", "ethernet")
      ],
      escenario: null
    };
  }

  // Oficina de dos pisos con VLAN: dos switches unidos por un troncal (VLAN 10 Administración y 20 Ventas; la 99,
  // Gestión, es la nativa) y un router-on-a-stick: la IP del puerto físico es la de la VLAN nativa y cada VLAN tiene
  // su subinterfaz. Sale a internet con NAT y entrega direcciones por DHCP sólo en la VLAN 20.
  function topologiaOficinaVlan() {
    function troncal() { return { modo: "troncal", permitidas: [10, 20, 99], nativa: 99 }; }
    function acceso(id) { return { modo: "acceso", id: id }; }
    var r1 = armarRouter("r1", "R-Oficina", 400, 150, "192.168.99.1", 24, "200.45.9.2", 30, null, 24, null,
      [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.9.1" }]);
    r1.interfaces[0].subinterfaces = [
      { vlan: 10, ip: "192.168.10.1", prefijo: 24 },
      { vlan: 20, ip: "192.168.20.1", prefijo: 24 }
    ];
    r1.interfaces[1].nat = true;
    r1.dhcp = { habilitado: true, desde: "192.168.20.100", hasta: "192.168.20.199", prefijo: 24, gateway: "192.168.20.1" };
    var nube = {
      id: "nube", tipo: "internet", nombre: "Internet", x: 400, y: 20, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "200.45.9.1", 30, true)],
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    var sw1 = armarSwitch("sw1", "SW-Planta baja", 240, 290);
    sw1.interfaces[0].vlan = acceso(10);
    sw1.interfaces[1].vlan = acceso(20);
    sw1.interfaces[6].vlan = troncal();
    sw1.interfaces[7].vlan = troncal();
    var sw2 = armarSwitch("sw2", "SW-Piso 1", 560, 290);
    sw2.interfaces[0].vlan = acceso(10);
    sw2.interfaces[1].vlan = acceso(20);
    sw2.interfaces[2].vlan = acceso(99);
    sw2.interfaces[7].vlan = troncal();
    var admin1 = armarPc("pc-admin1", "PC-Admin-1", 120, 470, "192.168.10.11", 24, "192.168.10.1");
    var ventas1 = armarPc("pc-ventas1", "PC-Ventas-1", 300, 490, "192.168.20.100", 24, "192.168.20.1");
    // PC-Ventas-1 recibió su dirección por DHCP del router, en la VLAN 20.
    ventas1.interfaces[0].modo = "dhcp";
    var admin2 = armarPc("pc-admin2", "PC-Admin-2", 480, 490, "192.168.10.12", 24, "192.168.10.1");
    var ventas2 = armarPc("pc-ventas2", "PC-Ventas-2", 640, 470, "192.168.20.21", 24, "192.168.20.1");
    var soporte = armarPc("pc-soporte", "PC-Soporte", 790, 330, "192.168.99.10", 24, "192.168.99.1");
    return {
      version: 1,
      nombre: "Oficina con VLAN",
      dispositivos: [r1, nube, sw1, sw2, admin1, ventas1, admin2, ventas2, soporte],
      enlaces: [
        armarEnlace("l-wan", "r1", "g0/1", "nube", "eth0", "ethernet"),
        armarEnlace("l-troncal-r", "r1", "g0/0", "sw1", "fa0/7", "ethernet"),
        armarEnlace("l-troncal", "sw1", "fa0/8", "sw2", "fa0/8", "ethernet"),
        armarEnlace("l-admin1", "pc-admin1", "eth0", "sw1", "fa0/1", "ethernet"),
        armarEnlace("l-ventas1", "pc-ventas1", "eth0", "sw1", "fa0/2", "ethernet"),
        armarEnlace("l-admin2", "pc-admin2", "eth0", "sw2", "fa0/1", "ethernet"),
        armarEnlace("l-ventas2", "pc-ventas2", "eth0", "sw2", "fa0/2", "ethernet"),
        armarEnlace("l-soporte", "pc-soporte", "eth0", "sw2", "fa0/3", "ethernet")
      ],
      vlanes: [
        { id: 10, nombre: "Administración" },
        { id: 20, nombre: "Ventas" },
        { id: 99, nombre: "Gestión" }
      ],
      escenario: null
    };
  }

  // La oficina con VLAN con dos fallas y tres objetivos: plantilla para el laboratorio «VLAN mal configuradas».
  function topologiaOficinaVlanRota() {
    var base = topologiaOficinaVlan();
    base.nombre = "Oficina con VLAN rota (plantilla docente)";
    base.escenario = {
      modo: "docente",
      fallas: [
        // PC-Ventas-2 quedó en la VLAN de Administración: su puerta de enlace es de otra VLAN.
        { tipo: "vlan-cambiada", dispositivo: "sw2", interfaz: "fa0/2", vlan: 10 },
        // El troncal de SW-Planta baja ya no deja pasar la VLAN 10: Administración se parte en dos pisos.
        { tipo: "vlan-no-permitida", dispositivo: "sw1", interfaz: "fa0/8", vlan: 10 }
      ],
      objetivos: [
        { tipo: "ping", origen: "pc-admin1", destino: "192.168.10.12", esperado: "exito" },
        { tipo: "ping", origen: "pc-ventas2", destino: "8.8.8.8", esperado: "exito" },
        // Control: lo que no se tocó tiene que seguir andando (entre VLAN, por el router).
        { tipo: "ping", origen: "pc-admin1", destino: "192.168.20.100", esperado: "exito" }
      ]
    };
    return base;
  }

  /* ---------------- Topologías físicas y de alcance ----------------
   * Ejemplos para la unidad 7: estrella, bus (medio compartido con un hub),
   * malla entre routers, y dos LAN unidas por una WAN. */
  function routerConPuertos(id, nombre, x, y, puertos, rutas) {
    return {
      id: id, tipo: "router", nombre: nombre, x: x, y: y, encendido: true,
      interfaces: puertos.map(function (p) { return interfaz(p[0], p[1], p[2] || null, p[3] || 24, true); }),
      gateway: null, dns: null, rutas: rutas || [], dhcp: null
    };
  }

  function topologiaEstrella() {
    var pcs = [
      armarPc("pc1", "PC-1", 400, 60, "192.168.1.11", 24, null),
      armarPc("pc2", "PC-2", 680, 250, "192.168.1.12", 24, null),
      armarPc("pc3", "PC-3", 400, 450, "192.168.1.13", 24, null),
      armarPc("pc4", "PC-4", 120, 250, "192.168.1.14", 24, null)
    ];
    return {
      version: 1, nombre: "Topología en estrella",
      dispositivos: [armarSwitch("sw", "SW-Centro", 400, 250)].concat(pcs),
      enlaces: pcs.map(function (pc, i) { return armarEnlace("l" + (i + 1), pc.id, "eth0", "sw", "fa0/" + (i + 1), "ethernet"); }),
      escenario: null
    };
  }

  function topologiaBus() {
    var hub = armarSwitch("hub", "HUB-Bus", 400, 280);
    hub.modelo = "hub";
    hub.interfaces = hub.interfaces.filter(function (f) { return f.medio === "ethernet"; });
    var pcs = [
      armarPc("pc1", "PC-1", 130, 80, "192.168.2.11", 24, null),
      armarPc("pc2", "PC-2", 310, 80, "192.168.2.12", 24, null),
      armarPc("pc3", "PC-3", 490, 80, "192.168.2.13", 24, null),
      armarPc("pc4", "PC-4", 670, 80, "192.168.2.14", 24, null)
    ];
    return {
      version: 1, nombre: "Bus: medio compartido con un hub",
      dispositivos: [hub].concat(pcs),
      enlaces: pcs.map(function (pc, i) { return armarEnlace("l" + (i + 1), pc.id, "eth0", "hub", "fa0/" + (i + 1), "ethernet"); }),
      escenario: null
    };
  }

  function topologiaMalla() {
    // Tres routers unidos todos con todos: cada uno llega a los otros por
    // un enlace directo.
    var ra = routerConPuertos("ra", "R-A", 400, 170, [["g0/0", "ethernet", "192.168.10.1"], ["g0/1", "ethernet", "10.0.12.1", 30], ["g0/2", "ethernet", "10.0.13.1", 30]],
      [{ destino: "192.168.20.0", prefijo: 24, siguienteSalto: "10.0.12.2" }, { destino: "192.168.30.0", prefijo: 24, siguienteSalto: "10.0.13.2" }]);
    var rb = routerConPuertos("rb", "R-B", 200, 400, [["g0/0", "ethernet", "192.168.20.1"], ["g0/1", "ethernet", "10.0.12.2", 30], ["g0/2", "ethernet", "10.0.23.1", 30]],
      [{ destino: "192.168.10.0", prefijo: 24, siguienteSalto: "10.0.12.1" }, { destino: "192.168.30.0", prefijo: 24, siguienteSalto: "10.0.23.2" }]);
    var rc = routerConPuertos("rc", "R-C", 600, 400, [["g0/0", "ethernet", "192.168.30.1"], ["g0/1", "ethernet", "10.0.13.2", 30], ["g0/2", "ethernet", "10.0.23.2", 30]],
      [{ destino: "192.168.10.0", prefijo: 24, siguienteSalto: "10.0.13.1" }, { destino: "192.168.20.0", prefijo: 24, siguienteSalto: "10.0.23.1" }]);
    return {
      version: 1, nombre: "Malla entre tres routers",
      dispositivos: [ra, rb, rc,
        armarPc("pca", "PC-A", 400, 20, "192.168.10.10", 24, "192.168.10.1"),
        armarPc("pcb", "PC-B", 40, 520, "192.168.20.10", 24, "192.168.20.1"),
        armarPc("pcc", "PC-C", 760, 520, "192.168.30.10", 24, "192.168.30.1")],
      enlaces: [
        armarEnlace("l-ab", "ra", "g0/1", "rb", "g0/1", "ethernet"),
        armarEnlace("l-ac", "ra", "g0/2", "rc", "g0/1", "ethernet"),
        armarEnlace("l-bc", "rb", "g0/2", "rc", "g0/2", "ethernet"),
        armarEnlace("l-pca", "pca", "eth0", "ra", "g0/0", "ethernet"),
        armarEnlace("l-pcb", "pcb", "eth0", "rb", "g0/0", "ethernet"),
        armarEnlace("l-pcc", "pcc", "eth0", "rc", "g0/0", "ethernet")
      ],
      escenario: null
    };
  }

  function topologiaLanWan() {
    // Dos sedes (dos LAN) unidas por un enlace WAN de fibra entre routers.
    var rc = routerConPuertos("r-centro", "R-Centro", 240, 160, [["g0/0", "ethernet", "192.168.100.1"], ["fib0", "fibra", "10.255.0.1", 30]],
      [{ destino: "192.168.200.0", prefijo: 24, siguienteSalto: "10.255.0.2" }]);
    var rn = routerConPuertos("r-norte", "R-Norte", 700, 160, [["g0/0", "ethernet", "192.168.200.1"], ["fib0", "fibra", "10.255.0.2", 30]],
      [{ destino: "192.168.100.0", prefijo: 24, siguienteSalto: "10.255.0.1" }]);
    return {
      version: 1, nombre: "Dos LAN unidas por una WAN",
      dispositivos: [rc, rn,
        armarSwitch("sw-centro", "SW-Centro", 240, 310), armarSwitch("sw-norte", "SW-Norte", 700, 310),
        armarPc("pc-c1", "PC-Centro1", 100, 460, "192.168.100.11", 24, "192.168.100.1"),
        armarPc("pc-c2", "PC-Centro2", 360, 460, "192.168.100.12", 24, "192.168.100.1"),
        armarPc("pc-n1", "PC-Norte1", 580, 460, "192.168.200.11", 24, "192.168.200.1"),
        armarPc("pc-n2", "PC-Norte2", 840, 460, "192.168.200.12", 24, "192.168.200.1")],
      enlaces: [
        armarEnlace("l-wan", "r-centro", "fib0", "r-norte", "fib0", "fibra"),
        armarEnlace("l-rc", "r-centro", "g0/0", "sw-centro", "fa0/1", "ethernet"),
        armarEnlace("l-rn", "r-norte", "g0/0", "sw-norte", "fa0/1", "ethernet"),
        armarEnlace("l-c1", "pc-c1", "eth0", "sw-centro", "fa0/2", "ethernet"),
        armarEnlace("l-c2", "pc-c2", "eth0", "sw-centro", "fa0/3", "ethernet"),
        armarEnlace("l-n1", "pc-n1", "eth0", "sw-norte", "fa0/2", "ethernet"),
        armarEnlace("l-n2", "pc-n2", "eth0", "sw-norte", "fa0/3", "ethernet")
      ],
      escenario: null
    };
  }

  // Dos sitios por internet (SRE-1031): una casa con NAT y una oficina con
  // un servidor web de IP pública, cada uno con su nube. Todas las nubes son
  // la misma internet: el paquete cruza de una a la otra.
  function topologiaDosSitios() {
    var pc = armarPc("pc-casa", "PC-Casa", 120, 440, "192.168.0.10", 24, "192.168.0.1");
    var salidaCasa = interfaz("g0/1", "ethernet", "200.45.7.2", 30, true);
    salidaCasa.nat = true;
    var rCasa = routerConPuertos("r-casa", "R-Casa", 220, 270, [["g0/0", "ethernet", "192.168.0.1"]],
      [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }]);
    rCasa.interfaces.push(salidaCasa);
    var rOficina = routerConPuertos("r-oficina", "R-Oficina", 760, 270,
      [["g0/0", "ethernet", "203.0.113.1"], ["g0/1", "ethernet", "200.51.3.2", 30]],
      [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.51.3.1" }]);
    var web = {
      id: "srv-web", tipo: "servidor", nombre: "SRV-Web", x: 860, y: 440, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "203.0.113.10", 24, true)],
      gateway: "203.0.113.1", dns: null, rutas: [], dhcp: null,
      servicios: { escuchando: [{ protocolo: "tcp", puerto: 80, nombre: "HTTP" }, { protocolo: "tcp", puerto: 443, nombre: "HTTPS" }] }
    };
    function nube(id, nombre, x, ip) {
      return {
        id: id, tipo: "internet", nombre: nombre, x: x, y: 100, encendido: true,
        interfaces: [interfaz("eth0", "ethernet", ip, 30, true)],
        gateway: null, dns: null, rutas: [], dhcp: null
      };
    }
    return {
      version: 1, nombre: "Dos sitios por internet",
      dispositivos: [pc, rCasa, nube("internet-casa", "Internet (casa)", 360, "200.45.7.1"),
        nube("internet-oficina", "Internet (oficina)", 620, "200.51.3.1"), rOficina, web],
      enlaces: [
        armarEnlace("l-casa", "pc-casa", "eth0", "r-casa", "g0/0", "ethernet"),
        armarEnlace("l-casa-inet", "r-casa", "g0/1", "internet-casa", "eth0", "ethernet"),
        armarEnlace("l-ofi-inet", "r-oficina", "g0/1", "internet-oficina", "eth0", "ethernet"),
        armarEnlace("l-ofi", "r-oficina", "g0/0", "srv-web", "eth0", "ethernet")
      ],
      escenario: null
    };
  }

  // Servidor publicado (SRE-1021): los mismos dos sitios, pero SRV-Web
  // tiene IP privada y R-Oficina hace NAT. Para que la casa llegue al
  // servidor, R-Oficina redirige su TCP 80 y 443 hacia adentro.
  function topologiaServidorPublicado() {
    var t = topologiaDosSitios();
    t.nombre = "Servidor publicado con redirección de puertos";
    t.dispositivos.forEach(function (d) {
      if (d.id === "srv-web") { d.interfaces[0].ip = "192.168.50.10"; d.gateway = "192.168.50.1"; }
      if (d.id === "r-oficina") {
        d.interfaces[0].ip = "192.168.50.1";
        d.interfaces[1].nat = true;
        d.redirecciones = [
          { protocolo: "tcp", puerto: 80, ipInterna: "192.168.50.10", puertoInterno: 80 },
          { protocolo: "tcp", puerto: 443, ipInterna: "192.168.50.10", puertoInterno: 443 }
        ];
      }
    });
    return t;
  }

  // Dos ISP unidos por peering, que compran tránsito a un proveedor mayor.
  // Las rutas estáticas reflejan la política: al cliente del otro ISP por
  // el peering; al resto de internet, por el tránsito. Direcciones de
  // documentación (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24).
  function topologiaIsp() {
    var transito = routerConPuertos("transito", "Tránsito (AS 64500)", 400, 180,
      [["g0/0", "ethernet", "192.0.2.6", 30], ["g0/1", "ethernet", "192.0.2.10", 30], ["g0/2", "ethernet", "192.0.2.13", 30]],
      [{ destino: "198.51.100.0", prefijo: 24, siguienteSalto: "192.0.2.5" },
       { destino: "203.0.113.0", prefijo: 24, siguienteSalto: "192.0.2.9" },
       { destino: "192.0.2.0", prefijo: 30, siguienteSalto: "192.0.2.5" },
       { destino: "0.0.0.0", prefijo: 0, siguienteSalto: "192.0.2.14" }]);
    var ispA = routerConPuertos("isp-a", "ISP-A (AS 64501)", 180, 340,
      [["g0/0", "ethernet", "198.51.100.1", 24], ["g0/1", "ethernet", "192.0.2.1", 30], ["g0/2", "ethernet", "192.0.2.5", 30]],
      [{ destino: "203.0.113.0", prefijo: 24, siguienteSalto: "192.0.2.2" },
       { destino: "0.0.0.0", prefijo: 0, siguienteSalto: "192.0.2.6" }]);
    var ispB = routerConPuertos("isp-b", "ISP-B (AS 64502)", 620, 340,
      [["g0/0", "ethernet", "203.0.113.1", 24], ["g0/1", "ethernet", "192.0.2.2", 30], ["g0/2", "ethernet", "192.0.2.9", 30]],
      [{ destino: "198.51.100.0", prefijo: 24, siguienteSalto: "192.0.2.1" },
       { destino: "0.0.0.0", prefijo: 0, siguienteSalto: "192.0.2.10" }]);
    var nube = {
      id: "nube", tipo: "internet", nombre: "Internet", x: 400, y: 30, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "192.0.2.14", 30, true)],
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    var cliA = armarPc("cli-a", "Cliente-A", 180, 500, "198.51.100.10", 24, "198.51.100.1");
    var cliB = armarPc("cli-b", "Cliente-B", 620, 500, "203.0.113.10", 24, "203.0.113.1");
    return {
      version: 1, nombre: "Dos ISP: peering y tránsito",
      dispositivos: [nube, transito, ispA, ispB, cliA, cliB],
      enlaces: [
        armarEnlace("l-peering", "isp-a", "g0/1", "isp-b", "g0/1", "ethernet"),
        armarEnlace("l-transito-a", "isp-a", "g0/2", "transito", "g0/0", "ethernet"),
        armarEnlace("l-transito-b", "isp-b", "g0/2", "transito", "g0/1", "ethernet"),
        armarEnlace("l-internet", "transito", "g0/2", "nube", "eth0", "ethernet"),
        armarEnlace("l-cli-a", "cli-a", "eth0", "isp-a", "g0/0", "ethernet"),
        armarEnlace("l-cli-b", "cli-b", "eth0", "isp-b", "g0/0", "ethernet")
      ],
      escenario: null
    };
  }

  // Oficina con su propio servidor DNS (zona oficina.local), que además
  // resuelve los nombres de internet preguntándole a la jerarquía.
  function topologiaOficinaDns() {
    var pc1 = armarPc("pc1", "PC-1", 140, 440, "192.168.10.10", 24, "192.168.10.1");
    var pc2 = armarPc("pc2", "PC-2", 340, 440, "192.168.10.11", 24, "192.168.10.1");
    pc1.dns = "192.168.10.53";
    pc2.dns = "192.168.10.53";
    var srv = {
      id: "srv-dns", tipo: "servidor", nombre: "SRV-DNS", x: 540, y: 440, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "192.168.10.53", 24, true)],
      gateway: "192.168.10.1", dns: null, rutas: [], dhcp: null,
      servicios: { escuchando: [{ protocolo: "tcp", puerto: 80, nombre: "HTTP" }], dns: { zona: "oficina.local", recursivo: true, registros: [
        { nombre: "dns.oficina.local", tipo: "A", valor: "192.168.10.53" },
        { nombre: "oficina.local", tipo: "NS", valor: "dns.oficina.local" },
        { nombre: "www.oficina.local", tipo: "A", valor: "192.168.10.53" },
        { nombre: "intranet.oficina.local", tipo: "CNAME", valor: "www.oficina.local" },
        { nombre: "correo.oficina.local", tipo: "A", valor: "192.168.10.53" },
        { nombre: "oficina.local", tipo: "MX", valor: "correo.oficina.local", prioridad: 10 }
      ] } }
    };
    var salida = interfaz("g0/1", "ethernet", "200.45.7.2", 30, true);
    salida.nat = true;
    var router = {
      id: "r1", tipo: "router", nombre: "R-Borde", x: 340, y: 120, encendido: true,
      interfaces: [interfaz("g0/0", "ethernet", "192.168.10.1", 24, true), salida,
        interfaz("fib0", "fibra", null, 24, true), interfaz("wlan0", "wireless", null, 24, false)],
      gateway: null, dns: null, rutas: [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }], dhcp: null
    };
    var nube = {
      id: "nube", tipo: "internet", nombre: "Internet", x: 620, y: 120, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "200.45.7.1", 30, true)],
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    return {
      version: 1,
      nombre: "Oficina con DNS propio",
      dispositivos: [router, nube, armarSwitch("sw1", "SW-Oficina", 340, 290), pc1, pc2, srv],
      enlaces: [
        armarEnlace("l-r1", "r1", "g0/0", "sw1", "fa0/1", "ethernet"),
        armarEnlace("l-nube", "r1", "g0/1", "nube", "eth0", "ethernet"),
        armarEnlace("l-pc1", "pc1", "eth0", "sw1", "fa0/2", "ethernet"),
        armarEnlace("l-pc2", "pc2", "eth0", "sw1", "fa0/3", "ethernet"),
        armarEnlace("l-srv", "srv-dns", "eth0", "sw1", "fa0/4", "ethernet")
      ],
      escenario: null
    };
  }

  // Acceso por fibra: la OLT del proveedor atiende, por un solo hilo y un splitter 1:8, a tres casas.
  // En cada una, la ONT es el router del hogar: bridge con la LAN y el Wi-Fi, DHCP y NAT.
  function ontDeCasa(id, nombre, x, y, wan) {
    var ifs = [interfaz("pon0", "fibra", wan, 24, true)];
    ifs[0].nat = true;
    for (var i = 1; i <= 4; i++) {
      var lan = interfaz("lan" + i, "ethernet", null, 24, true);
      lan.enBridge = true;
      ifs.push(lan);
    }
    var wlan = interfaz("wlan0", "wireless", null, 24, true);
    wlan.modoRadio = "ap";
    wlan.enBridge = true;
    ifs.push(wlan);
    return {
      id: id, tipo: "router", modelo: "ont", nombre: nombre, x: x, y: y, encendido: true, interfaces: ifs,
      bridge: { ip: "192.168.1.1", prefijo: 24 },
      gateway: null, dns: null, rutas: [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.20.1" }],
      dhcp: { habilitado: true, desde: "192.168.1.100", hasta: "192.168.1.200", prefijo: 24, gateway: "192.168.1.1" }
    };
  }

  function armarOlt(id, nombre, x, y) {
    return {
      id: id, tipo: "switch-l2", modelo: "olt", nombre: nombre, x: x, y: y, encendido: true,
      interfaces: [interfaz("up1", "ethernet", null, 24, true), interfaz("pon0", "fibra", null, 24, true)],
      gateway: null, dns: null, rutas: [], dhcp: null
    };
  }

  function armarSplitter(id, nombre, x, y, modelo) {
    var d = {
      id: id, tipo: "splitter", nombre: nombre, x: x, y: y, encendido: true,
      interfaces: puertosSplitter(modelo === "1x32" ? 32 : 8).map(function (p) { return interfaz(p.id, p.medio, null, 24, true); }),
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    if (modelo) { d.modelo = modelo; }
    return d;
  }

  function topologiaGpon() {
    var nube = {
      id: "nube", tipo: "internet", nombre: "Internet", x: 130, y: 60, encendido: true,
      interfaces: [interfaz("eth0", "ethernet", "200.10.0.1", 30, true)],
      gateway: null, dns: null, rutas: [], dhcp: null
    };
    var isp = routerConPuertos("r-isp", "R-Proveedor", 330, 60,
      [["g0/0", "ethernet", "200.10.0.2", 30], ["g0/1", "ethernet", "200.45.20.1", 24]],
      [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.10.0.1" }]);
    var casas = [1, 2, 3].map(function (n) {
      var x = 250 + (n - 1) * 280;
      return {
        ont: ontDeCasa("ont" + n, "ONT-Casa" + n, x, 340, "200.45.20." + (10 + n)),
        pc: armarPc("pc" + n, "PC-Casa" + n, x, 480, "192.168.1.20", 24, "192.168.1.1")
      };
    });
    var enlaces = [
      armarEnlace("l-nube", "r-isp", "g0/0", "nube", "eth0", "ethernet"),
      armarEnlace("l-uplink", "olt", "up1", "r-isp", "g0/1", "ethernet"),
      armarEnlace("l-troncal", "olt", "pon0", "div", "in", "fibra", { distanciaKm: 8 })
    ];
    casas.forEach(function (c, i) {
      enlaces.push(armarEnlace("l-casa" + (i + 1), "div", "out" + (i + 1), c.ont.id, "pon0", "fibra", { distanciaKm: [1, 2, 0.5][i] }));
      enlaces.push(armarEnlace("l-pc" + (i + 1), c.pc.id, "eth0", c.ont.id, "lan1", "ethernet"));
    });
    return {
      version: 1, nombre: "Barrio con GPON",
      dispositivos: [nube, isp, armarOlt("olt", "OLT-Central", 530, 70), armarSplitter("div", "Splitter-Barrio", 530, 200)]
        .concat(casas.map(function (c) { return c.ont; }), casas.map(function (c) { return c.pc; })),
      enlaces: enlaces,
      escenario: null
    };
  }

  var EJEMPLOS = [
    {
      id: "basica",
      nombre: "Básica",
      descripcion: "Dos PC y un switch. Para practicar direccionamiento básico.",
      topologia: topologiaBasica()
    },
    {
      id: "dos-subredes",
      nombre: "Dos subredes",
      descripcion: "Dos subredes y un router. Para ver el papel de la puerta de enlace.",
      topologia: topologiaDosSubredes()
    },
    {
      id: "complejo",
      nombre: "Complejo turístico",
      descripcion: "Complejo turístico con cinco sectores. Caso completo de VLSM.",
      topologia: topologiaComplejo()
    },
    {
      id: "complejo-roto",
      nombre: "Complejo roto (docente)",
      descripcion: "El complejo con tres fallas y dos objetivos. Plantilla para armar laboratorios de diagnóstico.",
      topologia: topologiaComplejoRoto()
    },
    {
      id: "desafio-complejo",
      nombre: "Desafío VLSM (complejo)",
      descripcion: "El complejo sin direccionar: diseñá el VLSM sobre 10.45.7.0/24 y verificalo en modo Desafío.",
      topologia: topologiaDesafioComplejo()
    },
    {
      id: "router-8",
      nombre: "Router de 8 puertos",
      descripcion: "Tres subredes colgadas de un mismo router, cada puerto con su propia red (como un MikroTik con los puertos fuera del bridge).",
      topologia: topologiaRouter8()
    },
    {
      id: "mikrotik",
      nombre: "MikroTik de fábrica",
      descripcion: "ether1 hacia internet con NAT y la LAN en un bridge (ether2 a ether5 y el Wi-Fi) con una sola IP y DHCP; ether6 queda afuera, ruteado, con un servidor.",
      topologia: topologiaMikrotik()
    },
    {
      id: "oficina-vlan",
      nombre: "Oficina con VLAN",
      descripcion: "Dos switches unidos por un troncal con las VLAN 10 (Administración), 20 (Ventas) y 99 (Gestión, la nativa), y un router con una subinterfaz por VLAN, NAT y DHCP en la 20.",
      topologia: topologiaOficinaVlan()
    },
    {
      id: "vlan-roto",
      nombre: "VLAN mal configuradas (docente)",
      descripcion: "La oficina con VLAN con dos fallas y tres objetivos: un puerto en otra VLAN y una VLAN que el troncal no deja pasar. Plantilla para armar laboratorios de VLAN.",
      topologia: topologiaOficinaVlanRota()
    },
    {
      id: "dos-cables",
      nombre: "Dos cables entre switches (bucle)",
      descripcion: "Dos switches unidos por dos cables: en un equipo real sin STP sería un bucle de capa 2. El simulador usa un cable y deja el otro de respaldo.",
      topologia: topologiaDosCables()
    },
    {
      id: "oficina-dns",
      nombre: "Oficina con DNS propio",
      descripcion: "Un servidor DNS con la zona oficina.local, que también resuelve los nombres de internet consultando la jerarquía.",
      topologia: topologiaOficinaDns()
    },
    {
      id: "estrella",
      nombre: "Topología en estrella",
      descripcion: "Una LAN en estrella: cuatro PC conectadas a un switch central. Si se corta un cable, se cae sólo ese equipo.",
      topologia: topologiaEstrella()
    },
    {
      id: "bus-hub",
      nombre: "Bus (medio compartido con un hub)",
      descripcion: "Cuatro PC que comparten el medio a través de un hub, como en un bus: un solo dominio de colisión.",
      topologia: topologiaBus()
    },
    {
      id: "velocidad-enlace",
      nombre: "Velocidad del enlace",
      descripcion: "Cómo se negocia la velocidad de un enlace: limita el switch, dos PC directas llegan a 1 Gbps, un hub anda a la del más lento, una fibra de 10 Gbps une dos switches y un cliente Wi-Fi 802.11n va contra un AP 802.11ac.",
      topologia: topologiaVelocidad()
    },
    {
      id: "malla",
      nombre: "Malla entre tres routers",
      descripcion: "Tres routers unidos todos con todos, cada uno con su LAN: cada red llega a las otras por un enlace directo.",
      topologia: topologiaMalla()
    },
    {
      id: "lan-wan",
      nombre: "Dos LAN unidas por una WAN",
      descripcion: "Dos sedes, cada una con su LAN, unidas por un enlace WAN de fibra entre sus routers.",
      topologia: topologiaLanWan()
    },
    {
      id: "isp-peering",
      nombre: "Dos ISP: peering y tránsito",
      descripcion: "Dos proveedores (AS 64501 y 64502) intercambian el tráfico de sus clientes por peering y compran tránsito a un proveedor mayor para llegar al resto de internet.",
      topologia: topologiaIsp()
    },
    {
      id: "gpon",
      nombre: "Barrio con GPON",
      descripcion: "Fibra hasta el hogar: la OLT del proveedor atiende tres casas por un solo hilo y un splitter 1:8. En cada casa, la ONT es el router con NAT y Wi-Fi.",
      topologia: topologiaGpon()
    },
    {
      id: "dos-sitios",
      nombre: "Dos sitios por internet",
      descripcion: "Una PC en su casa, detrás de un router con NAT, consulta un servidor web de la oficina por su IP pública. Cada sitio tiene su nube, pero todas son la misma internet: el paquete cruza de una a la otra.",
      topologia: topologiaDosSitios()
    },
    {
      id: "servidor-publicado",
      nombre: "Servidor publicado con redirección de puertos",
      descripcion: "El servidor web de la oficina tiene IP privada, detrás de un router con NAT. Para publicarlo, R-Oficina redirige lo que llega a su IP pública por TCP 80 y 443 hacia SRV-Web. Desde la casa se entra por la IP pública del router.",
      topologia: topologiaServidorPublicado()
    }
  ];

  /* Enunciado de cada ejemplo, por su id: viaja con la red al guardar y al exportar. Cada texto
   * de la lista es un renglón; los que empiezan con «1. » se muestran como lista numerada. */
  var ENUNCIADOS = {
    basica: [
      "Situación: dos PC conectadas a un switch, las dos en la red 192.168.1.0/24.",
      "Qué hacer:",
      "1. Calculá la dirección de red y la de broadcast de PC-1 y PC-2.",
      "2. En Simulación, hacé un ping de PC-1 a 192.168.1.20. Mirá en la pestaña Estado la tabla ARP de PC-1 y la tabla MAC de SW1.",
      "3. Cambiá la dirección de PC-2 a 192.168.2.20 y hacé un ping a esa dirección. Antes de leer el diagnóstico, pensá por qué no llega.",
      "Cómo comprobarlo: al volver a la dirección original (Deshacer), el ping a 192.168.1.20 llega."
    ],
    "dos-subredes": [
      "Situación: R1 une dos subredes /25 de 192.168.1.0/24: PC-1 y PC-2 en una, PC-3 y PC-4 en la otra.",
      "Qué hacer:",
      "1. Calculá red, broadcast y rango de hosts de cada subred.",
      "2. Hacé un ping de PC-1 a 192.168.1.20 y otro a 192.168.1.140. Compará los recorridos: ¿en cuál interviene R1?",
      "3. Borrá la puerta de enlace de PC-1 y repetí los dos pings. Explicá por qué uno sigue llegando y el otro no.",
      "Cómo comprobarlo: al reponer la puerta de enlace 192.168.1.1, los dos pings llegan."
    ],
    complejo: [
      "Situación: un complejo turístico repartió el bloque 10.45.7.0/24 entre Wi-Fi de huéspedes, administración, cámaras, servidores y el enlace entre R1 y R2.",
      "Qué hacer:",
      "1. Anotá la subred de cada sector (red, prefijo, broadcast y hosts) y comprobala en Cálculo de subred.",
      "2. Explicá por qué cada sector tiene ese tamaño y qué parte del bloque quedó libre.",
      "3. Hacé un ping de PC-Admin al Servidor (10.45.7.122) y anotá por qué routers pasa y qué ruta usa cada uno.",
      "Cómo comprobarlo: Verificar diseño no informa errores."
    ],
    "complejo-roto": [
      "Situación: en el complejo turístico, PC-Admin e IOT-Huéspedes necesitan llegar al Servidor (10.45.7.122).",
      "Qué hacer:",
      "1. Apretá Verificar. Si se cumple todo, tenés abierta la red sana: pasá a modo Docente, usá Exportar para el alumno e importá ese archivo, que trae las fallas.",
      "2. Seguí el recorrido de cada ping que falle para ubicar dónde se corta. Puede haber más de una falla.",
      "3. Corregí una falla por vez y volvé a verificar.",
      "Cómo comprobarlo: Verificar muestra todos los objetivos cumplidos."
    ],
    "desafio-complejo": [
      "Situación: el complejo turístico está cableado pero sin direccionar. Tenés el bloque 10.45.7.0/24.",
      "Hosts por sector: Wi-Fi de huéspedes 60, Administración 25, Cámaras 12, Servidores 3 y enlace R1 — R2 2.",
      "Qué hacer:",
      "1. Diseñá el VLSM, empezando por el sector más grande.",
      "2. Cargá direcciones y máscaras en los puertos de R1 y R2 y en los equipos, con su puerta de enlace.",
      "3. Agregá en cada router las rutas a las redes que no tiene conectadas.",
      "Cómo comprobarlo: Verificar diseño VLSM no informa errores y un ping de PC-Admin a la dirección del Servidor llega."
    ],
    "router-8": [
      "Situación: R-Oficina tiene tres puertos en uso, cada uno con su propia red.",
      "Qué hacer:",
      "1. Hacé un ping de PC-Administración a 192.168.30.11 y seguí el recorrido.",
      "2. Contá los dominios de broadcast y de colisión, y compará tu cuenta con la de abajo a la izquierda del lienzo.",
      "3. Agregá una PC en el puerto ether5, en una red nueva (192.168.40.0/24): configurá el puerto del router y la PC.",
      "Cómo comprobarlo: un ping de PC-Administración a la PC nueva llega."
    ],
    mikrotik: [
      "Situación: un router como sale de fábrica. ether1 va a internet con NAT; ether2 a ether5 y el Wi-Fi forman un bridge con la red 192.168.88.0/24; ether6 tiene su propia red, con un servidor.",
      "Qué hacer:",
      "1. Desde PC-1 hacé ping a 192.168.88.12, a 10.0.6.10 y a 8.8.8.8.",
      "2. En cada caso decidí si el router sólo conmuta, si enruta o si además traduce la dirección, y comprobalo en las tramas.",
      "3. Desmarcá el NAT de ether1, repetí el ping a 8.8.8.8 y explicá el diagnóstico.",
      "Cómo comprobarlo: con el NAT otra vez, el ping a 8.8.8.8 llega."
    ],
    "oficina-vlan": [
      "Situación: una oficina de dos pisos con dos switches unidos por un troncal. Administración usa la VLAN 10 (192.168.10.0/24), Ventas la VLAN 20 (192.168.20.0/24) y Gestión la VLAN 99 (192.168.99.0/24), la VLAN nativa del troncal. R-Oficina las enruta con una subinterfaz por VLAN en un solo cable y sale a internet con NAT.",
      "Qué hacer:",
      "1. Hacé un ping de PC-Admin-1 a 192.168.10.12 (PC-Admin-2, en el otro piso). Mirá en las tramas qué cables llevan la etiqueta 802.1Q y dónde la agrega y la quita cada switch.",
      "2. Hacé un ping de PC-Admin-1 a PC-Ventas-1 (192.168.20.100): ahora el paquete pasa por R-Oficina. Seguí el recorrido y fijate por qué cable va y viene, y con qué etiqueta.",
      "3. Pasá el puerto fa0/1 de SW-Piso 1 (PC-Admin-2) a la VLAN 20 y repetí el primer ping. Antes de leer el diagnóstico, explicá por qué no llega si las direcciones son de la misma red.",
      "4. Volvé el puerto a la VLAN 10 y sacá la VLAN 20 de las VLAN permitidas del troncal de SW-Piso 1. ¿Qué equipos de Ventas dejan de verse entre sí, y cuáles no?",
      "Cómo comprobarlo: al reponer las VLAN (Deshacer), PC-Admin-1 llega a PC-Admin-2, a PC-Ventas-1 y a 8.8.8.8."
    ],
    "velocidad-enlace": [
      "Situación: cinco formas de conectar equipos: por un switch (PC-1 y PC-2), por un hub colgado de ese switch (PC-5 y PC-6), directo con un cable (PC-3 y PC-4), por un segundo switch con puertos Gigabit unido al primero por fibra (PC-7) y por Wi-Fi, con un punto de acceso 802.11ac y PC-8 802.11n. La placa de PC-6 está configurada para anunciar sólo hasta 10 Mbps.",
      "Qué hacer:",
      "1. Elegí cada cable y anotá a qué velocidad anda. ¿Por qué el de PC-1 queda en 100 Mbps si su placa llega a 1 Gbps? ¿Y por qué el de PC-3 a PC-4 anda a 1 Gbps?",
      "2. Mirá los cables del hub: ¿por qué el de PC-5 anda a 10 si su placa llega a 1000? Comparalo con el de PC-1, que cuelga del mismo switch.",
      "3. En PC-6, poné la velocidad de eth0 en Automática. ¿Qué cambia en los otros cables del hub? ¿Y en los del switch?",
      "4. Compará cuánto tarda en transmitirse una trama de 1500 bytes a 10 Mbps, a 100 Mbps y a 1 Gbps. El simulador no suma ese tiempo al ping: calculá cuánto sería para una trama de 84 bytes y decidí si se notaría.",
      "5. Elegí el cable de fibra entre SW1 y SW2: ¿a cuánto anda y por qué? En el puerto fib0 de SW2 poné el módulo de fábrica (SFP, 1 Gbps) y mirá qué cambia. En la realidad la fibra no negocia: ¿qué decide la velocidad?",
      "6. Elegí el cable de PC-7: anda a 1 Gbps porque fa0/1 de SW2 está configurado como Gigabit Ethernet. Poné en ese puerto la tecnología de fábrica y mirá el cable.",
      "7. Elegí el cable Wi-Fi entre AP-1 y PC-8: ¿qué estándar lo limita? Pasá el de PC-8 a 802.11ax y volvé a mirar. ¿Por qué estos valores son teóricos?",
      "Cómo comprobarlo: con eth0 de PC-6 en Automática, los cables del hub andan a 100 Mbps; con Deshacer vuelven a 10. Con el módulo de fábrica en SW2, la fibra anda a 1 Gbps."
    ],
    "dos-cables": [
      "Situación: dos switches unidos por dos cables (c1 y c2), con una PC en cada uno. Es lo que pasa cuando alguien «refuerza» un enlace con un cable más.",
      "Qué hacer:",
      "1. Mirá los dos cables: el simulador los marca como bucle de capa 2. Leé el aviso en la pestaña Estado de SW1 y explicá qué pasaría en un switch real sin STP cuando PC-1 manda un broadcast.",
      "2. Hacé un ping de PC-1 a 192.168.1.20 y mirá en el recorrido por qué cable va. Probá con Cortar cable sobre ése: ¿sigue llegando el ping? ¿Por cuál cable?",
      "3. Cortá los dos cables y explicá el diagnóstico. ¿Se sumaron las velocidades de los dos cables mientras funcionaban? ¿Por qué no es lo mismo que una agregación de enlaces (EtherChannel/LACP)?",
      "Cómo comprobarlo: con un solo cable en servicio ya no hay aviso de bucle y el ping a 192.168.1.20 llega."
    ],
    "vlan-roto": [
      "Situación: en la oficina con VLAN, PC-Admin-1 tiene que llegar a PC-Admin-2 (el otro piso) y PC-Ventas-2 tiene que salir a internet.",
      "Qué hacer:",
      "1. Apretá Verificar. Si se cumple todo, tenés abierta la red sana: pasá a modo Docente, usá Exportar para el alumno e importá ese archivo, que trae las fallas.",
      "2. Seguí el diagnóstico de cada ping que falle: dice si un equipo está en otra VLAN que su puerta de enlace, si un troncal no deja pasar una VLAN o si las VLAN nativas de un cable no coinciden. Puede haber más de una falla.",
      "3. Corregí una falla por vez en la pestaña Interfaces del switch y volvé a verificar.",
      "Cómo comprobarlo: Verificar muestra todos los objetivos cumplidos."
    ],
    "oficina-dns": [
      "Situación: la oficina tiene su servidor DNS (SRV-DNS) con la zona oficina.local, que además resuelve los nombres de internet.",
      "Qué hacer:",
      "1. Desde PC-1 hacé ping a intranet.oficina.local. Identificá el alias (CNAME) y la dirección que responde.",
      "2. Hacé ping a google.com y seguí las consultas: ¿a quién le pregunta la PC y a quiénes le pregunta SRV-DNS?",
      "3. Repetí ese ping y explicá qué cambió.",
      "4. Con Consultar DNS, pedí el registro MX de oficina.local.",
      "Cómo comprobarlo: podés decir en cada caso qué servidor es autoritativo para el nombre."
    ],
    estrella: [
      "Situación: cuatro PC en una LAN en estrella, con un switch en el centro.",
      "Qué hacer:",
      "1. Hacé un ping de PC-1 a 192.168.1.13.",
      "2. Con Cortar cable, cortá el de PC-2 y probá qué pings siguen llegando.",
      "3. Con Restaurar todo reponé el cable y después apagá SW-Centro con Apagar equipo. ¿Qué cambia?",
      "Cómo comprobarlo: explicá la ventaja y el punto débil de esta topología. Restaurar todo deja la red como estaba."
    ],
    "bus-hub": [
      "Situación: cuatro PC comparten el medio a través de un hub, como en un bus.",
      "Qué hacer:",
      "1. Antes de mirar el lienzo, decí cuántos dominios de colisión y de broadcast hay.",
      "2. Con Transmitir a la vez, hacé que PC-1 y PC-2 manden juntas y seguí los pasos de CSMA/CD.",
      "3. Reemplazá el hub por un switch (volvé a poner los cables) y repetí la prueba.",
      "Cómo comprobarlo: explicá por qué cambiaron la cuenta de dominios y el resultado."
    ],
    malla: [
      "Situación: tres routers unidos todos con todos, cada uno con su red, usando rutas estáticas.",
      "Qué hacer:",
      "1. Hacé un ping de PC-A a 192.168.20.10 y anotá por dónde va.",
      "2. Cortá el cable entre R-A y R-B con Cortar cable y repetí. ¿Por qué no usa el camino por R-C?",
      "3. Cambiá una ruta en R-A y otra en R-B para que ese tráfico pase por R-C.",
      "Cómo comprobarlo: con el cable todavía cortado, el ping de PC-A a PC-B llega."
    ],
    "lan-wan": [
      "Situación: dos sedes, Centro y Norte, cada una con su LAN, unidas por un enlace de fibra entre sus routers.",
      "Qué hacer:",
      "1. Identificá las tres redes y su prefijo.",
      "2. Hacé un ping de PC-Centro1 a 192.168.200.11 y mirá en las tramas qué direcciones MAC cambian en cada salto y cuáles IP no.",
      "3. Borrá la ruta de R-Norte, repetí el ping y decí hasta dónde llegó el paquete.",
      "Cómo comprobarlo: al reponer la ruta (Deshacer), el ping vuelve a llegar."
    ],
    "isp-peering": [
      "Situación: ISP-A e ISP-B intercambian el tráfico de sus clientes por peering y compran tránsito a un proveedor mayor.",
      "Qué hacer:",
      "1. Hacé un ping de Cliente-A a 203.0.113.10 y otro a 8.8.8.8. ¿Por qué camino va cada uno?",
      "2. Cortá el cable de peering con Cortar cable y repetí el ping a Cliente-B.",
      "3. Cambiá una ruta en ISP-A y otra en ISP-B para que ese tráfico vaya por el tránsito.",
      "Cómo comprobarlo: con el peering cortado, Cliente-A llega a Cliente-B. ¿Qué protocolo haría ese cambio solo?"
    ],
    gpon: [
      "Situación: la OLT del proveedor atiende tres casas por un solo hilo de fibra y un splitter 1:8.",
      "Qué hacer:",
      "1. Hacé un ping de PC-Casa1 a 8.8.8.8. Seguí la subida y la bajada por la fibra.",
      "2. Las tres PC usan 192.168.1.20: explicá por qué no hay conflicto.",
      "3. Calculá cuántos kilómetros puede medir como máximo el cable entre la OLT y el splitter sin que PC-Casa1 pierda la conexión (presupuesto: 28 dB).",
      "Cómo comprobarlo: cargá en ese cable el largo que calculaste y después uno mayor, y repetí el ping."
    ],
    "dos-sitios": [
      "Situación: PC-Casa, detrás de un router con NAT, usa un servidor web de la oficina que tiene IP pública.",
      "Qué hacer:",
      "1. Con Conectar, abrí HTTP (TCP 80) desde PC-Casa a 203.0.113.10.",
      "2. En las tramas, anotá la dirección de origen antes y después de R-Casa.",
      "3. Desmarcá el NAT de R-Casa, repetí y explicá el diagnóstico.",
      "Cómo comprobarlo: con el NAT otra vez, la conexión se establece."
    ],
    "servidor-publicado": [
      "Situación: SRV-Web tiene una IP privada detrás de R-Oficina, que publica sus puertos web con una redirección.",
      "Qué hacer:",
      "1. Con Conectar, probá HTTP desde PC-Casa a 192.168.50.10 y a 200.51.3.2. Explicá la diferencia.",
      "2. En las tramas, identificá dónde cambian la dirección de origen y la de destino.",
      "3. Quitá la redirección del puerto 443 en la pestaña NAT de R-Oficina y probá HTTPS y HTTP.",
      "Cómo comprobarlo: al reponerla (Deshacer), las dos conexiones a 200.51.3.2 se establecen."
    ]
  };
  EJEMPLOS.forEach(function (ej) { ej.topologia.enunciado = ENUNCIADOS[ej.id].join("\n"); anotarVelocidades(ej.topologia); });

  function ejemploPorId(id) {
    for (var i = 0; i < EJEMPLOS.length; i++) {
      if (EJEMPLOS[i].id === id) {
        return EJEMPLOS[i];
      }
    }
    return null;
  }

  /* ---------------- Autopruebas ---------------- */

  /* ---------------- Edición: copiar, pegar y ordenar ---------------- */

  // Los equipos elegidos y los cables que los unen entre sí, para pegarlos después.
  function copiarEquipos(topologia, ids) {
    var dentro = {};
    var dispositivos = (topologia.dispositivos || []).filter(function (d) { return ids.indexOf(d.id) >= 0; });
    dispositivos.forEach(function (d) { dentro[d.id] = true; });
    var enlaces = (topologia.enlaces || []).filter(function (e) { return dentro[e.a.dispositivo] && dentro[e.b.dispositivo]; });
    return { dispositivos: clonar(dispositivos), enlaces: clonar(enlaces) };
  }

  // «PC-3» → «PC-4» (o el siguiente libre); «SRV-DNS» → «SRV-DNS-2».
  function nombreLibre(nombre, usados) {
    var m = /^(.*?)(\d+)$/.exec(nombre);
    var base = m ? m[1] : nombre + "-";
    var n = m ? Number(m[2]) + 1 : 2;
    while (usados[(base + n).toLowerCase()]) { n += 1; }
    return base + n;
  }

  function idLibre(base, usados) {
    var limpio = String(base).toLowerCase().replace(/[^a-z0-9]+/g, "") || "eq";
    var id = limpio, n = 1;
    while (usados[id]) { n += 1; id = limpio + "-" + n; }
    usados[id] = true;
    return id;
  }

  // Pega una copia en la red, corrida (dx, dy). Las copias llevan nombres e id nuevos y quedan sin
  // dirección IP ni MAC: dos equipos iguales en la misma red chocarían. Conservan la máscara, la
  // puerta de enlace, el DNS y el resto de la configuración. Devuelve los id nuevos.
  function pegarEquipos(topologia, copia, dx, dy) {
    topologia.dispositivos = topologia.dispositivos || [];
    topologia.enlaces = topologia.enlaces || [];
    var nombres = {}, ids = {}, idsEnlace = {};
    topologia.dispositivos.forEach(function (d) { nombres[String(d.nombre || d.id).toLowerCase()] = true; ids[d.id] = true; });
    topologia.enlaces.forEach(function (e) { idsEnlace[e.id] = true; });
    var nuevoId = {}, nuevos = [];
    (copia.dispositivos || []).forEach(function (original) {
      var d = clonar(original);
      d.nombre = nombreLibre(String(original.nombre || original.id), nombres);
      nombres[d.nombre.toLowerCase()] = true;
      d.id = idLibre(d.nombre, ids);
      nuevoId[original.id] = d.id;
      d.x = Math.round((Number(original.x) || 0) + dx);
      d.y = Math.round((Number(original.y) || 0) + dy);
      (d.interfaces || []).forEach(function (f) {
        f.ip = null; f.mac = null;
        (Array.isArray(f.subinterfaces) ? f.subinterfaces : []).forEach(function (sub) { if (sub) { sub.ip = null; } });
      });
      if (d.bridge) { d.bridge.ip = null; delete d.bridge.mac; }
      topologia.dispositivos.push(d);
      nuevos.push(d.id);
    });
    (copia.enlaces || []).forEach(function (original) {
      var e = clonar(original);
      e.id = idLibre("l" + (topologia.enlaces.length + 1), idsEnlace);
      e.a.dispositivo = nuevoId[original.a.dispositivo];
      e.b.dispositivo = nuevoId[original.b.dispositivo];
      topologia.enlaces.push(e);
    });
    return nuevos;
  }

  // Cuántas líneas tiene el rótulo de un equipo: el nombre, una IP por puerto y la puerta de enlace.
  function lineasRotulo(d) {
    var ips = (d.interfaces || []).filter(function (f) { return f.ip; }).length + (d.bridge && d.bridge.ip ? 1 : 0) +
      subinterfacesVirtuales(d).filter(function (f) { return f.ip; }).length;
    return 1 + Math.max(1, ips) + (d.gateway ? 1 : 0);
  }

  // Ordena la red por niveles, desde internet (o desde el router más conectado) hacia los equipos:
  // cada nivel es una fila. Sólo cambia posiciones; un enlace inalámbrico queda dentro del alcance.
  function ordenarTopologia(topologia, alcance) {
    var lista = topologia.dispositivos || [];
    if (!lista.length) { return; }
    var ESP_X = 190, ALTO_LINEA = 17, BASE_FILA = 100;
    var vecinos = {}, porId = {};
    lista.forEach(function (d) { vecinos[d.id] = []; porId[d.id] = d; });
    alcance = alcance || 250;
    function distancia(a, b) { return Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2)); }
    // Qué enlaces inalámbricos estaban en alcance antes de ordenar: después tienen que seguir igual.
    var inalambricos = (topologia.enlaces || []).filter(function (e) {
      return e.tipo === "wireless" && porId[e.a.dispositivo] && porId[e.b.dispositivo];
    }).map(function (e) {
      return { a: porId[e.a.dispositivo], b: porId[e.b.dispositivo], enAlcance: distancia(porId[e.a.dispositivo], porId[e.b.dispositivo]) <= alcance };
    });
    (topologia.enlaces || []).forEach(function (e) {
      if (!vecinos[e.a.dispositivo] || !vecinos[e.b.dispositivo]) { return; }
      vecinos[e.a.dispositivo].push(e.b.dispositivo);
      vecinos[e.b.dispositivo].push(e.a.dispositivo);
    });
    function peso(d) {
      if (d.tipo === "internet") { return 4; }
      if (d.tipo === "router" && d.modelo !== "ont") { return 3; }
      if (d.tipo === "switch-l2") { return 2; }
      return 1;
    }
    var porX = lista.slice().sort(function (a, b) { return (a.x - b.x) || (a.y - b.y); });
    var visto = {}, componentes = [];
    porX.slice().sort(function (a, b) { return (peso(b) - peso(a)) || (vecinos[b.id].length - vecinos[a.id].length); }).forEach(function (raiz) {
      if (visto[raiz.id]) { return; }
      // Varias nubes en la misma red (dos sitios): todas arrancan en la fila de arriba.
      var filas = [[]], cola = [], nivel = {};
      var raices = [raiz];
      if (raiz.tipo === "internet") {
        var alcanzables = {}, pila = [raiz.id];
        while (pila.length) {
          var x = pila.pop();
          if (alcanzables[x]) { continue; }
          alcanzables[x] = true;
          pila = pila.concat(vecinos[x]);
        }
        raices = porX.filter(function (d) { return d.tipo === "internet" && alcanzables[d.id]; });
      }
      raices.forEach(function (r) { visto[r.id] = true; nivel[r.id] = 0; filas[0].push(r.id); cola.push(r.id); });
      while (cola.length) {
        var id = cola.shift();
        var hijos = vecinos[id].filter(function (v) { return !visto[v]; })
          .sort(function (a, b) { return (porId[a].x - porId[b].x) || (porId[a].y - porId[b].y); });
        hijos.forEach(function (h) {
          if (visto[h]) { return; }
          visto[h] = true;
          nivel[h] = nivel[id] + 1;
          (filas[nivel[h]] = filas[nivel[h]] || []).push(h);
          cola.push(h);
        });
      }
      componentes.push(filas);
    });
    var x0 = 0;
    componentes.forEach(function (filas) {
      var ancho = Math.max.apply(null, filas.map(function (f) { return f.length; })) * ESP_X;
      var y = 0;
      filas.forEach(function (fila) {
        var inicio = x0 + (ancho - fila.length * ESP_X) / 2 + ESP_X / 2;
        fila.forEach(function (id, i) { porId[id].x = Math.round((inicio + i * ESP_X) / 10) * 10; porId[id].y = y; });
        y += BASE_FILA + ALTO_LINEA * Math.max.apply(null, fila.map(function (id) { return lineasRotulo(porId[id]); }));
      });
      x0 += ancho + ESP_X / 2;
    });
    // Un enlace inalámbrico que estaba en alcance sigue en alcance, y uno que no lo estaba (un D17
    // armado a propósito) sigue sin estarlo. Siempre se mueve al cliente: el extremo con menos enlaces
    // inalámbricos, para no sacar de alcance al resto de la celda.
    var cuantos = {};
    inalambricos.forEach(function (w) { cuantos[w.a.id] = (cuantos[w.a.id] || 0) + 1; cuantos[w.b.id] = (cuantos[w.b.id] || 0) + 1; });
    var limite = alcance * 0.9;
    for (var vuelta = 0; vuelta < 4; vuelta++) {
      var cambio = false;
      inalambricos.forEach(function (w) {
        var dist = distancia(w.a, w.b);
        if (w.enAlcance ? dist <= limite : dist > alcance * 1.1) { return; }
        cambio = true;
        var lejos = (cuantos[w.a.id] || 0) <= (cuantos[w.b.id] || 0) ? w.a : w.b, cerca = lejos === w.a ? w.b : w.a;
        ubicar(lejos, cerca, w.enAlcance ? limite * 0.85 : alcance * 1.3, Math.max(dist, 1));
      });
      if (!cambio) { break; }
    }
    function ubicar(lejos, cerca, radio, dist) {
      // El primer lugar libre alrededor del punto de acceso, empezando por debajo y hacia donde estaba.
      var libre = function (x, y) {
        return lista.every(function (o) { return o === lejos || Math.abs(o.x - x) >= 170 || Math.abs(o.y - y) >= 110; });
      };
      var haciaDerecha = lejos.x >= cerca.x ? 1 : -1;
      var elegido = null;
      [90, 60, 120, 30, 150, 0, 180, 210, 330, 270].some(function (g) {
        var ang = (haciaDerecha > 0 ? g : 180 - g) * Math.PI / 180;
        var x = Math.round((cerca.x + radio * Math.cos(ang)) / 10) * 10, y = Math.round((cerca.y + radio * Math.sin(ang)) / 10) * 10;
        if (libre(x, y)) { elegido = { x: x, y: y }; }
        return !!elegido;
      });
      if (!elegido) {
        var f = radio / dist;
        elegido = { x: Math.round((cerca.x + (lejos.x - cerca.x) * f) / 10) * 10, y: Math.round((cerca.y + (lejos.y - cerca.y) * f) / 10) * 10 };
      }
      lejos.x = elegido.x; lejos.y = elegido.y;
    }
  }

  function autopruebas() {
    var total = 0;
    var pasadas = 0;
    var fallos = [];

    function comparar(nombre, obtenido, esperado) {
      total += 1;
      var a = JSON.stringify(obtenido);
      var b = JSON.stringify(esperado);
      if (a === b) {
        pasadas += 1;
      } else {
        fallos.push({ nombre: nombre, esperado: esperado, obtenido: obtenido });
      }
    }

    function contieneCodigo(errores, codigo) {
      for (var i = 0; i < errores.length; i++) {
        if (JSON.stringify(errores[i]).indexOf(codigo) >= 0) {
          return true;
        }
      }
      return false;
    }

    var basica = ejemploPorId("basica").topologia;
    var dosSubredes = ejemploPorId("dos-subredes").topologia;
    var complejo = ejemploPorId("complejo").topologia;
    var roto = ejemploPorId("complejo-roto").topologia;

    // Las cuatro topologías de ejemplo pasan la validación.
    comparar("valida basica", validarTopologia(basica).ok, true);
    comparar("valida dos-subredes", validarTopologia(dosSubredes).ok, true);
    comparar("valida complejo", validarTopologia(complejo).ok, true);
    comparar("valida complejo-roto", validarTopologia(roto).ok, true);

    // Dos sitios por internet (SRE-1031): la casa llega al servidor de la
    // oficina cruzando de una nube a la otra.
    var dosSitios = ejemploPorId("dos-sitios").topologia;
    comparar("valida dos-sitios", validarTopologia(dosSitios).ok, true);
    var webOficina = Motor.conectar(Motor.crearEstado(clonar(dosSitios)), "pc-casa", "203.0.113.10", "tcp", 80);
    comparar("dos-sitios: la casa se conecta al servidor web de la oficina",
      [webOficina.exito, webOficina.tramas.some(function (t) { return t.medio === "internet"; })], [true, true]);

    // Servidor publicado (SRE-1021): se entra por la IP pública del router.
    var publicado = ejemploPorId("servidor-publicado").topologia;
    comparar("valida servidor-publicado", validarTopologia(publicado).ok, true);
    var porRedireccion = Motor.conectar(Motor.crearEstado(clonar(publicado)), "pc-casa", "200.51.3.2", "tcp", 80);
    comparar("servidor-publicado: la casa entra por la IP pública y la atiende SRV-Web",
      [porRedireccion.exito, porRedireccion.socket && porRedireccion.socket.redirigidoA], [true, "192.168.50.10:80"]);
    var sinRedir = clonar(publicado);
    sinRedir.escenario = { fallas: [{ tipo: "redireccion-faltante", dispositivo: "r-oficina", protocolo: "tcp", puerto: 80 }] };
    var conFallaRedir = Motor.conectar(Motor.crearEstado(aplicarFallas(sinRedir)), "pc-casa", "200.51.3.2", "tcp", 80);
    comparar("falla redireccion-faltante: el router no escucha en el 80 (D31)", conFallaRedir.diagnostico && conFallaRedir.diagnostico.codigo, "D31");
    comparar("falla redireccion-faltante: el 443 sigue redirigido",
      Motor.conectar(Motor.crearEstado(aplicarFallas(sinRedir)), "pc-casa", "200.51.3.2", "tcp", 443).exito, true);
    var ofiRedir = nuevaFalla(publicado, "redireccion-faltante");
    comparar("editor: la falla nueva elige el router con redirecciones y la primera",
      [ofiRedir.dispositivo, ofiRedir.protocolo, ofiRedir.puerto], ["r-oficina", "tcp", 80]);
    comparar("editor: una redirección que no existe se informa",
      problemasItem(publicado, { tipo: "redireccion-faltante", dispositivo: "r-oficina", protocolo: "udp", puerto: 53 }, TIPOS_FALLA, "falla"),
      ["R-Oficina no redirige UDP 53: la falla no cambiaría nada."]);
    var malas = clonar(publicado);
    malas.dispositivos.forEach(function (d) { if (d.id === "r-oficina") { d.redirecciones.push({ protocolo: "icmp", puerto: 0, ipInterna: "x", puertoInterno: 70000 }); } });
    comparar("redirecciones inválidas: cuatro errores",
      validarTopologia(malas).errores.filter(function (e) { return e.campo.indexOf(".redirecciones[2]") >= 0; }).length, 4);
    var desafioRedir = clonar(publicado);
    vaciarDireccionamiento(desafioRedir);
    comparar("desafío: se borran las redirecciones con el direccionamiento",
      desafioRedir.dispositivos.filter(function (d) { return d.id === "r-oficina"; })[0].redirecciones, []);

    // Ping dentro de la misma subred en las tres sanas.
    comparar("ping basica misma subred", Motor.ping(Motor.crearEstado(basica), "pc1", "192.168.1.20").exito, true);
    comparar("ping dos-subredes misma subred", Motor.ping(Motor.crearEstado(dosSubredes), "pc1", "192.168.1.20").exito, true);
    comparar("ping complejo wifi misma subred", Motor.ping(Motor.crearEstado(complejo), "pc-wifi", "10.45.7.20").exito, true);
    // Y el punta a punta de referencia: Administración al servidor.
    comparar("ping complejo admin a servidor", Motor.ping(Motor.crearEstado(complejo), "pc-admin", "10.45.7.122").exito, true);

    // Id duplicado: el mensaje nombra el id.
    (function () {
      var copia = clonar(basica);
      copia.dispositivos.push(clonar(copia.dispositivos[0]));
      var res = validarTopologia(copia);
      comparar("id duplicado no pasa", res.ok, false);
      comparar("id duplicado nombra el id", contieneCodigo(res.errores, "pc1"), true);
    })();

    // Una interfaz en dos enlaces.
    (function () {
      var copia = clonar(basica);
      copia.enlaces.push({
        id: "l-extra",
        a: { dispositivo: "pc1", interfaz: "eth0" },
        b: { dispositivo: "pc2", interfaz: "eth0" },
        tipo: "ethernet",
        estado: "up",
        velocidadMbps: 100,
        retardoMs: 1
      });
      comparar("interfaz en dos enlaces no pasa", validarTopologia(copia).ok, false);
    })();

    // Fibra entre dos interfaces ethernet.
    (function () {
      var copia = clonar(basica);
      copia.enlaces[0].tipo = "fibra";
      var res = validarTopologia(copia);
      comparar("fibra contra ethernet no pasa", res.ok, false);
      comparar("fibra contra ethernet habla de medios", contieneCodigo(res.errores, "tipo de cable"), true);
    })();

    // Importar sintaxis rota: sin excepción, con mensaje.
    (function () {
      var res = importar("{ esto no es json");
      comparar("importar roto ok false", res.ok, false);
      comparar("importar roto trae mensaje", res.errores.length > 0, true);
      comparar("importar roto topologia nula", res.topologia, null);
    })();

    // Exportar e importar el complejo reproduce el original.
    (function () {
      var texto = exportar(complejo);
      var res = importar(texto);
      comparar("roundtrip ok", res.ok, true);
      // Vuelve igual, más la anotación de con qué versión se exportó.
      var esperado = clonar(complejo);
      esperado.generador = "OpenRedLab " + VERSION_APP;
      comparar("roundtrip equivalente", JSON.stringify(res.topologia), JSON.stringify(esperado));
    })();

    // Exportar para alumno: sin clave fallas y con fallas aplicadas.
    (function () {
      var textoAlumno = exportarParaAlumno(roto);
      comparar("alumno sin clave fallas", textoAlumno.indexOf("\"fallas\"") < 0, true);
      var parsed = JSON.parse(textoAlumno);
      var pcAdmin = buscarDispositivo(parsed, "pc-admin");
      comparar("alumno con gateway roto aplicado", pcAdmin.gateway, "10.45.7.200");
      comparar("alumno con enlace caido aplicado", buscarEnlace(parsed, "l-srv-r2").estado, "down");
      var r1 = buscarDispositivo(parsed, "r1");
      var quedaRuta = r1.rutas.some(function (r) { return r.destino === "10.45.7.120" && r.prefijo === 29; });
      comparar("alumno con ruta faltante aplicada", quedaRuta, false);
      comparar("alumno conserva objetivos", Array.isArray(parsed.escenario.objetivos) && parsed.escenario.objetivos.length === 2, true);
    })();

    // aplicarFallas no muta el original.
    (function () {
      var antes = JSON.stringify(roto);
      var aplicada = aplicarFallas(roto);
      comparar("aplicarFallas no muta", JSON.stringify(roto), antes);
      comparar("aplicarFallas sí cambia la copia", JSON.stringify(aplicada) === antes, false);
    })();

    // verificarObjetivos sobre el roto sin reparar: al menos uno no cumple, con código.
    (function () {
      var estadoRoto = Motor.crearEstado(aplicarFallas(roto));
      var res = verificarObjetivos(estadoRoto, roto.escenario.objetivos);
      comparar("objetivos roto orden y largo", res.length, 2);
      var algunoFalla = res.some(function (r) { return !r.cumple; });
      comparar("objetivos roto al menos uno no cumple", algunoFalla, true);
      var primero = res[0];
      comparar("objetivos roto primero no cumple", primero.cumple, false);
      comparar("objetivos roto primero con codigo", typeof primero.codigo === "string" && primero.codigo.length > 0, true);
    })();

    // Objetivos que exigen la causa de la falla, y validación de reglas.
    (function () {
      var t = JSON.parse(JSON.stringify(complejo));
      var r1 = buscarDispositivo(t, "r1");
      r1.reglas = [{ accion: "bloquear", origen: "10.45.7.0/26", destino: "10.45.7.96/27" }];
      var objetivos = [
        { tipo: "ping", origen: "pc-wifi", destino: "10.45.7.122", esperado: "falla", codigo: "D27" },
        { tipo: "ping", origen: "pc-wifi", destino: "10.45.7.122", esperado: "falla", codigo: "D11" },
        { tipo: "ping", origen: "pc-admin", destino: "10.45.7.122", esperado: "exito" }
      ];
      var res = verificarObjetivos(Motor.crearEstado(t), objetivos);
      comparar("objetivo con código: cumple con la causa pedida", res[0].cumple, true);
      comparar("objetivo con código: otra causa no cumple", res[1].cumple, false);
      comparar("objetivo con código: informa el título", typeof res[1].titulo === "string", true);
      comparar("objetivo de éxito con reglas cargadas", res[2].cumple, true);
      comparar("reglas válidas: la topología valida", validarTopologia(t).ok, true);
      r1.reglas.push({ accion: "tirar", origen: "10.45.7.0", destino: "cualquiera" });
      comparar("reglas inválidas: tres errores", validarTopologia(t).errores.filter(function (e) {
        return e.campo.indexOf(".reglas[1]") >= 0;
      }).length, 3);
    })();

    // verificarObjetivos sobre el complejo sano: todos cumplidos.
    (function () {
      var estadoSano = Motor.crearEstado(complejo);
      var res = verificarObjetivos(estadoSano, roto.escenario.objetivos);
      var todos = res.every(function (r) { return r.cumple; });
      comparar("objetivos sano todos cumplidos", todos, true);
    })();

    // Modo desafío: todas las pruebas trabajan sobre el complejo con los
    // equipos realmente direccionados. Una prueba sin equipos con IP no
    // prueba el modo desafío (así sobrevivió el defecto de la clave
    // requerimientos).
    function poner(topo, entrada, ip, prefijo, gateway) {
      var partes = entrada.split(":");
      var disp = buscarDispositivo(topo, partes[0]);
      var iface = partes[1] ? buscarInterfaz(disp, partes[1]) : disp.interfaces[0];
      iface.ip = ip;
      iface.prefijo = prefijo;
      iface.habilitada = ip !== null;
      if (gateway !== undefined) {
        disp.gateway = gateway;
      }
    }
    function disenoCorrecto() {
      var topo = topologiaDesafioComplejo();
      poner(topo, "r1:wlan0", "10.45.7.1", 26);
      poner(topo, "pc-wifi:wlan0", "10.45.7.10", 26, "10.45.7.1");
      poner(topo, "iot1:wlan0", "10.45.7.20", 26, "10.45.7.1");
      poner(topo, "r1:g0/0", "10.45.7.65", 27);
      poner(topo, "pc-admin:eth0", "10.45.7.66", 27, "10.45.7.65");
      poner(topo, "r1:g0/1", "10.45.7.97", 28);
      poner(topo, "cam1:eth0", "10.45.7.100", 28, "10.45.7.97");
      poner(topo, "r2:g0/0", "10.45.7.121", 29);
      poner(topo, "srv1:eth0", "10.45.7.122", 29, "10.45.7.121");
      poner(topo, "r1:fib0", "10.45.7.129", 30);
      poner(topo, "r2:fib0", "10.45.7.130", 30);
      return topo;
    }
    function informeDe(topo) {
      return verificarDesafio(topo, topo.escenario);
    }
    function sectorDe(informe, nombre) {
      for (var k = 0; k < informe.porSector.length; k++) {
        if (informe.porSector[k].sector === nombre) { return informe.porSector[k]; }
      }
      return null;
    }
    function dice(sector, texto) {
      return !!sector && JSON.stringify(sector.hallazgos).indexOf(texto) >= 0;
    }

    comparar("desafío ejemplo valida", validarTopologia(topologiaDesafioComplejo()).ok, true);

    (function () {
      var inf = informeDe(topologiaDesafioComplejo());
      comparar("desafío con requerimientos: un informe por sector", inf.porSector.length, 5);
      comparar("desafío sin direccionar: todos con error",
        inf.porSector.every(function (x) { return dice(x, "tiene IP todavía"); }), true);
    })();

    (function () {
      var inf = informeDe(disenoCorrecto());
      comparar("desafío diseño correcto sin errores", inf.resumen.errores, 0);
      comparar("desafío diseño correcto sin advertencias", inf.resumen.advertencias, 0);
    })();

    (function () {
      // El router de Cámaras en .41/28: la subred pensada arranca en .40.
      var topo = disenoCorrecto();
      poner(topo, "r1:g0/1", "10.45.7.41", 28);
      poner(topo, "cam1:eth0", "10.45.7.42", 28, "10.45.7.41");
      var cam = sectorDe(informeDe(topo), "Cámaras (CCTV)");
      comparar("desafío desalineada da error", cam.ok, false);
      comparar("desafío desalineada menciona el múltiplo", dice(cam, "no es múltiplo de 16"), true);
      comparar("desafío desalineada no da la respuesta", dice(cam, "10.45.7.32/28"), false);
    })();

    (function () {
      // Servidores en .104/29, adentro de Cámaras .96/28.
      var topo = disenoCorrecto();
      poner(topo, "r2:g0/0", "10.45.7.105", 29);
      poner(topo, "srv1:eth0", "10.45.7.106", 29, "10.45.7.105");
      var inf = informeDe(topo);
      comparar("desafío solape en Cámaras", dice(sectorDe(inf, "Cámaras (CCTV)"), "Se superpone"), true);
      comparar("desafío solape en Servidores", dice(sectorDe(inf, "Servidores"), "Se superpone"), true);
    })();

    (function () {
      var topo = disenoCorrecto();
      poner(topo, "r1:g0/0", "10.45.7.65", 28);
      poner(topo, "pc-admin:eth0", "10.45.7.66", 28, "10.45.7.65");
      comparar("desafío prefijo insuficiente",
        dice(sectorDe(informeDe(topo), "Administración"), "alcanza para 14 equipos"), true);
    })();

    (function () {
      var topo = disenoCorrecto();
      poner(topo, "pc-admin:eth0", "10.45.7.64", 27, "10.45.7.65");
      comparar("desafío IP no asignable",
        dice(sectorDe(informeDe(topo), "Administración"), "es la dirección de red"), true);
    })();

    (function () {
      var topo = disenoCorrecto();
      buscarDispositivo(topo, "pc-admin").gateway = "10.45.7.97";
      comparar("desafío gateway fuera de su subred",
        dice(sectorDe(informeDe(topo), "Administración"), "está fuera de su subred"), true);
    })();

    (function () {
      var topo = disenoCorrecto();
      poner(topo, "iot1:wlan0", "10.45.7.70", 26, "10.45.7.1");
      comparar("desafío sector inconsistente",
        dice(sectorDe(informeDe(topo), "Wi-Fi de huéspedes"), "no están en la misma subred"), true);
    })();

    (function () {
      var topo = disenoCorrecto();
      poner(topo, "srv1:eth0", null, 24, null);
      poner(topo, "r2:g0/0", null, 24);
      comparar("desafío sector sin direccionar",
        dice(sectorDe(informeDe(topo), "Servidores"), "tiene IP todavía"), true);
    })();

    (function () {
      // Administración a medias: la PC tiene IP y el puerto del router no.
      var topo = disenoCorrecto();
      poner(topo, "r1:g0/0", null, 24);
      var adm = sectorDe(informeDe(topo), "Administración");
      comparar("desafío sector a medias da error", adm.ok, false);
      comparar("desafío sector a medias nombra al router", dice(adm, "R1, puerto g0/0 todavía no tiene IP"), true);
    })();

    (function () {
      // Sólo el sector Wi-Fi, con un /24 entero para 60 hosts.
      var topo = disenoCorrecto();
      poner(topo, "r1:wlan0", "10.45.7.1", 24);
      poner(topo, "pc-wifi:wlan0", "10.45.7.10", 24, "10.45.7.1");
      poner(topo, "iot1:wlan0", "10.45.7.20", 24, "10.45.7.1");
      var soloWifi = { bloqueBase: "10.45.7.0/24", requerimientos: [topo.escenario.requerimientos[0]] };
      var inf = verificarDesafio(topo, soloWifi);
      comparar("desafío /24 para 60 hosts no es error", inf.resumen.errores, 0);
      comparar("desafío /24 para 60 hosts advierte", inf.resumen.advertencias, 1);
    })();

    // Diseño libre: los sectores salen de la red, sin enunciado.
    (function () {
      var inf = verificarDiseno(topologiaComplejo());
      comparar("diseño libre detecta los sectores del complejo",
        inf.porSector.map(function (x) { return x.sector; }),
        ["R1 wlan0", "R1 g0/0 · SW-Admin", "R1 g0/1 · SW-Cámaras", "Enlace R1 — R2", "R2 g0/0 · SW-Servidores"]);
      comparar("diseño libre del complejo sin errores", inf.resumen.errores, 0);
      comparar("diseño libre de una LAN sin router",
        verificarDiseno(topologiaBasica()).porSector.map(function (x) { return x.sector; }), ["Red de PC-1 · SW1"]);
    })();

    (function () {
      var topo = topologiaComplejo();
      poner(topo, "r1:g0/1", "10.45.7.41", 28);
      poner(topo, "cam1:eth0", "10.45.7.42", 28, "10.45.7.41");
      var cam = sectorDe(verificarDiseno(topo), "R1 g0/1 · SW-Cámaras");
      comparar("diseño libre marca la desalineada", dice(cam, "no es múltiplo de 16"), true);
    })();

    (function () {
      // En un enlace entre routers, la referencia es la IP más baja.
      var topo = topologiaComplejo();
      poner(topo, "r1:fib0", "10.45.7.130", 30);
      poner(topo, "r2:fib0", "10.45.7.129", 30);
      comparar("diseño libre: enlace con la IP baja en el segundo router",
        sectorDe(verificarDiseno(topo), "Enlace R1 — R2").ok, true);
    })();

    (function () {
      var topo = topologiaComplejo();
      comparar("diseño libre sin bloque no lo exige", dice(sectorDe(verificarDiseno(topo), "R1 wlan0"), "bloque"), false);
      topo.escenario = { diseno: { bloqueBase: "192.168.0.0/24", hosts: { "r1:g0/0": 40 } } };
      var inf = verificarDiseno(topo);
      comparar("diseño libre con bloque ajeno", dice(sectorDe(inf, "R1 wlan0"), "se sale del bloque"), true);
      comparar("diseño libre con hosts pedidos", dice(sectorDe(inf, "R1 g0/0 · SW-Admin"), "el sector necesita 40"), true);
    })();

    // VLAN: formato, validación y subinterfaces (SRE-1740).
    (function () {
      // dos-subredes con un troncal: pc1 en la VLAN 10, pc2 en la 20 y r1 con una subinterfaz de cada una.
      function vlanMini(cambio) {
        var t = clonar(ejemploPorId("dos-subredes").topologia);
        var pc1 = buscarDispositivo(t, "pc1"), pc2 = buscarDispositivo(t, "pc2"), sw1 = buscarDispositivo(t, "sw1"), r1 = buscarDispositivo(t, "r1");
        pc1.interfaces[0].ip = "192.168.10.11"; pc1.interfaces[0].prefijo = 24; pc1.gateway = "192.168.10.1";
        pc2.interfaces[0].ip = "192.168.20.12"; pc2.interfaces[0].prefijo = 24; pc2.gateway = "192.168.20.1";
        sw1.interfaces[0].vlan = { modo: "acceso", id: 10 };
        sw1.interfaces[1].vlan = { modo: "acceso", id: 20 };
        sw1.interfaces[2].vlan = { modo: "troncal", permitidas: [10, 20], nativa: 1 };
        r1.interfaces[0].ip = null;
        r1.interfaces[0].subinterfaces = [{ vlan: 10, ip: "192.168.10.1", prefijo: 24 }, { vlan: 20, ip: "192.168.20.1", prefijo: 24 }];
        t.vlanes = [{ id: 10, nombre: "Administración" }, { id: 20, nombre: "Ventas" }];
        if (cambio) { cambio(t, pc1, sw1, r1); }
        return t;
      }
      function errores(cambio) { return validarTopologia(vlanMini(cambio)).errores.map(function (e) { return e.campo; }); }
      var sana = vlanMini();
      comparar("vlan: una red con VLAN, troncal y subinterfaces valida", validarTopologia(sana).ok, true);
      comparar("vlan: el formato no sube de versión y viaja al exportar e importar",
        [VERSION_FORMATO, sana.version, JSON.stringify(importar(exportar(sana)).topologia.vlanes) === JSON.stringify(sana.vlanes),
          JSON.stringify(buscarDispositivo(importar(exportar(sana)).topologia, "r1").interfaces[0].subinterfaces) === JSON.stringify(buscarDispositivo(sana, "r1").interfaces[0].subinterfaces),
          JSON.stringify(buscarDispositivo(importar(exportar(sana)).topologia, "sw1").interfaces[2].vlan) === JSON.stringify(buscarDispositivo(sana, "sw1").interfaces[2].vlan)],
        [1, 1, true, true, true]);
      comparar("vlan: las subinterfaces son interfaces con IP, y el router sin IP en el puerto sigue presentándose",
        [subinterfacesVirtuales(buscarDispositivo(sana, "r1")).map(function (f) { return f.id; }),
          primeraIpDe(buscarDispositivo(vlanMini(function (t, pc1, sw1, r1) { r1.interfaces[1].ip = null; }), "r1")).interfaz.id],
        [["g0/0.10", "g0/0.20"], "g0/0.10"]);
      comparar("vlan: las IP de las subinterfaces se sugieren como destino",
        sugerenciasDestino(sana).filter(function (x) { return /g0\/0\./.test(x.texto); }).map(function (x) { return x.valor; }), ["192.168.10.1", "192.168.20.1"]);
      comparar("vlan: y se simula entre las dos VLAN por el router",
        [Motor.ping(Motor.crearEstado(sana), "pc1", "192.168.20.12").exito, Motor.ping(Motor.crearEstado(sana), "pc2", "192.168.10.11").exito], [true, true]);

      comparar("vlan: un id de acceso fuera de rango es un error",
        [errores(function (t, pc1, sw1) { sw1.interfaces[0].vlan.id = 0; }), errores(function (t, pc1, sw1) { sw1.interfaces[0].vlan.id = 4095; })],
        [["dispositivos.sw1.interfaces.fa0/1.vlan.id"], ["dispositivos.sw1.interfaces.fa0/1.vlan.id"]]);
      comparar("vlan: un troncal con la lista vacía, con una VLAN inválida o con una nativa inválida es un error",
        [errores(function (t, pc1, sw1) { sw1.interfaces[2].vlan.permitidas = []; }), errores(function (t, pc1, sw1) { sw1.interfaces[2].vlan.permitidas = [10, 5000]; }),
          errores(function (t, pc1, sw1) { sw1.interfaces[2].vlan.nativa = 4095; })],
        [["dispositivos.sw1.interfaces.fa0/3.vlan.permitidas"], ["dispositivos.sw1.interfaces.fa0/3.vlan.permitidas"], ["dispositivos.sw1.interfaces.fa0/3.vlan.nativa"]]);
      comparar("vlan: un modo que no existe y una VLAN que no es un objeto son errores",
        [errores(function (t, pc1, sw1) { sw1.interfaces[0].vlan.modo = "hibrido"; }), errores(function (t, pc1, sw1) { sw1.interfaces[0].vlan = 10; })],
        [["dispositivos.sw1.interfaces.fa0/1.vlan.modo"], ["dispositivos.sw1.interfaces.fa0/1.vlan"]]);
      comparar("vlan: sólo los puertos de un switch tienen VLAN, no los de una PC ni los de un hub",
        [errores(function (t, pc1) { pc1.interfaces[0].vlan = { modo: "acceso", id: 10 }; }),
          errores(function (t, pc1, sw1) { cambiarModelo(t, "sw1", "hub"); buscarDispositivo(t, "sw1").interfaces.slice(0, 3).forEach(function (f) { f.vlan = { modo: "acceso", id: 10 }; }); })],
        [["dispositivos.pc1.interfaces.eth0.vlan"], ["dispositivos.sw1.interfaces.fa0/1.vlan", "dispositivos.sw1.interfaces.fa0/2.vlan", "dispositivos.sw1.interfaces.fa0/3.vlan"]]);
      var msgPc = validarTopologia(vlanMini(function (t, pc1) { pc1.interfaces[0].vlan = { modo: "acceso", id: 10 }; })).errores[0].mensaje;
      comparar("vlan: el mensaje nombra el equipo y el puerto", [/eth0/.test(msgPc), /pc1/.test(msgPc)], [true, true]);

      comparar("subinterfaces: dos de la misma VLAN en un puerto, una VLAN inválida y un puerto que ya se llama así son errores",
        [errores(function (t, pc1, sw1, r1) { r1.interfaces[0].subinterfaces.push({ vlan: 10, ip: "192.168.11.1", prefijo: 24 }); }),
          errores(function (t, pc1, sw1, r1) { r1.interfaces[0].subinterfaces[0].vlan = 0; }),
          errores(function (t, pc1, sw1, r1) { r1.interfaces[1].id = "g0/0.10"; t.enlaces.forEach(function (e) { [e.a, e.b].forEach(function (x) { if (x.dispositivo === "r1" && x.interfaz === "g0/1") { x.interfaz = "g0/0.10"; } }); }); })],
        [["dispositivos.r1.interfaces.g0/0.subinterfaces[2].vlan"], ["dispositivos.r1.interfaces.g0/0.subinterfaces[0].vlan"], ["dispositivos.r1.interfaces.g0/0.subinterfaces[0].vlan"]]);
      comparar("subinterfaces: IP, prefijo y NAT inválidos son errores",
        errores(function (t, pc1, sw1, r1) { var s = r1.interfaces[0].subinterfaces[0]; s.ip = "300.1.1.1"; s.prefijo = 40; s.nat = "si"; }),
        ["dispositivos.r1.interfaces.g0/0.subinterfaces[0].ip", "dispositivos.r1.interfaces.g0/0.subinterfaces[0].prefijo", "dispositivos.r1.interfaces.g0/0.subinterfaces[0].nat"]);
      comparar("subinterfaces: una lista mal formada, una subinterfaz que no es un objeto y las de una PC son errores",
        [errores(function (t, pc1, sw1, r1) { r1.interfaces[0].subinterfaces = "10"; }), errores(function (t, pc1, sw1, r1) { r1.interfaces[0].subinterfaces.push(7); }),
          errores(function (t, pc1) { pc1.interfaces[0].subinterfaces = [{ vlan: 10, prefijo: 24 }]; })],
        [["dispositivos.r1.interfaces.g0/0.subinterfaces"], ["dispositivos.r1.interfaces.g0/0.subinterfaces[2]"], ["dispositivos.pc1.interfaces.eth0.subinterfaces"]]);
      comparar("subinterfaces: no se pueden en un puerto inalámbrico ni en un puerto del bridge",
        [errores(function (t, pc1, sw1, r1) { buscarInterfaz(r1, "wlan0").subinterfaces = [{ vlan: 10, prefijo: 24 }]; }),
          validarTopologia((function () {
            var m = clonar(ejemploPorId("mikrotik").topologia);
            buscarInterfaz(buscarDispositivo(m, "r1"), "ether2").subinterfaces = [{ vlan: 30, prefijo: 24 }];
            return m;
          })()).errores.map(function (e) { return e.campo; })],
        [["dispositivos.r1.interfaces.wlan0.subinterfaces"], ["dispositivos.r1.interfaces.ether2.subinterfaces"]]);
      var sinLista = clonar(sana); sinLista.dispositivos[3].interfaces[0].subinterfaces = [];
      comparar("subinterfaces: una lista vacía es válida", validarTopologia(sinLista).ok, true);

      comparar("vlanes: la lista mal formada, el número inválido, el repetido y el nombre vacío o largo son errores",
        [errores(function (t) { t.vlanes = "10"; }), errores(function (t) { t.vlanes[0].id = 0; }), errores(function (t) { t.vlanes[1].id = 10; }),
          errores(function (t) { t.vlanes[0].nombre = " "; }), errores(function (t) { t.vlanes[0].nombre = new Array(40).join("x"); }), errores(function (t) { t.vlanes.push(null); })],
        [["vlanes"], ["vlanes[0].id"], ["vlanes[1].id"], ["vlanes[0].nombre"], ["vlanes[0].nombre"], ["vlanes[2]"]]);

      // La entrada de una regla de filtrado puede ser una subinterfaz.
      var conRegla = vlanMini(function (t, pc1, sw1, r1) { r1.reglas = [{ accion: "bloquear", origen: "192.168.20.0/24", destino: "192.168.10.0/24", entrada: "g0/0.20" }]; });
      comparar("subinterfaces: la entrada de una regla puede ser una subinterfaz, y una que no existe no",
        [validarTopologia(conRegla).ok, validarTopologia(vlanMini(function (t, pc1, sw1, r1) {
          r1.reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", entrada: "g0/0.30" }];
        })).errores.map(function (e) { return e.campo; })], [true, ["dispositivos.r1.reglas[0].entrada"]]);
      var reglaOtra = vlanMini(function (t, pc1, sw1, r1) { r1.reglas = [{ accion: "bloquear", origen: "192.168.20.0/24", destino: "192.168.10.0/24", entrada: "g0/0.10" }]; });
      var bloqueado = Motor.ping(Motor.crearEstado(conRegla), "pc2", "192.168.10.11");
      comparar("subinterfaces: el filtro por subinterfaz funciona en el motor (lo que entra por g0/0.20 se bloquea; una regla de otra entrada no)",
        [bloqueado.exito, bloqueado.diagnostico.codigo, Motor.ping(Motor.crearEstado(reglaOtra), "pc2", "192.168.10.11").exito], [false, "D27", true]);
      comparar("subinterfaces: una subinterfaz aparece entre las opciones de «entra por» de una regla",
        opcionesCampo(conRegla, { dispositivo: "r1", regla: conRegla.dispositivos[3].reglas[0] }, { clave: "regla.entrada", clase: "interfaz" })
          .map(function (o) { return o.parche["regla.entrada"]; }).filter(function (v) { return /\./.test(v); }), ["g0/0.10", "g0/0.20"]);

      // Lo que se escribe en los campos de VLAN del editor.
      comparar("editor de VLAN: «10,20,30-35» se lee como lista, ordenada y sin repetidas",
        [leerVlanes("10,20,30-35"), leerVlanes(" 20 , 10,10 "), leerVlanes("5-7 9")],
        [{ lista: [10, 20, 30, 31, 32, 33, 34, 35] }, { lista: [10, 20] }, { lista: [5, 6, 7, 9] }]);
      comparar("editor de VLAN: vacío y «todas» son sin lista, las que no se entienden dan el motivo",
        [leerVlanes(""), leerVlanes("Todas"), leerVlanes("10,abc").error, leerVlanes("0").error, leerVlanes("4095").error, leerVlanes("30-20").error, leerVlanes("1-").error],
        [{ lista: null }, { lista: null }, "Escribí VLAN de 1 a 4094 separadas por comas, por ejemplo 10,20,30-35 (o «todas»).",
          "Escribí VLAN de 1 a 4094 separadas por comas, por ejemplo 10,20,30-35 (o «todas»).",
          "Escribí VLAN de 1 a 4094 separadas por comas, por ejemplo 10,20,30-35 (o «todas»).",
          "Escribí VLAN de 1 a 4094 separadas por comas, por ejemplo 10,20,30-35 (o «todas»).",
          "Escribí VLAN de 1 a 4094 separadas por comas, por ejemplo 10,20,30-35 (o «todas»)."]);
      comparar("editor de VLAN: la lista se escribe con rangos y vuelve a leerse igual",
        [textoVlanes([10, 20, 30, 31, 32]), textoVlanes([1, 2]), textoVlanes([5]), textoVlanes([3, 1, 2, 7]), textoVlanes(null),
          leerVlanes(textoVlanes([10, 20, 30, 31, 32, 99])).lista],
        ["10,20,30-32", "1,2", "5", "1-3,7", "", [10, 20, 30, 31, 32, 99]]);
      comparar("editor de VLAN: un número de VLAN va de 1 a 4094",
        [leerVlan("10"), leerVlan(" 4094 "), leerVlan("0").error, leerVlan("4095").error, leerVlan("").error, leerVlan("1e2").error, leerVlan("-5").error],
        [{ valor: 10 }, { valor: 4094 }, "La VLAN va de 1 a 4094.", "La VLAN va de 1 a 4094.", "La VLAN va de 1 a 4094.", "La VLAN va de 1 a 4094.", "La VLAN va de 1 a 4094."]);

      // Copiar y pegar o duplicar un switch conserva sus VLAN.
      var origenCopia = vlanMini();
      var copiaSw = copiarEquipos(origenCopia, ["sw1"]);
      var destinoCopia = clonar(origenCopia);
      var idNuevo = pegarEquipos(destinoCopia, copiaSw, 40, 40)[0];
      comparar("editor de VLAN: copiar y pegar un switch conserva el modo, la VLAN, las permitidas y la nativa de sus puertos",
        [buscarDispositivo(destinoCopia, idNuevo).interfaces.slice(0, 3).map(function (f) { return f.vlan; }), validarTopologia(destinoCopia).ok],
        [[{ modo: "acceso", id: 10 }, { modo: "acceso", id: 20 }, { modo: "troncal", permitidas: [10, 20], nativa: 1 }], true]);

      // Copiar y pegar un router con subinterfaces: conservan la VLAN y la máscara, pero no la IP.
      var copiaRouter = copiarEquipos(vlanMini(), ["r1"]);
      var pegado = vlanMini();
      var idRouter = pegarEquipos(pegado, copiaRouter, 40, 40)[0];
      comparar("subinterfaces: al copiar y pegar un router conservan la VLAN y la máscara y quedan sin IP, y el original no cambia",
        [buscarDispositivo(pegado, idRouter).interfaces[0].subinterfaces, buscarDispositivo(pegado, "r1").interfaces[0].subinterfaces.map(function (x) { return x.ip; })],
        [[{ vlan: 10, ip: null, prefijo: 24 }, { vlan: 20, ip: null, prefijo: 24 }], ["192.168.10.1", "192.168.20.1"]]);
      comparar("subinterfaces: el rótulo del router cuenta una línea por cada subinterfaz con IP",
        [lineasRotulo(buscarDispositivo(vlanMini(), "r1")), lineasRotulo(buscarDispositivo(vlanMini(function (t, pc1, sw1, r1) { r1.interfaces[0].subinterfaces[0].ip = null; }), "r1"))],
        [1 + 3, 1 + 2]);

      comparar("vlanesEnUso: las de acceso (la 1 si hay puertos de fábrica), las nativas, las permitidas y las de las subinterfaces, sin repetir y ordenadas",
        [Escenarios.vlanesEnUso(oficina()), Escenarios.vlanesEnUso(clonar(ejemploPorId("basica").topologia)),
          Escenarios.vlanesEnUso(vlanMini(function (t, pc1, sw1) { sw1.interfaces[2].vlan = { modo: "troncal", permitidas: [30, 10], nativa: 5 }; }))],
        [[1, 10, 20, 99], [1], [1, 5, 10, 20, 30]]);
      // SRE-1775: un troncal «1-4094» no llena los textos ni los puntitos.
      var todasVlan = [];
      for (var nv = 1; nv <= 4094; nv++) { todasVlan.push(nv); }
      var amplia = vlanMini(function (t, pc1, sw1) { sw1.interfaces[2].vlan = { modo: "troncal", permitidas: todasVlan, nativa: 5 }; });
      var corta = vlanMini(function (t, pc1, sw1) { sw1.interfaces[2].vlan = { modo: "troncal", permitidas: [30, 10], nativa: 5 }; });
      comparar("vlanesAsignadas: las de acceso, las nativas y las de las subinterfaces; lo que sólo figura en una lista de troncal no cuenta",
        [Escenarios.vlanesAsignadas(amplia), Escenarios.vlanesAsignadas(corta), Escenarios.vlanesAsignadas(oficina())],
        [Escenarios.vlanesAsignadas(corta), [1, 5, 10, 20], [1, 10, 20, 99]]);
      comparar("la lista de puertos de un troncal escribe las VLAN como rango",
        Escenarios.opcionesCampo(amplia, { dispositivo: "sw1" }, { clase: "interfaz", filtro: "troncal", clave: "puerto" })
          .map(function (o) { return o.texto; }).filter(function (x) { return x.indexOf("fa0/3 ") === 0; }),
        ["fa0/3 (troncal 1-4094, nativa 5)"]);
      comparar("textoVlanes: una VLAN repetida en un archivo se escribe una sola vez", Escenarios.textoVlanes([12, 10, 10, 11]), "10-12");
      comparar("la lista de puertos dice «ninguna» en un troncal que quedó sin VLAN permitidas",
        Escenarios.opcionesCampo(vlanMini(function (t, pc1, sw1) { sw1.interfaces[2].vlan = { modo: "troncal", permitidas: [], nativa: 5 }; }),
          { dispositivo: "sw1" }, { clase: "interfaz", filtro: "troncal", clave: "puerto" })
          .map(function (o) { return o.texto; }).filter(function (x) { return x.indexOf("fa0/3 ") === 0; }),
        ["fa0/3 (troncal ninguna, nativa 5)"]);
      // Code review: cambiar el modelo con VLAN.
      var aHub = vlanMini(); cambiarModelo(aHub, "sw1", "hub");
      var aOlt = vlanMini(); cambiarModelo(aOlt, "sw1", "olt");
      comparar("cambiar un switch con VLAN a hub o a OLT quita las VLAN y la red sigue siendo válida",
        [validarTopologia(aHub).ok, validarTopologia(aOlt).ok, buscarDispositivo(aHub, "sw1").interfaces.some(function (f) { return f.vlan; })],
        [true, true, false]);
      var aOtro = vlanMini(function (t, pc1, sw1, r1) { r1.reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", entrada: "g0/0.20" }]; });
      cambiarModelo(aOtro, "r1", "8-puertos");
      var rOtro = buscarDispositivo(aOtro, "r1");
      comparar("cambiar el modelo de un router con subinterfaces: la regla que entraba por g0/0.20 sigue a su subinterfaz",
        [rOtro.interfaces[0].id, rOtro.reglas[0].entrada, validarTopologia(aOtro).ok], [rOtro.interfaces[0].id, rOtro.interfaces[0].id + ".20", true]);
      comparar("la subinterfaz sigue al puerto renombrado en las referencias del escenario",
        (function () {
          var t = vlanMini(function (t2, pc1, sw1, r1) { t2.escenario = { modo: "desafio", bloqueBase: "192.168.0.0/16", requerimientos: [{ sector: "Ventas", hosts: 10, dispositivos: ["pc2", "r1:g0/0.20"] }] }; });
          cambiarModelo(t, "r1", "8-puertos");
          return t.escenario.requerimientos[0].dispositivos[1] === "r1:" + buscarDispositivo(t, "r1").interfaces[0].id + ".20";
        })(), true);

      // Fallas de VLAN: puerto en otra VLAN, VLAN fuera del troncal y VLAN nativa distinta.
      function conFalla(falla, cambio) {
        var t = vlanMini(cambio);
        t.escenario = { fallas: [falla] };
        return t;
      }
      function ping(t, desde, ip) { var r = Motor.ping(Motor.crearEstado(aplicarFallas(t)), desde, ip); return [r.exito, r.diagnostico && r.diagnostico.codigo]; }
      function problemas(falla, cambio) { return revisarEscenario(conFalla(falla, cambio)).fallas[0]; }
      var tipos = TIPOS_FALLA.map(function (t) { return t.tipo; });
      comparar("fallas de VLAN: el catálogo suma los tres tipos, cada uno con su equipo, su puerto y su VLAN",
        [tipos.slice(-3), tipoDe(TIPOS_FALLA, "vlan-cambiada").campos.map(function (c) { return c.clave; }),
          tipoDe(TIPOS_FALLA, "vlan-nativa-distinta").campos.map(function (c) { return c.clave; })],
        [["vlan-cambiada", "vlan-no-permitida", "vlan-nativa-distinta"], ["dispositivo", "interfaz", "vlan"], ["dispositivo", "interfaz", "nativa"]]);

      var cambiada = aplicarFallas(conFalla({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 20 }));
      comparar("vlan-cambiada: el puerto de pc1 queda en la VLAN 20 y pc1 no llega a la otra red, con D41 (su puerta de enlace es de la 10)",
        [buscarInterfaz(buscarDispositivo(cambiada, "sw1"), "fa0/1").vlan, ping(conFalla({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 20 }), "pc1", "8.8.8.8")],
        [{ modo: "acceso", id: 20 }, [false, "D41"]]);
      comparar("vlan-cambiada: y con pc2, que ya está en esa VLAN pero en otra red, D15 (mismo switch, subredes distintas)",
        ping(conFalla({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 20 }), "pc1", "192.168.20.12"), [false, "D15"]);
      comparar("vlan-cambiada: sin la falla, pc1 llega",
        Motor.ping(Motor.crearEstado(vlanMini()), "pc1", "192.168.20.12").exito, true);

      var sinDiez = { tipo: "vlan-no-permitida", dispositivo: "sw1", interfaz: "fa0/3", vlan: 10 };
      comparar("vlan-no-permitida: el troncal deja de permitir la 10 y pc1 no llega, con D39",
        [buscarInterfaz(buscarDispositivo(aplicarFallas(conFalla(sinDiez)), "sw1"), "fa0/3").vlan.permitidas, ping(conFalla(sinDiez), "pc1", "192.168.20.12")],
        [[20], [false, "D39"]]);
      var todas = aplicarFallas(conFalla(sinDiez, function (t, pc1, sw1) { sw1.interfaces[2].vlan = { modo: "troncal", nativa: 1 }; }));
      comparar("vlan-no-permitida: un troncal que permitía todas queda con las VLAN que se usan, sin ésa",
        buscarInterfaz(buscarDispositivo(todas, "sw1"), "fa0/3").vlan.permitidas, [1, 20]);

      var otraNativa = aplicarFallas(conFalla({ tipo: "vlan-nativa-distinta", dispositivo: "sw1", interfaz: "fa0/3", nativa: 99 }));
      comparar("vlan-nativa-distinta: el troncal queda con la nativa 99",
        buscarInterfaz(buscarDispositivo(otraNativa, "sw1"), "fa0/3").vlan.nativa, 99);

      comparar("fallas de VLAN: las fallas bien armadas no tienen problemas",
        [problemas(sinDiez), problemas({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 20 }),
          problemas({ tipo: "vlan-nativa-distinta", dispositivo: "sw1", interfaz: "fa0/3", nativa: 99 })], [[], [], []]);
      comparar("fallas de VLAN: un puerto que no es del modo que pide la falla, o que ya está así, no cambia nada",
        [problemas({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/3", vlan: 20 }),
          problemas({ tipo: "vlan-no-permitida", dispositivo: "sw1", interfaz: "fa0/1", vlan: 10 }),
          problemas({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 10 }),
          problemas({ tipo: "vlan-no-permitida", dispositivo: "sw1", interfaz: "fa0/3", vlan: 30 }),
          problemas({ tipo: "vlan-nativa-distinta", dispositivo: "sw1", interfaz: "fa0/3", nativa: 1 })],
        [["El puerto fa0/3 de SW1 no es de acceso, es troncal: la falla no cambiaría nada."],
          ["El puerto fa0/1 de SW1 no es troncal, es de acceso: la falla no cambiaría nada."],
          ["La falla no cambiaría nada en la red."], ["La falla no cambiaría nada en la red."], ["La falla no cambiaría nada en la red."]]);
      comparar("fallas de VLAN: una VLAN inválida, un equipo que no es switch con VLAN y un troncal que se queda sin VLAN se avisan",
        [problemas({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 5000 }),
          problemas({ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 20 }, function (t) { cambiarModelo(t, "sw1", "hub"); }),
          problemas({ tipo: "vlan-no-permitida", dispositivo: "sw1", interfaz: "fa0/3", vlan: 10 }, function (t, pc1, sw1) { sw1.interfaces[2].vlan.permitidas = [10]; }).map(function (m) { return /no permite ninguna VLAN/.test(m); })],
        [["La VLAN va de 1 a 4094."], ["SW1 no es un switch con VLAN (no un hub ni una OLT)."], [true]]);

      comparar("fallas de VLAN: las opciones de puerto son los de acceso con cable (vlan-cambiada) y los troncales (las otras)",
        [opcionesCampo(vlanMini(), { dispositivo: "sw1" }, { clave: "interfaz", clase: "interfaz", filtro: "acceso" }).map(function (o) { return o.parche.interfaz; }),
          opcionesCampo(vlanMini(), { dispositivo: "sw1" }, { clave: "interfaz", clase: "interfaz", filtro: "troncal" }).map(function (o) { return o.parche.interfaz; }),
          opcionesCampo(vlanMini(), { dispositivo: "sw1" }, { clave: "interfaz", clase: "interfaz", filtro: "acceso" }).map(function (o) { return o.texto; })[0]],
        [["fa0/1", "fa0/2"], ["fa0/3"], "fa0/1 (VLAN 10)"]);
      var nueva = nuevaFalla(vlanMini(), "vlan-cambiada");
      comparar("fallas de VLAN: una falla nueva se completa con el primer switch y su primer puerto de acceso, y se lee en la lista",
        [nueva.dispositivo, nueva.interfaz, textoFalla(vlanMini(), { tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 20 }),
          textoFalla(vlanMini(), sinDiez), textoFalla(vlanMini(), { tipo: "vlan-nativa-distinta", dispositivo: "sw1", interfaz: "fa0/3", nativa: 99 })],
        ["sw1", "fa0/1", "Puerto en otra VLAN · SW1 fa0/1 pasa a la VLAN 20", "VLAN fuera del troncal · SW1 fa0/3 deja de permitir la VLAN 10",
          "VLAN nativa distinta · SW1 fa0/3 con la VLAN nativa 99"]);

      // El ejemplo «Oficina con VLAN»: hace lo que dice su enunciado.
      function oficina(cambio) {
        var t = clonar(ejemploPorId("oficina-vlan").topologia);
        if (cambio) { cambio(t, buscarDispositivo(t, "sw1"), buscarDispositivo(t, "sw2"), buscarDispositivo(t, "r1")); }
        return t;
      }
      function pingOficina(t, desde, ip) { var r = Motor.ping(Motor.crearEstado(t), desde, ip); return r.exito ? "ok" : r.diagnostico.codigo; }
      var ofi = oficina();
      comparar("ejemplo oficina-vlan: valida, se exporta e importa y no cambia de versión de formato",
        [validarTopologia(ofi).ok, importar(exportar(ofi)).ok, ofi.version, ofi.vlanes.map(function (v) { return v.id + " " + v.nombre; })],
        [true, true, 1, ["10 Administración", "20 Ventas", "99 Gestión"]]);
      comparar("ejemplo oficina-vlan: el enunciado trae situación, qué hacer y cómo comprobarlo, y nombra las tres VLAN",
        [/^Situación:/.test(ofi.enunciado), /Qué hacer:/.test(ofi.enunciado), /Cómo comprobarlo:/.test(ofi.enunciado),
          /VLAN 10/.test(ofi.enunciado) && /VLAN 20/.test(ofi.enunciado) && /VLAN 99/.test(ofi.enunciado)], [true, true, true, true]);
      comparar("ejemplo oficina-vlan: los pings del enunciado y los demás llegan, y los que cruzan el router bajan el TTL",
        [pingOficina(ofi, "pc-admin1", "192.168.10.12"), pingOficina(ofi, "pc-admin1", "192.168.20.100"), pingOficina(ofi, "pc-admin1", "8.8.8.8"),
          pingOficina(ofi, "pc-ventas2", "192.168.20.100"), pingOficina(ofi, "pc-soporte", "192.168.99.1"), pingOficina(ofi, "pc-soporte", "8.8.8.8"),
          Motor.ping(Motor.crearEstado(ofi), "pc-admin1", "192.168.20.100").respuestas[0].ttl],
        ["ok", "ok", "ok", "ok", "ok", "ok", 63]);
      var estOfi = Motor.crearEstado(ofi);
      var dhcpVentas = Motor.dhcpSolicitar(estOfi, "pc-ventas1", "eth0"), dhcpAdmin = Motor.dhcpSolicitar(estOfi, "pc-admin1", "eth0");
      comparar("ejemplo oficina-vlan: el DHCP entrega en la VLAN 20 y no en la 10 (D16)",
        [dhcpVentas.exito, dhcpVentas.ip, dhcpAdmin.exito, dhcpAdmin.diagnostico.codigo], [true, "192.168.20.100", false, "D16"]);
      comparar("ejemplo oficina-vlan: cuatro dominios de broadcast, la salida a internet y las VLAN 10, 20 y 99, con los troncales en las tres",
        [Motor.dominios(estOfi).broadcast.map(function (d) { return d.vlan + ":" + d.enlaces.length; }),
          Motor.dominios(estOfi).broadcast.filter(function (d) { return d.enlaces.indexOf("l-troncal") >= 0; }).map(function (d) { return d.vlan; })],
        [["1:1", "99:3", "10:4", "20:4"], [99, 10, 20]]);
      comparar("ejemplo oficina-vlan, paso 3: PC-Admin-2 en la VLAN 20 no se ve con PC-Admin-1 aunque sean de la misma red (D38)",
        pingOficina(oficina(function (t, sw1, sw2) { sw2.interfaces[0].vlan = { modo: "acceso", id: 20 }; }), "pc-admin1", "192.168.10.12"), "D38");
      var sinVeinte = oficina(function (t, sw1, sw2) { sw2.interfaces[7].vlan.permitidas = [10, 99]; });
      comparar("ejemplo oficina-vlan, paso 4: sin la 20 en el troncal de SW-Piso 1, PC-Ventas-2 queda aislada (D39) y los demás siguen",
        [pingOficina(sinVeinte, "pc-ventas2", "192.168.20.100"), pingOficina(sinVeinte, "pc-ventas2", "8.8.8.8"),
          pingOficina(sinVeinte, "pc-ventas1", "8.8.8.8"), pingOficina(sinVeinte, "pc-admin1", "192.168.10.12")], ["D39", "D39", "ok", "ok"]);
      // El ejemplo «Dos cables entre switches»: hace lo que dice su enunciado.
      function dosCables(caidos) {
        var t = clonar(ejemploPorId("dos-cables").topologia);
        (caidos || []).forEach(function (id) { t.enlaces.filter(function (e) { return e.id === id; })[0].estado = "down"; });
        return t;
      }
      function pingCables(t) {
        var r = Motor.ping(Motor.crearEstado(t), "pc1", "192.168.1.20");
        return r.exito ? r.tramas[0].enlaces.join(",") : r.diagnostico.codigo;
      }
      function avisaBucle(t) {
        return ["sw1", "sw2"].map(function (id) { return Motor.advertenciasDe(Motor.crearEstado(t), id).filter(function (a) { return a.codigo === "BUCLE"; }).length; });
      }
      var dc = dosCables();
      comparar("ejemplo dos-cables: valida, se exporta e importa y su enunciado trae situación, qué hacer y cómo comprobarlo",
        [validarTopologia(dc).ok, importar(exportar(dc)).ok, /^Situación:/.test(dc.enunciado), /Qué hacer:/.test(dc.enunciado), /Cómo comprobarlo:/.test(dc.enunciado), /agregación/.test(dc.enunciado)],
        [true, true, true, true, true, true]);
      comparar("ejemplo dos-cables: los dos switches avisan el bucle; el ping va por c1, por c2 si c1 se corta, y con los dos cortados no llega (D20)",
        [avisaBucle(dc), pingCables(dc), pingCables(dosCables(["c1"])), pingCables(dosCables(["c1", "c2"]))],
        [[1, 1], "a1,c1,a2", "a1,c2,a2", "D20"]);
      comparar("ejemplo dos-cables: con un solo cable en servicio ya no hay aviso de bucle", [avisaBucle(dosCables(["c1"])), avisaBucle(dosCables(["c2"]))], [[0, 0], [0, 0]]);

      // El laboratorio «VLAN mal configuradas».
      var lab = clonar(ejemploPorId("vlan-roto").topologia);
      var informeLab = compararLaboratorio(lab);
      var alumnoLab = JSON.parse(exportarParaAlumno(lab));
      var estAlumno = Motor.crearEstado(alumnoLab);
      comparar("laboratorio vlan-roto: valida, la revisión no tiene problemas y la comparación no advierte nada",
        [validarTopologia(lab).ok, JSON.stringify(revisarEscenario(lab)), informeLab.advertencias],
        [true, JSON.stringify({ fallas: [[], []], objetivos: [[], [], []], sectores: [], bloque: null }), []]);
      comparar("laboratorio vlan-roto: la red sana cumple los tres objetivos y la del alumno rompe dos, cada falla rompe uno",
        [informeLab.objetivos.map(function (o) { return o.sana.cumple; }), informeLab.objetivos.map(function (o) { return o.alumno.cumple; }), informeLab.porFalla],
        [[true, true, true], [false, false, true], [[1], [0]]]);
      function conUnaFalla(k) { var t = clonar(lab); t.escenario.fallas = [lab.escenario.fallas[k]]; return aplicarFallas(t); }
      comparar("laboratorio vlan-roto: cada falla, sola, da su síntoma: PC-Ventas-2 en otra VLAN que su puerta de enlace (D41) y la 10 que no pasa por el troncal (D39)",
        [pingOficina(conUnaFalla(0), "pc-ventas2", "8.8.8.8"), pingOficina(conUnaFalla(0), "pc-admin1", "192.168.10.12"),
          pingOficina(conUnaFalla(1), "pc-admin1", "192.168.10.12"), pingOficina(conUnaFalla(1), "pc-ventas2", "8.8.8.8")],
        ["D41", "ok", "D39", "ok"]);
      comparar("laboratorio vlan-roto: el archivo del alumno trae las fallas aplicadas, sin la clave fallas, y se abre",
        [/"fallas"/.test(exportarParaAlumno(lab)), importar(exportarParaAlumno(lab)).ok,
          buscarInterfaz(buscarDispositivo(alumnoLab, "sw2"), "fa0/2").vlan.id, buscarInterfaz(buscarDispositivo(alumnoLab, "sw1"), "fa0/8").vlan.permitidas],
        [false, true, 10, [20, 99]]);
      comparar("laboratorio vlan-roto: la red del alumno falla los objetivos y la sana, con las mismas pruebas, los cumple",
        [verificarObjetivos(estAlumno, lab.escenario.objetivos).map(function (r) { return r.cumple; }),
          verificarObjetivos(Motor.crearEstado(lab), lab.escenario.objetivos).map(function (r) { return r.cumple; })],
        [[false, false, true], [true, true, true]]);
      comparar("laboratorio vlan-roto: se abre sano y su enunciado dice dónde están las fallas",
        [/Exportar para el alumno/.test(lab.enunciado), (lab.escenario.fallas || []).length], [true, 2]);
      comparar("ejemplo oficina-vlan: la nativa distinta aísla a PC-Soporte (D40) y no toca a las VLAN 10 y 20",
        [pingOficina(oficina(function (t, sw1, sw2) { sw2.interfaces[7].vlan.nativa = 1; }), "pc-soporte", "192.168.99.1"),
          pingOficina(oficina(function (t, sw1, sw2) { sw2.interfaces[7].vlan.nativa = 1; }), "pc-admin1", "192.168.10.12")], ["D40", "ok"]);
    })();

    // Bridge entre puertos del router.
    (function () {
      var mk = clonar(ejemploPorId("mikrotik").topologia);
      comparar("bridge: el ejemplo MikroTik valida", validarTopologia(mk).ok, true);
      var est = Motor.crearEstado(mk);
      comparar("bridge: el ejemplo MikroTik conmuta en el bridge y enruta hacia ether6 e internet",
        [Motor.ping(est, "pc1", "192.168.88.12").exito, Motor.ping(est, "notebook", "192.168.88.11").exito,
          Motor.ping(est, "pc1", "10.0.6.10").exito, Motor.ping(est, "pc1", "8.8.8.8").exito], [true, true, true, true]);
      function errores(cambio) {
        var t = clonar(ejemploPorId("mikrotik").topologia);
        cambio(t.dispositivos[0], t);
        return validarTopologia(t).errores.map(function (e) { return e.campo; });
      }
      comparar("bridge: un puerto del bridge con IP es un error",
        errores(function (r) { r.interfaces[1].ip = "192.168.88.2"; }), ["dispositivos.r1.interfaces.ether2.ip"]);
      comparar("bridge: puertos en el bridge sin bridge es un error", errores(function (r) { delete r.bridge; }), ["dispositivos.r1.bridge"]);
      comparar("bridge: un bridge sin puertos es un error",
        errores(function (r) { r.interfaces.forEach(function (f) { delete f.enBridge; }); }), ["dispositivos.r1.bridge"]);
      comparar("bridge: IP y prefijo inválidos",
        errores(function (r) { r.bridge = { ip: "300.1.1.1", prefijo: 40 }; }), ["dispositivos.r1.bridge.ip", "dispositivos.r1.bridge.prefijo"]);
      comparar("bridge: sólo en routers",
        errores(function (r, t) { t.dispositivos[2].bridge = { ip: "1.1.1.1", prefijo: 24 }; }), ["dispositivos.pc1.bridge"]);
      var cambio = clonar(ejemploPorId("mikrotik").topologia);
      cambiarModelo(cambio, "r1", null);
      comparar("bridge: al cambiar de modelo los puertos siguen en el bridge",
        [cambio.dispositivos[0].interfaces.filter(function (f) { return f.enBridge; }).map(function (f) { return f.id; }), validarTopologia(cambio).ok],
        [["g0/1", "g0/2", "g0/3", "g0/4", "wlan0"], true]);
      var diseno = verificarDiseno(clonar(ejemploPorId("mikrotik").topologia));
      var errDiseno = [];
      (diseno.porSector || []).forEach(function (x) {
        (x.hallazgos || []).forEach(function (h) { if (h.nivel === "error") { errDiseno.push(h.mensaje); } });
      });
      comparar("bridge: Verificar diseño ve un sector para el bridge, sin errores",
        [(diseno.porSector || []).map(function (x) { return x.id; }), errDiseno], [["r1:bridge", "r1:ether6"], []]);
      comparar("bridge: las sugerencias de destino incluyen la IP del bridge",
        sugerenciasDestino(clonar(ejemploPorId("mikrotik").topologia)).some(function (x) { return x.valor === "192.168.88.1"; }), true);
      comparar("bridge: una regla que entra por un puerto del bridge es un error",
        errores(function (r) { r.reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "10.0.6.0/24", entrada: "ether2" }]; }),
        ["dispositivos.r1.reglas[0].entrada"]);
      comparar("bridge: una regla puede entrar por el bridge",
        errores(function (r) { r.reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "10.0.6.0/24", entrada: "bridge" }]; }), []);
      var desafio = vaciarDireccionamiento(clonar(ejemploPorId("mikrotik").topologia));
      comparar("bridge: NAT en un puerto del bridge es un error",
        errores(function (r) { r.interfaces[1].nat = true; }), ["dispositivos.r1.interfaces.ether2.nat"]);
      var conReglas = clonar(ejemploPorId("mikrotik").topologia);
      conReglas.dispositivos[0].reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", entrada: "ether6" },
        { accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", entrada: "bridge" }];
      renombrarReferencias(conReglas, "r1", { ether6: "bridge", bridge: null });
      comparar("referencias: las reglas siguen al puerto y una entrada sin puerto se borra",
        conReglas.dispositivos[0].reglas.map(function (r) { return r.entrada || null; }), ["bridge", null]);
      var estandar = clonar(ejemploPorId("oficina-dns").topologia);
      estandar.dispositivos.forEach(function (d) { if (d.id === "r1") { d.reglas = [{ accion: "permitir", origen: "0.0.0.0/0", destino: "0.0.0.0/0", entrada: "g0/1" }]; } });
      cambiarModelo(estandar, "r1", "8-puertos");
      comparar("cambiar de modelo renombra la entrada de las reglas",
        [estandar.dispositivos.filter(function (d) { return d.id === "r1"; })[0].reglas[0].entrada, validarTopologia(estandar).ok], ["ether2", true]);
      comparar("bridge: un desafío borra la IP del bridge y sigue validando", [desafio.dispositivos[0].bridge.ip, validarTopologia(desafio).ok], [null, true]);
    })();

    // Router de 8 puertos: valida, enruta entre puertos y rechaza modelos raros.
    (function () {
      var r8 = topologiaRouter8();
      comparar("router 8 puertos valida", validarTopologia(r8).ok, true);
      var est8 = Motor.crearEstado(r8);
      comparar("router 8 puertos enruta entre ether2 y ether4", Motor.ping(est8, "pc-adm", "192.168.30.12").exito, true);
      comparar("router 8 puertos enruta entre ether3 y ether2", Motor.ping(est8, "pc-ven", "192.168.10.10").exito, true);
      var raro = clonar(r8);
      buscarDispositivo(raro, "r1").modelo = "48-puertos";
      comparar("modelo de router desconocido no valida", validarTopologia(raro).ok, false);
      var pcModelo = clonar(r8);
      buscarDispositivo(pcModelo, "pc-adm").modelo = "8-puertos";
      comparar("modelo en una PC no valida", validarTopologia(pcModelo).ok, false);
      var conNube = clonar(r8);
      conNube.dispositivos.push({ id: "nube", tipo: "internet", nombre: "Internet", x: 400, y: -80, encendido: true,
        interfaces: [interfaz("eth0", "ethernet", "200.45.7.1", 30, true)], gateway: null, dns: null, rutas: [], dhcp: null });
      comparar("dispositivo internet valida", validarTopologia(conNube).ok, true);
      var ofi = topologiaOficinaDns();
      comparar("servidor DNS: el ejemplo valida", validarTopologia(ofi).ok, true);
      var resOfi = Motor.consultarDns(Motor.crearEstado(ofi), "pc1", "intranet.oficina.local", "A");
      comparar("servidor DNS: el ejemplo resuelve un nombre propio", resOfi.exito && resOfi.respuesta.registros[1].valor, "192.168.10.53");
      comparar("servidor DNS: el ejemplo resuelve google.com",
        Motor.ping(Motor.crearEstado(ofi), "pc1", "google.com").exito, true);
      function conRegistro(reg) {
        var t = clonar(ofi);
        buscarDispositivo(t, "srv-dns").servicios.dns.registros.push(reg);
        return validarTopologia(t).errores.map(function (e) { return e.mensaje; }).join(" | ");
      }
      comparar("registro A con un nombre no valida",
        /es de tipo A: su valor tiene que ser una IP/.test(conRegistro({ nombre: "web.oficina.local", tipo: "A", valor: "srv" })), true);
      comparar("registro fuera de la zona no valida",
        /no pertenece a la zona oficina\.local/.test(conRegistro({ nombre: "www.otra.local", tipo: "A", valor: "10.0.0.1" })), true);
      comparar("tipo de registro inexistente no valida",
        /puede ser A, CNAME, MX, NS/.test(conRegistro({ nombre: "txt.oficina.local", tipo: "TXT", valor: "hola" })), true);
      var conPuertos = clonar(ofi);
      buscarDispositivo(conPuertos, "srv-dns").servicios.escuchando.push({ protocolo: "tcp", puerto: 8080, nombre: "Intranet" });
      comparar("servicios: catálogo y puerto propio validan", validarTopologia(conPuertos).ok, true);
      buscarDispositivo(conPuertos, "srv-dns").servicios.escuchando.push({ protocolo: "tcp", puerto: 70000 });
      comparar("servicios: puerto fuera de rango no valida",
        validarTopologia(conPuertos).errores.some(function (e) { return /va de 1 a 65535/.test(e.mensaje); }), true);
      // Topologías de la unidad 7.
      ["estrella", "bus-hub", "malla", "lan-wan"].forEach(function (id) {
        comparar("topología " + id + " valida", validarTopologia(ejemploPorId(id).topologia).ok, true);
      });
      comparar("estrella: PC-1 llega a PC-3", Motor.ping(Motor.crearEstado(topologiaEstrella()), "pc1", "192.168.1.13").exito, true);
      var domBus = Motor.dominios(Motor.crearEstado(topologiaBus()));
      comparar("bus con hub: un dominio de colisión y uno de broadcast", [domBus.colision.length, domBus.broadcast.length], [1, 1]);
      var malla = Motor.ping(Motor.crearEstado(topologiaMalla()), "pcb", "192.168.30.10");
      comparar("malla: PC-B llega a PC-C por el enlace directo", [malla.exito, malla.tramas.filter(function (t) { return t.sentido === "ida"; }).length], [true, 3]);
      var wan = Motor.ping(Motor.crearEstado(topologiaLanWan()), "pc-c1", "192.168.200.12");
      comparar("LAN y WAN: una sede llega a la otra", wan.exito, true);
      comparar("LAN y WAN: tres dominios de broadcast", Motor.dominios(Motor.crearEstado(topologiaLanWan())).broadcast.length, 3);
      // Acceso por fibra (GPON).
      var gpon = topologiaGpon();
      comparar("GPON: el ejemplo valida", validarTopologia(gpon).errores, []);
      var salida = Motor.ping(Motor.crearEstado(gpon), "pc1", "8.8.8.8");
      var cruza = (salida.tramas || []).filter(function (t) { return t.sentido === "ida"; })
        .filter(function (t) { return t.de.dispositivo === "ont1"; })[0] || { atraviesa: [] };
      comparar("GPON: de la casa a internet, por ONT, splitter y OLT", [salida.exito, cruza.atraviesa], [true, ["div", "olt"]]);
      var titulos = salida.pasos.map(function (p) { return p.titulo; });
      comparar("GPON: el recorrido explica la subida y la bajada",
        [titulos.indexOf("Subida por turnos (GPON)") >= 0, titulos.indexOf("Respuesta: Bajada en difusión (GPON)") >= 0], [true, true]);
      var vecina = Motor.ping(Motor.crearEstado(gpon), "pc1", "200.45.20.12");
      var entreOnt = (vecina.tramas || []).filter(function (t) { return t.de.dispositivo === "ont1" && t.a.dispositivo === "ont2"; })[0] || {};
      comparar("GPON: entre casas, la trama vuelve por la OLT", [vecina.exito, entreOnt.atraviesa, entreOnt.enlaces],
        [true, ["div", "olt", "div"], ["l-casa1", "l-troncal", "l-troncal", "l-casa2"]]);
      comparar("GPON: dos dominios de broadcast del lado del proveedor y tres casas",
        Motor.dominios(Motor.crearEstado(gpon)).broadcast.length, 5);
      var estadoGpon = Motor.crearEstado(gpon);
      comparar("GPON: tres ONT reciben la bajada", Motor.ontsDe(estadoGpon, "olt", "pon0").sort(), ["ont1", "ont2", "ont3"]);
      var cuenta = Motor.presupuestoPon(estadoGpon, "ont1", "pon0");
      comparar("GPON: 9 km y un 1:8 son 13,65 dB", [cuenta.db, cuenta.km, cuenta.alcanza], [13.65, 9, true]);
      var lejos = clonar(gpon);
      cambiarModelo(lejos, "div", "1x32");
      buscarEnlace(lejos, "l-troncal").distanciaKm = 30;
      var sinLuz = Motor.ping(Motor.crearEstado(lejos), "pc1", "8.8.8.8");
      comparar("GPON: 31 km con un 1:32 no alcanzan y se dice cuánto falta",
        [sinLuz.exito, sinLuz.diagnostico.codigo, /faltan 0,35 dB/.test(sinLuz.diagnostico.explicacion)], [false, "D37", true]);
      var haciaAdentro = Motor.ping(Motor.crearEstado(lejos), "r-isp", "200.45.20.11");
      comparar("GPON: desde el proveedor, el mismo diagnóstico", [haciaAdentro.exito, haciaAdentro.diagnostico.codigo], [false, "D37"]);
      buscarEnlace(lejos, "l-casa3").distanciaKm = 0;
      buscarEnlace(lejos, "l-troncal").distanciaKm = 29;
      var parcial = Motor.crearEstado(lejos);
      comparar("GPON: cada casa tiene su propia cuenta", Motor.ontsDe(parcial, "olt", "pon0").sort(), ["ont1", "ont3"]);
      var cascada = clonar(gpon);
      cascada.dispositivos.push(armarSplitter("div2", "Splitter B", 700, 260));
      buscarEnlace(cascada, "l-casa3").a = { dispositivo: "div2", interfaz: "out1" };
      cascada.enlaces.push(armarEnlace("l-cascada", "div", "out3", "div2", "in", "fibra"));
      var enCascada = Motor.crearEstado(cascada);
      comparar("GPON: en cascada se suman los dos splitters", Motor.presupuestoPon(enCascada, "ont3", "pon0").dbDivisores, 21);
      comparar("GPON: de la cascada a otra casa y viceversa",
        [Motor.ping(enCascada, "pc3", "200.45.20.11").exito, Motor.ping(Motor.crearEstado(cascada), "pc1", "200.45.20.13").exito], [true, true]);
      var directo = clonar(gpon);
      directo.enlaces = directo.enlaces.filter(function (e) { return e.id !== "l-troncal" && e.id !== "l-casa1"; });
      directo.enlaces.push(armarEnlace("l-directo", "olt", "pon0", "ont1", "pon0", "fibra"));
      var sinDivisor = Motor.ping(Motor.crearEstado(directo), "pc1", "8.8.8.8");
      comparar("GPON: la ONT no va directo a la OLT", [sinDivisor.exito, sinDivisor.diagnostico.codigo], [false, "D36"]);
      var troncalMal = clonar(gpon);
      buscarDispositivo(troncalMal, "r-isp").interfaces.push(interfaz("fib0", "fibra", null, 24, true));
      buscarEnlace(troncalMal, "l-troncal").a = { dispositivo: "r-isp", interfaz: "fib0" };
      var malCableada = Motor.ping(Motor.crearEstado(troncalMal), "pc1", "8.8.8.8");
      comparar("GPON: el splitter sin OLT se diagnostica", [malCableada.exito, malCableada.diagnostico.codigo], [false, "D36"]);
      var kmMal = clonar(gpon);
      buscarEnlace(kmMal, "l-troncal").distanciaKm = -3;
      comparar("GPON: una longitud negativa no valida",
        validarTopologia(kmMal).errores.some(function (e) { return /longitud/.test(e.mensaje); }), true);
      var ida = importar(exportar(lejos));
      comparar("GPON: exportar e importar conserva modelos y longitudes",
        [ida.ok, ida.ok && buscarDispositivo(ida.topologia, "div").modelo, ida.ok && buscarEnlace(ida.topologia, "l-troncal").distanciaKm], [true, "1x32", 29]);
      // Fallas ópticas que no tienen que quedar en un diagnóstico genérico.
      function codigo(t, origen, destino) {
        var r = Motor.ping(Motor.crearEstado(t), origen, destino);
        return r.exito ? "ok" : r.diagnostico.codigo;
      }
      var enSalida = clonar(gpon);
      buscarEnlace(enSalida, "l-troncal").b = { dispositivo: "div", interfaz: "out8" };
      comparar("GPON: la OLT enchufada en una salida es D36", [codigo(enSalida, "pc1", "8.8.8.8"), codigo(enSalida, "r-isp", "200.45.20.11")], ["D36", "D36"]);
      var puente = clonar(gpon);
      var ontPuente = buscarDispositivo(puente, "ont1");
      ontPuente.interfaces[0].enBridge = true;
      delete ontPuente.interfaces[0].nat;
      ontPuente.interfaces[0].ip = null;
      ontPuente.bridge = { ip: null, prefijo: 24 };
      ontPuente.dhcp = null;
      var pcPuente = buscarDispositivo(puente, "pc1");
      pcPuente.interfaces[0].ip = "200.45.20.50";
      pcPuente.gateway = "200.45.20.1";
      var porPuente = Motor.ping(Motor.crearEstado(puente), "pc1", "8.8.8.8");
      var titulosPuente = porPuente.pasos.map(function (p) { return p.titulo; });
      comparar("GPON: con la ONT en puente se explican la subida y la bajada",
        [porPuente.exito, titulosPuente.indexOf("Subida por turnos (GPON)") >= 0, titulosPuente.indexOf("Respuesta: Bajada en difusión (GPON)") >= 0],
        [true, true, true]);
      buscarEnlace(puente, "l-casa1").distanciaKm = 90;
      comparar("GPON: ONT en puente sin señal, D37 en los dos sentidos",
        [codigo(puente, "pc1", "8.8.8.8"), codigo(puente, "r-isp", "200.45.20.50")], ["D37", "D37"]);
      var cortado = clonar(gpon);
      buscarEnlace(cortado, "l-casa1").distanciaKm = 90;
      buscarEnlace(cortado, "l-troncal").estado = "down";
      comparar("GPON: con el troncal cortado no se habla de presupuesto",
        [codigo(cortado, "pc1", "8.8.8.8") === "D37", codigo(cortado, "r-isp", "200.45.20.11") === "D37",
          Motor.presupuestoPon(Motor.crearEstado(cortado), "ont1", "pon0")], [false, false, null]);
      var oltApagada = clonar(gpon);
      buscarDispositivo(oltApagada, "olt").encendido = false;
      comparar("GPON: con la OLT apagada no hay cuenta óptica", Motor.presupuestoPon(Motor.crearEstado(oltApagada), "ont1", "pon0"), null);
      var porDhcp = clonar(gpon);
      buscarDispositivo(porDhcp, "r-isp").dhcp = { habilitado: true, desde: "200.45.20.100", hasta: "200.45.20.120", prefijo: 24, gateway: "200.45.20.1" };
      comparar("GPON: la ONT con señal recibe su IP por DHCP",
        Motor.dhcpSolicitar(Motor.crearEstado(porDhcp), "ont1", "pon0").exito, true);
      buscarEnlace(porDhcp, "l-troncal").distanciaKm = 90;
      var estadoSinLuz = Motor.crearEstado(porDhcp);
      var sinDhcp = Motor.dhcpSolicitar(estadoSinLuz, "ont1", "pon0");
      comparar("GPON: sin señal, DHCP dice D37 y no cambia la IP",
        [sinDhcp.exito, sinDhcp.diagnostico.codigo, Motor.topologiaDe(estadoSinLuz).dispositivos.filter(function (d) { return d.id === "ont1"; })[0].interfaces[0].ip],
        [false, "D37", "200.45.20.11"]);
      function turnos(a, b) {
        return Motor.transmitirALaVez(Motor.crearEstado(gpon), a, b).pasos.some(function (p) { return /TDMA/.test(p.titulo); });
      }
      comparar("GPON: los turnos son entre equipos del lado de las ONT", [turnos("ont1", "ont2"), turnos("r-isp", "ont1")], [true, false]);
      var aOnt = clonar(gpon);
      var fw = routerConPuertos("fw", "FW", 700, 300, [["wan", "ethernet"], ["lan1", "ethernet"]]);
      fw.modelo = "firewall";
      aOnt.dispositivos.push(fw);
      comparar("GPON: un router sin fibra que pasa a ONT gana su pon0",
        [cambiarModelo(aOnt, "fw", "ont").ok, buscarDispositivo(aOnt, "fw").interfaces.map(function (f) { return f.id; }), validarTopologia(aOnt).ok],
        [true, ["pon0", "lan1", "lan2"], true]);
      var conTabla = Motor.crearEstado(gpon);
      Motor.ping(conTabla, "pc1", "8.8.8.8");
      comparar("GPON: la OLT aprende a la ONT en pon0 y al router del proveedor en up1",
        Motor.tablaMac(conTabla, "olt").map(function (x) { return x.puerto; }).sort(), ["pon0", "up1"]);
      var sectoresGpon = detectarSectores(gpon).map(function (s) { return s.nombre; });
      comparar("GPON: el splitter no es un equipo con IP en Diseño libre", sectoresGpon.filter(function (n) { return /Splitter/.test(n); }), []);
      // Proveedores: peering entre clientes, tránsito hacia el resto.
      comparar("ISP: el ejemplo valida", validarTopologia(topologiaIsp()).ok, true);
      var entreClientes = Motor.ping(Motor.crearEstado(topologiaIsp()), "cli-a", "203.0.113.10");
      var porDonde = (entreClientes.tramas || []).filter(function (t) { return t.sentido === "ida"; }).map(function (t) { return t.a.dispositivo; });
      comparar("ISP: entre clientes, por el peering y sin pasar por el tránsito",
        [entreClientes.exito, porDonde.indexOf("isp-b") >= 0, porDonde.indexOf("transito") < 0], [true, true, true]);
      var aGoogle = Motor.ping(Motor.crearEstado(topologiaIsp()), "cli-a", "google.com");
      comparar("ISP: hacia el resto de internet, por el tránsito",
        [aGoogle.exito, (aGoogle.tramas || []).some(function (t) { return t.a.dispositivo === "transito"; })], [true, true]);
      var sinPeering = topologiaIsp();
      buscarEnlace(sinPeering, "l-peering").estado = "down";
      comparar("ISP: sin peering, las rutas estáticas no se desvían solas",
        Motor.ping(Motor.crearEstado(sinPeering), "cli-a", "203.0.113.10").exito, false);
      var dnsEnPc = clonar(ofi);
      buscarDispositivo(dnsEnPc, "pc1").servicios = { dns: { zona: "x.local", registros: [] } };
      var conReglas = clonar(ofi);
      var rb = buscarDispositivo(conReglas, "r1");
      rb.politica = "bloquear";
      rb.reglas = [{ accion: "permitir", origen: "0.0.0.0/0", destino: "192.168.10.53/32", protocolo: "tcp", puerto: 80, entrada: "g0/1" }];
      comparar("regla con protocolo, puerto y entrada valida", validarTopologia(conReglas).ok, true);
      rb.reglas.push({ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", protocolo: "icmp", puerto: 7, entrada: "eth9" });
      var errsR = validarTopologia(conReglas).errores.map(function (e) { return e.mensaje; }).join(" | ");
      comparar("regla con puerto en ICMP y entrada inexistente no valida", /los puertos son de TCP o UDP/.test(errsR) && /ese puerto no existe/.test(errsR), true);
      // Captura: las consultas iterativas salen con la IP de cada servidor.
      var iter = Motor.consultarDns(Motor.crearEstado(ofi), "pc1", "wikipedia.org", "A").tramas || [];
      comparar("captura: consultas iterativas a la raíz, a .org y al autoritativo",
        ["198.41.0.4", "199.19.56.1", "208.80.154.238"].every(function (ip) { return iter.some(function (t) { return t.ipDestino === ip && t.protocolo === "DNS"; }); }), true);
      // Fallas y objetivos de servicios sobre la oficina.
      function conFalla(falla) {
        var t = clonar(ofi);
        t.escenario = { fallas: [falla], objetivos: [] };
        return Motor.crearEstado(aplicarFallas(t));
      }
      comparar("falla nat-faltante da D28", Motor.ping(conFalla({ tipo: "nat-faltante", dispositivo: "r1", interfaz: "g0/1" }), "pc1", "8.8.8.8").diagnostico.codigo, "D28");
      comparar("falla dns-incorrecto da D29",
        Motor.consultarDns(conFalla({ tipo: "dns-incorrecto", dispositivo: "pc1", dns: "192.168.10.1" }), "pc1", "google.com", "A").diagnostico.codigo, "D29");
      comparar("falla registro-dns-borrado da D25",
        Motor.consultarDns(conFalla({ tipo: "registro-dns-borrado", dispositivo: "srv-dns", nombre: "www.oficina.local" }), "pc1", "www.oficina.local", "A").diagnostico.codigo, "D25");
      comparar("falla servicio-detenido da D31",
        Motor.conectar(conFalla({ tipo: "servicio-detenido", dispositivo: "srv-dns", protocolo: "tcp", puerto: 80 }), "pc1", "192.168.10.53", "tcp", 80).diagnostico.codigo, "D31");
      comparar("falla regla-agregada da D27",
        Motor.conectar(conFalla({ tipo: "regla-agregada", dispositivo: "r1", regla: { accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", protocolo: "tcp", puerto: 443 } }),
          "pc1", "google.com", "tcp", 443).diagnostico.codigo, "D27");
      var objs = verificarObjetivos(Motor.crearEstado(ofi), [
        { tipo: "conectar", origen: "pc1", destino: "192.168.10.53", protocolo: "tcp", puerto: 80, esperado: "exito" },
        { tipo: "conectar", origen: "pc1", destino: "192.168.10.53", protocolo: "tcp", puerto: 22, esperado: "falla", codigo: "D31" },
        { tipo: "resolver", origen: "pc1", nombre: "intranet.oficina.local", valor: "192.168.10.53", esperado: "exito" },
        { tipo: "resolver", origen: "pc1", nombre: "intranet.oficina.local", valor: "10.0.0.1", esperado: "exito" }
      ]);
      comparar("objetivos conectar y resolver", objs.map(function (o) { return o.cumple; }), [true, true, true, false]);
      // Editores del modo Docente: opciones sacadas de la red.
      var detenido = nuevaFalla(ofi, "servicio-detenido");
      var opsServ = opcionesCampo(ofi, detenido, TIPOS_FALLA.filter(function (t) { return t.tipo === "servicio-detenido"; })[0].campos[1]);
      comparar("editor: servicios del servidor, con el DNS",
        [opsServ.map(function (o) { return o.texto; }), opsServ[0].parche], [["TCP 80 (HTTP)", "UDP 53 (DNS)"], { protocolo: "tcp", puerto: 80 }]);
      var sinRuta = nuevaFalla(ofi, "ruta-faltante");
      comparar("editor: la ruta faltante sale de las rutas del router", [sinRuta.dispositivo, sinRuta.destino, sinRuta.prefijo], ["r1", "0.0.0.0", 0]);
      comparar("editor: el origen de un objetivo es un equipo final", nuevoObjetivo(ofi, "ping").origen, "pc1");
      comparar("editor: campos de texto", [normalizarCampo({ clase: "puerto", etiqueta: "Puerto" }, "99999").error !== undefined,
        normalizarCampo({ clase: "cidr", etiqueta: "Red" }, "10.0.0.0/8").valor, normalizarCampo({ clase: "ip", etiqueta: "Gateway", opcional: false }, "").error],
        [true, "10.0.0.0/8", "Falta: gateway."]);
      // Revisión del escenario contra la red.
      var conRefRota = clonar(ofi);
      conRefRota.escenario = { fallas: [
        { tipo: "interfaz-deshabilitada", dispositivo: "pc9", interfaz: "eth0" },
        { tipo: "nat-faltante", dispositivo: "r1", interfaz: "g0/0" },
        { tipo: "gateway-incorrecto", dispositivo: "pc1", gateway: "192.168.10.1" }
      ], objetivos: [{ tipo: "conectar", origen: "pc1", destino: "192.168.10.53", protocolo: "tcp", puerto: 99999, esperado: "exito" }] };
      var rev = revisarEscenario(conRefRota);
      comparar("revisión: equipo borrado, puerto sin NAT, falla sin efecto, puerto inválido", [rev.fallas[0], rev.fallas[1][0], rev.fallas[2], rev.objetivos[0]], [
        ["El equipo «pc9» no está en la red."], "El puerto g0/0 de R-Borde no tiene NAT: la falla no cambiaría nada.",
        ["La falla no cambiaría nada en la red."], ["El puerto va de 1 a 65535."]]);
      var reglaRara = clonar(ofi);
      reglaRara.escenario = { fallas: [{ tipo: "regla-agregada", dispositivo: "r1",
        regla: { accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", protocolo: "icmp", puerto: 80 } }] };
      // El modo Docente habla en el lenguaje de la materia.
      var textoPuerta = TIPOS_FALLA.filter(function (t) { return t.tipo === "gateway-incorrecto"; })[0];
      comparar("fallas: lo que se lee dice «puerta de enlace»",
        [textoPuerta.nombre, textoPuerta.campos.map(function (c) { return c.etiqueta; }).filter(function (e) { return /gateway/i.test(e); }),
          /gateway/i.test(textoFalla(ofi, conRefRota.escenario.fallas[2]))], ["Puerta de enlace incorrecta", [], false]);
      comparar("revisión: una falla que deja la red inválida se marca",
        /no se podría abrir: .*los puertos son de TCP o UDP/.test(revisarEscenario(reglaRara).fallas[0].join(" ")), true);
      var sinDns = clonar(ofi);
      delete buscarDispositivo(sinDns, "pc1").dns;
      sinDns.escenario = { fallas: [{ tipo: "dns-incorrecto", dispositivo: "pc1" }] };
      comparar("revisión: quitar un DNS que no había no cambia nada", revisarEscenario(sinDns).fallas[0], ["La falla no cambiaría nada en la red."]);
      var sinTipo = clonar(ofi);
      sinTipo.escenario = { objetivos: [{ tipo: "resolver", origen: "pc1", nombre: "google.com", esperado: "exito" }] };
      comparar("revisión: resolver sin tipo de registro usa A", revisarEscenario(sinTipo).objetivos[0], []);
      var sinNat = topologiaComplejo();
      sinNat.escenario = { fallas: [nuevaFalla(sinNat, "nat-faltante")] };
      comparar("revisión: sin puertos con NAT para elegir", revisarEscenario(sinNat).fallas[0], ["Puerto con NAT: no hay ninguno para elegir en R1."]);
      var plantilla = topologiaComplejoRoto();
      comparar("revisión: la plantilla del complejo no tiene problemas",
        JSON.stringify(revisarEscenario(plantilla)), JSON.stringify({ fallas: [[], [], []], objetivos: [[], []], sectores: [], bloque: null }));
      // La red sana contra la del alumno.
      var cmp = compararLaboratorio(plantilla);
      comparar("comparar: en la sana se cumple todo, en la del alumno nada, sin advertencias",
        [cmp.objetivos.map(function (x) { return [x.sana.cumple, x.alumno.cumple]; }), cmp.advertencias], [[[true, false], [true, false]], []]);
      var cableSuelto = topologiaComplejoRoto();
      cableSuelto.escenario.fallas = [{ tipo: "enlace-caido", enlace: "l-cam-pc" }];
      comparar("comparar: el cable de la cámara existe y la revisión no lo marca", revisarEscenario(cableSuelto).fallas[0], []);
      comparar("comparar: una falla que no rompe ningún objetivo se advierte",
        compararLaboratorio(cableSuelto).advertencias.indexOf("La falla 1 no rompe ningún objetivo: el alumno no la va a notar.") >= 0, true);
      // Copiar y pegar: nombres e id nuevos, sin IP ni MAC, con los cables de adentro.
      var conCopia = topologiaOficinaDns();
      var copia = copiarEquipos(conCopia, ["sw1", "pc1", "srv-dns"]);
      comparar("copiar: los equipos y sólo los cables entre ellos",
        [copia.dispositivos.length, copia.enlaces.map(function (e) { return e.id; }).sort()], [3, ["l-pc1", "l-srv"]]);
      var pegados = pegarEquipos(conCopia, copia, 40, 40);
      var nuevos = pegados.map(function (id) { return buscarDispositivo(conCopia, id); });
      comparar("pegar: nombres siguientes",
        nuevos.map(function (d) { return d.nombre; }).sort(), ["PC-3", "SRV-DNS-2", "SW-Oficina-2"]);
      var pc3 = nuevos.filter(function (d) { return d.nombre === "PC-3"; })[0];
      comparar("pegar: sin IP ni MAC, con la puerta de enlace y la máscara",
        [pc3.interfaces[0].ip, pc3.interfaces[0].mac, pc3.interfaces[0].prefijo, pc3.gateway, pc3.x - 140],
        [null, null, 24, "192.168.10.1", 40]);
      var cablesNuevos = conCopia.enlaces.filter(function (e) { return pegados.indexOf(e.a.dispositivo) >= 0 || pegados.indexOf(e.b.dispositivo) >= 0; });
      comparar("pegar: los cables unen las copias entre sí",
        [cablesNuevos.length, cablesNuevos.every(function (e) { return pegados.indexOf(e.a.dispositivo) >= 0 && pegados.indexOf(e.b.dispositivo) >= 0; })], [2, true]);
      comparar("pegar: la red sigue siendo válida", validarTopologia(conCopia).ok, true);
      comparar("pegar dos veces: nombres que siguen",
        pegarEquipos(conCopia, copia, 80, 80).map(function (id) { return buscarDispositivo(conCopia, id).nombre; }).sort(), ["PC-4", "SRV-DNS-3", "SW-Oficina-3"]);
      // Ordenar: no cambia ningún resultado ni encima equipos, en ningún ejemplo.
      EJEMPLOS.forEach(function (ej) {
        var t = clonar(ej.topologia);
        var ips = [];
        t.dispositivos.forEach(function (d) { d.interfaces.forEach(function (f) { if (f.ip) { ips.push(f.ip); } }); });
        function resultados() {
          return t.dispositivos.map(function (o) {
            return ips.map(function (ip) { var r = Motor.ping(Motor.crearEstado(t), o.id, ip); return r.exito ? "ok" : r.diagnostico.codigo; }).join(",");
          }).join(";");
        }
        var antes = resultados();
        ordenarTopologia(t, 250);
        var encimados = 0;
        t.dispositivos.forEach(function (a, i) {
          t.dispositivos.slice(i + 1).forEach(function (b) { if (Math.abs(a.x - b.x) < 170 && Math.abs(a.y - b.y) < 100) { encimados += 1; } });
        });
        comparar("ordenar «" + ej.id + "»: mismos resultados y sin equipos encimados", [resultados() === antes, encimados], [true, 0]);
      });
      // Ordenar respeta el alcance tal como estaba: lo que estaba lejos (D17) sigue lejos, y un punto de
      // acceso con muchos clientes los deja a todos en alcance.
      function resultadosDe(t) {
        var ips = [];
        t.dispositivos.forEach(function (d) { d.interfaces.forEach(function (f) { if (f.ip) { ips.push(f.ip); } }); });
        return t.dispositivos.map(function (o) {
          return ips.map(function (ip) { var r = Motor.ping(Motor.crearEstado(t), o.id, ip); return r.exito ? "ok" : r.diagnostico.codigo; }).join(",");
        }).join(";");
      }
      var lejos = topologiaComplejo();
      buscarDispositivo(lejos, "pc-movil").x -= 900;
      var antesLejos = resultadosDe(lejos);
      ordenarTopologia(lejos, 250);
      comparar("ordenar: un cliente fuera de alcance sigue fuera (D17)", [antesLejos.indexOf("D17") >= 0, resultadosDe(lejos) === antesLejos], [true, true]);
      var celda = { version: 1, nombre: "celda", escenario: null, enlaces: [], dispositivos: [
        { id: "ap", tipo: "ap", nombre: "AP-1", x: 300, y: 300, encendido: true, gateway: null, dns: null, rutas: [], dhcp: null, interfaces: [
          { id: "wlan0", nombre: "wlan0", medio: "wireless", habilitada: true, modo: "estatico", modoRadio: "ap", ip: null, prefijo: 24, mac: null }] }] };
      for (var c = 1; c <= 5; c++) {
        celda.dispositivos.push({ id: "c" + c, tipo: "pc", nombre: "PC-" + c, x: 300 + (c - 3) * 40, y: 380, encendido: true, gateway: null, dns: null, rutas: [], dhcp: null,
          interfaces: [{ id: "wlan0", nombre: "wlan0", medio: "wireless", habilitada: true, modo: "estatico", modoRadio: "cliente", ip: "192.168.1." + (10 + c), prefijo: 24, mac: null }] });
        celda.enlaces.push({ id: "w" + c, a: { dispositivo: "c" + c, interfaz: "wlan0" }, b: { dispositivo: "ap", interfaz: "wlan0" }, tipo: "wireless", estado: "up", velocidadMbps: 54, retardoMs: 3 });
      }
      var antesCelda = resultadosDe(celda);
      ordenarTopologia(celda, 250);
      var apOrdenado = buscarDispositivo(celda, "ap");
      var fuera = celda.dispositivos.filter(function (d) { return d.id !== "ap" && Math.sqrt(Math.pow(d.x - apOrdenado.x, 2) + Math.pow(d.y - apOrdenado.y, 2)) > 250; }).length;
      comparar("ordenar: un punto de acceso con cinco clientes los deja a todos en alcance", [fuera, resultadosDe(celda) === antesCelda], [0, true]);
      // Exportar un desafío: sectores y bloque, sin direccionamiento.
      var desafio = topologiaComplejo();
      desafio.escenario = clonar(topologiaDesafioComplejo().escenario);
      var paraAlumno = JSON.parse(exportarParaAlumno(desafio));
      comparar("exportar desafío: conserva sectores y bloque, sin IP en los equipos",
        [paraAlumno.escenario.modo, paraAlumno.escenario.bloqueBase, paraAlumno.escenario.requerimientos.length,
          paraAlumno.dispositivos.filter(function (d) { return d.tipo !== "internet" && d.interfaces.some(function (f) { return f.ip; }); }).length],
        ["desafio", "10.45.7.0/24", 5, 0]);
      // Un laboratorio sólo de fallas, exportado, sigue marcado como ejercicio.
      var soloFallas = topologiaOficinaDns();
      soloFallas.escenario = { fallas: [{ tipo: "equipo-apagado", dispositivo: "pc1" }], objetivos: [] };
      var alumnoFallas = importar(exportarParaAlumno(soloFallas));
      comparar("exportar un laboratorio sólo de fallas lo marca como ejercicio",
        [alumnoFallas.ok, !!(alumnoFallas.topologia && alumnoFallas.topologia.escenario.ejercicio),
          !!(alumnoFallas.topologia && alumnoFallas.topologia.escenario.fallas)], [true, true, false]);
      comparar("exportar un desafío no agrega la marca", paraAlumno.escenario.ejercicio, undefined);
      var conCalidad = clonar(ofi);
      conCalidad.enlaces[0].jitterMs = 3; conCalidad.enlaces[0].perdidaPct = 5;
      comparar("calidad del enlace válida", validarTopologia(conCalidad).ok, true);
      conCalidad.enlaces[0].perdidaPct = 150;
      comparar("pérdida mayor a 100 % no valida",
        validarTopologia(conCalidad).errores.some(function (e) { return /va de 0 a 100/.test(e.mensaje); }), true);
      comparar("servicio DNS en una PC no valida",
        validarTopologia(dnsEnPc).errores.some(function (e) { return /Sólo un servidor da el servicio de DNS/.test(e.mensaje); }), true);
      buscarDispositivo(conNube, "r1").interfaces[0].nat = true;
      comparar("NAT en un puerto de router valida", validarTopologia(conNube).ok, true);
      var natPc = clonar(r8);
      buscarDispositivo(natPc, "pc-adm").interfaces[0].nat = true;
      comparar("NAT en una PC no valida", validarTopologia(natPc).errores.some(function (e) { return /Sólo los routers y los firewalls hacen NAT/.test(e.mensaje); }), true);
      buscarDispositivo(natPc, "pc-adm").interfaces[0].nat = "si";
      comparar("NAT que no es booleano no valida", validarTopologia(natPc).ok, false);
      var faltante = clonar(r8);
      buscarDispositivo(faltante, "r1").interfaces.pop();
      comparar("router con puertos a gusto valida", validarTopologia(faltante).ok, true);
      var demasiados = clonar(r8);
      for (var extra = 1; extra <= 7; extra++) {
        buscarDispositivo(demasiados, "r1").interfaces.push(interfaz("ether" + (8 + extra), "ethernet", null, 24, true));
      }
      comparar("router con 17 puertos no valida", validarTopologia(demasiados).ok, false);
    })();

    // Modelos y nombres de puertos: el modelo da el estilo de nombres.
    (function () {
      var topo = topologiaComplejo();
      var r1 = buscarDispositivo(topo, "r1");
      comparar("puerto nuevo de fibra en el router estándar", nombrePuertoLibre(r1, "fibra"), "fib1");
      comparar("puerto nuevo de cobre en el router de 8 puertos",
        nombrePuertoLibre(buscarDispositivo(topologiaRouter8(), "r1"), "ethernet"), "ether9");
      var cambio = cambiarModelo(topo, "r1", "8-puertos");
      comparar("cambiar a 8 puertos renombra en orden", r1.interfaces.map(function (f) { return f.id; }),
        ["ether1", "ether2", "sfp1", "wlan1"]);
      comparar("cambiar a 8 puertos conserva la IP", r1.interfaces[0].ip, "10.45.7.65");
      comparar("cambiar a 8 puertos sigue los cables", cambio.ok && topo.enlaces.some(function (e) {
        return (e.a.dispositivo === "r1" && e.a.interfaz === "ether1") || (e.b.dispositivo === "r1" && e.b.interfaz === "ether1");
      }), true);
      comparar("cambiar de modelo no rompe el ping",
        Motor.ping(Motor.crearEstado(topo), "pc-admin", "10.45.7.122").exito, true);
      comparar("cambiar de modelo deja una topología válida", validarTopologia(topo).ok, true);
      cambiarModelo(topo, "r1", "firewall");
      comparar("el firewall llama wan a su primer cobre", r1.interfaces.map(function (f) { return f.id; }),
        ["wan", "lan1", "sfp1", "wlan1"]);
      comparar("puerto nuevo de cobre en el firewall", nombrePuertoLibre(r1, "ethernet"), "lan2");
    })();

    (function () {
      var topo = topologiaDesafioComplejo();
      cambiarModelo(topo, "r1", "8-puertos");
      var adm = normalizarSectores(topo.escenario).filter(function (x) { return x.sector === "Administración"; })[0];
      comparar("cambiar de modelo actualiza los sectores del desafío", adm.dispositivos.indexOf("r1:ether1") >= 0, true);
    })();

    (function () {
      var topo = topologiaComplejo();
      var conHub = clonar(topo);
      comparar("switch a hub sigue los cables y valida", cambiarModelo(conHub, "sw-admin", "hub").ok &&
        validarTopologia(conHub).ok && buscarDispositivo(conHub, "sw-admin").interfaces.length, 8);
      comparar("switch a 24 puertos", cambiarModelo(topo, "sw-admin", "24-puertos").ok &&
        buscarDispositivo(topo, "sw-admin").interfaces.length, 25);
      comparar("switch de 24 puertos valida", validarTopologia(topo).ok, true);
      topo.enlaces.push({ id: "l-x", a: { dispositivo: "sw-admin", interfaz: "fa0/20" }, b: { dispositivo: "cam1", interfaz: "wlan0" },
        tipo: "ethernet", estado: "up", velocidadMbps: 100, retardoMs: 1 });
      comparar("no se achica un switch con cables en los puertos que sobran", cambiarModelo(topo, "sw-admin", null).ok, false);
      var raro = topologiaComplejo();
      buscarDispositivo(raro, "sw-admin").modelo = "12-puertos";
      comparar("modelo de switch desconocido no valida", validarTopologia(raro).ok, false);
    })();

    // Modos de radio: la validación rechaza pares inválidos.
    (function () {
      var cliCli = clonar(complejo);
      buscarInterfaz(buscarDispositivo(cliCli, "r1"), "wlan0").modoRadio = "cliente";
      var resCli = validarTopologia(cliCli);
      comparar("cliente-cliente no pasa", resCli.ok, false);
      comparar("cliente-cliente habla de modos",
        resCli.errores.some(function (x) { return x.mensaje.indexOf("uno tiene que ser punto de acceso") >= 0; }), true);
      var apAp = clonar(complejo);
      buscarInterfaz(buscarDispositivo(apAp, "pc-wifi"), "wlan0").modoRadio = "ap";
      var resAp = validarTopologia(apAp);
      comparar("ap-ap no pasa", resAp.ok, false);
      comparar("ap-ap habla de dos puntos de acceso",
        resAp.errores.some(function (x) { return x.mensaje.indexOf("dos puntos de acceso") >= 0; }), true);
      var tipoX = clonar(complejo);
      buscarDispositivo(tipoX, "r1").tipo = "firewall";
      comparar("tipo desconocido nombra servidor",
        validarTopologia(tipoX).errores.some(function (x) { return x.mensaje.indexOf("servidor") >= 0; }), true);
      var puente = clonar(complejo);
      buscarInterfaz(buscarDispositivo(puente, "r1"), "wlan0").modoRadio = "bridge";
      buscarInterfaz(buscarDispositivo(puente, "pc-wifi"), "wlan0").modoRadio = "bridge";
      // El puerto bridge de r1 sostiene dos enlaces: tampoco pasa.
      comparar("bridge con dos enlaces no pasa", validarTopologia(puente).ok, false);
      // Reenvío de DNS: sólo un router, y con true o false.
      var reenvPc = clonar(complejo);
      buscarDispositivo(reenvPc, "pc-admin").reenviaDns = true;
      comparar("reenvío de DNS en una PC no pasa",
        validarTopologia(reenvPc).errores.some(function (x) { return x.mensaje.indexOf("Sólo un router reenvía el DNS") >= 0; }), true);
      var reenvRouter = clonar(complejo);
      buscarDispositivo(reenvRouter, "r1").reenviaDns = true;
      comparar("reenvío de DNS en un router pasa la validación",
        validarTopologia(reenvRouter).errores.some(function (x) { return /reenvía el DNS/.test(x.mensaje); }), false);
    })();

    // Importar rechaza lo que la app no puede usar y acepta lo que está a medio armar (SRE-1748).
    (function () {
      function conEscenario(esc) { var t = clonar(basica); t.escenario = esc; return t; }
      function errores(t) { return validarTopologia(t).errores.map(function (x) { return x.mensaje; }); }
      var malos = [
        ["escenario como texto", "x"],
        ["fallas como texto", { fallas: "x" }],
        ["objetivos como objeto", { objetivos: {} }],
        ["una falla nula", { fallas: [null] }],
        ["un objetivo como texto", { objetivos: ["ping"] }],
        ["un requerimiento nulo", { bloqueBase: "10.0.0.0/24", requerimientos: [null] }],
        ["sectores como texto", { sectores: "x" }],
        ["un sector que es una lista", { sectors: [[]] }],
        ["los equipos de un sector como texto", { requerimientos: [{ sector: "A", dispositivos: "pc1" }] }],
        ["la lista de sectores suelta con un nulo", [null]],
        ["el diseño como texto", { diseno: "x" }],
        ["los hosts del diseño como lista", { diseno: { hosts: [] } }]
      ];
      comparar("importar: un escenario mal formado no pasa",
        malos.filter(function (m) { return importar(JSON.stringify(conEscenario(m[1]))).ok; }).map(function (m) { return m[0]; }), []);
      comparar("importar: el error del escenario dice qué elemento está mal",
        errores(conEscenario({ requerimientos: [{ sector: "A" }, null] })),
        ["En el escenario, el elemento 2 de \"requerimientos\" tiene que ser un objeto, y es null."]);
      var aMedias = [null, {}, { modo: "docente" }, { fallas: [], objetivos: [], requerimientos: [] }, { fallas: null, objetivos: null },
        { fallas: [{}], objetivos: [{ tipo: "ping" }] }, { fallas: [{ tipo: "gateway-incorrecto" }] },
        { requerimientos: [{}] }, { requerimientos: [{ sector: "", hosts: 0, dispositivos: [] }] },
        { bloque: "10.0.0.0/24", sectores: [{ nombre: "A", equipos: ["pc1"] }] }, [{ sector: "A" }],
        { diseno: { bloqueBase: null } }, { diseno: null }, { ejercicio: true, objetivos: [] }];
      var rotos = [];
      aMedias.forEach(function (esc, i) {
        var res = importar(JSON.stringify(conEscenario(esc)));
        if (!res.ok) { rotos.push(i + ": " + res.errores[0].mensaje); return; }
        try {
          revisarEscenario(res.topologia); compararLaboratorio(res.topologia); verificarDiseno(res.topologia);
          exportarParaAlumno(res.topologia);
        } catch (e) { rotos.push(i + ": " + e.message); }
      });
      comparar("importar: un escenario a medio armar se abre y se puede revisar", rotos, []);

      var incompletos = conEscenario({ objetivos: [{ tipo: "conectar", origen: "pc1", destino: "pc2", esperado: "exito" },
        { tipo: "ping", origen: "pc1", destino: "pc1", esperado: "exito" }] });
      var salida;
      try { salida = verificarObjetivos(Motor.crearEstado(incompletos), incompletos.escenario.objetivos).length; } catch (e) { salida = e.message; }
      comparar("un objetivo sin puerto no impide verificar los demás", salida, 2);
      var aMedioObjetivo = [{ tipo: "conectar", origen: "pc1", destino: "pc2", esperado: "falla" },
        { tipo: "ping", origen: "pc1", destino: "", esperado: "falla" },
        { tipo: "resolver", origen: "pc1", esperado: "falla" }];
      comparar("un objetivo a medio completar no se da por cumplido, y dice por qué",
        verificarObjetivos(Motor.crearEstado(incompletos), aMedioObjetivo).map(function (r) { return [r.cumple, r.sinProbar === true, !!r.titulo, r.codigo]; }),
        [[false, true, true, null], [false, true, true, null], [false, true, true, null]]);
      var texto;
      try { texto = typeof textoFalla(basica, { tipo: "regla-agregada", dispositivo: "pc1", regla: { protocolo: 5 } }); } catch (e) { texto = e.message; }
      comparar("una regla con un protocolo que no es texto se puede listar", texto, "string");

      var sinEstado = clonar(basica);
      delete sinEstado.enlaces[0].estado;
      var idCable = sinEstado.enlaces[0].id;
      comparar("importar: un cable sin estado no pasa, y se dice cuál",
        errores(sinEstado), ["El cable \"" + idCable + "\" no tiene la propiedad \"estado\": va \"up\" (activo) o \"down\" (caído)."]);
      var sinTipo = clonar(basica);
      delete sinTipo.enlaces[0].tipo;
      comparar("importar: un cable sin tipo no pasa, y se dice cuál",
        errores(sinTipo), ["El cable \"" + idCable + "\" no tiene la propiedad \"tipo\": va \"ethernet\", \"fibra\" o \"wireless\"."]);
      var raro = clonar(basica);
      raro.enlaces[0].estado = "arriba";
      comparar("importar: un estado de cable que no existe no pasa", validarTopologia(raro).ok, false);
      var caido = clonar(basica);
      caido.enlaces[0].estado = "down";
      comparar("importar: un cable caído pasa", validarTopologia(caido).ok, true);

      function conRegistro(tipo, valor) {
        var t = clonar(EJEMPLOS.filter(function (e) {
          return e.topologia.dispositivos.some(function (d) { return d.tipo === "servidor"; });
        })[0].topologia);
        servidorDe(t).servicios = { dns: { zona: "termal.local", recursivo: true, registros: [{ nombre: "www.termal.local", tipo: tipo, valor: valor }] } };
        return t;
      }
      function servidorDe(t) { return t.dispositivos.filter(function (d) { return d.tipo === "servidor"; })[0]; }
      var conNombre = ["CNAME", "MX", "NS", "PTR"];
      comparar("DNS: CNAME, MX, NS y PTR no aceptan una IP",
        conNombre.filter(function (tipo) { return validarTopologia(conRegistro(tipo, "10.45.7.10")).ok; }), []);
      comparar("DNS: CNAME, MX, NS y PTR aceptan un nombre",
        conNombre.filter(function (tipo) { return !validarTopologia(conRegistro(tipo, "otro.termal.local")).ok; }), []);

      // Recuperar el trabajo guardado: la app guarda los registros DNS mientras se escriben.
      var aMedioEscribir = [conRegistro("A", ""), conRegistro("CNAME", "10.45.7.10")];
      servidorDe(aMedioEscribir[0]).servicios.dns.registros[0].nombre = "";
      comparar("recuperar: un registro DNS a medio escribir no pierde la red",
        aMedioEscribir.map(function (t) { var r = recuperar(JSON.stringify(t)); return [importar(JSON.stringify(t)).ok, r.ok]; }),
        [[false, true], [false, true]]);
      function conRouter(cambio) {
        var t = clonar(complejo);
        cambio(buscarDispositivo(t, "r1"));
        return t;
      }
      var otrosEditores = [conRouter(function (r) { r.reglas = [{ accion: "bloquear", origen: "", destino: "" }]; }),
        conRouter(function (r) { r.redirecciones = [{ protocolo: "tcp", puerto: 80, ipInterna: "", puertoInterno: 80 }]; }),
        conRouter(function (r) { r.dhcp = { habilitado: true }; })];
      comparar("recuperar: una regla, una redirección o un DHCP a medio cargar tampoco",
        otrosEditores.map(function (t) { return [importar(JSON.stringify(t)).ok, recuperar(JSON.stringify(t)).ok]; }),
        [[false, true], [false, true], [false, true]]);

      // Lo que una versión anterior abría y guardaba: se lleva a lo que hacía, sin perder la red.
      var viejo = conEscenario({ fallas: "x", objetivos: [null, { tipo: "ping" }], requerimientos: [null, { sector: "A", dispositivos: "pc1" }],
        diseno: { bloqueBase: "10.0.0.0/24", hosts: [] } });
      delete viejo.enlaces[0].estado;
      viejo.enlaces[1].estado = "arriba";
      var reparado = recuperar(JSON.stringify(viejo));
      comparar("recuperar: un cable sin estado válido queda caído, como se comportaba",
        reparado.ok && [reparado.topologia.enlaces[0].estado, reparado.topologia.enlaces[1].estado], ["down", "down"]);
      comparar("recuperar: del escenario se descarta sólo lo que está roto",
        reparado.ok && reparado.topologia.escenario,
        { objetivos: [{ tipo: "ping" }], requerimientos: [{ sector: "A" }], diseno: { bloqueBase: "10.0.0.0/24" } });
      comparar("recuperar: lo reparado se puede importar",
        reparado.ok && importar(JSON.stringify(reparado.topologia)).ok, true);
      var registroNulo = conRegistro("A", "10.45.7.10");
      servidorDe(registroNulo).servicios.dns.registros.unshift(null);
      var sinNulo = recuperar(JSON.stringify(registroNulo));
      comparar("recuperar: un registro que no es un objeto se descarta",
        sinNulo.ok && servidorDe(sinNulo.topologia).servicios.dns.registros.map(function (x) { return x.valor; }), ["10.45.7.10"]);

      var repetido = clonar(basica);
      repetido.enlaces.push(clonar(repetido.enlaces[0]));
      var futuro = clonar(basica);
      futuro.version = VERSION_FORMATO + 1;
      comparar("recuperar: otros errores se siguen rechazando",
        [recuperar(JSON.stringify(repetido)).ok, recuperar(JSON.stringify(futuro)).ok, recuperar("{").ok, recuperar("5").ok, recuperar("null").ok],
        [false, false, false, false, false]);

      var nulos = [function (t) { t.dispositivos.push(null); }, function (t) { t.enlaces.push(null); },
        function (t) { t.dispositivos[0].interfaces = [null]; }, function (t) { t.enlaces.unshift(5); }];
      comparar("importar: un elemento que no es un objeto se explica, sin errores de programa",
        nulos.map(function (cambio) {
          var t = clonar(basica);
          cambio(t);
          try {
            var res = importar(JSON.stringify(t));
            return !res.ok && /no es un objeto/.test(res.errores[0].mensaje) && recuperar(JSON.stringify(t)).ok === false;
          } catch (e) { return e.message; }
        }), [true, true, true, true]);
    })();

    // La celda Wi-Fi del complejo en acción.
    (function () {
      function estadoComplejo(mutacion) {
        var copia = clonar(complejo);
        if (mutacion) {
          mutacion(copia);
        }
        return Motor.crearEstado(copia);
      }
      comparar("ping wifi al servidor",
        Motor.ping(estadoComplejo(), "pc-wifi", "10.45.7.122").exito, true);
      comparar("ping iot al servidor",
        Motor.ping(estadoComplejo(), "iot1", "10.45.7.122").exito, true);
      var vecina = Motor.ping(estadoComplejo(), "pc-wifi", "10.45.7.20");
      comparar("ping wifi a iot exito", vecina.exito, true);
      comparar("ping wifi a iot sin router", vecina.saltos.length, 2);
      comparar("ping wifi a iot no toca r1",
        vecina.saltos.some(function (s) { return s.dispositivo === "r1"; }), false);
      var movilAdmin = Motor.ping(estadoComplejo(), "pc-movil", "10.45.7.66");
      comparar("ping movil a admin exito", movilAdmin.exito, true);
      comparar("ping movil a admin sin router",
        movilAdmin.saltos.some(function (s) { return s.dispositivo === "r1" || s.dispositivo === "r2"; }), false);
      var movilSrv = Motor.ping(estadoComplejo(), "pc-movil", "10.45.7.122");
      comparar("ping movil al servidor exito", movilSrv.exito, true);
      comparar("ping movil al servidor pasa por r1",
        movilSrv.saltos.some(function (s) { return s.dispositivo === "r1"; }), true);
      comparar("ping movil al servidor pasa por r2",
        movilSrv.saltos.some(function (s) { return s.dispositivo === "r2"; }), true);
      var aire = Motor.ping(estadoComplejo(function (copia) {
        buscarInterfaz(buscarDispositivo(copia, "pc-movil"), "wlan0").ip = "10.45.7.10";
        buscarInterfaz(buscarDispositivo(copia, "pc-movil"), "wlan0").prefijo = 26;
      }), "pc-movil", "10.45.7.66");
      comparar("D15 en el aire", aire.diagnostico && aire.diagnostico.codigo, "D15");
      comparar("D15 en el aire menciona al AP",
        !!aire.diagnostico && aire.diagnostico.explicacion.indexOf("punto de acceso") >= 0, true);
      var sinCelda = Motor.ping(estadoComplejo(function (copia) {
        buscarInterfaz(buscarDispositivo(copia, "r1"), "wlan0").habilitada = false;
      }), "pc-wifi", "10.45.7.122");
      var codSin = sinCelda.diagnostico && sinCelda.diagnostico.codigo;
      comparar("sin celda D19 o D10", codSin === "D19" || codSin === "D10", true);
      comparar("sin celda nunca D02", codSin === "D02", false);
      var lejos = Motor.ping(estadoComplejo(function (copia) {
        var iot = buscarDispositivo(copia, "iot1");
        iot.x = 900;
        iot.y = 100;
      }), "iot1", "10.45.7.122");
      comparar("iot lejos D17", lejos.diagnostico && lejos.diagnostico.codigo, "D17");
      comparar("wifi sigue andando con iot lejos",
        Motor.ping(estadoComplejo(function (copia) {
          var iot = buscarDispositivo(copia, "iot1");
          iot.x = 900;
          iot.y = 100;
        }), "pc-wifi", "10.45.7.122").exito, true);
    })();

    // Versionado: cadena de migraciones con un formato de ensayo 2, formato del
    // futuro, y el generador al exportar.
    (function () {
      var ensayo = { 1: function (t) { t.dispositivos = t.dispositivos.map(function (d) { var c = clonar(d); c.etiquetaEnsayo = d.id; return c; }); return t; } };
      var original = clonar(basica);
      var m = migrarCon(original, ensayo, 2);
      comparar("versionado: la migración de ensayo llega al formato 2", [m.ok, m.topologia && m.topologia.version], [true, 2]);
      comparar("versionado: la migración aplica el paso", m.topologia.dispositivos[0].etiquetaEnsayo, original.dispositivos[0].id);
      comparar("versionado: la migración no toca el original", [original.version, original.dispositivos[0].etiquetaEnsayo], [1, undefined]);
      var hueco = migrarCon(clonar(basica), {}, 3);
      comparar("versionado: un salto sin migración es un error", [hueco.ok, hueco.errores.length && hueco.errores[0].campo], [false, "version"]);
      comparar("versionado: el formato actual no necesita migración", migrarTopologia(clonar(basica)).topologia, basica);

      var futuro = clonar(basica);
      futuro.version = VERSION_FORMATO + 1;
      futuro.generador = "OpenRedLab 9.0.0";
      var rf = importar(JSON.stringify(futuro));
      comparar("versionado: un formato del futuro se rechaza nombrando quién lo hizo",
        [rf.ok, rf.errores.length === 1 && rf.errores[0].mensaje.indexOf("OpenRedLab 9.0.0, más nuevo que este") >= 0], [false, true]);
      delete futuro.generador;
      var rf2 = importar(JSON.stringify(futuro));
      comparar("versionado: sin generador, el mensaje nombra el formato",
        [rf2.ok, rf2.errores[0].mensaje.indexOf("formato más nuevo (" + (VERSION_FORMATO + 1) + ")") >= 0], [false, true]);

      var exp = JSON.parse(exportar(basica));
      comparar("versionado: el archivo exportado anota versión y generador", [exp.version, exp.generador], [VERSION_FORMATO, "OpenRedLab " + VERSION_APP]);
      comparar("versionado: exportar no modifica la red", basica.generador, undefined);
      var viejo = clonar(basica);
      viejo.generador = "OpenRedLab 0.9.0";
      comparar("versionado: un generador viejo se reemplaza", JSON.parse(exportar(viejo)).generador, "OpenRedLab " + VERSION_APP);
      var vuelta = importar(exportar(basica));
      comparar("versionado: ida y vuelta", [vuelta.ok, exportar(vuelta.topologia) === exportar(basica)], [true, true]);
      comparar("versionado: exportar para el alumno también anota el generador",
        JSON.parse(exportarParaAlumno(basica)).generador, "OpenRedLab " + VERSION_APP);
      comparar("versionado: VERSION_APP es semver", /^\d+\.\d+\.\d+$/.test(VERSION_APP), true);
    })();

    (function () {
      comparar("enunciado: todos los ejemplos traen situación, tarea y comprobación",
        EJEMPLOS.filter(function (e) {
          return !/^Situación: [\s\S]*\nQué hacer:\n1\. [\s\S]*\nCómo comprobarlo: /.test(e.topologia.enunciado || "");
        }).map(function (e) { return e.id; }), []);
      var roto = clonar(ejemploPorId("complejo-roto").topologia);
      comparar("enunciado: un ejemplo que se abre sano dice que las fallas están en la versión del alumno",
        EJEMPLOS.filter(function (e) {
          var esc = e.topologia.escenario;
          return !!(esc && esc.fallas && esc.fallas.length) && !/Exportar para el alumno/.test(e.topologia.enunciado);
        }).map(function (e) { return e.id; }), []);
      comparar("enunciado: viaja al exportar e importar", importar(exportar(roto)).topologia.enunciado, roto.enunciado);
      comparar("enunciado: lo conserva la versión del alumno", JSON.parse(exportarParaAlumno(roto)).enunciado, roto.enunciado);
      var desafio = clonar(ejemploPorId("desafio-complejo").topologia);
      comparar("enunciado: lo conserva la versión del alumno de un desafío", JSON.parse(exportarParaAlumno(desafio)).enunciado, desafio.enunciado);
      var sin = clonar(roto); delete sin.enunciado;
      comparar("enunciado: es opcional", importar(exportar(sin)).ok, true);
      var malo = clonar(roto); malo.enunciado = ["un renglón"];
      comparar("enunciado: si no es un texto, el archivo se rechaza",
        importar(JSON.stringify(malo)).errores.map(function (e) { return e.campo; }), ["enunciado"]);
      var rec = recuperar(JSON.stringify(malo));
      comparar("enunciado: al recuperar el trabajo guardado se descarta sólo el que no sirve",
        [rec.ok, rec.topologia && rec.topologia.enunciado, rec.topologia && rec.topologia.dispositivos.length],
        [true, undefined, roto.dispositivos.length]);
    })();

    (function () {
      var con = clonar(basica); con.enlaces[0].nombre = "Troncal del aula";
      var vuelta = importar(exportar(con));
      comparar("nombre de cable: viaja al exportar e importar y el id no cambia",
        [vuelta.ok, vuelta.topologia && vuelta.topologia.enlaces[0].nombre, vuelta.topologia && vuelta.topologia.enlaces[0].id],
        [true, "Troncal del aula", basica.enlaces[0].id]);
      var malo = clonar(basica); malo.enlaces[0].nombre = 5;
      comparar("nombre de cable: si no es un texto, el archivo se rechaza",
        importar(JSON.stringify(malo)).errores.map(function (e) { return e.campo; }), ["enlaces." + basica.enlaces[0].id + ".nombre"]);
      var largo = clonar(basica); largo.enlaces[0].nombre = new Array(42).join("x");
      comparar("nombre de cable: uno de más de 40 caracteres se rechaza", importar(JSON.stringify(largo)).ok, false);
      var rec = recuperar(JSON.stringify(malo));
      comparar("nombre de cable: al recuperar el trabajo guardado se descarta sólo el que no sirve",
        [rec.ok, rec.topologia && rec.topologia.enlaces[0].nombre, rec.topologia && rec.topologia.enlaces.length],
        [true, undefined, basica.enlaces.length]);
    })();

    // Velocidad por puerto (SRE-1776): el tope se guarda en el puerto y la del cable se calcula al escribir.
    (function () {
      function red() {
        return { version: 1, nombre: "velocidad", escenario: null,
          dispositivos: [armarPc("pc1", "PC-1", 100, 100, "192.168.1.1", 24, null), armarSwitch("sw1", "SW1", 300, 100),
            armarRouter("r1", "R1", 100, 300, "10.0.0.1", 30, null, 24, null, 24, null, []),
            armarRouter("r2", "R2", 400, 300, "10.0.0.2", 30, null, 24, null, 24, null, [])],
          enlaces: [armarEnlace("a", "pc1", "eth0", "sw1", "fa0/1", "ethernet"), armarEnlace("g", "r1", "g0/0", "r2", "g0/0", "ethernet")] };
      }
      function puerto(t, d, f) { return buscarInterfaz(buscarDispositivo(t, d), f); }
      function cable(t, id) { return t.enlaces.filter(function (e) { return e.id === id; })[0]; }
      function conTope(valor, d, f) { var t = red(); puerto(t, d || "pc1", f || "eth0").velocidadMbps = valor; return t; }
      var malo = importar(JSON.stringify(conTope(25)));
      comparar("velocidad: un valor inventado en un puerto rechaza el archivo y lo nombra",
        [malo.ok, malo.errores.length, /eth0/.test(malo.errores.length ? malo.errores[0].mensaje : ""), /pc1/.test(malo.errores.length ? malo.errores[0].mensaje : "")],
        [false, 1, true, true]);
      comparar("velocidad: tampoco vale un texto", importar(JSON.stringify(conTope("10"))).ok, false);
      comparar("velocidad: los topes de 10 Mbps a 10 Gbps, null o nada se aceptan, aunque no cambien nada",
        [conTope(10), conTope(100), conTope(1000), conTope(2500), conTope(5000), conTope(10000), conTope(null), conTope(1000, "sw1", "fa0/1"), conTope(10, "sw1", "fib0"), red()]
          .map(function (t) { return importar(JSON.stringify(t)).ok; }),
        [true, true, true, true, true, true, true, true, true, true]);
      // Capacidad del puerto (SRE-1777): la tecnología, el módulo o el estándar.
      function conCap(valor, d, f) { var t = red(); puerto(t, d || "pc1", f || "eth0").maxMbps = valor; return t; }
      var malaCap = importar(JSON.stringify(conCap(25))), msgCap = malaCap.errores.length ? malaCap.errores[0].mensaje : "";
      comparar("velocidad: una capacidad inventada en un puerto rechaza el archivo y lo nombra",
        [malaCap.ok, malaCap.errores.length, /eth0/.test(msgCap), /pc1/.test(msgCap)], [false, 1, true, true]);
      comparar("velocidad: tampoco vale un texto como capacidad", importar(JSON.stringify(conCap("1000"))).ok, false);
      comparar("velocidad: las capacidades de cualquier medio, null o nada se aceptan, aunque no cambien nada",
        [conCap(100), conCap(10000), conCap(867), conCap(11), conCap(null), conCap(10000, "sw1", "fib0"), conCap(300, "sw1", "fa0/1"), conCap(2500, "r1", "wlan0")]
          .map(function (t) { return importar(JSON.stringify(t)).ok; }),
        [true, true, true, true, true, true, true, true]);
      comparar("velocidad: una capacidad de otro medio se acepta y no cambia la velocidad del cable",
        [cable(JSON.parse(exportar(conCap(867))), "a").velocidadMbps, cable(JSON.parse(exportar(conCap(10000, "sw1", "fa0/1"))), "a").velocidadMbps], [100, 1000]);
      var sinDato = red();
      sinDato.enlaces.forEach(function (e) { delete e.velocidadMbps; });
      var leido = importar(JSON.stringify(sinDato));
      comparar("velocidad: un cable sin el dato se importa y se exporta con la calculada",
        [leido.ok, leido.ok && JSON.parse(exportar(leido.topologia)).enlaces.map(function (e) { return e.velocidadMbps; })], [true, [100, 1000]]);
      var viejo = red(), antes = JSON.stringify(viejo);
      var escrito = JSON.parse(exportar(viejo));
      comparar("velocidad: el 100 de un archivo anterior entre dos gigabit se exporta como 1000, sin tocar la red",
        [cable(viejo, "g").velocidadMbps, cable(escrito, "g").velocidadMbps, JSON.stringify(viejo) === antes, escrito.version], [100, 1000, true, 1]);
      var ida = importar(exportar(conTope(10)));
      var rota = red();
      rota.enlaces.push({ id: "sinpuntas", estado: "up", tipo: "ethernet" }, null);
      comparar("velocidad: exportar un cable sin puntas no se cae y deja el resto como estaba",
        (function () { try { return JSON.parse(exportar(rota)).enlaces.filter(function (e) { return e && e.id === "g"; })[0].velocidadMbps; } catch (e) { return "falla: " + e.message; } })(), 100);
      comparar("velocidad: el tope sobrevive a exportar e importar",
        [ida.ok, puerto(ida.topologia, "pc1", "eth0").velocidadMbps, cable(ida.topologia, "a").velocidadMbps], [true, 10, 10]);
      var conAmbos = conCap(10000);
      puerto(conAmbos, "pc1", "eth0").velocidadMbps = 5000;
      var ida2 = importar(exportar(conAmbos));
      comparar("velocidad: la capacidad y el tope sobreviven a exportar e importar",
        [ida2.ok, ida2.ok && puerto(ida2.topologia, "pc1", "eth0").maxMbps, ida2.ok && puerto(ida2.topologia, "pc1", "eth0").velocidadMbps], [true, 10000, 5000]);
      function aire(a, b) {
        var t = red();
        t.enlaces.push(armarEnlace("w", "r1", "wlan0", "r2", "wlan0", "wireless", { velocidadMbps: 7 }));
        puerto(t, "r2", "wlan0").modoRadio = "cliente";
        if (a) { puerto(t, "r1", "wlan0").maxMbps = a; }
        if (b) { puerto(t, "r2", "wlan0").maxMbps = b; }
        return t;
      }
      comparar("velocidad: un Wi-Fi se exporta con lo que dan sus estándares y no con lo escrito, también para el alumno",
        [cable(JSON.parse(exportar(aire())), "w").velocidadMbps, cable(JSON.parse(exportar(aire(867, 300))), "w").velocidadMbps,
          cable(JSON.parse(exportarParaAlumno(aire(867, 300))), "w").velocidadMbps], [54, 300, 300]);
      var fibras = red();
      fibras.dispositivos.push(armarSwitch("sw2", "SW2", 500, 100));
      fibras.enlaces.push(armarEnlace("f", "sw1", "fib0", "sw2", "fib0", "fibra", { velocidadMbps: 7 }));
      puerto(fibras, "sw1", "fib0").maxMbps = 10000;
      puerto(fibras, "sw2", "fib0").maxMbps = 10000;
      comparar("velocidad: una fibra de 10 Gbps se exporta a 10 Gbps",
        cable(JSON.parse(exportar(fibras)), "f").velocidadMbps, 10000);
      comparar("velocidad: exportar para el alumno también la calcula",
        cable(JSON.parse(exportarParaAlumno(conTope(10, "r1", "g0/0"))), "g").velocidadMbps, 10);
      var caido = conTope(100, "r1", "g0/0");
      cable(caido, "g").estado = "down";
      cable(caido, "g").velocidadMbps = 7;
      comparar("velocidad: un cable fuera de servicio se exporta con lo que darían sus puertos", cable(JSON.parse(exportar(caido)), "g").velocidadMbps, 100);
      var conHub = clonar(ejemploPorId("bus-hub").topologia);
      puerto(conHub, "pc1", "eth0").velocidadMbps = 10;
      comparar("velocidad: en un hub se exporta la del más lento",
        JSON.parse(exportar(conHub)).enlaces.map(function (e) { return e.velocidadMbps; }), [10, 10, 10, 10]);
      function otros(t) {
        t.enlaces.forEach(function (e) { e.velocidadMbps = 7; });
        var s = JSON.parse(exportar(t));
        return s.enlaces.filter(function (e) { return e.tipo === "wireless" || Motor.esCablePon(s, e); }).map(function (e) { return e.velocidadMbps; });
      }
      var pon = otros(clonar(ejemploPorId("gpon").topologia)), aire = otros(topologiaComplejo());
      comparar("velocidad: al exportar, los cables GPON conservan su valor y los inalámbricos se calculan",
        [pon.length > 0, aire.length > 0, pon.every(function (v) { return v === 7; }), aire.every(function (v) { return v === 54; })], [true, true, true, true]);
      // El tope es parte del puerto: lo siguen la copia, el cambio de modelo y el cambio de nombre.
      var t = conTope(10);
      puerto(t, "r1", "g0/0").velocidadMbps = 100;
      puerto(t, "sw1", "fa0/1").velocidadMbps = 10;
      puerto(t, "pc1", "eth0").maxMbps = 10000;
      puerto(t, "r1", "g0/0").maxMbps = 2500;
      puerto(t, "sw1", "fa0/1").maxMbps = 1000;
      puerto(t, "r1", "fib0").maxMbps = 10000;
      puerto(t, "r1", "wlan0").maxMbps = 867;
      var pegados = pegarEquipos(t, copiarEquipos(t, ["pc1", "r1"]), 60, 60);
      comparar("velocidad: copiar y pegar conserva el tope y la capacidad",
        [puerto(t, pegados[0], "eth0").velocidadMbps, puerto(t, pegados[1], "g0/0").velocidadMbps,
          puerto(t, pegados[0], "eth0").maxMbps, puerto(t, pegados[1], "g0/0").maxMbps, puerto(t, pegados[1], "fib0").maxMbps, puerto(t, pegados[1], "wlan0").maxMbps],
        [10, 100, 10000, 2500, 10000, 867]);
      comparar("velocidad: cambiar el modelo de un switch conserva el tope y la capacidad",
        [cambiarModelo(t, "sw1", "24-puertos").ok, puerto(t, "sw1", "fa0/1").velocidadMbps, puerto(t, "sw1", "fa0/1").maxMbps], [true, 10, 1000]);
      var renombre = cambiarModelo(t, "r1", "8-puertos");
      comparar("velocidad: renombrar los puertos de un router conserva el tope y la capacidad",
        [renombre.ok, puerto(t, "r1", "ether1").velocidadMbps, puerto(t, "r1", "ether1").maxMbps, puerto(t, "r1", "sfp1").maxMbps, puerto(t, "r1", "wlan1").maxMbps],
        [true, 100, 2500, 10000, 867]);
      comparar("velocidad: los topes y las capacidades posibles de un puerto",
        [VELOCIDADES_PUERTO, CAPACIDADES_PUERTO], [[10, 100, 1000, 2500, 5000, 10000], [11, 54, 100, 300, 867, 1000, 1201, 2500, 5000, 10000]]);
      // Los ejemplos: sus cables ya traen la calculada, así la ida y vuelta no cambia nada.
      comparar("velocidad: todos los ejemplos traen en sus cables la velocidad que se calcula",
        EJEMPLOS.filter(function (ej) { return JSON.stringify(JSON.parse(exportar(ej.topologia)).enlaces) !== JSON.stringify(ej.topologia.enlaces); })
          .map(function (ej) { return ej.id; }), []);
      var ej = ejemploPorId("velocidad-enlace");
      comparar("velocidad: está el ejemplo, con su nombre, y valida",
        [ej && ej.nombre, ej && validarTopologia(ej.topologia).errores], ["Velocidad del enlace", []]);
      if (!ej) { return; }
      var v = Motor.velocidades(ej.topologia);
      function entre(a, b) {
        var e = ej.topologia.enlaces.filter(function (x) { return x.a.dispositivo === a && x.b.dispositivo === b; })[0];
        return e ? [v[e.id].mbps, v[e.id].hub, v[e.id].limitan.map(function (l) { return l.dispositivo + ":" + l.interfaz; })] : null;
      }
      comparar("velocidad: en el ejemplo limita el switch", entre("pc1", "sw1"), [100, false, ["sw1:fa0/1"]]);
      comparar("velocidad: en el ejemplo, dos PC directas a 1000", entre("pc3", "pc4"), [1000, false, []]);
      comparar("velocidad: en el ejemplo, el hub anda a la del que tiene tope",
        [entre("pc5", "h1"), entre("h1", "sw1")], [[10, true, ["pc6:eth0"]], [10, true, ["pc6:eth0"]]]);
      comparar("velocidad: en el ejemplo, la fibra con módulos de 10 Gbps, la PC en el switch gigabit y el Wi-Fi 802.11n",
        [entre("sw1", "sw2"), entre("pc7", "sw2"), entre("ap1", "sw2"), entre("ap1", "pc8")],
        [[10000, false, []], [1000, false, []], [1000, false, []], [300, false, ["pc8:wlan0"]]]);
      var est = Motor.crearEstado(ej.topologia);
      comparar("velocidad: en el ejemplo responden los pings",
        [["pc1", "192.168.1.12"], ["pc1", "192.168.1.15"], ["pc2", "192.168.1.16"], ["pc5", "192.168.1.16"], ["pc3", "192.168.2.14"],
          ["pc7", "192.168.1.11"], ["pc8", "192.168.1.11"], ["pc1", "192.168.1.18"]]
          .map(function (p) { return Motor.ping(est, p[0], p[1]).exito; }), [true, true, true, true, true, true, true, true]);
    })();

    return { total: total, pasadas: pasadas, fallos: fallos };
  }

  return {
    VERSION_APP: VERSION_APP,
    VERSION_FORMATO: VERSION_FORMATO,
    EJEMPLOS: EJEMPLOS,
    validarTopologia: validarTopologia,
    migrarTopologia: migrarTopologia,
    exportar: exportar,
    importar: importar,
    aplicarFallas: aplicarFallas,
    exportarParaAlumno: exportarParaAlumno,
    verificarObjetivos: verificarObjetivos,
    verificarDesafio: verificarDesafio,
    nombrePuertoLibre: nombrePuertoLibre,
    cambiarModelo: cambiarModelo,
    renombrarReferencias: renombrarReferencias,
    PUERTOS_ROUTER_MAX: PUERTOS_ROUTER_MAX,
    detectarSectores: detectarSectores,
    TIPOS_FALLA: TIPOS_FALLA,
    TIPOS_OBJETIVO: TIPOS_OBJETIVO,
    opcionesCampo: opcionesCampo,
    normalizarCampo: normalizarCampo,
    leerCampo: leerCampo,
    escribirCampo: escribirCampo,
    aplicarParche: aplicarParche,
    completarItem: completarItem,
    nuevaFalla: nuevaFalla,
    nuevoObjetivo: nuevoObjetivo,
    textoFalla: textoFalla,
    textoObjetivo: textoObjetivo,
    sugerenciasDestino: sugerenciasDestino,
    revisarEscenario: revisarEscenario,
    compararLaboratorio: compararLaboratorio,
    recuperar: recuperar,
    verificarDiseno: verificarDiseno,
    // Las tablas del formato de archivo, para generar su esquema JSON (herramientas/esquema.js).
    FORMATO: {
      TIPOS: TIPOS_VALIDOS, MEDIOS: MEDIOS_VALIDOS, INTERFACES: INTERFACES_ESPERADAS, VELOCIDADES: VELOCIDADES_PUERTO, CAPACIDADES: Motor.CAPACIDADES,
      MODELOS_ROUTER: MODELOS_ROUTER, MODELOS_SWITCH: MODELOS_SWITCH, MODELOS_SPLITTER: MODELOS_SPLITTER,
      PUERTOS_ROUTER_MIN: PUERTOS_ROUTER_MIN, PUERTOS_ROUTER_MAX: PUERTOS_ROUTER_MAX,
      TIPOS_REGISTRO: TIPOS_REGISTRO, TIPOS_FALLA: TIPOS_FALLA, TIPOS_OBJETIVO: TIPOS_OBJETIVO, CLAVES_PARCHE: CLAVES_PARCHE,
      LARGO_NOMBRE_VLAN: LARGO_NOMBRE_VLAN
    },
    subinterfacesVirtuales: subinterfacesVirtuales,
    vlanesEnUso: vlanesEnUsoDe,
    vlanesAsignadas: vlanesAsignadasDe,
    leerVlanes: leerVlanes,
    textoVlanes: textoVlanes,
    leerVlan: leerVlan,
    copiarEquipos: copiarEquipos,
    pegarEquipos: pegarEquipos,
    ordenarTopologia: ordenarTopologia,
    autopruebas: autopruebas
  };
})();
