// Esquema JSON del archivo de red (schema/openredlab.schema.json) y la guía para escribirlo con una IA.
//
// Uso:
//   node herramientas/esquema.js              escribe el esquema y la tabla de puertos de docs/guia-ia.md
//   node herramientas/esquema.js --verificar  sólo compara, y además valida contra el esquema los
//                                             ejemplos, los escenarios y los JSON de la guía; sale con 1
//                                             si algo no coincide
//
// El esquema se genera desde las mismas tablas que usa el simulador para validar (Escenarios.FORMATO):
// si cambian los tipos, los puertos o las fallas, se regenera. Sin dependencias: el validador de abajo
// entiende sólo las palabras del esquema que se usan acá.
var fs = require("fs"), path = require("path");
var RAIZ = path.resolve(__dirname, "..");
var ARCHIVO = path.join(RAIZ, "schema", "openredlab.schema.json");
var GUIA = path.join(RAIZ, "docs", "guia-ia.md");
var URL_ESQUEMA = "https://fhleonardi.github.io/openredlab/schema/openredlab.schema.json";
var capas = require("./pruebas/correr.js");
var Escenarios = capas.Escenarios;
var F = Escenarios.FORMATO;

/* ---------------- Generación ---------------- */

var REF = function (n) { return { $ref: "#/$defs/" + n }; };
var IP = "^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$";
var CIDR = IP.slice(0, -1) + "\\/(3[0-2]|[12]?\\d)$";

// Lo que dice el esquema de cada clase de campo de las fallas y los objetivos.
var CLASES = {
  dispositivo: { type: "string", description: "id de un equipo de la red" },
  interfaz: { type: "string", description: "nombre de un puerto de ese equipo" },
  enlace: { type: "string", description: "id de un cable de la red" },
  prefijo: REF("prefijo"),
  ip: REF("ip"),
  ipOpcional: REF("ipOpcional"),
  cidr: REF("cidr"),
  accion: { enum: ["bloquear", "permitir"] },
  protocoloRegla: { enum: ["icmp", "tcp", "udp"] },
  protocolo: { enum: ["tcp", "udp"] },
  puerto: REF("puerto"),
  numero: { type: "integer", minimum: 0 },
  vlan: REF("idVlan"),
  destino: { type: "string", minLength: 1, description: "una IP o un nombre" },
  nombre: { type: "string", minLength: 1 },
  tipoRegistro: { enum: F.TIPOS_REGISTRO },
  texto: { type: "string" },
  esperado: { enum: ["exito", "falla"] },
  codigo: { type: "string", pattern: "^D\\d{2}$", description: "código de diagnóstico, por ejemplo D27" }
};
// Clases que en el archivo son varias claves (las que elige la interfaz a la vez).
var CLASES_COMPUESTAS = {
  ruta: { destino: REF("ip"), prefijo: REF("prefijo") },
  registro: { nombre: { type: "string", minLength: 1 } },
  servicio: { protocolo: { enum: ["tcp", "udp"] }, puerto: REF("puerto") },
  redireccion: { protocolo: { enum: ["tcp", "udp"] }, puerto: REF("puerto") }
};

// Una falla o un objetivo: { tipo, ...campos }, con los obligatorios requeridos.
function itemDe(def) {
  var props = { tipo: { const: def.tipo } }, req = ["tipo"], anidados = {};
  def.campos.forEach(function (c) {
    if (CLASES_COMPUESTAS[c.clase]) {
      Object.keys(CLASES_COMPUESTAS[c.clase]).forEach(function (k) {
        props[k] = CLASES_COMPUESTAS[c.clase][k];
        if (!c.opcional) { req.push(k); }
      });
      if (c.clase === "registro") { props.tipoRegistro = { enum: F.TIPOS_REGISTRO }; }
      return;
    }
    var partes = c.clave.split(".");
    var esquema = Object.assign({}, CLASES[c.clase] || { type: "string" });
    if (c.etiqueta) { esquema.description = c.etiqueta + (esquema.description ? " (" + esquema.description + ")" : ""); }
    if (partes.length === 2) {
      var a = anidados[partes[0]] || (anidados[partes[0]] = { type: "object", properties: {}, required: [], additionalProperties: false });
      a.properties[partes[1]] = esquema;
      if (!c.opcional) { a.required.push(partes[1]); }
      return;
    }
    props[c.clave] = esquema;
    if (!c.opcional && c.porDefecto === undefined && !c.soloSi) { req.push(c.clave); }
  });
  Object.keys(anidados).forEach(function (k) { props[k] = anidados[k]; req.push(k); });
  var item = { type: "object", title: def.nombre, properties: props, required: req, additionalProperties: false };
  if (def.tipo === "regla-agregada") {
    // Un puerto de destino exige TCP o UDP: con ICMP o sin protocolo, la regla deja la red inválida.
    item.properties.regla.if = { required: ["puerto"], properties: { puerto: { not: { enum: [null, ""] } } } };
    item.properties.regla.then = { required: ["protocolo"], properties: { protocolo: { enum: ["tcp", "udp"] } } };
  }
  return item;
}

