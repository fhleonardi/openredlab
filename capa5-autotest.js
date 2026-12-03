/* capa5-autotest.js — Capa 5: ensamblado lógico, Autotest y arranque.
 *
 * Objeto global `Autotest` con `correr()` según el §2 de 05-capa5-ensamblado.
 * No reescribe ninguna capa anterior: sólo lee `Red`, `Motor`, `Escenarios`
 * y `UI`. JavaScript vanilla, sin DOM salvo para inspeccionar lo que la
 * capa 4 ya dibujó y para mostrar el informe.
 *
 * Convenciones:
 * - Español rioplatense en textos, comentarios y variables.
 * - Ninguna petición de red, ninguna referencia externa.
 * - Los criterios que mutan trabajan sobre copias profundas.
 * - Al terminar se restaura la topología y el modo del usuario.
 * - Las agujas de búsqueda (nombres de APIs de red y palabras de relleno)
 *   se arman por partes para que el propio código no las contenga en texto.
 */

var Autotest = (function () {
  "use strict";

  function clonar(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function ejemploPorId(id) {
    for (var i = 0; i < Escenarios.EJEMPLOS.length; i++) {
      if (Escenarios.EJEMPLOS[i].id === id) {
        return Escenarios.EJEMPLOS[i];
      }
    }
    return null;
  }

  function dispEn(topo, id) {
    var lista = topo.dispositivos || [];
    for (var i = 0; i < lista.length; i++) {
      if (lista[i].id === id) {
        return lista[i];
      }
    }
    return null;
  }

  function ifaceEn(disp, idIf) {
    if (!disp || !disp.interfaces) {
      return null;
    }
    for (var i = 0; i < disp.interfaces.length; i++) {
      if (disp.interfaces[i].id === idIf) {
        return disp.interfaces[i];
      }
    }
    return null;
  }

  function enlaceEn(topo, id) {
    var lista = topo.enlaces || [];
    for (var i = 0; i < lista.length; i++) {
      if (lista[i].id === id) {
        return lista[i];
      }
    }
    return null;
  }

  /* Cada caso de redes se cuenta en tres partes: qué se armó, qué tiene que
   * pasar y qué hizo el simulador. Varios casos son errores puestos a
   * propósito: ahí lo correcto es que el simulador los detecte, y el informe
   * lo aclara para que el verde no se lea como "la red está bien". */
  var CASOS = {
    2: {
      conError: false,
      situacion: "La red del Complejo turístico tal como viene: PC-Admin (10.45.7.66/27) hace ping al Servidor " +
        "(10.45.7.122/29), que está detrás de dos routers.",
      esperado: "El ping responde."
    },
    3: {
      conError: true,
      situacion: "PC-Admin en 10.45.7.94 con puerta de enlace 10.45.7.65. Con /27 su red va de 10.45.7.64 a .95 y la " +
        "puerta de enlace está adentro; si la máscara pasa a /28, la red es 10.45.7.80 – .95 y 10.45.7.65 queda afuera.",
      esperado: "Con /27 el ping al Servidor responde; con /28 falla con D09 (la puerta de enlace está fuera de tu red)."
    },
    4: {
      conError: true,
      situacion: "Se deshabilita la interfaz g0/0 de R1, la que tiene la dirección 10.45.7.65.",
      esperado: "R1 no puede usar esa dirección: D01 (interfaz deshabilitada)."
    },
    5: {
      conError: true,
      situacion: "Se borra de R2 la ruta hacia 10.45.7.64/27, la red de PC-Admin. La ida hacia el Servidor sigue teniendo camino.",
      esperado: "El ping llega al Servidor, pero R2 no sabe cómo devolver la respuesta: D12 (falla la vuelta), " +
        "no D11 (fallaría la ida)."
    },
    6: {
      conError: true,
      situacion: "PC-1 en 192.168.1.0/24 y PC-2 en 192.168.2.0/24, conectadas al mismo switch.",
      esperado: "No se comunican: D15. El switch no mira direcciones IP y no enruta; para pasar de una subred a otra " +
        "hace falta un router."
    },
    7: {
      conError: false,
      situacion: "Cálculo de la subred de 10.45.7.66/27, con puerta de enlace 10.45.7.65.",
      esperado: "Máscara 255.255.255.224, red 10.45.7.64, broadcast 10.45.7.95, hosts de 10.45.7.65 a 10.45.7.94 " +
        "(30 hosts), y la puerta de enlace dentro de la subred."
    },
    8: {
      conError: false,
      situacion: "R-DHCP reparte el rango 192.168.1.50 – .60; una PC conectada al switch pide dirección.",
      esperado: "La PC recibe una dirección del rango tras los cuatro mensajes: DISCOVER, OFFER, REQUEST y ACK."
    },
    17: {
      conError: false,
      situacion: "El mismo ping de PC-Admin al Servidor, mirado tramo por tramo: PC-Admin → R1 → R2 → Servidor, " +
        "con SW-Admin y SW-Servidores en el medio.",
      esperado: "En cada salto de router la trama cambia (MAC de origen y de destino), pero el paquete IP conserva su " +
        "origen y su destino; el TTL baja uno por router. Los switches pasan la trama sin cambiarla."
    },
    18: {
      conError: true,
      situacion: "Una PC con IP privada (192.168.1.10) sale a internet por R-Borde, que tiene la IP pública 200.45.7.2 " +
        "en su puerto hacia la nube, y hace ping a 8.8.8.8. Primero sin NAT y después con NAT en ese puerto.",
      esperado: "Sin NAT el pedido llega, pero la respuesta no puede volver a una IP privada: D28. Con NAT, R-Borde cambia " +
        "la IP de origen por 200.45.7.2 al salir, y a la respuesta la traduce de vuelta: el ping responde."
    },
    19: {
      conError: false,
      situacion: "En el ejemplo «Oficina con DNS propio», PC-1 le pregunta a su servidor, SRV-DNS, por intranet.oficina.local " +
        "(de su zona) y por google.com (de afuera), y repite la segunda consulta.",
      esperado: "SRV-DNS responde intranet.oficina.local con autoridad. Para google.com consulta la raíz, el servidor de .com y el " +
        "autoritativo de google.com (consultas iterativas), responde sin autoridad y la guarda en su caché: la segunda vez contesta desde ahí."
    },
    20: {
      conError: false,
      situacion: "Tres PC conectadas a un mismo equipo: primero un hub y después un switch.",
      esperado: "Con el hub, las tres comparten el medio: 1 dominio de colisión. Con el switch, cada puerto es su propio dominio: 3. " +
        "En los dos casos es 1 solo dominio de broadcast, porque ni el hub ni el switch lo cortan (lo corta un router)."
    },
    21: {
      conError: true,
      situacion: "En la oficina, PC-1 se conecta a SRV-DNS por HTTP (TCP 80), que está activo, y por SSH (TCP 22), que no.",
      esperado: "Por HTTP, el handshake de tres pasos (SYN, SYN-ACK, ACK), el pedido GET y su respuesta. Por SSH la red llega, " +
        "pero nadie escucha en el 22: el servidor responde RST y el diagnóstico es D31, no un problema de red."
    },
    22: {
      conError: true,
      situacion: "En el complejo, R2 pasa a «denegar todo y permitir lo necesario»: política por defecto bloquear y una sola regla que " +
        "permite TCP 80 hacia el Servidor. PC-Admin se conecta al Servidor por HTTP y por SSH; primero con R2 como router y después como firewall.",
      esperado: "Con R2 como router, HTTP falla: el pedido pasa, pero la respuesta no coincide con ninguna regla y la política la bloquea (D27 en la vuelta). " +
        "Como firewall, HTTP funciona porque recuerda la conversación y deja volver la respuesta. SSH falla en los dos casos por la política (D27)."
    },
    23: {
      conError: true,
      situacion: "En el complejo, el cable R1–R2 pasa a tener 10 ms de jitter y después 100 % de pérdida. PC-Admin manda 10 pings al Servidor.",
      esperado: "Con jitter, los 10 vuelven, pero con tiempos distintos: el ping informa mínimo, media y máximo. Con 100 % de pérdida " +
        "no vuelve ninguno, aunque el camino existe: D32, un problema de calidad del enlace y no de configuración."
    },
    29: {
      conError: true,
      situacion: "En «Dos sitios por internet», PC-Casa se conecta por HTTP a SRV-Web (203.0.113.10), en la oficina. Después se cae el cable " +
        "entre R-Oficina y su nube.",
      esperado: "Con todo conectado, el paquete sale por el NAT de R-Casa, cruza de Internet (casa) a Internet (oficina), que son la misma internet, " +
        "y R-Oficina se lo entrega al servidor: la conexión se abre. Con el cable caído, internet no llega hasta el servidor: D34, y falla también el ping."
    },
    35: {
      conError: false,
      situacion: "En «Bus (medio compartido con un hub)», PC-1 y PC-2 transmiten a la vez. Después se hace lo mismo en «Topología en estrella», " +
        "donde el equipo central es un switch.",
      esperado: "Con el hub las señales chocan: se ve la colisión, la señal de atasco y la espera al azar, y las dos tramas llegan en un reintento. " +
        "Con el switch cada equipo está en su propio dominio de colisión: no hay choque."
    },
    37: {
      conError: false,
      situacion: "En «MikroTik de fábrica», ether2 a ether5 y el Wi-Fi están en un bridge con la IP 192.168.88.1/24. PC-1 (ether2) le hace ping " +
        "a PC-2 (ether3) y después al servidor, que está en ether6, un puerto ruteado con la red 10.0.6.0/24.",
      esperado: "Entre PC-1 y PC-2 el bridge reenvía la trama como un switch: misma red, entrega directa, sin enrutar y sin bajar el TTL. " +
        "Hacia el servidor el paquete sí pasa por el router: entra por el bridge, sale por ether6 y el TTL baja."
    },
    31: {
      conError: true,
      situacion: "En «Servidor publicado con redirección de puertos», SRV-Web tiene IP privada (192.168.50.10). PC-Casa se conecta por HTTP a la IP pública " +
        "de R-Oficina (200.51.3.2). Después se le quita a R-Oficina la redirección del TCP 80.",
      esperado: "Con la redirección, R-Oficina cambia el destino por 192.168.50.10:80 y la conexión la atiende SRV-Web; la respuesta vuelve con el origen " +
        "público del router. Sin la redirección, el pedido lo recibe el router, que no da servicios: D31."
    },
    12: {
      conError: true,
      situacion: "En el desafío VLSM, el sector Cámaras se arma con el router en 10.45.7.41/28, al lado del Wi-Fi " +
        "en 10.45.7.0/26 (.0 – .63).",
      esperado: "El verificador marca dos errores de diseño: una /28 empieza en múltiplos de 16, así que una subred " +
        "pensada desde .40 no está alineada; y .41/28 pertenece a 10.45.7.32/28, que cae adentro del Wi-Fi."
    }
  };

  function fila(n, criterio, pasa, detalle) {
    var r = { n: n, criterio: criterio, pasa: !!pasa, detalle: detalle || "" };
    var caso = CASOS[n];
    if (caso) {
      r.conError = caso.conError;
      r.situacion = caso.situacion;
      r.esperado = caso.esperado;
    }
    return r;
  }

  // Recorrido de un ping con los nombres visibles, sin repeticiones seguidas.
  function recorridoPorNombre(topo, res) {
    var nombres = [];
    (res.saltos || []).forEach(function (s) {
      var d = dispEn(topo, s.dispositivo);
      var n = d ? (d.nombre || d.id) : s.dispositivo;
      if (nombres[nombres.length - 1] !== n) { nombres.push(n); }
    });
    return nombres.join(" → ");
  }

  function diagnosticoTexto(res) {
    var dg = res && res.diagnostico;
    return dg ? dg.codigo + " (" + dg.titulo + ")" : "sin diagnóstico";
  }

  function modoActualDom() {
    try {
      var activo = document.querySelector(".simbarra [data-modo].activo");
      if (activo) {
        return activo.getAttribute("data-modo");
      }
    } catch (e) {
      /* sin DOM: se sigue igual */
    }
    return "topologia";
  }

  /* Agujas armadas por partes: el fuente nunca trae los literales juntos. */
  function agujaRed() {
    var a = "fe" + "tch";
    var b = "XML" + "HttpRequest";
    var c = "im" + "port(";
    return { a: a, b: b, c: c };
  }

  function agujaRelleno() {
    var a = "TO" + "DO";
    var b = "lo" + "rem";
    var c = "FIX" + "ME";
    return [a, b, c];
  }

  function crit01() {
    var nombre = "El archivo no hace peticiones de red salvo la consulta DNS real a pedido, a un único host fijo";
    try {
      var html = document.documentElement.outerHTML || "";
      var ag = agujaRed();
      var bajos = html.toLowerCase();
      // La única llamada admitida es la consulta DNS sobre HTTPS a pedido (SRE-1029).
      var llamadas = html.split(ag.a + "(").length - 1 + html.split(ag.a + " (").length - 1;
      var urlFija = "https://cloudflare-dns.com/dns-query";
      var tieneFetch = llamadas > 1 || (llamadas === 1 && html.indexOf('DOH_URL = "' + urlFija + '"') < 0);
      var metaCsp = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
      var csp = metaCsp ? metaCsp.getAttribute("content") || "" : "";
      var cspOk = /default-src 'none'/.test(csp) && /connect-src https:\/\/cloudflare-dns\.com(;|$)/.test(csp) &&
        !/connect-src[^;]*(\*|http:)/.test(csp) && !/script-src[^;]*https?:/.test(csp);
      var tieneXhr = html.indexOf(ag.b) >= 0;
      var tieneImportDin = html.indexOf(ag.c) >= 0 || html.indexOf(ag.c.trim()) >= 0 && false;
      var imp = "im" + "port";
      var tieneImportFn = new RegExp("\\b" + imp + "\\s*\\(").test(html);
      var srcExt = /<(script|img|iframe)[^>]+\bsrc\s*=\s*["']\s*(https?:|\/\/)/i.test(html);
      // La dirección canónica (rel="canonical") sólo le dice a los buscadores cuál es la página: no carga nada.
      var hrefExt = /<link(?![^>]*\brel\s*=\s*["']canonical["'])[^>]+\bhref\s*=\s*["']\s*(https?:|\/\/)/i.test(html);
      var cssUrlExt = /url\s*\(\s*["']?\s*(https?:|\/\/)/i.test(html);
      var problemas = [];
      if (tieneFetch) {
        problemas.push("hay " + llamadas + " llamadas de red (" + ag.a + ") o no es la de la URL fija");
      }
      if (!cspOk) {
        problemas.push("falta la política de seguridad que limita la red al host fijo");
      }
      if (tieneXhr) {
        problemas.push("aparece " + ag.b);
      }
      if (tieneImportFn || tieneImportDin) {
        problemas.push("aparece carga dinámica de módulos");
      }
      if (srcExt) {
        problemas.push("hay etiqueta con src externo");
      }
      if (hrefExt) {
        problemas.push("hay etiqueta con href externo");
      }
      if (cssUrlExt) {
        problemas.push("hay url externa en estilos");
      }
      /* Los blobs locales (URL.createObjectURL) no son red: se admiten. */
      void bajos;
      if (problemas.length === 0) {
        return fila(1, nombre, true, "Una sola llamada de red, hacia " + urlFija + ", limitada por la política de seguridad; sin otras referencias externas.");
      }
      return fila(1, nombre, false, "Se esperaba una sola llamada de red, a la URL fija y limitada por la política de seguridad, y se encontró: " + problemas.join("; ") + ".");
    } catch (e) {
      return fila(1, nombre, false, "No se pudo inspeccionar el documento: " + e.message);
    }
  }

  function crit02() {
    var nombre = "Ping de punta a punta: PC-Admin llega al Servidor atravesando dos routers";
    try {
      var ej = ejemploPorId("complejo");
      if (!ej) {
        return fila(2, nombre, false, "No se encontró el ejemplo «Complejo turístico».");
      }
      var topo = clonar(ej.topologia);
      var res = Motor.ping(Motor.crearEstado(topo), "pc-admin", "10.45.7.122");
      if (res.exito) {
        return fila(2, nombre, true, "Responde, recorriendo " + recorridoPorNombre(topo, res) + ".");
      }
      return fila(2, nombre, false, "No respondió: " + diagnosticoTexto(res) + ".");
    } catch (e) {
      return fila(2, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit17() {
    var nombre = "En cada salto cambia la trama, no el paquete IP";
    try {
      var ej = ejemploPorId("complejo");
      var topo = clonar(ej.topologia);
      var res = Motor.ping(Motor.crearEstado(topo), "pc-admin", "10.45.7.122");
      var ida = (res.tramas || []).filter(function (t) { return t.sentido === "ida"; });
      if (!res.exito || ida.length !== 3) {
        return fila(17, nombre, false, "Se esperaban 3 tramas de ida y hubo " + ida.length + ".");
      }
      var ipFija = ida.every(function (t) { return t.ipOrigen === "10.45.7.66" && t.ipDestino === "10.45.7.122"; });
      var macCambia = ida[0].macDestino !== ida[1].macDestino && ida[1].macDestino !== ida[2].macDestino;
      var ttls = ida.map(function (t) { return t.ttl; }).join(", ");
      var switches = ida[0].atraviesa.concat(ida[2].atraviesa).map(function (id) {
        var d = dispEn(topo, id);
        return d ? (d.nombre || d.id) : id;
      });
      var pasa = ipFija && macCambia && ttls === "64, 63, 62" && switches.length === 2;
      return fila(17, nombre, pasa, "La MAC de destino cambia en cada tramo; la IP sigue siendo 10.45.7.66 → 10.45.7.122; " +
        "el TTL va " + ttls + "; " + switches.join(" y ") + " pasan la trama sin cambiarla.");
    } catch (e) {
      return fila(17, nombre, false, "Excepción: " + e.message);
    }
  }

  // PC — switch — R-Borde — nube, para los casos de NAT.
  function redConInternet(nat) {
    function puerto(id, ip, prefijo) {
      return { id: id, nombre: id, medio: "ethernet", habilitada: true, modo: "estatico", ip: ip, prefijo: prefijo, mac: null };
    }
    function equipo(id, tipo, nombre, puertos, extra) {
      var d = { id: id, tipo: tipo, nombre: nombre, x: 0, y: 0, encendido: true, interfaces: puertos, gateway: null, dns: null, rutas: [], dhcp: null };
      for (var k in (extra || {})) { d[k] = extra[k]; }
      return d;
    }
    function cable(id, a, ia, b, ib) {
      return { id: id, tipo: "ethernet", estado: "up", a: { dispositivo: a, interfaz: ia }, b: { dispositivo: b, interfaz: ib } };
    }
    var salida = puerto("g0/1", "200.45.7.2", 30);
    if (nat) { salida.nat = true; }
    return {
      version: 1, nombre: "Salida a internet",
      dispositivos: [
        equipo("pc1", "pc", "PC-Casa", [puerto("eth0", "192.168.1.10", 24)], { gateway: "192.168.1.1" }),
        equipo("sw1", "switch-l2", "SW", [puerto("fa0/1", null, 24), puerto("fa0/2", null, 24)]),
        equipo("r1", "router", "R-Borde", [puerto("g0/0", "192.168.1.1", 24), salida],
          { rutas: [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }] }),
        equipo("nube", "internet", "Internet", [puerto("eth0", "200.45.7.1", 30)])
      ],
      enlaces: [cable("l1", "pc1", "eth0", "sw1", "fa0/1"), cable("l2", "r1", "g0/0", "sw1", "fa0/2"), cable("l3", "r1", "g0/1", "nube", "eth0")]
    };
  }

  function crit18() {
    var nombre = "Sin NAT, la respuesta de internet no vuelve a una IP privada (D28)";
    try {
      var sin = Motor.ping(Motor.crearEstado(redConInternet(false)), "pc1", "8.8.8.8");
      var con = Motor.ping(Motor.crearEstado(redConInternet(true)), "pc1", "8.8.8.8");
      var salida = (con.tramas || []).filter(function (t) { return t.sentido === "ida" && t.a.dispositivo === "nube"; })[0];
      var pasa = sin.diagnostico && sin.diagnostico.codigo === "D28" && con.exito && salida && salida.ipOrigen === "200.45.7.2";
      return fila(18, nombre, pasa, "Sin NAT: " + diagnosticoTexto(sin) + ". Con NAT respondió" +
        (salida ? ", y el paquete salió a internet con la IP de origen " + salida.ipOrigen + "." : "."));
    } catch (e) {
      return fila(18, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit19() {
    var nombre = "El nombre se resuelve preguntando a la jerarquía, y la segunda vez sale de la caché";
    try {
      var ej = ejemploPorId("oficina-dns");
      if (!ej) { return fila(19, nombre, false, "No se encontró el ejemplo «Oficina con DNS propio»."); }
      var est = Motor.crearEstado(clonar(ej.topologia));
      var local = Motor.consultarDns(est, "pc1", "intranet.oficina.local", "A");
      var afuera = Motor.consultarDns(est, "pc1", "google.com", "A");
      var otraVez = Motor.consultarDns(est, "pc1", "google.com", "A");
      var iterativas = (afuera.pasos || []).filter(function (p) { return /consulta iterativa/.test(p.titulo); }).length;
      var pasa = local.exito && local.respuesta.autoritativa && afuera.exito && !afuera.respuesta.autoritativa &&
        iterativas === 3 && otraVez.exito && otraVez.respuesta.desdeCache;
      return fila(19, nombre, pasa, "intranet.oficina.local: " + (local.exito ? "respuesta autoritativa de SRV-DNS" : diagnosticoTexto(local)) +
        ". google.com: " + iterativas + " consultas iterativas (raíz, .com y autoritativo)" +
        (otraVez.respuesta && otraVez.respuesta.desdeCache ? "; la segunda vez, desde la caché." : "."));
    } catch (e) {
      return fila(19, nombre, false, "Excepción: " + e.message);
    }
  }

  function tresPcEn(modelo) {
    var t = clonar(ejemploPorId("basica").topologia);
    var sw = t.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0];
    if (modelo) { sw.modelo = modelo; sw.interfaces = sw.interfaces.filter(function (f) { return f.medio === "ethernet"; }); }
    var pc = clonar(t.dispositivos.filter(function (d) { return d.tipo === "pc"; })[0]);
    pc.id = "pc-3"; pc.nombre = "PC-3"; pc.y += 120; pc.interfaces[0].ip = "192.168.1.30";
    t.dispositivos.push(pc);
    t.enlaces.push({ id: "l-pc3", tipo: "ethernet", estado: "up", a: { dispositivo: "pc-3", interfaz: "eth0" }, b: { dispositivo: sw.id, interfaz: "fa0/8" } });
    return t;
  }

  function crit20() {
    var nombre = "Un hub es un solo dominio de colisión; un switch separa uno por puerto";
    try {
      var conHub = Motor.dominios(Motor.crearEstado(tresPcEn("hub")));
      var conSwitch = Motor.dominios(Motor.crearEstado(tresPcEn(null)));
      var pasa = conHub.colision.length === 1 && conSwitch.colision.length === 3 &&
        conHub.broadcast.length === 1 && conSwitch.broadcast.length === 1;
      return fila(20, nombre, pasa, "Con hub: " + conHub.colision.length + " de colisión y " + conHub.broadcast.length +
        " de broadcast. Con switch: " + conSwitch.colision.length + " de colisión y " + conSwitch.broadcast.length + " de broadcast.");
    } catch (e) {
      return fila(20, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit21() {
    var nombre = "Puerto cerrado: la red llega, pero el servicio no (D31)";
    try {
      var est = Motor.crearEstado(clonar(ejemploPorId("oficina-dns").topologia));
      var http = Motor.conectar(est, "pc1", "192.168.10.53", "tcp", 80);
      var ssh = Motor.conectar(est, "pc1", "192.168.10.53", "tcp", 22);
      var hs = http.exito ? http.segmentos.slice(0, 3).map(function (x) { return x.flags; }).join(", ") : "";
      var pasa = http.exito && hs === "SYN, SYN-ACK, ACK" && ssh.diagnostico && ssh.diagnostico.codigo === "D31";
      return fila(21, nombre, pasa, "HTTP: " + (http.exito ? hs + ", GET y respuesta, cierre" : diagnosticoTexto(http)) +
        ". SSH: " + diagnosticoTexto(ssh) + ".");
    } catch (e) {
      return fila(21, nombre, false, "Excepción: " + e.message);
    }
  }

  function complejoConListaBlanca(firewall) {
    var t = clonar(ejemploPorId("complejo").topologia);
    var srv = dispEn(t, "srv1");
    srv.tipo = "servidor"; srv.interfaces = [srv.interfaces[0]];
    srv.servicios = { escuchando: [{ protocolo: "tcp", puerto: 80, nombre: "HTTP" }, { protocolo: "tcp", puerto: 22, nombre: "SSH" }] };
    var r2 = dispEn(t, "r2");
    r2.politica = "bloquear";
    r2.reglas = [{ accion: "permitir", origen: "0.0.0.0/0", destino: "10.45.7.122/32", protocolo: "tcp", puerto: 80 }];
    if (firewall) { r2.modelo = "firewall"; }
    return t;
  }

  function crit22() {
    var nombre = "Lista blanca: el firewall deja volver la respuesta, el router no";
    try {
      var comoRouter = Motor.conectar(Motor.crearEstado(complejoConListaBlanca(false)), "pc-admin", "10.45.7.122", "tcp", 80);
      var est = Motor.crearEstado(complejoConListaBlanca(true));
      var comoFw = Motor.conectar(est, "pc-admin", "10.45.7.122", "tcp", 80);
      var ssh = Motor.conectar(est, "pc-admin", "10.45.7.122", "tcp", 22);
      var pasa = !comoRouter.exito && comoRouter.diagnostico.codigo === "D27" && /la respuesta/.test(comoRouter.diagnostico.explicacion) &&
        comoFw.exito && ssh.diagnostico && ssh.diagnostico.codigo === "D27";
      return fila(22, nombre, pasa, "Como router, HTTP: " + diagnosticoTexto(comoRouter) + ". Como firewall, HTTP: " +
        (comoFw.exito ? "se conecta" : diagnosticoTexto(comoFw)) + "; SSH: " + diagnosticoTexto(ssh) + ".");
    } catch (e) {
      return fila(22, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit23() {
    var nombre = "QoS: el jitter hace variar los tiempos y la pérdida se lleva paquetes (D32)";
    try {
      function complejoCon(campo, valor) {
        var t = clonar(ejemploPorId("complejo").topologia);
        t.enlaces.forEach(function (e) { if (e.id === "l-r1-r2") { e[campo] = valor; } });
        return Motor.crearEstado(t);
      }
      var conJitter = Motor.pingRepetido(complejoCon("jitterMs", 10), "pc-admin", "10.45.7.122", { cantidad: 10, semilla: 5 });
      var sinNada = Motor.pingRepetido(complejoCon("perdidaPct", 100), "pc-admin", "10.45.7.122", { cantidad: 10, semilla: 5 });
      var ej = conJitter.estadisticas;
      var pasa = ej.recibidos === 10 && ej.maximo > ej.minimo && sinNada.diagnostico && sinNada.diagnostico.codigo === "D32";
      return fila(23, nombre, pasa, "Con jitter: 10 de 10, mínimo " + ej.minimo + " ms, media " + ej.promedio + " ms, máximo " + ej.maximo +
        " ms. Con 100 % de pérdida: " + (sinNada.diagnostico ? sinNada.diagnostico.codigo + " (" + sinNada.diagnostico.titulo + ")" : "sin diagnóstico") + ".");
    } catch (e) {
      return fila(23, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit03() {
    var nombre = "Una máscara mal elegida deja la puerta de enlace fuera de la subred (D09)";
    try {
      var ej = ejemploPorId("complejo");
      var topo = clonar(ej.topologia);
      var pc = dispEn(topo, "pc-admin");
      var eth = ifaceEn(pc, "eth0");
      /* La IP 10.45.7.66/28 seguiría compartiendo red 10.45.7.64 con el
       * gateway 10.45.7.65, así que con aritmética correcta no hay D09.
       * Se usa la última IP válida del /27 (10.45.7.94): con /27 anda y
       * con /28 el gateway queda en otro bloque (64 contra 80). */
      eth.ip = "10.45.7.94";
      eth.prefijo = 27;
      pc.gateway = "10.45.7.65";
      var sano = Motor.ping(Motor.crearEstado(topo), "pc-admin", "10.45.7.122");
      eth.prefijo = 28;
      var roto = Motor.ping(Motor.crearEstado(topo), "pc-admin", "10.45.7.122");
      var cod = roto.diagnostico ? roto.diagnostico.codigo : "sin diagnóstico";
      if (!sano.exito) {
        return fila(3, nombre, false, "Con /27 el ping ya fallaba: " + diagnosticoTexto(sano) + ".");
      }
      if (!roto.exito && cod === "D09") {
        return fila(3, nombre, true, "Con /27 respondió y con /28 falló con " + diagnosticoTexto(roto) + ".");
      }
      return fila(3, nombre, false, "Con /28 " +
        (roto.exito ? "el ping respondió igual" : "el diagnóstico fue " + diagnosticoTexto(roto)) + ".");
    } catch (e) {
      return fila(3, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit04() {
    var nombre = "Una interfaz del router deshabilitada no envía ni recibe (D01)";
    try {
      var ej = ejemploPorId("complejo");
      var topo = clonar(ej.topologia);
      var r1 = dispEn(topo, "r1");
      var g00 = ifaceEn(r1, "g0/0");
      g00.habilitada = false;
      /* Ping desde el propio router a su IP deshabilitada: la interfaz de
       * origen queda deshabilitada y el paso 1 del algoritmo da D01. */
      var res = Motor.ping(Motor.crearEstado(topo), "r1", "10.45.7.65");
      var cod = res.diagnostico ? res.diagnostico.codigo : "sin diagnóstico";
      if (!res.exito && cod === "D01") {
        return fila(4, nombre, true, "Diagnosticó " + diagnosticoTexto(res) + ".");
      }
      return fila(4, nombre, false, res.exito ? "El ping respondió igual." : "Diagnosticó " + diagnosticoTexto(res) + ".");
    } catch (e) {
      return fila(4, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit05() {
    var nombre = "Sin ruta de vuelta, el pedido llega pero la respuesta no vuelve (D12, no D11)";
    try {
      var ej = ejemploPorId("complejo");
      var topo = clonar(ej.topologia);
      var r2 = dispEn(topo, "r2");
      r2.rutas = (r2.rutas || []).filter(function (r) {
        return !(r.destino === "10.45.7.64" && r.prefijo === 27);
      });
      var res = Motor.ping(Motor.crearEstado(topo), "pc-admin", "10.45.7.122");
      var cod = res.diagnostico ? res.diagnostico.codigo : "sin diagnóstico";
      if (!res.exito && cod === "D12") {
        return fila(5, nombre, true, "Diagnosticó " + diagnosticoTexto(res) + ".");
      }
      return fila(5, nombre, false, res.exito ? "El ping respondió igual." : "Diagnosticó " + diagnosticoTexto(res) + ".");
    } catch (e) {
      return fila(5, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit06() {
    var nombre = "Dos PC en el mismo switch pero en subredes distintas no se comunican (D15)";
    try {
      var ej = ejemploPorId("basica");
      var topo = clonar(ej.topologia);
      var pc2 = dispEn(topo, "pc2");
      var eth2 = ifaceEn(pc2, "eth0");
      eth2.ip = "192.168.2.20";
      eth2.prefijo = 24;
      var res = Motor.ping(Motor.crearEstado(topo), "pc1", "192.168.2.20");
      var cod = res.diagnostico ? res.diagnostico.codigo : "sin diagnóstico";
      if (!res.exito && cod === "D15") {
        return fila(6, nombre, true, "Diagnosticó " + diagnosticoTexto(res) + ".");
      }
      return fila(6, nombre, false, res.exito ? "El ping respondió igual." : "Diagnosticó " + diagnosticoTexto(res) + ".");
    } catch (e) {
      return fila(6, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit07() {
    var nombre = "El cálculo de subred coincide con el hecho a mano";
    try {
      var det = Red.desglose("10.45.7.66", 27, "10.45.7.65");
      var esperado = {
        direccionDeRed: "10.45.7.64",
        broadcast: "10.45.7.95",
        rangoTexto: "10.45.7.65 – 10.45.7.94",
        mascaraDecimal: "255.255.255.224",
        primerHost: "10.45.7.65",
        ultimoHost: "10.45.7.94",
        cantidadHosts: 30
      };
      var rotulos = {
        direccionDeRed: "dirección de red", broadcast: "broadcast", rangoTexto: "rango de hosts",
        mascaraDecimal: "máscara", primerHost: "primer host", ultimoHost: "último host", cantidadHosts: "cantidad de hosts"
      };
      var fallas = [];
      Object.keys(esperado).forEach(function (k) {
        if (det[k] !== esperado[k]) {
          fallas.push(rotulos[k] + ": a mano da " + esperado[k] + " y el simulador dice " + det[k]);
        }
      });
      if (!det.gateway || det.gateway.coinciden !== true) {
        fallas.push("puerta de enlace: 10.45.7.65 debería estar dentro de la subred");
      }
      if (fallas.length === 0) {
        return fila(7, nombre, true, "Coincide en todos los valores.");
      }
      return fila(7, nombre, false, "Diferencias con el cálculo a mano: " + fallas.join(" | "));
    } catch (e) {
      return fila(7, nombre, false, "Excepción: " + e.message);
    }
  }

  function armarMiniDhcp() {
    function iface(id, medio, ip, prefijo, habilitada) {
      return { id: id, nombre: id, medio: medio, habilitada: !!habilitada, modo: "estatico", ip: ip, prefijo: prefijo };
    }
    function pcCon(id, x, y) {
      return {
        id: id, tipo: "pc", nombre: id, x: x, y: y, encendido: true,
        interfaces: [iface("eth0", "ethernet", null, 24, true), iface("wlan0", "wireless", null, 24, false)],
        gateway: null, dns: null, rutas: [], dhcp: null
      };
    }
    function swCon(id, x, y) {
      var lista = [];
      for (var i = 1; i <= 8; i++) {
        lista.push(iface("fa0/" + i, "ethernet", null, 24, true));
      }
      lista.push(iface("fib0", "fibra", null, 24, true));
      return { id: id, tipo: "switch-l2", nombre: id, x: x, y: y, encendido: true, interfaces: lista, gateway: null, dns: null, rutas: [], dhcp: null };
    }
    var router = {
      id: "r-dhcp", tipo: "router", nombre: "R-DHCP", x: 400, y: 200, encendido: true,
      interfaces: [
        iface("g0/0", "ethernet", "192.168.1.1", 24, true),
        iface("g0/1", "ethernet", null, 24, true),
        iface("fib0", "fibra", null, 24, true),
        iface("wlan0", "wireless", null, 24, false)
      ],
      gateway: null, dns: null, rutas: [],
      dhcp: { habilitado: true, desde: "192.168.1.50", hasta: "192.168.1.60", prefijo: 24, gateway: "192.168.1.1" }
    };
    return {
      version: 1,
      nombre: "mini dhcp",
      dispositivos: [router, pcCon("c1", 120, 200), swCon("sw1", 260, 200)],
      enlaces: [
        { id: "l1", a: { dispositivo: "r-dhcp", interfaz: "g0/0" }, b: { dispositivo: "sw1", interfaz: "fa0/1" }, tipo: "ethernet", estado: "up", velocidadMbps: 100, retardoMs: 1 },
        { id: "l2", a: { dispositivo: "c1", interfaz: "eth0" }, b: { dispositivo: "sw1", interfaz: "fa0/2" }, tipo: "ethernet", estado: "up", velocidadMbps: 100, retardoMs: 1 }
      ],
      escenario: null
    };
  }

  function crit08() {
    var nombre = "DHCP: la PC obtiene una dirección del rango con los cuatro mensajes DORA";
    try {
      var estado = Motor.crearEstado(armarMiniDhcp());
      var res = Motor.dhcpSolicitar(estado, "c1", "eth0");
      var tipos = (res.mensajes || []).map(function (m) { return m.tipo; }).join(",");
      var enRango = false;
      try {
        var n = Red.aNumero(res.ip);
        enRango = res.ip !== null && n >= Red.aNumero("192.168.1.50") && n <= Red.aNumero("192.168.1.60");
      } catch (e) {
        enRango = false;
      }
      if (res.exito && enRango && tipos === "discover,offer,request,ack") {
        return fila(8, nombre, true, "La PC recibió " + res.ip + "/24 tras DISCOVER, OFFER, REQUEST y ACK.");
      }
      return fila(8, nombre, false, "La PC quedó con " + res.ip + " y los mensajes fueron " + (tipos ? tipos.toUpperCase().split(",").join(", ") : "ninguno") +
        (res.diagnostico ? " (" + res.diagnostico.codigo + ": " + res.diagnostico.titulo + ")" : "") + ".");
    } catch (e) {
      return fila(8, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit09() {
    var nombre = "Exportar e importar reproduce el mismo estado";
    try {
      var ej = ejemploPorId("complejo");
      var texto = Escenarios.exportar(ej.topologia);
      var res = Escenarios.importar(texto);
      if (!res.ok) {
        return fila(9, nombre, false, "La reimportación falló: " + res.errores.map(function (x) { return x.mensaje; }).join(" | "));
      }
      // Vuelve igual al original, más la anotación de con qué versión se exportó.
      var esperado = clonar(ej.topologia);
      esperado.generador = "OpenRedLab " + Escenarios.VERSION_APP;
      if (JSON.stringify(res.topologia) === JSON.stringify(esperado)) {
        return fila(9, nombre, true, "El JSON exportado e importado es idéntico al original, más «generador».");
      }
      return fila(9, nombre, false, "El objeto importado difiere del original en la comparación profunda.");
    } catch (e) {
      return fila(9, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit10() {
    var nombre = "Un JSON con sintaxis rota devuelve error y no cuelga la aplicación";
    try {
      var res = Escenarios.importar("{roto");
      if (!res.ok && res.errores && res.errores.length > 0) {
        return fila(10, nombre, true, "importar('{roto') devuelve ok false con mensaje: " + res.errores[0].mensaje);
      }
      return fila(10, nombre, false, "Se esperaba ok false con errores y se obtuvo ok " + res.ok + ".");
    } catch (e) {
      return fila(10, nombre, false, "La aplicación lanzó excepción en vez de devolver error: " + e.message);
    }
  }

  function crit11() {
    var nombre = "El export alumno no contiene el array fallas y trae las fallas aplicadas";
    try {
      var ej = ejemploPorId("complejo-roto");
      if (!ej) {
        return fila(11, nombre, false, "No se encontró el ejemplo complejo-roto.");
      }
      var texto = Escenarios.exportarParaAlumno(ej.topologia);
      var sinClave = texto.indexOf("\"fallas\"") < 0;
      var parsed = JSON.parse(texto);
      var pcAdmin = dispEn(parsed, "pc-admin");
      var enl = enlaceEn(parsed, "l-srv-r2");
      var r1 = dispEn(parsed, "r1");
      var quedaRuta = (r1.rutas || []).some(function (r) { return r.destino === "10.45.7.120" && r.prefijo === 29; });
      var problemas = [];
      if (!sinClave) {
        problemas.push("todavía aparece la clave fallas");
      }
      if (!pcAdmin || pcAdmin.gateway !== "10.45.7.200") {
        problemas.push("el gateway roto no quedó aplicado");
      }
      if (!enl || enl.estado !== "down") {
        problemas.push("el enlace caído no quedó aplicado");
      }
      if (quedaRuta) {
        problemas.push("la ruta faltante no se quitó");
      }
      if (problemas.length === 0) {
        return fila(11, nombre, true, "Sin clave fallas, con gateway 10.45.7.200, enlace l-srv-r2 en down y sin la ruta .120/29.");
      }
      return fila(11, nombre, false, "Se esperaba export limpio y aplicado; falla: " + problemas.join("; ") + ".");
    } catch (e) {
      return fila(11, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit12() {
    var nombre = "Desafío VLSM: se detectan una subred solapada y una desalineada";
    try {
      /* Sobre equipos realmente direccionados: el router de Cámaras en
       * .41/28 hace pensar una subred que arranca en .40 (desalineada), y la
       * máscara la ubica en .32/28, adentro del Wi-Fi .0/26 (solapamiento). */
      var topo = clonar(ejemploPorId("desafio-complejo").topologia);
      var poner = function (idDisp, idIf, ip, prefijo, gateway) {
        var d = dispEn(topo, idDisp);
        var f = ifaceEn(d, idIf);
        f.ip = ip; f.prefijo = prefijo; f.habilitada = true;
        if (gateway !== undefined) { d.gateway = gateway; }
      };
      poner("r1", "wlan0", "10.45.7.1", 26);
      poner("pc-wifi", "wlan0", "10.45.7.10", 26, "10.45.7.1");
      poner("iot1", "wlan0", "10.45.7.20", 26, "10.45.7.1");
      poner("r1", "g0/1", "10.45.7.41", 28);
      poner("cam1", "eth0", "10.45.7.42", 28, "10.45.7.41");
      var informe = Escenarios.verificarDesafio(topo, topo.escenario);
      var texto = JSON.stringify(informe.porSector);
      var haySolape = texto.indexOf("Se superpone") >= 0;
      var hayAline = texto.indexOf("no está alineada") >= 0;
      if (informe.porSector.length === 5 && informe.resumen.errores > 0 && haySolape && hayAline) {
        return fila(12, nombre, true, "Marcó el solapamiento y la desalineación (" + informe.resumen.errores +
          " errores en todo el diseño, porque los demás sectores están sin direccionar).");
      }
      return fila(12, nombre, false, "No marcó " + (haySolape ? "la desalineación" : hayAline ? "el solapamiento" : "ninguno de los dos") +
        " (" + informe.resumen.errores + " errores y " + informe.resumen.advertencias + " advertencias en total).");
    } catch (e) {
      return fila(12, nombre, false, "Excepción: " + e.message);
    }
  }

  function dispositivoConIp() {
    try {
      var topo = UI.topologiaActual();
      var lista = topo.dispositivos || [];
      var i;
      // Preferencia: un equipo con IP y gateway, que es el caso que el panel
      // tiene que mostrar completo (los routers y la nube no usan gateway).
      for (i = 0; i < lista.length; i++) {
        var conIp = (lista[i].interfaces || []).some(function (f) { return f.ip && Red.esIpValida(String(f.ip)); });
        if (conIp && lista[i].gateway && Red.esIpValida(String(lista[i].gateway))) {
          return lista[i].id;
        }
      }
      for (i = 0; i < lista.length; i++) {
        var ifaces = lista[i].interfaces || [];
        for (var j = 0; j < ifaces.length; j++) {
          if (ifaces[j].ip && Red.esIpValida(String(ifaces[j].ip))) {
            return lista[i].id;
          }
        }
      }
    } catch (e) {
      /* se informa abajo */
    }
    return null;
  }

  function crit13() {
    var nombre = "El panel de cálculo muestra los 32 bits de IP y máscara, con bits de red y de host diferenciados, y el bloque del AND de la puerta de enlace";
    var previo = modoActualDom();
    try {
      var id = dispositivoConIp();
      if (!id) {
        /* La red abierta puede no tener direcciones todavía (un desafío
         * recién cargado): se usa el ejemplo Complejo. Al terminar, correr()
         * restaura la topología del usuario. */
        UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
        id = dispositivoConIp();
      }
      if (!id) {
        return fila(13, nombre, false, "No hay ningún dispositivo con IP para seleccionar.");
      }
      UI.setModo("subredes");
      UI.seleccionar(id);
      var caja = document.querySelector(".calc");
      if (!caja) {
        return fila(13, nombre, false, "No se encontró el panel .calc después de seleccionar " + id + ".");
      }
      var bits = caja.querySelectorAll(".binario .red, .binario .host");
      var texto = caja.textContent || "";
      var tieneAnd = texto.indexOf("AND") >= 0;
      var hablaGateway = texto.toLowerCase().indexOf("puerta de enlace") >= 0;
      var problemas = [];
      if (bits.length < 64) {
        problemas.push("se esperaban al menos 64 bits pintados (32 de IP + 32 de máscara) y hay " + bits.length);
      }
      if (caja.querySelectorAll(".binario .red").length === 0) {
        problemas.push("no hay bits de red diferenciados");
      }
      if (caja.querySelectorAll(".binario .host").length === 0) {
        problemas.push("no hay bits de host diferenciados");
      }
      if (!tieneAnd) {
        problemas.push("no aparece el bloque del AND");
      }
      if (!hablaGateway) {
        problemas.push("no aparece el bloque de la puerta de enlace");
      }
      if (problemas.length === 0) {
        return fila(13, nombre, true, "Panel de " + id + " con " + bits.length + " bits en dos colores y bloque AND de la puerta de enlace.");
      }
      return fila(13, nombre, false, "Panel incompleto en " + id + ": " + problemas.join("; ") + ".");
    } catch (e) {
      return fila(13, nombre, false, "Excepción: " + e.message);
    } finally {
      try {
        UI.setModo(previo);
      } catch (e2) {
        /* se sigue igual */
      }
    }
  }

  function crit14() {
    var nombre = "La franja inferior es un único panel con pestañas, con Simulación activa por defecto, y el lienzo conserva al menos el 55 % del ancho";
    var previo = modoActualDom();
    try {
      UI.setModo("topologia");
      var paneles = document.querySelectorAll(".siminf");
      var lienzo = document.querySelector(".simlienzo");
      var prob = [];
      if (paneles.length !== 1) {
        prob.push("se esperaba un único .siminf y hay " + paneles.length);
      }
      var pestanas = document.querySelectorAll(".siminf .tabs button");
      if (pestanas.length < 3) {
        prob.push("se esperaban al menos 3 pestañas y hay " + pestanas.length);
      }
      var activa = document.querySelector(".siminf .tabs button.activo");
      var textoActiva = activa ? (activa.textContent || "") : "";
      if (textoActiva.toLowerCase().indexOf("simul") < 0) {
        prob.push("la pestaña activa por defecto no es Simulación (activa: '" + textoActiva + "')");
      }
      var proporcion = null;
      if (!lienzo) {
        prob.push("no se encontró el lienzo .simlienzo");
      } else {
        var rect = lienzo.getBoundingClientRect();
        var anchoVentana = window.innerWidth || document.documentElement.clientWidth || 0;
        if (!anchoVentana) {
          prob.push("no se pudo medir el ancho de la ventana");
        } else {
          proporcion = rect.width / anchoVentana;
          if (proporcion < 0.55) {
            prob.push("el lienzo ocupa " + Math.round(proporcion * 100) + " % del ancho, menos del 55 %");
          }
        }
      }
      if (prob.length === 0) {
        return fila(14, nombre, true, "Un solo panel con pestañas, Simulación activa, lienzo con " +
          Math.round(proporcion * 100) + " % del ancho.");
      }
      return fila(14, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(14, nombre, false, "Excepción: " + e.message);
    } finally {
      try {
        UI.setModo(previo);
      } catch (e2) {
        /* se sigue igual */
      }
    }
  }

  function numeroDe(atributo, texto, etiqueta) {
    var m = texto.match(new RegExp(etiqueta + "\\s*=?\\s*\"?([0-9.\\-]+)"));
    void atributo;
    return m ? parseFloat(m[1]) : null;
  }

  function crit15() {
    var nombre = "Los cables terminan en puertos dibujados sobre el perímetro, no en el centro del ícono";
    try {
      var topo = UI.topologiaActual();
      if (!(topo.enlaces || []).length) {
        /* Sin cables no hay qué medir (un lienzo vacío): se usa el ejemplo
         * Complejo. Al terminar, correr() restaura la red del usuario. */
        UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
        topo = UI.topologiaActual();
      }
      var svg = document.querySelector(".simlienzo svg.lienzo");
      if (!svg) {
        return fila(15, nombre, false, "No se encontró el SVG del lienzo.");
      }
      var mundo = svg.querySelector("g");
      if (!mundo || mundo.children.length < 2) {
        return fila(15, nombre, false, "El SVG no tiene las capas de enlaces y nodos.");
      }
      var capaEn = mundo.children[0];
      var capaNo = mundo.children[1];
      var pos = {};
      (topo.dispositivos || []).forEach(function (d) {
        pos[d.id] = { x: d.x, y: d.y };
      });
      /* Puertos en coordenadas de mundo: translate del nodo + centro del rect. */
      var puertos = [];
      for (var ni = 0; ni < capaNo.children.length; ni++) {
        var nodo = capaNo.children[ni];
        var tr = nodo.getAttribute("transform") || "";
        var mt = tr.match(/translate\(\s*([0-9.\-]+)[,\s]+([0-9.\-]+)\s*\)/);
        var nx = mt ? parseFloat(mt[1]) : 0;
        var ny = mt ? parseFloat(mt[2]) : 0;
        var rects = nodo.querySelectorAll("rect.puerto");
        for (var ri = 0; ri < rects.length; ri++) {
          var px = parseFloat(rects[ri].getAttribute("x"));
          var py = parseFloat(rects[ri].getAttribute("y"));
          var pw = parseFloat(rects[ri].getAttribute("width") || "10");
          var ph = parseFloat(rects[ri].getAttribute("height") || "10");
          puertos.push({ x: nx + px + pw / 2, y: ny + py + ph / 2 });
        }
      }
      if (!puertos.length) {
        return fila(15, nombre, false, "No se encontraron rectángulos de puerto en el lienzo.");
      }
      function cercaDePuertos(x, y) {
        var mejor = Infinity;
        for (var i = 0; i < puertos.length; i++) {
          var dx = puertos[i].x - x;
          var dy = puertos[i].y - y;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (d < mejor) {
            mejor = d;
          }
        }
        return mejor;
      }
      function cercaDeCentro(x, y) {
        var mejor = Infinity;
        Object.keys(pos).forEach(function (id) {
          var dx = pos[id].x - x;
          var dy = pos[id].y - y;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (d < mejor) {
            mejor = d;
          }
        });
        return mejor;
      }
      var dibujos = capaEn.querySelectorAll("line,path,polyline");
      if (!dibujos.length) {
        return fila(15, nombre, false, "No se encontraron líneas de enlace en la capa de enlaces.");
      }
      var centros = 0;
      var lejos = 0;
      for (var di = 0; di < dibujos.length; di++) {
        var dib = dibujos[di];
        var puntos = [];
        if (dib.tagName.toLowerCase() === "line") {
          puntos.push({ x: parseFloat(dib.getAttribute("x1")), y: parseFloat(dib.getAttribute("y1")) });
          puntos.push({ x: parseFloat(dib.getAttribute("x2")), y: parseFloat(dib.getAttribute("y2")) });
        } else {
          var dAt = dib.getAttribute("d") || dib.getAttribute("points") || "";
          var nums = dAt.match(/[0-9.\-]+/g) || [];
          if (nums.length >= 4) {
            puntos.push({ x: parseFloat(nums[0]), y: parseFloat(nums[1]) });
            puntos.push({ x: parseFloat(nums[nums.length - 2]), y: parseFloat(nums[nums.length - 1]) });
          }
        }
        for (var pi = 0; pi < puntos.length; pi++) {
          var aPuerto = cercaDePuertos(puntos[pi].x, puntos[pi].y);
          var aCentro = cercaDeCentro(puntos[pi].x, puntos[pi].y);
          if (aPuerto <= 14) {
            continue;
          }
          if (aCentro <= 6) {
            centros += 1;
          } else {
            lejos += 1;
          }
        }
      }
      void numeroDe;
      if (centros === 0 && lejos === 0) {
        return fila(15, nombre, true, "Los " + dibujos.length + " enlaces dibujados nacen y mueren a menos de 14 unidades de un puerto.");
      }
      return fila(15, nombre, false, "Defecto de la capa 4 sin parchar por contrato: " + centros +
        " extremos caen en el centro del ícono y " + lejos + " lejos de todo puerto; los cables se dibujan de centro a centro.");
    } catch (e) {
      return fila(15, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit16() {
    var nombre = "No queda ningún texto de relleno pendiente y la interfaz está en español";
    try {
      var clon = document.documentElement.cloneNode(true);
      var Basura = clon.querySelectorAll("script,style");
      for (var i = 0; i < Basura.length; i++) {
        Basura[i].remove();
      }
      var visible = (clon.textContent || "") + " " + (document.documentElement.getAttribute("lang") || "");
      var agujas = agujaRelleno();
      var halladas = [];
      /* La primera aguja se busca exacta (mayúsculas); las otras sin importar caso. */
      if (visible.indexOf(agujas[0]) >= 0) {
        halladas.push(agujas[0]);
      }
      var baja = visible.toLowerCase();
      if (baja.indexOf(agujas[1].toLowerCase()) >= 0) {
        halladas.push(agujas[1]);
      }
      if (visible.indexOf(agujas[2]) >= 0) {
        halladas.push(agujas[2]);
      }
      var prob = [];
      if (halladas.length) {
        prob.push("aparece texto de relleno: " + halladas.join(", "));
      }
      var lang = (document.documentElement.getAttribute("lang") || "").toLowerCase();
      if (lang.indexOf("es") !== 0) {
        prob.push("el documento no declara lang es (trae '" + lang + "')");
      }
      var cuerpo = (document.body.textContent || "").toLowerCase();
      var claves = ["simulación", "topología", "puerta de enlace"];
      var alguna = claves.some(function (k) { return cuerpo.indexOf(k) >= 0; });
      if (!alguna) {
        prob.push("no se encontraron rótulos de cátedra en español (Simulación, Topología, puerta de enlace)");
      }
      if (prob.length === 0) {
        return fila(16, nombre, true, "Sin relleno visible y con interfaz en español (lang " + lang + ").");
      }
      return fila(16, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(16, nombre, false, "Excepción: " + e.message);
    }
  }

  function escaparHtml(texto) {
    return String(texto || "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  }

  function mostrarInforme(salida) {
    try {
      var previos = document.querySelectorAll("[data-autotest-informe]");
      for (var i = 0; i < previos.length; i++) {
        previos[i].remove();
      }
      var caja = document.createElement("div");
      caja.setAttribute("data-autotest-informe", "1");
      caja.style.position = "fixed";
      caja.style.right = "12px";
      caja.style.bottom = "12px";
      caja.style.width = "min(520px, 92vw)";
      caja.style.maxHeight = "70vh";
      caja.style.overflow = "auto";
      caja.style.background = "#fff";
      caja.style.color = "#182430";
      caja.style.border = "2px solid #0b5fa5";
      caja.style.borderRadius = "10px";
      caja.style.padding = "12px 14px";
      caja.style.zIndex = "9999";
      caja.style.fontFamily = "system-ui, Arial, sans-serif";
      caja.style.fontSize = "13px";
      var titulo = document.createElement("div");
      var version = "<div style='font-size:12px;color:#4a5866'>OpenRedLab " + escaparHtml(Escenarios.VERSION_APP) + "</div>";
      titulo.innerHTML = version + (salida.tecnico
        ? "<b>Autotest técnico: " + salida.pasadas + "/" + salida.total + "</b> <span>(" + salida.fallos + " fallos, primero)</span>" +
          "<br><span>" + String(salida.detalleCapas).replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</span>"
        : "<b>El simulador resuelve bien " + salida.pasadas + " de " + salida.total + " casos de redes</b>" +
          (salida.fallos ? " <span>(los que fallan, primero)</span>" : "") +
          "<div style='font-size:12px;color:#4a5866;margin-top:2px'>Varios casos rompen la red a propósito: " +
          "ahí el resultado es correcto si el simulador detecta el error.</div>");
      caja.appendChild(titulo);
      var lista = document.createElement("div");
      salida.resultados.forEach(function (r) {
        var div = document.createElement("div");
        div.style.border = "1px solid #c9d3dc";
        div.style.borderLeft = r.pasa ? "6px solid #1a7f37" : "6px solid #b42318";
        div.style.borderRadius = "6px";
        div.style.padding = "4px 8px";
        div.style.margin = "6px 0";
        var safeC = escaparHtml(r.criterio);
        var safeD = escaparHtml(r.detalle);
        if (r.situacion) {
          var etiqueta = r.conError
            ? "<span style='background:#fff4d6;color:#7a4b00;border:1px solid #d9a400;border-radius:4px;padding:0 6px;font-size:12px;white-space:nowrap;display:inline-block'>" +
              "error puesto a propósito</span>"
            : "<span style='background:#eef2f6;color:#3a4a5a;border:1px solid #c9d3dc;border-radius:4px;padding:0 6px;font-size:12px;white-space:nowrap;display:inline-block'>" +
              "red bien configurada</span>";
          var veredicto = r.pasa
            ? (r.conError ? "Lo detectó correctamente. " : "Funcionó como debe. ")
            : (r.conError ? "No lo detectó como debía. " : "No funcionó como debe. ");
          div.innerHTML = "<b>" + r.n + ". " + safeC + "</b> " + etiqueta +
            "<div style='margin-top:4px'><b>Situación:</b> " + escaparHtml(r.situacion) + "</div>" +
            "<div><b>Qué debe pasar:</b> " + escaparHtml(r.esperado) + "</div>" +
            "<div style='color:" + (r.pasa ? "#1a7f37" : "#b42318") + "'><b>" + (r.pasa ? "✓ " : "✗ ") + "Resultado:</b> " +
            veredicto + safeD + "</div>";
        } else {
          div.innerHTML = "<b>" + (r.pasa ? "✓ " : "✗ ") + r.n + ". " + safeC + "</b><br>" + safeD;
        }
        lista.appendChild(div);
      });
      caja.appendChild(lista);
      var cerrar = document.createElement("button");
      cerrar.textContent = "Cerrar informe";
      cerrar.style.padding = "4px 10px";
      cerrar.addEventListener("click", function () {
        caja.remove();
      });
      caja.appendChild(cerrar);
      document.body.appendChild(caja);
    } catch (e) {
      /* el informe por consola queda igual */
    }
  }

  /* El botón muestra sólo lo que se verifica de redes: lo que la cátedra
   * puede leer y discutir. Los criterios de la interfaz y del archivo, y las
   * pruebas internas de las capas, quedan para quien programa:
   * Autotest.correr({ tecnico: true }) desde la consola. */
  // Internet une sitios (SRE-1031): la conexión cruza de una nube a la
  // otra, y sin el cable del borde del otro sitio, D34.
  function crit29() {
    var nombre = "Internet une dos sitios: el paquete cruza de una nube a la otra (D34 si no llega)";
    try {
      var t = clonar(ejemploPorId("dos-sitios").topologia);
      var http = Motor.conectar(Motor.crearEstado(t), "pc-casa", "203.0.113.10", "tcp", 80);
      var cruza = http.exito && http.tramas.some(function (x) { return x.medio === "internet"; });
      t.enlaces.forEach(function (e) { if (e.id === "l-ofi-inet") { e.estado = "down"; } });
      var caido = Motor.conectar(Motor.crearEstado(t), "pc-casa", "203.0.113.10", "tcp", 80);
      var ping = Motor.ping(Motor.crearEstado(t), "pc-casa", "203.0.113.10");
      var pasa = cruza && caido.diagnostico && caido.diagnostico.codigo === "D34" && !ping.exito;
      return fila(29, nombre, pasa, "Conectados: " + (http.exito ? "la conexión se abre" + (cruza ? ", cruzando internet" : " sin cruzar internet") : diagnosticoTexto(http)) +
        ". Con el cable caído: " + diagnosticoTexto(caido) + "; el ping " + (ping.exito ? "responde" : "falla") + ".");
    } catch (e) {
      return fila(29, nombre, false, "Excepción: " + e.message);
    }
  }

  // Redirección de puertos (SRE-1021): el servidor privado se publica en la
  // IP del router; sin la redirección, D31.
  function crit31() {
    var nombre = "Redirección de puertos: el servidor con IP privada se alcanza por la IP pública del router (D31 sin la regla)";
    try {
      var t = clonar(ejemploPorId("servidor-publicado").topologia);
      var con = Motor.conectar(Motor.crearEstado(t), "pc-casa", "200.51.3.2", "tcp", 80);
      t.dispositivos.forEach(function (d) {
        if (d.id === "r-oficina") { d.redirecciones = d.redirecciones.filter(function (r) { return Number(r.puerto) !== 80; }); }
      });
      var sin = Motor.conectar(Motor.crearEstado(t), "pc-casa", "200.51.3.2", "tcp", 80);
      var pasa = con.exito && con.socket.redirigidoA === "192.168.50.10:80" && sin.diagnostico && sin.diagnostico.codigo === "D31";
      return fila(31, nombre, pasa, "Con la redirección: " + (con.exito ? "la atiende " + con.socket.redirigidoA : diagnosticoTexto(con)) +
        ". Sin la redirección: " + diagnosticoTexto(sin) + ".");
    } catch (e) {
      return fila(31, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit35() {
    var nombre = "Colisiones: con un hub dos equipos que transmiten a la vez chocan y reintentan; con un switch no hay colisión";
    try {
      var bus = Motor.transmitirALaVez(Motor.crearEstado(clonar(ejemploPorId("bus-hub").topologia)), "pc1", "pc2", { semilla: 1 });
      var estrella = Motor.transmitirALaVez(Motor.crearEstado(clonar(ejemploPorId("estrella").topologia)), "pc1", "pc2", { semilla: 1 });
      var ultimo = bus.intentos[bus.intentos.length - 1];
      var pasa = bus.resultado === "colision" && bus.colisiones >= 1 && !!ultimo && !ultimo.colision &&
        estrella.resultado === "sin-colision" && estrella.colisiones === 0;
      var cuenta = function (r) { return r.colisiones + (r.colisiones === 1 ? " colisión" : " colisiones"); };
      return fila(35, nombre, pasa, pasa
        ? "Con el hub: " + cuenta(bus) + " y las dos tramas entregadas. Con el switch: ninguna colisión."
        : "Falla: con el hub el resultado fue «" + bus.resultado + "» (" + cuenta(bus) + ") y con el switch «" + estrella.resultado + "» (" + cuenta(estrella) + ").");
    } catch (e) {
      return fila(35, nombre, false, "Excepción: " + e.message);
    }
  }

  function crit37() {
    var nombre = "Bridge: dos puertos del bridge están en la misma red; hacia un puerto ruteado el paquete pasa por el router";
    try {
      var est = Motor.crearEstado(clonar(ejemploPorId("mikrotik").topologia));
      var mismo = Motor.ping(est, "pc1", "192.168.88.12");
      var ruteado = Motor.ping(est, "pc1", "10.0.6.10");
      var enruto = function (r) { return r.pasos.some(function (p) { return /Buscar ruta/.test(p.titulo); }); };
      var porRouter = ruteado.saltos.some(function (x) { return x.dispositivo === "r1"; });
      var pasa = mismo.exito && !enruto(mismo) && mismo.saltos.length === 2 && ruteado.exito && enruto(ruteado) && porRouter;
      return fila(37, nombre, pasa, pasa
        ? "PC-1 → PC-2: entrega directa por el bridge, sin enrutar. PC-1 → servidor: pasa por el router (bridge → ether6)."
        : "Falla: PC-1 → PC-2 " + (mismo.exito ? (enruto(mismo) ? "se enrutó" : "llegó con " + mismo.saltos.length + " saltos") : "no llegó") +
          "; PC-1 → servidor " + (ruteado.exito ? (porRouter ? "llegó" : "no pasó por el router") : "no llegó") + ".");
    } catch (e) {
      return fila(37, nombre, false, "Excepción: " + e.message);
    }
  }

  // Un equipo apagado se nombra: no es lo mismo que una IP que nadie tiene.
  function crit41() {
    var nombre = "Si el siguiente salto es un equipo apagado, el ping lo nombra y dice que está apagado";
    try {
      var prob = [];
      var topo = clonar(ejemploPorId("oficina-dns").topologia);
      var nube = topo.dispositivos.filter(function (d) { return d.tipo === "internet"; })[0];
      var sana = Motor.ping(Motor.crearEstado(topo), "pc1", "8.8.8.8");
      if (!sana.exito) { prob.push("la red encendida no responde"); }
      nube.encendido = false;
      var res = Motor.ping(Motor.crearEstado(topo), "pc1", "8.8.8.8");
      var dg = res.diagnostico || {};
      if (dg.codigo !== "D22") { prob.push("no da D22"); }
      if (String(dg.explicacion).indexOf(nube.nombre) < 0 || !/está apagado/.test(dg.explicacion)) { prob.push("el diagnóstico no nombra a la nube apagada"); }
      if (String(dg.sugerencia).indexOf("Encendé " + nube.nombre) < 0) { prob.push("la sugerencia no dice que hay que encenderla"); }
      if (prob.length === 0) { return fila(41, nombre, true, dg.explicacion); }
      return fila(41, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(41, nombre, false, "Excepción: " + e.message);
    }
  }

  // La guía de configuración en el panel de propiedades.
  function crit42() {
    var nombre = "La guía de configuración aparece al agregar un equipo, sigue lo que se carga, se oculta y no aparece en un ejercicio";
    var previo = modoActualDom();
    var direccion = location.href;
    try {
      var prob = [];
      function panel() { return document.querySelector(".simprop"); }
      function guia() { return panel().querySelector("section.simguia"); }
      // Un clic sin puntero (como Enter en la paleta) agrega el equipo en el centro del lienzo.
      function agregar(tipo) {
        var item = document.querySelector(".palitem[data-tipo='" + tipo + "']");
        if (item) { item.click(); }
        return !!item;
      }
      function vacia() { return { version: 1, nombre: "guia", dispositivos: [], enlaces: [], escenario: null }; }
      UI.setModo("topologia");
      UI.cargarTopologia(vacia());
      if (!agregar("internet")) { return fila(42, nombre, false, "Falla: no se encontró Internet en la paleta."); }
      if (!guia()) { return fila(42, nombre, false, "Falla: al agregar un equipo no aparece la guía."); }
      if (guia().textContent.indexOf("0 de 2 pasos") < 0) { prob.push("la nube nueva no muestra 0 de 2 pasos"); }
      if (/\d+\.\d+\.\d+\.\d+/.test(guia().textContent)) { prob.push("la guía sugiere una dirección"); }
      var bCable = guia().querySelector("li[data-paso=cable] button");
      if (bCable) { bCable.focus(); bCable.click(); }
      var enfocado = document.activeElement;
      if (!enfocado || !enfocado.closest || !enfocado.closest("li[data-paso=cable]")) { prob.push("un paso sin campo pierde el foco"); }
      var bIp = guia().querySelector("li[data-paso=ip] button");
      if (!bIp) { prob.push("no está el paso de la IP"); }
      else {
        bIp.click();
        var campo = document.activeElement;
        if (!campo || campo.tagName !== "INPUT" || campo.name.indexOf("direcci") !== 0) { prob.push("el paso no lleva al campo de la IP"); }
        else {
          campo.value = "200.45.7.1";
          campo.dispatchEvent(new Event("input", { bubbles: true }));
          if (!guia() || guia().textContent.indexOf("1 de 2 pasos") < 0) { prob.push("al cargar la IP el paso no se marca"); }
          if (document.activeElement !== campo) { prob.push("al actualizarse la guía se pierde el foco del campo"); }
        }
      }
      var bOcultar = guia() && guia().querySelector("button.ocultar");
      if (bOcultar) { bOcultar.click(); }
      if (guia() || !panel().querySelector("button.simguia-ver")) { prob.push("no se puede ocultar y volver a ver"); }
      else {
        panel().querySelector("button.simguia-ver").click();
        if (!guia()) { prob.push("no vuelve a mostrarse"); }
      }
      UI.setModo("docente");
      if (panel().querySelector(".simguia, .simguia-ver")) { prob.push("aparece en modo Docente"); }
      UI.setModo("topologia");
      // Un laboratorio sólo de fallas (también el exportado para el alumno) no muestra la guía;
      // una lista de sectores vacía no convierte a la red en un ejercicio.
      [[{ fallas: [{ tipo: "equipo-apagado", dispositivo: "x" }] }, false], [{ objetivos: [], ejercicio: true }, false],
        [{ requerimientos: [], sectores: [] }, true]].forEach(function (caso, i) {
        var topo = vacia(); topo.escenario = caso[0];
        UI.cargarTopologia(topo);
        agregar("pc");
        if (!!panel().querySelector("section.simguia") !== caso[1]) { prob.push("en el escenario " + (i + 1) + " la guía " + (caso[1] ? "no aparece" : "aparece")); }
      });
      // Sin internet, el paso de rutas lleva a «Agregar ruta», no a la ruta por defecto.
      UI.cargarTopologia(vacia());
      agregar("router");
      var bRuta = guia() && guia().querySelector("li[data-paso=ruta] button");
      if (bRuta) { bRuta.click(); }
      if (!document.activeElement || document.activeElement.textContent !== "Agregar ruta") { prob.push("el paso de rutas no lleva a «Agregar ruta»"); }
      // Otra red: las guías eran de la anterior.
      UI.cargarTopologia(clonar(ejemploPorId("oficina-dns").topologia));
      var nodo = document.querySelector("svg .nodo");
      if (nodo) { nodo.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }
      if (panel().querySelector(".simguia, .simguia-ver")) { prob.push("aparece en un equipo que no se agregó acá"); }
      // Volver con Deshacer a la red anterior también descarta las guías.
      UI.cargarTopologia(vacia());
      agregar("pc");
      var sel = document.querySelector(".simbarra select[aria-label='Topologías de ejemplo']");
      sel.value = "oficina-dns";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
      var vuelto = document.querySelector("svg .nodo");
      if (!vuelto) { prob.push("Deshacer no trae la red anterior"); }
      else {
        vuelto.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        if (panel().querySelector(".simguia, .simguia-ver")) { prob.push("tras Deshacer a otra red queda la guía"); }
      }
      if (prob.length === 0) { return fila(42, nombre, true, "Aparece al agregar, marca la IP cargada sin sacar el foco, se oculta y no aparece en modo Docente."); }
      return fila(42, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(42, nombre, false, "Excepción: " + e.message);
      if (location.href !== direccion) { history.replaceState(null, "", direccion); }
    } finally {
      try { history.replaceState(null, "", direccion); } catch (e0) { /* se sigue igual */ }
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // Fibra hasta el hogar: el recorrido, el presupuesto óptico y los equipos en la interfaz.
  function crit44() {
    var nombre = "En el barrio con GPON el ping explica la subida por turnos y la bajada en difusión, y sin presupuesto óptico dice cuántos dB faltan";
    var previo = modoActualDom();
    try {
      var prob = [];
      var red = clonar(ejemploPorId("gpon").topologia);
      var res = Motor.ping(Motor.crearEstado(red), "pc1", "8.8.8.8");
      var titulos = res.pasos.map(function (p) { return p.titulo; });
      if (!res.exito) { prob.push("PC-Casa1 no llega a internet"); }
      if (titulos.indexOf("Subida por turnos (GPON)") < 0 || titulos.indexOf("Respuesta: Bajada en difusión (GPON)") < 0) { prob.push("el recorrido no explica la subida y la bajada"); }
      UI.setModo("topologia");
      UI.cargarTopologia(red);
      var panel = function () { return document.querySelector(".simprop"); };
      UI.seleccionar("div");
      if (!panel() || panel().textContent.indexOf("sin energía") < 0 || panel().querySelector("input[data-guia='encendido']")) { prob.push("el panel del splitter ofrece encenderlo o no dice qué hace"); }
      if (UI.alternarFalla("equipo", "div") !== false) { prob.push("el splitter se puede apagar en vivo"); }
      UI.seleccionar("ont1");
      if (panel().textContent.indexOf("13,65 dB de pérdida") < 0) { prob.push("la ONT no muestra su cuenta de dB"); }
      // En modo Docente la cuenta se muestra sin decir si alcanza.
      UI.setModo("docente");
      UI.seleccionar("ont1");
      if (panel().textContent.indexOf("13,65 dB de pérdida") < 0 || panel().textContent.indexOf("admitidos") >= 0) { prob.push("en modo Docente la ONT da el veredicto"); }
      UI.setModo("topologia");
      UI.seleccionarEnlace("l-troncal");
      var km = panel().querySelector("input[max='100'][step='0.1']");
      if (!km) { prob.push("el cable troncal no deja cargar su longitud"); }
      else {
        km.value = "90";
        km.dispatchEvent(new Event("change", { bubbles: true }));
        var lienzo = document.querySelector("svg.lienzo").textContent;
        if (!/faltan [0-9,]+ dB/.test(lienzo)) { prob.push("el lienzo no marca la ONT sin señal"); }
        var lejos = Motor.ping(Motor.crearEstado(UI.topologiaActual()), "pc1", "8.8.8.8");
        if (lejos.exito || lejos.diagnostico.codigo !== "D37" || lejos.diagnostico.explicacion.indexOf("faltan") < 0) { prob.push("con 91 km el ping no da D37"); }
      }
      UI.cargarTopologia({ version: 1, nombre: "gpon", dispositivos: [], enlaces: [], escenario: null });
      ["olt", "splitter", "ont"].forEach(function (clave) {
        var item = document.querySelector(".palitem[data-tipo='" + clave + "']");
        if (!item) { prob.push("la paleta no tiene " + clave); return; }
        item.click();
      });
      var nuevos = UI.topologiaActual();
      var valida = Escenarios.validarTopologia(nuevos);
      if (nuevos.dispositivos.length !== 3 || !valida.ok) { prob.push("los equipos de la paleta no validan"); }
      if (prob.length === 0) { return fila(44, nombre, true, "La subida y la bajada están en el recorrido; con 91 km de fibra el diagnóstico D37 dice cuántos dB faltan."); }
      return fila(44, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(44, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  var CRITERIOS_DIDACTICOS = [crit02, crit17, crit03, crit04, crit05, crit06, crit20, crit18, crit19, crit21, crit22, crit23, crit29, crit31, crit35, crit37, crit41, crit44, crit07, crit08, crit12, crit57, crit59];
  // La pestaña Laboratorio: sólo en modo Docente, con sus cuatro secciones
  // y sin scroll de página. correr() restaura la red del usuario.
  function crit24() {
    var nombre = "La pestaña Laboratorio aparece sólo en modo Docente y sus cuatro secciones se dibujan sin scroll de página";
    var previo = modoActualDom();
    try {
      var prob = [];
      UI.cargarTopologia(clonar(ejemploPorId("complejo-roto").topologia));
      function pestanaLab() {
        var bs = document.querySelectorAll(".siminf .tabs button[role=tab]");
        for (var i = 0; i < bs.length; i++) { if (bs[i].textContent === "Laboratorio") { return bs[i]; } }
        return null;
      }
      UI.setModo("topologia");
      if (pestanaLab()) { prob.push("la pestaña está fuera del modo Docente"); }
      UI.setModo("docente");
      var tab = pestanaLab();
      if (!tab) {
        prob.push("no está la pestaña en modo Docente");
      } else {
        tab.click();
        ["Fallas", "Objetivos", "Desafío", "Verificar"].forEach(function (sec) {
          var bs = document.querySelectorAll(".lab .modosim button");
          var b = null;
          for (var i = 0; i < bs.length; i++) { if (bs[i].textContent.indexOf(sec) === 0) { b = bs[i]; } }
          if (!b) { prob.push("falta la sección " + sec); return; }
          b.click();
          if (!document.querySelector(".lab .simres .recorrido")) { prob.push(sec + " no dibuja su lista"); }
          if (document.documentElement.scrollHeight > window.innerHeight + 1) { prob.push(sec + " deja scroll de página"); }
        });
        var filas = document.querySelectorAll(".tablalab tbody tr").length;
        if (filas !== 2) { prob.push("Verificar muestra " + filas + " objetivos y la plantilla tiene 2"); }
      }
      if (prob.length === 0) {
        return fila(24, nombre, true, "Pestaña sólo en Docente; Fallas, Objetivos, Desafío VLSM y Verificar sin scroll; 2 objetivos comparados.");
      }
      return fila(24, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(24, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  /* Foco y teclado (SRE-1026): el foco sobrevive a los redibujados de la
   * franja inferior, las pestañas responden a las flechas, la hoja del
   * celular deja el fondo inerte y ninguna regla le quita el anillo al cable. */
  function crit25() {
    var nombre = "El foco no se pierde al redibujar y las pestañas se recorren con flechas";
    var previo = modoActualDom();
    function botonCon(raiz, texto) {
      var bs = raiz.querySelectorAll("button");
      for (var i = 0; i < bs.length; i++) { if (bs[i].textContent.indexOf(texto) === 0) { return bs[i]; } }
      return null;
    }
    function tecla(n, key) {
      n.dispatchEvent(new KeyboardEvent("keydown", { key: key, bubbles: true, cancelable: true }));
    }
    // Se mira la hoja de estilos y no el estilo computado: :focus-visible
    // depende de cómo el navegador decidió que llegó el foco.
    function reglaCss(selector) {
      var hoja = document.getElementById("sim-estilos");
      var reglas = hoja && hoja.sheet ? hoja.sheet.cssRules : [];
      for (var i = 0; i < reglas.length; i++) {
        if (reglas[i].selectorText === selector) { return reglas[i]; }
      }
      return null;
    }
    try {
      // En el diseño de celular la franja inferior está oculta: no hay foco que medir ahí.
      var franja = document.querySelector(".siminf");
      if (!franja || getComputedStyle(franja).display === "none") {
        return fila(25, nombre, true, "No aplica con el diseño de celular, donde la franja inferior está oculta. Correr el Autotest en una pantalla más grande.");
      }
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      var id = dispositivoConIp();
      var origen = null;
      UI.topologiaActual().dispositivos.forEach(function (d) { if (d.id === id) { origen = d; } });
      UI.seleccionar(id);
      var inf = document.querySelector(".siminf");

      // Pestañas: → desde Simulación lleva el foco y la selección a Captura.
      var tSim = document.getElementById("sim-tab-inf-simulacion");
      tSim.click();
      tSim = document.getElementById("sim-tab-inf-simulacion");
      tSim.focus();
      tecla(tSim, "ArrowRight");
      var act = document.activeElement;
      if (!act || act.id !== "sim-tab-inf-captura") { prob.push("→ no deja el foco en Captura"); }
      else if (!act.classList.contains("activo") || act.getAttribute("aria-selected") !== "true") { prob.push("→ no elige Captura"); }
      var panel = document.getElementById("sim-panel-inf");
      if (!panel || panel.getAttribute("role") !== "tabpanel") { prob.push("la franja no tiene tabpanel"); }
      tecla(document.activeElement, "Home");
      if (document.activeElement.id !== "sim-tab-inf-simulacion") { prob.push("Inicio no vuelve a Simulación"); }

      // Fin llega a la última pestaña del modo: en Docente, Laboratorio.
      UI.setModo("docente");
      var tPrim = document.querySelector(".siminf [role=tab]");
      tPrim.focus();
      tecla(tPrim, "End");
      if (document.activeElement.id !== "sim-tab-inf-laboratorio") { prob.push("Fin en modo Docente no llega a Laboratorio"); }
      UI.setModo("topologia");
      UI.seleccionar(id);

      // Captura en todos los cables y un ping al gateway del equipo.
      document.getElementById("sim-tab-inf-captura").click();
      var bIni = botonCon(inf, "Iniciar captura");
      if (bIni) { bIni.click(); } else { prob.push("no está «Iniciar captura»"); }
      document.getElementById("sim-tab-inf-simulacion").click();
      var destino = null;
      inf.querySelectorAll("label").forEach(function (l) { if (l.textContent === "Destino") { destino = document.getElementById(l.htmlFor); } });
      var bPing = inf.querySelector(".simctrl button.primario");
      if (!destino || !bPing || !origen) { prob.push("no se encontró el formulario del ping"); }
      else {
        destino.value = origen.gateway;
        bPing.click();
        // Alternar las tramas conserva el foco en el botón, aunque se redibuje.
        var bTr = inf.querySelector("[data-foco=tramas]");
        if (!bTr) { prob.push("no está el botón de tramas"); }
        else {
          bTr.focus();
          bTr.click();
          act = document.activeElement;
          if (!act || act.getAttribute("data-foco") !== "tramas" || act === bTr) { prob.push("alternar tramas pierde el foco"); }
        }
      }

      // Elegir un paquete con Space conserva el foco en la fila.
      document.getElementById("sim-tab-inf-captura").click();
      var filas = inf.querySelectorAll(".tablacap tbody tr");
      if (filas.length < 2) { prob.push("la captura tiene " + filas.length + " paquetes"); }
      else {
        var clave = filas[1].getAttribute("data-foco");
        filas[1].focus();
        tecla(filas[1], " ");
        act = document.activeElement;
        if (!act || act.getAttribute("data-foco") !== clave) { prob.push("elegir un paquete pierde el foco"); }
        else if (act.getAttribute("aria-selected") !== "true") { prob.push("la fila elegida no tiene aria-selected"); }
        // La fila elegida y otra con foco se distinguen: fondo distinto y
        // un anillo propio para el foco (también sobre la elegida).
        var filas2 = inf.querySelectorAll(".tablacap tbody tr");
        filas2[0].focus();
        if (filas2[0].classList.contains("sel") || !filas2[1].classList.contains("sel")) { prob.push("enfocar otra fila cambia la elegida"); }
        else if (getComputedStyle(filas2[0]).backgroundColor === getComputedStyle(filas2[1]).backgroundColor) {
          prob.push("la fila enfocada se ve igual que la elegida");
        }
        // Con var() en el atajo outline, las propiedades sueltas quedan vacías: se lee cssText.
        var rFoco = reglaCss(".tablacap tr:focus-visible"), rFocoSel = reglaCss(".tablacap tr.sel:focus-visible");
        if (!rFoco || rFoco.cssText.indexOf("solid") < 0 || !rFocoSel || rFocoSel.cssText.indexOf("outline-color") < 0) {
          prob.push("las filas de la captura no tienen anillo de foco propio");
        }
      }
      var bLim = botonCon(inf, "Limpiar");
      if (bLim) { bLim.click(); }
      var bDet = botonCon(inf, "Detener");
      if (bDet) { bDet.click(); }

      // Ninguna regla le quita el contorno al cable enfocado.
      var hoja = document.getElementById("sim-estilos");
      var reglas = hoja && hoja.sheet ? hoja.sheet.cssRules : [];
      for (var i = 0; i < reglas.length; i++) {
        var r = reglas[i];
        if (r.selectorText && /\.enlace:focus(?!-visible)/.test(r.selectorText) && r.style.outlineStyle === "none") {
          prob.push("una regla le quita el anillo de foco al cable");
        }
      }

      // El foco en un puerto muestra su tooltip, y al salir se oculta.
      var puerto = document.querySelector("svg .puerto");
      var tip = document.querySelector(".simraiz .tooltip");
      if (!puerto || !tip) { prob.push("no hay puertos o tooltip en el lienzo"); }
      else {
        // Si la ventana no tiene el foco (Autotest corrido desde la consola o
        // con la ventana atrás), el navegador mueve el foco sin avisar: los
        // eventos se disparan a mano para probar igual lo que escucha el puerto.
        var sinVentana = !document.hasFocus();
        puerto.focus();
        if (sinVentana) { puerto.dispatchEvent(new FocusEvent("focus")); }
        if (tip.style.display !== "block" || tip.textContent.indexOf("puerto") < 0) { prob.push("el foco en un puerto no muestra su tooltip"); }
        puerto.blur();
        if (sinVentana) { puerto.dispatchEvent(new FocusEvent("blur")); }
        if (tip.style.display !== "none") { prob.push("el tooltip del puerto no se oculta al salir"); }
      }

      // Hoja del celular: modal, con el fondo inerte mientras está abierta.
      var bConf = botonCon(document.querySelector(".simacciones"), "Configurar");
      var sec = document.querySelector(".simhoja");
      if (!bConf || !sec) { prob.push("no están la barra del celular o la hoja"); }
      else {
        // En escritorio el botón Configurar está oculto: el origen es una
        // pestaña visible, que es lo que la hoja tiene que devolver.
        var tOrigen = document.getElementById("sim-tab-inf-simulacion");
        tOrigen.focus();
        bConf.click();
        if (sec.getAttribute("aria-modal") !== "true") { prob.push("la hoja no es modal"); }
        if (!document.querySelector(".simcuerpo").inert) { prob.push("el fondo no queda inerte con la hoja abierta"); }
        if (document.activeElement && document.activeElement !== document.body) { document.activeElement.blur(); }
        sec.querySelector(".cabhoja button").click();
        if (document.querySelector(".simraiz [inert]")) { prob.push("queda fondo inerte al cerrar la hoja"); }
        if (document.activeElement !== tOrigen) { prob.push("al cerrar la hoja el foco no vuelve a lo que la abrió"); }
      }
      document.getElementById("sim-tab-inf-simulacion").click();

      if (prob.length === 0) {
        return fila(25, nombre, true, "Flechas, Inicio y Fin (también en Docente) en las pestañas; foco conservado al alternar tramas y al elegir un paquete; fila elegida y enfocada distinguibles; tooltip del puerto con foco; hoja modal que devuelve el foco; anillo del cable intacto.");
      }
      return fila(25, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(25, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  /* Tema y layout (SRE-1027): el tema arranca con el del sistema y, al
   * alternarlo, cambia también lo de afuera de la raíz; el primer Tab lleva
   * al lienzo; hay un <main>; el nombre del botón de zoom contiene su texto. */
  // La preferencia de tema guardada en el navegador; null si no hay (o no hay almacenamiento).
  var CLAVE_TEMA = "simuladorRedes.tema";
  function leerTema() {
    try { return localStorage.getItem(CLAVE_TEMA); } catch (e) { return null; }
  }
  function reponerTema(valor) {
    try {
      if (valor === null) { localStorage.removeItem(CLAVE_TEMA); } else { localStorage.setItem(CLAVE_TEMA, valor); }
    } catch (e) { /* sin almacenamiento: no había nada que reponer */ }
  }

  function crit26() {
    var nombre = "Arranca en tema oscuro o en el elegido, que llega a la barra del navegador; se puede saltar al lienzo";
    var bTema = null;
    try {
      var prob = [];
      var raiz = document.querySelector(".simraiz");
      var html = document.documentElement;
      var meta = document.querySelector("meta[name=theme-color]");
      document.querySelectorAll(".simbarra button").forEach(function (b) {
        if (/^Tema (claro|oscuro)$/.test(b.textContent)) { bTema = b; }
      });
      var oscuroInicial = raiz.classList.contains("oscuro");
      function estado() {
        return [raiz.classList.contains("oscuro"), meta ? meta.getAttribute("content") : "", html.style.colorScheme, html.style.background].join("|");
      }
      // Contraste WCAG entre el texto y el fondo de un elemento (colores rgb opacos).
      function luminancia(rgb) {
        var c = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map(function (v) {
          v = Number(v) / 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      }
      function contraste(n) {
        var cs = getComputedStyle(n);
        var a = luminancia(cs.color), b = luminancia(cs.backgroundColor);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      }
      var primario = document.querySelector(".simraiz button.primario");
      function revisarContraste() {
        if (primario && contraste(primario) < 4.5) {
          prob.push("el texto del botón primario no llega a 4.5:1 en tema " + (raiz.classList.contains("oscuro") ? "oscuro" : "claro") +
            " (" + contraste(primario).toFixed(2) + ":1)");
        }
      }
      if (!primario) { prob.push("no hay un botón primario para medir el contraste"); }
      revisarContraste();
      // El tema inicial sólo se mira si nadie tocó el botón todavía: oscuro, o el que quedó guardado.
      // No depende del sistema.
      if (bTema && bTema.getAttribute("data-elegido") !== "1") {
        var temaGuardado = leerTema(), arrancaOscuro = temaGuardado !== "claro";
        if (oscuroInicial !== arrancaOscuro || bTema.textContent !== (arrancaOscuro ? "Tema claro" : "Tema oscuro")) {
          prob.push("no arranca en " + (temaGuardado ? "el tema guardado" : "tema oscuro"));
        }
        if (!meta || meta.getAttribute("content") !== (arrancaOscuro ? "#0b1220" : "#13355e") || html.style.colorScheme !== (arrancaOscuro ? "dark" : "light")) {
          prob.push("al arrancar, el navegador no recibe el tema");
        }
      }
      if (!bTema) { prob.push("no está el botón de tema"); }
      else {
        var antes = estado();
        bTema.click();
        var medio = estado();
        var oscuro = raiz.classList.contains("oscuro");
        if (oscuro === oscuroInicial) { prob.push("el botón no cambia el tema"); }
        if (!meta || meta.getAttribute("content") !== (oscuro ? "#0b1220" : "#13355e")) { prob.push("el theme-color no acompaña al tema"); }
        if (html.style.colorScheme !== (oscuro ? "dark" : "light")) { prob.push("el color-scheme de <html> no acompaña al tema"); }
        if (!html.style.background) { prob.push("<html> no tiene fondo"); }
        revisarContraste();
        if (leerTema() !== (oscuro ? "oscuro" : "claro")) { prob.push("el tema elegido no queda guardado"); }
        bTema.click();
        if (leerTema() !== (oscuro ? "claro" : "oscuro")) { prob.push("al volver, el tema guardado no acompaña"); }
        if (estado() !== antes || medio === antes) { prob.push("alternar dos veces no vuelve al estado inicial"); }
      }
      var saltar = document.querySelector(".simraiz > a.saltar");
      if (!saltar || saltar !== document.querySelector(".simraiz a, .simraiz button, .simraiz [tabindex]")) {
        prob.push("«Saltar al lienzo» no es lo primero que se recorre");
      } else {
        saltar.click();
        if (document.activeElement !== document.querySelector("svg.lienzo")) { prob.push("«Saltar al lienzo» no deja el foco en el lienzo"); }
      }
      if (!document.querySelector("main.simcuerpo")) { prob.push("no hay un <main>"); }
      var bZoom = document.querySelector(".simtools button[data-h=porc]");
      if (!bZoom || (bZoom.getAttribute("aria-label") || "").indexOf(bZoom.textContent) < 0) {
        prob.push("el nombre del botón de zoom no contiene su texto");
      }
      if (prob.length === 0) {
        return fila(26, nombre, true, "Arranca en oscuro o en el elegido, que queda guardado; alternar cambia raíz, theme-color, color-scheme y fondo; botón primario con 4.5:1 o más en los dos temas; «Saltar al lienzo» primero; <main>; zoom «" + bZoom.getAttribute("aria-label") + "».");
      }
      return fila(26, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(26, nombre, false, "Excepción: " + e.message);
    }
  }

  /* Versionado (SRE-1033): el número es semver y se ve en la Ayuda; el
   * archivo exportado anota formato y generador; un formato del futuro se
   * rechaza diciendo qué hacer. */
  function crit27() {
    var nombre = "La versión se ve en la Ayuda y los archivos anotan con qué versión se hicieron";
    try {
      var prob = [];
      var v = Escenarios.VERSION_APP;
      if (!/^\d+\.\d+\.\d+$/.test(String(v))) { prob.push("la versión «" + v + "» no es MAYOR.MENOR.PARCHE"); }
      var franja = document.querySelector(".siminf");
      var ayuda = document.getElementById("sim-tab-inf-ayuda");
      if (franja && getComputedStyle(franja).display !== "none" && ayuda) {
        ayuda.click();
        var linea = document.querySelector(".siminf .tabs .version");
        if (!linea || linea.textContent.indexOf("OpenRedLab " + v) !== 0) { prob.push("la Ayuda no muestra «OpenRedLab " + v + "»"); }
        // La Ayuda entra justa: el número va en la fila de pestañas, no en el panel.
        else if (document.getElementById("sim-panel-inf").contains(linea)) { prob.push("la versión está dentro del panel y le suma alto"); }
        if (document.documentElement.scrollHeight > window.innerHeight + 1) { prob.push("la Ayuda deja scroll de página"); }
        document.getElementById("sim-tab-inf-simulacion").click();
      }
      var red = clonar(ejemploPorId("basica").topologia);
      var exp = JSON.parse(Escenarios.exportar(red));
      if (exp.version !== Escenarios.VERSION_FORMATO || exp.generador !== "OpenRedLab " + v) {
        prob.push("el archivo exportado no anota formato y generador");
      }
      var futuro = clonar(red);
      futuro.version = Escenarios.VERSION_FORMATO + 1;
      futuro.generador = "OpenRedLab 99.0.0";
      var imp = Escenarios.importar(JSON.stringify(futuro));
      if (imp.ok || !imp.errores.length || imp.errores[0].mensaje.indexOf("más nuevo") < 0) {
        prob.push("un archivo de un formato más nuevo no se rechaza con un mensaje que diga qué hacer");
      }
      if (prob.length === 0) {
        return fila(27, nombre, true, "OpenRedLab " + v + " en la Ayuda; exportar anota formato " + exp.version + " y «" + exp.generador + "»; formato " + futuro.version + " rechazado: «" + imp.errores[0].mensaje + "»");
      }
      return fila(27, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(27, nombre, false, "Excepción: " + e.message);
    }
  }

  /* Pulido (SRE-1028): la captura guarda los últimos 500 paquetes sin cortar la
   * numeración y lo avisa; los textos de ejemplo terminan en «…»; los títulos
   * se equilibran y el movimiento reducido apaga transiciones y animaciones. */
  function crit28() {
    var nombre = "La captura guarda los últimos 500 paquetes y avisa; textos de ejemplo y movimiento reducido";
    var previo = modoActualDom();
    try {
      var prob = [];
      var inf = document.querySelector(".siminf");
      if (!inf || getComputedStyle(inf).display === "none") {
        return fila(28, nombre, true, "No aplica con el diseño de celular, donde la franja inferior está oculta.");
      }
      function boton(raiz, texto) {
        var bs = raiz.querySelectorAll("button");
        for (var i = 0; i < bs.length; i++) { if (bs[i].textContent.indexOf(texto) === 0) { return bs[i]; } }
        return null;
      }
      function estado() { var s = inf.querySelector(".simctrl .tenue"); return s ? s.textContent : ""; }
      function verCaptura() {
        document.getElementById("sim-tab-inf-simulacion").click();
        document.getElementById("sim-tab-inf-captura").click();
      }
      UI.setModo("topologia");
      var topo = clonar(ejemploPorId("complejo").topologia);
      UI.cargarTopologia(topo);
      document.getElementById("sim-tab-inf-captura").click();
      boton(inf, "Limpiar").click();
      boton(inf, "Iniciar captura").click();
      // Las tramas de un ping real, repetidas hasta pasar el tope, entran por el
      // mismo camino que las de cualquier ping (UI.capturarTramas).
      var res = Motor.ping(Motor.crearEstado(topo), "pc-admin", "10.45.7.122");
      var tramas = res.tramas || [];
      if (!tramas.length) { return fila(28, nombre, false, "Falla: el ping de referencia no dio tramas."); }
      var lote = [];
      while (lote.length < 520) { lote = lote.concat(tramas); }
      UI.capturarTramas(lote);
      verCaptura();
      // Con muchos paquetes la tabla dibuja sólo las filas a la vista: el total lo dice aria-rowcount.
      var tablaCap = inf.querySelector(".tablacap");
      var filas = inf.querySelectorAll(".tablacap tbody tr:not(.relleno)");
      var total = tablaCap ? Number(tablaCap.getAttribute("aria-rowcount")) - 1 : 0;
      if (total !== 500) { prob.push("la tabla tiene " + total + " paquetes y el tope es 500"); }
      if (filas.length > 150) { prob.push("dibuja " + filas.length + " filas de una vez, en lugar de sólo las que se ven"); }
      if (estado().indexOf("se muestran los últimos 500") < 0) { prob.push("no avisa que se muestran los últimos 500"); }
      var primero = filas.length ? Number(filas[0].cells[0].textContent) : 0;
      var segundo = filas.length > 1 ? Number(filas[1].cells[0].textContent) : 0;
      if (filas.length && (primero !== lote.length - 499 || segundo !== primero + 1)) { prob.push("la numeración no sigue (empieza en " + primero + ")"); }
      // Fin lleva al último paquete, que se dibuja aunque esté lejos de la vista.
      var ultimo = 0;
      if (filas.length) {
        filas[0].focus();
        filas[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
        var enFoco = document.activeElement;
        ultimo = enFoco && enFoco.cells ? Number(enFoco.cells[0].textContent) : 0;
        if (ultimo !== lote.length) { prob.push("con Fin el último paquete es el " + ultimo + " y tendría que ser el " + lote.length); }
      }
      // Elegir el más viejo y capturar más: se descarta y la elección se borra.
      if (filas.length) {
        filas[0].click();
        UI.capturarTramas(tramas);
        verCaptura();
        if (inf.querySelector(".tablacap tbody tr.sel")) { prob.push("queda elegido un paquete que ya se descartó"); }
      }
      boton(inf, "Limpiar").click();
      var bDet = boton(inf, "Detener");
      if (bDet) { bDet.click(); }
      if (estado().indexOf("últimos") >= 0) { prob.push("«Limpiar» no borra el aviso"); }

      // Textos de ejemplo visibles con «…».
      var sinPuntos = [];
      document.getElementById("sim-tab-inf-simulacion").click();
      document.querySelectorAll(".simraiz input[placeholder]").forEach(function (n) {
        if (n.placeholder && !/…$/.test(n.placeholder)) { sinPuntos.push(n.placeholder); }
      });
      if (sinPuntos.length) { prob.push("textos de ejemplo sin «…»: " + sinPuntos.join(", ")); }

      // Reglas de estilo.
      var hoja = document.getElementById("sim-estilos");
      var reglas = hoja && hoja.sheet ? Array.prototype.slice.call(hoja.sheet.cssRules) : [];
      var titulos = reglas.some(function (r) { return /\.simraiz h2/.test(r.selectorText || "") && /text-wrap/.test(r.cssText); });
      var reducido = reglas.some(function (r) {
        return r.media && /reduce/.test(r.media.mediaText) && /transition/.test(r.cssText) && /animation/.test(r.cssText);
      });
      if (!titulos) { prob.push("los títulos no tienen text-wrap"); }
      if (!reducido) { prob.push("el movimiento reducido no apaga transiciones y animaciones"); }

      if (prob.length === 0) {
        return fila(28, nombre, true, "Captura en 500 (del " + primero + " al " + ultimo + "), dibujando " + filas.length + " filas a la vista, con aviso; el paquete descartado deja de estar elegido; textos de ejemplo con «…»; text-wrap y movimiento reducido.");
      }
      return fila(28, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(28, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // El cruce de internet en la interfaz (SRE-1031): las tramas dicen «por
  // internet», la captura marca el tramo y el detalle no inventa una trama.
  function crit30() {
    var nombre = "El cruce de internet se nombra en las tramas, la captura y el detalle por capas";
    var previo = modoActualDom();
    try {
      var prob = [];
      var inf = document.querySelector(".siminf");
      if (!inf || getComputedStyle(inf).display === "none") {
        return fila(30, nombre, true, "No aplica con el diseño de celular, donde la franja inferior está oculta.");
      }
      function boton(raiz, texto) {
        var bs = raiz.querySelectorAll("button");
        for (var i = 0; i < bs.length; i++) { if (bs[i].textContent.indexOf(texto) === 0) { return bs[i]; } }
        return null;
      }
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("dos-sitios").topologia));
      // El ping desde la franja, como lo haría el usuario.
      document.getElementById("sim-tab-inf-simulacion").click();
      var selO = Array.prototype.filter.call(inf.querySelectorAll("select"), function (x) {
        return Array.prototype.some.call(x.options, function (o) { return o.value === "pc-casa"; });
      })[0];
      if (!selO) { return fila(30, nombre, false, "Falla: no está el selector de origen."); }
      selO.value = "pc-casa";
      selO.dispatchEvent(new Event("change", { bubbles: true }));
      var selD = inf.querySelector("input[inputmode=url]");
      selD.value = "203.0.113.10";
      selD.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      var bTramas = boton(inf, "Cómo viaja el paquete");
      if (!bTramas) {
        prob.push("el ping no mostró el recorrido");
      } else {
        bTramas.click();
        var lineas = Array.prototype.map.call(inf.querySelectorAll(".trama"), function (x) { return x.textContent; });
        if (!lineas.some(function (x) { return x.indexOf("Internet (casa) → Internet (oficina)") >= 0 && x.indexOf("por internet") >= 0; })) {
          prob.push("ninguna trama dice «Internet (casa) → Internet (oficina) · por internet»");
        }
      }
      // La captura de todos los cables marca el tramo y el detalle.
      document.getElementById("sim-tab-inf-captura").click();
      boton(inf, "Limpiar").click();
      boton(inf, "Iniciar captura").click();
      var res = Motor.ping(Motor.crearEstado(clonar(ejemploPorId("dos-sitios").topologia)), "pc-casa", "203.0.113.10");
      UI.capturarTramas(res.tramas || []);
      document.getElementById("sim-tab-inf-simulacion").click();
      document.getElementById("sim-tab-inf-captura").click();
      var fila30 = Array.prototype.filter.call(inf.querySelectorAll(".tablacap tbody tr"), function (tr) {
        return tr.textContent.indexOf("(cruza internet)") >= 0;
      })[0];
      if (!fila30) {
        prob.push("la captura no marca el tramo «(cruza internet)»");
      } else {
        fila30.click();
        if (inf.textContent.indexOf("Cruce de internet") < 0) { prob.push("el detalle no dice «Cruce de internet»"); }
      }
      boton(inf, "Limpiar").click();
      var bDet = boton(inf, "Detener");
      if (bDet) { bDet.click(); }
      if (prob.length === 0) {
        return fila(30, nombre, true, "La trama del cruce dice «por internet»; la captura marca «(cruza internet)» y el detalle, «Cruce de internet».");
      }
      return fila(30, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(30, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // La pestaña NAT del router (SRE-1021): muestra los puertos con NAT y las
  // redirecciones, y la fila de pestañas no tiene scroll.
  function crit32() {
    var nombre = "La pestaña NAT del router muestra el NAT de origen y las redirecciones, sin scroll en la fila de pestañas";
    var previo = modoActualDom();
    try {
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("servidor-publicado").topologia));
      UI.seleccionar("r-oficina");
      var tab = document.getElementById("sim-tab-prop-nat");
      if (!tab) { return fila(32, nombre, false, "Falla: el router no tiene la pestaña NAT."); }
      tab.click();
      var panel = document.querySelector("[role=tabpanel][aria-labelledby='sim-tab-prop-nat']") || tab.closest(".simprop, .props, aside") || document.body;
      var texto = panel.textContent;
      if (texto.indexOf("Hacen NAT: g0/1") < 0) { prob.push("no dice qué puerto hace NAT"); }
      if (texto.indexOf("TCP 80 → 192.168.50.10:80") < 0) { prob.push("no lista la redirección del TCP 80"); }
      var fila32 = tab.parentNode;
      if (fila32.scrollWidth > fila32.clientWidth + 1) { prob.push("la fila de pestañas tiene scroll (" + fila32.scrollWidth + " > " + fila32.clientWidth + ")"); }
      UI.seleccionar("pc-casa");
      if (document.getElementById("sim-tab-prop-nat")) { prob.push("una PC también tiene la pestaña NAT"); }
      if (prob.length === 0) { return fila(32, nombre, true, "Pestaña NAT con «Hacen NAT: g0/1» y las dos redirecciones; sin scroll; las PC no la tienen."); }
      return fila(32, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(32, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // Fallas en vivo: una capa transitoria sobre el diseño que la simulación sí ve.
  function crit33() {
    var nombre = "Fallas en vivo: cortar un cable o apagar un equipo corta el ping, restaurar lo repara y el diseño no cambia";
    var previo = modoActualDom();
    try {
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      document.getElementById("sim-tab-inf-simulacion").click();
      function pingPorLaInterfaz() {
        var inf = document.querySelector(".siminf");
        var origen = null, destino = null;
        inf.querySelectorAll("label").forEach(function (l) {
          if (l.textContent === "Origen") { origen = document.getElementById(l.htmlFor); }
          if (l.textContent === "Destino") { destino = document.getElementById(l.htmlFor); }
        });
        var bPing = inf.querySelector(".simctrl button.primario");
        if (!origen || !destino || !bPing) { return null; }
        origen.value = "pc-admin";
        origen.dispatchEvent(new Event("change", { bubbles: true }));
        destino.value = "10.45.7.122";
        bPing.click();
        return /Volvieron 4 de 4/.test(document.querySelector(".siminf").textContent);
      }
      function cable(id) {
        var topo = UI.topologiaActual(), r = null;
        topo.enlaces.forEach(function (e) { if (e.id === id) { r = e; } });
        return r;
      }
      function ariaDelCable() {
        var g = document.querySelectorAll("g.enlace"), r = "";
        for (var i = 0; i < g.length; i++) {
          var t = g[i].getAttribute("aria-label") || "";
          if (/R1 y R2/.test(t)) { r = t; }
        }
        return r;
      }
      if (pingPorLaInterfaz() !== true) { prob.push("el ping de partida no responde"); }
      if (UI.alternarFalla("enlace", "l-r1-r2") !== true) { prob.push("no se pudo cortar el cable"); }
      if (pingPorLaInterfaz() !== false) { prob.push("con el cable cortado el ping responde igual"); }
      // Un error también muestra la consola, en su propia columna y a la vista.
      var resError = document.querySelector(".siminf .simres");
      if (!resError || !resError.querySelector(".colconsola .consola")) { prob.push("con un error la consola no tiene su columna"); }
      else if (resError.children.length !== 3) { prob.push("con un error el resultado no está en tres columnas"); }
      if (cable("l-r1-r2").estado !== "up") { prob.push("el corte entró al diseño"); }
      if (UI.fallasEnVivo().enlaces.join() !== "l-r1-r2") { prob.push("no registra el corte"); }
      if (ariaDelCable().indexOf("cortado en vivo") < 0) { prob.push("el cable no dice «cortado en vivo»"); }
      UI.alternarFalla("enlace", "l-r1-r2");
      if (pingPorLaInterfaz() !== true) { prob.push("al restaurar el cable el ping no vuelve"); }
      if (UI.alternarFalla("equipo", "r2") !== true) { prob.push("no se pudo apagar R2"); }
      if (pingPorLaInterfaz() !== false) { prob.push("con R2 apagado el ping responde igual"); }
      var exportada = JSON.parse(Escenarios.exportar(UI.topologiaActual()));
      var r2 = null;
      exportada.dispositivos.forEach(function (d) { if (d.id === "r2") { r2 = d; } });
      if (!r2 || r2.encendido !== true) { prob.push("la falla llegó a lo exportado"); }
      if (UI.alternarFalla("equipo", "no-existe") !== false) { prob.push("una falla sobre un equipo inexistente no se rechaza"); }
      // Redibujar el panel por una falla no borra lo escrito y todavía sin confirmar.
      UI.cargarTopologia(clonar(ejemploPorId("oficina-dns").topologia));
      var cables = UI.topologiaActual().enlaces.map(function (e) { return e.id; });
      var equipo = UI.topologiaActual().dispositivos.filter(function (d) { return d.tipo === "pc"; })[0].id;
      var servidor = UI.topologiaActual().dispositivos.filter(function (d) { return d.tipo === "servidor"; })[0];
      function enPanel(rotulo) { return document.querySelector(".simprop [aria-label='" + rotulo + "']"); }
      function escribir(control, valor) {
        control.value = valor;
        control.dispatchEvent(new Event("input", { bubbles: true }));
      }
      UI.seleccionar(servidor.id);
      document.getElementById("sim-tab-prop-servicios").click();
      if (!enPanel("Nombre del servicio")) { prob.push("no está el formulario de otros servicios"); }
      else {
        escribir(enPanel("Nombre del servicio"), "Intranet");
        escribir(enPanel("Protocolo"), "udp");
        escribir(enPanel("Puerto"), "8080");
        function borrador() { return [enPanel("Nombre del servicio").value, enPanel("Protocolo").value, enPanel("Puerto").value].join(" "); }
        UI.alternarFalla("enlace", cables[0]);
        if (borrador() !== "Intranet udp 8080") { prob.push("cortar un cable borra el servicio a medio escribir (" + borrador() + ")"); }
        UI.alternarFalla("equipo", equipo);
        if (borrador() !== "Intranet udp 8080") { prob.push("una segunda falla borra el servicio a medio escribir (" + borrador() + ")"); }
        var restaurar = Array.prototype.filter.call(document.querySelectorAll("button"), function (b) { return b.textContent === "Restaurar todo"; })[0];
        restaurar.click();
        if (borrador() !== "Intranet udp 8080") { prob.push("«Restaurar todo» borra el servicio a medio escribir (" + borrador() + ")"); }
      }
      // Un valor inválido sigue escrito y marcado.
      UI.seleccionar(null);
      UI.seleccionarEnlace(cables[0]);
      function nombreDelCable() {
        var r = null;
        document.querySelectorAll(".simprop label").forEach(function (l) { if (l.textContent === "Nombre") { r = document.getElementById(l.htmlFor); } });
        return r;
      }
      var otroCable = UI.topologiaActual().enlaces.filter(function (e) { return e.id !== cables[0]; })[0].id;
      escribir(nombreDelCable(), otroCable);
      UI.alternarFalla("enlace", cables[0]);
      if (nombreDelCable().value !== otroCable || !nombreDelCable().classList.contains("invalido")) { prob.push("una falla borra o deja de marcar un valor inválido"); }
      if (cable(cables[0]).nombre === otroCable) { prob.push("una falla confirma un valor inválido"); }
      UI.alternarFalla("enlace", cables[0]);
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      var quedan = UI.fallasEnVivo();
      if (quedan.enlaces.length || quedan.equipos.length) { prob.push("cargar otra red no limpia las fallas"); }
      if (prob.length === 0) { return fila(33, nombre, true, "El corte del cable R1–R2 y el apagado de R2 cortan el ping y se restauran; el diseño y lo exportado no cambian; cargar una red limpia las fallas."); }
      return fila(33, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(33, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // DNS real a pedido (SRE-1029). Con un fetch simulado: la prueba nunca sale a la red.
  function crit34() {
    var nombre = "DNS real: apagado no sale a la red; prendido sólo consulta nombres públicos, con la URL y las opciones fijas";
    var previo = modoActualDom();
    var original = window[agujaRed().a];
    var llamadas = [];
    try {
      var prob = [];
      window[agujaRed().a] = function (url, opciones) {
        llamadas.push({ url: String(url), opciones: opciones || {} });
        return Promise.reject(new TypeError("autotest"));
      };
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("oficina-dns").topologia));
      document.getElementById("sim-tab-inf-simulacion").click();
      function inf() { return document.querySelector(".siminf"); }
      function campo(rotulo) {
        var r = null;
        inf().querySelectorAll("label").forEach(function (l) { if (l.textContent === rotulo) { r = document.getElementById(l.htmlFor); } });
        return r;
      }
      function consultar(nombreDns) {
        var botones = inf().querySelectorAll(".modosim button");
        for (var i = 0; i < botones.length; i++) { if (botones[i].textContent === "Consultar DNS") { botones[i].click(); } }
        var origen = campo("Origen"), n = campo("Nombre"), b = inf().querySelector(".simctrl button.primario");
        if (!origen || !n || !b) { return false; }
        origen.value = "pc1";
        origen.dispatchEvent(new Event("change", { bubbles: true }));
        n.value = nombreDns;
        n.dispatchEvent(new Event("input", { bubbles: true }));
        b.click();
        return true;
      }
      function interruptor() { return inf().querySelector("[data-foco=dnsreal]"); }
      var sw = interruptor();
      if (!sw) { return fila(34, nombre, false, "Falla: no está el interruptor «Resolver nombres reales»."); }
      if (sw.checked) { prob.push("el interruptor arranca prendido"); }

      if (!consultar("example.com")) { prob.push("no se encontró el formulario de consulta DNS"); }
      if (llamadas.length !== 0) { prob.push("apagado, salió " + llamadas.length + " petición(es) a la red"); }
      if (!/D25/.test(inf().textContent)) { prob.push("apagado, example.com no da D25"); }
      consultar("host.home");
      if (!/El nombre no existe/.test(inf().textContent)) { prob.push("un nombre reservado no figura como inexistente"); }
      if (inf().querySelector("button.consultareal")) { prob.push("ofrece el DNS real para un nombre reservado"); }
      consultar("mercadolibre.com");
      if (llamadas.length !== 0) { prob.push("apagado, mercadolibre.com salió a la red"); }
      if (!/La simulación no conoce ese nombre/.test(inf().textContent)) { prob.push("apagado, un nombre sin cargar se declara inexistente"); }
      var bReal = inf().querySelector("button.consultareal");
      if (!bReal) { prob.push("no ofrece consultar en el DNS real"); }
      else {
        bReal.click();
        if (!interruptor() || !interruptor().checked) { prob.push("el botón no prende el interruptor"); }
        if (llamadas.length !== 1 || llamadas[0].url !== "https://cloudflare-dns.com/dns-query?name=mercadolibre.com&type=A") {
          prob.push("el botón no hace una consulta a la URL fija");
        }
        if (!document.activeElement || document.activeElement.getAttribute("data-foco") !== "dnsreal") {
          prob.push("al apretar el botón se pierde el foco");
        }
        // Apagar y descartar lo que cuenta: lo que sigue arranca como antes.
        interruptor().click();
        llamadas.length = 0;
      }
      // Al abrir otra red, el resultado anterior no se puede repetir sobre ella.
      consultar("clarin.com");
      if (!inf().querySelector("button.consultareal")) { prob.push("no ofrece el DNS real para clarin.com"); }
      UI.cargarTopologia(clonar(ejemploPorId("oficina-dns").topologia));
      document.getElementById("sim-tab-inf-simulacion").click();
      if (inf().querySelector("button.consultareal")) { prob.push("en otra red queda el botón de la prueba anterior"); }

      interruptor().click();
      if (!interruptor() || !interruptor().checked) { prob.push("no se pudo prender el interruptor"); }
      if (!/Cloudflare/.test(inf().textContent)) { prob.push("prendido, no avisa a quién se consulta"); }
      ["host.home", "x.localdomain", "solo", "a b.com", "10.1.1.1"].forEach(function (n) {
        consultar(n);
        if (llamadas.length !== 0) { prob.push("consultó «" + n + "», que no es un nombre público"); }
      });
      consultar("example.com");
      if (llamadas.length !== 1) { prob.push("example.com hizo " + llamadas.length + " peticiones en vez de 1"); }
      else {
        var ll = llamadas[0], op = ll.opciones;
        if (ll.url !== "https://cloudflare-dns.com/dns-query?name=example.com&type=A") { prob.push("URL inesperada: " + ll.url); }
        if (op.credentials !== "omit" || op.referrerPolicy !== "no-referrer" || op.redirect !== "error" || op.method !== "GET") {
          prob.push("opciones de seguridad inesperadas");
        }
      }
      // Hay una consulta en curso: otra no sale hasta que termine.
      consultar("example.org");
      if (llamadas.length !== 1) { prob.push("salió una segunda consulta con una en curso"); }

      if (prob.length === 0) { return fila(34, nombre, true, "Apagado: ninguna petición. Prendido: los nombres locales o inválidos no salen; example.com hace una sola consulta GET a la URL fija, sin credenciales ni referrer."); }
      return fila(34, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(34, nombre, false, "Excepción: " + e.message);
    } finally {
      window[agujaRed().a] = original;
      volverAPing();
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // Deja la simulación en «Ping», como la encuentran los demás criterios.
  function volverAPing() {
    try {
      document.querySelectorAll(".siminf .modosim button").forEach(function (b) { if (b.textContent === "Ping") { b.click(); } });
    } catch (e) { /* se sigue igual */ }
  }

  // La herramienta «Transmitir a la vez» en la interfaz.
  function crit36() {
    var nombre = "La herramienta «Transmitir a la vez» propone un par del mismo dominio, muestra pasos, tabla, consola y animación, y con un switch no hay colisión";
    var previo = modoActualDom();
    try {
      var prob = [];
      function inf() { return document.querySelector(".siminf"); }
      function campo(rotulo) {
        var r = null;
        inf().querySelectorAll("label").forEach(function (l) { if (l.textContent === rotulo) { r = document.getElementById(l.htmlFor); } });
        return r;
      }
      function herramienta(texto) {
        var botones = inf().querySelectorAll(".modosim button");
        for (var i = 0; i < botones.length; i++) { if (botones[i].textContent === texto) { botones[i].click(); return true; } }
        return false;
      }
      function transmitir(ejemplo) {
        UI.cargarTopologia(clonar(ejemploPorId(ejemplo).topologia));
        document.getElementById("sim-tab-inf-simulacion").click();
        if (!herramienta("Transmitir a la vez")) { return false; }
        var b = inf().querySelector(".simctrl button.primario");
        if (!campo("Equipo A") || !campo("Equipo B") || !b) { return false; }
        b.click();
        return true;
      }
      UI.setModo("topologia");
      if (!transmitir("bus-hub")) { prob.push("no está la herramienta o sus campos"); }
      else {
        var a = campo("Equipo A"), bb = campo("Equipo B");
        if (a.value === bb.value) { prob.push("propone el mismo equipo dos veces"); }
        for (var i = 0; i < a.options.length; i++) { if (a.options[i].value === "hub") { prob.push("ofrece el hub como equipo"); } }
        var res = inf().querySelector(".simres");
        var texto = res ? res.textContent : "";
        if (texto.indexOf("señal de atasco") < 0 || texto.indexOf("Espera aleatoria") < 0) { prob.push("el recorrido no explica colisión, jam y espera"); }
        if (!res || !res.querySelector("table.intentos") || res.children.length !== 3) { prob.push("falta la tabla de esperas o la consola"); }
        if (!res || !res.querySelector("[data-evento]")) { prob.push("los pasos no llevan a la animación"); }
        else {
          res.querySelector("[data-evento]").click();
          if (!document.querySelector("circle.paquete-col")) { prob.push("un clic en un paso no dibuja la animación"); }
        }
        // Con A y B iguales la prueba no se hace, y el recorrido dice por qué.
        campo("Equipo B").value = campo("Equipo A").value;
        inf().querySelector(".simctrl button.primario").click();
        var recorrido = inf().querySelector(".recorrido");
        var aviso = recorrido ? recorrido.textContent : "";
        if (aviso.indexOf("Elegí dos equipos distintos") < 0 || aviso.indexOf("dirección de destino") >= 0) { prob.push("con A igual a B no explica el motivo"); }
        // Cargar otra red corta la animación y descarta el resultado.
        transmitir("bus-hub");
        UI.cargarTopologia(clonar(ejemploPorId("estrella").topologia));
        if (document.querySelector("circle.paquete-col") || inf().querySelector(".simres [data-evento]")) { prob.push("al cargar otra red queda la prueba anterior"); }
      }
      if (!transmitir("estrella")) { prob.push("no se pudo probar con el switch"); }
      else if (inf().querySelector(".simres").textContent.indexOf("Sin colisión") < 0) { prob.push("con el switch no dice «Sin colisión»"); }
      if (prob.length === 0) { return fila(36, nombre, true, "Con el hub muestra la colisión, el jam, la espera y la tabla; con el switch, sin colisión."); }
      return fila(36, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(36, nombre, false, "Excepción: " + e.message);
    } finally {
      volverAPing();
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // La sección Bridge de la pestaña Interfaces y la marca de sus puertos en el lienzo.
  function crit38() {
    var nombre = "El router muestra su bridge en Interfaces y en el lienzo, y meter un puerto en el bridge le quita la IP";
    var previo = modoActualDom();
    try {
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("mikrotik").topologia));
      if (document.querySelectorAll("rect.puerto.enbridge").length !== 5) { prob.push("el lienzo no marca los 5 puertos del bridge"); }
      UI.seleccionar("r1");
      var pestana = null;
      document.querySelectorAll(".simprop button").forEach(function (b) { if (b.textContent === "Interfaces") { pestana = b; } });
      if (!pestana) { prob.push("no está la pestaña Interfaces"); }
      else {
        pestana.click();
        var seccion = document.querySelector("[data-foco=bridge]");
        var ip = null;
        if (seccion) { seccion.querySelectorAll("label").forEach(function (l) { if (l.textContent === "IP del bridge") { ip = document.getElementById(l.htmlFor); } }); }
        if (!seccion || !ip || ip.value !== "192.168.88.1") { prob.push("falta la sección Bridge con su IP"); }
        var cb = document.querySelector("[data-foco='bridge-ether6']");
        if (!cb || cb.checked) { prob.push("falta la casilla «en el bridge» de ether6"); }
        else {
          cb.click();
          var r1 = null;
          UI.topologiaActual().dispositivos.forEach(function (d) { if (d.id === "r1") { r1 = d; } });
          var e6 = null;
          r1.interfaces.forEach(function (f) { if (f.id === "ether6") { e6 = f; } });
          if (!e6.enBridge || e6.ip) { prob.push("al meter ether6 en el bridge no se le quitó la IP"); }
          if (!Escenarios.validarTopologia(UI.topologiaActual()).ok) { prob.push("la red quedó inválida"); }
        }
      }
      if (prob.length === 0) { return fila(38, nombre, true, "La sección Bridge muestra 192.168.88.1, el lienzo marca sus 5 puertos y ether6 entró al bridge sin IP propia."); }
      return fila(38, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(38, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.seleccionar(null); } catch (e0) { /* se sigue igual */ }
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  function crit39() {
    var nombre = "En los dos temas, los textos de color del lienzo se leen (4,5:1 o más) y sus colores salen del tema";
    var previo = modoActualDom();
    var raiz = document.querySelector(".simraiz");
    var oscuroInicial = !!raiz && raiz.classList.contains("oscuro");
    var bTema = null;
    document.querySelectorAll(".simbarra button").forEach(function (b) { if (/^Tema /.test(b.textContent)) { bTema = b; } });
    function rgb(texto) {
      var c = document.createElement("canvas").getContext("2d");
      c.fillStyle = "#000"; c.fillStyle = texto; c.fillRect(0, 0, 1, 1);
      var d = c.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2]];
    }
    function luz(v) {
      var s = v.map(function (x) { x = x / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
      return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
    }
    function contraste(a, b) {
      var x = luz(rgb(a)), y = luz(rgb(b));
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    }
    try {
      var prob = [];
      var peor = 99;
      if (!bTema) { return fila(39, nombre, false, "Falla: no está el botón de tema."); }
      UI.setModo("topologia");
      var topo = clonar(ejemploPorId("mikrotik").topologia);
      topo.enlaces[0].estado = "down";
      for (var vuelta = 0; vuelta < 2; vuelta++) {
        UI.cargarTopologia(clonar(topo));
        var tema = raiz.classList.contains("oscuro") ? "oscuro" : "claro";
        var estilo = getComputedStyle(raiz);
        var fondo = estilo.getPropertyValue("--sim-fondo").trim();
        var rotulos = document.querySelectorAll("svg.lienzo g.enlace > text");
        if (!rotulos.length) { prob.push("no hay nombres de cables en el lienzo"); }
        rotulos.forEach(function (t) {
          var c = contraste(getComputedStyle(t).fill, fondo);
          peor = Math.min(peor, c);
          if (c < 4.5) { prob.push("en el tema " + tema + " «" + t.textContent + "» tiene contraste " + c.toFixed(1)); }
        });
        ["--sim-mal", "--sim-ok", "--sim-an-pedido", "--sim-an-equipob", "--sim-an-cliente", "--sim-an-servidor", "--sim-an-otro"].forEach(function (v) {
          var c = contraste(estilo.getPropertyValue(v).trim(), fondo);
          peor = Math.min(peor, c);
          if (c < 4.5) { prob.push("en el tema " + tema + " " + v + " tiene contraste " + c.toFixed(1)); }
        });
        var puerto = document.querySelector("svg.lienzo rect.puerto");
        if (!puerto || !puerto.style.fill) { prob.push("los puertos no toman el color del tema"); }
        bTema.click();
      }
      if (prob.length === 0) { return fila(39, nombre, true, "Nombres de cables y colores de las animaciones legibles en claro y oscuro (el peor, " + peor.toFixed(1) + ":1)."); }
      return fila(39, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(39, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (bTema && raiz.classList.contains("oscuro") !== oscuroInicial) { bTema.click(); } } catch (e0) { /* se sigue igual */ }
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  function crit40() {
    var nombre = "La dirección con #ejemplo=… abre ese ejemplo, y elegir uno en «Ejemplos…» la actualiza";
    var previo = modoActualDom();
    var direccion = location.href;
    function seguir(hash) {
      history.replaceState(null, "", hash);
      window.dispatchEvent(new Event("hashchange"));
    }
    function ids() { return UI.topologiaActual().dispositivos.map(function (d) { return d.id; }).join(","); }
    function idsDe(id) { return ejemploPorId(id).topologia.dispositivos.map(function (d) { return d.id; }).join(","); }
    try {
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      seguir("#ejemplo=mikrotik");
      if (ids() !== idsDe("mikrotik")) { prob.push("#ejemplo=mikrotik no abre el ejemplo"); }
      // La red que había se recupera con Deshacer, y la dirección deja de nombrar el ejemplo.
      UI.alternarFalla("enlace", ejemploPorId("mikrotik").topologia.enlaces[0].id);
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
      if (ids() !== idsDe("complejo")) { prob.push("Deshacer no trae la red que había antes del enlace"); }
      if (location.hash.indexOf("#ejemplo=") === 0) { prob.push("tras Deshacer la dirección sigue nombrando el ejemplo"); }
      if (UI.fallasEnVivo().enlaces.length) { prob.push("tras Deshacer quedan las fallas en vivo de la otra red"); }
      seguir("#ejemplo=MikroTik.");
      if (ids() !== idsDe("mikrotik") || location.hash !== "#ejemplo=mikrotik") { prob.push("el enlace con mayúsculas y punto final no abre el ejemplo"); }
      seguir("#ejemplo=no-existe");
      if (ids() !== idsDe("mikrotik")) { prob.push("un ejemplo que no existe cambia la red"); }
      var sel = document.querySelector(".simbarra select[aria-label='Topologías de ejemplo']");
      if (!sel) { prob.push("no está «Ejemplos…»"); }
      else {
        sel.value = "router-8";
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        if (location.hash !== "#ejemplo=router-8") { prob.push("al elegir un ejemplo la dirección quedó en «" + location.hash + "»"); }
      }
      if (prob.length === 0) { return fila(40, nombre, true, "El enlace abrió el ejemplo del router MikroTik, Deshacer trajo la red anterior, un nombre desconocido no tocó la red y elegir «router-8» quedó en la dirección."); }
      return fila(40, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(40, nombre, false, "Excepción: " + e.message);
    } finally {
      try { history.replaceState(null, "", direccion); } catch (e0) { /* se sigue igual */ }
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  function crit43() {
    var nombre = "«Acerca de» se abre con su botón y con #acerca, muestra autoría, repositorio, licencia y bibliografía, y no deja actuar los atajos del lienzo";
    var previo = modoActualDom();
    var direccion = location.href;
    var d = document.querySelector("dialog.acerca");
    try {
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      var bAbrir = document.querySelector(".simbarra button.bacerca");
      if (!bAbrir || !d) { return fila(43, nombre, false, "Falla: no está el botón o la ventana «Acerca de»."); }
      if (bAbrir.textContent.indexOf("Acerca de") < 0) { prob.push("el botón no tiene nombre"); }
      bAbrir.focus();
      bAbrir.click();
      if (!d.open) { prob.push("el botón no abre la ventana"); }
      var texto = d.textContent;
      ["Versión " + Escenarios.VERSION_APP, "Francisco Leonardi", "Open Tecnología", "cátedra de redes", "Licencia MIT", "Cloudflare",
        "Stallings", "Tanenbaum", "Kurose", "Sanders", "Paweł Kuna", "WITHOUT WARRANTY"].forEach(function (t) {
        if (texto.indexOf(t) < 0) { prob.push("falta «" + t + "»"); }
      });
      if (!d.querySelector("a[href='https://github.com/fhleonardi/openredlab']")) { prob.push("falta el link al repositorio"); }
      d.querySelectorAll("a").forEach(function (a) {
        if (a.target !== "_blank" || a.rel.indexOf("noopener") < 0) { prob.push("el enlace «" + a.textContent + "» reemplaza al simulador"); }
      });
      var r = d.getBoundingClientRect();
      if (r.left < 0 || r.top < 0 || r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1) { prob.push("la ventana se sale de la pantalla"); }
      var equipos = UI.topologiaActual().dispositivos.length;
      UI.seleccionar(UI.topologiaActual().dispositivos[0].id);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
      if (UI.topologiaActual().dispositivos.length !== equipos) { prob.push("Supr borró un equipo con la ventana abierta"); }
      d.querySelector("button.cerraracerca").click();
      if (d.open) { prob.push("el botón Cerrar no la cierra"); }
      history.replaceState(null, "", "#acerca");
      window.dispatchEvent(new Event("hashchange"));
      if (!d.open) { prob.push("#acerca no la abre"); }
      d.querySelector("button.cerraracerca").click();
      if (location.hash === "#acerca") { prob.push("la dirección sigue en #acerca"); }
      // Con un ejemplo en la dirección, «#acerca» no lo reemplaza ni lo vuelve a cargar.
      var base = location.href.split("#")[0];
      history.replaceState(null, "", "#acerca");
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: base + "#ejemplo=mikrotik", newURL: base + "#acerca" }));
      if (!d.open || location.hash !== "#ejemplo=mikrotik") { prob.push("con #acerca la dirección deja de nombrar el ejemplo abierto"); }
      d.querySelector("button.cerraracerca").click();
      if (UI.topologiaActual().dispositivos.length !== equipos) { prob.push("abrirla cambió la red"); }
      var marca = document.querySelector(".simbarra h1 button.marca");
      if (!marca || !marca.querySelector("img.logo") || marca.textContent.indexOf("OpenRedLab") < 0) { prob.push("el logo de la barra no es un botón"); }
      else {
        marca.click();
        if (!d.open) { prob.push("el logo no abre la ventana"); }
        else { d.querySelector("button.cerraracerca").click(); }
      }
      if (prob.length === 0) { return fila(43, nombre, true, "Abre con el botón, con el logo y con #acerca, trae autoría, repositorio, datos, bibliografía y licencias, entra en la pantalla y Supr no toca la red."); }
      return fila(43, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(43, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (d && d.open) { d.close(); } } catch (e0) { /* se sigue igual */ }
      try { history.replaceState(null, "", direccion); } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // «Nueva red»: pregunta antes de limpiar y se puede deshacer.
  function crit45() {
    var nombre = "«Nueva red» pregunta antes de limpiar el lienzo, Cancelar no cambia nada, y Deshacer trae la red anterior";
    var previo = modoActualDom();
    var direccion = location.href;
    var d = document.querySelector("dialog.confirmar");
    // El criterio limpia redes de prueba, y limpiar guarda: lo guardado por el usuario se devuelve al final.
    var CLAVE = "simuladorRedes.topologia", guardado = null, conAlmacen = true;
    try { guardado = localStorage.getItem(CLAVE); } catch (eA) { conAlmacen = false; }
    try {
      var prob = [];
      function equipos() { return UI.topologiaActual().dispositivos.length; }
      function tecla(opciones) {
        opciones.bubbles = true;
        document.dispatchEvent(new KeyboardEvent("keydown", opciones));
      }
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      var antes = equipos();
      var bNueva = document.querySelector(".simbarra button.nuevared");
      if (!bNueva || !d) { return fila(45, nombre, false, "Falla: no está el botón «Nueva red» o su ventana."); }
      bNueva.focus();
      bNueva.click();
      if (!d.open) { prob.push("no pregunta"); }
      if (d.textContent.indexOf("Se quitan los " + antes + " equipos") < 0 || d.textContent.indexOf("Deshacer") < 0) {
        prob.push("la pregunta no dice qué se quita ni cómo recuperarlo");
      }
      if (document.activeElement !== d.querySelector("button.cancelar")) { prob.push("el foco no arranca en Cancelar"); }
      if (equipos() !== antes) { prob.push("limpia antes de confirmar"); }
      UI.seleccionar(UI.topologiaActual().dispositivos[0].id);
      tecla({ key: "Delete" });
      if (equipos() !== antes) { prob.push("Supr borró un equipo con la pregunta abierta"); }
      var r = d.getBoundingClientRect();
      if (r.left < 0 || r.top < 0 || r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1) { prob.push("la ventana se sale de la pantalla"); }
      d.querySelector("button.cancelar").click();
      if (d.open || equipos() !== antes) { prob.push("Cancelar no deja todo como estaba"); }
      var bMenu = document.querySelector(".simbarra button.menucel");
      bMenu.click();
      bNueva.click();
      d.querySelector("button.limpiar").click();
      if (bMenu.getAttribute("aria-expanded") !== "false" || document.querySelector(".simbarra.menuabierto")) {
        prob.push("el menú queda abierto tapando el lienzo");
      }
      if (d.open || equipos() !== 0 || UI.topologiaActual().enlaces.length || UI.topologiaActual().escenario) { prob.push("Limpiar no deja el lienzo vacío"); }
      // Los nombres arrancan de nuevo.
      var item = document.querySelector(".palitem[data-tipo='pc']");
      item.click();
      if (equipos() !== 1 || UI.topologiaActual().dispositivos[0].nombre !== "PC-1") { prob.push("los nombres no arrancan de nuevo"); }
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      tecla({ key: "z", ctrlKey: true });
      tecla({ key: "z", ctrlKey: true });
      if (equipos() !== antes) { prob.push("Deshacer no trae la red anterior"); }
      // Un lienzo vacío no pregunta.
      UI.cargarTopologia({ version: 1, nombre: "vacía", dispositivos: [], enlaces: [], escenario: null });
      bNueva.click();
      if (d.open) { prob.push("pregunta con el lienzo vacío"); }
      // Un laboratorio sin equipos igual tiene algo que perder, y se recupera.
      UI.cargarTopologia({ version: 1, nombre: "lab", dispositivos: [], enlaces: [], escenario: { objetivos: [], ejercicio: true } });
      bNueva.click();
      if (!d.open || d.textContent.indexOf("ejercicio") < 0) { prob.push("no pregunta por un ejercicio sin equipos"); }
      else {
        d.querySelector("button.limpiar").click();
        if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
        tecla({ key: "z", ctrlKey: true });
        if (!UI.topologiaActual().escenario) { prob.push("Deshacer no trae el ejercicio"); }
      }
      // La vista, el resultado, la paleta y lo guardado.
      var sel = document.querySelector(".simbarra select[aria-label='Topologías de ejemplo']");
      sel.value = "complejo";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      function vista() { return document.querySelector("svg.lienzo > g[transform]").getAttribute("transform"); }
      function panel() { var r = document.querySelector(".siminf .simres"); return r ? r.textContent : ""; }
      var vistaAntes = vista();
      document.getElementById("sim-tab-inf-simulacion").click();
      document.querySelectorAll(".siminf .simctrl button").forEach(function (b) { if (/^Verificar/.test(b.textContent)) { b.click(); } });
      if (panel().indexOf("Elegí un origen") >= 0) { prob.push("no se pudo verificar la red de prueba"); }
      var marcada = UI.topologiaActual();
      var equipo = document.querySelector("svg.lienzo .nodo");
      equipo.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      var movida = JSON.stringify(UI.topologiaActual());
      if (movida === JSON.stringify(marcada)) { prob.push("no se pudo cambiar la red de prueba"); }
      var itemPc = document.querySelector(".palitem[data-tipo='pc']");
      itemPc.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      bNueva.click();
      d.querySelector("button.limpiar").click();
      if (document.querySelector(".palitem.armado")) { prob.push("queda un equipo marcado en la paleta"); }
      if (panel().indexOf("Elegí un origen") < 0) { prob.push("queda el resultado de la red anterior"); }
      if (conAlmacen && localStorage.getItem(CLAVE) !== movida) { prob.push("no guarda lo último antes de limpiar"); }
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      tecla({ key: "z", ctrlKey: true });
      if (vista() !== vistaAntes) { prob.push("Deshacer trae la red fuera de la vista"); }
      // Otra red mientras se pregunta: la pregunta se cierra.
      bNueva.click();
      history.replaceState(null, "", "#ejemplo=mikrotik");
      window.dispatchEvent(new Event("hashchange"));
      if (d.open) { prob.push("la pregunta sigue abierta sobre otra red"); }
      // Sin equipos: lo cargado para un ejercicio también se pregunta, con su texto.
      UI.cargarTopologia({ version: 1, nombre: "bloque", dispositivos: [], enlaces: [], escenario: { bloqueBase: "10.45.7.0/24" } });
      bNueva.click();
      var pregunta = d.querySelector("p").textContent;
      if (!d.open || pregunta.indexOf("Se quita lo cargado") !== 0) { prob.push("con sólo un bloque cargado no pregunta bien: «" + pregunta + "»"); }
      cerrarSiAbierta();
      UI.cargarTopologia({ version: 1, nombre: "nada", dispositivos: [], enlaces: [], escenario: { modo: "topologia", diseno: { bloqueBase: null, hosts: {} } } });
      bNueva.click();
      if (d.open) { prob.push("pregunta por un ejercicio sin datos"); }
      function cerrarSiAbierta() { if (d.open) { d.querySelector("button.cancelar").click(); } }
      if (prob.length === 0) { return fila(45, nombre, true, "Pregunta con el foco en Cancelar, limpia sólo al confirmar, reinicia los nombres y Deshacer trae la red anterior."); }
      return fila(45, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(45, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (d && d.open) { d.close(); } } catch (e0) { /* se sigue igual */ }
      try {
        if (conAlmacen) { if (guardado === null) { localStorage.removeItem(CLAVE); } else { localStorage.setItem(CLAVE, guardado); } }
      } catch (eB) { /* se sigue igual */ }
      try { if (d && d.open) { d.close(); } } catch (e0) { /* se sigue igual */ }
      try { history.replaceState(null, "", direccion); } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // Los manuales se alcanzan desde la aplicación.
  function crit46() {
    var nombre = "Las dos guías se abren desde la pestaña Ayuda y desde «Acerca de», en otra pestaña, y la Ayuda no contradice al simulador";
    var previo = modoActualDom();
    var d = document.querySelector("dialog.acerca");
    try {
      var prob = [];
      UI.setModo("topologia");
      document.getElementById("sim-tab-inf-ayuda").click();
      var ayuda = document.querySelector(".siminf .ayuda");
      if (!ayuda || !d) { return fila(46, nombre, false, "Falla: no está la Ayuda o «Acerca de»."); }
      [["Ayuda", ayuda], ["Acerca de", d]].forEach(function (lugar) {
        ["guia-rapida-alumno.html", "guia-docente.html", "guia-ia.html"].forEach(function (archivo) {
          var a = lugar[1].querySelector("a[href='https://fhleonardi.github.io/openredlab/docs/" + archivo + "']");
          if (!a) { prob.push("falta " + archivo + " en " + lugar[0]); }
          else if (a.target !== "_blank" || a.rel.indexOf("noopener") < 0 || !a.textContent.trim()) {
            prob.push("el enlace a " + archivo + " en " + lugar[0] + " no tiene nombre o reemplaza al simulador");
          }
        });
      });
      if (/Sin colisiones en el hub/.test(ayuda.textContent)) { prob.push("la Ayuda dice que no hay colisiones"); }
      if (!/en los ejercicios no[^.]*|fuera de los ejercicios/.test(ayuda.textContent)) {
        prob.push("la Ayuda promete la guía de configuración también en un ejercicio");
      }
      ["Animar", "Probar prefijo", "dominios", "cable caído"].forEach(function (palabra) {
        if (ayuda.textContent.indexOf(palabra) < 0) { prob.push("la Ayuda no dice nada de «" + palabra + "»"); }
      });
      if (ayuda.textContent.indexOf("Nueva red") < 0 || ayuda.textContent.indexOf("guía dice qué falta") < 0) {
        prob.push("la Ayuda no nombra «Nueva red» o la guía de configuración");
      }
      if (prob.length === 0) { return fila(46, nombre, true, "Las dos guías están en la Ayuda y en «Acerca de»."); }
      return fila(46, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(46, nombre, false, "Excepción: " + e.message);
    } finally {
      try { document.getElementById("sim-tab-inf-simulacion").click(); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // «Exportar imagen»: la red entera, sin la interfaz y con los colores del tema claro.
  function crit47() {
    var nombre = "«Exportar imagen» arma un SVG de toda la red, sin paneles ni selección, independiente del tema, y pregunta el formato";
    var previo = modoActualDom();
    var d = document.querySelector("dialog.imagen");
    var raiz = document.querySelector(".simraiz");
    var oscuroInicial = !!raiz && raiz.classList.contains("oscuro");
    var bTema = null;
    document.querySelectorAll(".simbarra button").forEach(function (b) { if (/^Tema /.test(b.textContent)) { bTema = b; } });
    function luz(color) {
      var c = document.createElement("canvas").getContext("2d");
      c.fillStyle = "#000"; c.fillStyle = color; c.fillRect(0, 0, 1, 1);
      var p = c.getImageData(0, 0, 1, 1).data;
      return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
    }
    try {
      var prob = [];
      UI.setModo("topologia");
      var topo = clonar(ejemploPorId("oficina-dns").topologia);
      UI.cargarTopologia(topo);
      var bImg = document.querySelector(".simtools button.exportarimagen");
      if (!bImg || !d || typeof UI.imagenSvg !== "function") { return fila(47, nombre, false, "Falla: no está el botón, la ventana o la función."); }
      UI.seleccionar(topo.dispositivos[0].id);
      if (bTema && !raiz.classList.contains("oscuro")) { bTema.click(); }
      var texto = UI.imagenSvg();
      if (bTema && !raiz.classList.contains("oscuro")) { prob.push("exportar cambió el tema de la pantalla"); }
      var doc = new DOMParser().parseFromString(texto || "", "image/svg+xml");
      var svg = doc.documentElement;
      if (!texto || svg.nodeName !== "svg" || doc.querySelector("parsererror")) { return fila(47, nombre, false, "Falla: no es un SVG válido."); }
      var ancho = Number(svg.getAttribute("width")), alto = Number(svg.getAttribute("height"));
      if (!(ancho > 100 && alto > 100) || svg.getAttribute("viewBox") !== "0 0 " + ancho + " " + alto) { prob.push("medidas inválidas"); }
      if (/var\(|tabindex|aria-|class=/.test(texto)) { prob.push("quedaron variables del tema o atributos de la interfaz"); }
      if (doc.querySelector("title")) { prob.push("quedaron los textos emergentes"); }
      if (luz(svg.querySelector("rect").getAttribute("fill")) < 0.8) { prob.push("con el tema oscuro, el fondo no es claro"); }
      if (svg.querySelector("text").textContent !== topo.nombre) { prob.push("no lleva el nombre de la red como título"); }
      topo.dispositivos.forEach(function (eq) {
        if (texto.indexOf(">" + eq.nombre + "<") < 0) { prob.push("falta " + eq.nombre); }
      });
      var enPantalla = document.querySelectorAll("svg.lienzo rect.seleccion").length;
      var halos = Array.prototype.filter.call(doc.querySelectorAll("rect"), function (r) { return r.getAttribute("width") === "68" && r.getAttribute("height") === "64"; }).length;
      if (!enPantalla || halos) { prob.push("la selección pasó a la imagen"); }
      // Cada equipo queda adentro de la imagen.
      var dibujo = svg.querySelector("g[transform]");
      var m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(dibujo.getAttribute("transform"));
      topo.dispositivos.forEach(function (eq) {
        var x = eq.x + Number(m[1]), y = eq.y + Number(m[2]);
        if (x < 0 || y < 0 || x > ancho || y > alto) { prob.push(eq.nombre + " queda afuera de la imagen"); }
      });
      // Lo que se está haciendo en pantalla no cambia la imagen: un cable elegido, la herramienta de
      // cable armada o el modo presentación con zoom.
      UI.seleccionar(null);
      var neutra = UI.imagenSvg();
      var cable = topo.enlaces[0].id;
      UI.seleccionarEnlace(cable);
      var bCable = null;
      document.querySelectorAll(".simpaleta button").forEach(function (b) { if (b.textContent === "Conectar con un cable") { bCable = b; } });
      if (bCable) { bCable.click(); }
      var bPres = null;
      document.querySelectorAll(".simbarra button").forEach(function (b) { if (/^Presentación/.test(b.textContent)) { bPres = b; } });
      if (bPres) { bPres.click(); }
      var menos = document.querySelector(".simtools button[data-h=menos]");
      menos.click(); menos.click(); menos.click();
      var conEstado = UI.imagenSvg();
      var grueso = document.querySelector("svg.lienzo g.enlace line[stroke-width='5'], svg.lienzo g.enlace path[stroke-width='5']");
      var enPres = raiz.classList.contains("presentacion");
      if (bPres && enPres) { bPres.click(); }
      if (bCable) { bCable.click(); }
      UI.seleccionar(null);
      if (conEstado !== neutra) { prob.push("la selección, la herramienta de cable o el modo presentación cambian la imagen"); }
      if (!grueso || !enPres) { prob.push("exportar no devolvió la pantalla como estaba"); }
      // Un nombre largo entra entero.
      var largo = clonar(topo);
      largo.nombre = "LABORATORIO DE REDES WAN CON MPLS Y DOS SITIOS REMOTOS";
      largo.dispositivos = largo.dispositivos.slice(0, 1); largo.enlaces = [];
      UI.cargarTopologia(largo);
      var docLargo = new DOMParser().parseFromString(UI.imagenSvg(), "image/svg+xml");
      var prueba = document.importNode(docLargo.documentElement, true);
      prueba.style.position = "absolute"; prueba.style.left = "-9999px";
      document.body.appendChild(prueba);
      var anchoTitulo = prueba.querySelector("text").getComputedTextLength();
      var anchoImagen = Number(prueba.getAttribute("width"));
      document.body.removeChild(prueba);
      if (anchoTitulo + 24 > anchoImagen) { prob.push("un nombre largo queda cortado"); }
      // El PNG no pasa el límite de tamaño de los celulares (unos 16 millones de píxeles).
      [[500, 400], [3000, 2000], [7000, 300], [9000, 9000]].forEach(function (m) {
        var e = UI.escalaPng(m[0], m[1]);
        if (!(e > 0) || m[0] * m[1] * e * e > 16000000 || Math.max(m[0], m[1]) * e > 8000) { prob.push("el PNG de " + m[0] + "×" + m[1] + " sale demasiado grande"); }
      });
      if (UI.escalaPng(500, 400) !== 2) { prob.push("una red chica no sale al doble"); }
      UI.cargarTopologia(topo);
      // La ventana: pregunta el formato y Cancelar no baja nada.
      bImg.click();
      if (!d.open || !d.querySelector("button[data-formato=png]") || !d.querySelector("button[data-formato=svg]")) { prob.push("no pregunta PNG o SVG"); }
      else if (document.activeElement !== d.querySelector("button[data-formato=png]")) { prob.push("el foco no arranca en PNG"); }
      if (d.open) { d.querySelector("button.cancelar").click(); }
      if (d.open) { prob.push("Cancelar no cierra la ventana"); }
      UI.cargarTopologia({ version: 1, nombre: "vacía", dispositivos: [], enlaces: [], escenario: null });
      bImg.click();
      if (d.open || UI.imagenSvg() !== null) { prob.push("con el lienzo vacío igual ofrece exportar"); }
      if (prob.length === 0) { return fila(47, nombre, true, "SVG de " + ancho + "×" + alto + " con los " + topo.dispositivos.length + " equipos, fondo claro con el tema oscuro, sin selección ni atributos de la interfaz."); }
      return fila(47, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(47, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (d && d.open) { d.close(); } } catch (e0) { /* se sigue igual */ }
      try { if (bTema && raiz.classList.contains("oscuro") !== oscuroInicial) { bTema.click(); } } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // Edición ágil: elegir varios, moverlos, copiar, pegar, duplicar, borrar, ordenar y la ventana de atajos.
  function crit48() {
    var nombre = "Se eligen varios equipos y se mueven, copian, pegan, duplican y borran juntos; «Ordenar» acomoda la red sin cambiar resultados; «?» muestra los atajos";
    var previo = modoActualDom();
    var atajos = document.querySelector("dialog.atajos");
    try {
      var prob = [];
      function equipos() { return UI.topologiaActual().dispositivos; }
      function tecla(key, extra) {
        var o = { key: key, bubbles: true, cancelable: true };
        Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
        document.dispatchEvent(new KeyboardEvent("keydown", o));
      }
      function nodo(id) { return document.querySelector("svg.lienzo g.nodo[data-id='" + id + "']"); }
      function halos() { return document.querySelectorAll("svg.lienzo rect.seleccion").length; }
      function panel() { return document.querySelector(".simprop").textContent; }
      function soltarFoco() { if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); } }
      UI.setModo("topologia");
      var topo = clonar(ejemploPorId("oficina-dns").topologia);
      UI.cargarTopologia(topo);
      var n0 = equipos().length;
      // Elegir dos con Shift+clic.
      nodo("pc1").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      nodo("pc2").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
      if (halos() !== 2 || panel().indexOf("2 equipos elegidos") < 0) { prob.push("Shift+clic no elige dos equipos"); }
      // Arrastrar uno mueve a los dos.
      var antes = equipos().filter(function (d) { return d.id === "pc1" || d.id === "pc2"; }).map(function (d) { return [d.x, d.y]; });
      var g = nodo("pc2"), r = g.getBoundingClientRect();
      var x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
      g.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: x0, clientY: y0 }));
      window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x0 + 60, clientY: y0 + 30 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: x0 + 60, clientY: y0 + 30 }));
      nodo("pc2").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      var despues = equipos().filter(function (d) { return d.id === "pc1" || d.id === "pc2"; }).map(function (d) { return [d.x, d.y]; });
      var dx = despues[0][0] - antes[0][0];
      if (!dx || despues[1][0] - antes[1][0] !== dx || halos() !== 2) { prob.push("arrastrar uno no mueve a los dos juntos, o se pierde la selección"); }
      // Copiar y pegar.
      soltarFoco();
      tecla("c", { ctrlKey: true });
      tecla("v", { ctrlKey: true });
      var pegados = equipos().slice(n0);
      if (equipos().length !== n0 + 2 || pegados.some(function (d) { return d.interfaces.some(function (f) { return f.ip; }); })) { prob.push("Ctrl+C y Ctrl+V no pegan dos copias sin IP"); }
      if (pegados.map(function (d) { return d.nombre; }).sort().join(",") !== "PC-3,PC-4") { prob.push("las copias no se llaman PC-3 y PC-4"); }
      if (halos() !== 2 || panel().indexOf("PC-3") < 0) { prob.push("lo pegado no queda elegido"); }
      if (!Escenarios.validarTopologia(UI.topologiaActual()).ok) { prob.push("después de pegar la red no es válida"); }
      // Duplicar, deshacer y borrar varios.
      tecla("d", { ctrlKey: true });
      if (equipos().length !== n0 + 4) { prob.push("Ctrl+D no duplica"); }
      tecla("z", { ctrlKey: true });
      if (equipos().length !== n0 + 2) { prob.push("Ctrl+Z no deshace el duplicado"); }
      if (halos() !== 0) { prob.push("después de deshacer quedan elegidos equipos que ya no están"); }
      nodo(pegados[0].id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      nodo(pegados[1].id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
      soltarFoco();
      tecla("Delete");
      if (equipos().length !== n0) { prob.push("Supr no borra los elegidos"); }
      // Todos.
      tecla("a", { ctrlKey: true });
      if (halos() !== n0) { prob.push("Ctrl+A no elige todos"); }
      // Arrastrar varios se deshace, y cae en la grilla de 10.
      var conGrilla = UI.topologiaActual();
      var pos0 = JSON.stringify(equipos().map(function (d) { return [d.x, d.y]; }));
      var g2 = nodo("pc1"), r2 = g2.getBoundingClientRect();
      var cx = r2.left + r2.width / 2, cy = r2.top + r2.height / 2;
      g2.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: cx, clientY: cy }));
      window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: cx + 37, clientY: cy + 23 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: cx + 37, clientY: cy + 23 }));
      nodo("pc1").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      if (equipos().some(function (d) { return d.x % 10 || d.y % 10; })) { prob.push("arrastrar no deja los equipos en la grilla"); }
      soltarFoco();
      tecla("z", { ctrlKey: true });
      if (JSON.stringify(equipos().map(function (d) { return [d.x, d.y]; })) !== pos0) { prob.push("Ctrl+Z no deshace el arrastre de varios"); }
      void conGrilla;
      // Elegir un cable suelta los equipos elegidos.
      UI.seleccionarEnlace(UI.topologiaActual().enlaces[0].id);
      if (halos() !== 0) { prob.push("al elegir un cable siguen elegidos los equipos"); }
      // Un recuadro soltado fuera del lienzo no se traga el clic siguiente sobre el fondo.
      var lienzo = document.querySelector("svg.lienzo"), rl = lienzo.getBoundingClientRect();
      UI.seleccionar("pc1");
      lienzo.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, clientX: rl.left + 5, clientY: rl.top + 60 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: rl.right + 50, clientY: rl.top + 60 }));
      // Un clic de verdad: apretar, soltar y el clic.
      lienzo.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: rl.left + 5, clientY: rl.top + 60 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: rl.left + 5, clientY: rl.top + 60 }));
      lienzo.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      if (halos() !== 0) { prob.push("después de un recuadro, el clic en el fondo no suelta la selección"); }
      // Con un solo equipo, «Duplicar» está en el panel.
      UI.seleccionar("srv-dns");
      var bDup = document.querySelector(".simprop button.duplicar");
      if (!bDup) { prob.push("el panel de un equipo no tiene «Duplicar»"); }
      else {
        bDup.click();
        if (equipos().length !== n0 + 1 || equipos()[n0].nombre !== "SRV-DNS-2") { prob.push("«Duplicar» no copia el equipo"); }
        var copiaDup = equipos()[n0];
        if (equipos().some(function (o) { return o.id !== copiaDup.id && Math.abs(o.x - copiaDup.x) < 120 && Math.abs(o.y - copiaDup.y) < 90; })) {
          prob.push("la copia quedó encima de otro equipo (" + copiaDup.nombre + " en " + copiaDup.x + "," + copiaDup.y + "; " +
            equipos().filter(function (o) { return o.id !== copiaDup.id && Math.abs(o.x - copiaDup.x) < 120 && Math.abs(o.y - copiaDup.y) < 90; }).map(function (o) { return o.nombre + " en " + o.x + "," + o.y; }).join(", ") + ")");
        }
        // Deshacer el duplicado no deja elegido un equipo que ya no está: Supr no hace nada y Ctrl+Y lo trae.
        soltarFoco();
        tecla("z", { ctrlKey: true });
        tecla("Delete");
        tecla("y", { ctrlKey: true });
        if (equipos().length !== n0 + 1) { prob.push("después de deshacer, Supr actuó sobre un equipo que ya no estaba"); }
      }
      // Ordenar: cambia posiciones, no resultados, y se deshace.
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      function resultados() {
        var est = Motor.crearEstado(UI.topologiaActual());
        return ["pc-movil", "pc-admin", "srv1"].map(function (o) {
          return ["10.45.7.122", "10.45.7.66", "10.45.7.10", "10.45.7.100"].map(function (ip) { var x = Motor.ping(est, o, ip); return x.exito ? "ok" : x.diagnostico.codigo; }).join(",");
        }).join(";");
      }
      var posiciones = JSON.stringify(equipos().map(function (d) { return [d.x, d.y]; }));
      var res0 = resultados();
      var bOrd = document.querySelector(".simtools button.ordenar");
      if (!bOrd) { prob.push("no está «Ordenar»"); }
      else {
        bOrd.click();
        if (JSON.stringify(equipos().map(function (d) { return [d.x, d.y]; })) === posiciones) { prob.push("«Ordenar» no movió nada"); }
        if (resultados() !== res0) { prob.push("«Ordenar» cambió el resultado de un ping"); }
        soltarFoco();
        tecla("z", { ctrlKey: true });
        if (JSON.stringify(equipos().map(function (d) { return [d.x, d.y]; })) !== posiciones) { prob.push("Ctrl+Z no deshace «Ordenar»"); }
      }
      // La ventana de atajos.
      soltarFoco();
      tecla("?", { shiftKey: true });
      if (!atajos || !atajos.open || atajos.textContent.indexOf("Ctrl+D") < 0) { prob.push("«?» no muestra los atajos"); }
      else {
        var cuenta = equipos().length;
        tecla("Delete");
        if (equipos().length !== cuenta) { prob.push("con los atajos a la vista, Supr borró"); }
        atajos.querySelector("button.cancelar").click();
        if (atajos.open) { prob.push("«Cerrar» no cierra los atajos"); }
      }
      if (prob.length === 0) { return fila(48, nombre, true, "Shift+clic, arrastre en grupo, Ctrl+C/V/D/A, Supr, «Duplicar», «Ordenar» (sin cambiar los pings) y «?» funcionan, y todo se deshace."); }
      return fila(48, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(48, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (atajos && atajos.open) { atajos.close(); } } catch (e0) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // Rótulos de puertos y redes IP en el lienzo.
  function crit49() {
    var nombre = "Los puertos se rotulan con su nombre sin encimarse y dicen a qué llevan en un solo cartel, y «Redes IP» muestra la red de cada segmento con sus avisos";
    var previo = modoActualDom();
    var selP = document.querySelector(".simtools select[aria-label='Rótulos de puertos']");
    var selD = document.querySelector(".simtools select[aria-label='Mostrar dominios']");
    var antesP = selP ? selP.value : "", antesD = selD ? selD.value : "";
    function elegir(sel, valor) { sel.value = valor; sel.dispatchEvent(new Event("change")); }
    function rotulos(id) {
      return Array.prototype.map.call(document.querySelectorAll("svg.lienzo g.rotulos" + (id ? "[data-id='" + id + "']" : "") + " text.rotpuerto"), function (t) { return t.textContent; });
    }
    function seTocan(a, b) { return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5; }
    // Dentro de cada equipo, ningún rótulo de puerto pisa a otro ni al rótulo del equipo. (Los de equipos
    // distintos pueden cruzarse: van por debajo y el fondo del rótulo del otro equipo los tapa.)
    function encimados() {
      var malos = [];
      document.querySelectorAll("svg.lienzo g.rotulos").forEach(function (g) {
        var etiquetas = Array.prototype.map.call(document.querySelectorAll("svg.lienzo g.nodo[data-id='" + g.getAttribute("data-id") + "'] g.etiqueta rect.fondoetq"),
          function (r) { return r.getBoundingClientRect(); });
        var textos = g.querySelectorAll("text.rotpuerto");
        // La caja de un texto incluye el interlineado (un 15 % del lado angosto): se descuenta, porque
        // dos rótulos vecinos van justo a esa distancia sin que se toquen las letras.
        var cajas = Array.prototype.map.call(textos, function (t) {
          var b = t.getBoundingClientRect(), m = Math.min(b.width, b.height) * 0.15;
          return { left: b.left + m, right: b.right - m, top: b.top + m, bottom: b.bottom - m };
        });
        for (var i = 0; i < cajas.length; i++) {
          for (var j = i + 1; j < cajas.length; j++) {
            if (seTocan(cajas[i], cajas[j])) { malos.push(g.getAttribute("data-id") + " (" + textos[i].textContent + " y " + textos[j].textContent + ")"); return; }
          }
          if (etiquetas.some(function (c) { return seTocan(cajas[i], c); })) { malos.push(g.getAttribute("data-id") + " (" + textos[i].textContent + " con un rótulo de equipo)"); return; }
        }
      });
      return malos;
    }
    function red(lista, clave) { return lista.filter(function (r) { return r.red + "/" + r.prefijo === clave; })[0]; }
    try {
      var prob = [];
      UI.setModo("topologia");
      if (!selP || !selD || typeof UI.redesIp !== "function") { return fila(49, nombre, false, "Falla: faltan los selectores o UI.redesIp."); }
      // Nombre.
      var dos = clonar(ejemploPorId("dos-subredes").topologia);
      UI.cargarTopologia(dos);
      UI.seleccionar(null);
      var antesTopo = JSON.stringify(UI.topologiaActual());
      if (Array.prototype.map.call(selP.options, function (o) { return o.value; }).join() !== ",nombre") { prob.push("el selector no ofrece sólo «sin rótulos» y «nombre»"); }
      elegir(selP, "nombre");
      if (JSON.stringify(UI.topologiaActual()) !== antesTopo) { prob.push("elegir rótulos cambió la topología"); }
      if (rotulos("sw1").join(",") !== "fa0/1,fa0/2,fa0/3,fa0/4,fa0/5,fa0/6,fa0/7,fa0/8,fib0") { prob.push("con «nombre», SW1 no muestra sus puertos: " + rotulos("sw1").join(",")); }
      var guardada = null;
      try { guardada = localStorage.getItem("simuladorRedes.rotulosPuertos"); } catch (e0) { guardada = "nombre"; }
      if (guardada !== "nombre") { prob.push("la elección no queda guardada"); }
      var conNombre = rotulos().join();
      UI.seleccionar("r1");
      if (rotulos().join() !== conNombre) { prob.push("elegir un equipo cambia los rótulos"); }
      // Con los rótulos apagados, elegir un equipo tampoco los muestra.
      UI.seleccionar(null);
      elegir(selP, "");
      if (rotulos().length) { prob.push("«sin rótulos» deja rótulos"); }
      UI.seleccionar("r1");
      if (rotulos().length) { prob.push("elegir un equipo muestra rótulos con «sin rótulos»"); }
      UI.seleccionar(null);
      // Al pasar sobre un puerto: un solo cartel, con el estado y a qué lleva.
      function puerto(id, k) { return document.querySelectorAll("svg.lienzo g.nodo[data-id='" + id + "'] rect.puerto")[k]; }
      function cartel(p) {
        p.dispatchEvent(new Event("pointerenter"));
        var n = document.querySelector(".tooltip"), visto = n.style.display === "block" ? n.textContent : "";
        p.dispatchEvent(new Event("pointerleave"));
        return visto;
      }
      var tipSw = cartel(puerto("sw1", 1));
      if (!/SW1 · fa0\/2/.test(tipSw) || !/ocupado/.test(tipSw) || !/conectado a PC-2, puerto eth0/.test(tipSw)) { prob.push("el cartel del fa0/2 de SW1 dice: " + tipSw); }
      if (!/libre/.test(cartel(puerto("sw1", 7)))) { prob.push("el cartel de un puerto libre no dice «libre»"); }
      if (!/ocupado, conectado a PC-2, puerto eth0/.test(puerto("sw1", 1).getAttribute("aria-label")) || !/de cobre, libre/.test(puerto("sw1", 7).getAttribute("aria-label"))) {
        prob.push("el puerto no se describe para el lector de pantalla");
      }
      if (document.querySelector("svg.lienzo rect.puerto title")) { prob.push("los puertos abren además el cartel del navegador"); }
      // Un AP con varios clientes.
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      var delAp = Array.prototype.map.call(document.querySelectorAll("svg.lienzo rect.puerto"), cartel).filter(function (x) { return /conectado a \d+ equipos:/.test(x); });
      if (!delAp.length) { prob.push("el cartel de un AP con varios clientes no los lista"); }
      // Pegado a la esquina de abajo a la derecha, el cartel queda entero dentro del lienzo.
      var globo = document.querySelector(".tooltip"), marco = globo.parentElement.getBoundingClientRect();
      var enEsquina = new Event("pointerenter");
      Object.defineProperties(enEsquina, { clientX: { value: marco.right - 2 }, clientY: { value: marco.bottom - 2 } });
      document.querySelector("svg.lienzo rect.puerto").dispatchEvent(enEsquina);
      var cajaGlobo = globo.getBoundingClientRect();
      if (cajaGlobo.right > marco.right + 0.5 || cajaGlobo.bottom > marco.bottom + 0.5) { prob.push("cerca del borde, el cartel se sale del lienzo"); }
      document.querySelector("svg.lienzo rect.puerto").dispatchEvent(new Event("pointerleave"));
      // La pestaña Interfaces dice también el puerto del otro lado.
      UI.cargarTopologia(clonar(dos));
      UI.seleccionar("pc2");
      var bIf = Array.prototype.filter.call(document.querySelectorAll(".simprop button"), function (b) { return b.textContent.trim() === "Interfaces"; })[0];
      if (bIf) { bIf.click(); }
      if (!/conectado a SW1, puerto fa0\/2/.test((document.querySelector(".simprop .filaif .datos") || { textContent: "" }).textContent)) { prob.push("Interfaces no dice a qué puerto va PC-2"); }
      UI.seleccionar(null);
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      elegir(selP, "nombre");
      var enc = encimados();
      if (enc.length) { prob.push("rótulos encimados en el ejemplo Complejo: " + enc.join(", ")); }
      // Muchos puertos: switch de 48, router de 8 y splitter 1:32.
      var grande = clonar(ejemploPorId("dos-subredes").topologia);
      Escenarios.cambiarModelo(grande, "sw1", "48-puertos");
      UI.cargarTopologia(grande);
      elegir(selP, "nombre");
      enc = encimados();
      if (rotulos("sw1").length !== 49) { prob.push("el switch de 48 no rotula sus 49 puertos"); }
      [["router-8", null], ["gpon", "1x32"]].forEach(function (par) {
        var t = clonar(ejemploPorId(par[0]).topologia);
        if (par[1]) { t.dispositivos.forEach(function (d) { if (d.tipo === "splitter") { Escenarios.cambiarModelo(t, d.id, par[1]); } }); }
        UI.cargarTopologia(t);
        enc = enc.concat(encimados().map(function (x) { return par[0] + ":" + x; }));
      });
      if (enc.length) { prob.push("rótulos encimados: " + enc.join(", ")); }
      // En presentación con poco zoom, elegir un equipo no mueve sus puertos.
      elegir(selP, "nombre");
      UI.cargarTopologia(clonar(dos));
      var bPres = null;
      document.querySelectorAll(".simbarra button").forEach(function (b) { if (/^Presentación/.test(b.textContent)) { bPres = b; } });
      if (bPres) { bPres.click(); }
      var menos = document.querySelector(".simtools button[data-h=menos]");
      for (var z = 0; z < 6; z++) { menos.click(); }
      function puertosDe(id) { return Array.prototype.map.call(document.querySelectorAll("svg.lienzo g.nodo[data-id='" + id + "'] rect.puerto"), function (r) { return r.getAttribute("x"); }).join(); }
      var quietos = puertosDe("sw1");
      UI.seleccionar("sw1");
      var elegidos = puertosDe("sw1"), conRotulo = rotulos("sw1").length, encimaPres = encimados();
      UI.seleccionar(null);
      if (bPres && document.querySelector(".simraiz.presentacion")) { bPres.click(); }
      document.querySelector(".simtools button[data-h=porc]").click();
      if (!bPres || quietos !== elegidos) { prob.push("en presentación, elegir un equipo le corre los puertos"); }
      if (!conRotulo || encimaPres.length) { prob.push("en presentación los rótulos faltan o se enciman: " + encimaPres.join(", ")); }
      // Redes IP: dos LAN y un router.
      UI.cargarTopologia(clonar(dos));
      elegir(selP, "");
      elegir(selD, "redes");
      var redes = UI.redesIp();
      var izq = red(redes, "192.168.1.0/25"), der = red(redes, "192.168.1.128/25");
      if (redes.length !== 2 || !izq || !der || izq.miembros.length !== 3 || der.miembros.length !== 3 || izq.aviso || der.aviso) {
        prob.push("dos LAN: se esperaban 2 redes de 3 miembros sin aviso, y dio " + JSON.stringify(redes.map(function (r) { return [r.red + "/" + r.prefijo, r.miembros.length, r.aviso]; })));
      }
      var ley = document.querySelector(".leyenda-redes");
      // En el celular la leyenda arranca plegada: se despliega para contar las filas.
      if (ley && ley.querySelector(".cab[aria-expanded=false]")) { ley.querySelector(".cab").click(); }
      var filas = ley ? ley.querySelectorAll("li") : [];
      var claveRed = ley && ley.querySelector("li .mono");
      if (!claveRed || !/mono/i.test(getComputedStyle(claveRed).fontFamily)) { prob.push("la red de la leyenda no va monoespaciada"); }
      if (!ley || ley.hidden || filas.length !== 2 || !/2 redes/.test(document.querySelector(".cuentadom").textContent)) { prob.push("la leyenda o la cuenta de redes no se ven"); }
      else {
        filas[1].dispatchEvent(new Event("pointerenter"));
        var op = Array.prototype.map.call(document.querySelectorAll("svg.lienzo line[stroke-width='14']"), function (l) { return l.getAttribute("opacity"); });
        if (op.indexOf("0.65") < 0 || op.indexOf("0.08") < 0) { prob.push("pasar por una fila de la leyenda no resalta sus cables"); }
        filas[1].dispatchEvent(new Event("pointerleave"));
        ley.querySelector(".cab").click();
        if (ley.querySelector("li")) { prob.push("la leyenda no se pliega"); }
        ley.querySelector(".cab").click();
        ley.querySelector("li").dispatchEvent(new Event("pointerenter"));
        var otra = clonar(dos);
        otra.dispositivos.forEach(function (d) { if (d.id === "pc4") { d.interfaces[0].ip = "192.168.1.151"; d.nombre = "PC-4b"; } });
        UI.cargarTopologia(otra);
        var pegado = Array.prototype.map.call(document.querySelectorAll("svg.lienzo line[stroke-width='14']"), function (l) { return l.getAttribute("opacity"); });
        if (pegado.some(function (o) { return o !== "0.35"; })) { prob.push("al rehacerse la leyenda queda el resaltado pegado"); }
      }
      // Máscara incorrecta (falla de laboratorio).
      var lab = clonar(dos);
      lab.escenario = { fallas: [{ tipo: "mascara-incorrecta", dispositivo: "pc2", interfaz: "eth0", prefijo: 30 }], objetivos: [] };
      UI.cargarTopologia(Escenarios.aplicarFallas(lab));
      var mal = red(UI.redesIp(), "192.168.1.20/30");
      if (!mal || mal.aviso !== "otra red en el mismo segmento" || mal.miembros[0].dispositivo !== "pc2") { prob.push("la máscara incorrecta de PC-2 no se marca como otra red en el mismo segmento"); }
      if (red(UI.redesIp(), "192.168.1.0/25").aviso) { prob.push("con la máscara incorrecta, la red mayoritaria también quedó marcada"); }
      function trazo(id, k) { return getComputedStyle(document.querySelectorAll("svg.lienzo g.nodo[data-id='" + id + "'] rect.puerto")[k || 0]).stroke; }
      function comoCss(color) { var n = document.createElement("span"); n.style.color = color; return n.style.color; }
      if (mal && trazo("pc2") !== comoCss(mal.color)) { prob.push("el puerto de PC-2 no toma el color de su red (" + trazo("pc2") + ")"); }
      // 2: el aviso es de la interfaz que no encaja, no de toda su red.
      var ajena = clonar(dos);
      ajena.dispositivos.forEach(function (d) { if (d.id === "pc4") { d.interfaces[0].ip = "192.168.1.50"; d.interfaces[0].prefijo = 25; } });
      UI.cargarTopologia(ajena);
      var compartida = red(UI.redesIp(), "192.168.1.0/25");
      var marcados = compartida ? compartida.miembros.filter(function (m) { return m.avisos && m.avisos.length; }).map(function (m) { return m.dispositivo; }) : [];
      if (marcados.join() !== "pc4") { prob.push("con una IP de la otra LAN en PC-4, se marcan: " + (marcados.join() || "ninguno")); }
      if (trazo("pc1") === comoCss(compartida.color)) { prob.push("PC-1, bien configurada, queda marcada"); }
      var textoLey = document.querySelector(".leyenda-redes").textContent;
      if (textoLey.indexOf("otra red en el mismo segmento (PC-4)") < 0) { prob.push("la leyenda no dice a quién le toca el aviso"); }
      // 4: sin prefijo no hay red.
      var sinPref = clonar(dos);
      sinPref.dispositivos.forEach(function (d) { if (d.id === "pc1") { d.interfaces[0].prefijo = null; } if (d.id === "pc2") { d.interfaces[0].prefijo = ""; } });
      UI.cargarTopologia(sinPref);
      if (red(UI.redesIp(), "0.0.0.0/0")) { prob.push("una interfaz sin prefijo figura como 0.0.0.0/0"); }
      // 7: una 169.254 cargada a mano no es un pedido DHCP sin respuesta.
      var aMano = clonar(dos);
      aMano.dispositivos.forEach(function (d) { if (d.id === "pc4") { d.interfaces[0].ip = "169.254.1.1"; d.interfaces[0].prefijo = 16; d.interfaces[0].modo = "estatico"; } });
      UI.cargarTopologia(aMano);
      var fija = red(UI.redesIp(), "169.254.0.0/16");
      if (!fija || /DHCP/.test(fija.aviso || "") || !/autoconfiguración/.test(fija.aviso || "")) { prob.push("una 169.254 cargada a mano dice: " + (fija && fija.aviso)); }
      // La misma red en dos segmentos, y una IP APIPA.
      var rep = clonar(dos);
      rep.dispositivos.forEach(function (d) {
        if (d.id === "pc3") { d.interfaces[0].ip = "192.168.1.30"; d.gateway = "192.168.1.2"; }
        if (d.id === "pc4") { d.interfaces[0].ip = "169.254.3.4"; d.interfaces[0].prefijo = 16; d.interfaces[0].modo = "dhcp"; d.gateway = null; }
        if (d.id === "r1") { d.interfaces[1].ip = "192.168.1.2"; }
      });
      UI.cargarTopologia(rep);
      var repetida = red(UI.redesIp(), "192.168.1.0/25"), apipa = red(UI.redesIp(), "169.254.0.0/16");
      if (!repetida || repetida.aviso !== "la misma red en dos segmentos" || repetida.dominios.length !== 2) { prob.push("la red repetida en dos segmentos no se marca"); }
      if (!apipa || apipa.aviso !== "APIPA: no obtuvo IP por DHCP") { prob.push("la IP APIPA no se marca"); }
      // Bridge: los puertos del bridge cuentan como un solo miembro con la IP del bridge.
      UI.cargarTopologia(clonar(ejemploPorId("mikrotik").topologia));
      var conBridge = red(UI.redesIp(), "192.168.88.0/24");
      var delBridge = conBridge ? conBridge.miembros.filter(function (m) { return m.interfaz === "bridge"; }) : [];
      if (delBridge.length !== 1) { prob.push("el bridge del MikroTik no figura una vez como «bridge»"); }
      // Los ejemplos sanos no dan avisos.
      var conAviso = [];
      Escenarios.EJEMPLOS.forEach(function (ej) {
        if (/roto|desafio/.test(ej.id)) { return; }
        UI.cargarTopologia(clonar(ej.topologia));
        UI.redesIp().forEach(function (r) { if (r.aviso) { conAviso.push(ej.id + " (" + r.red + "/" + r.prefijo + ": " + r.aviso + ")"); } });
      });
      if (conAviso.length) { prob.push("ejemplos sanos con avisos: " + conAviso.join("; ")); }
      // La imagen exportada.
      UI.cargarTopologia(clonar(dos));
      elegir(selP, "nombre");
      var svg = UI.imagenSvg() || "";
      if (svg.indexOf(">fa0/2<") < 0 || svg.indexOf(">Redes IP<") < 0 || svg.indexOf(">192.168.1.128/25<") < 0) { prob.push("la imagen no lleva los rótulos o la leyenda"); }
      var docImg = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
      var anchoImg = Number(docImg.getAttribute("width"));
      var trLey = /translate\(([-\d.]+) /.exec((Array.prototype.filter.call(docImg.children, function (n) { return n.nodeName === "g"; })[1] || { getAttribute: function () { return ""; } }).getAttribute("transform") || "");
      if (!trLey || Number(trLey[1]) >= anchoImg) { prob.push("la leyenda queda afuera de la imagen"); }
      elegir(selP, ""); elegir(selD, "");
      UI.seleccionar("r1");
      if ((UI.imagenSvg() || "").indexOf(">g0/0<") >= 0) { prob.push("con «sin rótulos», la imagen lleva rótulos de puertos"); }
      UI.seleccionar(null);
      if (prob.length === 0) { return fila(49, nombre, true, "Rótulos con el nombre sin encimarse en switch de 48, router de 8 y splitter 1:32; un solo cartel por puerto, con su vecino; redes IP con avisos de máscara, red repetida, APIPA y bridge; leyenda e imagen."); }
      return fila(49, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(49, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (selP) { elegir(selP, antesP); } if (selD) { elegir(selD, antesD); } } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // El tema oscuro cambia los colores de los iconos sólo en pantalla.
  function crit50() {
    var nombre = "En el tema oscuro cada tipo de equipo tiene su propio color; en el claro y en la imagen exportada se ven los colores claros";
    var previo = modoActualDom();
    var raiz = document.querySelector(".simraiz");
    var oscuroInicial = !!raiz && raiz.classList.contains("oscuro");
    var bTema = null;
    document.querySelectorAll(".simbarra button").forEach(function (b) { if (/^Tema /.test(b.textContent)) { bTema = b; } });
    function iconos() {
      return Array.prototype.map.call(document.querySelectorAll(".simpaleta svg g.ico"), function (g) {
        var trazo = g.querySelector(".ico-trazo, .ico-texto");
        var propiedad = trazo.getAttribute("class") === "ico-texto" ? "fill" : "stroke";
        var prueba = document.createElement("i");
        prueba.style.color = trazo.getAttribute(propiedad);
        document.body.appendChild(prueba);
        var claro = getComputedStyle(prueba).color;
        document.body.removeChild(prueba);
        return { tipo: g.getAttribute("class"), visto: getComputedStyle(trazo)[propiedad], claro: claro };
      });
    }
    try {
      var prob = [];
      UI.setModo("topologia");
      var topo = clonar(ejemploPorId("oficina-dns").topologia);
      UI.cargarTopologia(topo);
      if (!bTema) { return fila(50, nombre, false, "Falla: no está el botón del tema."); }
      if (!raiz.classList.contains("oscuro")) { bTema.click(); }
      var oscuros = iconos();
      if (oscuros.length < 10) { return fila(50, nombre, false, "Falla: la paleta no tiene sus iconos (" + oscuros.length + ")."); }
      var colores = {};
      oscuros.forEach(function (x) {
        if (x.visto === x.claro) { prob.push(x.tipo + " no cambia de color en oscuro"); }
        if (colores[x.visto]) { prob.push(x.tipo + " repite el color de " + colores[x.visto]); }
        colores[x.visto] = x.tipo;
      });
      var imagen = UI.imagenSvg() || "";
      var router = oscuros.filter(function (x) { return /ico-router/.test(x.tipo); })[0];
      if (!router || imagen.indexOf(router.claro) < 0 || imagen.indexOf(router.visto) >= 0) { prob.push("la imagen exportada no usa los colores claros"); }
      // El recuadro tapa los cables que pasan por detrás.
      document.querySelectorAll("svg.lienzo g.ico rect.ico-caja").forEach(function (r) {
        var s = getComputedStyle(r), canales = s.fill.match(/[\d.]+/g) || [];
        var alfa = s.fill.indexOf("rgba") === 0 || s.fill.indexOf("/") >= 0 ? Number(canales[canales.length - 1]) : 1;
        if (s.fill === "none" || Number(s.fillOpacity) < 1 || alfa < 1) { prob.push("un recuadro de icono deja ver los cables"); }
      });
      if (getComputedStyle(document.querySelector(".simlienzo")).backgroundColor !== "rgba(0, 0, 0, 0)") { prob.push("el lienzo tapa el resplandor de fondo"); }
      // La grilla acompaña al zoom.
      var lienzo = document.querySelector("svg.lienzo");
      var antes = getComputedStyle(lienzo).backgroundSize;
      document.querySelector(".simtools button[data-h=mas]").click();
      if (getComputedStyle(lienzo).backgroundSize === antes) { prob.push("la grilla no acompaña al zoom"); }
      // Con la franja inferior colapsada, las pestañas entran enteras.
      var inf = document.querySelector(".siminf");
      function botonFranja(texto) { return Array.prototype.filter.call(inf.querySelectorAll("button"), function (b) { return b.textContent === texto; })[0]; }
      var colapsar = botonFranja("Colapsar");
      if (colapsar && inf.offsetHeight) {
        colapsar.click();
        var caja = inf.getBoundingClientRect(), borde = parseFloat(getComputedStyle(inf).borderBottomWidth);
        var cortadas = Array.prototype.filter.call(inf.querySelectorAll(".tabs button"), function (b) { return b.getBoundingClientRect().bottom > caja.bottom - borde + 0.5; });
        if (cortadas.length) { prob.push("colapsada, la franja inferior corta las pestañas"); }
        var expandir = botonFranja("Expandir");
        if (expandir) { expandir.click(); }
      }
      bTema.click();
      iconos().forEach(function (x) { if (x.visto !== x.claro) { prob.push(x.tipo + " no usa su color claro en el tema claro"); } });
      if (prob.length === 0) { return fila(50, nombre, true, oscuros.length + " tipos con color propio en oscuro; claros en el tema claro y en la imagen."); }
      return fila(50, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(50, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (bTema && raiz.classList.contains("oscuro") !== oscuroInicial) { bTema.click(); } } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // El paquete de una prueba: estela, rótulo, leyenda sobre el lienzo y destello donde falla.
  function crit51() {
    var nombre = "El paquete de una prueba lleva estela y rótulo, la leyenda de colores se ve sobre el lienzo, la falla se marca con un destello y «Animar» lo desactiva";
    var previo = modoActualDom();
    var a = null, estabaMarcada = null;
    // La animación no depende de la preferencia del sistema: se prueba pidiendo reducir el movimiento.
    var mediaOriginal = window.matchMedia;
    var CLAVE = "simuladorRedes.animacion", guardada = null, conAlmacen = true;
    try { guardada = localStorage.getItem(CLAVE); } catch (eA) { conAlmacen = false; }
    function casilla() { return document.querySelector(".siminf input[data-foco='animar']"); }
    function marcar(valor) { var c = casilla(); if (c && c.checked !== valor) { c.click(); } }
    try {
      window.matchMedia = function (consulta) {
        return /prefers-reduced-motion/.test(consulta) ? { matches: true, addEventListener: function () {} } : mediaOriginal.call(window, consulta);
      };
      var prob = [];
      UI.setModo("topologia");
      var topo = clonar(ejemploPorId("oficina-dns").topologia);
      UI.cargarTopologia(topo);
      if (typeof UI.animadorPaquetes !== "function") { return fila(51, nombre, false, "Falla: no está el animador."); }
      a = UI.animadorPaquetes();
      a.detener();
      function q(s) { return document.querySelector("svg.lienzo " + s); }
      function todos(s) { return document.querySelectorAll("svg.lienzo " + s).length; }
      var leyenda = document.querySelector(".leyenda-anim");
      function seVe() { return !!leyenda && !leyenda.hidden; }
      if (todos(".paquete-anim, .estela-anim, .rotulo-anim, .destello-falla") || seVe()) { prob.push("hay animación sin haber lanzado una prueba"); }
      document.getElementById("sim-tab-inf-simulacion").click();
      if (!casilla()) { return fila(51, nombre, false, "Falla: no está la casilla «Animar»."); }
      estabaMarcada = casilla().checked;
      if (guardada === null && !estabaMarcada) { prob.push("sin haber elegido nada, «Animar» arranca desmarcada"); }
      marcar(true);
      var res = Motor.ping(Motor.crearEstado(topo), "pc1", "192.168.10.53");
      if (!a.animar(res.tramas)) { return fila(51, nombre, false, "Falla: el ping no se anima."); }
      a.dibujarEn(0, 0.6);
      var rotulo = q(".rotulo-anim text");
      if (!rotulo || rotulo.textContent !== "echo request") { prob.push("el rótulo del primer paquete es «" + (rotulo ? rotulo.textContent : "ninguno") + "»"); }
      var estela = q("line.estela-anim");
      if (!estela || (estela.getAttribute("x1") === estela.getAttribute("x2") && estela.getAttribute("y1") === estela.getAttribute("y2"))) { prob.push("el paquete en movimiento no tiene estela"); }
      if (!seVe() || !/pedido/.test(leyenda.textContent) || !/respuesta/.test(leyenda.textContent)) { prob.push("la leyenda del lienzo no muestra pedido y respuesta"); }
      a.terminar();
      if (todos(".estela-anim, .rotulo-anim") || seVe()) { prob.push("al terminar quedan la estela, el rótulo o la leyenda"); }
      if (todos(".destello-falla")) { prob.push("un ping que llega tiene destello de falla"); }
      var tcp = Motor.conectar(Motor.crearEstado(topo), "pc1", "192.168.10.53", "tcp", 22);
      a.animar(tcp.tramas, { falla: true });
      a.dibujarEn(0, 0.5);
      if (!q(".rotulo-anim text") || q(".rotulo-anim text").textContent !== "SYN") { prob.push("una conexión TCP no rotula el SYN"); }
      a.terminar();
      if (!todos(".destello-falla")) { prob.push("la falla no se marca con un destello"); }
      a.detener();
      if (todos(".paquete-anim, .estela-anim, .rotulo-anim") || seVe()) { prob.push("al detener quedan restos"); }
      var imagen = UI.imagenSvg() || "";
      if (/estela|destello/.test(imagen)) { prob.push("la animación pasa a la imagen exportada"); }
      // Desactivada: la elección se guarda y queda sólo el punto final.
      marcar(false);
      if (conAlmacen && localStorage.getItem(CLAVE) !== "no") { prob.push("desactivar la animación no queda guardado"); }
      a.animar(tcp.tramas, { falla: true });
      if (todos(".estela-anim, .rotulo-anim, .destello-falla") || seVe()) { prob.push("con «Animar» desmarcada igual se anima"); }
      if (!todos(".paquete-anim")) { prob.push("con «Animar» desmarcada no queda el punto final"); }
      marcar(true);
      if (conAlmacen && localStorage.getItem(CLAVE) !== "si") { prob.push("volver a activarla no queda guardado"); }
      a.animar(res.tramas);
      a.dibujarEn(0, 0.5);
      if (!q("line.estela-anim")) { prob.push("al volver a marcar «Animar» no se anima"); }
      // Desactivarla a mitad de una prueba deja el cuadro final, con su ✗, y las tramas se siguen pudiendo elegir.
      a.animar(tcp.tramas, { falla: true });
      a.dibujarEn(0, 0.5);
      marcar(false);
      function hayCruz() { return Array.prototype.some.call(document.querySelectorAll("svg.lienzo text"), function (t) { return t.textContent === "\u2717"; }); }
      if (!todos(".paquete-anim") || !hayCruz()) { prob.push("al desmarcar durante una prueba fallida se borran el punto y la ✗"); }
      if (todos(".estela-anim, .rotulo-anim, .destello-falla") || seVe()) { prob.push("al desmarcar durante una prueba sigue la animación"); }
      a.irATrama(0);
      if (!todos(".paquete-anim")) { prob.push("desmarcada, elegir una trama no la muestra"); }
      marcar(true);
      // Una respuesta DNS no se rotula como consulta, aunque el nombre diga «consulta».
      var dns = Motor.consultarDns(Motor.crearEstado(topo), "pc1", "consultas.oficina.local", "A");
      var vuelta = -1;
      dns.tramas.forEach(function (t, i) { if (t.sentido === "vuelta" && vuelta < 0) { vuelta = i; } });
      var conRegistro = clonar(topo);
      conRegistro.dispositivos.filter(function (d) { return d.id === "srv-dns"; })[0].servicios.dns.registros.push({ nombre: "consultas.oficina.local", tipo: "A", valor: "192.168.10.10" });
      UI.cargarTopologia(conRegistro);
      var resuelta = Motor.consultarDns(Motor.crearEstado(conRegistro), "pc1", "consultas.oficina.local", "A");
      a.animar(resuelta.tramas);
      var posicion = a.timeline.length - 1;
      a.dibujarEn(posicion, 0.5);
      var etiqueta = q(".rotulo-anim text");
      if (!etiqueta || etiqueta.textContent !== "DNS respuesta") { prob.push("la respuesta DNS se rotula «" + (etiqueta ? etiqueta.textContent : "ninguno") + "»"); }
      // Lo que se dibuja encima no tapa los clics.
      a.dibujarEn(posicion, 0.5);
      [".paquete-anim", ".estela-anim", ".rotulo-anim rect"].forEach(function (s) {
        var n = q(s);
        if (n && getComputedStyle(n).pointerEvents !== "none") { prob.push(s + " tapa los clics"); }
      });
      marcar(estabaMarcada);
      if (prob.length === 0) { return fila(51, nombre, true, "Rótulos «echo request» y «SYN», estela, leyenda y destello, también si el sistema pide reducir movimiento; «Animar» lo desactiva y se recuerda."); }
      return fila(51, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(51, nombre, false, "Excepción: " + e.message);
    } finally {
      window.matchMedia = mediaOriginal;
      try { if (estabaMarcada !== null) { marcar(estabaMarcada); } } catch (e4) { /* se sigue igual */ }
      try { if (a) { a.detener(); } } catch (e0) { /* se sigue igual */ }
      try {
        if (conAlmacen) { if (guardada === null) { localStorage.removeItem(CLAVE); } else { localStorage.setItem(CLAVE, guardada); } }
      } catch (e3) { /* sin almacenamiento */ }
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  // Contadores de dominios sobre el lienzo y el prefijo de prueba de la calculadora.
  function crit52() {
    var nombre = "El lienzo cuenta siempre los dominios de colisión y de broadcast, y la calculadora deja probar otro prefijo sin cambiar el equipo";
    var previo = modoActualDom();
    var CLAVE = "simuladorRedes.contadores", guardada = null, conAlmacen = true, plegadaAntes = null;
    try { guardada = localStorage.getItem(CLAVE); } catch (eA) { conAlmacen = false; }
    var selD = document.querySelector(".simtools select[aria-label='Mostrar dominios']");
    function caja() { return document.querySelector(".contadores"); }
    function plegar() { return caja() && caja().querySelector("button.plegar"); }
    function cuenta(tipo) { var b = caja() && caja().querySelector("button[data-dom=" + tipo + "] b"); return b && b.offsetParent ? Number(b.textContent) : null; }
    try {
      var prob = [];
      UI.setModo("topologia");
      var topo = clonar(ejemploPorId("oficina-dns").topologia);
      UI.cargarTopologia(topo);
      if (!caja() || !selD) { return fila(52, nombre, false, "Falla: no están los contadores de dominios."); }
      plegadaAntes = plegar().getAttribute("aria-expanded") !== "true";
      if (plegadaAntes) { plegar().click(); }
      function esperado(t) { var d = Motor.dominios(Motor.crearEstado(t)); return [d.colision.length, d.broadcast.length]; }
      var conSwitch = [cuenta("colision"), cuenta("broadcast")];
      if (conSwitch.join() !== esperado(topo).join()) { prob.push("cuentan " + conSwitch.join("/") + " y son " + esperado(topo).join("/")); }
      // Con VLAN, los dominios de broadcast son uno por VLAN (un troncal está en varios) y el contador los cuenta igual.
      var oficinaVlan = clonar(ejemploPorId("oficina-vlan").topologia);
      UI.cargarTopologia(oficinaVlan);
      var conVlan = [cuenta("colision"), cuenta("broadcast")];
      if (conVlan.join() !== esperado(oficinaVlan).join() || conVlan[1] !== 4) { prob.push("con VLAN cuentan " + conVlan.join("/") + " y son " + esperado(oficinaVlan).join("/") + " (4 de broadcast)"); }
      var conHub = clonar(topo);
      conHub.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0].modelo = "hub";
      conHub.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0].interfaces = conHub.dispositivos.filter(function (d) { return d.tipo === "switch-l2"; })[0].interfaces.filter(function (f) { return f.medio !== "fibra"; });
      UI.cargarTopologia(conHub);
      if ([cuenta("colision"), cuenta("broadcast")].join() !== esperado(conHub).join() || cuenta("colision") === conSwitch[0]) { prob.push("no se actualizan al cambiar el switch por un hub"); }
      // Un clic pinta esos dominios y otro los quita.
      var bCol = caja().querySelector("button[data-dom=colision]");
      bCol.click();
      if (selD.value !== "colision" || bCol.getAttribute("aria-pressed") !== "true") { prob.push("el contador no pinta sus dominios"); }
      bCol.click();
      if (selD.value !== "" || bCol.getAttribute("aria-pressed") !== "false") { prob.push("un segundo clic no los quita"); }
      // Se pueden ocultar (para preguntar antes de mostrar), y queda guardado.
      plegar().click();
      if (cuenta("colision") !== null || plegar().getAttribute("aria-expanded") !== "false") { prob.push("no se ocultan"); }
      if (conAlmacen && localStorage.getItem(CLAVE) !== "no") { prob.push("ocultarlos no queda guardado"); }
      plegar().click();
      if (cuenta("colision") === null) { prob.push("no vuelven a mostrarse"); }
      UI.cargarTopologia({ version: 1, nombre: "vacía", dispositivos: [], enlaces: [], escenario: null });
      if (caja().offsetParent) { prob.push("se ven con el lienzo vacío"); }

      // La etiqueta «Velocidad» no se separa de su lista.
      var velocidad = Array.prototype.filter.call(document.querySelectorAll(".siminf label"), function (l) { return l.textContent === "Velocidad"; })[0];
      if (velocidad) {
        var suLista = document.getElementById(velocidad.htmlFor);
        if (!suLista || velocidad.parentNode !== suLista.parentNode || !/velocidad/.test(velocidad.parentNode.className)) { prob.push("la etiqueta Velocidad puede separarse de su lista"); }
      }
      // El prefijo de prueba.
      UI.cargarTopologia(topo);
      document.getElementById("sim-tab-inf-calculo").click();
      UI.seleccionar("pc1");
      var calc = document.querySelector(".calc");
      var rango = calc && calc.querySelector("input[type=range]");
      if (!rango) { prob.push("la calculadora no tiene el deslizador"); }
      else {
        function mover(v) { rango.value = String(v); rango.dispatchEvent(new Event("input", { bubbles: true })); }
        function prefijoDelEquipo() { return UI.topologiaActual().dispositivos.filter(function (d) { return d.id === "pc1"; })[0].interfaces[0].prefijo; }
        if (rango.value !== "24") { prob.push("el deslizador no arranca en el prefijo del equipo"); }
        var tarjetas = calc.querySelectorAll(".tarjetas section");
        if (window.innerWidth >= 1200 && tarjetas.length === 3 && Math.abs(tarjetas[2].getBoundingClientRect().top - tarjetas[0].getBoundingClientRect().top) > 1) {
          prob.push("el deslizador angosta las tarjetas y la tercera baja de renglón");
        }
        rango.focus();
        var lugar = rango.getBoundingClientRect();
        mover(26);
        var despues = rango.getBoundingClientRect();
        if (Math.abs(despues.left - lugar.left) > 0.5 || Math.abs(despues.top - lugar.top) > 0.5 || Math.abs(despues.width - lugar.width) > 0.5) {
          prob.push("el deslizador se corre al moverlo, bajo el puntero");
        }
        var texto = calc.textContent;
        if (texto.indexOf("255.255.255.192") < 0 || texto.indexOf("/26") < 0) { prob.push("probar /26 no cambia el cálculo"); }
        if (document.activeElement !== rango || calc.querySelector("input[type=range]") !== rango) { prob.push("el deslizador pierde el foco al moverlo"); }
        if (calc.querySelectorAll(".bits .binario .red, .bits .red").length === 0) { prob.push("no se pintan los bits de red"); }
        var rojos = calc.querySelector(".bits").querySelectorAll("span.red").length;
        if (rojos !== 52) { prob.push("con /26 hay " + rojos + " bits de red pintados entre IP y máscara, y son 52"); }
        if (prefijoDelEquipo() !== 24) { prob.push("probar un prefijo cambió el equipo"); }
        if (!/probando/i.test(texto)) { prob.push("no avisa que es una prueba"); }
        var volver = calc.querySelector("button.volver");
        if (!volver || volver.hidden) { prob.push("no hay cómo volver al prefijo del equipo"); }
        else { volver.click(); }
        if (rango.value !== "24" || calc.textContent.indexOf("255.255.255.0") < 0 || (volver && !volver.hidden)) { prob.push("volver no restaura el prefijo"); }
        mover(28);
        UI.seleccionar("pc2");
        if (rango.value !== "24" || /probando/i.test(calc.textContent)) { prob.push("la prueba pasa a otro equipo"); }
        if (!rango.getAttribute("aria-label")) { prob.push("el deslizador no tiene nombre"); }
        // La prueba no sobrevive a abrir la red otra vez ni a soltar y volver a elegir el equipo.
        UI.seleccionar("pc1"); mover(26);
        UI.cargarTopologia(clonar(ejemploPorId("oficina-dns").topologia)); UI.seleccionar("pc1");
        if (rango.isConnected === false) { rango = calc.querySelector("input[type=range]"); }
        rango = document.querySelector(".calc input[type=range]");
        if (rango.value !== "24") { prob.push("la prueba sigue después de abrir la red otra vez"); }
        mover(26); UI.seleccionar(null); UI.seleccionar("pc1");
        rango = document.querySelector(".calc input[type=range]");
        if (rango.value !== "24") { prob.push("la prueba sigue después de soltar el equipo"); }
        // La regla marca el corte en la misma columna que los bits.
        [0, 8, 26, 31].forEach(function (v) {
          mover(v);
          var cortes = document.querySelectorAll(".calc .bits .corte");
          var lugares = Array.prototype.map.call(cortes, function (n) { return Math.round(n.getBoundingClientRect().left); });
          if (lugares.length !== 3 || Math.max.apply(null, lugares) - Math.min.apply(null, lugares) > 1) { prob.push("con /" + v + " la regla no marca el corte donde los bits (" + lugares.join(",") + ")"); }
        });
      }
      if (prob.length === 0) { return fila(52, nombre, true, "Contadores " + conSwitch.join("/") + " con switch, actualizados con hub; /26 de prueba sin tocar el equipo."); }
      return fila(52, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(52, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (plegadaAntes && plegar() && plegar().getAttribute("aria-expanded") === "true") { plegar().click(); } } catch (e0) { /* se sigue igual */ }
      try {
        if (conAlmacen) { if (guardada === null) { localStorage.removeItem(CLAVE); } else { localStorage.setItem(CLAVE, guardada); } }
      } catch (e1) { /* sin almacenamiento */ }
      try { document.getElementById("sim-tab-inf-simulacion").click(); } catch (e2) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e3) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e4) { /* se sigue igual */ }
    }
  }

  // El enunciado de la red: se lee en el panel derecho, se escribe en modo Docente y no ejecuta HTML.
  function crit53() {
    var nombre = "El enunciado se lee en el panel derecho al abrir la red, se vuelve a él con un botón y se escribe en la pestaña Laboratorio, sin interpretar HTML";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    var CLAVE = "simuladorRedes.topologia", guardado = null, conAlmacen = true, seccion = null;
    try { guardado = localStorage.getItem(CLAVE); } catch (eA) { conAlmacen = false; }
    try {
      var prob = [];
      UI.setModo("topologia");
      var t = clonar(ejemploPorId("basica").topologia);
      t.enunciado = "Situación: <img src=x onerror=alert(1)>\nQué hacer:\n1. Uno\n2. Dos\nFin";
      UI.seleccionar(null); UI.cargarTopologia(t);
      var caja = document.querySelector(".simprop .simenunciado");
      if (!caja) { return fila(53, nombre, false, "Falla: no se ve el enunciado al abrir la red."); }
      if (caja.querySelector("img") || caja.textContent.indexOf("<img") < 0) { prob.push("interpreta el HTML del archivo"); }
      if (caja.querySelectorAll("ol li").length !== 2) { prob.push("no arma la lista numerada"); }
      UI.seleccionar(t.dispositivos[0].id);
      if (document.querySelector(".simprop .simenunciado")) { prob.push("con un equipo elegido sigue el enunciado"); }
      var volver = document.querySelector(".simprop .verenunciado");
      if (!volver) { prob.push("no está «Ver el enunciado»"); }
      else {
        volver.click();
        if (!document.querySelector(".simprop .simenunciado")) { prob.push("el botón no vuelve al enunciado"); }
      }
      // Volver al enunciado también deja el modo de mover una punta de cable.
      UI.seleccionarEnlace(t.enlaces[0].id);
      var asa = document.querySelector("svg.lienzo .asa");
      if (asa) { asa.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }
      var atenuado = function () { return !!document.querySelector("svg.lienzo g[opacity='0.35']"); };
      if (!atenuado()) { prob.push("no se pudo probar el movimiento de un cable"); }
      volver = document.querySelector(".simprop .verenunciado");
      if (volver) { volver.click(); }
      if (atenuado()) { prob.push("volver al enunciado deja un cable a medio mover"); }
      UI.setModo("docente");
      document.getElementById("sim-tab-inf-laboratorio").click();
      var activa = document.querySelector(".siminf .modosim button[aria-pressed='true']");
      seccion = activa ? activa.getAttribute("data-foco") : null;
      var bSec = document.querySelector(".siminf [data-foco='lab-enunciado']");
      if (bSec) { bSec.click(); }
      var area = document.querySelector(".siminf textarea[data-foco='enunciado']");
      if (!area) { prob.push("no se puede escribir en la pestaña Laboratorio"); }
      else {
        area.value = "Texto nuevo";
        area.dispatchEvent(new Event("change", { bubbles: true }));
        if (UI.topologiaActual().enunciado !== "Texto nuevo") { prob.push("lo escrito no queda en la red"); }
        caja = document.querySelector(".simprop .simenunciado");
        if (!caja || caja.textContent.indexOf("Texto nuevo") < 0) { prob.push("el panel no muestra lo escrito"); }
        area = document.querySelector(".siminf textarea[data-foco='enunciado']");
        area.value = "  ";
        area.dispatchEvent(new Event("change", { bubbles: true }));
        if (UI.topologiaActual().enunciado !== undefined) { prob.push("vaciarlo no lo quita"); }
        if (document.querySelector(".simprop .simenunciado")) { prob.push("el panel sigue mostrando un enunciado quitado"); }
      }
      // Escrito en un lienzo sin equipos, también se autoguarda.
      UI.cargarTopologia({ version: 1, nombre: "consigna", dispositivos: [], enlaces: [], escenario: null, enunciado: "Armá la red." });
      window.dispatchEvent(new Event("beforeunload"));
      if (conAlmacen && String(localStorage.getItem(CLAVE)).indexOf("Armá la red.") < 0) { prob.push("un enunciado sin equipos no se autoguarda"); }
      if (prob.length === 0) { return fila(53, nombre, true, "Se lee, se vuelve a él, se escribe, se quita, se guarda y el HTML queda como texto."); }
      return fila(53, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(53, nombre, false, "Excepción: " + e.message);
    } finally {
      try {
        UI.seleccionar(null);
        var bAntes = seccion && document.querySelector(".siminf [data-foco='" + seccion + "']");
        if (bAntes) { bAntes.click(); }
        document.getElementById("sim-tab-inf-simulacion").click();
      } catch (e1) { /* se sigue igual */ }
      try { UI.cargarTopologia(antes); } catch (e2) { /* se sigue igual */ }
      try {
        if (conAlmacen) { if (guardado === null) { localStorage.removeItem(CLAVE); } else { localStorage.setItem(CLAVE, guardado); } }
      } catch (eB) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // La ficha del equipo: qué dice, cuándo aparece, cuándo se oculta y dónde queda.
  function crit54() {
    var nombre = "Al pasar el puntero sobre un equipo, o al llegar con Tab, aparece su ficha con las direcciones y los puertos, sin taparlo, y se oculta cuando estorba";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    var vistaPrevia = UI.vista();
    var selD = document.querySelector(".simtools select[aria-label='Mostrar dominios']");
    var antesD = selD ? selD.value : "";
    function elegir(valor) { selD.value = valor; selD.dispatchEvent(new Event("change")); }
    // Probar el cableado cambia el tipo de cable elegido: se repone al final.
    var selC = document.querySelector(".simpaleta select");
    var antesC = selC ? selC.value : "";
    function ficha() { return document.querySelector(".simraiz .fichaequipo"); }
    function globo() { return document.querySelector(".simraiz .tooltip"); }
    function visible(n) { return !!n && n.style.display !== "none"; }
    function nodo(id) { return document.querySelector("svg.lienzo g.nodo[data-id='" + id + "']"); }
    function puerto(id, k) { return nodo(id).querySelectorAll("rect.puerto")[k || 0]; }
    function contenido(id) { var n = document.createElement("div"); n.innerHTML = UI.htmlFicha(id); return n; }
    function boca(caja, puertoId) {
      return Array.prototype.filter.call(caja.querySelectorAll(".boca"), function (b) { return b.querySelector(".nombre").textContent === puertoId; })[0];
    }
    function vecino(caja, puertoId) { var b = boca(caja, puertoId); return b ? b.querySelector(".vecino").textContent : "(sin boca)"; }
    function evento(n, tipo, datos) {
      var ev = new Event(tipo, { bubbles: tipo !== "pointerenter" && tipo !== "pointerleave", cancelable: true });
      Object.keys(datos || {}).forEach(function (k) { Object.defineProperty(ev, k, { value: datos[k] }); });
      n.dispatchEvent(ev);
    }
    function tecla(key) { document.dispatchEvent(new KeyboardEvent("keydown", { key: key, bubbles: true, cancelable: true })); }
    // El puntero en otro lado: borra el descarte.
    function fuera() { evento(document.body, "pointermove"); }
    function apretar(n) {
      n.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
      window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
    }
    try {
      var prob = [], notas = [];
      UI.setModo("topologia");
      if (!selD || !ficha() || typeof UI.mostrarFicha !== "function") { return fila(54, nombre, false, "Falla: no está la ficha."); }
      elegir("");
      UI.seleccionar(null);
      // --- Contenido (con cualquier ventana).
      var oficina = clonar(ejemploPorId("oficina-dns").topologia);
      var equipos = oficina.dispositivos;
      var pc = equipos.filter(function (d) { return d.tipo === "pc"; })[0];
      pc.gateway = null; pc.dns = null; pc.nombre = "<img src=x>";
      UI.cargarTopologia(oficina);
      var c = contenido(pc.id);
      if (c.querySelector("img") || c.querySelector(".pestana").textContent.indexOf("<img src=x>") < 0) { prob.push("la ficha interpreta el nombre como HTML"); }
      var eth = pc.interfaces[0];
      if (c.textContent.indexOf(eth.ip + "/" + eth.prefijo) < 0 || !/encendido/.test(c.textContent)) { prob.push("la ficha de una PC no dice su dirección y su estado"); }
      if (c.textContent.indexOf("puerta de enlace—") < 0 || c.textContent.indexOf("DNS—") < 0) { prob.push("a una PC sin puerta de enlace ni DNS no le marca que faltan"); }
      if (c.querySelectorAll(".boca").length !== pc.interfaces.length) { prob.push("la PC no muestra una boca por puerto"); }
      var cable = oficina.enlaces.filter(function (e) { return e.a.dispositivo === pc.id || e.b.dispositivo === pc.id; })[0];
      var otra = cable.a.dispositivo === pc.id ? cable.b : cable.a;
      var nombreOtro = equipos.filter(function (d) { return d.id === otra.dispositivo; })[0].nombre;
      if (vecino(c, eth.id) !== nombreOtro) { prob.push("la boca no dice el vecino: " + vecino(c, eth.id)); }
      var sw = equipos.filter(function (d) { return d.tipo === "switch-l2"; })[0];
      if (/puerta de enlace|sin IP/.test(contenido(sw.id).textContent)) { prob.push("la ficha de un switch habla de IP o puerta de enlace"); }
      // El cable caído se dice igual en la ficha, en el cartel del puerto y en su descripción.
      UI.alternarFalla("enlace", cable.id);
      if (vecino(contenido(pc.id), eth.id) !== "cortado") { prob.push("con el cable cortado, la boca no dice «cortado»"); }
      evento(puerto(pc.id), "pointerenter");
      if (!/cortado/.test(globo().textContent) || !/cortado/.test(puerto(pc.id).getAttribute("aria-label"))) { prob.push("con el cable cortado, el cartel o la descripción del puerto no lo dicen"); }
      evento(puerto(pc.id), "pointerleave");
      UI.seleccionar(pc.id);
      var pestana = Array.prototype.filter.call(document.querySelectorAll(".simprop .tabs button"), function (b) { return b.textContent === "Interfaces"; })[0];
      if (pestana) { pestana.click(); }
      if (!/cortado/.test((document.querySelector(".simprop .filaif .datos") || { textContent: "" }).textContent)) { prob.push("la pestaña Interfaces no dice que el cable está cortado"); }
      UI.seleccionar(null);
      UI.alternarFalla("enlace", cable.id);
      // Las luces: sólo con energía en las dos puntas.
      function conLuz(equipoId, puertoId) { var b = boca(contenido(equipoId), puertoId); return !!b && b.classList.contains("conluz"); }
      if (!conLuz(pc.id, eth.id) || !conLuz(otra.dispositivo, otra.interfaz)) { prob.push("un enlace sano no prende las luces"); }
      UI.alternarFalla("equipo", pc.id);
      if (conLuz(pc.id, eth.id) || conLuz(otra.dispositivo, otra.interfaz)) { prob.push("con la PC apagada siguen las luces en ella o en su vecino"); }
      UI.alternarFalla("equipo", pc.id);
      // El color de la red, sólo con «Redes IP».
      if (contenido(pc.id).querySelector(".franja")) { prob.push("sin «Redes IP», la ficha colorea las bocas por red"); }
      elegir("redes");
      if (!contenido(pc.id).querySelector(".franja") || /otra red|APIPA/.test(contenido(pc.id).textContent)) { prob.push("con «Redes IP», la boca no toma el color de su red o la ficha avisa"); }
      elegir("");
      // Switch de 48: sólo los puertos en uso; el resto se cuenta.
      var grande = clonar(ejemploPorId("dos-subredes").topologia);
      Escenarios.cambiarModelo(grande, "sw1", "48-puertos");
      var sw1 = grande.dispositivos.filter(function (d) { return d.id === "sw1"; })[0];
      var enUso = {};
      grande.enlaces.forEach(function (e) { [e.a, e.b].forEach(function (x) { if (x.dispositivo === "sw1") { enUso[x.interfaz] = true; } }); });
      sw1.interfaces.filter(function (f) { return !enUso[f.id]; })[0].habilitada = false;
      UI.cargarTopologia(grande);
      c = contenido("sw1");
      var usados = Object.keys(enUso).length, libres = sw1.interfaces.length - usados - 1;
      var resto = c.querySelector(".resto");
      if (c.querySelectorAll(".boca").length !== usados || !resto || resto.textContent !== "y " + libres + " libres, 1 deshabilitado") {
        prob.push("el switch de 48 muestra " + c.querySelectorAll(".boca").length + " bocas y dice «" + (resto ? resto.textContent : "") + "»");
      }
      var gpon = clonar(ejemploPorId("gpon").topologia);
      var divisor = gpon.dispositivos.filter(function (d) { return d.tipo === "splitter"; })[0];
      UI.cargarTopologia(gpon);
      c = contenido(divisor.id);
      if (c.querySelector(".led") || c.querySelector(".boca.conluz")) { prob.push("el splitter, que es pasivo, tiene luces"); }
      if (!/pasivo: sin IP ni energía/.test(c.textContent) || /puerta de enlace/.test(c.textContent)) { prob.push("la ficha del splitter no dice que es pasivo"); }
      UI.cargarTopologia(clonar(ejemploPorId("mikrotik").topologia));
      var mk = UI.topologiaActual().dispositivos.filter(function (d) { return !!d.bridge; })[0];
      c = contenido(mk.id);
      if (c.textContent.indexOf("bridge" + mk.bridge.ip + "/" + mk.bridge.prefijo) < 0 || !c.querySelector(".boca.enbridge")) { prob.push("la ficha no muestra el bridge"); }
      UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia));
      // El router del complejo tiene Wi-Fi con más de un cliente.
      var conClientes = UI.topologiaActual().dispositivos.filter(function (d) { return /\d+ equipos/.test(contenido(d.id).textContent); })[0];
      if (!conClientes) { prob.push("un punto de acceso con varios clientes no dice cuántos"); }
      else {
        var celda = UI.topologiaActual().enlaces.filter(function (e) { return e.tipo === "wireless" && (e.a.dispositivo === conClientes.id || e.b.dispositivo === conClientes.id); });
        UI.alternarFalla("enlace", celda[0].id);
        var aparte = contenido(conClientes.id).querySelector(".cortados");
        if (!aparte || aparte.textContent !== "y 1 cortado") { prob.push("un punto de acceso con un cliente cortado lo cuenta como sano"); }
        UI.alternarFalla("enlace", celda[0].id);
      }

      // --- Dónde queda (sólo se exige con lugar de sobra).
      UI.cargarTopologia(clonar(ejemploPorId("oficina-dns").topologia));
      document.querySelector(".simtools button[data-h=ajustar]").click();
      var ids = UI.topologiaActual().dispositivos.map(function (d) { return d.id; });
      if (window.innerWidth >= 1400 && window.innerHeight >= 800) {
        var malos = [];
        ids.forEach(function (id) {
          if (!UI.mostrarFicha(id)) { malos.push(id + " no muestra la ficha"); return; }
          var f = ficha().getBoundingClientRect(), e = nodo(id).getBoundingClientRect();
          var z = ficha().parentElement.getBoundingClientRect(), barra = document.querySelector(".simtools").getBoundingClientRect();
          if (f.left < e.right - 0.5 && e.left < f.right - 0.5 && f.top < e.bottom - 0.5 && e.top < f.bottom - 0.5) { malos.push(id + ": la ficha lo tapa"); }
          if (f.left < z.left - 0.5 || f.right > z.right + 0.5 || f.bottom > z.bottom + 0.5 || f.top < barra.bottom - 0.5) { malos.push(id + ": la ficha se sale del lienzo o tapa la barra"); }
          UI.ocultarFicha();
        });
        prob = prob.concat(malos);
        notas.push("ubicación comprobada en los " + ids.length + " equipos de la oficina");
      } else {
        notas.push("ubicación NO comprobada: la ventana es menor que 1400 × 800");
      }

      // --- Cuándo aparece y cuándo se va.
      var id = ids.filter(function (x) { return UI.mostrarFicha(x); })[0];
      UI.ocultarFicha();
      if (!id) {
        notas.push("aparición y ocultado NO probados: en esta ventana la ficha no entra");
      } else {
        fuera();
        evento(nodo(id), "pointerenter");
        if (!visible(globo()) || visible(ficha()) || UI.fichaPendiente() !== id) { prob.push("al entrar no sale el cartel corto con la ficha en espera"); }
        evento(nodo(id), "pointerleave");
        if (visible(globo()) || UI.fichaPendiente()) { prob.push("al salir queda el cartel o la ficha en espera"); }
        evento(nodo(id), "pointerenter", { buttons: 1 });
        if (UI.fichaPendiente()) { prob.push("arrastrando programa la ficha"); }
        evento(nodo(id), "pointerenter", { pointerType: "touch" });
        if (UI.fichaPendiente()) { prob.push("con un dedo programa la ficha"); }
        evento(nodo(id), "pointerenter");
        evento(puerto(id), "pointerenter");
        if (UI.fichaPendiente()) { prob.push("sobre un puerto sigue la ficha en espera"); }
        evento(puerto(id), "pointerleave", { relatedTarget: nodo(id) });
        if (UI.fichaPendiente() !== id) { prob.push("al volver del puerto al equipo no la programa"); }
        evento(nodo(id), "pointerleave");
        // Cada motivo de ocultado.
        [["la rueda", function () { document.querySelector("svg.lienzo").dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true, cancelable: true })); }],
          ["un botón de zoom", function () { document.querySelector(".simtools button[data-h=mas]").click(); }],
          ["Esc", function () { tecla("Escape"); }],
          ["el botón del mouse", function () { apretar(document.querySelector("svg.lienzo")); }],
          ["un redibujado", function () { UI.seleccionar(id); }],
          ["el cartel de un puerto", function () { evento(puerto(id), "pointerenter"); }],
          ["el cartel de un cable", function () { evento(document.querySelector("svg.lienzo g.enlace"), "pointerenter"); }],
          ["la pérdida del foco", function () { evento(nodo(id), "blur"); }]].forEach(function (caso) {
          UI.seleccionar(null);
          document.querySelector(".simtools button[data-h=ajustar]").click();
          if (!UI.mostrarFicha(id)) { prob.push("no se pudo mostrar para probar " + caso[0]); return; }
          if (visible(globo())) { prob.push("la ficha y el cartel quedan encimados"); }
          caso[1]();
          if (visible(ficha())) { prob.push("no se oculta con " + caso[0]); }
        });
        // Al salir del equipo espera un momento, para poder llegar a ella; entrar la conserva.
        UI.seleccionar(null);
        document.querySelector(".simtools button[data-h=ajustar]").click();
        if (UI.mostrarFicha(id)) {
          evento(nodo(id), "pointerleave");
          if (!UI.fichaCerrando()) { prob.push("al salir del equipo la ficha no espera para que se llegue a ella"); }
          var rf = ficha().getBoundingClientRect();
          evento(ficha(), "pointermove", { clientX: rf.left + rf.width / 2, clientY: rf.top + rf.height / 2 });
          if (UI.fichaCerrando() || !visible(ficha())) { prob.push("con el puntero sobre la ficha no queda abierta"); }
          ficha().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
          if (!visible(ficha())) { prob.push("apretar dentro de la ficha la cierra"); }
          evento(document.body, "pointermove", { clientX: 1, clientY: 1 });
          if (!UI.fichaCerrando()) { prob.push("al salir de la ficha no se cierra"); }
          evento(nodo(id), "pointerenter");
          if (UI.fichaCerrando() || !visible(ficha())) { prob.push("al volver al equipo la ficha no queda abierta"); }
          UI.ocultarFicha();
        }
        // Las bocas se eligen: la libre empieza un cable y la del otro equipo lo termina; la ocupada elige su cable.
        function bocaDe(puertoId) { return ficha().querySelector(".boca[data-puerto='" + puertoId + "']"); }
        function clic(n) { n.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }
        var topoB = UI.topologiaActual();
        var conCable = {};
        topoB.enlaces.forEach(function (e) { conCable[e.a.dispositivo + "|" + e.a.interfaz] = e; conCable[e.b.dispositivo + "|" + e.b.interfaz] = e; });
        // Dos equipos con una boca libre del mismo medio.
        var medio = null, dA = null, dB = null;
        function libreDe(dev) {
          return (dev.interfaces || []).filter(function (f) { return f.habilitada && f.medio === medio && !conCable[dev.id + "|" + f.id]; })[0];
        }
        ["ethernet", "fibra"].forEach(function (m) {
          if (dB) { return; }
          medio = m;
          var conLibres = topoB.dispositivos.filter(function (dev) { return libreDe(dev) && (dev.interfaces || []).length <= 16; });
          if (conLibres.length > 1) { dA = conLibres[0]; dB = conLibres[1]; }
        });
        var ocupada = topoB.dispositivos.filter(function (dev) { return (dev.interfaces || []).some(function (f) { return conCable[dev.id + "|" + f.id] && f.medio === "ethernet"; }); })[0];
        // Sólo donde las tres fichas entran: en una ventana chica queda el cartel corto.
        var entran = !!dA && !!dB && !!ocupada && [dA, dB, ocupada].every(function (dev) { var ok = UI.mostrarFicha(dev.id); UI.ocultarFicha(); return ok; });
        if (!dA || !dB || !ocupada) { prob.push("no hay equipos para probar las bocas"); }
        else if (!entran) { notas.push("bocas NO probadas: en esta ventana no entran las fichas"); }
        else {
          var fOcupada = ocupada.interfaces.filter(function (f) { return conCable[ocupada.id + "|" + f.id] && f.medio === "ethernet"; })[0];
          if (!UI.mostrarFicha(ocupada.id) || !bocaDe(fOcupada.id)) { prob.push("no se pudo mostrar la boca ocupada"); }
          else {
            clic(bocaDe(fOcupada.id));
            var cab = document.querySelector(".simprop h2");
            if (!cab || !/^El cable entre/.test(cab.textContent)) { prob.push("clic en una boca ocupada no elige su cable"); }
          }
          UI.seleccionar(null);
          var cuantos = UI.topologiaActual().enlaces.length;
          if (!UI.mostrarFicha(dA.id) || !bocaDe(libreDe(dA).id)) { prob.push("no se pudo mostrar la boca libre"); }
          else {
            clic(bocaDe(libreDe(dA).id));
            if (!UI.mostrarFicha(dB.id)) { prob.push("cableando no aparece la ficha del otro equipo"); }
            else {
              var ocupadaB = (dB.interfaces || []).filter(function (f) { return conCable[dB.id + "|" + f.id] && !(f.medio === "wireless"); })[0];
              if (ocupadaB && bocaDe(ocupadaB.id) && !bocaDe(ocupadaB.id).classList.contains("nosirve")) { prob.push("cableando, una boca ocupada no se ve atenuada"); }
              if (!bocaDe(libreDe(dB).id)) { prob.push("cableando, la boca libre del otro equipo no está"); }
              else {
                clic(bocaDe(libreDe(dB).id));
                if (UI.topologiaActual().enlaces.length !== cuantos + 1) { prob.push("elegir dos bocas libres no conecta el cable"); }
              }
              // Esc cancela el cable aunque la ficha esté abierta.
              if (UI.mostrarFicha(dA.id)) {
                clic(bocaDe(libreDe(dA).id) || ficha());
                UI.mostrarFicha(dB.id);
                tecla("Escape");
                var cancelado = UI.mostrarFicha(dB.id) && !ficha().querySelector(".boca.nosirve");
                UI.ocultarFicha();
                if (!cancelado) { prob.push("con la ficha abierta, Esc no cancela el cable"); }
              }
            }
          }
          tecla("Escape");
          UI.cargarTopologia(clonar(topoB));
          document.querySelector(".simtools button[data-h=ajustar]").click();
        }
        // Con muchos puertos, cableando aparecen bocas libres para elegir.
        var grande = clonar(topoB);
        var swG = grande.dispositivos.filter(function (dev) { return dev.tipo === "switch-l2"; })[0];
        if (swG) {
          Escenarios.cambiarModelo(grande, swG.id, "48-puertos");
          UI.cargarTopologia(grande);
          document.querySelector(".simtools button[data-h=ajustar]").click();
          // Un puerto libre de otro equipo, de un medio que el switch también tenga libre.
          var mediosSw = {};
          UI.topologiaActual().dispositivos.filter(function (dev) { return dev.id === swG.id; })[0].interfaces.forEach(function (f) { mediosSw[f.medio] = true; });
          var palabras = { ethernet: "de cobre", fibra: "de fibra" };
          var libreLienzo = Array.prototype.filter.call(document.querySelectorAll("svg.lienzo g.nodo:not([data-id='" + swG.id + "']) rect.puerto"), function (p) {
            return Object.keys(palabras).some(function (m) { return mediosSw[m] && p.getAttribute("aria-label").indexOf(palabras[m] + ", libre") >= 0; });
          })[0];
          if (!libreLienzo) { prob.push("no hay un puerto libre para cablear hacia el switch de 48"); }
          else if (!UI.mostrarFicha(swG.id)) { notas.push("switch de 48 NO probado: su ficha no entra"); }
          else {
            UI.ocultarFicha();
            // Una pulsación entera, como la del mouse: el clic solo no alcanza si quedó marcado un arrastre anterior.
            libreLienzo.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
            window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
            libreLienzo.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            UI.mostrarFicha(swG.id);
            if (!ficha().querySelector(".boca:not(.nosirve):not(.ocupado)")) { prob.push("cableando hacia un switch de 48, la ficha no ofrece bocas libres"); }
            UI.ocultarFicha();
            tecla("Escape");
          }
          UI.cargarTopologia(clonar(topoB));
          document.querySelector(".simtools button[data-h=ajustar]").click();
        }
        // Descartada con Esc o con un clic, no vuelve hasta que el puntero salga.
        [["Esc", function () { tecla("Escape"); }], ["un clic", function () { apretar(nodo(id)); }]].forEach(function (caso) {
          fuera();
          evento(nodo(id), "pointerenter");
          caso[1]();
          evento(nodo(id), "pointerenter");
          if (UI.fichaPendiente()) { prob.push("después de " + caso[0] + " la ficha vuelve sin mover el puntero"); }
          fuera();
          evento(nodo(id), "pointerenter");
          if (UI.fichaPendiente() !== id) { prob.push("después de " + caso[0] + ", al salir y volver no aparece"); }
          evento(nodo(id), "pointerleave");
        });
        // Con el teclado: sólo si se llegó navegando.
        tecla("Tab");
        evento(nodo(id), "focus");
        if (!visible(ficha()) || visible(globo())) { prob.push("al llegar con Tab no aparece la ficha"); }
        evento(nodo(id), "blur");
        tecla("ArrowRight");
        evento(nodo(id), "focus");
        if (visible(ficha()) || !visible(globo())) { prob.push("el foco repuesto al mover con las flechas abre la ficha"); }
        evento(nodo(id), "blur");
        tecla("Tab");
        apretar(document.querySelector("svg.lienzo"));
        evento(nodo(id), "focus");
        if (visible(ficha())) { prob.push("el foco que deja un clic abre la ficha"); }
        evento(nodo(id), "blur");
        // Una ventana que se abre la cierra, y con ella abierta no aparece.
        UI.seleccionar(null);
        if (UI.mostrarFicha(id)) {
          tecla("?");
          if (visible(ficha()) || UI.mostrarFicha(id)) { prob.push("con la ventana de atajos abierta se ve la ficha"); }
          var cerrar = document.querySelector("dialog[open] button.cancelar");
          if (!cerrar) { prob.push("no se pudo cerrar la ventana de atajos"); } else { cerrar.click(); }
        }
        // Un nombre muy largo se recorta y no deja al equipo sin ficha.
        var larga = UI.topologiaActual();
        var nombrePrevio = larga.dispositivos.filter(function (d) { return d.id === id; })[0].nombre;
        larga.dispositivos.filter(function (d) { return d.id === id; })[0].nombre = "Servidor de archivos de la administración central, planta baja, sector de depósito y archivo histórico";
        UI.cargarTopologia(clonar(larga));
        document.querySelector(".simtools button[data-h=ajustar]").click();
        if (window.innerWidth >= 1400 && !UI.mostrarFicha(id)) { prob.push("con un nombre muy largo no muestra la ficha"); }
        larga.dispositivos.filter(function (d) { return d.id === id; })[0].nombre = nombrePrevio;
        UI.cargarTopologia(clonar(larga));
        document.querySelector(".simtools button[data-h=ajustar]").click();
        // Esc con la ficha a la vista la cierra y deja el foco donde estaba.
        var conFoco = nodo(id);
        tecla("Tab");
        conFoco.focus();
        // Sin el foco de la ventana, el navegador mueve el foco sin avisar.
        if (!visible(ficha())) { evento(conFoco, "focus"); }
        evento(conFoco, "keydown", { key: "Escape" });
        if (visible(ficha()) || !conFoco.isConnected || document.activeElement !== conFoco) { prob.push("Esc sobre la ficha le saca el foco al equipo"); }
        conFoco.blur();
        // Un equipo que quedó fuera de la vista no la muestra.
        var enPantalla = UI.vista();
        UI.vista({ x: -20000, y: enPantalla.y, k: enPantalla.k });
        if (UI.mostrarFicha(id)) { prob.push("muestra la ficha de un equipo fuera de la vista"); }
        UI.vista(enPantalla);
        // Cableando y moviendo una punta aparece; con una herramienta de falla queda el cartel corto.
        function conFichaCableando(que) {
          if (!UI.mostrarFicha(id) || !ficha().classList.contains("cableando")) { prob.push(que + " no aparece la ficha para elegir la boca"); }
          UI.ocultarFicha();
        }
        function sinFicha(que) {
          fuera();
          evento(nodo(id), "pointerenter");
          if (UI.fichaPendiente() || UI.mostrarFicha(id)) { prob.push(que + " aparece la ficha"); }
          evento(nodo(id), "pointerleave");
        }
        UI.seleccionar(null);
        var libre = Array.prototype.filter.call(document.querySelectorAll("svg.lienzo rect.puerto"), function (p) { return /, libre/.test(p.getAttribute("aria-label")); })[0];
        if (!libre) { prob.push("no hay un puerto libre para cablear"); }
        else {
          libre.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
          window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
          libre.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
          conFichaCableando("cableando,");
          tecla("Escape");
        }
        UI.seleccionarEnlace(UI.topologiaActual().enlaces[0].id);
        var asa = document.querySelector("svg.lienzo .asa");
        if (!asa) { prob.push("no hay asa para mover un cable"); }
        else {
          asa.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
          conFichaCableando("moviendo una punta,");
          tecla("Escape");
        }
        var falla = document.querySelector(".simpaleta .filafallas button");
        if (!falla) { prob.push("no hay herramientas de falla"); }
        else {
          falla.click();
          sinFicha("con la herramienta de falla");
          tecla("Escape");
        }
        fuera();
      }
      var detalle = notas.join("; ") + ".";
      if (prob.length === 0) { return fila(54, nombre, true, "Contenido de PC, switch, switch de 48, splitter, bridge, AP y cable cortado; " + detalle); }
      return fila(54, nombre, false, "Falla: " + prob.join("; ") + " (" + detalle + ")");
    } catch (e) {
      return fila(54, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.ocultarFicha(); if (selC) { selC.value = antesC; selC.dispatchEvent(new Event("change")); } tecla("Escape"); fuera(); } catch (e0) { /* se sigue igual */ }
      try { if (selD) { elegir(antesD); } } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(antes); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
      try { UI.vista(vistaPrevia); } catch (e4) { /* se sigue igual */ }
    }
  }

  // El nombre de un cable se carga en sus propiedades y es lo que se lee.
  function crit55() {
    var nombre = "Un cable tiene en sus propiedades un nombre que se puede editar, se ve sobre el cable y donde se lo menciona, sin cambiar su identificador ni interpretar HTML";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    function rotulos() { return Array.prototype.map.call(document.querySelectorAll("svg.lienzo g.enlace text"), function (t) { return t.textContent; }); }
    function campo() {
      var lab = Array.prototype.filter.call(document.querySelectorAll(".simprop label"), function (l) { return l.textContent === "Nombre"; })[0];
      return lab ? document.getElementById(lab.htmlFor) : null;
    }
    function escribir(texto) { var i = campo(); i.value = texto; i.dispatchEvent(new Event("input", { bubbles: true })); }
    try {
      var prob = [];
      UI.setModo("topologia");
      var t = clonar(ejemploPorId("dos-subredes").topologia);
      var id = t.enlaces[0].id;
      UI.seleccionar(null); UI.cargarTopologia(t);
      UI.seleccionarEnlace(id);
      if (!campo()) { return fila(55, nombre, false, "Falla: las propiedades del cable no tienen «Nombre»."); }
      if (campo().value !== "" || campo().placeholder !== id || rotulos().indexOf(id) < 0) { prob.push("sin nombre no se ve el identificador"); }
      escribir("<img src=x>");
      var e = UI.topologiaActual().enlaces[0];
      if (e.nombre !== "<img src=x>" || e.id !== id) { prob.push("lo escrito no queda en el cable o le cambia el identificador"); }
      if (rotulos().indexOf("<img src=x>") < 0) { prob.push("el nombre no se ve sobre el cable"); }
      var g = document.querySelector("svg.lienzo g.enlace");
      g.dispatchEvent(new Event("pointerenter"));
      var globo = document.querySelector(".simraiz .tooltip");
      if (globo.textContent.indexOf("<img src=x>") < 0 || globo.querySelector("img") || document.querySelector(".simprop img")) { prob.push("el cartel no dice el nombre o interpreta su HTML"); }
      g.dispatchEvent(new Event("pointerleave"));
      var vuelta = Escenarios.importar(Escenarios.exportar(UI.topologiaActual()));
      if (!vuelta.ok || vuelta.topologia.enlaces[0].nombre !== "<img src=x>") { prob.push("el nombre no viaja con el archivo"); }
      escribir("  Troncal  ");
      if (UI.topologiaActual().enlaces[0].nombre !== "Troncal") { prob.push("el nombre no se guarda sin los espacios de los costados"); }
      escribir(UI.topologiaActual().enlaces[1].id);
      if (UI.topologiaActual().enlaces[0].nombre !== "Troncal" || !campo().classList.contains("invalido")) { prob.push("acepta como nombre el identificador de otro cable"); }
      escribir("   ");
      if (UI.topologiaActual().enlaces[0].nombre !== undefined || rotulos().indexOf(id) < 0) { prob.push("vaciarlo no vuelve al identificador"); }
      if (prob.length === 0) { return fila(55, nombre, true, "Se carga, se ve sobre el cable y en su cartel, viaja con el archivo y vacío vuelve a «" + id + "»."); }
      return fila(55, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(55, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.seleccionar(null); UI.cargarTopologia(antes); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  // Deshacer vuelve atrás lo que se escribió en un campo, de a un campo por vez.
  function crit56() {
    var nombre = "Deshacer devuelve lo que se escribió en un campo de texto (IP, puerta de enlace, ruta) entero, de a un campo por vez, sin saltar a la red anterior";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    var direccion = location.href;
    function campo(rotulo) {
      var lab = Array.prototype.filter.call(document.querySelectorAll(".simprop label"), function (l) { return l.textContent === rotulo; })[0];
      return lab ? document.getElementById(lab.htmlFor) : null;
    }
    // Como al teclear: entrar al campo, un evento por tecla y, al salir, el cambio.
    function teclear(rotulo, texto) {
      var i = campo(rotulo);
      i.dispatchEvent(new Event("focus"));
      i.value = "";
      i.dispatchEvent(new Event("input", { bubbles: true }));
      for (var k = 1; k <= texto.length; k++) { i.value = texto.slice(0, k); i.dispatchEvent(new Event("input", { bubbles: true })); }
      i.dispatchEvent(new Event("change", { bubbles: true }));
    }
    function boton(h) { document.querySelector(".simtools [data-h=" + h + "]").click(); }
    function equipo(nom) { return UI.topologiaActual().dispositivos.filter(function (d) { return d.nombre === nom; })[0]; }
    function pestana(nom) {
      Array.prototype.forEach.call(document.querySelectorAll(".simprop [role=tab]"), function (b) { if (b.textContent === nom) { b.click(); } });
    }
    function abrirEjemplo(id) {
      var sel = document.querySelector(".simbarra select[aria-label='Topologías de ejemplo']");
      sel.value = id; sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    try {
      var prob = [];
      UI.setModo("topologia");
      // Como el alumno: abre una red y después otra, que queda encima en el historial.
      abrirEjemplo("basica");
      abrirEjemplo("dos-subredes");
      var red = ejemploPorId("dos-subredes").topologia.nombre;
      UI.seleccionar(equipo("PC-2").id); pestana("Configuración");
      teclear("Dirección IP", "192.168.1.30");
      teclear("Puerta de enlace predeterminada", "");
      if (equipo("PC-2").interfaces[0].ip !== "192.168.1.30" || equipo("PC-2").gateway !== null) { prob.push("no se pudo escribir en los campos"); }
      boton("deshacer");
      if (UI.topologiaActual().nombre !== red) { prob.push("Deshacer volvió a la red anterior"); }
      else {
        if (equipo("PC-2").gateway !== "192.168.1.1") { prob.push("Deshacer no devuelve la puerta de enlace borrada"); }
        if (equipo("PC-2").interfaces[0].ip !== "192.168.1.30") { prob.push("un Deshacer volvió atrás más de un campo"); }
        boton("deshacer");
        if (equipo("PC-2").interfaces[0].ip !== "192.168.1.20") { prob.push("Deshacer no devuelve la IP entera (quedó " + equipo("PC-2").interfaces[0].ip + ")"); }
        // Lo que no cambia la red no es un paso: Rehacer sigue disponible.
        UI.seleccionar(equipo("PC-2").id); pestana("Configuración");
        var gw = campo("Puerta de enlace predeterminada");
        gw.dispatchEvent(new Event("focus"));
        gw.value = "192.168.1.1 ";
        gw.dispatchEvent(new Event("input", { bubbles: true }));
        boton("rehacer");
        if (equipo("PC-2").interfaces[0].ip !== "192.168.1.30") { prob.push("escribir el mismo valor borró lo que había para rehacer"); }
        UI.seleccionar(equipo("R1").id); pestana("Rutas");
        Array.prototype.forEach.call(document.querySelectorAll(".simprop button"), function (b) { if (b.textContent === "Agregar ruta") { b.click(); } });
        teclear("Siguiente salto", "192.168.1.2");
        boton("deshacer");
        var ruta = equipo("R1").rutas[0];
        if (!ruta || ruta.siguienteSalto) { prob.push("Deshacer no devuelve el siguiente salto de una ruta"); }
      }
      if (prob.length === 0) { return fila(56, nombre, true, "Cada campo escrito se deshace entero y por separado, también en las rutas, sin cambiar de red."); }
      return fila(56, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(56, nombre, false, "Excepción: " + e.message);
    } finally {
      try { history.replaceState(null, "", direccion); } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(antes); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  /* VLAN (SRE-1740). 57: lo que ve la cátedra. 58: la edición en Interfaces, «Redes IP» y la Captura. */
  function crit57() {
    var nombre = "En la oficina con VLAN, dos equipos de la misma VLAN se ven por el troncal, dos de la misma red en VLAN distintas no, y entre VLAN enruta el router con una subinterfaz por VLAN";
    var previo = modoActualDom();
    try {
      var prob = [];
      var red = clonar(ejemploPorId("oficina-vlan").topologia);
      function ping(topo, desde, ip) { return Motor.ping(Motor.crearEstado(clonar(topo)), desde, ip); }
      var misma = ping(red, "pc-admin1", "192.168.10.12");
      if (!misma.exito) { prob.push("PC-Admin-1 no llega a PC-Admin-2 por el troncal"); }
      else if (!misma.tramas.length || misma.tramas[0].vlan !== 10 || (misma.tramas[0].etiquetadaEn || []).indexOf("l-troncal") < 0) {
        prob.push("la trama no va etiquetada con la VLAN 10 en el troncal");
      }
      var entre = ping(red, "pc-admin1", "192.168.20.100");
      var ttl = entre.respuestas && entre.respuestas[0] ? entre.respuestas[0].ttl : null;
      var etiquetas = (entre.tramas || []).filter(function (t) { return t.sentido === "ida"; }).map(function (t) { return t.vlan; });
      if (!entre.exito || ttl !== 63) { prob.push("entre la VLAN 10 y la 20 el ping no pasa por el router (TTL " + ttl + ")"); }
      if (etiquetas.join(",") !== "10,20") { prob.push("las tramas de ida no llevan la VLAN 10 y después la 20 (" + etiquetas.join(",") + ")"); }
      // La misma red en otra VLAN: no se ven, y el diagnóstico lo explica.
      var otra = clonar(red);
      dispEn(otra, "sw2").interfaces[0].vlan = { modo: "acceso", id: 20 };
      var d38 = ping(otra, "pc-admin1", "192.168.10.12");
      if (d38.exito || !d38.diagnostico || d38.diagnostico.codigo !== "D38" || !/VLAN 10/.test(d38.diagnostico.explicacion) ||
          !/VLAN 20/.test(d38.diagnostico.explicacion) || !/router|VLAN/.test(d38.diagnostico.sugerencia)) {
        prob.push("con el puerto en otra VLAN no da D38 con las dos VLAN");
      }
      // Una VLAN que el troncal no deja pasar.
      var sinDiez = clonar(red);
      dispEn(sinDiez, "sw1").interfaces[7].vlan.permitidas = [20, 99];
      var d39 = ping(sinDiez, "pc-admin1", "192.168.10.12");
      if (d39.exito || !d39.diagnostico || d39.diagnostico.codigo !== "D39") { prob.push("sin la VLAN 10 en el troncal no da D39"); }
      // La cuenta de dominios: uno por VLAN, y la salida a internet.
      var broadcast = Motor.dominios(Motor.crearEstado(clonar(red))).broadcast;
      if (broadcast.length !== 4) { prob.push("hay " + broadcast.length + " dominios de broadcast y tendrían que ser 4 (VLAN 10, 20, 99 e internet)"); }
      // Lo que se ve en el lienzo.
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(red));
      var puerto = document.querySelector(".puerto[aria-label^='sw1:fa0/1,']");
      if (!puerto || String(puerto.style.stroke).indexOf("--sim-vlan") < 0) { prob.push("el puerto de acceso no lleva el color de su VLAN"); }
      var sw1 = Array.prototype.filter.call(document.querySelectorAll(".nodo"), function (g) { return g.getAttribute("data-id") === "sw1"; })[0];
      var puntos = sw1 ? sw1.querySelectorAll(".puntosvlan").length : 0;
      if (puntos !== 2) { prob.push("los troncales de SW-Planta baja tienen " + puntos + " filas de puntitos y tendrían que ser 2"); }
      var troncales = Array.prototype.filter.call(document.querySelectorAll(".enlace"), function (g) { return /troncal \(etiquetas 802\.1Q\)/.test(g.getAttribute("aria-label") || ""); });
      var dobles = troncales.filter(function (g) { return g.querySelectorAll("line").length >= 2; });
      if (troncales.length !== 2 || dobles.length !== 2) { prob.push("los dos troncales no se dibujan como doble línea"); }
      var puertoTroncal = document.querySelector(".puerto[aria-label^='sw1:fa0/8,']");
      if (!puertoTroncal || (puertoTroncal.getAttribute("aria-label") || "").indexOf("troncal: VLAN 10, 20, 99; nativa 99") < 0) { prob.push("el nombre accesible del puerto troncal no dice sus VLAN y su nativa"); }
      // Un troncal «1-4094» se escribe como rango y sus puntitos siguen siendo los de las VLAN que la red usa.
      function puntitos() {
        var sw = Array.prototype.filter.call(document.querySelectorAll(".nodo"), function (g) { return g.getAttribute("data-id") === "sw1"; })[0];
        return Array.prototype.map.call(sw ? sw.querySelectorAll(".puntosvlan") : [], function (g) {
          return Array.prototype.map.call(g.childNodes, function (c) { return c.tagName + " " + (c.style.fill || ""); }).join(",");
        }).join(" | ");
      }
      var cortos = puntitos(), amplia = clonar(red), todas = [];
      for (var v = 1; v <= 4094; v++) { todas.push(v); }
      amplia.dispositivos.forEach(function (d) { d.interfaces.forEach(function (f) { if (f.vlan && f.vlan.modo === "troncal") { f.vlan.permitidas = todas.slice(); } }); });
      UI.cargarTopologia(amplia);
      var rotulo = (document.querySelector(".puerto[aria-label^='sw1:fa0/8,']") || { getAttribute: function () { return ""; } }).getAttribute("aria-label") || "";
      if (rotulo.indexOf("troncal: VLAN 1-4094; nativa 99") < 0 || rotulo.length > 300) { prob.push("un troncal 1-4094 no se escribe como rango (" + rotulo.length + " caracteres)"); }
      if (puntitos() !== cortos) { prob.push("con troncales 1-4094 los puntitos muestran otras VLAN"); }
      // Una falla puede dejar un troncal sin ninguna VLAN permitida.
      var vacia = clonar(red);
      dispEn(vacia, "sw1").interfaces[7].vlan.permitidas = [];
      UI.cargarTopologia(vacia);
      var sinNada = (document.querySelector(".puerto[aria-label^='sw1:fa0/8,']") || { getAttribute: function () { return ""; } }).getAttribute("aria-label") || "";
      if (sinNada.indexOf("troncal: ninguna VLAN; nativa 99") < 0) { prob.push("un troncal sin VLAN permitidas no dice «ninguna VLAN»"); }
      UI.seleccionar("sw1");
      var pestana = document.querySelector("#sim-tab-prop-ifs");
      if (pestana) { pestana.click(); }
      var campoVacio = document.querySelector("input[aria-label='VLAN permitidas del puerto fa0/8']");
      if (!campoVacio || campoVacio.getAttribute("placeholder") !== "ninguna") { prob.push("el campo de un troncal sin VLAN permitidas sugiere «todas»"); }
      if (prob.length === 0) { return fila(57, nombre, true, "Dos equipos de la VLAN 10 se ven por el troncal con la etiqueta; entre la 10 y la 20 pasa por el router (TTL 63); el puerto en otra VLAN da D38 y el troncal sin la VLAN, D39; hay 4 dominios y el lienzo distingue acceso y troncal."); }
      return fila(57, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(57, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.cargarTopologia(clonar(ejemploPorId("complejo").topologia)); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  function crit58() {
    var nombre = "Las VLAN se editan en Interfaces (puertos de acceso y troncales, nombres y subinterfaces) con Deshacer; «Redes IP» avisa la misma red en dos VLAN y la Captura muestra la etiqueta 802.1Q";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    var direccion = location.href;
    function dentro(selector) { return document.querySelector(selector); }
    function teclear(selector, texto) {
      var i = dentro(selector);
      if (!i) { return false; }
      i.dispatchEvent(new Event("focus"));
      i.value = texto;
      i.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }
    function boton(h) { dentro(".simtools [data-h=" + h + "]").click(); }
    function equipo(id) { return UI.topologiaActual().dispositivos.filter(function (d) { return d.id === id; })[0]; }
    function puerto(id, p) { return equipo(id).interfaces.filter(function (f) { return f.id === p; })[0]; }
    function interfaces(id) { UI.seleccionar(id); dentro("#sim-tab-prop-ifs").click(); }
    // La captura y su filtro quedan como estaban aunque el criterio falle a mitad de camino.
    function dejarLaCaptura() {
      var inf = dentro(".siminf");
      if (!inf) { return; }
      var f = inf.querySelector("input[placeholder^='Filtro']");
      if (f && f.value) { f.value = ""; f.dispatchEvent(new Event("change", { bubbles: true })); }
      ["Limpiar", "Detener"].forEach(function (t) {
        var bs = inf.querySelectorAll("button");
        for (var i = 0; i < bs.length; i++) { if (bs[i].textContent.indexOf(t) === 0 && !bs[i].disabled) { bs[i].click(); break; } }
      });
      var sim = dentro("#sim-tab-inf-simulacion");
      if (sim) { sim.click(); }
    }
    try {
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("oficina-vlan").topologia));
      // El switch: sección de VLAN, un selector de modo por puerto y los nombres de las VLAN.
      interfaces("sw1");
      if (!dentro("[data-foco=vlan]")) { prob.push("el switch no tiene la sección VLAN"); }
      if (document.querySelectorAll("select[aria-label^='Modo de VLAN']").length !== 9) { prob.push("no hay un selector de modo por puerto"); }
      if (document.querySelectorAll("input.nombrevlan").length !== 3) { prob.push("no se ven los nombres de las tres VLAN"); }
      // Un valor válido se aplica; uno inválido se marca, se explica y no cambia nada; Deshacer lo devuelve.
      teclear("input[aria-label='VLAN del puerto fa0/3']", "30");
      var v3 = puerto("sw1", "fa0/3").vlan;
      if (!v3 || v3.modo !== "acceso" || v3.id !== 30) { prob.push("escribir 30 no pone el puerto en la VLAN 30"); }
      teclear("input[aria-label='VLAN del puerto fa0/3']", "5000");
      var campo3 = dentro("input[aria-label='VLAN del puerto fa0/3']");
      var motivo = campo3 && document.getElementById(campo3.getAttribute("aria-describedby"));
      if (puerto("sw1", "fa0/3").vlan.id !== 30) { prob.push("una VLAN de 5000 se aplicó"); }
      if (!campo3 || !campo3.classList.contains("invalido") || !motivo || motivo.hidden || motivo.textContent.indexOf("1 a 4094") < 0) { prob.push("una VLAN fuera de rango no se marca ni se explica"); }
      boton("deshacer");
      if (puerto("sw1", "fa0/3").vlan !== undefined) { prob.push("Deshacer no devuelve el puerto a la VLAN 1"); }
      // Un puerto troncal: sus VLAN permitidas con rangos y la nativa.
      var selModo = dentro("select[aria-label='Modo de VLAN del puerto fa0/4']");
      if (selModo) { selModo.value = "troncal"; selModo.dispatchEvent(new Event("change", { bubbles: true })); }
      teclear("input[aria-label='VLAN permitidas del puerto fa0/4']", "10,20,30-32");
      teclear("input[aria-label='VLAN nativa del puerto fa0/4']", "99");
      var v4 = puerto("sw1", "fa0/4").vlan;
      if (!v4 || v4.modo !== "troncal" || (v4.permitidas || []).join(",") !== "10,20,30,31,32" || v4.nativa !== 99) { prob.push("el troncal no guarda sus permitidas y su nativa"); }
      // El router: sus subinterfaces se ven, se editan, se agregan y se quitan.
      interfaces("r1");
      if (document.querySelectorAll("details.subifs").length < 2) { prob.push("el router no ofrece subinterfaces en sus puertos"); }
      teclear("input[aria-label='IP de la subinterfaz g0/0.10']", "192.168.10.254");
      var s10 = puerto("r1", "g0/0").subinterfaces.filter(function (x) { return x.vlan === 10; })[0];
      if (!s10 || s10.ip !== "192.168.10.254") { prob.push("la IP de la subinterfaz no se edita"); }
      teclear("input[aria-label='VLAN de la nueva subinterfaz de g0/0']", "30");
      teclear("input[aria-label='IP de la nueva subinterfaz de g0/0']", "192.168.30.1");
      dentro("button[aria-label='Agregar una subinterfaz a g0/0']").click();
      if (puerto("r1", "g0/0").subinterfaces.length !== 3) { prob.push("no se agregó la subinterfaz de la VLAN 30"); }
      teclear("input[aria-label='VLAN de la nueva subinterfaz de g0/0']", "30");
      dentro("button[aria-label='Agregar una subinterfaz a g0/0']").click();
      if (puerto("r1", "g0/0").subinterfaces.length !== 3) { prob.push("se aceptó una subinterfaz repetida"); }
      dentro("button[aria-label='Quitar la subinterfaz g0/0.30']").click();
      if (puerto("r1", "g0/0").subinterfaces.length !== 2) { prob.push("no se quitó la subinterfaz"); }
      // «Redes IP»: la oficina sana no avisa nada; la IP de otra VLAN en el mismo switch avisa.
      var sana = clonar(ejemploPorId("oficina-vlan").topologia);
      UI.cargarTopologia(sana);
      var listaSana = UI.redesIp();
      if (listaSana.length !== 4 || listaSana.some(function (r) { return r.aviso; })) { prob.push("«Redes IP» avisa algo en la oficina sana"); }
      var r10 = listaSana.filter(function (r) { return r.red === "192.168.10.0"; })[0];
      if (!r10 || r10.vlanes.join(",") !== "10" || !r10.miembros.some(function (m) { return m.interfaz === "g0/0.10"; })) { prob.push("la red de la VLAN 10 no dice su VLAN ni cuenta la subinterfaz del router"); }
      var mezclada = clonar(sana);
      dispEn(mezclada, "pc-ventas2").interfaces[0].ip = "192.168.10.50";
      UI.cargarTopologia(mezclada);
      var avisada = UI.redesIp().filter(function (r) { return r.red === "192.168.10.0"; })[0];
      if (!avisada || (avisada.aviso || "").indexOf("la misma red en dos VLAN") < 0) { prob.push("«Redes IP» no avisa la misma red en dos VLAN"); }
      // El mismo router con la misma red en dos switches distintos es «dos segmentos», no «dos VLAN».
      var dosSwitches = clonar(sana);
      dosSwitches.enlaces = dosSwitches.enlaces.filter(function (e) { return e.id !== "l-wan"; });
      dosSwitches.dispositivos = dosSwitches.dispositivos.filter(function (d) { return d.id !== "nube"; });
      var rr = dispEn(dosSwitches, "r1");
      rr.interfaces[1].ip = "192.168.99.7"; rr.interfaces[1].prefijo = 24; delete rr.interfaces[1].nat; rr.rutas = [];
      var sw9 = clonar(dispEn(dosSwitches, "sw1"));
      sw9.id = "sw9"; sw9.nombre = "SW-9"; sw9.x = 900; sw9.y = 100;
      sw9.interfaces.forEach(function (f) { delete f.vlan; f.mac = null; });
      sw9.interfaces[0].vlan = { modo: "acceso", id: 50 };
      dosSwitches.dispositivos.push(sw9);
      dosSwitches.enlaces.push({ id: "lx", a: { dispositivo: "r1", interfaz: "g0/1" }, b: { dispositivo: "sw9", interfaz: "fa0/1" }, tipo: "ethernet", estado: "up", velocidadMbps: 100, retardoMs: 1 });
      UI.cargarTopologia(dosSwitches);
      var enSegmentos = UI.redesIp().filter(function (r) { return r.red === "192.168.99.0"; })[0];
      if (!enSegmentos || enSegmentos.aviso !== "la misma red en dos segmentos") { prob.push("la misma red en dos switches distintos no avisa «dos segmentos» (dice «" + (enSegmentos && enSegmentos.aviso) + "»)"); }
      // La IP de gestión de un switch en su troncal es de la VLAN nativa: no inventa avisos.
      var conGestion = clonar(sana);
      var troncalSw = dispEn(conGestion, "sw1").interfaces[7];
      troncalSw.ip = "192.168.99.2"; troncalSw.prefijo = 24;
      UI.cargarTopologia(conGestion);
      if (UI.redesIp().some(function (r) { return r.aviso; })) { prob.push("la IP de gestión de un switch en su troncal da avisos falsos"); }
      // La Captura: la etiqueta 802.1Q, [VLAN n] y los filtros.
      var inf = dentro(".siminf");
      if (inf && getComputedStyle(inf).display !== "none") {
        function botonInf(texto) {
          var bs = inf.querySelectorAll("button");
          for (var i = 0; i < bs.length; i++) { if (bs[i].textContent.indexOf(texto) === 0) { return bs[i]; } }
          return null;
        }
        function filas() { return inf.querySelectorAll(".tablacap tbody tr:not(.relleno)"); }
        function filtro(texto) {
          var f = inf.querySelector("input[placeholder^='Filtro']");
          f.value = texto; f.dispatchEvent(new Event("change", { bubbles: true }));
        }
        UI.cargarTopologia(clonar(sana));
        dentro("#sim-tab-inf-captura").click();
        botonInf("Limpiar").click();
        filtro("");
        var cable = inf.querySelector("select");
        if (cable) { cable.value = ""; cable.dispatchEvent(new Event("change", { bubbles: true })); }
        botonInf("Iniciar captura").click();
        var res = Motor.ping(Motor.crearEstado(clonar(sana)), "pc-admin1", "192.168.20.100");
        UI.capturarTramas(res.tramas || []);
        dentro("#sim-tab-inf-simulacion").click();
        dentro("#sim-tab-inf-captura").click();
        var todas = filas();
        if (todas.length !== 4 || !Array.prototype.every.call(todas, function (tr) { return /\[VLAN (10|20)\]/.test(tr.textContent); })) { prob.push("la captura no marca «[VLAN n]» en las cuatro tramas"); }
        filtro("vlan == 20");
        if (filas().length !== 2) { prob.push("el filtro «vlan == 20» no deja 2 tramas (deja " + filas().length + ")"); }
        filtro("vlan==10 && icmp");
        if (filas().length !== 2) { prob.push("el filtro «vlan==10 && icmp» no deja 2 tramas"); }
        filtro("vlan");
        if (filas().length !== 4) { prob.push("el filtro «vlan» no deja las 4 tramas"); }
        if (filas()[0]) { filas()[0].click(); } else { prob.push("la captura no muestra ninguna trama para elegir"); }
        if (inf.textContent.indexOf("802.1Q") < 0 || inf.textContent.indexOf("prioridad 0") < 0) { prob.push("el detalle no tiene la línea 802.1Q"); }
        filtro("");
        botonInf("Limpiar").click();
        var detener = botonInf("Detener");
        if (detener) { detener.click(); }
      }
      if (prob.length === 0) { return fila(58, nombre, true, "El switch y el router se editan con valores válidos e inválidos y con Deshacer; «Redes IP» avisa la misma red en dos VLAN; la Captura muestra [VLAN n], la línea 802.1Q y los filtros vlan."); }
      return fila(58, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(58, nombre, false, "Excepción: " + e.message);
    } finally {
      try { dejarLaCaptura(); } catch (e0) { /* se sigue igual */ }
      try { history.replaceState(null, "", direccion); } catch (e1) { /* se sigue igual */ }
      try { UI.seleccionar(null); UI.cargarTopologia(antes); } catch (e2) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e3) { /* se sigue igual */ }
    }
  }

  /* Bucle de capa 2 (SRE-1770). */
  function crit59() {
    var nombre = "Dos cables entre los mismos switches se avisan como un bucle de capa 2, y el segundo cable queda de respaldo: entra cuando el primero se corta";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    try {
      var prob = [];
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("dos-cables").topologia));
      function cables(patron) {
        return Array.prototype.filter.call(document.querySelectorAll(".enlace"), function (g) { return patron.test(g.getAttribute("aria-label") || ""); });
      }
      function rotulos() {
        return Array.prototype.filter.call(document.querySelectorAll(".enlace text"), function (t) { return /· bucle/.test(t.textContent); });
      }
      // Lo que dice el panel tal como está, sin volver a elegir el equipo.
      function panel() {
        return Array.prototype.map.call(document.querySelectorAll(".simprop .advertencia"), function (a) { return a.textContent; }).join(" ");
      }
      function avisos() {
        UI.seleccionar("sw1");
        document.querySelector("#sim-tab-prop-estado").click();
        return panel();
      }
      // La red como la ve la simulación: el diseño con las fallas en vivo aplicadas.
      function ping() {
        var t = UI.topologiaActual(), cortados = UI.fallasEnVivo().enlaces;
        t.enlaces.forEach(function (e) { if (cortados.indexOf(e.id) >= 0) { e.estado = "down"; } });
        var r = Motor.ping(Motor.crearEstado(t), "pc1", "192.168.1.20");
        return r.exito ? r.tramas[0].enlaces.join(",") : r.diagnostico.codigo;
      }
      var r = rotulos();
      if (r.length !== 2) { prob.push("tendrían que marcarse los dos cables entre los switches (hay " + r.length + ")"); }
      else if (r[0].getAttribute("y") === r[1].getAttribute("y")) { prob.push("los rótulos de los dos cables se pisan"); }
      if (cables(/bucle de capa 2/).length !== 2) { prob.push("el nombre accesible de los dos cables no dice el bucle"); }
      var texto = avisos();
      if (!/Bucle de capa 2/.test(texto) || !/tormenta de broadcast/.test(texto) || !/sin STP/.test(texto) || !/respaldo/.test(texto) || !/no hay agregación/.test(texto)) {
        prob.push("el Estado de SW1 no explica el bucle, la tormenta, el respaldo y que no hay agregación");
      }
      if (ping() !== "a1,c1,a2") { prob.push("el ping no va por el primer cable (" + ping() + ")"); }
      UI.alternarFalla("enlace", "c1");
      if (ping() !== "a1,c2,a2") { prob.push("con el primer cable cortado no entra el segundo (" + ping() + ")"); }
      if (rotulos().length !== 0 || /Bucle de capa 2/.test(avisos())) { prob.push("con un solo cable en servicio sigue avisando el bucle"); }
      UI.alternarFalla("enlace", "c1");
      if (rotulos().length !== 2) { prob.push("al restaurar el cable no vuelve el aviso"); }
      // El panel abierto sigue a las fallas en vivo sin volver a elegir nada.
      avisos();
      UI.alternarFalla("enlace", "c1");
      if (/Bucle de capa 2/.test(panel())) { prob.push("al cortar, el panel Estado abierto sigue avisando el bucle"); }
      avisos();
      UI.alternarFalla("enlace", "c1");
      if (!/Bucle de capa 2/.test(panel())) { prob.push("al restaurar, el panel Estado abierto no vuelve a avisar"); }
      UI.alternarFalla("enlace", "c1");
      var todo = Array.prototype.filter.call(document.querySelectorAll("button"), function (b) { return b.textContent === "Restaurar todo"; })[0];
      if (!todo) { prob.push("no está el botón «Restaurar todo»"); }
      else {
        avisos();
        todo.click();
        if (!/Bucle de capa 2/.test(panel())) { prob.push("con «Restaurar todo», el panel Estado abierto no vuelve a avisar"); }
      }
      UI.seleccionarEnlace("c1");
      UI.alternarFalla("enlace", "c1");
      if (!/Cortado en vivo/.test(panel())) { prob.push("al cortar el cable elegido, sus propiedades no lo dicen"); }
      UI.seleccionarEnlace("c1");
      UI.alternarFalla("enlace", "c1");
      if (/Cortado en vivo/.test(panel())) { prob.push("al restaurar el cable elegido, sus propiedades siguen diciendo que está cortado"); }
      UI.setModo("docente");
      if (/tormenta de broadcast/.test(avisos())) { prob.push("en modo Docente los avisos de configuración tienen que ocultarse"); }
      if (rotulos().length !== 0 || cables(/bucle de capa 2/).length !== 0) { prob.push("en modo Docente el lienzo delata el bucle"); }
      UI.setModo("topologia");
      if (rotulos().length !== 2) { prob.push("al volver a Topología no vuelven las marcas"); }
      // Un laboratorio (una red con objetivos) no delata un bucle plantado.
      var lab = clonar(ejemploPorId("dos-cables").topologia);
      lab.escenario = { fallas: [], objetivos: [{ texto: "PC-1 llega a PC-2", tipo: "ping", origen: "pc1", destino: "192.168.1.20" }] };
      UI.cargarTopologia(lab);
      if (rotulos().length !== 0 || cables(/bucle de capa 2/).length !== 0 || /tormenta de broadcast/.test(avisos())) { prob.push("un laboratorio delata el bucle"); }
      if (prob.length === 0) { return fila(59, nombre, true, "Los dos cables quedan marcados y SW1 avisa la tormenta que habría sin STP; el ping va por el primero, pasa al segundo cuando ése se corta, y entonces el aviso desaparece."); }
      return fila(59, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(59, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.seleccionar(null); UI.cargarTopologia(antes); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  /* La franja que identifica un ejercicio. */
  function crit60() {
    var nombre = "Un laboratorio o un desafío abierto se identifica con una franja de color bajo la barra, en cualquier modo; una red libre no la muestra";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    try {
      var prob = [];
      function franja() {
        var f = document.querySelector(".simcinta");
        return f && f.offsetHeight > 0 ? f : null;
      }
      function abrir(escenario) {
        var t = clonar(ejemploPorId("dos-cables").topologia);
        if (escenario) { t.escenario = escenario; } else { delete t.escenario; }
        UI.cargarTopologia(t);
      }
      var objetivo = { texto: "PC-1 llega a PC-2", tipo: "ping", origen: "pc1", destino: "192.168.1.20" };
      UI.setModo("topologia");
      abrir(null);
      if (franja()) { prob.push("una red sin ejercicio muestra la franja"); }
      abrir({ modo: "docente" });
      if (franja()) { prob.push("un escenario vacío muestra la franja"); }
      abrir({ objetivos: [objetivo] });
      var f = franja();
      if (!f || !/Laboratorio/.test(f.textContent) || !/1 objetivo por cumplir/.test(f.textContent)) { prob.push("el laboratorio no dice que lo es ni cuántos objetivos tiene"); }
      var lineaLab = f ? getComputedStyle(f).borderTopColor : "";
      if (f && parseFloat(getComputedStyle(f).borderTopWidth) < 3) { prob.push("falta la línea de color"); }
      ["subredes", "desafio", "docente", "topologia"].forEach(function (m) {
        UI.setModo(m);
        if (!franja()) { prob.push("la franja desaparece en el modo " + m); }
      });
      abrir({ ejercicio: true, objetivos: [] });
      if (!franja() || !/hay algo roto/.test(franja().textContent)) { prob.push("un laboratorio sólo de fallas no se identifica"); }
      abrir({ modo: "desafio", bloqueBase: "192.168.0.0/16", requerimientos: [{ sector: "Ventas", hosts: 10, dispositivos: ["pc1"] }] });
      f = franja();
      if (!f || !/Desafío VLSM/.test(f.textContent) || !/1 sector para direccionar/.test(f.textContent)) { prob.push("el desafío VLSM no se identifica"); }
      else if (getComputedStyle(f).borderTopColor === lineaLab) { prob.push("el desafío y el laboratorio usan el mismo color"); }
      // Una lista de sectores vacía no es un desafío: la franja nombra el botón que está en pantalla.
      abrir({ requerimientos: [], objetivos: [objetivo] });
      f = franja();
      var botonVerificar = Array.prototype.some.call(document.querySelectorAll(".siminf button"), function (b) { return b.textContent === "Verificar"; });
      if (!f || !/«Verificar»/.test(f.textContent) || !botonVerificar) { prob.push("con la lista de sectores vacía, la franja y el botón no dicen «Verificar»"); }
      var largo = clonar(ejemploPorId("dos-cables").topologia);
      largo.nombre = new Array(80).join("Laboratorio de nombre larguísimo ");
      largo.escenario = { objetivos: [objetivo] };
      UI.cargarTopologia(largo);
      f = franja();
      if (!f || f.offsetHeight > 70) { prob.push("un nombre largo agranda la franja"); }
      var bPres = Array.prototype.filter.call(document.querySelectorAll(".simbarra button"), function (b) { return /^Presentación/.test(b.textContent); })[0];
      bPres.click();
      var como = document.querySelector(".simcinta .como");
      if (!franja()) { prob.push("la franja no se ve en Presentación"); }
      if (como && como.offsetHeight > 0) { prob.push("en Presentación manda a una pestaña que no está a la vista"); }
      bPres.click();
      abrir(null);
      if (franja()) { prob.push("al abrir una red libre la franja queda"); }
      if (prob.length === 0) { return fila(60, nombre, true, "El laboratorio y el desafío muestran su franja, cada uno con su color, y desaparece al abrir una red libre."); }
      return fila(60, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(60, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (document.querySelector(".simraiz.presentacion")) { bPres.click(); } } catch (e0) { /* se sigue igual */ }
      try { UI.cargarTopologia(antes); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  function crit61() {
    var nombre = "Los cables entre los mismos equipos que caerían uno sobre otro se curvan, y cada uno se ve y se elige por separado; los demás quedan rectos";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    var selector = null, vista = "";
    try {
      var prob = [];
      var ids = ["c1", "c2", "c3"];
      // El cable por su rótulo, y su trazo: la última línea del grupo (antes pueden ir el halo y el brillo).
      function grupo(id) {
        return Array.prototype.filter.call(document.querySelectorAll("svg.lienzo g.enlace"), function (g) {
          var t = g.querySelector("text");
          return t && t.textContent.split(" ")[0] === id;
        })[0];
      }
      function trazo(id) { var g = grupo(id), l = g ? g.querySelectorAll("line,polyline") : []; return l.length ? l[l.length - 1] : null; }
      function medio(id) { var t = trazo(id); return t.getPointAtLength(t.getTotalLength() / 2); }
      function toca(nodo, p) { var q = nodo.ownerSVGElement.createSVGPoint(); q.x = p.x; q.y = p.y; return nodo.isPointInStroke(q); }
      UI.setModo("topologia");
      UI.cargarTopologia(clonar(ejemploPorId("dos-cables").topologia));
      if (document.querySelectorAll("svg.lienzo g.enlace polyline").length !== 0) { prob.push("el ejemplo, cuyos cables no se pisan, tiene que seguir con líneas rectas"); }
      // Tres cables por bocas vecinas de la fila de abajo, con los dos switches a la misma altura.
      var red = clonar(ejemploPorId("dos-cables").topologia);
      var base = red.enlaces.filter(function (e) { return e.id === "c1"; })[0];
      red.enlaces = red.enlaces.filter(function (e) { return e.id.charAt(0) !== "c"; });
      ["fa0/6", "fa0/7", "fa0/8"].forEach(function (puerto, k) {
        var e = clonar(base);
        e.id = ids[k]; e.a = { dispositivo: "sw1", interfaz: puerto }; e.b = { dispositivo: "sw2", interfaz: puerto };
        red.enlaces.push(e);
      });
      UI.cargarTopologia(red);
      if (!ids.every(trazo)) { throw new Error("no se encuentran los tres cables en el lienzo"); }
      var pisados = [], cajas = [];
      ids.forEach(function (a) {
        ids.forEach(function (b) { if (a !== b && toca(trazo(b), medio(a))) { pisados.push(a + "/" + b); } });
        cajas.push(grupo(a).querySelector("text").getBBox());
      });
      if (pisados.length) { prob.push("en el medio se pisan: " + pisados.join(", ")); }
      if (trazo("c1").tagName !== "line") { prob.push("el primer cable tendría que seguir recto"); }
      var encimados = cajas.some(function (a, i) {
        return cajas.some(function (b, j) { return j > i && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height; });
      });
      if (encimados) { prob.push("los rótulos de los tres cables se enciman"); }
      // Elegir uno: las asas de sus puntas quedan sobre su propio trazo.
      UI.seleccionarEnlace("c2");
      var asas = document.querySelectorAll("svg.lienzo .asa");
      if (asas.length !== 2 || !Array.prototype.every.call(asas, function (c) { return toca(trazo("c2"), { x: Number(c.getAttribute("cx")), y: Number(c.getAttribute("cy")) }); })) {
        prob.push("las asas del cable elegido no están sobre su trazo");
      }
      // Las franjas de «Dominios» y la imagen exportada siguen la misma curva.
      selector = Array.prototype.filter.call(document.querySelectorAll("select"), function (s) {
        return Array.prototype.some.call(s.options, function (o) { return o.value === "broadcast"; });
      })[0];
      if (!selector) { prob.push("no está el selector de Dominios"); }
      else {
        vista = selector.value;
        selector.value = "broadcast"; selector.dispatchEvent(new Event("change", { bubbles: true }));
        var franjas = document.querySelectorAll("svg.lienzo polyline[stroke-width='14']");
        var cubre = function (lista) { return ["c2", "c3"].filter(function (id) { var m = medio(id); return Array.prototype.some.call(lista, function (f) { return toca(f, m); }); }); };
        if (cubre(franjas).length !== 2) { prob.push("las franjas de dominio no siguen a los dos cables curvados"); }
        selector.value = "redes"; selector.dispatchEvent(new Event("change", { bubbles: true }));
        if (cubre(document.querySelectorAll("svg.lienzo polyline[stroke-width='14']")).length !== 2) { prob.push("las franjas de Redes IP no siguen a los dos cables curvados"); }
        selector.value = vista; selector.dispatchEvent(new Event("change", { bubbles: true }));
      }
      // Las curvas nacen y mueren en sus puertos.
      var sueltas = ["c2", "c3"].filter(function (id) {
        var t = trazo(id);
        return [t.getPointAtLength(0), t.getPointAtLength(t.getTotalLength())].some(function (p) {
          return !Array.prototype.some.call(document.querySelectorAll("svg.lienzo g.nodo"), function (n) {
            var m = /translate\(\s*([-0-9.]+)[ ,]+([-0-9.]+)/.exec(n.getAttribute("transform"));
            return Array.prototype.some.call(n.querySelectorAll("rect.puerto"), function (r) {
              return Math.hypot(Number(m[1]) + Number(r.getAttribute("x")) + 5 - p.x, Number(m[2]) + Number(r.getAttribute("y")) + 5 - p.y) < 2;
            });
          });
        });
      });
      if (sueltas.length) { prob.push("no nacen en un puerto: " + sueltas.join(", ")); }
      // Otras disposiciones: cables corridos a lo largo (en cualquier orden) y curvas hacia un costado o mezcladas con rectos.
      function caso(puertos, otro, cables) {
        var t = clonar(ejemploPorId("dos-cables").topologia);
        var sw = t.dispositivos.filter(function (d) { return d.id === "sw1" || d.id === "sw2"; });
        sw.forEach(function (d) {
          var molde = d.interfaces[0];
          d.interfaces = [];
          for (var n = 1; n <= puertos; n++) { var f = clonar(molde); f.id = "fa0/" + n; d.interfaces.push(f); }
        });
        sw[0].x = 300; sw[0].y = 200; sw[1].x = 300 + otro[0]; sw[1].y = 200 + otro[1];
        t.dispositivos = sw;
        t.enlaces = cables.map(function (c, k) {
          var e = clonar(base);
          e.id = ids[k]; e.a = { dispositivo: "sw1", interfaz: "fa0/" + c[0] }; e.b = { dispositivo: "sw2", interfaz: "fa0/" + c[1] };
          return e;
        });
        UI.cargarTopologia(t);
        var usados = ids.slice(0, cables.length), tapados = 0, encimados = [];
        usados.forEach(function (a, i) {
          usados.forEach(function (b, j) {
            if (i === j) { return; }
            var largo = trazo(a).getTotalLength(), n = 0;
            for (var k = 0; k <= 40; k++) { if (toca(trazo(b), trazo(a).getPointAtLength(largo * k / 40))) { n += 1; } }
            tapados = Math.max(tapados, n / 41);
            var r = grupo(a).querySelector("text").getBBox(), q = grupo(b).querySelector("text").getBBox();
            if (j > i && r.x < q.x + q.width && q.x < r.x + r.width && r.y + 2 < q.y + q.height && q.y + 2 < r.y + r.height) { encimados.push(a + "/" + b); }
          });
        });
        return { tapados: Math.round(tapados * 100), encimados: encimados.join(", ") };
      }
      [["corridos a lo largo", 12, [200, 0], [[12, 12], [7, 7]]],
        ["el largo después del corto", 12, [150, 0], [[1, 1], [2, 6]]],
        ["el corto después del largo", 12, [150, 0], [[2, 6], [1, 1]]]].forEach(function (c) {
        var r = caso(c[1], c[2], c[3]);
        if (r.tapados >= 40) { prob.push(c[0] + ": un cable tapa el " + r.tapados + " % del otro"); }
      });
      [["curva hacia un costado", 8, [10, 150], [[3, 8], [4, 7]]],
        ["dos filas de bocas", 8, [200, 0], [[5, 5], [1, 1], [2, 2]]]].forEach(function (c) {
        var r = caso(c[1], c[2], c[3]);
        if (r.encimados) { prob.push(c[0] + ": se enciman los rótulos de " + r.encimados); }
      });
      UI.cargarTopologia(red);
      var imagen = UI.imagenSvg();
      if ((String(imagen || "").match(/<polyline/g) || []).length < 2) { prob.push("la imagen exportada no lleva las curvas"); }
      if (prob.length === 0) { return fila(61, nombre, true, "Con tres cables por bocas vecinas, el primero va recto y los otros dos se curvan a cada lado; las asas, las franjas de dominios y la imagen los siguen, y el ejemplo de dos cables queda como estaba."); }
      return fila(61, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(61, nombre, false, "Excepción: " + e.message);
    } finally {
      try { if (selector) { selector.value = vista; selector.dispatchEvent(new Event("change", { bubbles: true })); } } catch (e0) { /* se sigue igual */ }
      try { UI.cargarTopologia(antes); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  function crit62() {
    var nombre = "La velocidad de un enlace Ethernet sale de sus puertos: el tope se elige en Interfaces, el panel del cable dice quién la limita y cambia con el hub, con una falla en vivo y con Deshacer";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    try {
      var prob = [];
      function dentro(selector) { return document.querySelector(selector); }
      function equipo(id) { return UI.topologiaActual().dispositivos.filter(function (d) { return d.id === id; })[0]; }
      function puerto(id, p) { return ifaceEn(equipo(id), p); }
      function interfaces(id) { UI.seleccionar(id); dentro("#sim-tab-prop-ifs").click(); }
      function selector(p) { return dentro(".simprop select[aria-label='Velocidad del puerto " + p + "']"); }
      function opciones(s) { return s ? Array.prototype.map.call(s.options, function (o) { return o.textContent; }) : null; }
      function elegir(s, v) { if (s) { s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); } }
      function panel() { return dentro(".simprop").textContent; }
      function cable(id) { UI.seleccionar(null); UI.seleccionarEnlace(id); return panel(); }
      function dice(donde, texto, partes) {
        var faltan = partes.filter(function (p) { return texto.indexOf(p) < 0; });
        if (faltan.length) { prob.push(donde + ": falta «" + faltan.join("», «") + "»"); }
      }
      function cartel(nodo) {
        if (!nodo) { return ""; }
        nodo.dispatchEvent(new FocusEvent("focus"));
        var t = dentro(".simraiz .tooltip"), texto = t ? t.textContent : "";
        nodo.dispatchEvent(new FocusEvent("blur"));
        return texto;
      }
      function boca(id, p) { return dentro("svg.lienzo rect.puerto[aria-label^='" + id + ":" + p + ",']"); }
      function trazoDe(e) {
        var rotulo = (e.nombre && e.nombre.trim()) || e.id;
        return Array.prototype.filter.call(document.querySelectorAll("svg.lienzo g.enlace"), function (g) {
          var t = g.querySelector("text");
          return t && t.textContent.indexOf(rotulo) === 0;
        })[0];
      }
      function enlaceDe(id) { return UI.topologiaActual().enlaces.filter(function (e) { return e.id === id; })[0]; }
      UI.setModo("topologia");
      UI.seleccionar(null);
      UI.cargarTopologia(clonar(ejemploPorId("velocidad-enlace").topologia));
      // En Interfaces: un selector por puerto de cobre, texto fijo en la fibra y en el hub.
      interfaces("pc3");
      if (String(opciones(selector("eth0"))) !== "Automática (hasta 1 Gbps),Hasta 100 Mbps,Hasta 10 Mbps" || selector("eth0").value !== "") { prob.push("la PC no ofrece Automática (hasta 1 Gbps), Hasta 100 Mbps y Hasta 10 Mbps"); }
      interfaces("sw1");
      if (String(opciones(selector("fa0/1"))) !== "Automática (hasta 100 Mbps),Hasta 10 Mbps") { prob.push("el puerto del switch no ofrece Automática (hasta 100 Mbps) y Hasta 10 Mbps"); }
      if (selector("fib0")) { prob.push("la fibra no lleva tope de velocidad"); }
      interfaces("h1");
      if (document.querySelector(".simprop select[aria-label^='Velocidad del puerto']") || panel().indexOf("Velocidad: 100 Mbps") < 0) { prob.push("el hub tiene que decir 100 Mbps sin selector"); }
      // El panel del cable: a cuánto anda, quién lo limita y cuánto tarda una trama.
      dice("PC-1 al switch", cable("l1"), ["Velocidad: 100 Mbps", "La limita fa0/1 de SW1", "1500 bytes", "120 µs", "latencia"]);
      dice("entre dos PC", cable("l6"), ["Velocidad: 1 Gbps", "Las dos puntas llegan a 1 Gbps", "12 µs"]);
      dice("en el hub", cable("l4"), ["Velocidad: 10 Mbps", "Un hub repite bits", "eth0 de PC-6", "Hasta 10", "1,2 ms"]);
      // Elegir un tope cambia el cable sin cortarlo, y Deshacer lo devuelve.
      interfaces("pc3");
      elegir(selector("eth0"), "10");
      if (puerto("pc3", "eth0").velocidadMbps !== 10) { prob.push("elegir «Hasta 10» no queda en el puerto"); }
      if (!selector("eth0") || selector("eth0").value !== "10") { prob.push("el selector no muestra el tope elegido"); }
      if (cartel(boca("pc3", "eth0")).indexOf("hasta 10 Mbps") < 0) { prob.push("el cartel del puerto no muestra el tope"); }
      dice("con tope", cable("l6"), ["Velocidad: 10 Mbps", "La limita eth0 de PC-3", "Hasta 10"]);
      if (enlaceDe("l6").estado !== "up") { prob.push("elegir un tope cortó el cable"); }
      dentro(".simtools [data-h=deshacer]").click();
      if (puerto("pc3", "eth0").velocidadMbps !== undefined) { prob.push("Deshacer no devuelve el puerto a Automática"); }
      dice("tras deshacer", cable("l6"), ["Velocidad: 1 Gbps"]);
      interfaces("pc6");
      elegir(selector("eth0"), "");
      if (puerto("pc6", "eth0").velocidadMbps !== undefined) { prob.push("Automática tiene que quitar el tope"); }
      dice("hub sin el lento", cable("l4"), ["Velocidad: 100 Mbps", "Un hub repite bits", "100 Mbps del hub"]);
      dentro(".simtools [data-h=deshacer]").click();
      // Una falla en vivo cambia el panel abierto, sin volver a elegir el cable.
      cable("l4");
      UI.alternarFalla("enlace", "l5");
      dice("con el cable lento cortado", panel(), ["Velocidad: 100 Mbps"]);
      dice("el cable cortado", cable("l5"), ["Velocidad: sin enlace"]);
      if (panel().indexOf("1500 bytes") >= 0) { prob.push("sin enlace no hay tiempo de transmisión"); }
      if (cartel(trazoDe(enlaceDe("l5"))).indexOf("sin enlace") < 0) { prob.push("el cartel del cable cortado no dice sin enlace"); }
      UI.alternarFalla("enlace", "l5");
      cable("l4");
      UI.alternarFalla("equipo", "pc6");
      dice("con la PC lenta apagada", panel(), ["Velocidad: 100 Mbps"]);
      UI.alternarFalla("equipo", "pc6");
      dice("con todo repuesto", panel(), ["Velocidad: 10 Mbps"]);
      cable("l6");
      var estado = Array.prototype.filter.call(document.querySelectorAll(".simprop select"), function (s) { return String(Array.prototype.map.call(s.options, function (o) { return o.value; })) === "up,down"; })[0];
      elegir(estado, "down");
      dice("al dar de baja el cable", panel(), ["Velocidad: sin enlace"]);
      dentro(".simtools [data-h=deshacer]").click();
      if (cartel(trazoDe(enlaceDe("l1"))).indexOf("velocidad 100 Mbps") < 0) { prob.push("el cartel del cable no dice su velocidad"); }
      if (cartel(boca("sw1", "fa0/1")).indexOf("hasta 100 Mbps") < 0) { prob.push("el cartel del puerto no dice su máximo"); }
      // Un cable nuevo no guarda la velocidad: se calcula.
      var red = clonar(ejemploPorId("velocidad-enlace").topologia);
      red.enlaces = red.enlaces.filter(function (e) { return e.id !== "l6"; });
      UI.seleccionar(null);
      UI.cargarTopologia(red);
      boca("pc3", "eth0").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      boca("pc4", "eth0").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      var nuevo = UI.topologiaActual().enlaces[UI.topologiaActual().enlaces.length - 1];
      if (UI.topologiaActual().enlaces.length !== red.enlaces.length + 1 || nuevo.velocidadMbps !== undefined) { prob.push("un cable de cobre nuevo guarda una velocidad"); }
      else { dice("cable nuevo", cable(nuevo.id), ["Velocidad: 1 Gbps"]); }
      dentro("svg.lienzo").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      // Todos los ejemplos, y un archivo sin el dato: ningún cable dice «undefined».
      var mudos = [], vistos = { gpon: 0, radio: 0 };
      var redes = Escenarios.EJEMPLOS.map(function (x) { return [x.id, clonar(x.topologia)]; });
      var vieja = clonar(ejemploPorId("velocidad-enlace").topologia);
      vieja.enlaces.forEach(function (e) { delete e.velocidadMbps; });
      redes.push(["sin el dato", vieja]);
      redes.forEach(function (par) {
        UI.seleccionar(null);
        UI.cargarTopologia(par[1]);
        UI.topologiaActual().enlaces.forEach(function (e) {
          var texto = cable(e.id), globo = cartel(trazoDe(e));
          if (/undefined|NaN|null Mbps/.test(texto + globo) || !/Velocidad: |GPON: /.test(texto)) { mudos.push(par[0] + "/" + e.id); }
          if (e.estado === "up" && Motor.esCablePon(UI.topologiaActual(), e)) {
            vistos.gpon += 1;
            if (par[0] === "gpon") { dice("cable GPON " + e.id, texto, ["GPON: 2,5 Gbps de bajada y 1,25 de subida, compartidos"]); dice("cartel GPON " + e.id, globo, ["GPON: 2,5 Gbps de bajada y 1,25 de subida, compartidos"]); }
          }
          if (e.tipo === "wireless" && e.estado === "up") {
            vistos.radio += 1;
            if (!/Velocidad: \d/.test(texto)) { mudos.push(par[0] + "/" + e.id + " (radio)"); }
          }
        });
      });
      if (mudos.length) { prob.push("cables sin velocidad legible: " + mudos.slice(0, 6).join(", ") + (mudos.length > 6 ? " y " + (mudos.length - 6) + " más" : "")); }
      if (!vistos.gpon || !vistos.radio) { prob.push("los ejemplos no permitieron probar GPON y radio"); }
      if (prob.length === 0) { return fila(62, nombre, true, "En el ejemplo, la PC elige hasta 1000, 100 o 10 y el switch hasta 100 o 10; el panel dice quién limita, el hub anda a la del más lento, las fallas y Deshacer se ven al momento y ningún cable de los ejemplos queda sin velocidad."); }
      return fila(62, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(62, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.seleccionar(null); UI.cargarTopologia(antes); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  function crit63() {
    var nombre = "La tecnología del cobre, el módulo de la fibra y el estándar del Wi-Fi se eligen por puerto, con Deshacer: el cable anda a la menor punta, en Mbps o Gbps, y el panel dice cuál la limita";
    var previo = modoActualDom();
    var antes = UI.topologiaActual();
    try {
      var prob = [];
      function dentro(selector) { return document.querySelector(selector); }
      function equipo(id) { return UI.topologiaActual().dispositivos.filter(function (d) { return d.id === id; })[0]; }
      function puerto(id, p) { return ifaceEn(equipo(id), p); }
      function interfaces(id) { UI.seleccionar(null); UI.seleccionar(id); dentro("#sim-tab-prop-ifs").click(); }
      function selector(tipo, p) { return dentro(".simprop select[aria-label='" + tipo + " del puerto " + p + "']"); }
      function opciones(s) { return s ? Array.prototype.map.call(s.options, function (o) { return o.textContent; }).join(" | ") : "(no hay)"; }
      function elegir(s, v) { if (s) { s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); } }
      function panel() { return dentro(".simprop").textContent; }
      function cable(id) { UI.seleccionar(null); UI.seleccionarEnlace(id); return panel(); }
      function deshacer() { dentro(".simtools [data-h=deshacer]").click(); }
      function dice(donde, texto, partes) {
        var faltan = partes.filter(function (p) { return texto.indexOf(p) < 0; });
        if (faltan.length) { prob.push(donde + ": falta «" + faltan.join("», «") + "»"); }
      }
      function igual(donde, obtenido, esperado) { if (obtenido !== esperado) { prob.push(donde + ": «" + obtenido + "» y tendría que ser «" + esperado + "»"); } }
      function sinCosteado() {
        var n = dentro(".simprop");
        return n.scrollWidth <= n.clientWidth + 1;
      }
      UI.setModo("topologia");
      UI.seleccionar(null);
      UI.cargarTopologia(clonar(ejemploPorId("velocidad-enlace").topologia));
      // Los selectores de cada medio, con sus textos.
      interfaces("pc3");
      igual("tecnología de la PC", opciones(selector("Tecnología", "eth0")),
        "De fábrica (Gigabit Ethernet, 1 Gbps) | Fast Ethernet (100 Mbps) | 2,5 Gigabit (2,5 Gbps) | 5 Gigabit (5 Gbps) | 10 Gigabit (10 Gbps)");
      igual("velocidad de la PC", opciones(selector("Velocidad", "eth0")), "Automática (hasta 1 Gbps) | Hasta 100 Mbps | Hasta 10 Mbps");
      if (!sinCosteado()) { prob.push("el panel de Interfaces de la PC se desplaza de costado"); }
      interfaces("sw1");
      igual("tecnología del switch", opciones(selector("Tecnología", "fa0/3")).split(" | ")[0], "De fábrica (Fast Ethernet, 100 Mbps)");
      igual("velocidad del switch", opciones(selector("Velocidad", "fa0/3")), "Automática (hasta 100 Mbps) | Hasta 10 Mbps");
      igual("módulo de la fibra", opciones(selector("Módulo", "fib0")), "De fábrica (SFP, 1 Gbps) | SFP+, 10 Gbps");
      igual("el módulo elegido", selector("Módulo", "fib0") && selector("Módulo", "fib0").value, "10000");
      if (selector("Velocidad", "fib0")) { prob.push("la fibra no lleva tope de velocidad"); }
      if (!sinCosteado()) { prob.push("el panel de Interfaces del switch se desplaza de costado"); }
      interfaces("ap1");
      igual("estándar del punto de acceso", opciones(selector("Estándar Wi-Fi", "wlan0")),
        "De fábrica (802.11g, 54 Mbps) | 802.11b (11 Mbps) | 802.11n (300 Mbps) | 802.11ac (867 Mbps) | 802.11ax (1,2 Gbps)");
      if (selector("Velocidad", "wlan0")) { prob.push("el Wi-Fi no lleva tope de velocidad"); }
      interfaces("h1");
      if (dentro(".simprop select[aria-label$='del puerto fa0/1']") || panel().indexOf("Velocidad: 100 Mbps") < 0) { prob.push("el hub tiene que decir 100 Mbps y no ofrecer nada para elegir"); }
      // La fibra: de 10 Gbps entre los switches, y con el módulo de fábrica en una punta, a 1 Gbps.
      dice("fibra de 10 Gbps", cable("l7"), ["Velocidad: 10 Gbps", "Las dos puntas llegan a 10 Gbps", "1,2 µs", "la fibra no negocia"]);
      interfaces("sw2");
      elegir(selector("Módulo", "fib0"), "");
      if (puerto("sw2", "fib0").maxMbps !== undefined) { prob.push("el módulo de fábrica tiene que borrar el campo"); }
      dice("fibra con un módulo de fábrica", cable("l7"), ["Velocidad: 1 Gbps", "La limita fib0 de SW2, con módulo SFP de 1 Gbps"]);
      deshacer();
      dice("tras deshacer el módulo", cable("l7"), ["Velocidad: 10 Gbps"]);
      // El cobre: switch gigabit, y la tecnología de fábrica.
      dice("PC-7 en el switch gigabit", cable("l8"), ["Velocidad: 1 Gbps", "Las dos puntas llegan a 1 Gbps"]);
      interfaces("sw2");
      elegir(selector("Tecnología", "fa0/1"), "");
      dice("switch con la tecnología de fábrica", cable("l8"), ["Velocidad: 100 Mbps", "La limita fa0/1 de SW2, de tecnología Fast Ethernet (100 Mbps)"]);
      deshacer();
      // Wi-Fi: el cliente 802.11n limita; con 802.11ax limita el AP 802.11ac.
      dice("Wi-Fi", cable("l10"), ["Velocidad: 300 Mbps", "La limita wlan0 de PC-8, de estándar 802.11n (300 Mbps)", "teóricas"]);
      interfaces("pc8");
      elegir(selector("Estándar Wi-Fi", "wlan0"), "1201");
      dice("Wi-Fi con 802.11ax", cable("l10"), ["Velocidad: 867 Mbps", "La limita wlan0 de AP-1, de estándar 802.11ac (867 Mbps)"]);
      deshacer();
      dice("tras deshacer el estándar", cable("l10"), ["Velocidad: 300 Mbps"]);
      // 10 Gigabit en las dos PC directas, y un tope.
      interfaces("pc3");
      elegir(selector("Tecnología", "eth0"), "10000");
      dice("sólo una punta de 10 Gigabit", cable("l6"), ["Velocidad: 1 Gbps", "La limita eth0 de PC-4, de tecnología Gigabit Ethernet (1 Gbps)"]);
      interfaces("pc4");
      elegir(selector("Tecnología", "eth0"), "10000");
      dice("las dos de 10 Gigabit", cable("l6"), ["Velocidad: 10 Gbps", "Las dos puntas llegan a 10 Gbps", "1,2 µs"]);
      interfaces("pc3");
      igual("topes de una PC de 10 Gigabit", opciones(selector("Velocidad", "eth0")),
        "Automática (hasta 10 Gbps) | Hasta 5 Gbps | Hasta 2,5 Gbps | Hasta 1 Gbps | Hasta 100 Mbps | Hasta 10 Mbps");
      elegir(selector("Velocidad", "eth0"), "5000");
      dice("con un tope de 5 Gbps", cable("l6"), ["Velocidad: 5 Gbps", "La limita eth0 de PC-3, que tiene elegido «Hasta 5 Gbps»", "2,4 µs"]);
      // Bajar la tecnología bajo el tope: el tope sigue guardado y no tiene efecto.
      interfaces("pc3");
      if (Array.prototype.some.call(selector("Tecnología", "eth0").options, function (o) { return o.value === "1000"; })) { prob.push("la tecnología de fábrica no se repite en la lista"); }
      elegir(selector("Tecnología", "eth0"), "");
      if (puerto("pc3", "eth0").maxMbps !== undefined) { prob.push("elegir la tecnología de fábrica tiene que borrar el campo"); }
      igual("velocidad con la tecnología bajada", selector("Velocidad", "eth0").value, "");
      dice("con la tecnología bajada", cable("l6"), ["Velocidad: 1 Gbps"]);
      if (puerto("pc3", "eth0").velocidadMbps !== 5000) { prob.push("el tope guardado se tendría que conservar"); }
      // Cambiar el medio de un puerto borra lo que no corresponde.
      var r8 = clonar(ejemploPorId("router-8").topologia);
      var libre = r8.dispositivos.filter(function (d) { return d.id === "r1"; })[0].interfaces.filter(function (f) {
        return f.medio === "ethernet" && !r8.enlaces.some(function (e) { return (e.a.dispositivo === "r1" && e.a.interfaz === f.id) || (e.b.dispositivo === "r1" && e.b.interfaz === f.id); });
      })[0];
      if (!libre) { prob.push("no hay un puerto libre para probar el cambio de medio"); }
      else {
        libre.maxMbps = 10000; libre.velocidadMbps = 100;
        UI.seleccionar(null); UI.cargarTopologia(r8);
        interfaces("r1");
        elegir(dentro(".simprop select[aria-label='Medio del puerto " + libre.id + "']"), "wireless");
        if (puerto("r1", libre.id).maxMbps !== undefined || puerto("r1", libre.id).velocidadMbps !== undefined) { prob.push("cambiar el medio de un puerto tiene que borrar su capacidad y su tope"); }
        dice("tras el cambio de medio", panel(), ["Estándar Wi-Fi"]);
      }
      // La Ayuda cuenta lo que se simplifica de la velocidad.
      dentro("#sim-tab-inf-ayuda").click();
      if (!dentro(".siminf") || dentro(".siminf").textContent.indexOf("Velocidad de los enlaces:") < 0) { prob.push("la Ayuda no lista la simplificación de la velocidad"); }
      dentro("#sim-tab-inf-simulacion").click();
      if (prob.length === 0) { return fila(63, nombre, true, "En el ejemplo, la fibra va a 10 Gbps o a 1 Gbps con un módulo de fábrica, el cobre a 1 Gbps, 5 o 10 Gbps según tecnología y tope, y el Wi-Fi a 300 o 867 Mbps según el estándar; cada cambio se deshace y el panel dice quién limita."); }
      return fila(63, nombre, false, "Falla: " + prob.join("; ") + ".");
    } catch (e) {
      return fila(63, nombre, false, "Excepción: " + e.message);
    } finally {
      try { UI.seleccionar(null); UI.cargarTopologia(antes); } catch (e1) { /* se sigue igual */ }
      try { UI.setModo(previo); } catch (e2) { /* se sigue igual */ }
    }
  }

  var CRITERIOS_TECNICOS = [crit01, crit09, crit10, crit11, crit13, crit14, crit15, crit16, crit24, crit25, crit26, crit27, crit28, crit30, crit32, crit33, crit34, crit36, crit38, crit39, crit40, crit42, crit43, crit45, crit46, crit47, crit48, crit49, crit50, crit51, crit52, crit53, crit54, crit55, crit56, crit58, crit60, crit61, crit62, crit63];

  function correr(opciones) {
    var tecnico = !!(opciones && opciones.tecnico);
    if (typeof Red === "undefined" || typeof Motor === "undefined" ||
        typeof Escenarios === "undefined" || typeof UI === "undefined") {
      try {
        document.getElementById("app").innerHTML =
          "<p style='font-family:system-ui;padding:20px'>Falta una capa: el ensamblado quedó incompleto " +
          "(revisá que los cinco bloques script estén pegados en orden). El autotest no puede correr.</p>";
      } catch (e) {
        /* se sigue igual */
      }
      return { total: 0, pasadas: 0, resultados: [], detalleCapas: "capas faltantes", fallos: 0 };
    }
    // Con una ventana abierta las teclas son suyas y los criterios de teclado fallarían.
    try {
      var abiertas = document.querySelectorAll("dialog.acerca[open] button.cerraracerca, dialog.confirmar[open] button.cancelar");
      // (la ventana de «Exportar imagen» también es un dialog.confirmar)
      for (var ab = 0; ab < abiertas.length; ab++) { abiertas[ab].click(); }
    } catch (e) { /* se sigue igual */ }
    var respaldoTopo = null;
    var respaldoModo = "topologia";
    var teniaUI = true;
    try {
      respaldoModo = modoActualDom();
    } catch (e) {
      respaldoModo = "topologia";
    }
    try {
      if (teniaUI) {
        respaldoTopo = UI.topologiaActual();
      }
    } catch (e) {
      respaldoTopo = null;
    }
    /* Las animaciones se pausan envolviendo los dibujos: se restauran al salir. */
    var originalPing = UI ? UI.animarPing : null;
    var originalDhcp = UI ? UI.animarDhcp : null;
    try {
      if (UI) {
        UI.animarPing = function () { /* autotest sin animaciones */ };
        UI.animarDhcp = function () { /* autotest sin animaciones */ };
      }
    } catch (e) {
      /* si no se puede envolver, se sigue igual */
    }

    var resultados = [];
    var pasadasCapas = 0;
    var totalCapas = 0;
    var detalleCapas = "";
    if (tecnico) {
      try {
        var r1 = Red.autopruebas();
        var r2 = Motor.autopruebas();
        var r3 = Escenarios.autopruebas();
        totalCapas = r1.total + r2.total + r3.total;
        pasadasCapas = r1.pasadas + r2.pasadas + r3.pasadas;
        var fallosCapas = r1.fallos.concat(r2.fallos).concat(r3.fallos).slice(0, 8);
        detalleCapas = "Capas 1–3: " + pasadasCapas + "/" + totalCapas + " pruebas internas." +
          (fallosCapas.length ? " Primeros fallos: " + fallosCapas.map(function (f) { return f.nombre; }).join(" | ") + "." : " Sin fallos internos.");
      } catch (e) {
        detalleCapas = "No se pudieron correr las autopruebas internas: " + e.message;
      }
    }

    // Varios criterios tocan el botón de tema, y probar no es elegir: la preferencia se repone al final.
    var temaPrevio = leerTema();
    try {
      (tecnico ? CRITERIOS_DIDACTICOS.concat(CRITERIOS_TECNICOS) : CRITERIOS_DIDACTICOS).forEach(function (crit) {
        resultados.push(crit());
      });
    } finally {
      reponerTema(temaPrevio);
      if (!tecnico) {
        /* Sin los criterios técnicos, los números del informe van corridos. */
        resultados.forEach(function (r, i) { r.n = i + 1; });
      }
      try {
        if (UI) {
          if (originalPing) {
            UI.animarPing = originalPing;
          }
          if (originalDhcp) {
            UI.animarDhcp = originalDhcp;
          }
        }
      } catch (e) {
        /* se sigue igual */
      }
      try {
        if (teniaUI && respaldoTopo) {
          UI.cargarTopologia(respaldoTopo);
          UI.setModo(respaldoModo);
        }
      } catch (e) {
        /* no se pierde el trabajo: ya se trabajó sobre copias */
      }
    }

    var pasadas = 0;
    resultados.forEach(function (r) {
      if (r.pasa) {
        pasadas += 1;
      }
    });
    /* Fallos primero para leer rápido qué arreglar. */
    var ordenados = resultados.slice().sort(function (a, b) {
      if (a.pasa === b.pasa) {
        return a.n - b.n;
      }
      return a.pasa ? 1 : -1;
    });
    var salida = {
      tecnico: tecnico,
      total: totalCapas + resultados.length,
      pasadas: pasadasCapas + pasadas,
      resultados: ordenados,
      detalleCapas: detalleCapas,
      fallos: totalCapas + resultados.length - (pasadasCapas + pasadas)
    };
    try {
      if (UI && UI.registrar) {
        UI.registrar("autotest", "Autotest " + salida.pasadas + "/" + salida.total + ". " + detalleCapas);
      }
    } catch (e) {
      /* se sigue igual */
    }
    mostrarInforme(salida);
    return salida;
  }

  function cablearBoton() {
    try {
      var barra = document.querySelector(".siminf .tabs");
      if (!barra || document.querySelector("[data-boton-autotest5]")) {
        return;
      }
      var b = document.createElement("button");
      b.setAttribute("data-boton-autotest5", "1");
      b.textContent = "Autotest";
      b.title = "Comprueba que el simulador resuelve bien casos de la materia (máscaras, rutas, DHCP, VLSM) sin perder el trabajo cargado";
      b.addEventListener("click", function () {
        correr();
      });
      barra.appendChild(b);
    } catch (e) {
      /* el objeto Autotest queda igual disponible por consola */
    }
  }

  function arrancar() {
    if (typeof Red === "undefined" || typeof Motor === "undefined" ||
        typeof Escenarios === "undefined" || typeof UI === "undefined") {
      document.getElementById("app").innerHTML =
        "<p style='font-family:system-ui;padding:20px'>Falta una capa: el ensamblado quedó incompleto " +
        "(revisá que los cinco bloques script estén pegados en orden).</p>";
      return;
    }
    /* Se arranca con el lienzo vacío: los ejemplos están en «Ejemplos…» y
     * el trabajo de la sesión anterior se ofrece desde el lienzo. */
    UI.iniciar(document.getElementById("app"), {
      version: 1, nombre: "Red nueva", dispositivos: [], enlaces: [], escenario: null
    });
    cablearBoton();
    /* La capa 4 reconstruye la franja inferior en cada render: el observador
     * repone el botón si un repintado lo barre. No toca ninguna capa. */
    try {
      var raiz = document.getElementById("app");
      if (raiz && typeof MutationObserver !== "undefined") {
        var obs = new MutationObserver(function () {
          if (!document.querySelector("[data-boton-autotest5]")) {
            cablearBoton();
          }
        });
        obs.observe(raiz, { childList: true, subtree: true });
      }
    } catch (e) {
      /* sin observador el botón igual queda tras el arranque */
    }
  }

  return {
    correr: correr,
    arrancar: arrancar
  };
})();

if (typeof window !== "undefined") {
  window.Autotest = Autotest;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      Autotest.arrancar();
    });
  } else {
    Autotest.arrancar();
  }
}