// Los puertos de un tipo (y modelo) de equipo: cuántos y cuáles, con su medio.
function juegoDePuertos(lista) {
  return {
    minItems: lista.length, maxItems: lista.length,
    allOf: lista.map(function (p) {
      return { contains: { type: "object", properties: { id: { const: p.id }, medio: { const: p.medio } }, required: ["id", "medio"] } };
    })
  };
}

function reglasPorTipo() {
  var reglas = [];
  function cuando(tipo, modelo, entonces) {
    var si = { properties: { tipo: { const: tipo } }, required: ["tipo"] };
    if (modelo) { si.properties.modelo = { const: modelo }; si.required.push("modelo"); }
    else { si.properties.modelo = { type: "null" }; }
    reglas.push({ if: si, then: entonces });
  }
  F.TIPOS.forEach(function (t) {
    if (t === "router") {
      cuando("router", null, { properties: { interfaces: { minItems: F.PUERTOS_ROUTER_MIN, maxItems: F.PUERTOS_ROUTER_MAX } } });
      Object.keys(F.MODELOS_ROUTER).forEach(function (m) {
        cuando("router", m, { properties: { interfaces: { minItems: F.PUERTOS_ROUTER_MIN, maxItems: F.PUERTOS_ROUTER_MAX } } });
      });
      return;
    }
    cuando(t, null, { properties: { interfaces: juegoDePuertos(F.INTERFACES[t]) } });
  });
  [["switch-l2", F.MODELOS_SWITCH], ["splitter", F.MODELOS_SPLITTER]].forEach(function (par) {
    Object.keys(par[1]).forEach(function (m) { cuando(par[0], m, { properties: { interfaces: juegoDePuertos(par[1][m]) } }); });
  });
  // Qué modelos tiene cada tipo; los demás no llevan modelo.
  reglas.push({ if: { properties: { tipo: { const: "router" } }, required: ["tipo"] },
    then: { properties: { modelo: { enum: [null].concat(Object.keys(F.MODELOS_ROUTER)) } } } });
  reglas.push({ if: { properties: { tipo: { const: "switch-l2" } }, required: ["tipo"] },
    then: { properties: { modelo: { enum: [null].concat(Object.keys(F.MODELOS_SWITCH)) } } } });
  reglas.push({ if: { properties: { tipo: { const: "splitter" } }, required: ["tipo"] },
    then: { properties: { modelo: { enum: [null].concat(Object.keys(F.MODELOS_SPLITTER)) } } } });
  reglas.push({ if: { properties: { tipo: { enum: ["router", "switch-l2", "splitter"] } }, required: ["tipo"] }, else: { properties: { modelo: { type: "null" } } } });
  // Lo que es sólo de routers, y lo que es sólo de servidores.
  reglas.push({ if: { properties: { tipo: { const: "router" } }, required: ["tipo"] }, else: {
    properties: { bridge: { type: "null" }, redirecciones: { maxItems: 0 }, reglas: { maxItems: 0 }, reenviaDns: { enum: [null, false] },
      interfaces: { items: { properties: { nat: { enum: [null, false] }, enBridge: { enum: [null, false] } } } } } } });
  reglas.push({ if: { properties: { tipo: { const: "servidor" } }, required: ["tipo"] }, else: { properties: { servicios: { type: "null" } } } });
  // VLAN: sus puertos son de los switches (no del hub ni de la OLT); las subinterfaces, de los routers.
  reglas.push({ if: { properties: { tipo: { const: "switch-l2" }, modelo: { not: { enum: ["hub", "olt"] } } }, required: ["tipo"] },
    else: { properties: { interfaces: { items: { properties: { vlan: { type: "null" } } } } } } });
  reglas.push({ if: { properties: { tipo: { const: "router" } }, required: ["tipo"] },
    else: { properties: { interfaces: { items: { properties: { subinterfaces: { maxItems: 0 } } } } } } });
  return reglas;
}

function generar() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: URL_ESQUEMA,
    title: "Red de OpenRedLab",
    description: "Archivo de red del simulador OpenRedLab (formato " + Escenarios.VERSION_FORMATO + "). Generado por herramientas/esquema.js: " +
      "no editar a mano. El simulador además controla lo que un esquema no puede: que los id de los cables existan, que cada " +
      "puerto de cobre o fibra tenga un solo cable, que los modos de radio combinen y que los registros DNS sean de su zona.",
    type: "object",
    required: ["version", "nombre", "dispositivos", "enlaces"],
    additionalProperties: false,
    properties: {
      $schema: { type: "string" },
      version: { const: Escenarios.VERSION_FORMATO, description: "Versión del formato de archivo." },
      nombre: { type: "string", minLength: 1, description: "Nombre de la red; se usa como título y para nombrar archivos." },
      generador: { type: "string", description: "Con qué versión del simulador se exportó. Informativo." },
      enunciado: { anyOf: [{ type: "null" }, { type: "string" }], description: "Consigna que se muestra al abrir la red. Un renglón por párrafo (\\n); los que empiezan con «1. » se ven como lista." },
      dispositivos: { type: "array", items: REF("dispositivo") },
      enlaces: { type: "array", items: REF("enlace") },
      vlanes: { anyOf: [{ type: "null" }, { type: "array", items: REF("nombreVlan") }], description: "Nombres de las VLAN; valen para toda la red." },
      escenario: { anyOf: [{ type: "null" }, REF("escenario")] }
    },
    $defs: {
      ip: { type: "string", pattern: IP, description: "IPv4 en decimal con puntos, por ejemplo 192.168.10.1" },
      ipOpcional: { anyOf: [{ type: "null" }, { const: "" }, REF("ip")] },
      prefijo: { type: "integer", minimum: 0, maximum: 32, description: "Largo de la máscara: 24 es 255.255.255.0" },
      cidr: { type: "string", pattern: CIDR, description: "Red con su prefijo, por ejemplo 10.45.7.0/26 (0.0.0.0/0 es cualquiera)" },
      puerto: { type: "integer", minimum: 1, maximum: 65535 },
      interfaz: {
        type: "object", required: ["id", "medio", "habilitada", "prefijo"], additionalProperties: false,
        properties: {
          id: { type: "string", minLength: 1, description: "Nombre del puerto; ver los puertos de cada tipo en docs/guia-ia.md" },
          nombre: { type: "string" },
          medio: { enum: F.MEDIOS },
          habilitada: { type: "boolean" },
          modo: { enum: ["estatico", "dhcp"] },
          ip: REF("ipOpcional"),
          prefijo: REF("prefijo"),
          mascara: { type: ["string", "null"] },
          mac: { type: ["string", "null"], description: "Mejor null: el simulador asigna una." },
          modoRadio: { enum: [null, "", "ap", "cliente", "bridge"], description: "Sólo en puertos wireless." },
          velocidadMbps: { enum: [null].concat(F.VELOCIDADES), description: "Tope que anuncia un puerto de cobre al negociar (no en un hub). Sin esto, Automática: su capacidad." },
          maxMbps: { enum: [null].concat(Object.keys(F.CAPACIDADES).reduce(function (todas, m) { F.CAPACIDADES[m].forEach(function (v) { if (todas.indexOf(v) < 0) { todas.push(v); } }); return todas; }, []).sort(function (a, b) { return a - b; })),
            description: "Capacidad del puerto, según su medio. Cobre (tecnología): " + F.CAPACIDADES.ethernet.join(", ") + ". Fibra (módulo): " + F.CAPACIDADES.fibra.join(", ") + ". Inalámbrico (estándar, velocidad teórica): " + F.CAPACIDADES.wireless.join(", ") + ". Sin esto, la de fábrica (cobre de switch y cámara 100, otro cobre 1000, fibra 1000, Wi-Fi 54). Un valor de otro medio no tiene efecto; un hub anda siempre a 100." },
          nat: { type: ["boolean", "null"], description: "NAT de salida: sólo en routers, en el puerto que va a internet." },
          enBridge: { type: ["boolean", "null"], description: "Puerto miembro del bridge del router; no lleva IP." },
          vlan: { anyOf: [{ type: "null" }, REF("vlanPuerto")], description: "Sólo en puertos de un switch (no un hub ni una OLT). Sin esto, el puerto es de acceso en la VLAN 1." },
          subinterfaces: { type: ["array", "null"], items: REF("subinterfaz"), description: "Sólo en puertos ruteados de un router: una subinterfaz por VLAN (router-on-a-stick)." }
        }
      },
      idVlan: { type: "integer", minimum: 1, maximum: 4094, description: "Número de VLAN (802.1Q)." },
      vlanPuerto: {
        description: "Puerto de acceso (una VLAN, sin etiqueta) o troncal (varias VLAN con etiqueta 802.1Q; la nativa va sin etiqueta).",
        anyOf: [
          { type: "object", required: ["modo", "id"], additionalProperties: false,
            properties: { modo: { const: "acceso" }, id: REF("idVlan") } },
          { type: "object", required: ["modo"], additionalProperties: false,
            properties: { modo: { const: "troncal" },
              permitidas: { anyOf: [{ type: "null" }, { type: "array", minItems: 1, items: REF("idVlan") }], description: "VLAN que lleva. Sin lista, lleva todas." },
              nativa: { anyOf: [{ type: "null" }, REF("idVlan")], description: "VLAN que va sin etiqueta. Sin esto, la 1." } } }
        ]
      },
      subinterfaz: {
        type: "object", required: ["vlan", "prefijo"], additionalProperties: false,
        properties: { vlan: REF("idVlan"), ip: REF("ipOpcional"), prefijo: REF("prefijo"), nat: { type: ["boolean", "null"] } }
      },
      ruta: {
        type: "object", required: ["destino", "prefijo"], additionalProperties: false,
        properties: { destino: REF("ip"), prefijo: REF("prefijo"), siguienteSalto: REF("ipOpcional") }
      },
      regla: {
        type: "object", required: ["accion", "origen", "destino"], additionalProperties: false,
        properties: {
          accion: { enum: ["bloquear", "permitir"] }, origen: REF("cidr"), destino: REF("cidr"),
          protocolo: { enum: [null, "", "icmp", "tcp", "udp"] }, puerto: { anyOf: [{ type: "null" }, { const: "" }, REF("puerto")] },
          entrada: { type: ["string", "null"], description: "Puerto por el que entra el paquete (o «bridge»)." }
        }
      },
      redireccion: {
        type: "object", required: ["protocolo", "puerto", "ipInterna", "puertoInterno"], additionalProperties: false,
        properties: { protocolo: { enum: ["tcp", "udp"] }, puerto: REF("puerto"), ipInterna: REF("ip"), puertoInterno: REF("puerto") }
      },
      dhcp: {
        anyOf: [{ type: "null" }, {
          type: "object", required: ["habilitado"], additionalProperties: false,
          properties: { habilitado: { type: "boolean" }, desde: REF("ipOpcional"), hasta: REF("ipOpcional"), prefijo: REF("prefijo"),
            gateway: REF("ipOpcional"), dns: REF("ipOpcional") }
        }]
      },
      servicios: {
        anyOf: [{ type: "null" }, {
          type: "object", additionalProperties: false,
          properties: {
            escuchando: { type: ["array", "null"], items: { type: "object", required: ["protocolo", "puerto"], additionalProperties: false,
              properties: { protocolo: { enum: ["tcp", "udp"] }, puerto: REF("puerto"), nombre: { type: "string" } } } },
            dns: { anyOf: [{ type: "null" }, {
              type: "object", required: ["zona", "registros"], additionalProperties: false,
              properties: {
                zona: { type: "string", minLength: 1, description: "Dominio del que el servidor es autoritativo, por ejemplo oficina.local" },
                recursivo: { type: "boolean", description: "Si resuelve también nombres de afuera de su zona." },
                registros: { type: "array", items: { type: "object", required: ["nombre", "tipo", "valor"], additionalProperties: false,
                  properties: { nombre: { type: "string" }, tipo: { enum: F.TIPOS_REGISTRO },
                    valor: { type: "string", description: "En un registro A, una IP; en CNAME, MX, NS y PTR, un nombre." },
                    prioridad: { type: ["number", "null"] }, ttl: { type: ["number", "null"] } },
                  if: { required: ["tipo"], properties: { tipo: { const: "A" } } },
                  then: { properties: { valor: REF("ip") } },
                  else: { properties: { valor: { not: REF("ip") } } } } }
              }
            }] }
          }
        }]
      },
      dispositivo: {
        type: "object", required: ["id", "tipo", "nombre", "x", "y", "encendido", "interfaces"], additionalProperties: false,
        properties: {
          id: { type: "string", minLength: 1, description: "Único en la red; minúsculas y guiones, por ejemplo pc-admin." },
          tipo: { enum: F.TIPOS },
          nombre: { type: "string", minLength: 1, description: "El nombre que se ve en el lienzo." },
          modelo: { type: ["string", "null"] },
          x: { type: "number", description: "Posición en el lienzo; «Ordenar» la acomoda." },
          y: { type: "number" },
          encendido: { type: "boolean" },
          interfaces: { type: "array", items: REF("interfaz") },
          gateway: REF("ipOpcional"),
          dns: REF("ipOpcional"),
          rutas: { type: ["array", "null"], items: REF("ruta") },
          dhcp: REF("dhcp"),
          reglas: { type: ["array", "null"], items: REF("regla") },
          politica: { enum: [null, "permitir", "bloquear"] },
          redirecciones: { type: ["array", "null"], items: REF("redireccion") },
          reenviaDns: { type: ["boolean", "null"] },
          bridge: { anyOf: [{ type: "null" }, { type: "object", required: ["prefijo"], additionalProperties: false,
            properties: { ip: REF("ipOpcional"), prefijo: REF("prefijo"), mac: { type: ["string", "null"] }, nat: { type: ["boolean", "null"] },
              habilitada: { type: ["boolean", "null"] } } }] },
          servicios: REF("servicios")
        },
        allOf: reglasPorTipo()
      },
      enlace: {
        type: "object", required: ["id", "a", "b", "tipo", "estado"], additionalProperties: false,
        properties: {
          id: { type: "string", minLength: 1 },
          nombre: { type: ["string", "null"], maxLength: 40, description: "Rótulo del cable; si falta, se ve su id." },
          a: REF("punta"), b: REF("punta"),
          tipo: { enum: F.MEDIOS, description: "Tiene que coincidir con el medio de los dos puertos." },
          estado: { enum: ["up", "down"] },
          velocidadMbps: { type: "number", minimum: 0, description: "En cables que no son GPON (cobre, fibra o inalámbrico) la calcula el simulador con los puertos; lo que se escriba se ignora." },
          retardoMs: { type: "number", minimum: 0 },
          jitterMs: { type: "number", minimum: 0 },
          perdidaPct: { type: "number", minimum: 0, maximum: 100 },
          distanciaKm: { type: "number", minimum: 0, maximum: 100, description: "Longitud de un cable de fibra (GPON)." }
        }
      },
      nombreVlan: {
        type: "object", required: ["id", "nombre"], additionalProperties: false,
        properties: { id: REF("idVlan"), nombre: { type: "string", minLength: 1, maxLength: F.LARGO_NOMBRE_VLAN } }
      },
      punta: {
        type: "object", required: ["dispositivo", "interfaz"], additionalProperties: false,
        properties: { dispositivo: { type: "string", description: "id del equipo" }, interfaz: { type: "string", description: "nombre del puerto" } }
      },
      sector: {
        type: "object", required: ["sector", "hosts", "dispositivos"],
        properties: {
          sector: { type: "string", minLength: 1 },
          hosts: { type: "integer", minimum: 0, description: "Hosts que necesita el sector (0 mientras se arma)" },
          dispositivos: { type: "array", items: { type: "string" }, description: "id de equipos, o «id:puerto» para un puerto de router" }
        }
      },
      falla: { oneOf: F.TIPOS_FALLA.map(itemDe) },
      objetivo: { oneOf: F.TIPOS_OBJETIVO.map(itemDe) },
      escenario: {
        type: "object",
        description: "Un laboratorio (fallas y objetivos) o un desafío VLSM (bloque y sectores). Las fallas nunca van en el archivo del alumno.",
        properties: {
          modo: { enum: ["docente", "desafio", "topologia"] },
          fallas: { type: "array", items: REF("falla") },
          objetivos: { type: "array", items: REF("objetivo") },
          bloqueBase: REF("cidr"),
          bloque: REF("cidr"),
          requerimientos: { type: "array", items: REF("sector") },
          sectores: { type: "array", items: REF("sector") },
          ejercicio: { type: "boolean" },
          diseno: { type: "object" }
        }
      }
    }
  };
}

/* ---------------- Validador mínimo ---------------- */

function tipoDe(v) {
  if (v === null) { return "null"; }
  if (Array.isArray(v)) { return "array"; }
  if (typeof v === "number") { return Number.isInteger(v) ? "integer" : "number"; }
  return typeof v;
}

function validar(raiz, esquema, valor, ruta, errores) {
  if (esquema.$ref) { return validar(raiz, raiz.$defs[esquema.$ref.split("/").pop()], valor, ruta, errores); }
  var antes = errores.length;
  function mal(m) { errores.push(ruta + ": " + m); }
  if (esquema.type) {
    var tipos = [].concat(esquema.type), t = tipoDe(valor);
    if (!tipos.some(function (x) { return x === t || (x === "number" && t === "integer"); })) { mal("tipo " + t + ", se espera " + tipos.join("|")); return false; }
  }
  if ("const" in esquema && JSON.stringify(valor) !== JSON.stringify(esquema.const)) { mal("tiene que ser " + JSON.stringify(esquema.const)); }
  if (esquema.enum && !esquema.enum.some(function (x) { return JSON.stringify(x) === JSON.stringify(valor); })) { mal(JSON.stringify(valor) + " no está en " + JSON.stringify(esquema.enum)); }
  if (typeof valor === "string") {
    if (esquema.minLength && valor.length < esquema.minLength) { mal("texto vacío"); }
    if (esquema.maxLength && valor.length > esquema.maxLength) { mal("texto de más de " + esquema.maxLength + " caracteres"); }
    if (esquema.pattern && !new RegExp(esquema.pattern).test(valor)) { mal(JSON.stringify(valor) + " no cumple el formato"); }
  }
  if (typeof valor === "number") {
    if ("minimum" in esquema && valor < esquema.minimum) { mal(valor + " es menor que " + esquema.minimum); }
    if ("maximum" in esquema && valor > esquema.maximum) { mal(valor + " es mayor que " + esquema.maximum); }
  }
  if (Array.isArray(valor)) {
    if ("minItems" in esquema && valor.length < esquema.minItems) { mal("tiene " + valor.length + " elementos, se esperan al menos " + esquema.minItems); }
    if ("maxItems" in esquema && valor.length > esquema.maxItems) { mal("tiene " + valor.length + " elementos, se esperan como mucho " + esquema.maxItems); }
    if (esquema.items) { valor.forEach(function (x, i) { validar(raiz, esquema.items, x, ruta + "[" + i + "]", errores); }); }
    if (esquema.contains && !valor.some(function (x) { return validar(raiz, esquema.contains, x, ruta, []); })) {
      mal("falta " + JSON.stringify(esquema.contains.properties ? Object.keys(esquema.contains.properties).map(function (k) { return esquema.contains.properties[k].const; }) : esquema.contains));
    }
  }
  if (tipoDe(valor) === "object") {
    (esquema.required || []).forEach(function (k) { if (!(k in valor)) { mal("falta «" + k + "»"); } });
    Object.keys(valor).forEach(function (k) {
      if (esquema.properties && esquema.properties[k]) { validar(raiz, esquema.properties[k], valor[k], ruta + "." + k, errores); }
      else if (esquema.additionalProperties === false) { mal("«" + k + "» no es un campo del formato"); }
    });
  }
  (esquema.allOf || []).forEach(function (s) { validar(raiz, s, valor, ruta, errores); });
  if (esquema.anyOf && !esquema.anyOf.some(function (s) { return validar(raiz, s, valor, ruta, []); })) { mal("no coincide con ninguna forma posible"); }
  if (esquema.oneOf) {
    var buenas = esquema.oneOf.filter(function (s) { return validar(raiz, s, valor, ruta, []); });
    if (buenas.length !== 1) {
      var tipo = valor && valor.tipo, propia = esquema.oneOf.filter(function (s) { return s.properties && s.properties.tipo && s.properties.tipo.const === tipo; })[0];
      if (propia) { validar(raiz, propia, valor, ruta, errores); } else { mal("tipo " + JSON.stringify(tipo) + " desconocido"); }
    }
  }
  if (esquema.if) {
    if (validar(raiz, esquema.if, valor, ruta, [])) { if (esquema.then) { validar(raiz, esquema.then, valor, ruta, errores); } }
    else if (esquema.else) { validar(raiz, esquema.else, valor, ruta, errores); }
  }
  if (esquema.not && validar(raiz, esquema.not, valor, ruta, [])) { mal("no se permite esa forma"); }
  return errores.length === antes;
}

/* ---------------- La guía: tabla de puertos y ejemplos ---------------- */

var MARCA_INICIO = "<!-- puertos:inicio (la genera herramientas/esquema.js) -->";
var MARCA_FIN = "<!-- puertos:fin -->";
var NOMBRES = { pc: "PC", servidor: "Servidor", "switch-l2": "Switch", router: "Router", camara: "Cámara", iot: "IoT",
  ap: "Punto de acceso", internet: "Internet (la nube)", splitter: "Splitter óptico" };

function tablaPuertos() {
  function lista(p) { return p.map(function (x) { return "`" + x.id + "` (" + x.medio + ")"; }).join(", "); }
  var filas = ["| `tipo` | `modelo` | Puertos (`id` y `medio`) |", "|---|---|---|"];
  F.TIPOS.forEach(function (t) {
    if (t === "router") {
      filas.push("| `router` | sin modelo | " + lista(F.INTERFACES.router) + " |");
      Object.keys(F.MODELOS_ROUTER).forEach(function (m) { filas.push("| `router` | `" + m + "` | " + lista(F.MODELOS_ROUTER[m]) + " |"); });
      return;
    }
    filas.push("| `" + t + "` (" + NOMBRES[t] + ") | sin modelo | " + lista(F.INTERFACES[t]) + " |");
    var modelos = t === "switch-l2" ? F.MODELOS_SWITCH : (t === "splitter" ? F.MODELOS_SPLITTER : {});
    Object.keys(modelos).forEach(function (m) {
      var p = modelos[m];
      var texto = p.length > 12 ? lista(p.slice(0, 2)) + " … " + lista(p.slice(-2)) + " (" + p.length + " puertos)" : lista(p);
      filas.push("| `" + t + "` | `" + m + "` | " + texto + " |");
    });
  });
  return filas.join("\n") + "\n\nEn todos los equipos **menos el router** van exactamente esos puertos, ni más ni menos. " +
    "Un router trae los de la tabla al agregarlo, pero puede tener entre " + F.PUERTOS_ROUTER_MIN + " y " + F.PUERTOS_ROUTER_MAX +
    " puertos, con cualquier nombre.";
}

function guiaConTabla(texto) {
  var a = texto.indexOf(MARCA_INICIO), b = texto.indexOf(MARCA_FIN);
  if (a < 0 || b < a) { throw new Error("docs/guia-ia.md no tiene las marcas de la tabla de puertos."); }
  return texto.slice(0, a + MARCA_INICIO.length) + "\n" + tablaPuertos() + "\n" + texto.slice(b);
}

function bloquesJson(texto) {
  var out = [], re = /```json\n([\s\S]*?)```/g, m;
  while ((m = re.exec(texto))) { out.push(m[1]); }
  return out;
}

/* ---------------- Principal ---------------- */

function leer(ruta) { return fs.readFileSync(ruta, "utf8").replace(/\r\n/g, "\n"); }

var verificar = process.argv.indexOf("--verificar") >= 0;
var esquema = generar();
var textoEsquema = JSON.stringify(esquema, null, 2) + "\n";
var guia = guiaConTabla(leer(GUIA));
var problemas = [];

if (verificar) {
  if (!fs.existsSync(ARCHIVO) || leer(ARCHIVO) !== textoEsquema) { problemas.push("schema/openredlab.schema.json no está al día. Corré: node herramientas/esquema.js"); }
  if (leer(GUIA) !== guia) { problemas.push("La tabla de puertos de docs/guia-ia.md no está al día. Corré: node herramientas/esquema.js"); }
} else {
  fs.mkdirSync(path.dirname(ARCHIVO), { recursive: true });
  fs.writeFileSync(ARCHIVO, textoEsquema);
  fs.writeFileSync(GUIA, guia);
  console.log("schema/openredlab.schema.json y la tabla de docs/guia-ia.md escritos. " +
    "Si cambió la tabla, corré también python herramientas/ensamblar.py para regenerar la página de la guía.");
}

// Todas las redes conocidas cumplen el esquema y el simulador las importa.
var redes = Escenarios.EJEMPLOS.map(function (e) { return { nombre: "ejemplo " + e.id, red: JSON.parse(JSON.stringify(e.topologia)) }; });
["escenarios", "escenarios-docente"].forEach(function (dir) {
  var d = path.join(RAIZ, dir);
  if (!fs.existsSync(d)) { return; }
  fs.readdirSync(d).filter(function (f) { return f.endsWith(".json"); }).forEach(function (f) {
    redes.push({ nombre: dir + "/" + f, red: JSON.parse(leer(path.join(d, f))) });
  });
});
bloquesJson(guia).forEach(function (t, i) {
  var red;
  try { red = JSON.parse(t); } catch (e) { problemas.push("docs/guia-ia.md, JSON " + (i + 1) + ": no es JSON válido (" + e.message + ")"); return; }
  if (red && red.dispositivos) {
    redes.push({ nombre: "docs/guia-ia.md, ejemplo " + (i + 1), red: red });
    var imp = Escenarios.importar(t);
    if (!imp.ok) { problemas.push("docs/guia-ia.md, ejemplo " + (i + 1) + ": el simulador no lo importa: " + imp.errores.map(function (e) { return e.mensaje; }).join(" | ")); }
  }
});
redes.forEach(function (r) {
  var errores = [];
  validar(esquema, esquema, r.red, "red", errores);
  if (errores.length) { problemas.push(r.nombre + " no cumple el esquema: " + errores.slice(0, 5).join("; ")); }
});

// Y el esquema rechaza los errores típicos de quien escribe el archivo a mano.
var base = JSON.parse(JSON.stringify(Escenarios.EJEMPLOS.filter(function (e) { return e.id === "oficina-dns"; })[0].topologia));
// Un servidor DNS con un solo registro, para probar que el esquema revise su valor.
function servidorCon(registro) {
  return { id: "srv", tipo: "servidor", nombre: "Servidor", x: 0, y: 0, encendido: true,
    interfaces: [{ id: "eth0", medio: "ethernet", habilitada: true, prefijo: 24 }], servicios: { dns: { zona: "oficina.local", registros: [registro] } } };
}
var malos = {
  "un tipo que no existe": function (t) { t.dispositivos[0].tipo = "notebook"; },
  "una PC sin su puerto wlan0": function (t) { var pc = t.dispositivos.filter(function (d) { return d.tipo === "pc"; })[0]; pc.interfaces = pc.interfaces.slice(0, 1); },
  "un puerto con otro nombre": function (t) { var pc = t.dispositivos.filter(function (d) { return d.tipo === "pc"; })[0]; pc.interfaces[0].id = "eth1"; },
  "una IP mal escrita": function (t) { t.dispositivos[0].interfaces[0].ip = "192.168.1"; },
  "un prefijo fuera de rango": function (t) { t.dispositivos[0].interfaces[0].prefijo = 33; },
  "una falla de un tipo inventado": function (t) { t.escenario = { fallas: [{ tipo: "cable-mordido", enlace: "l1" }] }; },
  "una falla sin su campo obligatorio": function (t) { t.escenario = { fallas: [{ tipo: "gateway-incorrecto", dispositivo: "pc1" }] }; },
  "un campo que no existe": function (t) { t.dispositivos[0].color = "rojo"; },
  "un modelo de otro tipo": function (t) { var pc = t.dispositivos.filter(function (d) { return d.tipo === "pc"; })[0]; pc.modelo = "hub"; },
  "un registro MX con una IP": function (t) { t.dispositivos.push(servidorCon({ nombre: "oficina.local", tipo: "MX", valor: "192.168.10.5" })); },
  "un registro A con un nombre": function (t) { t.dispositivos.push(servidorCon({ nombre: "www.oficina.local", tipo: "A", valor: "web.oficina.local" })); },
  "una velocidad de puerto inventada": function (t) { t.dispositivos[0].interfaces[0].velocidadMbps = 25; },
  "una capacidad de puerto inventada": function (t) { t.dispositivos[0].interfaces[0].maxMbps = 25; },
  "un puerto de PC con VLAN": function (t) { t.dispositivos.filter(function (d) { return d.tipo === "pc"; })[0].interfaces[0].vlan = { modo: "acceso", id: 10 }; },
  "una VLAN fuera de rango": function (t) { var sw = t.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0]; sw.interfaces[0].vlan = { modo: "acceso", id: 4095 }; },
  "un troncal sin ninguna VLAN permitida": function (t) { var sw = t.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0]; sw.interfaces[0].vlan = { modo: "troncal", permitidas: [] }; },
  "un puerto de hub con VLAN": function (t) {
    var sw = t.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0];
    sw.modelo = "hub"; sw.interfaces = sw.interfaces.slice(0, 8); sw.interfaces[0].vlan = { modo: "acceso", id: 10 };
  },
  "un modo de VLAN que no existe": function (t) { var sw = t.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0]; sw.interfaces[0].vlan = { modo: "hibrido", id: 10 }; },
  "subinterfaces en un switch": function (t) { var sw = t.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0]; sw.interfaces[0].subinterfaces = [{ vlan: 10, prefijo: 24 }]; },
  "una falla de VLAN con una VLAN inválida": function (t) { t.escenario = { fallas: [{ tipo: "vlan-cambiada", dispositivo: "sw1", interfaz: "fa0/1", vlan: 0 }] }; },
  "un nombre de VLAN sin número": function (t) { t.vlanes = [{ nombre: "Ventas" }]; },
  "una regla agregada con puerto e ICMP": function (t) {
    t.escenario = { fallas: [{ tipo: "regla-agregada", dispositivo: "r1", regla: { accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", protocolo: "icmp", puerto: 80 } }] };
  }
};
// Y acepta lo que el simulador escribe aunque esté a medio hacer: un sector con 0 hosts.
var aMedias = JSON.parse(JSON.stringify(base));
aMedias.escenario = { modo: "desafio", bloqueBase: "10.45.7.0/24", requerimientos: [{ sector: "Nuevo sector", hosts: 0, dispositivos: [] }] };
var erroresMedias = [];
if (!validar(esquema, esquema, aMedias, "red", erroresMedias)) { problemas.push("El esquema rechaza un sector recién creado (0 hosts): " + erroresMedias.slice(0, 2).join("; ")); }
// Sólo palabras estándar de JSON Schema: un validador en modo estricto (como Ajv) rechaza las demás.
var PALABRAS = ["$schema", "$id", "$ref", "$defs", "title", "description", "type", "required", "additionalProperties", "properties",
  "items", "minItems", "maxItems", "contains", "const", "enum", "minimum", "maximum", "minLength", "maxLength", "pattern", "anyOf", "oneOf", "allOf",
  "not", "if", "then", "else", "dependentRequired"];
(function revisar(nodo, ruta) {
  if (!nodo || typeof nodo !== "object" || Array.isArray(nodo)) { if (Array.isArray(nodo)) { nodo.forEach(function (x, i) { revisar(x, ruta + "[" + i + "]"); }); } return; }
  Object.keys(nodo).forEach(function (k) {
    if (PALABRAS.indexOf(k) < 0) { problemas.push("El esquema usa una palabra que no es de JSON Schema: «" + k + "» en " + ruta); return; }
    if (k === "properties" || k === "$defs") { Object.keys(nodo[k]).forEach(function (p) { revisar(nodo[k][p], ruta + "." + k + "." + p); }); }
    else if (typeof nodo[k] === "object" && k !== "const" && k !== "enum") { revisar(nodo[k], ruta + "." + k); }
  });
})(esquema, "esquema");
Object.keys(malos).forEach(function (caso) {
  var t = JSON.parse(JSON.stringify(base));
  malos[caso](t);
  if (validar(esquema, esquema, t, "red", [])) { problemas.push("El esquema acepta " + caso + "."); }
});

if (problemas.length) {
  problemas.forEach(function (p) { console.log("✗ " + p); });
  process.exit(1);
}
console.log("Esquema: " + redes.length + " redes lo cumplen y rechaza los " + Object.keys(malos).length + " errores típicos.");
