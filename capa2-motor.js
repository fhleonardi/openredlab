/* capa2-motor.js — Capa 2: simulación y diagnóstico.
 *
 * Objeto global `Motor` con las firmas del §5 del BASE.
 * JavaScript vanilla, sin DOM, sin dependencias. Usa el objeto global `Red`
 * de la capa 1 para toda la aritmética de direccionamiento: acá no se
 * calcula ninguna máscara, red ni broadcast a mano.
 *
 * Idea central: lo que se enseña no es que el ping ande, sino por qué no anda.
 * Por eso `ping` devuelve los pasos ejecutados uno por uno y un diagnóstico
 * del catálogo D01–D37 con las direcciones concretas del caso.
 */

var Motor = (function () {
  "use strict";

  // Alcance máximo del enlace inalámbrico, en las mismas unidades que las
  // coordenadas x/y del lienzo. Es configurable: la capa 4 puede leerlo para
  // el tooltip y la prueba puede ajustarlo. Por defecto 250.
  var UMBRAL_WIRELESS = 250;

  // Tiempo de vida de las entradas ARP y MAC, en milisegundos.
  var VIDA_ARP_MS = 300000;
  var VIDA_MAC_MS = 300000;

  // TTL con el que sale cada paquete, como en un equipo real. Cada router le
  // resta uno; al llegar a 0 se descarta (y eso corta los bucles de rutas).
  var TTL_INICIAL = 64;

  // Las capas en las que ocurre cada paso del ping, en los dos modelos que
  // usa la materia: OSI y TCP/IP de cinco capas (como Stallings).
  var CAPAS = {
    1: { osi: "Física", tcpip: "Física", pdu: "bits" },
    2: { osi: "Enlace", tcpip: "Acceso a la red", pdu: "trama" },
    3: { osi: "Red", tcpip: "Internet", pdu: "paquete" },
    4: { osi: "Transporte", tcpip: "Transporte", pdu: "segmento" },
    7: { osi: "Aplicación", tcpip: "Aplicación", pdu: "mensaje" }
  };

  /* ---------------- Catálogo de diagnósticos ----------------
   * Cada entrada tiene un título corto, una explicación en lenguaje de aula
   * (qué pasó y por qué impide el ping, con los nombres visibles de los
   * equipos y las direcciones concretas) y una sugerencia de dónde mirar,
   * nunca la respuesta directa. La sugerencia puede depender del contexto. */

  function valor(dato, porDefecto) {
    return dato === undefined || dato === null || dato === "" ? porDefecto : dato;
  }

  // «PC-1 tiene esa IP, pero está apagado»: lo que explica un ARP sin respuesta cuando se sabe.
  function porqueNoResponde(apagado) {
    return apagado.nombre + " tiene esa IP, pero " +
      (apagado.puerto ? "su puerto " + apagado.puerto + " está deshabilitado." : "está apagado.");
  }

  function comoEncender(apagado) {
    return apagado.puerto
      ? "Habilitá el puerto " + apagado.puerto + " de " + apagado.nombre + " en la pestaña Interfaces."
      : "Encendé " + apagado.nombre + " (pestaña Configuración, casilla «Encendido»). Si lo apagaste en vivo, usá «Restaurar todo».";
  }

  var CATALOGO = {
    D01: {
      titulo: "El equipo está apagado o su interfaz está deshabilitada",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var puerto = ctx.interfaz && ctx.interfaz !== "?" ? "su puerto " + ctx.interfaz + " está deshabilitado" : "su interfaz está deshabilitada";
        return valor(ctx.origen, "El equipo") + " no puede enviar ni recibir nada: está apagado o " + puerto + ".";
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return "Encendé el equipo y habilitá " + (ctx.interfaz && ctx.interfaz !== "?" ? ctx.interfaz : "la interfaz") +
          " en la pestaña Interfaces.";
      }
    },
    D02: {
      titulo: "No hay conexión física",
      explicacion: function (ctx) {
        ctx = ctx || {};
        if (ctx.interfaz === "bridge") {
          return "Ningún puerto del bridge de " + valor(ctx.origen, "el equipo") + " tiene un cable activo: sin conexión física no sale ningún paquete.";
        }
        return "El puerto " + valor(ctx.interfaz, "?") + " de " + valor(ctx.origen, "el equipo") +
          " no tiene un cable conectado, o el cable está marcado como caído. Sin conexión física no sale ningún paquete.";
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        if (ctx.interfaz === "bridge") {
          return "Conectá un cable a uno de los puertos del bridge o, si ya hay uno, seleccionalo y ponelo en estado activo.";
        }
        return "Conectá un cable a " + valor(ctx.interfaz, "ese puerto") +
          " o, si ya hay uno, seleccionalo y ponelo en estado activo.";
      }
    },
    D03: {
      titulo: "El cable no corresponde a los puertos",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.cable, "Ese cable") + valor(ctx.tipoCable, "") + ", pero une un puerto " +
          valor(ctx.medioA, "?") + " con uno " + valor(ctx.medioB, "?") +
          ". Cada puerto acepta un solo tipo de cable: de cobre, de fibra o inalámbrico.";
      },
      sugerencia: "Usá un cable del mismo tipo que los dos puertos, o conectalo a otro puerto."
    },
    D04: {
      titulo: "El equipo no tiene dirección IP",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "El puerto " + valor(ctx.interfaz, "?") + " de " + valor(ctx.origen, "el equipo") +
          " no tiene dirección IP: sin una IP de origen no se puede armar el paquete.";
      },
      sugerencia: "Configurá una IP en la pestaña Configuración, o elegí el modo DHCP."
    },
    D05: {
      titulo: "La máscara no es válida",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "La máscara configurada en " + valor(ctx.origen, "el equipo") + " no es válida (prefijo " +
          valor(ctx.prefijo, "?") + "), así que no se puede calcular a qué red pertenece.";
      },
      sugerencia: "Corregí la máscara en la pestaña Configuración: el prefijo va de 0 a 32."
    },
    D06: {
      titulo: "Esa IP no se puede asignar a un equipo",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var red = valor(ctx.red, "?") + "/" + valor(ctx.prefijo, "?");
        if (ctx.rol === "dirección de broadcast") {
          return valor(ctx.ip, "Esa IP") + " es la dirección de broadcast de " + red +
            ": se usa para hablarles a todos los equipos de la red a la vez.";
        }
        return valor(ctx.ip, "Esa IP") + " es la dirección de red de " + red + ": identifica a la red entera, no a un equipo.";
      },
      sugerencia: "Calculá el rango asignable en la pestaña Cálculo de subred y elegí una dirección dentro de él."
    },
    D07: {
      titulo: "Dos equipos tienen la misma IP",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.ip, "Esa IP") + " está configurada en " + valor(ctx.origen, "este equipo") + " y en " +
          valor(ctx.otro, "otro equipo") + ", que están en la misma red. Cuando alguien pregunta quién tiene esa IP (ARP) " +
          "responden los dos, y los paquetes llegan a cualquiera.";
      },
      sugerencia: "Cambiale la IP a uno de los dos equipos."
    },
    D08: {
      titulo: "Falta la puerta de enlace",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.destino, "El destino") + " está en otra red y " + valor(ctx.origen, "tu equipo") +
          " no tiene puerta de enlace: sin ella solo puede comunicarse con su propia red (" + valor(ctx.red, "?") + ").";
      },
      sugerencia: "Configurá la puerta de enlace predeterminada: es la IP del router en tu red."
    },
    D09: {
      titulo: "La puerta de enlace está fuera de tu red",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "La puerta de enlace " + valor(ctx.gateway, "?") + " no pertenece a la red de " + valor(ctx.equipo, "tu equipo") +
          " (" + valor(ctx.red, "?") + "/" + valor(ctx.prefijo, "?") + "): con esa máscara, el equipo no la puede alcanzar.";
      },
      sugerencia: "Revisá la máscara del equipo o la dirección de la puerta de enlace: una de las dos está mal. " +
        "La pestaña Cálculo de subred muestra el AND de las dos."
    },
    D10: {
      titulo: "La puerta de enlace no responde",
      explicacion: function (ctx) {
        ctx = ctx || {};
        if (ctx.apagado) {
          return "Cuando " + valor(ctx.origen, "el equipo") + " pregunta quién tiene la puerta de enlace " + valor(ctx.gateway, "?") +
            " (ARP), nadie responde: " + porqueNoResponde(ctx.apagado);
        }
        return "La puerta de enlace " + valor(ctx.gateway, "?") + " está en la red correcta, pero cuando " +
          valor(ctx.origen, "el equipo") + " pregunta quién tiene esa IP (ARP), nadie responde. " +
          "El router puede no tener esa IP, o estar apagado o desconectado.";
      },
      sugerencia: function (ctx) {
        if (ctx && ctx.apagado) { return comoEncender(ctx.apagado); }
        return "Verificá que el router tenga esa IP en el puerto conectado a tu red, y que esté encendido y cableado.";
      }
    },
    D11: {
      titulo: "El router no sabe cómo llegar al destino",
      explicacion: function (ctx) {
        ctx = ctx || {};
        if (ctx.internet) {
          return valor(ctx.destino, "Esa dirección") + " es una dirección privada: internet no la enruta y descarta el paquete. " +
            "El destino tendría que estar dentro de tu red, y algún router no tiene ruta hacia él (o la IP está mal escrita).";
        }
        if (ctx.noRouter) {
          return "Quien responde por la puerta de enlace es " + valor(ctx.router, "otro equipo") +
            ", que no es un router: no sabe reenviar paquetes a otra red.";
        }
        return valor(ctx.router, "El router") + " no tiene ninguna ruta que lleve a " + valor(ctx.destino, "ese destino") +
          ", ni una ruta por defecto, así que descarta el paquete.";
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        if (ctx.internet) { return "Revisá la IP de destino y las rutas de tus routers hacia esa red."; }
        if (ctx.noRouter) { return "Revisá la puerta de enlace del equipo: tiene que ser la IP del router de su red."; }
        return "Agregá en la tabla de rutas de " + valor(ctx.router, "ese router") +
          " una ruta hacia la red de destino, o una ruta por defecto.";
      }
    },
    D12: {
      titulo: "La respuesta no puede volver",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "El paquete llegó a " + valor(ctx.destino, "destino") + ", pero la respuesta no encuentra el camino de regreso a " +
          valor(ctx.origen, "origen") + "." + (ctx.causa ? " En la vuelta: " + ctx.causa : "");
      },
      sugerencia: "Revisá la puerta de enlace del destino y las rutas de los routers en sentido contrario: la vuelta necesita su propio camino."
    },
    D13: {
      titulo: "El equipo de destino está apagado",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return (ctx.destinoNombre ? ctx.destinoNombre + " tiene la IP " + valor(ctx.destino, "?") : "El equipo con la IP " + valor(ctx.destino, "?")) +
          ", pero está apagado o su interfaz está deshabilitada, así que no responde.";
      },
      sugerencia: "Encendé el equipo de destino y habilitá su interfaz."
    },
    D14: {
      titulo: "Equipos de la misma red con máscaras distintas",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var a = (ctx.nombreA ? ctx.nombreA + " (" : "") + valor(ctx.ipA, "?") + "/" + valor(ctx.prefijoA, "?") + (ctx.nombreA ? ")" : "");
        var b = (ctx.nombreB ? ctx.nombreB + " (" : "") + valor(ctx.ipB, "?") + "/" + valor(ctx.prefijoB, "?") + (ctx.nombreB ? ")" : "");
        return a + " y " + b + " están conectados a la misma red física, pero con máscaras distintas cada uno calcula " +
          "una red diferente y no coinciden en quién está en su red.";
      },
      sugerencia: "Usá la misma máscara en todos los equipos de esa red."
    },
    D15: {
      titulo: "Están en el mismo switch, pero en subredes distintas",
      tituloAire: "Están en el mismo punto de acceso, pero en subredes distintas",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var aparato = ctx.aire ? "punto de acceso" : "switch";
        return valor(ctx.origen, "Tu equipo") + " (" + valor(ctx.redA, "?") + ") y " + valor(ctx.destinoNombre, "el destino") +
          " (" + valor(ctx.redB, "?") + ") están conectados al mismo " + aparato + ", pero en subredes diferentes. Un " + aparato +
          " no mira las direcciones IP, así que no puede pasar paquetes de una subred a otra: para eso hace falta un router.";
      },
      sugerencia: "Poné los dos equipos en la misma subred, o conectalos a través de un router."
    },
    D16: {
      titulo: "No se obtuvo una IP por DHCP",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return (ctx.motivo
          ? ctx.motivo
          : ctx.servidor
          ? "El servidor DHCP de " + ctx.servidor + " no tiene direcciones libres para ofrecer."
          : "Ningún servidor DHCP respondió en la red.") +
          " El equipo se asigna solo una dirección 169.254.x.x (APIPA) y no puede comunicarse con nadie.";
      },
      sugerencia: "Verificá que el router de esa red tenga el servidor DHCP habilitado y con direcciones libres en su rango."
    },
    D17: {
      titulo: "El equipo está fuera del alcance inalámbrico",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var quien = ctx.nombreA && ctx.nombreB
          ? ctx.nombreA + " está a " + valor(ctx.distancia, "?") + " m de " + ctx.nombreB
          : "Los dos equipos están a " + valor(ctx.distancia, "?") + " m";
        return quien + " y el alcance máximo es de " + valor(ctx.umbral, "?") + " m: la señal no llega.";
      },
      sugerencia: "Acercá el equipo al punto de acceso (arrastralo en el lienzo)."
    },
    D18: {
      titulo: "Los modos de radio no son compatibles",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var a = valor(ctx.nombreA, "Un equipo");
        var b = valor(ctx.nombreB, "otro equipo");
        if (ctx.modoA === "cliente" && ctx.modoB === "cliente") {
          return a + " y " + b + " están los dos en modo cliente, y dos clientes no se conectan entre sí: hace falta un punto de acceso.";
        }
        if (ctx.modoA === "ap" && ctx.modoB === "ap") {
          return a + " y " + b + " están los dos en modo punto de acceso, y dos puntos de acceso no se conectan entre sí: " +
            "un cliente se conecta a un punto de acceso.";
        }
        return "El enlace inalámbrico entre " + a + " y " + b + " une modos que no combinan (" + valor(ctx.modoA, "?") +
          " con " + valor(ctx.modoB, "?") + "): solo funcionan cliente con ap, o bridge con bridge.";
      },
      sugerencia: "Poné uno de los dos en modo ap o, para unirlos punto a punto, los dos en modo bridge (pestaña Interfaces)."
    },
    D19: {
      titulo: "El equipo inalámbrico no está conectado a un punto de acceso",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.origen, "El equipo") + " es un cliente inalámbrico, pero el punto de acceso con el que está enlazado" +
          (ctx.ap ? " (" + ctx.ap + ")" : "") + " está apagado, tiene la interfaz deshabilitada o no está en modo ap.";
      },
      sugerencia: "Revisá que el punto de acceso esté encendido, con wlan0 habilitada y en modo ap."
    },
    D20: {
      titulo: "Nadie tiene esa IP en tu red",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.origen, "El equipo") + " preguntó en su red quién tiene la IP " + valor(ctx.destino, "?") +
          " (ARP) y nadie respondió: ningún equipo la tiene configurada, o el que la tiene está desconectado.";
      },
      sugerencia: "Revisá que la IP de destino esté bien escrita y que ese equipo esté conectado a la misma red."
    },
    D21: {
      titulo: "El destino es la dirección de broadcast",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.destino, "Esa IP") + " es la dirección de broadcast de la red " + valor(ctx.red, "?") + "/" +
          valor(ctx.prefijo, "?") + ": sirve para hablarles a todos los equipos a la vez, no identifica a uno. " +
          "En este simulador no se puede hacer ping a un broadcast.";
      },
      sugerencia: "Hacé ping a la IP de un equipo."
    },
    D22: {
      titulo: "La ruta apunta a un router que no está al alcance",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var router = valor(ctx.router, "El router");
        var inicio = router + " tiene una ruta hacia " + valor(ctx.red, "esa red") + " que manda los paquetes a " +
          valor(ctx.siguienteSalto, "?") + ", pero ";
        if (ctx.apagado) {
          return inicio + "nadie responde en esa dirección: " + porqueNoResponde(ctx.apagado);
        }
        if (ctx.motivo === "sin-respuesta") {
          return inicio + "ningún router responde en esa dirección, así que no puede entregárselos.";
        }
        return inicio + "esa dirección no está en ninguna red conectada a " + router + ", así que no puede entregárselos.";
      },
      sugerencia: function (ctx) {
        if (ctx && ctx.apagado) { return comoEncender(ctx.apagado); }
        return "Corregí el siguiente salto de esa ruta: tiene que ser la IP de un router vecino, en una red conectada directamente al router.";
      }
    },
    D24: {
      titulo: "El equipo no tiene servidor DNS",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "Para hacer ping a " + valor(ctx.nombre, "ese nombre") + " primero hay que averiguar su IP, y eso se le pregunta " +
          "a un servidor DNS. " + valor(ctx.origen, "El equipo") + " no tiene ninguno configurado.";
      },
      sugerencia: "Cargá un servidor DNS en la pestaña Configuración (por ejemplo 8.8.8.8), o hacé el ping directamente a una IP."
    },
    D25: {
      titulo: "El nombre no existe",
      tituloNoCargado: "La simulación no conoce ese nombre",
      tituloSinTipo: "La simulación no tiene ese registro",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var nombre = "\"" + valor(ctx.nombre, "ese nombre") + "\"";
        if (ctx.zonaPropia) {
          return nombre + " es de la zona " + ctx.zonaPropia + ", que en tu red atiende " + valor(ctx.servidorPropio, "otro servidor DNS") +
            ". La internet simulada, donde preguntó " + valor(ctx.consultado, "el servidor DNS") + ", no llega a esa zona.";
        }
        if (ctx.sinTipo) {
          return nombre + " está en la internet simulada, pero sin registros " + valor(ctx.tipo, "de ese tipo") +
            " cargados. Esto no dice si los tiene en la internet real.";
        }
        if (ctx.noCargado) {
          return nombre + " no está entre los pocos nombres de la internet simulada (google.com, wikipedia.org, dns.google y one.one.one.one). " +
            "Esto no dice si existe en la internet real.";
        }
        if (ctx.sinRegistros) {
          return valor(ctx.quien, "El servidor DNS") + " responde que " + nombre + " existe, pero no tiene registros " + valor(ctx.tipo, "de ese tipo") +
            ". No es que el nombre no exista: no hay un registro de ese tipo para él.";
        }
        if (ctx.noRecursivo) {
          return valor(ctx.quien, "El servidor DNS") + " sólo responde por su zona (" + valor(ctx.zona, "?") + ") y no busca nombres de afuera: " +
            "no puede resolver " + nombre + ".";
        }
        if (ctx.zona) {
          return valor(ctx.quien, "El servidor DNS") + " es el servidor de la zona " + ctx.zona + " y responde que " + nombre +
            " no existe en ella: puede estar mal escrito o faltar el registro.";
        }
        if (ctx.tld) {
          return "La raíz del DNS responde que ." + ctx.tld + " no existe en internet, así que " + nombre + " no se puede resolver afuera. " +
            "Los nombres como ." + ctx.tld + " sólo los conoce un servidor DNS propio de la red.";
        }
        return valor(ctx.quien, "El servidor DNS") + " responde que " + nombre + " no existe: puede estar mal escrito.";
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        if (ctx.zonaPropia) {
          return "Usá como DNS a " + valor(ctx.servidorPropio, "tu servidor de esa zona") + ", y revisá el registro en su pestaña DNS.";
        }
        if (ctx.noCargado || ctx.sinTipo) {
          return ctx.sinDnsReal
            ? "El simulador no consulta ese tipo de registro afuera. Si es un nombre de tu red, usá como DNS tu servidor de esa zona."
            : "Para preguntarlo afuera hace falta «Resolver nombres reales» prendido e internet. Si es de tu red, usá tu servidor DNS.";
        }
        if (ctx.sinRegistros) { return "Probá con otro tipo de registro (por ejemplo A, CNAME, MX o NS) o con otro nombre."; }
        if (ctx.noRecursivo) { return "Marcá «Resolver nombres de afuera» en el servidor, o usá otro servidor DNS para los nombres de internet."; }
        if (ctx.zona) { return "Revisá el nombre, o agregá el registro en la pestaña DNS del servidor de " + ctx.zona + "."; }
        if (ctx.tld) { return "Para un nombre de la red interna, configurá como DNS el servidor propio que tiene esa zona."; }
        return "Revisá cómo escribiste el nombre.";
      }
    },
    D26: {
      titulo: "El servidor DNS no responde",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "Para averiguar la IP de " + valor(ctx.nombre, "ese nombre") + ", " + valor(ctx.origen, "el equipo") +
          " le pregunta al servidor DNS " + valor(ctx.dns, "?") + ", pero la consulta no llega." +
          (ctx.causa ? " " + ctx.causa : "");
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return "Hacé ping a " + valor(ctx.dns, "la IP del servidor DNS") + " para ver dónde se corta el camino: el problema no está en el nombre.";
      }
    },
    D27: {
      titulo: "Una regla de filtrado bloqueó el paquete",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var regla = ctx.porDefecto
          ? "ninguna regla que permita ese paquete, y su política por defecto es bloquear"
          : "una regla que bloquea " + (ctx.reglaTexto || ("el tráfico de " + (ctx.reglaOrigen || "?") + " hacia " + (ctx.reglaDestino || "?")));
        if (ctx.enLaVuelta) {
          return "El paquete llegó a " + (ctx.destinoNombre || "destino") + ", pero la respuesta (de " +
            (ctx.ipOrigen || "?") + " hacia " + (ctx.ipDestino || "?") + ") pasa por " + (ctx.router || "un router") +
            (ctx.porDefecto ? ", que no tiene ninguna regla que la permita y bloquea por defecto, así que la descarta. "
              : ", que tiene " + regla + ", y la descarta. ") + (ctx.esFirewall
              // Un firewall sólo recuerda lo que vio pasar: si la ida fue por
              // otro camino (rutas asimétricas), la respuesta le es nueva.
              ? (ctx.router || "Ese equipo") + " es un firewall, pero el pedido no pasó por él a la ida: la respuesta vuelve " +
                "por otro camino, así que no conoce esa conversación y le aplica su regla."
              : "Un router revisa cada paquete por separado: un firewall, en cambio, recuerda las conversaciones y deja " +
                "volver la respuesta de una que ya permitió.");
        }
        if (ctx.porDefecto) {
          return (ctx.router || "El router") + " no tiene ninguna regla que permita " + (ctx.paqueteTexto || "ese paquete") +
            ", y su política por defecto es bloquear: lo que no está permitido, se descarta.";
        }
        return (ctx.router || "El router") + " tiene " + regla + ". " +
          (ctx.paqueteTexto ? ctx.paqueteTexto.charAt(0).toUpperCase() + ctx.paqueteTexto.slice(1) : "El paquete de " + (ctx.ipOrigen || "?") + " hacia " + (ctx.ipDestino || "?")) +
          " coincide con ella y " + (ctx.esFirewall ? "el firewall" : "el router") + " lo descarta: la ruta existe, pero una regla prohíbe que pase.";
      },
      sugerencia: "Si ese bloqueo es el que buscabas, el aislamiento funciona. Si no, revisá la pestaña Filtrado del router: las reglas se leen en orden, gana la primera que coincide (origen, destino, protocolo, puerto y por dónde entra) y, si ninguna coincide, decide la política por defecto."
    },
    D28: {
      titulo: "Falta NAT: la respuesta no puede volver de internet",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return (ctx.aviso
          ? "Lo que salga a internet por este router sale con una IP de origen privada, como " + valor(ctx.ip, "?") + ". " +
            "Internet no enruta direcciones privadas, así que las respuestas no van a tener cómo volver. "
          : "El pedido llegó a internet, pero salió con la IP de origen " + valor(ctx.ip, "?") + ", que es privada. " +
            "Internet no enruta direcciones privadas, así que la respuesta de " + valor(ctx.destino, "?") + " no tiene cómo volver. ") +
          (ctx.router
            ? ctx.router + " tendría que cambiar esa IP por la pública de su puerto " + valor(ctx.puerto, "?") + " antes de mandarla a internet: eso es NAT."
            : "Hace falta un router con NAT entre la red privada e internet, que cambie la IP privada por una pública.");
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return ctx.router
          ? "Seleccioná " + ctx.router + ", pestaña Interfaces, y marcá NAT en el puerto " + valor(ctx.puerto, "?") + ", el que va a internet."
          : "Conectá la red a internet a través de un router (o firewall) con NAT en su puerto hacia internet.";
      }
    },
    D29: {
      titulo: "Esa IP no es un servidor DNS",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.origen, "El equipo") + " le pregunta por " + valor(ctx.nombre, "el nombre") + " a " + valor(ctx.dns, "?") +
          (ctx.equipo ? " (" + ctx.equipo + ")" : "") + ". Esa IP responde, pero no da el servicio de DNS: nadie contesta la consulta. " +
          "En una red hogareña el router suele reenviar el DNS; acá ese papel lo cumple un servidor.";
      },
      sugerencia: "En Configuración, poné como DNS la IP de un servidor con el servicio DNS, o un DNS público como 8.8.8.8. Si la IP es la de un router, activá allí «Reenviar consultas DNS»."
    },
    D30: {
      titulo: "El servidor DNS no llega a internet",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.servidor, "El servidor DNS") + " no tiene " + valor(ctx.nombre, "ese nombre") + " en su zona y, para resolverlo, " +
          "tiene que preguntarle a la raíz del DNS en internet. Esa consulta no llega." + (ctx.causa ? " " + ctx.causa : "");
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return "Revisá la salida a internet de " + valor(ctx.servidor, "el servidor") + ": su puerta de enlace, las rutas y el NAT del router de borde.";
      }
    },
    D31: {
      titulo: "Puerto cerrado: la red llega, pero nadie atiende ese servicio",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var prot = String(ctx.protocolo || "tcp").toUpperCase();
        return "El paquete llega a " + valor(ctx.equipo, "el equipo") + " (la red funciona: un ping respondería), pero ningún programa escucha en " +
          prot + " " + valor(ctx.puerto, "?") + ". " + (prot === "TCP"
            ? "Por eso contesta el pedido de conexión (SYN) con un RST: «acá no hay nadie»."
            : "Por eso contesta con un mensaje ICMP de «puerto inalcanzable».");
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return "Revisá el puerto y el protocolo, o activá ese servicio en la pestaña Servicios de " + valor(ctx.equipo, "el servidor") + ".";
      }
    },
    D32: {
      titulo: "Se perdieron todos los paquetes",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "El camino existe (un ping llegaría), pero " + valor(ctx.enlaces, "un cable del recorrido") + " pierde paquetes " +
          "y esta vez no volvió ninguno de los " + valor(ctx.enviados, "?") + ". La pérdida es una medida de calidad del enlace (QoS): " +
          "cada vez que un paquete cruza ese cable tiene un " + valor(ctx.perdida, "?") + " % de probabilidad de perderse, a la ida y otra vez a la vuelta.";
      },
      sugerencia: "Revisá la pérdida (%) de los cables del recorrido en sus propiedades, o mandá más paquetes para ver el porcentaje real."
    },
    D33: {
      titulo: "Nadie atiende en esa IP de internet",
      explicacion: function (ctx) {
        ctx = ctx || {};
        var prot = String(ctx.protocolo || "tcp").toUpperCase();
        return "El paquete llega a internet" + (ctx.nube ? " por " + ctx.nube : "") + ", pero en " + valor(ctx.ip, "esa IP") +
          " no hay ningún equipo que atienda " + prot + " " + valor(ctx.puerto, "?") + ". " + (prot === "TCP"
            ? "El pedido de conexión (SYN) no recibe respuesta, ni siquiera un RST, y el cliente abandona por tiempo agotado."
            : "El datagrama se pierde sin respuesta, ni siquiera un ICMP.") +
          " (En el simulador, la nube contesta el ping a cualquier IP pública que no sea de un equipo del lienzo: que el ping responda no prueba que ahí haya un servidor.)";
      },
      sugerencia: "Revisá la IP de destino, o usá un nombre que el DNS resuelva (por ejemplo www.google.com)."
    },
    D34: {
      titulo: "Internet no llega hasta ese equipo",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.ip, "Esa IP") + " es la IP de " + valor(ctx.equipo, "un equipo del lienzo") + ". Internet le lleva los paquetes a " +
          "los equipos del lienzo que tienen IP pública, pero " + (ctx.causa
            ? "no puede entregárselo: " + ctx.causa + "."
            : "su sitio no está conectado a ninguna nube de Internet.") +
          " Una red a la que internet no llega no responde: ni el ping ni ningún servicio.";
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return ctx.causa
          ? "Revisá la conexión del sitio de " + valor(ctx.equipo, "ese equipo") + " con internet: el cable y el router de borde, y que su puerto tenga una IP en la red de la nube."
          : "Conectá el sitio de " + valor(ctx.equipo, "ese equipo") + " a una nube de Internet con un router de borde.";
      }
    },
    D35: {
      titulo: "El simulador no tiene el árbol público de in-addr.arpa",
      explicacion: function (ctx) {
        ctx = ctx || {};
        if (ctx.privada) {
          return "Ninguna zona inversa del lienzo tiene el PTR de " + valor(ctx.ip, "esa IP") + ". Es una IP privada: su PTR lo carga " +
            "el administrador de esa red, en la zona inversa de su propio servidor DNS. El simulador no lo puede inventar.";
        }
        return "Ninguna zona inversa del lienzo tiene el PTR de esa IP, y el simulador no tiene el árbol público de in-addr.arpa. " +
          "En internet, el PTR lo administra el proveedor de la IP: por eso no se puede responder el nombre aquí.";
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return ctx.privada
          ? "Cargá el PTR en la zona inversa del servidor DNS de esa red (pestaña DNS del servidor), o consultá una IP de una zona inversa del lienzo."
          : "Cargá el PTR en un servidor DNS cuya zona inversa incluya esa IP (pestaña DNS del servidor), o consultá una IP de una zona inversa del lienzo.";
      }
    },
    D36: {
      titulo: "Esos puertos no se conectan así en una red GPON",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.cable, "El cable") + " une " + valor(ctx.puertoA, "un puerto") + " con " + valor(ctx.puertoB, "otro") +
          ". En una red óptica pasiva la fibra va de la OLT a la entrada (in) de un splitter, y de sus salidas (out) a una ONT o a la entrada de otro splitter.";
      },
      sugerencia: "Cableá OLT → splitter (in) y splitter (out) → ONT. Entre la OLT y la ONT tiene que haber un splitter."
    },
    D37: {
      titulo: "La señal óptica no alcanza (presupuesto óptico)",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "Entre " + valor(ctx.olt, "la OLT") + " y " + valor(ctx.ont, "la ONT") + " se pierden " + valor(ctx.db, "?") +
          " dB: " + valor(ctx.dbDivisores, "?") + " dB en los splitters y " + valor(ctx.dbFibra, "?") + " dB en " + valor(ctx.km, "?") +
          " km de fibra. El equipo admite hasta " + valor(ctx.maximo, "?") + " dB (clase B+), así que faltan " + valor(ctx.faltan, "?") +
          " dB y la ONT no sincroniza.";
      },
      sugerencia: "Acortá la fibra (longitud de cada cable), usá un splitter con menos salidas o evitá poner un splitter detrás de otro."
    },
    D23: {
      titulo: "El paquete quedó dando vueltas entre routers",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return "El paquete pasó por " + valor(ctx.saltos, "?") + " routers sin llegar: " + valor(ctx.recorrido, "?") +
          "… Los routers se lo van pasando sin que ninguno lo entregue. Cada router le descuenta 1 al TTL " +
          "(el «tiempo de vida» del paquete) y, cuando llega a 0, el paquete se descarta.";
      },
      sugerencia: "Revisá la ruta hacia ese destino en la tabla de cada router del recorrido: al menos uno manda el paquete hacia atrás."
    },
    D38: {
      titulo: "Están en la misma red, pero en VLAN distintas",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.origen, "Tu equipo") + " (VLAN " + valor(ctx.vlanOrigen, "?") + ") y " + valor(ctx.destinoNombre, "el destino") +
          " (VLAN " + valor(ctx.vlanDestino, "?") + ") tienen direcciones de la misma red (" + valor(ctx.red, "?") + "), pero cada VLAN es un " +
          "dominio de broadcast distinto: el ARP de " + valor(ctx.origen, "tu equipo") + " no llega a " + valor(ctx.destinoNombre, "el destino") +
          ", porque un switch no pasa tramas de una VLAN a otra." +
          (ctx.origenTroncal ? " " + ctx.origenTroncal + " es un puerto troncal: lo que va sin etiqueta queda en su VLAN nativa." : "") +
          (ctx.destinoTroncal ? " " + ctx.destinoTroncal + " es un puerto troncal: lo que va sin etiqueta queda en su VLAN nativa." : "");
      },
      sugerencia: "Poné los dos puertos en la misma VLAN. Para comunicar VLAN distintas hace falta un router, y cada VLAN usa su propia red."
    },
    D39: {
      titulo: "Esa VLAN no pasa por el troncal",
      explicacion: function (ctx) {
        ctx = ctx || {};
        if (ctx.salida) {
          return "Las tramas de la VLAN " + valor(ctx.vlan, "?") + " no pueden salir de " + valor(ctx.equipo, "un switch") + " por el puerto " +
            valor(ctx.puerto, "ese puerto") + " (" + valor(ctx.cable, "un cable") + "): es un puerto troncal que no permite la VLAN " +
            valor(ctx.vlan, "?") + " (permite " + valor(ctx.permitidas, "otras") + ").";
        }
        return "Las tramas de la VLAN " + valor(ctx.vlan, "?") + " llegan a " + valor(ctx.equipo, "un switch") + " por " + valor(ctx.cable, "un cable") +
          " y las descarta el puerto " + valor(ctx.puerto, "ese puerto") + ": " +
          (ctx.acceso
            ? "es un puerto de acceso, que sólo recibe tramas sin etiqueta, y esas llegan con la etiqueta 802.1Q de la VLAN " + valor(ctx.vlan, "?") + "."
            : "es un puerto troncal que no permite la VLAN " + valor(ctx.vlan, "?") + " (permite " + valor(ctx.permitidas, "otras") + ").");
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return ctx.acceso
          ? "Poné el puerto " + valor(ctx.puerto, "ese puerto") + " de " + valor(ctx.equipo, "ese switch") + " en modo troncal."
          : "Agregá la VLAN " + valor(ctx.vlan, "?") + " a las VLAN permitidas del puerto " + valor(ctx.puerto, "ese puerto") + " de " + valor(ctx.equipo, "ese switch") + ".";
      }
    },
    D40: {
      titulo: "Los extremos del cable no coinciden en la VLAN sin etiqueta",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return valor(ctx.cable, "El cable") + " une " + valor(ctx.puertoA, "un puerto") + " (" + valor(ctx.descA, "?") + ") con " +
          valor(ctx.puertoB, "otro") + " (" + valor(ctx.descB, "?") + "). Lo que viaja sin etiqueta por ese cable queda en la VLAN " +
          valor(ctx.vlanA, "?") + " de un lado y en la " + valor(ctx.vlanB, "?") + " del otro, y no llega a la VLAN que le corresponde." +
          (ctx.nativas ? " Con las VLAN nativas distintas, la ida puede llegar y la vuelta perderse." : "");
      },
      sugerencia: "Usá la misma VLAN nativa en los dos extremos de un troncal (o la misma VLAN de acceso si el cable no es troncal)."
    },
    D41: {
      titulo: "La puerta de enlace no está en la VLAN del equipo",
      explicacion: function (ctx) {
        ctx = ctx || {};
        return ctx.sinSubinterfaz
          ? valor(ctx.equipo, "Tu equipo") + " está en la VLAN " + valor(ctx.vlan, "?") + ", y " + valor(ctx.router, "el router") + " recibe esa VLAN por " +
            valor(ctx.puerto, "su puerto") + " pero no tiene una subinterfaz para ella (" + valor(ctx.puerto, "puerto") + "." + valor(ctx.vlan, "?") +
            "): descarta las tramas y nadie responde por la puerta de enlace."
          : valor(ctx.equipo, "Tu equipo") + " está en la VLAN " + valor(ctx.vlanEquipo, "?") + ", pero su puerta de enlace " + valor(ctx.gateway, "?") +
            " está en " + valor(ctx.router, "un router") + " (" + valor(ctx.interfaz, "?") + "), en la VLAN " + valor(ctx.vlanGateway, "?") +
            ". Cada VLAN es un dominio de broadcast distinto: el ARP no llega, y un switch no pasa tramas de una VLAN a otra.";
      },
      sugerencia: function (ctx) {
        ctx = ctx || {};
        return ctx.sinSubinterfaz
          ? "Creá la subinterfaz " + valor(ctx.puerto, "puerto") + "." + valor(ctx.vlan, "?") + " en " + valor(ctx.router, "el router") +
            " con una IP de la red de esa VLAN: esa IP es la puerta de enlace."
          : "Poné al equipo en la VLAN " + valor(ctx.vlanGateway, "?") + ", o usá como puerta de enlace la del router de su propia VLAN.";
      }
    }
  };

  function diagnosticoDe(codigo, ctx) {
    var entrada = CATALOGO[codigo];
    if (!entrada) {
      return null;
    }
    var explicacion;
    try {
      explicacion = entrada.explicacion(ctx || {});
    } catch (e) {
      explicacion = "";
    }
    var sugerencia = entrada.sugerencia;
    if (typeof sugerencia === "function") {
      try {
        sugerencia = sugerencia(ctx || {});
      } catch (e) {
        sugerencia = "";
      }
    }
    return {
      codigo: codigo,
      titulo: (ctx && ctx.aire && entrada.tituloAire) || (ctx && ctx.sinTipo && entrada.tituloSinTipo) ||
        (ctx && ctx.noCargado && entrada.tituloNoCargado) || entrada.titulo,
      explicacion: explicacion,
      sugerencia: sugerencia
    };
  }

  /* ---------------- Utilidades internas ---------------- */

  function clonar(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function clavePuerto(idDispositivo, idInterfaz) {
    return idDispositivo + ":" + idInterfaz;
  }

  // MAC determinística a partir del id del dispositivo y el índice de la
  // interfaz, para que el mismo JSON produzca siempre las mismas MAC.
  function macDeterministica(idDispositivo, indice) {
    var base = 0;
    var texto = String(idDispositivo);
    for (var i = 0; i < texto.length; i++) {
      base = (base * 31 + texto.charCodeAt(i)) >>> 0;
    }
    base = (base + indice * 137) >>> 0;
    function dos(valor) {
      var h = (valor & 255).toString(16);
      return h.length < 2 ? "0" + h : h;
    }
    return "02:00:" + dos(base >>> 24) + ":" + dos(base >>> 16) + ":" + dos(base >>> 8) + ":" + dos(base);
  }

  function buscarDispositivo(estado, idDispositivo) {
    return estado.porDispositivo[idDispositivo] || null;
  }

  // Lo que lee el alumno usa el nombre visible del equipo, no su id.
  function nombreDe(estado, idDispositivo) {
    var d = buscarDispositivo(estado, idDispositivo);
    return d ? (d.nombre || d.id) : String(idDispositivo);
  }

  var PALABRA_MEDIO = { ethernet: "de cobre", fibra: "de fibra", wireless: "inalámbrico" };

  function palabraMedio(medio) {
    return PALABRA_MEDIO[medio] || String(medio);
  }

  function mayuscula(texto) {
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  function cableEntre(estado, enlace) {
    return (enlace.tipo === "wireless" ? "el enlace inalámbrico entre " : "el cable entre ") +
      nombreDe(estado, enlace.a.dispositivo) + " y " + nombreDe(estado, enlace.b.dispositivo);
  }

  function otraPunta(enlace, idDispositivo) {
    return enlace.a.dispositivo === idDispositivo ? enlace.b.dispositivo : enlace.a.dispositivo;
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

  function buscarInterfazPorIp(dispositivo, ip) {
    if (!dispositivo || !dispositivo.interfaces) {
      return null;
    }
    for (var i = 0; i < dispositivo.interfaces.length; i++) {
      if (dispositivo.interfaces[i].ip === ip) {
        return dispositivo.interfaces[i];
      }
    }
    return null;
  }

  // Conmutador de capa 2: el switch y el punto de acceso. Ambos hacen bridge
  // sin mirar direcciones IP; el AP lo hace entre el aire y el cable.
  function esConmutador(dispositivo) {
    return !!dispositivo && (dispositivo.tipo === "switch-l2" || dispositivo.tipo === "ap");
  }

  // Un hub es un conmutador que no aprende MAC: repite cada trama por todos
  // sus puertos.
  function esHub(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "switch-l2" && dispositivo.modelo === "hub";
  }

  // Modo de radio efectivo de una interfaz wireless. Si no está declarado se
  // usa el valor inicial por tipo: ap en puntos de acceso y routers, cliente
  // en el resto. En cobre y fibra no hay modo de radio.
  function modoRadioDe(dispositivo, interfaz) {
    if (!interfaz || interfaz.medio !== "wireless") {
      return null;
    }
    if (interfaz.modoRadio === "ap" || interfaz.modoRadio === "cliente" || interfaz.modoRadio === "bridge") {
      return interfaz.modoRadio;
    }
    if (dispositivo && (dispositivo.tipo === "ap" || dispositivo.tipo === "router")) {
      return "ap";
    }
    return "cliente";
  }

  // Enlaces que cuelgan de un puerto. Un puerto ap sostiene uno por cliente;
  // el resto admite un solo enlace.
  function enlacesDe(estado, idDispositivo, idInterfaz) {
    var valor = estado.enlacePorPuerto[clavePuerto(idDispositivo, idInterfaz)];
    if (!valor) {
      return [];
    }
    return Array.isArray(valor) ? valor : [valor];
  }

  // Pares de modos válidos en un enlace wireless: cliente contra ap, o
  // bridge contra bridge. En cobre y fibra no hay modos que comparar.
  function modosEnlaceOk(estado, enlace) {
    if (!enlace || enlace.tipo !== "wireless") {
      return true;
    }
    var aD = buscarDispositivo(estado, enlace.a.dispositivo);
    var bD = buscarDispositivo(estado, enlace.b.dispositivo);
    var aI = buscarInterfaz(aD, enlace.a.interfaz);
    var bI = buscarInterfaz(bD, enlace.b.interfaz);
    if (!aI || !bI) {
      return false;
    }
    var ma = modoRadioDe(aD, aI);
    var mb = modoRadioDe(bD, bI);
    return (ma === "ap" && mb === "cliente") ||
      (ma === "cliente" && mb === "ap") ||
      (ma === "bridge" && mb === "bridge");
  }

  function modoEnlaceDe(estado, enlace, idDispositivo, idInterfaz) {
    var dev = buscarDispositivo(estado, idDispositivo);
    // Desde el bridge, el enlace sale por uno de sus miembros: el lado propio es el del router.
    var mioEsA = enlace.a.dispositivo === idDispositivo &&
      (enlace.a.interfaz === puertoFisico(estado, idDispositivo, idInterfaz) || idInterfaz === ID_BRIDGE);
    var propio = mioEsA ? enlace.a : enlace.b;
    var otro = mioEsA ? enlace.b : enlace.a;
    var devOtro = buscarDispositivo(estado, otro.dispositivo);
    return {
      mio: modoRadioDe(dev, buscarInterfaz(dev, propio.interfaz)),
      ajeno: modoRadioDe(devOtro, buscarInterfaz(devOtro, otro.interfaz)),
      otroDispositivo: otro.dispositivo
    };
  }

  // Condición para que una trama atraviese un enlace: en up, medios
  // compatibles, modos compatibles y, en el aire, dentro del alcance.
  function tramaPasa(estado, enlace) {
    if (!enlace || enlace.estado !== "up") {
      return false;
    }
    var dispositivoA = buscarDispositivo(estado, enlace.a.dispositivo);
    var dispositivoB = buscarDispositivo(estado, enlace.b.dispositivo);
    var interfazA = buscarInterfaz(dispositivoA, enlace.a.interfaz);
    var interfazB = buscarInterfaz(dispositivoB, enlace.b.interfaz);
    if (!dispositivoA || !dispositivoB || !interfazA || !interfazB ||
        !dispositivoA.encendido || !dispositivoB.encendido ||
        !interfazA.habilitada || !interfazB.habilitada) {
      return false;
    }
    if (!mediosCompatibles(estado, enlace).ok) {
      return false;
    }
    if (!modosEnlaceOk(estado, enlace)) {
      return false;
    }
    var wl = chequeoWireless(estado, enlace);
    if (wl.aplica && !wl.enAlcance) {
      return false;
    }
    return !!estado.sinPon || !problemaPon(estado, enlace);
  }

  /* ---------------- GPON: red óptica pasiva ----------------
   * OLT (un switch, modelo "olt") → splitter → ONT (un router, modelo "ont"). El splitter reparte la
   * luz sin energía: lo que baja sale por todas las salidas; lo que sube sale sólo por la entrada. */
  var PON_PRESUPUESTO_DB = 28;          // clase B+ de ITU-T G.984.2
  var PON_DB_POR_KM = 0.35;             // atenuación didáctica de la fibra
  var PON_DB_SPLITTER = { "": 10.5, "1x32": 17.5 };
  var PON_KM_POR_DEFECTO = 1;

  function esSplitter(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "splitter";
  }

  function esOlt(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "switch-l2" && dispositivo.modelo === "olt";
  }

  function esOnt(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "router" && dispositivo.modelo === "ont";
  }

  // Qué es ese puerto en la red óptica: "olt", "ont", "entrada" o "salida" de un splitter, o nada.
  function rolPon(dispositivo, iface) {
    if (!dispositivo || !iface) { return null; }
    if (esSplitter(dispositivo)) { return iface.id === "in" ? "entrada" : "salida"; }
    if (iface.medio !== "fibra") { return null; }
    if (esOlt(dispositivo)) { return "olt"; }
    return esOnt(dispositivo) ? "ont" : null;
  }

  var PON_PARES = { "entrada|olt": true, "entrada|salida": true, "ont|salida": true };

  function extremoDe(estado, extremo) {
    var dev = buscarDispositivo(estado, extremo.dispositivo);
    return { dispositivo: dev, interfaz: buscarInterfaz(dev, extremo.interfaz) };
  }

  function kmDe(enlace) {
    var km = Number(enlace.distanciaKm);
    return enlace.distanciaKm === undefined || enlace.distanciaKm === null || !(km >= 0) ? PON_KM_POR_DEFECTO : km;
  }

  function redondear2(x) { return Math.round(x * 100) / 100; }
  function conComa(x) { return String(redondear2(x)).replace(".", ","); }

  // Pérdida entre una ONT y su OLT, subiendo por los splitters. null si el camino no llega a una OLT.
  function presupuestoPon(estado, idOnt, ifOnt) {
    var dev = idOnt, puerto = ifOnt, km = 0, divisores = 0, vistos = {};
    while (!vistos[dev]) {
      vistos[dev] = true;
      var enlace = enlacesDe(estado, dev, puerto)[0];
      // Un tramo cortado, deshabilitado o sin cable no es un problema de presupuesto: no hay camino.
      if (!enlace || enlace.estado !== "up" ||
          [enlace.a, enlace.b].some(function (x) { var f = extremoDe(estado, x).interfaz; return !f || !f.habilitada; })) { return null; }
      km += kmDe(enlace);
      var otro = enlace.a.dispositivo === dev && enlace.a.interfaz === puerto ? enlace.b : enlace.a;
      var lado = extremoDe(estado, otro);
      var rol = rolPon(lado.dispositivo, lado.interfaz);
      if (rol === "olt") {
        if (!lado.dispositivo.encendido) { return null; }
        var db = redondear2(divisores + km * PON_DB_POR_KM);
        return {
          db: db, km: redondear2(km), dbDivisores: redondear2(divisores), maximo: PON_PRESUPUESTO_DB,
          olt: lado.dispositivo.id, alcanza: db <= PON_PRESUPUESTO_DB
        };
      }
      if (rol !== "salida") { return null; }
      divisores += PON_DB_SPLITTER[lado.dispositivo.modelo || ""] || PON_DB_SPLITTER[""];
      dev = lado.dispositivo.id;
      puerto = "in";
    }
    return null;
  }

  // Lo que impide que un cable de la red óptica pase tramas: { codigo, ctx, detalle } o null.
  function problemaPon(estado, enlace) {
    var a = extremoDe(estado, enlace.a), b = extremoDe(estado, enlace.b);
    var ra = rolPon(a.dispositivo, a.interfaz), rb = rolPon(b.dispositivo, b.interfaz);
    if (!ra && !rb) { return null; }
    var cable = mayuscula(cableEntre(estado, enlace));
    if (!PON_PARES[[String(ra), String(rb)].sort().join("|")]) {
      var ctx = {
        cable: cable, puertoA: a.interfaz.id + " de " + nombreDe(estado, a.dispositivo.id),
        puertoB: b.interfaz.id + " de " + nombreDe(estado, b.dispositivo.id)
      };
      return { codigo: "D36", ctx: ctx, detalle: cable + " une " + ctx.puertoA + " con " + ctx.puertoB + ", y en una red óptica pasiva esos puertos no van juntos." };
    }
    if (ra !== "ont" && rb !== "ont") { return null; }
    var ont = ra === "ont" ? a : b;
    var p = presupuestoPon(estado, ont.dispositivo.id, ont.interfaz.id);
    if (!p || p.alcanza) { return null; }
    var datos = {
      ont: nombreDe(estado, ont.dispositivo.id), olt: nombreDe(estado, p.olt), db: conComa(p.db), maximo: p.maximo,
      faltan: conComa(p.db - p.maximo), km: conComa(p.km), dbDivisores: conComa(p.dbDivisores), dbFibra: conComa(p.km * PON_DB_POR_KM)
    };
    return {
      codigo: "D37", ctx: datos,
      detalle: "Entre " + datos.olt + " y " + datos.ont + " se pierden " + datos.db + " dB y el presupuesto es de " + datos.maximo +
        " dB: faltan " + datos.faltan + " dB."
    };
  }

  // El primer cable con un problema óptico en el camino que habría si la red óptica estuviera bien.
  function problemaPonEnCamino(estado, idA, ifA, idB, ifB) {
    var antes = estado.sinPon, ids;
    estado.sinPon = true;
    try { ids = caminoL2(estado, idA, ifA, idB, ifB); }
    finally { estado.sinPon = antes; }
    var enlaces = estado.topologia.enlaces || [];
    for (var i = 0; i < ids.length; i++) {
      var enlace = enlaces.filter(function (e) { return e.id === ids[i]; })[0];
      var p = enlace ? problemaPon(estado, enlace) : null;
      if (p) { return p; }
    }
    return null;
  }

  // El problema óptico que explica un ARP sin respuesta: el del camino hacia el dueño de la IP o, si
  // no hay camino posible, un cable mal puesto en la OLT o el que deja sin OLT a un splitter del
  // segmento (su entrada, o la OLT enchufada en una salida).
  function problemaPonHacia(estado, idSolicitante, ifSolicitante, ip) {
    var duenos = configuradosConIp(estado, ip);
    for (var i = 0; i < duenos.length; i++) {
      if (duenos[i].dispositivo.id === idSolicitante) { continue; }
      var enCamino = problemaPonEnCamino(estado, idSolicitante, ifSolicitante, duenos[i].dispositivo.id, duenos[i].interfaz.id);
      if (enCamino) { return enCamino; }
    }
    var claves = segmentoL2(estado, idSolicitante, ifSolicitante);
    for (var k = 0; k < claves.length; k++) {
      var dev = buscarDispositivo(estado, claves[k].split(":")[0]);
      var olt = esOlt(dev);
      if (!olt && !esSplitter(dev)) { continue; }
      for (var j = 0; j < dev.interfaces.length; j++) {
        var puerto = dev.interfaces[j].id;
        var cables = enlacesDe(estado, dev.id, puerto);
        for (var c = 0; c < cables.length; c++) {
          var p = cables[c].estado === "up" ? problemaPon(estado, cables[c]) : null;
          if (p && (olt ? p.codigo === "D36"
              : puerto === "in" || (p.codigo === "D36" && esOlt(buscarDispositivo(estado, otraPunta(cables[c], dev.id)))))) { return p; }
        }
      }
    }
    return null;
  }

  /* ---------------- Por qué una VLAN corta el paso ----------------
   * Como con la red óptica, se recorre el camino que habría sin VLAN (estado.sinVlan) y se lo
   * compara con el que respeta las VLAN: lo que el recorrido descartó o cruzó en ese camino es la
   * causa. Orden: nativas que no coinciden (D40), VLAN que un puerto no deja pasar (D39) o un
   * router sin subinterfaz (D41) y, si el camino es limpio, VLAN distintas (D38 o, hacia la puerta
   * de enlace, D41). Devuelve { codigo, ctx, detalle } o null si la causa no es una VLAN. */
  function hayVlan(estado) {
    return Object.keys(estado.porDispositivo).some(function (id) {
      return estado.porDispositivo[id].interfaces.some(function (f) { return !!f.vlan || esSubinterfaz(f); });
    });
  }

  // Qué es lo que va sin etiqueta por un puerto: { vlan, texto }.
  function sinEtiquetaDe(dispositivo, iface) {
    if (!entiendeVlan(dispositivo) || !iface) { return { vlan: VLAN_DE_FABRICA, texto: "sin VLAN" }; }
    var cfg = vlanDePuerto(iface);
    return cfg.modo === "acceso"
      ? { vlan: cfg.id, texto: "acceso en la VLAN " + cfg.id }
      : { vlan: cfg.nativa, texto: "troncal, VLAN nativa " + cfg.nativa };
  }

  // La VLAN en que caen las tramas sin etiqueta de un puerto: la del primer switch que las recibe.
  function vlanDelPuerto(estado, idDispositivo, idInterfaz) {
    var dev = buscarDispositivo(estado, idDispositivo);
    var f = buscarInterfaz(dev, idInterfaz);
    if (esSubinterfaz(f)) { return f.vlan; }
    var llegadas = recorrerSegmentoConVlan(estado, idDispositivo, idInterfaz).llegadas;
    for (var i = 0; i < llegadas.length; i++) {
      if (llegadas[i].vlan !== null) { return llegadas[i].vlan; }
    }
    return null;
  }

  // El puerto troncal de un switch al que está enchufado el puerto, para avisar que sin etiqueta queda en la nativa.
  function troncalVecino(estado, idDispositivo, idInterfaz) {
    var v = vecinoDe(estado, idDispositivo, puertoFisico(estado, idDispositivo, idInterfaz));
    if (!v || !entiendeVlan(v.dispositivo) || !v.interfaz || vlanDePuerto(v.interfaz).modo !== "troncal") { return null; }
    return nombreDe(estado, v.dispositivo.id) + " " + v.interfaz.id;
  }

  function problemaVlanHacia(estado, idA, ifA, ip, comoGateway) {
    if (!hayVlan(estado)) { return null; }
    var devA = buscarDispositivo(estado, idA);
    var nombreA = nombreDe(estado, idA);
    var enlaces = estado.topologia.enlaces || [];
    function enlaceDe(id) { return enlaces.filter(function (e) { return e.id === id; })[0]; }
    var adelante = recorrerSegmentoConVlan(estado, idA, ifA);
    var fisicoA;
    var antes = estado.sinVlan;
    estado.sinVlan = true;
    try { fisicoA = recorrerSegmentoConVlan(estado, idA, ifA).visitados; } finally { estado.sinVlan = antes; }
    var duenos = configuradosConIp(estado, ip).filter(function (d) { return !(d.dispositivo.id === idA && d.interfaz.id === ifA); });
    var mejor = null;
    for (var i = 0; i < duenos.length && !mejor; i++) {
      var dueno = duenos[i];
      var claveFisica = clavePuerto(dueno.dispositivo.id, puertoFisico(estado, dueno.dispositivo.id, dueno.interfaz.id));
      if (!fisicoA[claveFisica]) { continue; }
      // Los cables del camino físico entre los dos.
      var enCamino = {};
      for (var c = claveFisica; c; c = fisicoA[c].desde) { if (fisicoA[c].enlace) { enCamino[fisicoA[c].enlace] = true; } }
      var devD = dueno.dispositivo;
      var vuelta = recorrerSegmentoConVlan(estado, devD.id, dueno.interfaz.id);
      function relevantes(lista) {
        return lista.filter(function (x) {
          return enCamino[x.enlace] && (x.motivo === "no-permitida" || x.motivo === "etiquetada-en-acceso" || x.motivo === "sin-subinterfaz");
        })[0];
      }
      // Primero lo que se descarta en la ida (un troncal que no la permite, un puerto de acceso que recibe
      // etiquetas, un router sin subinterfaz); después las nativas que no coinciden; por último, lo de la vuelta.
      var tiraIda = relevantes(adelante.descartes);
      if (tiraIda) { mejor = problemaDeNativasPorDescarte(estado, tiraIda) || problemaDeDescarte(estado, tiraIda, nombreA, comoGateway); continue; }
      var cruces = adelante.cruces.concat(vuelta.cruces).filter(function (x) { return enCamino[x.enlace]; });
      if (cruces.length) {
        mejor = problemaDeNativas(estado, enlaceDe(cruces[0].enlace));
        continue;
      }
      var tira = relevantes(vuelta.descartes);
      if (tira) { mejor = problemaDeNativasPorDescarte(estado, tira) || problemaDeDescarte(estado, tira, nombreA, comoGateway); continue; }
      // Camino limpio: cada uno está en su VLAN.
      var vlanA = vlanDelPuerto(estado, idA, ifA);
      var vlanD = vlanDelPuerto(estado, devD.id, dueno.interfaz.id);
      // Sin las dos VLAN, o con la misma, el problema no es una VLAN: que lo explique el diagnóstico de siempre.
      if (vlanA === null || vlanD === null || vlanA === vlanD) { continue; }
      if (comoGateway) {
        mejor = {
          codigo: "D41",
          ctx: { equipo: nombreA, vlanEquipo: vlanA, gateway: ip, router: nombreDe(estado, devD.id), interfaz: dueno.interfaz.id, vlanGateway: vlanD },
          detalle: nombreDe(estado, devD.id) + " tiene " + ip + " en " + dueno.interfaz.id + ", que es de la VLAN " + vlanD + "; " + nombreA + " está en la " + vlanA + "."
        };
      } else {
        var redA = Red.direccionDeRed(ip, devA && buscarInterfaz(devA, ifA) ? buscarInterfaz(devA, ifA).prefijo : 24);
        mejor = {
          codigo: "D38",
          ctx: {
            origen: nombreA, destinoNombre: nombreDe(estado, devD.id), vlanOrigen: vlanA, vlanDestino: vlanD,
            red: redA + "/" + (buscarInterfaz(devA, ifA) || {}).prefijo,
            origenTroncal: troncalVecino(estado, idA, ifA), destinoTroncal: troncalVecino(estado, devD.id, dueno.interfaz.id)
          },
          detalle: nombreA + " está en la VLAN " + vlanA + " y " + nombreDe(estado, devD.id) + " en la " + vlanD + "."
        };
      }
    }
    // Hacia la puerta de enlace, el router puede no tener ni la IP: recibe la VLAN y no tiene subinterfaz.
    if (!mejor && comoGateway) {
      var sinSub = adelante.descartes.filter(function (x) { return x.motivo === "sin-subinterfaz"; })[0];
      if (sinSub) { mejor = problemaDeDescarte(estado, sinSub, nombreA, true); }
    }
    return mejor;
  }

  // D40: un cable sin etiqueta que une dos puertos con VLAN distintas (nativas que no coinciden, o dos accesos distintos).
  function problemaDeNativas(estado, e) {
    var devA = buscarDispositivo(estado, e.a.dispositivo), devB = buscarDispositivo(estado, e.b.dispositivo);
    var da = sinEtiquetaDe(devA, buscarInterfaz(devA, e.a.interfaz)), db = sinEtiquetaDe(devB, buscarInterfaz(devB, e.b.interfaz));
    var ctx40 = {
      cable: mayuscula(cableEntre(estado, e)), puertoA: nombreDe(estado, e.a.dispositivo) + " " + e.a.interfaz, descA: da.texto,
      puertoB: nombreDe(estado, e.b.dispositivo) + " " + e.b.interfaz, descB: db.texto, vlanA: da.vlan, vlanB: db.vlan,
      nativas: /troncal/.test(da.texto) && /troncal/.test(db.texto)
    };
    return { codigo: "D40", ctx: ctx40, detalle: ctx40.cable + " une dos puertos con VLAN sin etiqueta distintas (" + da.vlan + " y " + db.vlan + ")." };
  }

  // Si lo que se descartó es lo que iba sin etiqueta (la nativa de ese puerto no está permitida) y las dos puntas del
  // troncal tienen nativas distintas, la causa de fondo son las nativas (D40), no la lista de VLAN permitidas.
  function problemaDeNativasPorDescarte(estado, descarte) {
    if (descarte.motivo !== "no-permitida" || descarte.salida) { return null; }
    var e = (estado.topologia.enlaces || []).filter(function (x) { return x.id === descarte.enlace; })[0];
    var partes = partesDeClave(estado, descarte.clave);
    if (!e || !partes.interfaz || !entiendeVlan(partes.dispositivo)) { return null; }
    var cfg = vlanDePuerto(partes.interfaz);
    if (cfg.modo !== "troncal" || cfg.nativa !== descarte.vlan) { return null; }
    var devA = buscarDispositivo(estado, e.a.dispositivo), devB = buscarDispositivo(estado, e.b.dispositivo);
    var da = sinEtiquetaDe(devA, buscarInterfaz(devA, e.a.interfaz)), db = sinEtiquetaDe(devB, buscarInterfaz(devB, e.b.interfaz));
    return da.vlan !== db.vlan && /troncal/.test(da.texto) && /troncal/.test(db.texto) ? problemaDeNativas(estado, e) : null;
  }

  // El problema que explica un descarte del recorrido: D41 (router sin subinterfaz) o D39 (puerto que no la deja pasar).
  function problemaDeDescarte(estado, descarte, nombreA, comoGateway) {
    var partes = partesDeClave(estado, descarte.clave);
    var e = (estado.topologia.enlaces || []).filter(function (x) { return x.id === descarte.enlace; })[0];
    var nombreEquipo = nombreDe(estado, partes.id);
    if (descarte.motivo === "sin-subinterfaz") {
      return {
        codigo: "D41",
        ctx: { sinSubinterfaz: true, equipo: nombreA, vlan: descarte.vlan, router: nombreEquipo, puerto: partes.puerto },
        detalle: nombreEquipo + " recibe la VLAN " + descarte.vlan + " por " + partes.puerto + " y no tiene la subinterfaz " + partes.puerto + "." + descarte.vlan + "."
      };
    }
    var cfg = partes.interfaz ? vlanDePuerto(partes.interfaz) : { permitidas: null };
    var ctx39 = {
      vlan: descarte.vlan, equipo: nombreEquipo, puerto: partes.puerto, cable: e ? cableEntre(estado, e) : "el cable",
      permitidas: cfg.permitidas ? (textoRangos(cfg.permitidas) || "ninguna") : "todas", acceso: descarte.motivo === "etiquetada-en-acceso",
      salida: !!descarte.salida
    };
    return { codigo: "D39", ctx: ctx39, detalle: nombreEquipo + " " + partes.puerto + " no deja pasar la VLAN " + descarte.vlan + "." };
  }

  // Las ONT que hoy reciben la bajada de un puerto PON de la OLT.
  function ontsDe(estado, idOlt, ifPon) {
    var onts = [], vistos = {}, cola = [{ dispositivo: idOlt, interfaz: ifPon }];
    while (cola.length) {
      var actual = cola.shift();
      enlacesDe(estado, actual.dispositivo, actual.interfaz).forEach(function (e) {
        if (!tramaPasa(estado, e)) { return; }
        var otro = e.a.dispositivo === actual.dispositivo && e.a.interfaz === actual.interfaz ? e.b : e.a;
        var dev = buscarDispositivo(estado, otro.dispositivo);
        if (esOnt(dev) && onts.indexOf(dev.id) < 0) { onts.push(dev.id); }
        if (esSplitter(dev) && otro.interfaz === "in" && !vistos[dev.id]) {
          vistos[dev.id] = true;
          dev.interfaces.forEach(function (f) { if (f.id !== "in") { cola.push({ dispositivo: dev.id, interfaz: f.id }); } });
        }
      });
    }
    return onts;
  }

  // Cómo viaja una trama por la red óptica: la subida por turnos y la bajada en difusión. La ONT es
  // la que está del otro lado de los splitters, aunque haga puente y no sea un extremo de la trama.
  function pasosPon(estado, trama) {
    var ids = [trama.de.dispositivo].concat(trama.atraviesa || [], [trama.a.dispositivo]);
    var equipos = ids.map(function (id) { return buscarDispositivo(estado, id); });
    var pasos = [];
    function pasandoSplitters(desde, sentido) {
      var i = desde;
      while (esSplitter(equipos[i])) { i += sentido; }
      return i === desde ? null : equipos[i];
    }
    equipos.forEach(function (olt, i) {
      if (!esOlt(olt)) { return; }
      var nombreOlt = nombreDe(estado, olt.id);
      var origen = pasandoSplitters(i - 1, -1);
      if (esOnt(origen)) {
        pasos.push({ titulo: "Subida por turnos (GPON)", detalle: nombreDe(estado, origen.id) + " transmite sólo en su turno, que le asigna " +
          nombreOlt + " (TDMA). El splitter lleva la luz a la OLT: las otras ONT no la reciben." });
      }
      var destino = pasandoSplitters(i + 1, 1);
      if (esOnt(destino)) {
        var puerto = olt.interfaces.filter(function (f) { return rolPon(olt, f) === "olt" && ontsDe(estado, olt.id, f.id).indexOf(destino.id) >= 0; })[0];
        var n = puerto ? ontsDe(estado, olt.id, puerto.id).length : 1;
        pasos.push({ titulo: "Bajada en difusión (GPON)", detalle: nombreOlt + " emite una vez y el splitter copia la luz: " +
          (n === 1 ? "la ONT conectada recibe la trama" : "las " + n + " ONT reciben la trama") +
          " y sólo " + nombreDe(estado, destino.id) + " la acepta (va cifrada con AES)." });
      }
    });
    return pasos;
  }

  // El firewall es un router con estado: recuerda las conversaciones que
  // dejó pasar y deja volver sus respuestas sin revisar las reglas.
  function esFirewall(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "router" && dispositivo.modelo === "firewall";
  }

  function esRouter(dispositivo) {
    return !!dispositivo && (dispositivo.tipo === "router" || dispositivo.tipo === "internet");
  }

  /* Bridge de un router (como en RouterOS): los puertos marcados enBridge conmutan entre sí como un
   * switch interno, y la interfaz virtual "bridge" lleva la IP del grupo. crearEstado la agrega a la
   * copia del router; en el archivo, el router declara "bridge": { ip, prefijo }. */
  var ID_BRIDGE = "bridge";

  function tieneBridge(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "router" && !!dispositivo.bridge && typeof dispositivo.bridge === "object";
  }

  function esInterfazBridge(iface) {
    return !!iface && iface.medio === "bridge";
  }

  function miembrosBridge(dispositivo) {
    if (!tieneBridge(dispositivo)) { return []; }
    return dispositivo.interfaces.filter(function (f) { return !!f.enBridge && !esInterfazBridge(f); });
  }

  // Si el puerto es parte del bridge de un router encendido, los puertos del grupo por los que hoy
  // pasa una trama dentro del router (los miembros habilitados y la interfaz bridge).
  function grupoBridgeDe(dispositivo, idInterfaz) {
    if (!tieneBridge(dispositivo) || !dispositivo.encendido) { return []; }
    var f = buscarInterfaz(dispositivo, idInterfaz);
    if (!f || !f.habilitada || !(f.enBridge || esInterfazBridge(f))) { return []; }
    return dispositivo.interfaces.filter(function (x) { return x.habilitada && (x.enBridge || esInterfazBridge(x)); });
  }

  // Los enlaces por los que sale una interfaz: los de su puerto o, si es el bridge, los de todos sus
  // miembros habilitados.
  function enlacesDePuerto(estado, dispositivo, iface) {
    if (!dispositivo || !iface) { return []; }
    if (!esInterfazBridge(iface)) { return enlacesDe(estado, dispositivo.id, iface.id); }
    var todos = [];
    miembrosBridge(dispositivo).forEach(function (m) {
      if (m.habilitada) { todos = todos.concat(enlacesDe(estado, dispositivo.id, m.id)); }
    });
    return todos;
  }

  // El enlace por el que sale la trama de un puerto hacia otro puerto del segmento: el suyo o, desde
  // el bridge, el del miembro que lleva al destino.
  function enlaceHacia(estado, dispositivo, iface, idDestino, ifDestino) {
    if (!esInterfazBridge(iface)) { return enlacesDe(estado, dispositivo.id, iface.id)[0] || null; }
    var ids = caminoL2(estado, dispositivo.id, iface.id, idDestino, ifDestino);
    var todos = estado.topologia.enlaces || [];
    for (var i = 0; i < todos.length; i++) {
      if (todos[i].id === ids[0]) { return todos[i]; }
    }
    return null;
  }

  /* ---------------- VLAN (802.1Q) ----------------
   * Un puerto de switch es de acceso (una VLAN, sin etiqueta) o troncal (varias VLAN: la nativa viaja
   * sin etiqueta y las demás con la suya). Sin "vlan", el puerto es de acceso en la VLAN 1, así que una
   * red sin VLAN se comporta como siempre. Un router entrega la trama etiquetada a su subinterfaz de
   * esa VLAN ("eth0.10"). Las PC, los servidores y los AP no entienden etiquetas, y el hub repite la
   * trama tal cual. Toda la semántica sale de salidaVlan y entradaVlan: las usan el recorrido del
   * segmento, los dominios y los diagnósticos, para que no puedan discrepar. */
  var VLAN_DE_FABRICA = 1;

  // Los switches que entienden VLAN: los de capa 2, salvo el hub (repite) y la OLT (red óptica).
  function entiendeVlan(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "switch-l2" && !esHub(dispositivo) && !esOlt(dispositivo);
  }

  function idVlanValido(x) {
    return typeof x === "number" && Math.floor(x) === x && x >= 1 && x <= 4094 ? x : null;
  }

  // La configuración efectiva de un puerto de switch: { modo: "acceso", id } o
  // { modo: "troncal", permitidas (null = todas), nativa }.
  function vlanDePuerto(iface) {
    var v = iface && iface.vlan;
    if (v && v.modo === "troncal") {
      return {
        modo: "troncal",
        permitidas: Array.isArray(v.permitidas) ? v.permitidas.filter(idVlanValido) : null,
        nativa: idVlanValido(v.nativa) || VLAN_DE_FABRICA
      };
    }
    return { modo: "acceso", id: (v && v.modo === "acceso" && idVlanValido(v.id)) || VLAN_DE_FABRICA };
  }

  function troncalPermite(cfg, vlan) {
    return cfg.permitidas === null || cfg.permitidas.indexOf(vlan) >= 0;
  }

  function esSubinterfaz(iface) {
    return !!iface && iface.medio === "vlan";
  }

  // El puerto físico de una interfaz: el padre, si es una subinterfaz; si no, ella misma.
  function puertoFisico(estado, idDispositivo, idInterfaz) {
    var f = buscarInterfaz(buscarDispositivo(estado, idDispositivo), idInterfaz);
    return esSubinterfaz(f) ? f.padre : idInterfaz;
  }

  // La punta del enlace que no es la del puerto dado. Una subinterfaz usa el cable de su puerto.
  function puntaOpuesta(estado, enlace, idDispositivo, idInterfaz) {
    var fisico = puertoFisico(estado, idDispositivo, idInterfaz);
    return enlace.a.dispositivo === idDispositivo && enlace.a.interfaz === fisico ? enlace.b : enlace.a;
  }

  // Las subinterfaces que declara un puerto del router en el archivo, convertidas en interfaces del
  // estado: "eth0.10", con la MAC del puerto (como en Cisco) y habilitada si el puerto lo está. No se
  // crean en un puerto del bridge ni en uno inalámbrico (el validador avisa).
  function subinterfacesDeclaradas(dispositivo) {
    var nuevas = [];
    if (!dispositivo || dispositivo.tipo !== "router") { return nuevas; }
    dispositivo.interfaces.forEach(function (f) {
      if (!Array.isArray(f.subinterfaces) || f.enBridge || f.medio === "wireless" || esSubinterfaz(f) || esInterfazBridge(f)) { return; }
      f.subinterfaces.forEach(function (s) {
        var vlan = s && idVlanValido(s.vlan);
        if (!vlan || subinterfazDe({ interfaces: nuevas }, f.id, vlan)) { return; }
        var sub = {
          id: f.id + "." + vlan, nombre: f.id + "." + vlan, medio: "vlan", padre: f.id, vlan: vlan,
          modo: "estatico", ip: s.ip || null, prefijo: s.prefijo, nat: !!s.nat, mac: f.mac
        };
        // Es el mismo puerto: si se deshabilita (o se simula habilitarlo), la subinterfaz lo sigue.
        Object.defineProperty(sub, "habilitada", {
          enumerable: true, configurable: true,
          get: function () { return f.habilitada !== false; },
          set: function (valor) { f.habilitada = valor; }
        });
        nuevas.push(sub);
      });
    });
    return nuevas;
  }

  function subinterfazDe(dispositivo, idPadre, vlan) {
    var lista = (dispositivo && dispositivo.interfaces) || [];
    for (var i = 0; i < lista.length; i++) {
      if (esSubinterfaz(lista[i]) && lista[i].padre === idPadre && lista[i].vlan === vlan) { return lista[i]; }
    }
    return null;
  }

  // Qué pone en el cable el puerto iface de un equipo para una trama de la VLAN v: { etiqueta } (null es
  // sin etiqueta), o null si por ese puerto no sale. En un hub, v es la etiqueta misma; en un equipo que
  // no entiende VLAN, v es null.
  function salidaVlan(dispositivo, iface, v) {
    if (entiendeVlan(dispositivo)) {
      var cfg = vlanDePuerto(iface);
      if (cfg.modo === "acceso") { return v === cfg.id ? { etiqueta: null } : null; }
      if (!troncalPermite(cfg, v)) { return null; }
      return { etiqueta: v === cfg.nativa ? null : v };
    }
    if (esSubinterfaz(iface)) { return { etiqueta: iface.vlan }; }
    if (esHub(dispositivo)) { return { etiqueta: v === undefined ? null : v }; }
    return { etiqueta: null };
  }

  // Qué hace un equipo con lo que le entra por el puerto iface con esa etiqueta (null es sin etiqueta):
  // { vlan, interfaz } si la toma (interfaz: el puerto o la subinterfaz que la recibe), o
  // { descarte: motivo, vlan } si la tira.
  function entradaVlan(dispositivo, iface, etiqueta) {
    var t = etiqueta === undefined ? null : etiqueta;
    if (entiendeVlan(dispositivo)) {
      var cfg = vlanDePuerto(iface);
      if (cfg.modo === "acceso") {
        return t === null ? { vlan: cfg.id, interfaz: iface.id } : { descarte: "etiquetada-en-acceso", vlan: t };
      }
      var vlan = t === null ? cfg.nativa : t;
      return troncalPermite(cfg, vlan) ? { vlan: vlan, interfaz: iface.id } : { descarte: "no-permitida", vlan: vlan };
    }
    if (esHub(dispositivo)) { return { vlan: t, interfaz: iface.id }; }
    if (t === null) { return { vlan: null, interfaz: iface.id }; }
    if (dispositivo && dispositivo.tipo === "router") {
      var sub = subinterfazDe(dispositivo, iface.id, t);
      return sub ? { vlan: t, interfaz: sub.id } : { descarte: "sin-subinterfaz", vlan: t };
    }
    return { descarte: "etiqueta-a-equipo", vlan: t };
  }

  // La nube "internet" representa todas las direcciones públicas: es dueña
  // de cualquier destino público que no esté en sus propias redes.
  // Filtrado mínimo y sin estado: cada regla tiene una acción (bloquear o
  // permitir) y dos redes en formato CIDR. Las reglas se leen en orden, gana
  // la primera que coincide con origen y destino del paquete, y lo que no
  // coincide con ninguna pasa.
  function parsearCidr(texto) {
    var partes = String(texto === undefined || texto === null ? "" : texto).trim().split("/");
    if (partes.length !== 2 || !/^\d{1,2}$/.test(partes[1])) {
      return null;
    }
    var prefijo = parseInt(partes[1], 10);
    if (!Red.esIpValida(partes[0]) || prefijo < 0 || prefijo > 32) {
      return null;
    }
    return { red: Red.direccionDeRed(partes[0], prefijo), prefijo: prefijo };
  }

  // La primera regla que coincide con el paquete: origen, destino y, si la
  // regla los dice, protocolo, puerto de destino y puerto de entrada.
  function reglaQueAplica(router, ipOrigen, ipDestino, paquete, entrada) {
    paquete = paquete || { protocolo: "icmp" };
    var reglas = Array.isArray(router.reglas) ? router.reglas : [];
    for (var i = 0; i < reglas.length; i++) {
      var regla = reglas[i];
      var o = regla && parsearCidr(regla.origen);
      var d = regla && parsearCidr(regla.destino);
      if (!o || !d) {
        continue;
      }
      if (regla.protocolo && regla.protocolo !== paquete.protocolo) { continue; }
      if (regla.puerto && Number(regla.puerto) !== Number(paquete.puertoDestino)) { continue; }
      if (regla.entrada && regla.entrada !== entrada) { continue; }
      if (Red.mismaRed(ipOrigen, o.red, o.prefijo) && Red.mismaRed(ipDestino, d.red, d.prefijo)) {
        return { indice: i, regla: regla, origen: o.red + "/" + o.prefijo, destino: d.red + "/" + d.prefijo };
      }
    }
    return null;
  }

  function textoRegla(regla, origen, destino) {
    var que = regla.protocolo ? regla.protocolo.toUpperCase() + (regla.puerto ? " " + regla.puerto : "") : "el tráfico";
    return que + " de " + (origen || regla.origen) + " hacia " + (destino || regla.destino) +
      (regla.entrada ? " que entra por " + regla.entrada : "");
  }

  function textoPaquete(paquete, ipOrigen, ipDestino) {
    paquete = paquete || { protocolo: "icmp" };
    if (paquete.protocolo === "icmp") { return "el paquete ICMP (ping) de " + ipOrigen + " hacia " + ipDestino; }
    return "el paquete " + paquete.protocolo.toUpperCase() + " de " + ipOrigen + ":" + paquete.puertoOrigen + " hacia " + ipDestino + ":" + paquete.puertoDestino;
  }

  function invertirPaquete(paquete) {
    if (!paquete || paquete.protocolo === "icmp") { return { protocolo: "icmp" }; }
    return { protocolo: paquete.protocolo, puertoOrigen: paquete.puertoDestino, puertoDestino: paquete.puertoOrigen };
  }

  function esInternet(dispositivo) {
    return !!dispositivo && dispositivo.tipo === "internet";
  }

  // Redirección de puertos (NAT de destino, SRE-1021): la regla del router
  // que corresponde a un segmento que llega a la IP de su puerto con NAT.
  function redireccionDe(dev, iface, ip, paquete) {
    if (!esRouter(dev) || esInternet(dev) || !iface || !iface.nat || iface.ip !== ip) { return null; }
    if (!paquete || (paquete.protocolo !== "tcp" && paquete.protocolo !== "udp")) { return null; }
    return (dev.redirecciones || []).filter(function (r) {
      return r && r.protocolo === paquete.protocolo && Number(r.puerto) === Number(paquete.puertoDestino) &&
        Red.esIpValida(r.ipInterna) && Number(r.puertoInterno) >= 1 && Number(r.puertoInterno) <= 65535;
    })[0] || null;
  }

  // Internet que une sitios (SRE-1031): si una IP pública es de un equipo
  // del lienzo, la nube no responde ella. Se busca por los cables, sin
  // cruzar nubes y sin mirar si están caídos (eso lo revisa el ruteo), la
  // nube más cercana al sitio de ese equipo y su vecino en la red de la
  // nube. Devuelve null si ningún equipo del lienzo tiene la IP, o
  // { dueno, nube: null } si su sitio no llega a ninguna nube.
  function cruceDeInternet(estado, ip) {
    var duenos = configuradosConIp(estado, ip).filter(function (e) { return !esInternet(e.dispositivo); });
    if (!duenos.length) { return null; }
    var enlaces = estado.topologia.enlaces || [];
    var sinVecino = null;
    for (var i = 0; i < duenos.length; i++) {
      var dueno = duenos[i].dispositivo;
      var dist = {};
      dist[dueno.id] = 0;
      var cola = [dueno.id];
      var nubes = [];
      while (cola.length) {
        var id = cola.shift();
        enlaces.forEach(function (e) {
          var otro = e.a.dispositivo === id ? e.b.dispositivo : (e.b.dispositivo === id ? e.a.dispositivo : null);
          if (!otro || dist.hasOwnProperty(otro)) { return; }
          dist[otro] = dist[id] + 1;
          var dev = buscarDispositivo(estado, otro);
          if (esInternet(dev)) { nubes.push(dev); } else if (dev) { cola.push(otro); }
        });
      }
      for (var n = 0; n < nubes.length; n++) {
        var ifNube = (nubes[n].interfaces || []).filter(function (f) {
          return f.habilitada && f.ip && Red.esIpValida(f.ip) && prefijoValido(f.prefijo);
        })[0];
        if (!ifNube) { continue; }
        // El vecino: el equipo del sitio, más cerca del dueño, con una IP
        // en la red de la nube.
        var vecino = null;
        Object.keys(dist).forEach(function (idV) {
          var dev = buscarDispositivo(estado, idV);
          if (!dev || esInternet(dev)) { return; }
          (dev.interfaces || []).forEach(function (f) {
            if (f.ip && Red.esIpValida(f.ip) && f.ip !== ifNube.ip && Red.mismaRed(f.ip, ifNube.ip, ifNube.prefijo) &&
                (!vecino || dist[idV] < dist[vecino.dispositivo.id])) {
              vecino = { dispositivo: dev, interfaz: f };
            }
          });
        });
        var opcion = { dueno: dueno, nube: nubes[n], ifNube: ifNube, vecino: vecino };
        // Una nube sin vecino en el sitio no sirve si hay otra que sí.
        if (vecino) { return opcion; }
        sinVecino = sinVecino || opcion;
      }
    }
    // Ninguna nube tiene vecino: la primera, para que D34 diga por qué.
    return sinVecino || { dueno: duenos[0].dispositivo, nube: null };
  }

  function destinoEnInternet(dispositivo, ip) {
    if (!esInternet(dispositivo) || Red.clasificar(ip) !== "publica") { return false; }
    return !(dispositivo.interfaces || []).some(function (f) {
      return f.habilitada && f.ip && Red.esIpValida(f.ip) && prefijoValido(f.prefijo) && Red.mismaRed(f.ip, ip, f.prefijo);
    });
  }

  function prefijoValido(prefijo) {
    return typeof prefijo === "number" && Math.floor(prefijo) === prefijo && prefijo >= 0 && prefijo <= 32;
  }

  function distanciaEuclidiana(a, b) {
    var dx = (a.x || 0) - (b.x || 0);
    var dy = (a.y || 0) - (b.y || 0);
    return Math.sqrt(dx * dx + dy * dy);
  }

  function mediosCompatibles(estado, enlace) {
    var a = buscarInterfaz(buscarDispositivo(estado, enlace.a.dispositivo), enlace.a.interfaz);
    var b = buscarInterfaz(buscarDispositivo(estado, enlace.b.dispositivo), enlace.b.interfaz);
    if (!a || !b) {
      return { ok: false, medioA: a ? a.medio : "?", medioB: b ? b.medio : "?" };
    }
    var ok = enlace.tipo === a.medio && enlace.tipo === b.medio;
    return { ok: ok, medioA: a.medio, medioB: b.medio };
  }

  // Chequea el tramo wireless por distancia. Devuelve {aplica, enAlcance, distancia}.
  function chequeoWireless(estado, enlace) {
    if (!enlace || enlace.tipo !== "wireless") {
      return { aplica: false, enAlcance: true, distancia: null };
    }
    var a = buscarDispositivo(estado, enlace.a.dispositivo);
    var b = buscarDispositivo(estado, enlace.b.dispositivo);
    if (!a || !b) {
      return { aplica: true, enAlcance: false, distancia: null };
    }
    var d = distanciaEuclidiana(a, b);
    return { aplica: true, enAlcance: d <= estado.umbralWireless, distancia: Math.round(d) };
  }

  function vecinoDe(estado, idDispositivo, idInterfaz) {
    var enlaces = enlacesDe(estado, idDispositivo, idInterfaz);
    if (!enlaces.length) {
      return null;
    }
    var enlace = enlaces[0];
    var otroExtremo = puntaOpuesta(estado, enlace, idDispositivo, idInterfaz);
    return {
      dispositivo: buscarDispositivo(estado, otroExtremo.dispositivo),
      interfaz: buscarInterfaz(buscarDispositivo(estado, otroExtremo.dispositivo), otroExtremo.interfaz),
      enlace: enlace
    };
  }

  // Dominio de broadcast (segmento L2) visto desde un puerto: se atraviesan
  // los conmutadores encendidos (switch y punto de acceso) y el abanico de
  // enlaces de un puerto en modo ap; los hosts y routers son borde, salvo
  // por ese abanico dentro de su propio puerto ap. Un enlace wireless sólo
  // se cruza en up, con medios y modos compatibles y dentro del alcance:
  // cada cliente tiene su propia distancia al AP.
  function segmentoL2(estado, idDispositivo, idInterfaz) {
    // Las claves con «~» son el segundo paso de una trama por un splitter, no puertos.
    return Object.keys(recorrerSegmento(estado, idDispositivo, idInterfaz))
      .filter(function (clave) { return clave.indexOf("~") < 0; });
  }

  /* La OLT devuelve hacia abajo lo que le subió: la trama vuelve a salir por el mismo cable y el
   * splitter la copia a sus otras salidas. Los puertos del splitter por los que ya pasó de subida se
   * anotan de nuevo con «~», para poder reconstruir el camino completo. */
  function bajarPorSplitter(estado, visitados, cola, anotar, idSplitter, desde, idEnlace) {
    var entrada = clavePuerto(idSplitter, "~in");
    if (visitados[entrada]) { return; }
    visitados[entrada] = { desde: desde, enlace: idEnlace, vlan: null, etiqueta: null };
    buscarDispositivo(estado, idSplitter).interfaces.forEach(function (puerto) {
      if (puerto.id === "in") { return; }
      var clave = clavePuerto(idSplitter, puerto.id);
      if (visitados[clave]) { clave = clavePuerto(idSplitter, "~" + puerto.id); }
      visitados[clave] = { desde: entrada, enlace: null, vlan: null, etiqueta: null };
      enlacesDe(estado, idSplitter, puerto.id).forEach(function (e) {
        if (!tramaPasa(estado, e)) { return; }
        var otro = e.a.dispositivo === idSplitter && e.a.interfaz === puerto.id ? e.b : e.a;
        if (esSplitter(buscarDispositivo(estado, otro.dispositivo))) {
          bajarPorSplitter(estado, visitados, cola, anotar, otro.dispositivo, clave, e.id);
          return;
        }
        var destino = clavePuerto(otro.dispositivo, otro.interfaz);
        if (!anotar(destino, null, { desde: clave, enlace: e.id, vlan: null, etiqueta: null })) { return; }
        cola.push({ clave: destino, vlan: null });
      });
    });
  }

  // Mismo recorrido que segmentoL2, pero cada puerto alcanzado recuerda de
  // qué puerto vino y por qué enlace (null en el salto interno de un
  // conmutador, de un puerto suyo a otro). Sirve para dibujar la difusión y
  // para reconstruir el camino de una trama dentro del segmento.
  function recorrerSegmento(estado, idDispositivo, idInterfaz) {
    return recorrerSegmentoConVlan(estado, idDispositivo, idInterfaz).visitados;
  }

  function claveConVlan(clave, vlan) {
    return clave + "@" + (vlan === null || vlan === undefined ? "-" : vlan);
  }

  /* El recorrido respeta las VLAN: un switch inunda sólo los puertos de la VLAN de la trama, cada
   * cable la lleva con o sin etiqueta (salidaVlan) y el equipo de enfrente la toma o la tira
   * (entradaVlan). Por dentro, un puerto se visita una vez por VLAN («equipo:puerto@vlan»): un
   * troncal se cruza una vez por cada una. Afuera, en «visitados», cada puerto queda con su primera
   * visita: { desde, enlace, vlan, etiqueta } (etiqueta: la que llevó el cable por el que llegó).
   * Además devuelve los descartes ({ clave, enlace, motivo, vlan }), los cruces de un cable sin
   * etiqueta cuyas puntas están en VLAN distintas ({ enlace, de, a }: nativas que no coinciden) y las
   * llegadas ({ clave, vlan }: cada entrada por un cable, en cada VLAN, donde aprenden los switches).
   * Con estado.sinVlan, todo viaja sin etiqueta y los switches inundan todos sus puertos: es el
   * camino físico, para explicar por qué una VLAN corta el paso. */
  function recorrerSegmentoConVlan(estado, idDispositivo, idInterfaz) {
    var sinVlan = !!estado.sinVlan;
    function sale(dev, iface, v) {
      if (sinVlan || !iface) { return { etiqueta: null }; }
      return salidaVlan(dev, iface, v);
    }
    function entra(dev, iface, idInterfazLlegada, etiqueta) {
      if (sinVlan || !iface) { return { vlan: null, interfaz: idInterfazLlegada }; }
      return entradaVlan(dev, iface, etiqueta);
    }
    var visitados = {}, vistos = {}, descartes = [], cruces = [], llegadas = [];
    function anotar(clave, vlan, info) {
      var k = claveConVlan(clave, vlan);
      if (vistos[k]) { return false; }
      vistos[k] = true;
      if (!visitados[clave]) { visitados[clave] = info; }
      // Cada entrada por un cable, en cada VLAN: ahí aprenden los switches.
      if (info.enlace) { llegadas.push({ clave: clave, vlan: vlan }); }
      return true;
    }
    function agregarUnico(lista, item, claves) {
      var ya = lista.some(function (x) { return claves.every(function (c) { return x[c] === item[c]; }); });
      if (!ya) { lista.push(item); }
    }
    var inicio = clavePuerto(idDispositivo, idInterfaz);
    var devInicio = buscarDispositivo(estado, idDispositivo);
    var ifInicio = buscarInterfaz(devInicio, idInterfaz);
    // Desde un puerto de switch, la trama es de la VLAN de ese puerto.
    var vlanInicio = !sinVlan && ifInicio && entiendeVlan(devInicio) ? entradaVlan(devInicio, ifInicio, null).vlan : null;
    anotar(inicio, vlanInicio, { desde: null, enlace: null, vlan: vlanInicio, etiqueta: null });
    var cola = [{ clave: inicio, vlan: vlanInicio }];
    while (cola.length > 0) {
      var item = cola.shift();
      var actual = item.clave, v = item.vlan;
      var partes = actual.split(":");
      var devId = partes[0];
      var ifId = partes.slice(1).join(":");
      var dev = buscarDispositivo(estado, devId);
      // El bridge de un router conmuta entre sus puertos, como un switch interno. Sólo sin etiqueta.
      var grupo = v === null ? grupoBridgeDe(dev, ifId) : [];
      for (var gi = 0; gi < grupo.length; gi++) {
        var claveGrupo = clavePuerto(devId, grupo[gi].id);
        if (anotar(claveGrupo, null, { desde: actual, enlace: null, vlan: null, etiqueta: null })) {
          cola.push({ clave: claveGrupo, vlan: null });
        }
      }
      var salida = sale(dev, buscarInterfaz(dev, ifId), v);
      if (!salida) { continue; }
      var enlaces = enlacesDe(estado, devId, ifId);
      for (var li = 0; li < enlaces.length; li++) {
        var enlace = enlaces[li];
        // Nunca vuelve por el cable por el que llegó (los demás cables del puerto, sí: los clientes de un AP).
        if (enlace.id === item.porEnlace || !tramaPasa(estado, enlace)) {
          continue;
        }
        var otro = puntaOpuesta(estado, enlace, devId, ifId);
        var devVecino = buscarDispositivo(estado, otro.dispositivo);
        var llega = entra(devVecino, buscarInterfaz(devVecino, otro.interfaz), otro.interfaz, salida.etiqueta);
        if (llega.descarte) {
          agregarUnico(descartes, { clave: clavePuerto(otro.dispositivo, otro.interfaz), enlace: enlace.id, motivo: llega.descarte, vlan: llega.vlan },
            ["clave", "motivo", "vlan"]);
          continue;
        }
        var vlanVecino = llega.vlan;
        var claveOtra = clavePuerto(otro.dispositivo, llega.interfaz);
        if (!sinVlan && salida.etiqueta === null && entiendeVlan(dev) && entiendeVlan(devVecino) && v !== vlanVecino) {
          agregarUnico(cruces, { enlace: enlace.id, de: v, a: vlanVecino }, ["enlace", "de", "a"]);
        }
        if (!anotar(claveOtra, vlanVecino, { desde: actual, enlace: enlace.id, vlan: vlanVecino, etiqueta: salida.etiqueta })) {
          continue;
        }
        // Si el vecino es un conmutador encendido, el broadcast inunda todos
        // sus puertos de esa VLAN: se agregan los equipos del otro lado de cada puerto.
        if (esConmutador(devVecino) && devVecino.encendido) {
          for (var i = 0; i < devVecino.interfaces.length; i++) {
            var puerto = devVecino.interfaces[i];
            if (!sinVlan && entiendeVlan(devVecino) && !salidaVlan(devVecino, puerto, vlanVecino)) {
              // Un troncal con cable que no deja salir esta VLAN no la lleva: queda anotado para explicarlo (D39).
              var enfrente = vlanDePuerto(puerto).modo === "troncal" ? vecinoDe(estado, devVecino.id, puerto.id) : null;
              if (enfrente && enfrente.interfaz && entiendeEtiquetas(enfrente.dispositivo, enfrente.interfaz)) {
                enlacesDe(estado, devVecino.id, puerto.id).forEach(function (cable) {
                  agregarUnico(descartes, { clave: clavePuerto(devVecino.id, puerto.id), enlace: cable.id, motivo: "no-permitida", vlan: vlanVecino, salida: true },
                    ["clave", "motivo", "vlan"]);
                });
              }
              continue;
            }
            var clavePuertoSw = clavePuerto(devVecino.id, puerto.id);
            if (anotar(clavePuertoSw, vlanVecino, { desde: claveOtra, enlace: null, vlan: vlanVecino, etiqueta: null })) {
              cola.push({ clave: clavePuertoSw, vlan: vlanVecino });
            }
          }
        }
        // El bridge de un router se abre al llegar, como un switch: si no, con dos cables la trama le
        // entraba por los dos puertos y su tabla MAC quedaba en el que no se usa.
        var grupoLlegada = vlanVecino === null ? grupoBridgeDe(devVecino, llega.interfaz) : [];
        for (var gl = 0; gl < grupoLlegada.length; gl++) {
          var claveBridge = clavePuerto(devVecino.id, grupoLlegada[gl].id);
          if (anotar(claveBridge, null, { desde: claveOtra, enlace: null, vlan: null, etiqueta: null })) {
            cola.push({ clave: claveBridge, vlan: null });
          }
        }
        // Un splitter copia a todas sus salidas lo que le entra por «in»; lo que le llega por una
        // salida sale sólo por «in».
        if (esSplitter(devVecino)) {
          devVecino.interfaces.forEach(function (p) {
            if (p.id === otro.interfaz || (otro.interfaz === "in") === (p.id === "in")) { return; }
            var claveDivisor = clavePuerto(devVecino.id, p.id);
            if (anotar(claveDivisor, vlanVecino, { desde: claveOtra, enlace: null, vlan: vlanVecino, etiqueta: null })) {
              cola.push({ clave: claveDivisor, vlan: vlanVecino });
            }
          });
        }
        if (esOlt(devVecino) && ifId === "in" && esSplitter(dev)) {
          bajarPorSplitter(estado, visitados, cola, anotar, devId, claveOtra, enlace.id);
        }
        // El puerto de entrada se recorre siempre: si es la radio de un punto
        // de acceso, sostiene un enlace por cliente y la trama puede volver a
        // salir por ella.
        cola.push({ clave: claveOtra, vlan: vlanVecino, porEnlace: enlace.id });
      }
    }
    return { visitados: visitados, descartes: descartes, cruces: cruces, llegadas: llegadas };
  }

  // Ids de los enlaces que recorre una difusión salida de ese puerto.
  function enlacesDelSegmento(estado, idDispositivo, idInterfaz) {
    var visitados = recorrerSegmento(estado, idDispositivo, idInterfaz);
    var ids = [];
    var claves = Object.keys(visitados);
    for (var i = 0; i < claves.length; i++) {
      var e = visitados[claves[i]].enlace;
      if (e && ids.indexOf(e) < 0) {
        ids.push(e);
      }
    }
    return ids;
  }

  // Ids de los enlaces, en orden, que cruza una trama del puerto A al puerto
  // B dentro del mismo segmento. Lista vacía si B no se alcanza.
  function caminoL2(estado, idA, ifA, idB, ifB) {
    var visitados = recorrerSegmento(estado, idA, ifA);
    var clave = clavePuerto(idB, ifB);
    if (!visitados[clave]) {
      return [];
    }
    var camino = [];
    while (clave) {
      var paso = visitados[clave];
      if (paso.enlace) {
        camino.unshift(paso.enlace);
      }
      clave = paso.desde;
    }
    return camino;
  }

  // Todos los equipos con IP en el mismo segmento que el puerto dado.
  function paresEnSegmento(estado, idDispositivo, idInterfaz) {
    var claves = segmentoL2(estado, idDispositivo, idInterfaz);
    var pares = [];
    for (var i = 0; i < claves.length; i++) {
      var partes = claves[i].split(":");
      var devId = partes[0];
      var ifId = partes.slice(1).join(":");
      if (devId === idDispositivo && ifId === idInterfaz) {
        continue;
      }
      var dev = buscarDispositivo(estado, devId);
      if (!dev || esConmutador(dev)) {
        continue;
      }
      var iface = buscarInterfaz(dev, ifId);
      if (!iface || !iface.ip) {
        continue;
      }
      pares.push({ dispositivo: dev, interfaz: iface });
    }
    return pares;
  }

  function enMismoSegmento(estado, idA, ifA, idB, ifB) {
    var claves = segmentoL2(estado, idA, ifA);
    for (var i = 0; i < claves.length; i++) {
      if (claves[i] === clavePuerto(idB, ifB)) {
        return true;
      }
    }
    return false;
  }

  // Dueños configurados de una IP (hayan o no respondido ARP).
  function configuradosConIp(estado, ip) {
    var lista = [];
    var ids = Object.keys(estado.porDispositivo);
    for (var i = 0; i < ids.length; i++) {
      var dev = estado.porDispositivo[ids[i]];
      for (var j = 0; j < dev.interfaces.length; j++) {
        var iface = dev.interfaces[j];
        if (iface.ip === ip) {
          lista.push({ dispositivo: dev, interfaz: iface });
        }
      }
    }
    return lista;
  }

  // El dueño de esa IP que no contesta por estar apagado o con el puerto deshabilitado, si está
  // cableado a ese segmento. Se mira como si estuviera encendido: apagado, no deja pasar tramas.
  function duenoApagado(estado, idSolicitante, ifSolicitante, ip) {
    var duenos = configuradosConIp(estado, ip);
    // ¿Se llegaría si el equipo estuviera encendido y ese puerto habilitado?
    function llegaria(dev, puerto, destino) {
      var antes = { encendido: dev.encendido, habilitada: puerto.habilitada };
      dev.encendido = true; puerto.habilitada = true;
      var si = enMismoSegmento(estado, idSolicitante, ifSolicitante, dev.id, destino.id);
      dev.encendido = antes.encendido; puerto.habilitada = antes.habilitada;
      return si;
    }
    for (var i = 0; i < duenos.length; i++) {
      var dev = duenos[i].dispositivo, iface = duenos[i].interfaz;
      // Encender una PC no la convierte en puerta de enlace: para eso hace falta un router.
      if (dev.id === idSolicitante || !esRouter(dev)) { continue; }
      if (!dev.encendido || !iface.habilitada) {
        if (llegaria(dev, iface, iface)) { return { nombre: dev.nombre || dev.id, puerto: dev.encendido ? iface.id : null }; }
        continue;
      }
      if (!esInterfazBridge(iface)) { continue; }
      var miembros = miembrosBridge(dev);
      for (var m = 0; m < miembros.length; m++) {
        if (!miembros[m].habilitada && llegaria(dev, miembros[m], iface)) { return { nombre: dev.nombre || dev.id, puerto: miembros[m].id }; }
      }
    }
    return null;
  }

  // Quiénes responderían un ARP por esa IP vistos desde el puerto solicitante.
  function respondedoresArp(estado, idSolicitante, ifSolicitante, ipBuscada) {
    var duenos = configuradosConIp(estado, ipBuscada);
    var vivos = [];
    for (var i = 0; i < duenos.length; i++) {
      var dev = duenos[i].dispositivo;
      var iface = duenos[i].interfaz;
      if (!dev.encendido || !iface.habilitada) {
        continue;
      }
      if (!enMismoSegmento(estado, idSolicitante, ifSolicitante, dev.id, iface.id)) {
        continue;
      }
      // El dueño responde si alguno de los enlaces de su puerto deja pasar la
      // trama (en un puerto ap alcanza con que uno de sus clientes lo alcance).
      var enlacesDuenio = enlacesDePuerto(estado, dev, iface);
      var alcanza = false;
      for (var li = 0; li < enlacesDuenio.length; li++) {
        if (tramaPasa(estado, enlacesDuenio[li])) {
          alcanza = true;
          break;
        }
      }
      if (!alcanza) {
        continue;
      }
      vivos.push(duenos[i]);
    }
    return vivos;
  }

  // La tabla MAC es por VLAN: la misma MAC en dos VLAN son dos entradas (el router de un troncal).
  function aprenderMac(estado, idSwitch, mac, puerto, vlan, registrar) {
    if (!registrar) {
      return;
    }
    if (!estado.mac[idSwitch]) {
      estado.mac[idSwitch] = [];
    }
    var tabla = estado.mac[idSwitch];
    for (var i = 0; i < tabla.length; i++) {
      if (tabla[i].mac === mac && tabla[i].vlan === vlan) {
        tabla[i].puerto = puerto;
        tabla[i].vence = estado.ahora + VIDA_MAC_MS;
        return;
      }
    }
    tabla.push({ mac: mac, puerto: puerto, vlan: vlan, vence: estado.ahora + VIDA_MAC_MS });
  }

  function agregarArp(estado, idDispositivo, ip, mac, registrar) {
    if (!registrar) {
      return;
    }
    if (!estado.arp[idDispositivo]) {
      estado.arp[idDispositivo] = [];
    }
    var tabla = estado.arp[idDispositivo];
    for (var i = 0; i < tabla.length; i++) {
      if (tabla[i].ip === ip) {
        tabla[i].mac = mac;
        tabla[i].vence = estado.ahora + VIDA_ARP_MS;
        return;
      }
    }
    tabla.push({ ip: ip, mac: mac, vence: estado.ahora + VIDA_ARP_MS });
  }

  // ¿El segmento atraviesa una celda wireless? Basta con que uno de sus
  // puertos en modo ap tenga enlaces: el abanico en el aire pasó por ahí.
  function segmentoUsaAp(estado, idDispositivo, idInterfaz) {
    var claves = segmentoL2(estado, idDispositivo, idInterfaz);
    for (var i = 0; i < claves.length; i++) {
      var partes = claves[i].split(":");
      var dev = buscarDispositivo(estado, partes[0]);
      var iface = buscarInterfaz(dev, partes.slice(1).join(":"));
      if (iface && iface.medio === "wireless" && modoRadioDe(dev, iface) === "ap" &&
          enlacesDe(estado, dev.id, iface.id).length > 0) {
        return true;
      }
    }
    return false;
  }

  // Registra el aprendizaje de los conmutadores del segmento: cada uno
  // aprende la MAC de origen en el puerto de entrada, sea de cable o del aire.
  function aprenderEnConmutadores(estado, idOrigen, ifOrigen, macOrigen, registrar) {
    var tocados = [];
    var recorrido = recorrerSegmentoConVlan(estado, idOrigen, ifOrigen);
    var visitados = recorrido.visitados;
    var claves = Object.keys(visitados);
    // La MAC se aprende en el puerto por el que la trama entra desde afuera (el único al que se llega
    // por un cable), en la VLAN en que entra. Un bridge, además, sólo en sus puertos miembro.
    recorrido.llegadas.forEach(function (llegada) {
      var partes = llegada.clave.split(":");
      var dev = buscarDispositivo(estado, partes[0]);
      var iface = buscarInterfaz(dev, partes.slice(1).join(":"));
      if (!dev || dev.id === idOrigen || !iface) { return; }
      if ((esConmutador(dev) && !esHub(dev)) || (iface.enBridge && tieneBridge(dev))) {
        aprenderMac(estado, dev.id, macOrigen, iface.id, llegada.vlan === null ? VLAN_DE_FABRICA : llegada.vlan, registrar);
      }
    });
    for (var i = 0; i < claves.length; i++) {
      var partes = claves[i].split(":");
      var dev = buscarDispositivo(estado, partes[0]);
      if (esConmutador(dev) && dev.encendido) {
        if (tocados.indexOf(dev.id) < 0) {
          tocados.push(dev.id);
        }
      }
    }
    return tocados;
  }

  // En una pregunta ARP viajan dos tramas, la del que pregunta y la respuesta: los conmutadores del
  // camino aprenden las dos MAC.
  function aprenderDelArp(estado, idPregunta, ifPregunta, respondio, registrar) {
    aprenderEnConmutadores(estado, idPregunta, ifPregunta.id, ifPregunta.mac, registrar);
    aprenderEnConmutadores(estado, respondio.dispositivo.id, respondio.interfaz.id, respondio.interfaz.mac, registrar);
  }

  /* ---------------- Velocidad de los enlaces ----------------
   * Ethernet autonegocia: cada puerto anuncia hasta dónde llega y el cable anda a la menor de sus dos
   * puntas. Nada de esto cambia el recorrido ni los tiempos de las pruebas. Las funciones trabajan sobre
   * la topología (no sobre el estado), para servir igual al exportar y en la pantalla. */
  // Lo que un puerto puede llevar como capacidad (`maxMbps`): la tecnología del cobre, el módulo de la fibra y el
  // estándar del Wi-Fi (valores teóricos de una antena 2x2). Y los topes que se pueden elegir en el cobre.
  var CAPACIDADES = { ethernet: [100, 1000, 2500, 5000, 10000], fibra: [1000, 10000], wireless: [11, 54, 300, 867, 1201] };
  var TOPES = [10, 100, 1000, 2500, 5000, 10000];
  var VELOCIDAD_HUB = 100;

  // Lo que llega un puerto si nadie eligió nada; null si no negocia: GPON, splitter y puertos virtuales.
  function capacidadDeFabrica(dispositivo, iface) {
    if (!dispositivo || !iface || !CAPACIDADES[iface.medio] || rolPon(dispositivo, iface)) { return null; }
    if (iface.medio === "wireless") { return 54; }
    if (iface.medio === "fibra") { return 1000; }
    if (dispositivo.tipo === "switch-l2") { return esOlt(dispositivo) ? 1000 : VELOCIDAD_HUB; }
    return dispositivo.tipo === "camara" ? 100 : 1000;
  }

  // Capacidad de un puerto en Mbps: la que eligió, si vale para su medio, o la de fábrica. Un hub, siempre 100.
  function maximoPuerto(dispositivo, iface) {
    var fabrica = capacidadDeFabrica(dispositivo, iface);
    if (fabrica === null) { return null; }
    if (esHub(dispositivo)) { return VELOCIDAD_HUB; }
    return CAPACIDADES[iface.medio].indexOf(iface.maxMbps) >= 0 ? iface.maxMbps : fabrica;
  }

  // La capacidad se elige en cobre, fibra y Wi-Fi; un hub no tiene nada que configurar.
  function puedeElegirCapacidad(dispositivo, iface) {
    return maximoPuerto(dispositivo, iface) !== null && !esHub(dispositivo);
  }

  // El tope sólo se elige en el cobre.
  function puedeElegir(dispositivo, iface) {
    return puedeElegirCapacidad(dispositivo, iface) && iface.medio === "ethernet";
  }

  // Lo que el puerto anuncia: su capacidad, o el tope elegido si es menor.
  function velocidadPuerto(dispositivo, iface) {
    var maximo = maximoPuerto(dispositivo, iface);
    if (maximo === null || !puedeElegir(dispositivo, iface)) { return maximo; }
    return TOPES.indexOf(iface.velocidadMbps) >= 0 && iface.velocidadMbps < maximo ? iface.velocidadMbps : maximo;
  }

  function puntasDe(porId, enlace) {
    return [enlace.a, enlace.b].map(function (x) {
      var d = porId[x.dispositivo] || null;
      return { dispositivo: d, interfaz: buscarInterfaz(d, x.interfaz) };
    });
  }

  function dispositivosPorId(topologia) {
    var porId = {};
    (topologia.dispositivos || []).forEach(function (d) { porId[d.id] = d; });
    return porId;
  }

  function puntasPon(puntas) {
    return puntas.some(function (p) { return !!rolPon(p.dispositivo, p.interfaz); });
  }

  // Un tramo de la red óptica: toca un splitter o el puerto PON de una OLT o de una ONT.
  function esCablePon(topologia, enlace) {
    return puntasPon(puntasDe(dispositivosPorId(topologia), enlace));
  }

  function limitante(punta) {
    var capacidad = maximoPuerto(punta.dispositivo, punta.interfaz);
    return { dispositivo: punta.dispositivo.id, interfaz: punta.interfaz.id,
      tope: velocidadPuerto(punta.dispositivo, punta.interfaz) < capacidad, medio: punta.interfaz.medio, capacidad: capacidad };
  }

  /* Por cada cable: { clase, medio, mbps, nominal, hub, limitan }. clase: "negociada" (cobre, fibra o Wi-Fi),
   * "sin-enlace" (cortado, o con una punta apagada o deshabilitada) o "gpon". medio es el del cable. mbps es lo que
   * se muestra; nominal, la menor de sus dos puntas aunque no haya enlace. limitan: las puntas que frenan, con
   * su medio y su capacidad; vacío si empatan o si en un medio compartido sólo limita el hub. */
  function velocidades(topologia) {
    var porId = dispositivosPorId(topologia);
    var enlaces = topologia.enlaces || [];
    var res = {};
    var compartidos = [];                 // cables Ethernet en servicio que tocan un hub
    enlaces.forEach(function (e) {
      var puntas = puntasDe(porId, e);
      var v = { clase: "sin-enlace", medio: e.tipo, mbps: null, nominal: null, hub: false, limitan: [] };
      res[e.id] = v;
      if (puntas.some(function (p) { return !p.interfaz; })) { return; }
      var enServicio = e.estado === "up" && puntas.every(function (p) {
        return p.interfaz.habilitada !== false && (esSplitter(p.dispositivo) || p.dispositivo.encendido !== false);
      });
      if (puntasPon(puntas)) {
        if (enServicio) { v.clase = "gpon"; }
        return;
      }
      var anuncian = puntas.map(function (p) { return velocidadPuerto(p.dispositivo, p.interfaz); });
      if (anuncian.indexOf(null) >= 0) { return; }
      v.nominal = Math.min(anuncian[0], anuncian[1]);
      if (!enServicio) { return; }
      v.clase = "negociada";
      v.mbps = v.nominal;
      if (anuncian[0] !== anuncian[1]) { v.limitan = [limitante(puntas[anuncian[0] < anuncian[1] ? 0 : 1])]; }
      if (puntas.some(function (p) { return esHub(p.dispositivo); })) { compartidos.push({ id: e.id, puntas: puntas }); }
    });
    // Un hub repite bits: todo su dominio de colisión anda a la velocidad del más lento.
    var padre = {};
    function raiz(x) { while (padre[x] !== x) { padre[x] = padre[padre[x]]; x = padre[x]; } return x; }
    compartidos.forEach(function (c) { padre[c.id] = c.id; });
    var delHub = {};
    compartidos.forEach(function (c) {
      c.puntas.forEach(function (p) {
        if (!esHub(p.dispositivo)) { return; }
        var id = p.dispositivo.id;
        if (delHub[id] === undefined) { delHub[id] = c.id; } else { padre[raiz(c.id)] = raiz(delHub[id]); }
      });
    });
    var medios = {};
    compartidos.forEach(function (c) { var r = raiz(c.id); (medios[r] = medios[r] || []).push(c); });
    Object.keys(medios).forEach(function (r) {
      var lento = Math.min.apply(null, medios[r].map(function (c) { return res[c.id].nominal; }));
      var frenan = [];
      if (lento < VELOCIDAD_HUB) {
        medios[r].forEach(function (c) {
          c.puntas.forEach(function (p) {
            if (!esHub(p.dispositivo) && velocidadPuerto(p.dispositivo, p.interfaz) === lento) { frenan.push(limitante(p)); }
          });
        });
      }
      medios[r].forEach(function (c) {
        var v = res[c.id];
        v.hub = true;
        v.mbps = lento;
        v.limitan = frenan.slice();
      });
    });
    return res;
  }

  /* ---------------- Dominios de colisión y de broadcast ----------------
   * Unión de conjuntos sobre los enlaces. Colisión: comparten el medio los
   * enlaces de un mismo hub y los de una misma celda inalámbrica (un puerto
   * en modo ap). Broadcast: llega a todo lo unido por switches, hubs y
   * puntos de acceso; los routers y los equipos finales lo cortan. */
  function dominios(estado) {
    var enlaces = (estado.topologia && estado.topologia.enlaces) || [];
    var padre = {};
    enlaces.forEach(function (e) { padre[e.id] = e.id; });
    function raiz(x) { while (padre[x] !== x) { padre[x] = padre[padre[x]]; x = padre[x]; } return x; }
    function unir(ids) { for (var i = 1; i < ids.length; i++) { padre[raiz(ids[i])] = raiz(ids[0]); } }
    function idsDe(dev, iface) { return enlacesDe(estado, dev.id, iface.id).map(function (e) { return e.id; }); }
    function grupos() {
      var porRaiz = {};
      var orden = [];
      enlaces.forEach(function (e) {
        var r = raiz(e.id);
        if (!porRaiz[r]) { porRaiz[r] = { enlaces: [], dispositivos: [] }; orden.push(r); }
        porRaiz[r].enlaces.push(e.id);
        [e.a.dispositivo, e.b.dispositivo].forEach(function (d) {
          if (porRaiz[r].dispositivos.indexOf(d) < 0) { porRaiz[r].dispositivos.push(d); }
        });
      });
      return orden.map(function (r) { return porRaiz[r]; });
    }
    var devs = Object.keys(estado.porDispositivo).map(function (id) { return estado.porDispositivo[id]; });
    devs.forEach(function (dev) {
      if (esHub(dev)) {
        var todos = [];
        dev.interfaces.forEach(function (f) { todos = todos.concat(idsDe(dev, f)); });
        unir(todos);
      }
      dev.interfaces.forEach(function (f) {
        if (f.medio === "wireless" && modoRadioDe(dev, f) === "ap") { unir(idsDe(dev, f)); }
      });
    });
    var colision = grupos();
    return { colision: colision, broadcast: dominiosBroadcast(estado, enlaces, devs) };
  }

  // Todas las VLAN que aparecen en la red: las de acceso, las nativas, las permitidas y las de las
  // subinterfaces, más la 1. Un troncal sin lista lleva todas estas.
  function vlanesEnUso(devs) {
    var usadas = [VLAN_DE_FABRICA], ya = {};
    ya[VLAN_DE_FABRICA] = true;
    function sumar(v) { if (idVlanValido(v) && !ya[v]) { ya[v] = true; usadas.push(v); } }
    devs.forEach(function (dev) {
      dev.interfaces.forEach(function (f) {
        if (esSubinterfaz(f)) { sumar(f.vlan); return; }
        if (!entiendeVlan(dev)) { return; }
        var cfg = vlanDePuerto(f);
        if (cfg.modo === "acceso") { sumar(cfg.id); return; }
        sumar(cfg.nativa);
        (cfg.permitidas || []).forEach(sumar);
      });
    });
    return usadas.sort(function (a, b) { return a - b; });
  }

  // Las VLAN que pueden formar un dominio de broadcast: la 1, las de acceso, las nativas y las de las
  // subinterfaces. Una que sólo figura en la lista de algún troncal viaja siempre etiquetada y no llega a
  // ninguna interfaz, así que su dominio se descartaría: no se calcula (con «1-4094», trababa la interfaz).
  function vlanesDeDominio(devs) {
    var usadas = [VLAN_DE_FABRICA], ya = {};
    ya[VLAN_DE_FABRICA] = true;
    function sumar(v) { if (idVlanValido(v) && !ya[v]) { ya[v] = true; usadas.push(v); } }
    devs.forEach(function (dev) {
      dev.interfaces.forEach(function (f) {
        if (esSubinterfaz(f)) { sumar(f.vlan); return; }
        if (!entiendeVlan(dev)) { return; }
        var cfg = vlanDePuerto(f);
        sumar(cfg.modo === "acceso" ? cfg.id : cfg.nativa);
      });
    });
    return usadas.sort(function (a, b) { return a - b; });
  }

  /* Dominios de broadcast con VLAN: unión de conjuntos sobre pares (enlace, etiqueta). Un troncal
   * lleva un par por VLAN, así que puede quedar en varios dominios. Un switch une los pares de cada
   * VLAN; un hub, los de cada etiqueta; un AP, una OLT o un splitter, los sin etiqueta; un router o
   * un equipo final, los de cada interfaz (y una subinterfaz, los de su etiqueta). Sin VLAN, todo es
   * sin etiqueta y da lo mismo que antes. Cada dominio dice su VLAN (la más frecuente), todas las que
   * une (más de una si las nativas no coinciden) y sus interfaces de capa 3. Un dominio sólo con
   * tramos etiquetados de una VLAN que nadie usa en ese segmento no cuenta. */
  function dominiosBroadcast(estado, enlaces, devs) {
    var enUso = vlanesDeDominio(devs);
    var porId = {};
    enlaces.forEach(function (e) { porId[e.id] = e; });
    function nodo(idEnlace, etiqueta) { return idEnlace + "|" + (etiqueta === null ? "-" : etiqueta); }
    var padre = {}, existe = {};
    function raiz(x) { while (padre[x] !== x) { padre[x] = padre[padre[x]]; x = padre[x]; } return x; }
    function marcar(n) { if (!padre[n]) { padre[n] = n; } existe[n] = true; }
    function unirNodos(lista) {
      lista.forEach(function (n) { if (!padre[n]) { padre[n] = n; } });
      for (var i = 1; i < lista.length; i++) { padre[raiz(lista[i])] = raiz(lista[0]); }
    }
    function idsDe(dev, f) { return enlacesDe(estado, dev.id, f.id).map(function (e) { return e.id; }); }
    // Las etiquetas que un puerto pone en sus cables.
    function emite(dev, f) {
      if (entiendeVlan(dev)) {
        var tags = [];
        enUso.forEach(function (v) {
          var s = salidaVlan(dev, f, v);
          if (s && tags.indexOf(s.etiqueta) < 0) { tags.push(s.etiqueta); }
        });
        return tags;
      }
      if (dev.tipo === "router") {
        return [null].concat(dev.interfaces.filter(function (x) { return esSubinterfaz(x) && x.padre === f.id; })
          .map(function (x) { return x.vlan; }));
      }
      return [null];
    }
    // Lo que entra a un hub sale igual por todos sus puertos: lleva las etiquetas de sus vecinos.
    function etiquetasDeHub(dev) {
      var tags = [null];
      dev.interfaces.forEach(function (f) {
        enlacesDe(estado, dev.id, f.id).forEach(function (e) {
          var otro = puntaOpuesta(estado, e, dev.id, f.id);
          var devOtro = buscarDispositivo(estado, otro.dispositivo);
          if (!devOtro || esHub(devOtro)) { return; }
          emite(devOtro, buscarInterfaz(devOtro, otro.interfaz) || {}).forEach(function (t) { if (tags.indexOf(t) < 0) { tags.push(t); } });
        });
      });
      return tags;
    }
    devs.forEach(function (dev) {
      if (esHub(dev)) {
        etiquetasDeHub(dev).forEach(function (t) {
          var todos = [];
          dev.interfaces.forEach(function (f) { idsDe(dev, f).forEach(function (id) { todos.push(nodo(id, t)); }); });
          todos.forEach(marcar);
          unirNodos(todos);
        });
      } else if (entiendeVlan(dev)) {
        dev.interfaces.forEach(function (f) { emite(dev, f).forEach(function (t) { idsDe(dev, f).forEach(function (id) { marcar(nodo(id, t)); }); }); });
        // Cada VLAN une lo que el switch manda en ella y lo que recibe y toma como suyo (con nativas
        // distintas, lo que llega etiquetado puede no ser lo que sale).
        var porVlan = {};
        enUso.forEach(function (v) {
          porVlan[v] = [];
          dev.interfaces.forEach(function (f) {
            var s = salidaVlan(dev, f, v);
            if (s) { idsDe(dev, f).forEach(function (id) { porVlan[v].push(nodo(id, s.etiqueta)); }); }
          });
        });
        dev.interfaces.forEach(function (f) {
          [null].concat(enUso).forEach(function (t) {
            var e = entradaVlan(dev, f, t);
            if (!e.descarte && porVlan[e.vlan]) { idsDe(dev, f).forEach(function (id) { porVlan[e.vlan].push(nodo(id, t)); }); }
          });
        });
        enUso.forEach(function (v) { unirNodos(porVlan[v]); });
      } else if (esConmutador(dev) || esSplitter(dev)) {
        var todos = [];
        dev.interfaces.forEach(function (f) { idsDe(dev, f).forEach(function (id) { todos.push(nodo(id, null)); }); });
        todos.forEach(marcar);
        unirNodos(todos);
      } else {
        dev.interfaces.forEach(function (f) {
          if (esSubinterfaz(f) || esInterfazBridge(f)) { return; }
          emite(dev, f).forEach(function (t) {
            var propios = idsDe(dev, f).map(function (id) { return nodo(id, t); });
            propios.forEach(marcar);
            unirNodos(propios);
          });
        });
        if (tieneBridge(dev) && dev.encendido) {
          var delBridge = [];
          miembrosBridge(dev).forEach(function (f) { if (f.habilitada) { idsDe(dev, f).forEach(function (id) { delBridge.push(nodo(id, null)); }); } });
          unirNodos(delBridge);
        }
      }
    });
    // Los grupos, en el orden de su primer enlace (y, en cada enlace, sin etiqueta primero).
    var porRaiz = {}, orden = [];
    enlaces.forEach(function (e) {
      [null].concat(enUso).forEach(function (t) {
        var n = nodo(e.id, t);
        if (!existe[n]) { return; }
        // Un cable lleva una VLAN sólo si sus dos extremos la aceptan: un troncal que no la permite, un
        // equipo que no entiende etiquetas o un router sin su subinterfaz la tiran.
        var acepta = [e.a, e.b].every(function (ext) {
          var devExt = buscarDispositivo(estado, ext.dispositivo);
          var ifExt = buscarInterfaz(devExt, ext.interfaz);
          return !devExt || !ifExt || !entradaVlan(devExt, ifExt, t).descarte;
        });
        if (!acepta) { return; }
        var r = raiz(n);
        var g = porRaiz[r];
        if (!g) { g = porRaiz[r] = { enlaces: [], dispositivos: [], cuenta: {}, puertos: [], ancla: false }; orden.push(r); }
        if (g.enlaces.indexOf(e.id) < 0) { g.enlaces.push(e.id); }
        [e.a, e.b].forEach(function (ext) {
          var dev = buscarDispositivo(estado, ext.dispositivo);
          var f = buscarInterfaz(dev, ext.interfaz);
          if (!dev || !f) {
            if (g.dispositivos.indexOf(ext.dispositivo) < 0) { g.dispositivos.push(ext.dispositivo); }
            return;
          }
          var llega = entradaVlan(dev, f, t);
          if (llega.descarte) { return; }
          if (g.dispositivos.indexOf(dev.id) < 0) { g.dispositivos.push(dev.id); }
          var vlan = entiendeVlan(dev) ? llega.vlan : (t === null ? null : t);
          if (vlan !== null) { g.cuenta[vlan] = (g.cuenta[vlan] || 0) + 1; }
          if (t === null || (dev.tipo === "router" && llega.interfaz !== f.id)) { g.ancla = true; }
          if (!esConmutador(dev) && !esSplitter(dev)) {
            var clave = clavePuerto(dev.id, llega.interfaz);
            if (g.puertos.indexOf(clave) < 0) { g.puertos.push(clave); }
            if (f.enBridge && tieneBridge(dev) && g.puertos.indexOf(clavePuerto(dev.id, ID_BRIDGE)) < 0) {
              g.puertos.push(clavePuerto(dev.id, ID_BRIDGE));
            }
          }
        });
      });
    });
    return orden.map(function (r) { return porRaiz[r]; }).filter(function (g) { return g.ancla; }).map(function (g) {
      var vlanes = Object.keys(g.cuenta).map(Number).sort(function (a, b) { return a - b; });
      if (!vlanes.length) { vlanes = [VLAN_DE_FABRICA]; }
      var vlan = vlanes.slice().sort(function (a, b) { return (g.cuenta[b] || 0) - (g.cuenta[a] || 0) || a - b; })[0];
      return { enlaces: g.enlaces, dispositivos: g.dispositivos, vlan: vlan, vlanes: vlanes, puertos: g.puertos };
    });
  }

  /* ---------------- Transmitir a la vez: CSMA/CD ----------------
   * Dos equipos mandan una trama en el mismo instante. Si comparten el medio a través de un hub,
   * las señales chocan y cada uno espera un número al azar de ranuras antes de reintentar (espera
   * exponencial binaria truncada). Un switch separa los dominios de colisión: no hay choque.
   * No toca las tablas ARP ni MAC. */
  var MAX_INTENTOS_CSMA = 16;
  var TOPE_EXPONENTE_CSMA = 10;

  // Los puertos del equipo por los que hoy puede pasar una trama.
  function puertosConEnlace(estado, dev) {
    return (dev.interfaces || []).filter(function (f) {
      return enlacesDe(estado, dev.id, f.id).some(function (e) { return tramaPasa(estado, e); });
    });
  }

  // Por qué por ningún puerto del equipo pasa una trama: se revisa el puerto que tiene el enlace,
  // en el mismo orden que el ping. Devuelve el diagnóstico y el equipo que hay que revisar.
  function motivoSinConexion(estado, dev) {
    var nombre = nombreDe(estado, dev.id);
    var puertos = (dev.interfaces || []).slice().sort(function (x, y) { return (y.habilitada ? 1 : 0) - (x.habilitada ? 1 : 0); });
    var conEnlace = puertos.filter(function (f) { return enlacesDe(estado, dev.id, f.id).length > 0; })[0];
    if (!conEnlace) {
      return { diagnostico: diagnosticoDe("D02", { origen: nombre, interfaz: (puertos[0] || {}).id }), equipo: dev.id };
    }
    function propio(codigo, ctx) { return { diagnostico: diagnosticoDe(codigo, ctx), equipo: dev.id }; }
    if (!conEnlace.habilitada) { return propio("D01", { origen: nombre, interfaz: conEnlace.id }); }
    var enlace = enlacesDe(estado, dev.id, conEnlace.id)[0];
    var compat = mediosCompatibles(estado, enlace);
    if (!compat.ok) {
      return propio("D03", {
        cable: mayuscula(cableEntre(estado, enlace)), tipoCable: " es " + palabraMedio(enlace.tipo),
        medioA: palabraMedio(compat.medioA), medioB: palabraMedio(compat.medioB)
      });
    }
    var optico = enlace.estado === "up" ? problemaPon(estado, enlace) : null;
    if (optico) { return propio(optico.codigo, optico.ctx); }
    var idOtro = otraPunta(enlace, dev.id), nombreOtro = nombreDe(estado, idOtro);
    if (enlace.tipo === "wireless" && !modosEnlaceOk(estado, enlace)) {
      var modos = modoEnlaceDe(estado, enlace, dev.id, conEnlace.id);
      return propio("D18", { enlace: enlace.id, modoA: modos.mio, modoB: modos.ajeno, nombreA: nombre, nombreB: nombreOtro });
    }
    var radio = chequeoWireless(estado, enlace);
    if (radio.aplica && !radio.enAlcance) {
      return propio("D17", { distancia: radio.distancia, umbral: estado.umbralWireless, nombreA: nombre, nombreB: nombreOtro });
    }
    // El cable puede estar bien y ser la otra punta la que no atiende: se la nombra.
    var vecino = buscarDispositivo(estado, idOtro);
    var extremo = puntaOpuesta(estado, enlace, dev.id, conEnlace.id);
    var puertoVecino = buscarInterfaz(vecino, extremo.interfaz);
    function delVecino(problema, sugerencia) {
      return {
        diagnostico: {
          codigo: "D02", titulo: CATALOGO.D02.titulo,
          explicacion: nombre + " está conectado a " + nombreOtro + ", pero " + problema + ": por ese enlace no pasa nada.",
          sugerencia: sugerencia
        },
        equipo: idOtro
      };
    }
    if (enlace.estado === "up" && vecino && !vecino.encendido) {
      return delVecino(nombreOtro + " está apagado", "Encendé " + nombreOtro + ".");
    }
    if (enlace.estado === "up" && puertoVecino && !puertoVecino.habilitada) {
      return delVecino("el puerto " + puertoVecino.id + " de " + nombreOtro + " está deshabilitado",
        "Habilitá el puerto " + puertoVecino.id + " de " + nombreOtro + ".");
    }
    return propio("D02", { origen: nombre, interfaz: conEnlace.id });
  }

  // El camino de capa 2 entre dos equipos, probando sus puertos; el cableado antes que el aire.
  function caminoEntreEquipos(estado, a, b) {
    var mejor = null;
    puertosConEnlace(estado, a).forEach(function (fa) {
      puertosConEnlace(estado, b).forEach(function (fb) {
        var t = tramoL2(estado, a.id, fa.id, b.id, fb.id);
        if (!t.enlaces.length) { return; }
        if (!mejor || (mejor.medio === "wireless" && t.medio !== "wireless")) {
          mejor = { ifA: fa.id, ifB: fb.id, atraviesa: t.atraviesa, medio: t.medio, enlaces: t.enlaces };
        }
      });
    });
    return mejor;
  }

  // Encendido y con al menos un puerto por el que hoy pasa una trama.
  function puedeTransmitir(estado, id) {
    var dev = buscarDispositivo(estado, id);
    return !!dev && !!dev.encendido && puertosConEnlace(estado, dev).length > 0;
  }

  function diagnosticoDeEntrada(titulo, explicacion, sugerencia) {
    return { codigo: "ENTRADA", titulo: titulo, explicacion: explicacion, sugerencia: sugerencia };
  }

  function transmitirALaVez(estado, idA, idB, opciones) {
    opciones = opciones || {};
    var azar = typeof opciones.azar === "function" ? opciones.azar : generador(opciones.semilla || 1);
    var pasos = [], intentos = [], eventos = [], colisiones = 0;
    // Cada paso puede apuntar a un momento de la animación (evento).
    function agregar(titulo, detalle, capa, evento) {
      var p = { n: pasos.length + 1, titulo: titulo, detalle: detalle, ok: true, capa: capa };
      if (evento) { p.evento = eventos.length; eventos.push(evento); }
      pasos.push(p);
      return p;
    }
    function terminar(resultado, extra) {
      var res = { exito: true, resultado: resultado, pasos: pasos, intentos: intentos, eventos: eventos,
        colisiones: colisiones, diagnostico: null, a: idA, b: idB };
      Object.keys(extra || {}).forEach(function (k) { res[k] = extra[k]; });
      return res;
    }
    // `equipo` es el que hay que revisar cuando la prueba no se pudo hacer por culpa de uno.
    function fallar(diagnostico, equipo) {
      return { exito: false, resultado: null, pasos: pasos, intentos: intentos, eventos: eventos,
        colisiones: colisiones, diagnostico: diagnostico, a: idA, b: idB, equipo: equipo || null };
    }

    var a = buscarDispositivo(estado, idA);
    var b = buscarDispositivo(estado, idB);
    if (!a || !b || a === b) {
      return fallar(diagnosticoDeEntrada("Elegí dos equipos distintos",
        "La prueba necesita dos equipos que transmitan en el mismo instante.", "Elegí un equipo A y un equipo B."));
    }
    if (esConmutador(a) || esConmutador(b) || esSplitter(a) || esSplitter(b)) {
      return fallar(diagnosticoDeEntrada("Ese equipo no envía tramas propias",
        "Los switches, los hubs, los splitters y los puntos de acceso reenvían las tramas de los demás.",
        "Elegí una PC, un servidor, un router u otro equipo final."));
    }
    var nombreA = nombreDe(estado, a.id), nombreB = nombreDe(estado, b.id);
    var apagado = !a.encendido ? a : (!b.encendido ? b : null);
    if (apagado) { return fallar(diagnosticoDe("D01", { origen: nombreDe(estado, apagado.id), interfaz: "?" }), apagado.id); }
    var sinCable = !puertosConEnlace(estado, a).length ? a : (!puertosConEnlace(estado, b).length ? b : null);
    if (sinCable) {
      var motivo = motivoSinConexion(estado, sinCable);
      return fallar(motivo.diagnostico, motivo.equipo);
    }

    var camino = caminoEntreEquipos(estado, a, b);
    if (!camino) {
      agregar("Comprobar si comparten el medio",
        "No: entre " + nombreA + " y " + nombreB + " no hay un camino de capa 2 (los separa un router, o hay un cable cortado o un equipo " +
        "apagado en el medio). " +
        "Sus tramas nunca se cruzan, así que no pueden chocar.", 1);
      return terminar("separados", { ruta: [] });
    }
    var ruta = [a.id].concat(camino.atraviesa, [b.id]);
    var lista = dominios(estado).colision;
    function dominioDe(idEnlace) {
      return lista.filter(function (d) { return d.enlaces.indexOf(idEnlace) >= 0; })[0] || null;
    }
    var dominio = dominioDe(camino.enlaces[0]);
    var mismo = dominio === dominioDe(camino.enlaces[camino.enlaces.length - 1]);
    var intermedios = camino.atraviesa.map(function (id) { return buscarDispositivo(estado, id); });
    var hubs = intermedios.filter(esHub);
    var enAire = camino.enlaces.some(function (id) {
      return (estado.topologia.enlaces || []).some(function (e) { return e.id === id && e.tipo === "wireless"; });
    });
    function nombres(devs) {
      return devs.map(function (d) { return (tieneBridge(d) ? "el bridge de " : "") + nombreDe(estado, d.id); }).join(" y ");
    }

    if (mismo && enAire) {
      agregar("Comprobar si comparten el medio",
        "Sí: " + nombreA + " y " + nombreB + " están en la misma celda Wi-Fi. El aire es un medio compartido.", 1);
      agregar("Evitar la colisión (CSMA/CA)",
        "En Wi-Fi no se puede detectar una colisión mientras se transmite, así que se la evita: cada uno escucha, espera un tiempo fijo " +
        "(DIFS) más un número al azar de ranuras y el que termina primero envía; el otro detiene su cuenta. El receptor confirma con un " +
        "ACK; si no llega, se reintenta con una espera mayor.", 2);
      agregar("Alcance de esta prueba",
        "La prueba simula las colisiones de Ethernet con hub (CSMA/CD). El Wi-Fi queda explicado, sin simular.", 2);
      return terminar("csma-ca", { ruta: ruta });
    }

    var simultaneo = { tipo: "duplex", rutas: [{ quien: "a", ids: ruta }, { quien: "b", ids: ruta.slice().reverse() }] };
    if (intermedios.some(esSplitter)) {
      var posOlt = intermedios.map(esOlt).indexOf(true);
      var ambosAbajo = posOlt > 0 && esSplitter(intermedios[posOlt - 1]) && esSplitter(intermedios[posOlt + 1]);
      if (!ambosAbajo) {
        agregar("Comprobar si comparten el medio",
          "No: entre " + nombreA + " y " + nombreB + " está la red óptica pasiva, que lleva la bajada (de la OLT a las ONT) y la subida " +
          "por separado.", 1);
        agregar("Transmitir a la vez",
          "Cada sentido tiene su propio canal en la fibra, así que las dos tramas no chocan: la OLT difunde la bajada y las ONT suben por turnos.", 2);
        return terminar("sin-colision", { ruta: ruta });
      }
      agregar("Comprobar si comparten el medio",
        "Comparten una fibra de la red óptica pasiva, pero no compiten por ella: " + nombreA + " y " + nombreB +
        " sólo transmiten en los turnos que les da la OLT.", 1);
      agregar("Transmitir por turnos (TDMA)",
        "Aunque los dos quieran enviar en el mismo instante, cada uno espera su turno: en la subida de GPON no hay colisiones y CSMA/CD no se usa.", 2);
      return terminar("sin-colision", { ruta: ruta });
    }
    if (!mismo || !hubs.length) {
      if (!camino.atraviesa.length) {
        agregar("Comprobar si comparten el medio",
          nombreA + " y " + nombreB + " están unidos por un solo cable punto a punto: no hay nadie más en ese medio.", 1);
        agregar("Transmitir a la vez (full dúplex)",
          "Los dos envían en el mismo instante. El cable tiene un par de hilos para cada sentido: se envía y se recibe a la vez, " +
          "no hay colisión y CSMA/CD queda desactivado.", 2, simultaneo);
        return terminar("sin-colision", { ruta: ruta });
      }
      var separadores = intermedios.filter(function (d) { return !esHub(d); });
      var conSwitch = separadores.length ? nombres(separadores) : "un conmutador";
      var varios = separadores.length > 1;
      var hayHub = hubs.length > 0;
      agregar("Comprobar si comparten el medio",
        "No: entre " + nombreA + " y " + nombreB + (varios ? " están " : " está ") + conSwitch + ". Cada puerto de un switch o punto de acceso es el límite " +
        "de un dominio de colisión: " + nombreA + " está en uno y " + nombreB + " en otro." +
        (hayHub ? " Del lado de " + nombres(hubs) + " el medio sigue compartido, pero sólo entre los equipos de ese lado." : ""), 1);
      agregar("Transmitir a la vez",
        "Los dos envían en el mismo instante y las señales no se mezclan: no hay colisión entre ellos." +
        (hayHub ? " En el lado del hub, el puerto del switch escucha el medio antes de transmitir; una colisión de ese lado no cruza al otro." : "") +
        (enAire ? " El tramo inalámbrico es half dúplex: ahí las estaciones comparten el aire y evitan las colisiones con CSMA/CA " +
          "(escuchan, esperan y confirman con un ACK)." : "") +
        (!hayHub ? (enAire ? " En los tramos cableados se trabaja en full dúplex y CSMA/CD queda desactivado."
          : " En full dúplex se envía y se recibe a la vez: CSMA/CD queda desactivado.") : ""), 2, simultaneo);
      agregar(conSwitch + (varios ? " almacenan y reenvían" : " almacena y reenvía"),
        (varios ? "Cada uno recibe la trama completa, mira la MAC de destino y la reenvía"
          : "Recibe cada trama completa, mira la MAC de destino y la reenvía") +
        " por el puerto que corresponde. Si dos tramas van al mismo puerto, esperan en fila.", 2);
      return terminar("sin-colision", { ruta: ruta });
    }

    // Medio compartido por un hub: CSMA/CD.
    var hubCentral = hubs[Math.floor((hubs.length - 1) / 2)];
    var corte = ruta.indexOf(hubCentral.id);
    var extremos = [];
    dominio.enlaces.forEach(function (idEnlace) {
      (estado.topologia.enlaces || []).forEach(function (e) {
        if (e.id !== idEnlace || !tramaPasa(estado, e)) { return; }
        [e.a, e.b].forEach(function (p) {
          if (!esHub(buscarDispositivo(estado, p.dispositivo))) { extremos.push(p); }
        });
      });
    });
    // Camino de cada equipo (A o B) a todos los demás del dominio: lo que el hub repite.
    function rutasDesde(dev, idPuerto) {
      var salida = [];
      extremos.forEach(function (p) {
        if (p.dispositivo === dev.id) { return; }
        var t = tramoL2(estado, dev.id, idPuerto, p.dispositivo, p.interfaz);
        if (t.enlaces.length) { salida.push([dev.id].concat(t.atraviesa, [p.dispositivo])); }
      });
      return salida;
    }
    // La señal de atasco sale del hub hacia todos los extremos.
    var haciaHub = ruta.slice(0, corte + 1);
    var jam = [haciaHub.slice().reverse()];
    rutasDesde(a, camino.ifA).forEach(function (r) {
      var k = 0;
      while (k + 1 < r.length && k + 1 < haciaHub.length && r[k + 1] === haciaHub[k + 1]) { k++; }
      jam.push(haciaHub.slice(k).reverse().concat(r.slice(k + 1)));
    });
    function envio() {
      return { tipo: "envio", rutas: [{ quien: "a", ids: ruta.slice(0, corte + 1) }, { quien: "b", ids: ruta.slice(corte).reverse() }] };
    }
    var nombreHub = nombreDe(estado, hubCentral.id);

    agregar("Comprobar si comparten el medio",
      "Sí: " + nombreA + " y " + nombreB + " cuelgan de " + nombres(hubs) + ". Es un solo dominio de colisión (medio compartido, " +
      "half dúplex): el hub repite por todos sus puertos lo que recibe, y si dos envían a la vez las señales se mezclan.", 1);
    agregar("Escuchar el medio y transmitir",
      "Antes de transmitir cada uno escucha el medio (detección de portadora). Está libre para los dos, así que envían en el mismo instante.",
      2, envio());

    var primero, segundo, esperaPrimero, esperaSegundo;
    for (;;) {
      colisiones += 1;
      agregar("Colisión " + colisiones + " y señal de atasco (jam)",
        "Las señales se superponen en " + nombreHub + ". " + nombreA + " y " + nombreB + " lo detectan porque reciben mientras transmiten: " +
        "cortan la trama y envían la señal de atasco (jam, 32 bits) para que todos descarten lo recibido." +
        (colisiones === 1 ? " Por eso la trama mínima es de 64 bytes: quien envía sigue transmitiendo cuando le llega la colisión." : ""),
        1, { tipo: "colision", en: hubCentral.id, numero: colisiones, rutas: jam });
      if (colisiones >= MAX_INTENTOS_CSMA) {
        agregar("Abandonar la trama", "Fueron " + MAX_INTENTOS_CSMA + " intentos con colisión: la estación descarta la trama y avisa a la capa de arriba.", 2);
        return fallar({
          codigo: "", titulo: "Demasiadas colisiones: se abandona la trama",
          explicacion: "Después de " + MAX_INTENTOS_CSMA + " intentos seguidos con colisión, Ethernet descarta la trama.",
          sugerencia: "En una red real indica un medio saturado: separá los equipos con un switch."
        });
      }
      var rango = Math.pow(2, Math.min(colisiones, TOPE_EXPONENTE_CSMA));
      var kA = Math.min(rango - 1, Math.floor(azar() * rango));
      var kB = Math.min(rango - 1, Math.floor(azar() * rango));
      intentos.push({ n: colisiones, rango: rango - 1, esperaA: kA, esperaB: kB, colision: kA === kB });
      agregar("Espera aleatoria tras la colisión " + colisiones,
        "Cada uno elige al azar entre 0 y " + (rango - 1) + " ranuras (una ranura son 512 tiempos de bit: 51,2 µs a 10 Mbps): " +
        nombreA + " elige " + kA + " y " + nombreB + " elige " + kB + ". " +
        (kA === kB ? "Eligieron lo mismo: vuelven a transmitir a la vez." : (kA < kB ? nombreA : nombreB) + " espera menos y transmite primero."),
        2, { tipo: "espera", esperaA: kA, esperaB: kB });
      if (kA !== kB) {
        primero = kA < kB ? "a" : "b";
        segundo = primero === "a" ? "b" : "a";
        esperaPrimero = Math.min(kA, kB);
        esperaSegundo = Math.max(kA, kB);
        break;
      }
      eventos.push(envio());
    }

    var quien = {
      a: { dev: a, puerto: camino.ifA, nombre: nombreA },
      b: { dev: b, puerto: camino.ifB, nombre: nombreB }
    };
    function ranuras(k) { return k + (k === 1 ? " ranura" : " ranuras"); }
    function entrega(de, para) {
      return { tipo: "entrega", quien: de, destino: quien[para].dev.id, rutas: rutasDesde(quien[de].dev, quien[de].puerto) };
    }
    agregar(quien[primero].nombre + " transmite primero",
      "Espera " + ranuras(esperaPrimero) + ", escucha el medio libre y envía. El hub repite la trama por todos sus puertos: la acepta " +
      quien[segundo].nombre + " y los demás la descartan.", 2, entrega(primero, segundo));
    agregar(quien[segundo].nombre + " transmite después",
      "Termina su espera de " + ranuras(esperaSegundo) + " y escucha el medio: si todavía está ocupado por la trama de " +
      quien[primero].nombre + ", aguarda a que se libere. Recién entonces envía, sin chocar.", 2, entrega(segundo, primero));
    agregar("Resultado",
      "Las dos tramas se entregaron después de " + colisiones + (colisiones === 1 ? " colisión." : " colisiones.") +
      " Con un switch en lugar del hub no habría ninguna.", 2);
    return terminar("colision", { ruta: ruta, hub: hubCentral.id, primero: primero });
  }

  /* ---------------- Estado ---------------- */

  function crearEstado(topologia) {
    var copia = clonar(topologia);
    var estado = {
      topologia: copia,
      porDispositivo: {},
      enlacePorPuerto: {},
      arp: {},
      mac: {},
      concesiones: {},
      ahora: Date.now(),
      umbralWireless: UMBRAL_WIRELESS
    };
    for (var i = 0; i < copia.dispositivos.length; i++) {
      var dev = copia.dispositivos[i];
      estado.porDispositivo[dev.id] = dev;
      // Las subinterfaces se arman siempre desde lo declarado en el puerto, también si la topología
      // viene de un estado anterior.
      dev.interfaces = dev.interfaces.filter(function (f) { return !esSubinterfaz(f); });
      for (var j = 0; j < dev.interfaces.length; j++) {
        if (!dev.interfaces[j].mac) {
          dev.interfaces[j].mac = macDeterministica(dev.id, j);
        }
      }
      estado.arp[dev.id] = [];
      if (esSplitter(dev)) {
        dev.encendido = true;
      }
      if (esConmutador(dev) && !esHub(dev)) {
        estado.mac[dev.id] = [];
      }
      if (tieneBridge(dev) && !buscarInterfaz(dev, ID_BRIDGE)) {
        dev.interfaces.push({
          id: ID_BRIDGE, nombre: ID_BRIDGE, medio: "bridge", habilitada: dev.bridge.habilitada !== false, modo: "estatico",
          ip: dev.bridge.ip || null, prefijo: dev.bridge.prefijo, nat: !!dev.bridge.nat,
          mac: dev.bridge.mac || macDeterministica(dev.id, dev.interfaces.length)
        });
        estado.mac[dev.id] = [];
      }
      // Las subinterfaces (router-on-a-stick) son interfaces ruteadas más, como el bridge.
      subinterfacesDeclaradas(dev).forEach(function (s) {
        if (!buscarInterfaz(dev, s.id)) { dev.interfaces.push(s); }
      });
    }
    for (var k = 0; k < (copia.enlaces || []).length; k++) {
      var enlace = copia.enlaces[k];
      var claveA = clavePuerto(enlace.a.dispositivo, enlace.a.interfaz);
      var claveB = clavePuerto(enlace.b.dispositivo, enlace.b.interfaz);
      if (!estado.enlacePorPuerto[claveA]) {
        estado.enlacePorPuerto[claveA] = [];
      }
      if (!estado.enlacePorPuerto[claveB]) {
        estado.enlacePorPuerto[claveB] = [];
      }
      estado.enlacePorPuerto[claveA].push(enlace);
      estado.enlacePorPuerto[claveB].push(enlace);
    }
    // Una subinterfaz sale por el cable de su puerto.
    copia.dispositivos.forEach(function (d) {
      d.interfaces.forEach(function (f) {
        if (!esSubinterfaz(f)) { return; }
        var delPadre = estado.enlacePorPuerto[clavePuerto(d.id, f.padre)];
        if (delPadre) { estado.enlacePorPuerto[clavePuerto(d.id, f.id)] = delPadre; }
      });
    });
    reconstruirConcesiones(estado);
    return estado;
  }

  // La topología del estado, sin lo que agrega crearEstado (la interfaz virtual del bridge y las
  // subinterfaces): es la que vuelve al diseño, por ejemplo después de que un equipo recibe su IP por DHCP.
  function topologiaDe(estado) {
    var copia = clonar(estado.topologia);
    (copia.dispositivos || []).forEach(function (d) {
      d.interfaces = d.interfaces.filter(function (f) { return !esInterfazBridge(f) && !esSubinterfaz(f); });
    });
    return copia;
  }

  /* ---------------- Rutas ---------------- */

  function rutaElegida(estado, idRouter, destinoIp) {
    if (!Red.esIpValida(destinoIp)) {
      return null;
    }
    var router = buscarDispositivo(estado, idRouter);
    if (!router || !esRouter(router) || !router.encendido) {
      return null;
    }
    var candidatas = [];
    var conectadas = [];
    var i;
    for (i = 0; i < router.interfaces.length; i++) {
      var iface = router.interfaces[i];
      if (!iface.habilitada || !iface.ip || !Red.esIpValida(iface.ip) || !prefijoValido(iface.prefijo)) {
        continue;
      }
      conectadas.push(iface);
      var red = Red.direccionDeRed(iface.ip, iface.prefijo);
      if (red === null) {
        continue;
      }
      candidatas.push({
        destino: red,
        prefijo: iface.prefijo,
        siguienteSalto: null,
        directa: true,
        interfaz: iface.id
      });
    }
    var rutas = router.rutas || [];
    for (i = 0; i < rutas.length; i++) {
      var r = rutas[i];
      if (!r || !Red.esIpValida(r.destino) || !prefijoValido(r.prefijo)) {
        continue;
      }
      var redRuta = Red.direccionDeRed(r.destino, r.prefijo);
      if (redRuta === null) {
        continue;
      }
      candidatas.push({
        destino: redRuta,
        prefijo: r.prefijo,
        siguienteSalto: r.siguienteSalto || null,
        directa: false
      });
    }
    var mejor = null;
    for (i = 0; i < candidatas.length; i++) {
      var c = candidatas[i];
      var redDest = Red.direccionDeRed(destinoIp, c.prefijo);
      if (redDest === null || redDest !== c.destino) {
        continue;
      }
      if (mejor === null || c.prefijo > mejor.prefijo) {
        mejor = c;
      }
    }
    // El campo gateway del router es el último recurso: sólo se usa si
    // ninguna entrada de la tabla coincide (una 0.0.0.0/0 explícita le gana)
    // y si el gateway cae en alguna de sus redes conectadas.
    if (!mejor && router.gateway && Red.esIpValida(router.gateway)) {
      for (i = 0; i < conectadas.length; i++) {
        if (Red.mismaRed(conectadas[i].ip, router.gateway, conectadas[i].prefijo)) {
          mejor = { destino: "0.0.0.0", prefijo: 0, siguienteSalto: router.gateway, directa: false, porGateway: true };
          break;
        }
      }
    }
    if (!mejor && esInternet(router)) {
      for (i = 0; i < conectadas.length && !mejor; i++) {
        var enlacesNube = enlacesDe(estado, router.id, conectadas[i].id);
        for (var en = 0; en < enlacesNube.length && !mejor; en++) {
          var lado = (enlacesNube[en].a.dispositivo === router.id && enlacesNube[en].a.interfaz === conectadas[i].id)
            ? enlacesNube[en].b : enlacesNube[en].a;
          var vecinoIf = buscarInterfaz(buscarDispositivo(estado, lado.dispositivo), lado.interfaz);
          if (vecinoIf && vecinoIf.ip && Red.esIpValida(vecinoIf.ip) && Red.mismaRed(conectadas[i].ip, vecinoIf.ip, conectadas[i].prefijo)) {
            mejor = { destino: "0.0.0.0", prefijo: 0, siguienteSalto: vecinoIf.ip, directa: false };
          }
        }
      }
    }
    if (!mejor) {
      return null;
    }
    return {
      destino: mejor.destino,
      prefijo: mejor.prefijo,
      siguienteSalto: mejor.siguienteSalto,
      directa: !!mejor.directa,
      interfaz: mejor.interfaz || null
    };
  }

  // Elige con qué interfaz origina un equipo, mirando el destino si se conoce.
  function elegirInterfazOrigen(estado, dispositivo, destinoIp) {
    if (!dispositivo || !dispositivo.interfaces || dispositivo.interfaces.length === 0) {
      return null;
    }
    if (destinoIp && Red.esIpValida(destinoIp)) {
      // Si una interfaz ya tiene esa IP (ping a sí mismo o a un router), usarla.
      var propia = buscarInterfazPorIp(dispositivo, destinoIp);
      if (propia) {
        return propia;
      }
      if (esRouter(dispositivo)) {
        var ruta = rutaElegida(estado, dispositivo.id, destinoIp);
        if (ruta && ruta.directa && ruta.interfaz) {
          var ifaceDirecta = buscarInterfaz(dispositivo, ruta.interfaz);
          if (ifaceDirecta) {
            return ifaceDirecta;
          }
        }
        if (ruta && ruta.siguienteSalto) {
          for (var i = 0; i < dispositivo.interfaces.length; i++) {
            var cand = dispositivo.interfaces[i];
            if (!cand.habilitada || !cand.ip || !prefijoValido(cand.prefijo)) {
              continue;
            }
            if (Red.mismaRed(cand.ip, ruta.siguienteSalto, cand.prefijo)) {
              return cand;
            }
          }
        }
      }
    }
    // Caso común: primera habilitada con IP; si ninguna tiene IP, la primera
    // habilitada; si ninguna está habilitada, la primera a secas (para que el
    // diagnóstico D01 pueda nombrarla).
    var primeraHabilitada = null;
    for (var j = 0; j < dispositivo.interfaces.length; j++) {
      var iface = dispositivo.interfaces[j];
      if (iface.habilitada && !primeraHabilitada) {
        primeraHabilitada = iface;
      }
      if (iface.habilitada && iface.ip && Red.esIpValida(iface.ip)) {
        return iface;
      }
    }
    return primeraHabilitada || dispositivo.interfaces[0];
  }

  /* ---------------- Tramas: lo que viaja en cada tramo ----------------
   * Entre dos equipos de capa 3, la trama cruza switches y puntos de acceso
   * sin que cambie. Se informan esos equipos, en orden, y el medio del
   * primer enlace (el del puerto que transmite). */
  function tramoL2(estado, idA, ifA, idB, ifB) {
    var visitados = recorrerSegmento(estado, idA, ifA);
    var clave = clavePuerto(idB, ifB);
    var atraviesa = [];
    var enlaces = [];
    var cables = [];
    var primerEnlace = null;
    if (!visitados[clave]) {
      return { atraviesa: atraviesa, medio: null, enlaces: enlaces, cables: cables };
    }
    while (clave) {
      var paso = visitados[clave];
      var dev = clave.split(":")[0];
      if (dev !== idA && dev !== idB && atraviesa[0] !== dev) {
        atraviesa.unshift(dev);
      }
      if (paso.enlace) {
        primerEnlace = paso.enlace;
        enlaces.unshift(paso.enlace);
        // Cada cable con la etiqueta que lleva (null: sin etiqueta) y los puertos que une.
        cables.unshift({ enlace: paso.enlace, etiqueta: paso.etiqueta === undefined ? null : paso.etiqueta, desde: paso.desde, hasta: clave });
      }
      clave = paso.desde;
    }
    // Un puerto ap puede tener varios enlaces: vale el que usó la trama. Desde el bridge, los de sus miembros.
    var devA = buscarDispositivo(estado, idA);
    var propios = enlacesDePuerto(estado, devA, buscarInterfaz(devA, ifA));
    var enlace = propios[0] || null;
    for (var i = 0; i < propios.length; i++) {
      if (propios[i].id === primerEnlace) {
        enlace = propios[i];
        break;
      }
    }
    return { atraviesa: atraviesa, medio: enlace ? enlace.tipo : null, enlaces: enlaces, cables: cables };
  }

  // Los cables de un tramo por los que la trama viaja etiquetada: { vlan, etiquetadaEn } o null.
  function etiquetaDeTramo(tramo) {
    var puestos = (tramo.cables || []).filter(function (c) { return c.etiqueta !== null; });
    if (!puestos.length) { return null; }
    return { vlan: puestos[0].etiqueta, etiquetadaEn: puestos.map(function (c) { return c.enlace; }) };
  }

  function partesDeClave(estado, clave) {
    var partes = String(clave).split(":");
    var dev = buscarDispositivo(estado, partes[0]);
    return { dispositivo: dev, id: partes[0], puerto: partes.slice(1).join(":"), interfaz: buscarInterfaz(dev, partes.slice(1).join(":")) };
  }

  // Dónde se agrega y dónde se quita la etiqueta 802.1Q en un tramo; "" si no viaja etiquetada.
  function textoEtiquetas(estado, tramo) {
    var cables = tramo.cables || [];
    var frases = [];
    cables.forEach(function (c, i) {
      var antes = cables[i - 1];
      var sale = partesDeClave(estado, c.desde);
      var nombreSale = nombreDe(estado, sale.id);
      if (c.etiqueta !== null && (!antes || antes.etiqueta === null)) {
        frases.push(esSubinterfaz(sale.interfaz)
          ? nombreSale + " la manda por su subinterfaz " + sale.puerto + " con la etiqueta 802.1Q de la VLAN " + c.etiqueta + "."
          : nombreSale + " agrega la etiqueta 802.1Q de la VLAN " + c.etiqueta + " al salir por " + sale.puerto + ".");
      }
      if (c.etiqueta === null && antes && antes.etiqueta !== null) {
        var cfg = entiendeVlan(sale.dispositivo) && sale.interfaz ? vlanDePuerto(sale.interfaz) : null;
        frases.push(nombreSale + " quita la etiqueta y entrega la trama por " + sale.puerto +
          (cfg && cfg.modo === "acceso" ? ", de acceso en la VLAN " + cfg.id : "") + ".");
      }
    });
    var ultimo = cables[cables.length - 1];
    if (ultimo && ultimo.etiqueta !== null) {
      var llega = partesDeClave(estado, ultimo.hasta);
      if (esSubinterfaz(llega.interfaz)) {
        frases.push(nombreDe(estado, llega.id) + " la recibe en su subinterfaz " + llega.puerto + " (VLAN " + llega.interfaz.vlan + ").");
      }
    }
    return frases.join(" ");
  }

  function textoEtiquetasEntre(estado, idA, ifA, idB, ifB) {
    return textoEtiquetas(estado, tramoL2(estado, idA, ifA, idB, ifB));
  }

  // Las tramas de una respuesta llegan del ping de vuelta como si fueran de
  // ida: se marcan como vuelta y llevan el echo reply.
  function tramasDeVuelta(res) {
    return ((res && res.tramas) || []).map(function (t) {
      var copia = {};
      for (var k in t) { copia[k] = t[k]; }
      copia.sentido = "vuelta";
      if (!copia.protocolo || copia.protocolo === "ICMP") {
        copia.mensaje = "ICMP echo reply";
        copia.info = "Echo (ping) reply";
      }
      return copia;
    });
  }

  // Las tramas de un camino ya recorrido, con otro contenido: un segmento
  // TCP, una consulta DNS. Viajan por los mismos cables, con las mismas
  // MAC e IP (y el mismo NAT).
  function tramasCon(base, campos) {
    return (base || []).map(function (t) {
      var copia = {};
      for (var k in t) { copia[k] = t[k]; }
      for (var c in campos) { copia[c] = campos[c]; }
      return copia;
    });
  }

  function idaDe(res) { return ((res && res.tramas) || []).filter(function (t) { return t.sentido === "ida"; }); }
  function vueltaDe(res) { return ((res && res.tramas) || []).filter(function (t) { return t.sentido === "vuelta"; }); }

  // TTL con el que llega la respuesta: el de la última trama de vuelta. Sin
  // vuelta recorrida (ping a sí mismo), la cuenta de antes.
  function ttlDeRespuesta(vueltas, saltos) {
    return vueltas.length ? vueltas[vueltas.length - 1].ttl : Math.max(1, TTL_INICIAL - (saltos.length - 1));
  }

  /* ---------------- Ping: el algoritmo de los once pasos ---------------- */

  // Cada resultado lleva las tramas que el paquete llegó a recorrer, aunque
  // el ping falle a mitad de camino.
  function ejecutarPing(estado, idOrigen, destinoIp, opciones) {
    var tramas = [];
    var res = recorrerPing(estado, idOrigen, destinoIp, opciones, tramas);
    res.tramas = tramas;
    return res;
  }

  function recorrerPing(estado, idOrigen, destinoIp, opciones, tramas) {
    opciones = opciones || {};
    var registrar = opciones.registrar !== false;
    var profundidad = opciones.profundidad || 0;
    // Firewalls que dejaron pasar la ida: en la vuelta, la respuesta pasa.
    var conexionIda = {};
    var respuestaDe = opciones.respuestaDe || null;
    var porEstado = opciones.porEstado || null;
    function nom(id) { return nombreDe(estado, id); }

    var pasos = [];
    var saltos = [];
    var respuestas = [];
    var contador = 0;

    // capa: 1 física, 2 enlace, 3 red, 7 aplicación; null en las
    // validaciones de configuración que no son de ninguna capa.
    function agregarPaso(titulo, detalle, ok, capa) {
      contador += 1;
      pasos.push({ n: contador, titulo: titulo, detalle: detalle, ok: !!ok, capa: capa === undefined ? null : capa });
    }

    // Una trama por tramo entre equipos de capa 3: las MAC son las de las
    // interfaces de los extremos; las IP, las del paquete, que no cambian.
    function anotarTrama(idDe, ifDe, idA, ifA, ttlTrama) {
      llegoPor[idA] = ifA.id;
      var tramo = tramoL2(estado, idDe, ifDe.id, idA, ifA.id);
      var etiqueta = etiquetaDeTramo(tramo);
      var trama = {
        sentido: "ida",
        de: { dispositivo: idDe, interfaz: ifDe.id },
        a: { dispositivo: idA, interfaz: ifA.id },
        medio: tramo.medio,
        macOrigen: ifDe.mac || null,
        macDestino: ifA.mac || null,
        ipOrigen: ipOrigen,
        ipDestino: destinoIp,
        ttl: ttlTrama,
        mensaje: paquete.protocolo === "icmp" ? "ICMP echo request"
          : paquete.protocolo.toUpperCase() + " " + paquete.puertoOrigen + " → " + paquete.puertoDestino,
        protocolo: paquete.protocolo.toUpperCase(),
        puertoOrigen: paquete.puertoOrigen || null,
        puertoDestino: paquete.puertoDestino || null,
        info: paquete.protocolo === "icmp" ? "Echo (ping) request" : paquete.puertoOrigen + " → " + paquete.puertoDestino,
        atraviesa: tramo.atraviesa,
        enlaces: tramo.enlaces
      };
      // Sólo si algún cable la lleva con etiqueta 802.1Q: sin VLAN, la trama es la de siempre.
      if (etiqueta) { trama.vlan = etiqueta.vlan; trama.etiquetadaEn = etiqueta.etiquetadaEn; }
      tramas.push(trama);
      pasosPon(estado, tramas[tramas.length - 1]).forEach(function (p) { agregarPaso(p.titulo, p.detalle, true, 2); });
    }

    // Lo que la respuesta recorre por la red óptica: sus pasos van con los de la ida.
    function explicarVueltaPon(vueltas) {
      vueltas.forEach(function (t) {
        pasosPon(estado, t).forEach(function (p) { agregarPaso("Respuesta: " + p.titulo, p.detalle, true, 2); });
      });
    }

    function fallar(codigo, ctx, tituloPaso, detallePaso, capa) {
      if (tituloPaso) {
        agregarPaso(tituloPaso, detallePaso || "", false, capa);
      }
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe(codigo, ctx || {}),
        respuestas: []
      };
    }

    // Un destino mal escrito es un error de tipeo, no un problema de la red:
    // no se recorre ningún paso ni se usa un código D.
    if (!Red.esIpValida(destinoIp)) {
      return {
        exito: false,
        pasos: [],
        saltos: [],
        diagnostico: {
          codigo: "ENTRADA",
          titulo: "La dirección de destino no es válida",
          explicacion: "\"" + String(destinoIp) + "\" no es una dirección IP ni un nombre válido. Una IP tiene cuatro " +
            "números del 0 al 255 separados por puntos, por ejemplo 10.45.7.122.",
          sugerencia: "Revisá lo que escribiste en el campo Destino."
        },
        respuestas: []
      };
    }

    var origen = buscarDispositivo(estado, idOrigen);
    if (!origen) {
      agregarPaso("Buscar el equipo de origen", "No hay ningún equipo con el identificador " + idOrigen + ".", false, null);
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe("D01", { origen: idOrigen, interfaz: "?" }),
        respuestas: []
      };
    }

    var srcIface = elegirInterfazOrigen(estado, origen, destinoIp);
    if (!srcIface) {
      return fallar("D01", { origen: nom(origen.id), interfaz: "?" },
        "Revisar el equipo de origen",
        nom(origen.id) + " no tiene interfaces.", null);
    }
    var ipOrigen = srcIface.ip;
    // NAT: la IP de origen del paquete puede cambiar en el router de salida.
    // traduccion queda anotada para reconocer la respuesta; natInverso es la
    // que trae el ping de vuelta para deshacerla al llegar a ese router.
    var traduccion = null;
    var natInverso = opciones.natInverso || null;
    // Redirección de puertos: la que se aplicó en la ida, y la que trae la
    // vuelta para deshacerla al salir por ese router.
    var redireccion = null;
    var dnatInverso = opciones.dnatInverso || null;
    // Protocolo y puertos del paquete (ICMP en un ping) y el puerto por el
    // que entró a cada equipo: los usan las reglas de filtrado.
    var paquete = opciones.paquete || { protocolo: "icmp" };
    var llegoPor = {};
    var ultimoRouter = null;
    saltos.push({ dispositivo: origen.id, interfaz: srcIface.id });

    // Paso 1: encendido y habilitada.
    var encendidoOk = !!origen.encendido && !!srcIface.habilitada;
    agregarPaso(
      "Revisar el equipo de origen",
      nom(origen.id) + (origen.encendido ? " está encendido" : " está apagado") + " y su puerto " + srcIface.id +
      (srcIface.habilitada ? " está habilitado." : " está deshabilitado."),
      encendidoOk
    , 1);
    if (!encendidoOk) {
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe("D01", { origen: nom(origen.id), interfaz: srcIface.id }),
        respuestas: []
      };
    }

    // Paso 2: enlaces, medios, modos de radio y alcance wireless. Un puerto
    // en modo ap puede sostener varios enlaces (uno por cliente): alcanza con
    // que uno deje pasar la trama.
    var enlacesOrigen = enlacesDePuerto(estado, origen, srcIface);
    if (enlacesOrigen.length === 0) {
      return fallar("D02", { origen: nom(origen.id), interfaz: srcIface.id },
        "Revisar la conexión física",
        esInterfazBridge(srcIface)
          ? "Ningún puerto del bridge de " + nom(origen.id) + " tiene un cable conectado."
          : "El puerto " + srcIface.id + " de " + nom(origen.id) + " no tiene ningún cable conectado.", 1);
    }
    var enlaceUsable = null;
    var problemaOrigen = null;
    for (var loi = 0; loi < enlacesOrigen.length; loi++) {
      var candOrigen = enlacesOrigen[loi];
      var compatOrigen = mediosCompatibles(estado, candOrigen);
      if (!compatOrigen.ok) {
        if (!problemaOrigen) {
          problemaOrigen = {
            codigo: "D03",
            ctx: {
              cable: mayuscula(cableEntre(estado, candOrigen)), tipoCable: " es " + palabraMedio(candOrigen.tipo),
              medioA: palabraMedio(compatOrigen.medioA), medioB: palabraMedio(compatOrigen.medioB)
            },
            titulo: "Revisar el tipo de cable",
            detalle: mayuscula(cableEntre(estado, candOrigen)) + " es " + palabraMedio(candOrigen.tipo) + " y une un puerto " +
              palabraMedio(compatOrigen.medioA) + " con uno " + palabraMedio(compatOrigen.medioB) + "."
          };
        }
        continue;
      }
      var opticoOrigen = candOrigen.estado === "up" ? problemaPon(estado, candOrigen) : null;
      if (opticoOrigen) {
        if (!problemaOrigen) {
          problemaOrigen = { codigo: opticoOrigen.codigo, ctx: opticoOrigen.ctx, titulo: "Revisar la red óptica", detalle: opticoOrigen.detalle };
        }
        continue;
      }
      if (candOrigen.tipo === "wireless" && !modosEnlaceOk(estado, candOrigen)) {
        if (!problemaOrigen) {
          var modosOrigen = modoEnlaceDe(estado, candOrigen, origen.id, srcIface.id);
          var otroOrigen = buscarDispositivo(estado, modosOrigen.otroDispositivo);
          problemaOrigen = {
            codigo: "D18",
            ctx: {
              enlace: candOrigen.id,
              modoA: modosOrigen.mio, modoB: modosOrigen.ajeno,
              nombreA: origen.nombre || origen.id,
              nombreB: (otroOrigen && (otroOrigen.nombre || otroOrigen.id)) || modosOrigen.otroDispositivo
            },
            titulo: "Revisar los modos de radio",
            detalle: mayuscula(cableEntre(estado, candOrigen)) + " une modos de radio que no combinan (" +
              modosOrigen.mio + " con " + modosOrigen.ajeno + ")."
          };
        }
        continue;
      }
      var wlOrigen = chequeoWireless(estado, candOrigen);
      if (wlOrigen.aplica) {
        agregarPaso("Revisar el alcance inalámbrico",
          nom(origen.id) + " está a " + wlOrigen.distancia + " m de " + nom(otraPunta(candOrigen, origen.id)) +
          " (alcance máximo: " + estado.umbralWireless + " m).", wlOrigen.enAlcance, 1);
        if (!wlOrigen.enAlcance) {
          if (!problemaOrigen) {
            problemaOrigen = {
              codigo: "D17",
              ctx: {
                distancia: wlOrigen.distancia, umbral: estado.umbralWireless,
                nombreA: nom(origen.id), nombreB: nom(otraPunta(candOrigen, origen.id))
              },
              titulo: "Revisar el alcance inalámbrico",
              detalle: nom(origen.id) + " quedó fuera del alcance de " + nom(otraPunta(candOrigen, origen.id)) + "."
            };
          }
          continue;
        }
      }
      if (candOrigen.estado !== "up") {
        if (!problemaOrigen) {
          problemaOrigen = {
            codigo: "D02",
            ctx: { origen: nom(origen.id), interfaz: srcIface.id },
            titulo: "Revisar la conexión física",
            detalle: mayuscula(cableEntre(estado, candOrigen)) + " está marcado como caído."
          };
        }
        continue;
      }
      enlaceUsable = candOrigen;
      break;
    }
    if (!enlaceUsable) {
      var po = problemaOrigen || {
        codigo: "D02",
        ctx: { origen: nom(origen.id), interfaz: srcIface.id },
        titulo: "Revisar la conexión física",
        detalle: esInterfazBridge(srcIface)
          ? "Ningún cable de los puertos del bridge de " + nom(origen.id) + " está activo."
          : "Ningún cable del puerto " + srcIface.id + " está activo."
      };
      agregarPaso(po.titulo, po.detalle, false, 1);
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe(po.codigo, po.ctx),
        respuestas: []
      };
    }
    agregarPaso("Revisar la conexión física",
      esInterfazBridge(srcIface)
        ? "El bridge de " + nom(origen.id) + " tiene puertos con enlaces activos: la trama sale por el que lleva al destino."
        : "El puerto " + srcIface.id + " tiene " +
      (srcIface.medio === "wireless"
        ? "un enlace inalámbrico activo (modo " + modoRadioDe(origen, srcIface) + ")"
        : "un cable " + palabraMedio(enlaceUsable.tipo) + " activo") +
      " hacia " + nom(otraPunta(enlaceUsable, origen.id)) + ".", true, 1);

    // Un cliente sólo transmite si del otro lado hay un punto de acceso
    // usable: encendido, habilitado y dentro del alcance.
    if (srcIface.medio === "wireless" && modoRadioDe(origen, srcIface) === "cliente") {
      var otroCli = enlaceUsable.a.dispositivo === origen.id && enlaceUsable.a.interfaz === srcIface.id
        ? enlaceUsable.b
        : enlaceUsable.a;
      var devAp = buscarDispositivo(estado, otroCli.dispositivo);
      var ifAp = buscarInterfaz(devAp, otroCli.interfaz);
      var apOk = !!devAp && !!devAp.encendido && !!ifAp && !!ifAp.habilitada &&
        modoRadioDe(devAp, ifAp) === "ap";
      if (!apOk) {
        return fallar("D19", { origen: nom(origen.id), destino: destinoIp, ap: devAp ? nom(devAp.id) : null },
          "Revisar la conexión al punto de acceso",
          nom(origen.id) + " está enlazado con " + nom(otroCli.dispositivo) + ", pero ese punto de acceso no está disponible.", 2);
      }
    }

    // Paso 3: IP y máscara del origen.
    if (!ipOrigen || !Red.esIpValida(ipOrigen)) {
      return fallar("D04", { origen: nom(origen.id), interfaz: srcIface.id },
        "Revisar la IP y la máscara",
        "El puerto " + srcIface.id + " de " + nom(origen.id) + " no tiene una IP configurada.", 3);
    }
    if (!prefijoValido(srcIface.prefijo)) {
      return fallar("D05", { origen: nom(origen.id), interfaz: srcIface.id, prefijo: srcIface.prefijo },
        "Revisar la IP y la máscara",
        "La máscara de " + nom(origen.id) + " no es válida (prefijo " + srcIface.prefijo + ").", 3);
    }
    var redOrigen = Red.direccionDeRed(ipOrigen, srcIface.prefijo);
    agregarPaso("Revisar la IP y la máscara",
      nom(origen.id) + " tiene " + ipOrigen + "/" + srcIface.prefijo +
      " (máscara " + Red.prefijoAMascara(srcIface.prefijo) + "): pertenece a la red " + redOrigen + ".", true, 3);

    // La IP de origen no puede ser red ni broadcast (D06).
    if (Red.esDireccionDeRed(ipOrigen, srcIface.prefijo) || Red.esBroadcast(ipOrigen, srcIface.prefijo)) {
      var rolOrigen = Red.esDireccionDeRed(ipOrigen, srcIface.prefijo)
        ? "dirección de red" : "dirección de broadcast";
      agregarPaso("Comprobar que la IP se pueda asignar",
        ipOrigen + " es la " + rolOrigen + " de " + redOrigen + "/" + srcIface.prefijo + ": no puede usarla un equipo.", false, 3);
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe("D06", {
          ip: ipOrigen, red: redOrigen, prefijo: srcIface.prefijo, rol: rolOrigen
        }),
        respuestas: []
      };
    }

    // IP duplicada en el propio segmento (D07).
    var duenosOrigen = configuradosConIp(estado, ipOrigen).filter(function (e) {
      return !(e.dispositivo.id === origen.id && e.interfaz.id === srcIface.id);
    });
    var duplicadoOrigen = null;
    for (var di = 0; di < duenosOrigen.length; di++) {
      var cand = duenosOrigen[di];
      if (!cand.interfaz.habilitada) {
        continue;
      }
      if (enMismoSegmento(estado, origen.id, srcIface.id, cand.dispositivo.id, cand.interfaz.id)) {
        duplicadoOrigen = cand;
        break;
      }
    }
    if (duplicadoOrigen) {
      agregarPaso("Comprobar que la IP no esté repetida",
        "La IP " + ipOrigen + " también la tiene " + nom(duplicadoOrigen.dispositivo.id) + ".", false, 3);
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe("D07", {
          ip: ipOrigen, origen: nom(origen.id), otro: nom(duplicadoOrigen.dispositivo.id)
        }),
        respuestas: []
      };
    }

    // D21: el broadcast de la propia subred no es un equipo.
    if (Red.esBroadcast(destinoIp, srcIface.prefijo) && Red.mismaRed(ipOrigen, destinoIp, srcIface.prefijo)) {
      agregarPaso("Revisar la dirección de destino",
        destinoIp + " es la dirección de broadcast de " + redOrigen + "/" + srcIface.prefijo + ".", false, 3);
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe("D21", { destino: destinoIp, red: redOrigen, prefijo: srcIface.prefijo }),
        respuestas: []
      };
    }

    // Chequeo preventivo de máscaras y subredes cuando el destino existe en
    // el mismo segmento: distingue D14 (máscaras distintas) de D15 (el switch
    // no enruta). Va antes del gateway para que el diagnóstico sea el útil.
    var duenosDestino = configuradosConIp(estado, destinoIp);
    var parDestinoMismoSegmento = null;
    for (var qi = 0; qi < duenosDestino.length; qi++) {
      var dD = duenosDestino[qi];
      if (dD.dispositivo.id === origen.id && dD.interfaz.id === srcIface.id) {
        continue;
      }
      if (enMismoSegmento(estado, origen.id, srcIface.id, dD.dispositivo.id, dD.interfaz.id)) {
        parDestinoMismoSegmento = dD;
        break;
      }
    }
    if (parDestinoMismoSegmento && prefijoValido(parDestinoMismoSegmento.interfaz.prefijo) &&
        Red.esIpValida(parDestinoMismoSegmento.interfaz.ip)) {
      var prefD = parDestinoMismoSegmento.interfaz.prefijo;
      var mismaConMia = Red.mismaRed(ipOrigen, destinoIp, srcIface.prefijo);
      var mismaConSuya = Red.mismaRed(ipOrigen, destinoIp, prefD);
      if (!mismaConMia && !mismaConSuya) {
        var redA15 = Red.direccionDeRed(ipOrigen, srcIface.prefijo);
        var redB15 = Red.direccionDeRed(destinoIp, prefD);
        var aire15 = srcIface.medio === "wireless" ||
          parDestinoMismoSegmento.interfaz.medio === "wireless";
        var aparato15 = aire15 ? "punto de acceso" : "switch";
        agregarPaso("Comparar las subredes de los dos equipos",
          "Están en el mismo " + aparato15 + ", pero en redes distintas (" + redA15 + "/" + srcIface.prefijo + " y " +
          redB15 + "/" + prefD + "): el " + aparato15 + " no puede pasar de una a otra.", false, 3);
        return {
          exito: false,
          pasos: pasos,
          saltos: saltos,
          diagnostico: diagnosticoDe("D15", {
            origen: nom(origen.id),
            destinoNombre: nom(parDestinoMismoSegmento.dispositivo.id),
            redA: redA15 + "/" + srcIface.prefijo,
            redB: redB15 + "/" + prefD,
            aire: aire15
          }),
          respuestas: []
        };
      }
      if (srcIface.prefijo !== prefD || mismaConMia !== mismaConSuya) {
        agregarPaso("Comparar las máscaras de los dos equipos",
          nom(origen.id) + " usa /" + srcIface.prefijo + " y " + nom(parDestinoMismoSegmento.dispositivo.id) + " usa /" + prefD +
          ": con máscaras distintas, cada uno calcula una red diferente.", false, 3);
        return {
          exito: false,
          pasos: pasos,
          saltos: saltos,
          diagnostico: diagnosticoDe("D14", {
            ipA: ipOrigen, prefijoA: srcIface.prefijo, nombreA: nom(origen.id),
            ipB: destinoIp, prefijoB: prefD, nombreB: nom(parDestinoMismoSegmento.dispositivo.id)
          }),
          respuestas: []
        };
      }
    }

    // Bucle de reenvío: en cada salto se repite desde el paso 4.
    var actualId = origen.id;
    var actualIface = srcIface;
    var actualIp = ipOrigen;
    var ttl = TTL_INICIAL;
    // La respuesta de internet sale de la IP que se pingueó, no de la nube:
    // cambia el origen del paquete, no la interfaz con la que decide.
    if (opciones.ipRespuesta) { ipOrigen = opciones.ipRespuesta; }
    var msTotal = 0;
    var recorrido = [];
    var filtrados = {};

    // Reglas de filtrado de un router que el paquete atraviesa (no las del
    // equipo que lo genera). Cada router se revisa una sola vez por ping.
    function revisarFiltro(router) {
      if (router.id === origen.id || filtrados[router.id]) {
        return null;
      }
      var nombreRouter = router.nombre || router.id;
      if (respuestaDe && respuestaDe[router.id]) {
        filtrados[router.id] = true;
        if (porEstado && porEstado.indexOf(nombreRouter) < 0) { porEstado.push(nombreRouter); }
        agregarPaso("Revisar las reglas de filtrado de " + nombreRouter,
          nombreRouter + " es un firewall y recuerda la conversación: es la respuesta de un paquete que ya dejó pasar, " +
          "así que pasa sin revisar las reglas.", true, 3);
        return null;
      }
      if (esFirewall(router)) { conexionIda[router.id] = true; }
      var bloqueaPorDefecto = router.politica === "bloquear";
      if ((!Array.isArray(router.reglas) || router.reglas.length === 0) && !bloqueaPorDefecto) {
        return null;
      }
      filtrados[router.id] = true;
      var entrada = llegoPor[router.id] || null;
      var descPaquete = textoPaquete(paquete, ipOrigen, destinoIp) + (entrada ? ", que entra por " + entrada : "");
      var aplica = reglaQueAplica(router, ipOrigen, destinoIp, paquete, entrada);
      if (!aplica && !bloqueaPorDefecto) {
        agregarPaso("Revisar las reglas de filtrado de " + nombreRouter,
          "Ninguna regla coincide con " + descPaquete + ": pasa (la política por defecto es permitir).", true, 3);
        return null;
      }
      if (aplica && aplica.regla.accion === "permitir") {
        agregarPaso("Revisar las reglas de filtrado de " + nombreRouter,
          "La regla " + (aplica.indice + 1) + " permite " + textoRegla(aplica.regla, aplica.origen, aplica.destino) + ": pasa.", true, 3);
        return null;
      }
      delete conexionIda[router.id];
      agregarPaso("Revisar las reglas de filtrado de " + nombreRouter, aplica
        ? "La regla " + (aplica.indice + 1) + " bloquea " + textoRegla(aplica.regla, aplica.origen, aplica.destino) +
          ", y " + descPaquete + " coincide: " + nombreRouter + " lo descarta."
        : "Ninguna regla permite " + descPaquete + ", y la política por defecto es bloquear: " + nombreRouter + " lo descarta.", false, 3);
      var ctxFiltro = {
        router: nombreRouter, reglaOrigen: aplica ? aplica.origen : null, reglaDestino: aplica ? aplica.destino : null,
        reglaTexto: aplica ? textoRegla(aplica.regla, aplica.origen, aplica.destino) : null, porDefecto: !aplica,
        paqueteTexto: descPaquete, ipOrigen: ipOrigen, ipDestino: destinoIp, esFirewall: esFirewall(router)
      };
      return {
        exito: false,
        pasos: pasos,
        saltos: saltos,
        diagnostico: diagnosticoDe("D27", ctxFiltro),
        filtro: ctxFiltro,
        respuestas: []
      };
    }

    // Una vuelta bloqueada por una regla se informa como D27, no como D12:
    // el alumno tiene que saber que fue un filtro y no una ruta faltante.
    function diagnosticoVuelta(vuelta, nombreDestino) {
      if (vuelta.filtro) {
        var ctxVuelta = {};
        for (var k in vuelta.filtro) { ctxVuelta[k] = vuelta.filtro[k]; }
        ctxVuelta.enLaVuelta = true;
        ctxVuelta.destinoNombre = nombreDestino;
        return diagnosticoDe("D27", ctxVuelta);
      }
      // Una VLAN que corta sólo la vuelta (nativas distintas): se informa ella, no «la respuesta no puede volver».
      if (vuelta.diagnostico && /^D(38|39|40|41)$/.test(vuelta.diagnostico.codigo)) {
        return {
          codigo: vuelta.diagnostico.codigo,
          titulo: vuelta.diagnostico.titulo,
          explicacion: "La ida llega a " + nombreDestino + ", pero la respuesta no vuelve. " + vuelta.diagnostico.explicacion,
          sugerencia: vuelta.diagnostico.sugerencia
        };
      }
      return diagnosticoDe("D12", {
        origen: nom(origen.id),
        destino: nombreDestino,
        causa: vuelta.diagnostico ? vuelta.diagnostico.explicacion : ""
      });
    }

    // Llegada a la nube Internet. Con destino público, responde ahí; con un
    // destino privado que no es de sus redes, lo descarta (internet no enruta
    // direcciones privadas). Desde la propia nube (la vuelta) no se revisa:
    // la respuesta vuelve por su vecino, que es la simplificación del NAT.
    // interfazLlegada se pasa cuando la nube se alcanza como gateway de un
    // equipo y todavía no figura en los saltos.
    function revisarNube(dispositivo, interfazLlegada) {
      // La nube que es origen, con un destino privado (la respuesta que
      // vuelve hacia un NAT), sale por su vecino sin revisarse. Con un destino
      // público, o si el paquete vuelve a ella, se revisa como una llegada.
      if (!esInternet(dispositivo) ||
          (dispositivo.id === origen.id && saltos.length <= 1 && Red.clasificar(destinoIp) !== "publica")) { return null; }
      var propia = (dispositivo.interfaces || []).some(function (f) {
        return f.habilitada && f.ip && Red.esIpValida(f.ip) && prefijoValido(f.prefijo) && Red.mismaRed(f.ip, destinoIp, f.prefijo);
      });
      if (propia) { return null; }
      if (interfazLlegada) { saltos.push({ dispositivo: dispositivo.id, interfaz: interfazLlegada }); }
      if (!destinoEnInternet(dispositivo, destinoIp)) {
        agregarPaso("Llegar a internet",
          "El paquete llegó a " + (dispositivo.nombre || dispositivo.id) + " con destino " + destinoIp +
          ", que es una dirección privada: internet no la enruta.", false, 3);
        return {
          exito: false,
          pasos: pasos,
          saltos: saltos,
          diagnostico: diagnosticoDe("D11", { router: dispositivo.nombre || dispositivo.id, destino: destinoIp, internet: true }),
          respuestas: []
        };
      }
      var nombreNube = dispositivo.nombre || dispositivo.id;
      if (Red.clasificar(ipOrigen) !== "publica") {
        agregarPaso("Llegar a internet",
          "El paquete llegó a " + nombreNube + ": " + destinoIp + " es una dirección pública y recibe el pedido.", true, 3);
        agregarPaso("Comprobar que la respuesta pueda volver",
          destinoIp + " le respondería a " + ipOrigen + ", que es una dirección privada: internet no la enruta y la respuesta no vuelve." +
          (ultimoRouter ? " " + nom(ultimoRouter.id) + " la mandó sin traducir: falta NAT en su puerto " + ultimoRouter.puerto + "." : ""), false, 3);
        return {
          exito: false,
          pasos: pasos,
          saltos: saltos,
          diagnostico: diagnosticoDe("D28", {
            ip: ipOrigen, destino: destinoIp,
            router: ultimoRouter ? nom(ultimoRouter.id) : null, puerto: ultimoRouter ? ultimoRouter.puerto : null
          }),
          respuestas: []
        };
      }
      var cruce = cruceDeInternet(estado, destinoIp);
      if (cruce) { return cruzarInternet(dispositivo, cruce); }
      agregarPaso("Llegar a internet",
        "El paquete llegó a " + nombreNube + ": " + destinoIp + " es una dirección pública y responde a " + ipOrigen +
        (traduccion ? ", la IP pública de " + nom(traduccion.router) + "." : "."), true, 3);
      msTotal += 20;
      var tramasNube = null;
      if (profundidad < 1) {
        var vueltaNube = ejecutarPing(estado, dispositivo.id, ipOrigen, {
          registrar: false, profundidad: profundidad + 1, respuestaDe: conexionIda,
          ipRespuesta: destinoIp, natInverso: traduccion, paquete: invertirPaquete(paquete)
        });
        var tramasNube = tramasDeVuelta(vueltaNube);
        Array.prototype.push.apply(tramas, tramasNube);
        if (vueltaNube.exito) { explicarVueltaPon(tramasNube); }
        if (!vueltaNube.exito) {
          return {
            exito: false,
            pasos: pasos.concat(vueltaNube.pasos.map(function (pv) {
              return { n: pasos.length + pv.n, titulo: "Respuesta: " + pv.titulo, detalle: pv.detalle, ok: pv.ok, capa: pv.capa };
            })),
            saltos: saltos,
            diagnostico: diagnosticoVuelta(vueltaNube, dispositivo.nombre || dispositivo.id),
            respuestas: []
          };
        }
      }
      respuestas.push({ ttl: ttlDeRespuesta(tramasNube || [], saltos), ms: Math.max(1, Math.round(msTotal)) });
      return { exito: true, pasos: pasos, saltos: saltos, diagnostico: null, respuestas: respuestas, respondio: dispositivo.id };
    }

    // La nube reenvía hacia el sitio del equipo que tiene la IP: cruza
    // internet hasta la nube de ese sitio (todas son la misma internet) y se
    // lo entrega a su vecino. Devuelve { cruzo: true } con el paquete ya en
    // el próximo equipo, o el fallo D34 si internet no llega hasta él.
    function cruzarInternet(nube, cruce) {
      var nombreNube = nom(nube.id);
      var dueno = nom(cruce.dueno.id);
      var titulo = "Cruzar internet hacia " + dueno;
      if (!cruce.nube) {
        agregarPaso(titulo, destinoIp + " es la IP de " + dueno + ", pero ningún cable une su sitio con una nube de Internet: " +
          "internet no tiene cómo llegar hasta ese equipo.", false, 3);
        return fallar("D34", { ip: destinoIp, equipo: dueno, nube: nombreNube });
      }
      var otra = cruce.nube;
      var ifOtra = cruce.ifNube;
      var mismaNube = otra.id === nube.id;
      var directo = Red.mismaRed(ifOtra.ip, destinoIp, ifOtra.prefijo);
      var vecino = cruce.vecino;
      var hacia = directo ? cruce.dueno : (vecino ? vecino.dispositivo : null);
      var ipHacia = directo ? destinoIp : (vecino ? vecino.interfaz.ip : null);
      var resp = ipHacia ? respondedoresArp(estado, otra.id, ifOtra.id, ipHacia).filter(function (x) { return x.dispositivo.id !== otra.id; }) : [];
      var viaje = destinoIp + " es la IP de " + dueno + ", un equipo del lienzo: en lugar de responder, " + nombreNube +
        (mismaNube ? " se lo reenvía a su sitio" : " lo manda por internet hasta " + nom(otra.id) + ", la nube de su sitio");
      if (!resp.length) {
        var causa;
        var cables = enlacesDe(estado, otra.id, ifOtra.id);
        if (!hacia) {
          causa = "ningún equipo de ese sitio tiene una IP en la red de " + nom(otra.id) + " (" +
            Red.direccionDeRed(ifOtra.ip, ifOtra.prefijo) + "/" + ifOtra.prefijo + ")";
        } else if (!cables.length) {
          causa = nom(otra.id) + " no tiene ningún cable conectado";
        } else if (cables.some(function (e) { return e.estado !== "up"; })) {
          causa = cableEntre(estado, cables.filter(function (e) { return e.estado !== "up"; })[0]) + " está caído";
        } else if (!hacia.encendido) {
          causa = nom(hacia.id) + " está apagado";
        } else {
          causa = nom(hacia.id) + " no responde en " + ipHacia;
        }
        agregarPaso(titulo, viaje + ", pero no se lo puede entregar: " + causa + ".", false, 3);
        return fallar("D34", { ip: destinoIp, equipo: dueno, nube: nom(otra.id), causa: causa });
      }
      agregarPaso(titulo, viaje + (directo ? ", que se lo entrega." : ", que se lo entrega a " + nom(hacia.id) + ", el router de borde de ese sitio."), true, 3);
      msTotal += 20;
      if (!mismaNube) {
        var ifNube = (nube.interfaces || []).filter(function (f) { return f.habilitada; })[0] || {};
        llegoPor[otra.id] = ifOtra.id;
        tramas.push({
          sentido: "ida", de: { dispositivo: nube.id, interfaz: ifNube.id || null }, a: { dispositivo: otra.id, interfaz: ifOtra.id },
          medio: "internet", macOrigen: null, macDestino: null, ipOrigen: ipOrigen, ipDestino: destinoIp, ttl: ttl,
          mensaje: paquete.protocolo === "icmp" ? "ICMP echo request"
            : paquete.protocolo.toUpperCase() + " " + paquete.puertoOrigen + " → " + paquete.puertoDestino,
          protocolo: paquete.protocolo.toUpperCase(), puertoOrigen: paquete.puertoOrigen || null, puertoDestino: paquete.puertoDestino || null,
          info: paquete.protocolo === "icmp" ? "Echo (ping) request" : paquete.puertoOrigen + " → " + paquete.puertoDestino,
          atraviesa: [], enlaces: []
        });
        saltos.push({ dispositivo: otra.id, interfaz: ifOtra.id });
      }
      reenvioPropio = false;
      if (directo) {
        // El destino está en la red de la nube: la entrega es la de siempre.
        actualId = otra.id;
        actualIface = ifOtra;
        actualIp = ifOtra.ip;
        return { cruzo: true };
      }
      aprenderDelArp(estado, otra.id, ifOtra, resp[0], registrar);
      anotarTrama(otra.id, ifOtra, resp[0].dispositivo.id, resp[0].interfaz, ttl);
      saltos.push({ dispositivo: resp[0].dispositivo.id, interfaz: resp[0].interfaz.id });
      actualId = resp[0].dispositivo.id;
      actualIface = resp[0].interfaz;
      actualIp = resp[0].interfaz.ip;
      return { cruzo: true };
    }

    // Cuando un router ya reenvió el paquete por una red conectada, la
    // entrega siguiente es suya y el TTL ya se descontó.
    var reenvioPropio = false;

    while (true) {
      if (ttl <= 0) {
        // Con 64 routers no se listan todos: alcanza con ver que se repiten.
        var textoRecorrido = recorrido.slice(0, 4).join(" → ");
        return fallar("D23", { saltos: recorrido.length, recorrido: textoRecorrido },
          "Controlar el tiempo de vida (TTL)",
          "El TTL llegó a 0 después de pasar por " + recorrido.length + " routers: " + textoRecorrido + "…", 3);
      }
      var dispActual = buscarDispositivo(estado, actualId);
      var enNube = revisarNube(dispActual, null);
      if (enNube && enNube.cruzo) { continue; }
      if (enNube) { return enNube; }
      if (esRouter(dispActual) && actualId !== origen.id) {
        var rutaActual = rutaElegida(estado, actualId, destinoIp);
        if (rutaActual && rutaActual.directa && rutaActual.interfaz) {
          var interfazRutaActual = buscarInterfaz(dispActual, rutaActual.interfaz);
          if (interfazRutaActual) {
            actualIface = interfazRutaActual;
            actualIp = interfazRutaActual.ip;
          }
        }
      }
      var andOrigen = Red.and(actualIp, actualIface.prefijo);
      var andDestino = Red.and(destinoIp, actualIface.prefijo);
      var redA = andOrigen ? andOrigen.resultado : Red.direccionDeRed(actualIp, actualIface.prefijo);
      var redD = andDestino ? andDestino.resultado : Red.direccionDeRed(destinoIp, actualIface.prefijo);
      var detalleAnd = nom(actualId) + " aplica su máscara a las dos direcciones: su IP " + actualIp + " AND máscara = " + redA +
        "; la IP de destino " + destinoIp + " AND máscara = " + redD + ".\n" +
        "IP de origen:     " + (andOrigen ? andOrigen.binarioIp : "?") + "\n" +
        "Máscara:          " + (andOrigen ? andOrigen.binarioMascara : "?") + "\n" +
        "Resultado:        " + (andOrigen ? andOrigen.binarioResultado : "?");
      var misma = redA !== null && redA === redD;
      agregarPaso("Decidir si el destino está en la misma red (" + nom(actualId) + ")",
        detalleAnd + "\n" + (misma
          ? "Son iguales: el destino está en la misma red y el paquete se entrega directo."
          : (esRouter(dispActual)
            ? "Son distintas: el destino está en otra red, así que " + nom(actualId) + " busca una ruta."
            : "Son distintas: el destino está en otra red, así que el paquete va a la puerta de enlace.")),
        true, 3);

      if (misma) {
        if (esRouter(dispActual)) {
          var filtroEntrega = revisarFiltro(dispActual);
          if (filtroEntrega) { return filtroEntrega; }
        }
        // Paso 5: entrega directa por ARP dentro del segmento.
        var respond = respondedoresArp(estado, actualId, actualIface.id, destinoIp);
        var todosDuenos = configuradosConIp(estado, destinoIp);
        if (respond.length > 1) {
          agregarPaso("Averiguar la dirección MAC del destino (ARP)",
            nom(actualId) + " preguntó quién tiene " + destinoIp + " y respondieron varios equipos.", false, 2);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D07", {
              ip: destinoIp, origen: nom(actualId), otro: nom(respond[1].dispositivo.id)
            }),
            respuestas: []
          };
        }
        if (respond.length === 0) {
          // ¿El dueño existe pero su enlace inalámbrico quedó fuera de alcance?
          // En ese caso el diagnóstico útil es D17, no D13.
          var fueraAlcance = null;
          for (var oi = 0; oi < todosDuenos.length; oi++) {
            var du = todosDuenos[oi];
            if (du.dispositivo.id === actualId && du.interfaz.id === actualIface.id) {
              continue;
            }
            var enlacesDu = enlacesDePuerto(estado, du.dispositivo, du.interfaz);
            for (var oij = 0; oij < enlacesDu.length; oij++) {
              var eDu = enlacesDu[oij];
              if (!eDu || eDu.estado !== "up" || !mediosCompatibles(estado, eDu).ok ||
                  !modosEnlaceOk(estado, eDu)) {
                continue;
              }
              var wlDu = chequeoWireless(estado, eDu);
              if (wlDu.aplica && !wlDu.enAlcance) {
                fueraAlcance = {
                  distancia: wlDu.distancia, umbral: estado.umbralWireless,
                  nombreA: nom(du.dispositivo.id), nombreB: nom(otraPunta(eDu, du.dispositivo.id))
                };
                break;
              }
            }
            if (fueraAlcance) {
              break;
            }
          }
          if (fueraAlcance) {
            agregarPaso("Averiguar la dirección MAC del destino (ARP)",
              "El equipo con la IP " + destinoIp + " está fuera del alcance inalámbrico: no puede responder.", false, 2);
            return {
              exito: false,
              pasos: pasos,
              saltos: saltos,
              diagnostico: diagnosticoDe("D17", fueraAlcance),
              respuestas: []
            };
          }
          var opticoDestino = problemaPonHacia(estado, actualId, actualIface.id, destinoIp);
          if (opticoDestino) {
            agregarPaso("Averiguar la dirección MAC del destino (ARP)",
              nom(actualId) + " preguntó quién tiene " + destinoIp + " y nadie respondió. " + opticoDestino.detalle, false, 2);
            return { exito: false, pasos: pasos, saltos: saltos, diagnostico: diagnosticoDe(opticoDestino.codigo, opticoDestino.ctx), respuestas: [] };
          }
          // D13 sólo cuando el simulador lo sabe: hay un equipo con esa IP y
          // está apagado o con la interfaz deshabilitada. Lo demás es D20.
          var apagado = null;
          for (var ai = 0; ai < todosDuenos.length; ai++) {
            var dAp = todosDuenos[ai];
            if (dAp.dispositivo.id === actualId && dAp.interfaz.id === actualIface.id) {
              continue;
            }
            if (!dAp.dispositivo.encendido || !dAp.interfaz.habilitada) {
              apagado = dAp;
              break;
            }
          }
          if (apagado) {
            agregarPaso("Averiguar la dirección MAC del destino (ARP)",
              nom(actualId) + " preguntó quién tiene " + destinoIp + " y nadie respondió: " + nom(apagado.dispositivo.id) +
              (apagado.dispositivo.encendido
                ? " tiene el puerto " + apagado.interfaz.id + " deshabilitado."
                : " está apagado."), false, 2);
            return {
              exito: false,
              pasos: pasos,
              saltos: saltos,
              diagnostico: diagnosticoDe("D13", { destino: destinoIp, destinoNombre: nom(apagado.dispositivo.id) }),
              respuestas: []
            };
          }
          // Una VLAN que corta el paso (D38–D40) explica el ARP sin respuesta mejor que D20.
          var vlanDestino = problemaVlanHacia(estado, actualId, actualIface.id, destinoIp, false);
          if (vlanDestino) {
            agregarPaso("Averiguar la dirección MAC del destino (ARP)",
              nom(actualId) + " preguntó en su red quién tiene " + destinoIp + " y nadie respondió. " + vlanDestino.detalle, false, 2);
            return { exito: false, pasos: pasos, saltos: saltos, diagnostico: diagnosticoDe(vlanDestino.codigo, vlanDestino.ctx), respuestas: [] };
          }
          agregarPaso("Averiguar la dirección MAC del destino (ARP)",
            nom(actualId) + " preguntó en su red quién tiene " + destinoIp + ", y nadie respondió.", false, 2);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D20", { destino: destinoIp, origen: nom(actualId) }),
            respuestas: []
          };
        }
        var destPar = respond[0];
        agregarArp(estado, actualId, destinoIp, destPar.interfaz.mac, registrar);
        agregarArp(estado, destPar.dispositivo.id, actualIp, actualIface.mac, registrar);
        var conmutadores = aprenderEnConmutadores(estado, actualId, actualIface.id, actualIface.mac, registrar);
        aprenderEnConmutadores(estado, destPar.dispositivo.id, destPar.interfaz.id, destPar.interfaz.mac, registrar);
        var hayAp = false;
        for (var ci = 0; ci < conmutadores.length; ci++) {
          var devToc = buscarDispositivo(estado, conmutadores[ci]);
          if (devToc && devToc.tipo === "ap") {
            hayAp = true;
            break;
          }
        }
        if (!hayAp) {
          hayAp = segmentoUsaAp(estado, actualId, actualIface.id);
        }
        var nombreDestinoFinal = nom(destPar.dispositivo.id);
        var textoTtl = "";
        if (esRouter(dispActual) && actualId !== origen.id && !reenvioPropio) {
          textoTtl = " El TTL baja de " + ttl + " a " + (ttl - 1) + ": cada router descuenta uno.";
          ttl -= 1;
        }
        if (destPar.dispositivo.id !== actualId) {
          anotarTrama(actualId, actualIface, destPar.dispositivo.id, destPar.interfaz, ttl);
        }
        var hubsCruzados = tramoL2(estado, actualId, actualIface.id, destPar.dispositivo.id, destPar.interfaz.id).atraviesa
          .filter(function (id) { return esHub(buscarDispositivo(estado, id)); });
        var bridgesCruzados = tramoL2(estado, actualId, actualIface.id, destPar.dispositivo.id, destPar.interfaz.id).atraviesa
          .filter(function (id) { return tieneBridge(buscarDispositivo(estado, id)); });
        var textoBridge = bridgesCruzados.length
          ? "el bridge de " + bridgesCruzados.map(nom).join(" y el de ") + " reenvía la trama por el puerto donde está " + nombreDestinoFinal +
            ", como un switch: no la enruta ni le baja el TTL, porque los dos equipos están en la misma red."
          : esInterfazBridge(actualIface)
          ? "el bridge de " + nom(actualId) + " manda la trama por el puerto donde está " + nombreDestinoFinal + ", como un switch."
          : esInterfazBridge(destPar.interfaz)
          ? "la trama entra a " + nombreDestinoFinal + " por su bridge, cuyos puertos conmutan como un switch."
          : null;
        var textoSwitch = nom(actualId) + " averigua la MAC de " + destinoIp + " (ARP) y " + (textoBridge
          ? textoBridge
          : (conmutadores.length > 0 || hayAp)
          ? (hubsCruzados.length
            ? "el hub " + hubsCruzados.map(nom).join(" y el hub ") + " repite la trama por todos sus puertos: la reciben todos los equipos " +
              "conectados y sólo " + nombreDestinoFinal + " la acepta, porque la MAC de destino es la suya."
            : hayAp
            ? "el punto de acceso le hace llegar la trama a " + nombreDestinoFinal + ": se guía por direcciones MAC, no por IP."
            : "el switch reenvía la trama por el puerto donde está " + nombreDestinoFinal + ": un switch se guía por direcciones MAC, no por IP.")
          : "el paquete llega directo a " + nombreDestinoFinal + " por el cable.");
        var textoVlan = destPar.dispositivo.id !== actualId
          ? textoEtiquetasEntre(estado, actualId, actualIface.id, destPar.dispositivo.id, destPar.interfaz.id) : "";
        agregarPaso("Entregar el paquete al destino", textoSwitch + (textoVlan ? " " + textoVlan : "") + textoTtl, true, 2);
        var enlaceFinal = enlaceHacia(estado, buscarDispositivo(estado, actualId), actualIface, destPar.dispositivo.id, destPar.interfaz.id);
        if (enlaceFinal) {
          msTotal += (enlaceFinal.retardoMs || 0) + 1;
        } else {
          msTotal += 1;
        }
        if (destPar.dispositivo.id !== actualId || destPar.interfaz.id !== actualIface.id) {
          saltos.push({ dispositivo: destPar.dispositivo.id, interfaz: destPar.interfaz.id });
        }

        // La respuesta llegó a la IP pública de un router con NAT: la
        // traduce de vuelta a la IP privada y sigue desde ahí.
        if (natInverso && destPar.dispositivo.id === natInverso.router && destinoIp === natInverso.ipPublica) {
          agregarPaso("Deshacer la traducción (NAT)",
            "La respuesta llega a " + destinoIp + ": " + nombreDestinoFinal + " recuerda la traducción, la cambia por " +
            natInverso.ipPrivada + " y la reenvía.", true, 3);
          destinoIp = natInverso.ipPrivada;
          natInverso = null;
          actualId = destPar.dispositivo.id;
          actualIface = destPar.interfaz;
          actualIp = destPar.interfaz.ip;
          reenvioPropio = false;
          continue;
        }

        // Redirección de puertos: el segmento llegó a la IP pública del router
        // con un protocolo y un puerto redirigidos; sigue hacia adentro con
        // otra IP y otro puerto de destino.
        // Lo que genera el propio router no se redirige: la regla es para lo que entra.
        var reglaRedir = !redireccion && destPar.dispositivo.id !== origen.id ? redireccionDe(destPar.dispositivo, destPar.interfaz, destinoIp, paquete) : null;
        if (reglaRedir) {
          var destinoInterno = reglaRedir.ipInterna + ":" + Number(reglaRedir.puertoInterno);
          agregarPaso("Redirigir el puerto (NAT de destino)",
            nombreDestinoFinal + " tiene una redirección: lo que llega a " + destinoIp + " por " + paquete.protocolo.toUpperCase() + " " +
            paquete.puertoDestino + " va a " + destinoInterno + ". Cambia la IP y el puerto de destino y lo reenvía hacia adentro; " +
            "a la respuesta le va a devolver el origen público.", true, 3);
          redireccion = {
            router: destPar.dispositivo.id, ipPublica: destinoIp, puertoPublico: Number(paquete.puertoDestino),
            ipInterna: reglaRedir.ipInterna, puertoInterno: Number(reglaRedir.puertoInterno)
          };
          destinoIp = reglaRedir.ipInterna;
          var redirigido = {};
          for (var kp in paquete) { redirigido[kp] = paquete[kp]; }
          redirigido.puertoDestino = Number(reglaRedir.puertoInterno);
          paquete = redirigido;
          actualId = destPar.dispositivo.id;
          actualIface = destPar.interfaz;
          actualIp = destPar.interfaz.ip;
          reenvioPropio = false;
          continue;
        }

        // Paso 11: la vuelta. Sin camino de retorno, el ping falla aunque la
        // ida haya sido perfecta: ese es el D12.
        var tramasVuelta = null;
        if (profundidad < 1) {
          agregarPaso("Comprobar que la respuesta pueda volver",
            nombreDestinoFinal + " le responde a " + ipOrigen + ": la respuesta hace el camino inverso.", true, 3);
          var firewallsConEstado = [];
          var vuelta = ejecutarPing(estado, destPar.dispositivo.id, actualIp === destinoIp && actualId === origen.id ? ipOrigen : ipOrigen, {
            registrar: false,
            profundidad: profundidad + 1,
            respuestaDe: conexionIda,
            porEstado: firewallsConEstado,
            natInverso: traduccion,
            dnatInverso: redireccion,
            paquete: invertirPaquete(paquete)
          });
          var tramasVuelta = tramasDeVuelta(vuelta);
          Array.prototype.push.apply(tramas, tramasVuelta);
          if (vuelta.exito) { explicarVueltaPon(tramasVuelta); }
          if (vuelta.exito && firewallsConEstado.length) {
            agregarPaso("Dejar volver la respuesta por el firewall",
              firewallsConEstado.join(" y ") + (firewallsConEstado.length > 1 ? " son firewalls y recuerdan" : " es un firewall y recuerda") +
              " la conversación: la respuesta pasa sin revisar las reglas, porque responde a un paquete que ya dejó pasar.", true, 3);
          }
          // Si el destino es el mismo equipo que el origen (ping a sí mismo),
          // la vuelta siempre existe.
          var esAPropiaIp = false;
          var propias = configuradosConIp(estado, ipOrigen);
          for (var pi = 0; pi < propias.length; pi++) {
            if (propias[pi].dispositivo.id === destPar.dispositivo.id) {
              esAPropiaIp = true;
              break;
            }
          }
          if (!esAPropiaIp && !vuelta.exito) {
            return {
              exito: false,
              pasos: pasos.concat(vuelta.pasos.map(function (p) {
                return {
                  n: pasos.length + p.n,
                  titulo: "Respuesta: " + p.titulo,
                  detalle: p.detalle,
                  ok: p.ok,
                  capa: p.capa
                };
              })),
              saltos: saltos,
              diagnostico: diagnosticoVuelta(vuelta, destPar.dispositivo.nombre || destPar.dispositivo.id),
              respuestas: []
            };
          }
        }
        respuestas.push({ ttl: ttlDeRespuesta(tramasVuelta || [], saltos), ms: Math.max(1, Math.round(msTotal)) });
        return { exito: true, pasos: pasos, saltos: saltos, diagnostico: null, respuestas: respuestas, respondio: destPar.dispositivo.id, redireccion: redireccion };
      }

      // Distinta red: pasos 6 a 9. Un router consulta su propia tabla de
      // rutas (que incluye su campo gateway como último recurso); un host le
      // pasa el paquete a su puerta de enlace.
      var router;
      if (esRouter(dispActual)) {
        router = dispActual;
      } else {
        var gw = dispActual.gateway;
        if (!gw || !Red.esIpValida(gw)) {
          agregarPaso("Buscar la puerta de enlace",
            nom(actualId) + " no tiene puerta de enlace para salir de su red.", false, 3);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D08", {
              origen: nom(actualId), destino: destinoIp, red: redA + "/" + actualIface.prefijo, redDestino: redD
            }),
            respuestas: []
          };
        }
        agregarPaso("Buscar la puerta de enlace",
          nom(actualId) + " usa la puerta de enlace " + gw + " para salir de su red (" + redA + ").", true, 3);

        // Paso 7: el gateway tiene que pertenecer a la red del que envía.
        var redGw = Red.direccionDeRed(gw, actualIface.prefijo);
        var andGw = Red.and(gw, actualIface.prefijo);
        var detalleGw = "La puerta de enlace " + gw + " AND la máscara de " + nom(actualId) + " = " + redGw + ".\n" +
          (andGw ? "Puerta de enlace: " + andGw.binarioIp + "\nMáscara:          " +
            andGw.binarioMascara + "\nResultado:        " + andGw.binarioResultado + "\n" : "") +
          (redGw === redA
            ? "Es la misma red de " + nom(actualId) + " (" + redA + "): la puede alcanzar."
            : "Es distinta de la red de " + nom(actualId) + " (" + redA + "): está fuera de su red.");
        if (redGw !== redA) {
          agregarPaso("Comprobar que la puerta de enlace esté en la red del equipo", detalleGw, false, 3);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D09", {
              gateway: gw, red: redA, prefijo: actualIface.prefijo,
              equipo: dispActual.nombre || dispActual.id
            }),
            respuestas: []
          };
        }
        agregarPaso("Comprobar que la puerta de enlace esté en la red del equipo", detalleGw, true, 3);

        // Paso 8: ARP al gateway.
        var respGw = respondedoresArp(estado, actualId, actualIface.id, gw);
        if (respGw.length > 1) {
          agregarPaso("Averiguar la dirección MAC de la puerta de enlace (ARP)",
            nom(actualId) + " preguntó quién tiene " + gw + " y respondieron varios equipos.", false, 2);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D07", { ip: gw, origen: nom(respGw[0].dispositivo.id), otro: nom(respGw[1].dispositivo.id) }),
            respuestas: []
          };
        }
        if (respGw.length === 0) {
          var opticoGw = problemaPonHacia(estado, actualId, actualIface.id, gw);
          if (opticoGw) {
            agregarPaso("Averiguar la dirección MAC de la puerta de enlace (ARP)",
              nom(actualId) + " preguntó en su red quién tiene " + gw + ", y nadie respondió. " + opticoGw.detalle, false, 2);
            return { exito: false, pasos: pasos, saltos: saltos, diagnostico: diagnosticoDe(opticoGw.codigo, opticoGw.ctx), respuestas: [] };
          }
          var gwApagado = duenoApagado(estado, actualId, actualIface.id, gw);
          var vlanGw = gwApagado ? null : problemaVlanHacia(estado, actualId, actualIface.id, gw, true);
          if (vlanGw) {
            agregarPaso("Averiguar la dirección MAC de la puerta de enlace (ARP)",
              nom(actualId) + " preguntó en su red quién tiene " + gw + ", y nadie respondió. " + vlanGw.detalle, false, 2);
            return { exito: false, pasos: pasos, saltos: saltos, diagnostico: diagnosticoDe(vlanGw.codigo, vlanGw.ctx), respuestas: [] };
          }
          agregarPaso("Averiguar la dirección MAC de la puerta de enlace (ARP)",
            nom(actualId) + " preguntó en su red quién tiene " + gw + ", y nadie respondió" +
            (gwApagado ? ": " + porqueNoResponde(gwApagado) : "."), false, 2);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D10", { gateway: gw, origen: nom(actualId), apagado: gwApagado }),
            respuestas: []
          };
        }
        agregarArp(estado, actualId, gw, respGw[0].interfaz.mac, registrar);
        aprenderDelArp(estado, actualId, actualIface, respGw[0], registrar);
        var textoVlanGw = textoEtiquetasEntre(estado, actualId, actualIface.id, respGw[0].dispositivo.id, respGw[0].interfaz.id);
        agregarPaso("Averiguar la dirección MAC de la puerta de enlace (ARP)",
          nom(actualId) + " pregunta en su red quién tiene " + gw + ", y " + nom(respGw[0].dispositivo.id) +
          " responde con su dirección MAC." + (textoVlanGw ? " " + textoVlanGw : ""), true, 2);
        anotarTrama(actualId, actualIface, respGw[0].dispositivo.id, respGw[0].interfaz, ttl);
        var enlaceUsado = enlaceHacia(estado, buscarDispositivo(estado, actualId), actualIface, respGw[0].dispositivo.id, respGw[0].interfaz.id);
        if (enlaceUsado) {
          msTotal += (enlaceUsado.retardoMs || 0) + 1;
        } else {
          msTotal += 1;
        }

        // El gateway tiene que ser un router (o al menos el equipo que responde).
        router = respGw[0].dispositivo;
        var gatewayNube = revisarNube(router, respGw[0].interfaz.id);
        if (gatewayNube && gatewayNube.cruzo) { continue; }
        if (gatewayNube) { return gatewayNube; }
        if (!esRouter(router)) {
          agregarPaso("Entregar el paquete a la puerta de enlace",
            "Quien responde por " + gw + " es " + nom(router.id) + ", que no es un router: no sabe reenviar paquetes a otra red.", false, 3);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D11", { router: nom(router.id), destino: destinoIp, noRouter: true }),
            respuestas: []
          };
        }
      }

      // Paso 9: ruta más específica en el router.
      var ruta = rutaElegida(estado, router.id, destinoIp);
      if (!ruta) {
        agregarPaso("Buscar ruta en " + nom(router.id),
          "Ninguna ruta de " + nom(router.id) + " cubre a " + destinoIp + ", y no tiene ruta por defecto.", false, 3);
        return {
          exito: false,
          pasos: pasos,
          saltos: saltos,
          diagnostico: diagnosticoDe("D11", { router: nom(router.id), destino: destinoIp }),
          respuestas: []
        };
      }
      var textoRuta = ruta.directa
        ? "El destino está en una red conectada directamente a " + nom(router.id) + " (" + ruta.destino + "/" + ruta.prefijo +
          ", puerto " + ruta.interfaz + ")."
        : (ruta.prefijo === 0
          ? "No hay una ruta específica: " + nom(router.id) + " usa la ruta por defecto, por " + (ruta.siguienteSalto || "su interfaz") + "."
          : nom(router.id) + " elige la ruta hacia " + ruta.destino + "/" + ruta.prefijo + " por " + (ruta.siguienteSalto || "su interfaz") +
            ": es la más específica que coincide con el destino (prefijo más largo).");
      var entroPor = buscarInterfaz(router, llegoPor[router.id]);
      if (esSubinterfaz(entroPor)) {
        textoRuta = "El paquete entró por la subinterfaz " + entroPor.id + " (VLAN " + entroPor.vlan + "). " + textoRuta;
      }
      agregarPaso("Buscar ruta en " + nom(router.id), textoRuta, true, 3);
      var filtroRuta = revisarFiltro(router);
      if (filtroRuta) { return filtroRuta; }

      // Paso 10: avanzar al siguiente salto.
      var egreso = null;
      if (ruta.directa && ruta.interfaz) {
        egreso = buscarInterfaz(router, ruta.interfaz);
      } else if (ruta.siguienteSalto) {
        for (var ei = 0; ei < router.interfaces.length; ei++) {
          var eCand = router.interfaces[ei];
          if (!eCand.habilitada || !eCand.ip || !prefijoValido(eCand.prefijo)) {
            continue;
          }
          if (Red.mismaRed(eCand.ip, ruta.siguienteSalto, eCand.prefijo)) {
            egreso = eCand;
            break;
          }
        }
        if (!egreso) {
          agregarPaso("Reenviar el paquete",
            "La ruta manda los paquetes a " + ruta.siguienteSalto + ", pero esa dirección no está en ninguna red conectada a " +
            nom(router.id) + ".", false, 3);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D22", {
              router: router.nombre || router.id,
              red: ruta.destino + "/" + ruta.prefijo,
              siguienteSalto: ruta.siguienteSalto
            }),
            respuestas: []
          };
        }
      } else {
        egreso = elegirInterfazOrigen(estado, router, destinoIp);
      }
      if (!router.encendido || !egreso || !egreso.habilitada) {
        agregarPaso("Reenviar el paquete",
          nom(router.id) + " está apagado o su puerto de salida está deshabilitado.", false, 1);
        return {
          exito: false,
          pasos: pasos,
          saltos: saltos,
          diagnostico: diagnosticoDe("D01", { origen: nom(router.id), interfaz: egreso ? egreso.id : "?" }),
          respuestas: []
        };
      }
      // La salida también puede ser un puerto ap con varios enlaces: alcanza
      // con que uno deje pasar la trama.
      var enlacesEgreso = enlacesDePuerto(estado, router, egreso);
      var egresoUsable = null;
      var problemaEgreso = null;
      for (var loi = 0; loi < enlacesEgreso.length; loi++) {
        var candEg = enlacesEgreso[loi];
        var compatEg = mediosCompatibles(estado, candEg);
        if (!compatEg.ok) {
          if (!problemaEgreso) {
            problemaEgreso = {
              codigo: "D03",
              ctx: {
                cable: mayuscula(cableEntre(estado, candEg)), tipoCable: " es " + palabraMedio(candEg.tipo),
                medioA: palabraMedio(compatEg.medioA), medioB: palabraMedio(compatEg.medioB)
              },
              detalle: mayuscula(cableEntre(estado, candEg)) + " es " + palabraMedio(candEg.tipo) + " y une un puerto " +
                palabraMedio(compatEg.medioA) + " con uno " + palabraMedio(compatEg.medioB) + "."
            };
          }
          continue;
        }
        var opticoEg = candEg.estado === "up" ? problemaPon(estado, candEg) : null;
        if (opticoEg) {
          if (!problemaEgreso) { problemaEgreso = opticoEg; }
          continue;
        }
        if (candEg.tipo === "wireless" && !modosEnlaceOk(estado, candEg)) {
          if (!problemaEgreso) {
            var modosEg = modoEnlaceDe(estado, candEg, router.id, egreso.id);
            var otroEg = buscarDispositivo(estado, modosEg.otroDispositivo);
            problemaEgreso = {
              codigo: "D18",
              ctx: {
                enlace: candEg.id,
                modoA: modosEg.mio, modoB: modosEg.ajeno,
                nombreA: router.nombre || router.id,
                nombreB: (otroEg && (otroEg.nombre || otroEg.id)) || modosEg.otroDispositivo
              },
              detalle: mayuscula(cableEntre(estado, candEg)) + " une modos de radio que no combinan (" +
                modosEg.mio + " con " + modosEg.ajeno + ")."
            };
          }
          continue;
        }
        var wlEgreso = chequeoWireless(estado, candEg);
        if (wlEgreso.aplica && !wlEgreso.enAlcance) {
          if (!problemaEgreso) {
            problemaEgreso = {
              codigo: "D17",
              ctx: {
                distancia: wlEgreso.distancia, umbral: estado.umbralWireless,
                nombreA: nom(router.id), nombreB: nom(otraPunta(candEg, router.id))
              },
              detalle: nom(router.id) + " está a " + wlEgreso.distancia + " m de " + nom(otraPunta(candEg, router.id)) +
                " y el alcance máximo es de " + estado.umbralWireless + " m."
            };
          }
          continue;
        }
        if (candEg.estado !== "up") {
          if (!problemaEgreso) {
            problemaEgreso = {
              codigo: "D02",
              ctx: { origen: nom(router.id), interfaz: egreso.id },
              detalle: mayuscula(cableEntre(estado, candEg)) + " está marcado como caído."
            };
          }
          continue;
        }
        egresoUsable = candEg;
        break;
      }
      if (!egresoUsable) {
        var pe = problemaEgreso || {
          codigo: "D02",
          ctx: { origen: nom(router.id), interfaz: egreso.id },
          detalle: esInterfazBridge(egreso)
            ? "Ningún puerto del bridge de " + nom(router.id) + " tiene un cable activo."
            : "El puerto " + egreso.id + " de " + nom(router.id) + " no tiene un cable activo."
        };
        agregarPaso("Reenviar el paquete", pe.detalle, false, 1);
        return {
          exito: false,
          pasos: pasos,
          saltos: saltos,
          diagnostico: diagnosticoDe(pe.codigo, pe.ctx),
          respuestas: []
        };
      }
      var siguienteDispositivo = router;
      var siguienteInterfaz = egreso;
      var siguienteIp = egreso.ip;
      if (!ruta.directa && ruta.siguienteSalto) {
        var vecinos = respondedoresArp(estado, router.id, egreso.id, ruta.siguienteSalto)
          .filter(function (vecino) { return vecino.dispositivo.id !== router.id; });
        if (vecinos.length !== 1 || !esRouter(vecinos[0].dispositivo)) {
          var opticoSalto = vecinos.length ? null : problemaPonHacia(estado, router.id, egreso.id, ruta.siguienteSalto);
          if (opticoSalto) {
            agregarPaso("Averiguar la dirección MAC del siguiente router (ARP)",
              nom(router.id) + " pregunta quién tiene " + ruta.siguienteSalto + " y nadie responde. " + opticoSalto.detalle, false, 2);
            return { exito: false, pasos: pasos, saltos: saltos, diagnostico: diagnosticoDe(opticoSalto.codigo, opticoSalto.ctx), respuestas: [] };
          }
          var saltoApagado = vecinos.length ? null : duenoApagado(estado, router.id, egreso.id, ruta.siguienteSalto);
          agregarPaso("Averiguar la dirección MAC del siguiente router (ARP)",
            nom(router.id) + " pregunta quién tiene " + ruta.siguienteSalto + ", y " +
            (saltoApagado ? "nadie responde: " + porqueNoResponde(saltoApagado) : "ningún router responde."), false, 2);
          return {
            exito: false,
            pasos: pasos,
            saltos: saltos,
            diagnostico: diagnosticoDe("D22", {
              router: router.nombre || router.id,
              red: ruta.destino + "/" + ruta.prefijo,
              siguienteSalto: ruta.siguienteSalto,
              motivo: "sin-respuesta",
              apagado: saltoApagado
            }),
            respuestas: []
          };
        }
        siguienteDispositivo = vecinos[0].dispositivo;
        siguienteInterfaz = vecinos[0].interfaz;
        siguienteIp = vecinos[0].interfaz.ip;
        agregarArp(estado, router.id, ruta.siguienteSalto, vecinos[0].interfaz.mac, registrar);
        agregarArp(estado, vecinos[0].dispositivo.id, egreso.ip, egreso.mac, registrar);
        aprenderDelArp(estado, router.id, egreso, vecinos[0], registrar);
      }
      // La respuesta de un servidor publicado: el router que redirigió el
      // pedido le devuelve el origen público (IP y puerto), haga o no NAT.
      if (dnatInverso && router.id === dnatInverso.router && ipOrigen === dnatInverso.ipInterna &&
          Number(paquete.puertoOrigen) === dnatInverso.puertoInterno) {
        agregarPaso("Deshacer la redirección (NAT de destino)",
          nom(router.id) + " recuerda la redirección: cambia el origen " + dnatInverso.ipInterna + ":" + dnatInverso.puertoInterno +
          " por " + dnatInverso.ipPublica + ":" + dnatInverso.puertoPublico + ", que es a donde mandó el pedido el cliente.", true, 3);
        ipOrigen = dnatInverso.ipPublica;
        var devuelto = {};
        for (var kd in paquete) { devuelto[kd] = paquete[kd]; }
        devuelto.puertoOrigen = dnatInverso.puertoPublico;
        paquete = devuelto;
        dnatInverso = null;
      }
      // NAT de salida: con el filtrado ya hecho (las reglas ven la IP
      // privada), el router cambia el origen privado por la IP del puerto.
      if (egreso.nat && egreso.ip && Red.esIpValida(egreso.ip) && Red.clasificar(ipOrigen) !== "publica" && ipOrigen !== egreso.ip) {
        agregarPaso("Traducir la dirección de origen (NAT)",
          nom(router.id) + " cambia la IP de origen " + ipOrigen + " por la de su puerto " + egreso.id + ", " + egreso.ip +
          ", y anota la traducción para reconocer la respuesta.", true, 3);
        traduccion = { router: router.id, ipPublica: egreso.ip, ipPrivada: ipOrigen };
        ipOrigen = egreso.ip;
      }
      ultimoRouter = { id: router.id, puerto: egreso.id };
      recorrido.push(router.nombre || router.id);
      saltos.push({ dispositivo: router.id, interfaz: egreso.id });
      if (siguienteDispositivo.id !== router.id) {
        saltos.push({ dispositivo: siguienteDispositivo.id, interfaz: siguienteInterfaz.id });
      }
      var textoVlanSalida = esSubinterfaz(egreso) ? " (subinterfaz de la VLAN " + egreso.vlan + ")" : "";
      var textoVlanTramo = siguienteDispositivo.id !== router.id
        ? textoEtiquetasEntre(estado, router.id, egreso.id, siguienteDispositivo.id, siguienteInterfaz.id) : "";
      agregarPaso("Reenviar el paquete",
        nom(router.id) + " lo envía por " + egreso.id + textoVlanSalida +
        (siguienteDispositivo.id !== router.id ? " hacia " + nom(siguienteDispositivo.id) : " a la red del destino") +
        ". El TTL baja de " + ttl + " a " + (ttl - 1) + ": cada router descuenta uno." + (textoVlanTramo ? " " + textoVlanTramo : ""), true, 3);
      ttl -= 1;
      reenvioPropio = siguienteDispositivo.id === router.id;
      if (!reenvioPropio) {
        anotarTrama(router.id, egreso, siguienteDispositivo.id, siguienteInterfaz, ttl);
      }
      actualId = siguienteDispositivo.id;
      actualIface = siguienteInterfaz;
      actualIp = siguienteIp;
    }
  }

  /* ---------------- Nombres: una resolución DNS mínima ----------------
   * Si el destino es un nombre, el equipo consulta a su servidor DNS (la
   * consulta es un viaje de ida y vuelta hasta esa IP) y, si el nombre
   * existe, hace el ping a la IP que resultó. */

  /* ---------------- DNS: jerarquía pública, servidores y caché ----------------
   * La nube trae la jerarquía armada: la raíz, los servidores de cada TLD y
   * los autoritativos de algunas zonas. Las IP de la raíz, de .com y de
   * ns1.google.com son las reales; las demás, ilustrativas. */
  var TIPOS_REGISTRO = ["A", "CNAME", "MX", "NS", "PTR"];
  var TTL_DNS = 300;
  var JERARQUIA = {
    raiz: { nombre: "a.root-servers.net", ip: "198.41.0.4" },
    tld: {
      com: { nombre: "a.gtld-servers.net", ip: "192.5.6.30" },
      net: { nombre: "a.gtld-servers.net", ip: "192.5.6.30" },
      org: { nombre: "a0.org.afilias-nst.info", ip: "199.19.56.1" },
      ar: { nombre: "a.dns.ar", ip: "200.108.145.50" },
      google: { nombre: "ns-tld1.charlestonroadregistry.com", ip: "216.239.32.105" },
      one: { nombre: "a.nic.one", ip: "37.209.192.12" }
    },
    zonas: {
      "google.com": { ns: "ns1.google.com", ip: "216.239.32.10", registros: [
        { nombre: "google.com", tipo: "A", valor: "142.250.79.46" },
        { nombre: "www.google.com", tipo: "CNAME", valor: "google.com" },
        { nombre: "google.com", tipo: "MX", valor: "smtp.google.com", prioridad: 10 },
        { nombre: "smtp.google.com", tipo: "A", valor: "142.250.0.27" },
        { nombre: "google.com", tipo: "NS", valor: "ns1.google.com" }
      ] },
      "dns.google": { ns: "ns1.zdns.google", ip: "216.239.32.114", registros: [
        { nombre: "dns.google", tipo: "A", valor: "8.8.8.8" },
        { nombre: "dns.google", tipo: "NS", valor: "ns1.zdns.google" }
      ] },
      "one.one": { ns: "ns1.cloudflare.com", ip: "173.245.58.51", registros: [
        { nombre: "one.one.one.one", tipo: "A", valor: "1.1.1.1" },
        { nombre: "one.one", tipo: "NS", valor: "ns1.cloudflare.com" }
      ] },
      "wikipedia.org": { ns: "ns0.wikimedia.org", ip: "208.80.154.238", registros: [
        { nombre: "wikipedia.org", tipo: "A", valor: "208.80.154.224" },
        { nombre: "www.wikipedia.org", tipo: "CNAME", valor: "wikipedia.org" },
        { nombre: "wikipedia.org", tipo: "NS", valor: "ns0.wikimedia.org" }
      ] }
    }
  };
  var RESOLVERS_PUBLICOS = { "8.8.8.8": "Google Public DNS", "1.1.1.1": "Cloudflare" };

  /* ---------------- DNS real: datos que entrega la interfaz ----------------
   * El Motor no hace peticiones de red. La interfaz, si el alumno lo pidió, consulta un resolvedor
   * público por DNS sobre HTTPS y le entrega acá la respuesta. Se valida de nuevo, porque viene de
   * afuera, y se usa como la respuesta de un servidor público. */
  var TIPOS_DNS_REAL = ["A", "CNAME", "MX", "NS"];
  var MAX_REGISTROS_REAL = 20;
  var RESOLVEDOR_REAL = { nombre: "Cloudflare", ip: "1.1.1.1" };

  // Un nombre de dominio con al menos dos partes y un TLD de letras (o punycode); sin punto final.
  function nombreDnsValido(nombre) {
    if (typeof nombre !== "string") { return false; }
    var t = nombre.toLowerCase();
    if (t.length < 3 || t.length > 253) { return false; }
    var partes = t.split(".");
    if (partes.length < 2) { return false; }
    for (var i = 0; i < partes.length; i++) {
      if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(partes[i])) { return false; }
    }
    return /^[a-z]{2,24}$/.test(partes[partes.length - 1]) || /^xn--[a-z0-9-]{1,59}$/.test(partes[partes.length - 1]);
  }

  // Terminaciones reservadas o de redes privadas: ningún servidor de internet las conoce.
  var SUFIJOS_RESERVADOS = ["local", "lan", "internal", "home", "localdomain", "localhost", "test", "example", "invalid", "arpa"];

  // ¿Puede ser un nombre de la internet real? De esos, la simulación no sabe si existen o no.
  function nombrePublicoPosible(nombre) {
    return nombreDnsValido(nombre) && SUFIJOS_RESERVADOS.indexOf(nombre.toLowerCase().split(".").pop()) < 0;
  }

  // El servidor DNS de la red cuya zona contiene ese nombre, o null.
  function servidorDeZona(estado, nombre) {
    var mejor = null;
    Object.keys(estado.porDispositivo).forEach(function (id) {
      var d = estado.porDispositivo[id];
      var dns = d.tipo === "servidor" && d.servicios && d.servicios.dns;
      var zona = dns ? sinPuntoFinal(String(dns.zona || "").trim()) : "";
      if (zona && dentroDeZona(nombre, zona) && (!mejor || zona.length > mejor.zona.length)) {
        mejor = { zona: zona, servidor: d.nombre || d.id };
      }
    });
    return mejor;
  }

  function sinPuntoFinal(texto) {
    return typeof texto === "string" ? texto.toLowerCase().replace(/\.$/, "") : "";
  }

  function registroRealValido(r) {
    if (!r || typeof r !== "object") { return null; }
    var tipo = typeof r.tipo === "string" ? r.tipo.toUpperCase() : "";
    if (TIPOS_DNS_REAL.indexOf(tipo) < 0) { return null; }
    var nombre = sinPuntoFinal(r.nombre);
    if (!nombreDnsValido(nombre)) { return null; }
    var valor = sinPuntoFinal(r.valor);
    var ttl = Number(r.ttl);
    var salida = { nombre: nombre, tipo: tipo, valor: valor, ttl: isFinite(ttl) ? Math.max(0, Math.min(TTL_DNS, Math.round(ttl))) : TTL_DNS };
    if (tipo === "A") {
      if (!Red.esIpValida(valor) || Red.clasificar(valor) !== "publica") { return null; }
    } else if (!nombreDnsValido(valor)) {
      return null;
    }
    if (tipo === "MX") {
      var prio = Number(r.prioridad);
      if (!isFinite(prio) || prio < 0 || prio > 65535) { return null; }
      salida.prioridad = Math.round(prio);
    }
    return salida;
  }

  // resultado: { rcode: 0 (existe) | 3 (no existe), registros: [{ nombre, tipo, valor, ttl, prioridad? }] }.
  function cargarDnsReal(estado, nombre, tipo, resultado) {
    var n = sinPuntoFinal(nombre);
    var t = typeof tipo === "string" ? tipo.toUpperCase() : "";
    if (!estado || !nombreDnsValido(n)) { return { ok: false, error: "nombre" }; }
    if (TIPOS_DNS_REAL.indexOf(t) < 0) { return { ok: false, error: "tipo" }; }
    if (!resultado || typeof resultado !== "object" || (resultado.rcode !== 0 && resultado.rcode !== 3)) {
      return { ok: false, error: "respuesta" };
    }
    estado.dnsReal = estado.dnsReal || {};
    if (resultado.rcode === 3) {
      estado.dnsReal[n + "|" + t] = { rcode: 3, registros: [] };
      return { ok: true, registros: [], descartados: 0 };
    }
    var lista = Array.isArray(resultado.registros) ? resultado.registros : [];
    // El nombre existe pero no tiene registros de ese tipo (NODATA): no es lo mismo que «no existe».
    if (!lista.length) {
      estado.dnsReal[n + "|" + t] = { rcode: 0, registros: [], vacio: true };
      return { ok: true, registros: [], descartados: 0, vacio: true };
    }
    var validos = [];
    lista.slice(0, MAX_REGISTROS_REAL).forEach(function (r) {
      var v = registroRealValido(r);
      if (v) { validos.push(v); }
    });
    // Sólo lo que responde a lo preguntado: el nombre y, de ahí, su cadena de CNAME. Un registro
    // de otro nombre no es la respuesta (y no puede hacer pasar a una IP por un servidor web).
    var cadena = {}; cadena[n] = true;
    for (var vuelta = 0; vuelta < MAX_REGISTROS_REAL; vuelta++) {
      var creció = false;
      validos.forEach(function (v) {
        if (v.tipo === "CNAME" && cadena[v.nombre] && !cadena[v.valor]) { cadena[v.valor] = true; creció = true; }
      });
      if (!creció) { break; }
    }
    validos = validos.filter(function (v) { return cadena[v.nombre]; });
    if (!validos.length) { return { ok: false, error: "sin registros válidos" }; }
    estado.dnsReal[n + "|" + t] = { rcode: 0, registros: validos };
    // Las IP que salieron de una respuesta real atienden web, como las de google.com.
    estado.serviciosReales = estado.serviciosReales || {};
    validos.forEach(function (v) { if (v.tipo === "A") { estado.serviciosReales[v.valor] = [["tcp", 80], ["tcp", 443]]; } });
    return { ok: true, registros: validos, descartados: lista.length - validos.length };
  }

  function dnsRealDe(estado, nombre, tipo) {
    return (estado && estado.dnsReal && estado.dnsReal[nombre + "|" + tipo]) || null;
  }

  function dentroDeZona(nombre, zona) {
    return nombre === zona || nombre.slice(-(zona.length + 1)) === "." + zona;
  }

  // La IP al revés, con .in-addr.arpa: 10.45.7.122 → 122.7.45.10.in-addr.arpa.
  function nombreInverso(ip) {
    return ip.split(".").reverse().join(".") + ".in-addr.arpa";
  }

  function esArpaInverso(nombre) {
    return /\.in-addr\.arpa$/.test(nombre);
  }

  // Lo inverso de nombreInverso: 122.7.45.10.in-addr.arpa → 10.45.7.122.
  function ipDeArpa(nombre) {
    return nombre.replace(/\.in-addr\.arpa$/, "").split(".").reverse().join(".");
  }

  // Los registros que contestan nombre/tipo, siguiendo los CNAME dentro de
  // la misma lista. Devuelve null si el nombre no tiene ningún registro.
  function buscarRegistros(registros, nombre, tipo) {
    var cadena = [];
    var actual = nombre;
    for (var vueltas = 0; vueltas < 5; vueltas++) {
      var delNombre = registros.filter(function (x) { return x.nombre === actual; });
      if (!delNombre.length) { return cadena.length ? { registros: cadena, pendiente: actual } : null; }
      var directos = delNombre.filter(function (x) { return x.tipo === tipo; });
      if (directos.length) { return { registros: cadena.concat(directos), pendiente: null }; }
      var alias = delNombre.filter(function (x) { return x.tipo === "CNAME"; })[0];
      if (!alias) { return { registros: cadena, pendiente: null }; }
      cadena.push(alias);
      actual = alias.valor;
    }
    return { registros: cadena, pendiente: null };
  }

  function textoRegistro(x) {
    return x.nombre + " " + x.tipo + " " + (x.prioridad !== undefined && x.prioridad !== null ? x.prioridad + " " : "") + x.valor;
  }

  function zonaPublicaDe(nombre) {
    var mejor = null;
    Object.keys(JERARQUIA.zonas).forEach(function (z) {
      if (dentroDeZona(nombre, z) && (!mejor || z.length > mejor.length)) { mejor = z; }
    });
    return mejor;
  }

  // Consultas iterativas por la jerarquía, desde quien resuelve. agregar
  // suma un paso de capa 7; devuelve { registros } o { fallo: {ctx} }.
  function iterarJerarquia(nombre, tipo, quien, agregar, profundidad, estado) {
    var etiquetas = nombre.split(".");
    var tld = etiquetas[etiquetas.length - 1];
    var datosTld = JERARQUIA.tld[tld];
    var raiz = JERARQUIA.raiz;
    // La zona inversa de una IP pública la administra su proveedor: el
    // simulador no tiene ese árbol, y no debe decir que el nombre no existe.
    if (esArpaInverso(nombre) && !zonaPublicaDe(nombre)) {
      var ipArpa = ipDeArpa(nombre);
      var privadaArpa = Red.esIpValida(ipArpa) && Red.clasificar(ipArpa) === "privada";
      agregar("Preguntar a la raíz (consulta iterativa)", quien + " le pregunta por " + nombre + " (zona inversa). El simulador no tiene " +
        "el árbol público de in-addr.arpa: no sabe qué PTR tiene esa IP.", false, raiz.ip);
      return { fallo: { arpa: true, ip: ipArpa, privada: privadaArpa } };
    }
    var noCargado = nombrePublicoPosible(nombre);
    var sinCargar = " La simulación no tiene cargado ese nombre, así que la consulta termina acá.";
    if (!datosTld) {
      var realTld = dnsRealDe(estado, nombre, tipo);
      if (realTld) { return respuestaDnsReal(realTld, nombre, tipo, quien, agregar); }
      agregar("Preguntar a la raíz (consulta iterativa)", quien + " le pregunta a " + raiz.nombre + " (" + raiz.ip + "), un servidor raíz, por " +
        nombre + "." + (noCargado ? sinCargar : " La raíz responde que ." + tld + " no existe en internet."), false, raiz.ip);
      return { fallo: { tld: tld, simulado: true, consulta: nombre, noCargado: noCargado } };
    }
    agregar("Preguntar a la raíz (consulta iterativa)", quien + " le pregunta a " + raiz.nombre + " (" + raiz.ip + "), un servidor raíz, por " +
      nombre + ". La raíz no sabe la respuesta, pero sabe quién atiende ." + tld + ": " + datosTld.nombre + " (" + datosTld.ip + ").", true, raiz.ip);
    var zona = zonaPublicaDe(nombre);
    if (!zona) {
      var realZona = dnsRealDe(estado, nombre, tipo);
      if (realZona) { return respuestaDnsReal(realZona, nombre, tipo, quien, agregar); }
      agregar("Preguntar al servidor de ." + tld + " (consulta iterativa)", quien + " le pregunta a " + datosTld.nombre + " por " + nombre +
        (noCargado ? "." + sinCargar : ", y responde que ese nombre no está registrado en ." + tld + "."), false, datosTld.ip);
      return { fallo: { quien: datosTld.nombre + ", el servidor de ." + tld, simulado: true, consulta: nombre, noCargado: noCargado } };
    }
    var auth = JERARQUIA.zonas[zona];
    agregar("Preguntar al servidor de ." + tld + " (consulta iterativa)", quien + " le pregunta a " + datosTld.nombre + " por " + nombre +
      ". Tampoco sabe la respuesta, pero sabe cuál es el servidor autoritativo de " + zona + ": " + auth.ns + " (" + auth.ip + ").", true, datosTld.ip);
    var hallado = buscarRegistros(auth.registros, nombre, tipo);
    if (!hallado || (!hallado.registros.length && !hallado.pendiente)) {
      var realEnZona = dnsRealDe(estado, nombre, tipo);
      if (realEnZona) { return respuestaDnsReal(realEnZona, nombre, tipo, quien, agregar); }
      // El nombre está cargado pero sin ese tipo: no es lo mismo que no tenerlo.
      var sinTipo = !!hallado;
      noCargado = noCargado && !sinTipo;
      agregar("Preguntar al autoritativo de " + zona + " (consulta iterativa)", quien + " le pregunta a " + auth.ns +
        ", el servidor autoritativo de " + zona + (noCargado
          ? ", por " + nombre + " (tipo " + tipo + ")." + sinCargar
          : sinTipo ? ", por " + nombre + ". La simulación no tiene registros " + tipo + " cargados para ese nombre."
            : ", y responde que " + nombre + " no tiene registros " + tipo + "."), false, auth.ip);
      return { fallo: { quien: auth.ns, zona: zona, simulado: true, consulta: nombre, noCargado: noCargado, sinTipo: sinTipo } };
    }
    agregar("Preguntar al autoritativo de " + zona + " (consulta iterativa)", quien + " le pregunta a " + auth.ns +
      ", el servidor autoritativo de " + zona + ", que responde: " + hallado.registros.map(textoRegistro).join("; ") + ".", true, auth.ip);
    if (hallado.pendiente && (profundidad || 0) < 3) {
      // El CNAME apunta a otra zona: se resuelve el nombre nuevo.
      var resto = iterarJerarquia(hallado.pendiente, tipo, quien, agregar, (profundidad || 0) + 1, estado);
      if (resto.fallo) { return resto; }
      return { registros: hallado.registros.concat(resto.registros) };
    }
    return { registros: hallado.registros };
  }

  // La simulación no conocía el nombre y la interfaz trajo una respuesta real: es la del último
  // servidor consultado, un resolvedor público al que se llegó por internet.
  function respuestaDnsReal(real, nombre, tipo, quien, agregar) {
    var titulo = "Preguntar a un servidor DNS público real (DNS sobre HTTPS)";
    var comun = quien + " no conoce " + nombre + " en la simulación, así que la consulta salió de verdad por internet a " +
      RESOLVEDOR_REAL.nombre + " (" + RESOLVEDOR_REAL.ip + "), por DNS sobre HTTPS. ";
    if (real.rcode === 3) {
      agregar(titulo, comun + "Responde que el nombre no existe.", false, RESOLVEDOR_REAL.ip);
      return { fallo: { quien: RESOLVEDOR_REAL.nombre + " (respuesta real)", real: true } };
    }
    if (real.vacio) {
      agregar(titulo, comun + "Responde que el nombre existe, pero no tiene registros " + tipo + ".", false, RESOLVEDOR_REAL.ip);
      return { fallo: { quien: RESOLVEDOR_REAL.nombre + " (respuesta real)", real: true, sinRegistros: true, tipo: tipo } };
    }
    agregar(titulo, comun + "Respuesta real: " + real.registros.map(textoRegistro).join("; ") + ".", true, RESOLVEDOR_REAL.ip);
    return { registros: real.registros };
  }

  function ttlDe(registros) {
    var minimo = null;
    registros.forEach(function (x) {
      var t = Number(x.ttl) > 0 ? Number(x.ttl) : TTL_DNS;
      if (minimo === null || t < minimo) { minimo = t; }
    });
    return minimo === null ? TTL_DNS : minimo;
  }

  function vaciarCacheDns(estado, idResolver) {
    if (!estado.cacheDns) { return; }
    if (idResolver) { delete estado.cacheDns[idResolver]; } else { estado.cacheDns = {}; }
  }

  /* Resolución completa de un nombre desde un equipo. La consulta del
   * cliente a su servidor es recursiva (pide la respuesta final); las del
   * servidor a la jerarquía son iterativas (cada una lo deriva a otra). */
  // reenvios: cuántos routers ya reenviaron esta consulta (corta los bucles).
  function resolverNombre(estado, idCliente, nombre, tipo, reenvios) {
    var pasos = [];
    function agregar(titulo, detalle, ok) {
      pasos.push({ n: pasos.length + 1, titulo: titulo, detalle: detalle, ok: !!ok, capa: 7 });
    }
    var tramasDns = [];
    var viaje = null;
    var consultaInfo = "Consulta estándar " + tipo + " " + nombre;
    function dnsUdp(po, pd, info, datos) {
      return { protocolo: "DNS", puertoOrigen: po, puertoDestino: pd, info: info, mensaje: "DNS " + info, datos: datos || null };
    }
    function fallar(codigo, ctx, saltos) {
      // Si el servidor recibió la consulta, contesta con el error.
      if (viaje && viaje.exito && codigo !== "D29") {
        Array.prototype.push.apply(tramasDns, tramasCon(vueltaDe(viaje), dnsUdp(53, puertoDns, "Respuesta estándar: " + nombre + (ctx && ctx.noCargado ? " sin datos en la simulación" : " no existe"))));
      }
      return { exito: false, pasos: pasos, respuesta: null, diagnostico: diagnosticoDe(codigo, ctx), saltos: saltos || [], tramas: tramasDns };
    }
    var cliente = buscarDispositivo(estado, idCliente);
    var nombreCliente = cliente ? (cliente.nombre || cliente.id) : idCliente;
    var titulo = "Consultar al servidor DNS (consulta recursiva)";
    var dnsIp = cliente && cliente.dns ? String(cliente.dns).trim() : "";
    if (!dnsIp || !Red.esIpValida(dnsIp)) {
      agregar(titulo, nombreCliente + " necesita la IP de " + nombre + ", pero no tiene servidor DNS configurado.", false);
      return fallar("D24", { origen: nombreCliente, nombre: nombre });
    }
    var puertoDns = puertoEfimero(dnsIp, 53);
    viaje = ejecutarPing(estado, idCliente, dnsIp, { registrar: false, profundidad: 0,
      paquete: { protocolo: "udp", puertoOrigen: puertoDns, puertoDestino: 53 } });
    Array.prototype.push.apply(tramasDns, tramasCon(idaDe(viaje), dnsUdp(puertoDns, 53, consultaInfo)));
    if (!viaje.exito) {
      var dc = viaje.diagnostico;
      agregar(titulo, nombreCliente + " le pregunta al servidor DNS " + dnsIp + " por " + nombre + " y la consulta no llega" +
        (dc ? ": " + dc.titulo.charAt(0).toLowerCase() + dc.titulo.slice(1) + "." : "."), false);
      return fallar("D26", { origen: nombreCliente, nombre: nombre, dns: dnsIp, causa: dc ? dc.explicacion : "" }, viaje.saltos);
    }
    // ¿Quién atiende en esa IP? El equipo al que llegó la consulta.
    var servidor = atiendeEn(estado, viaje, dnsIp);
    var servicio = servidor && servidor.tipo === "servidor" && servidor.servicios && servidor.servicios.dns;
    // Un router que reenvía DNS (como una red hogareña) responde por su propio DNS.
    var reenvia = !servicio && servidor && servidor.tipo === "router" && servidor.reenviaDns === true && (reenvios || 0) < 3;
    var publico = !servidor && RESOLVERS_PUBLICOS[dnsIp];
    if (!servicio && !publico && !reenvia) {
      agregar(titulo, nombreCliente + " le pregunta a " + dnsIp + " por " + nombre + ". La IP responde, pero ahí no hay un servidor DNS.", false);
      return fallar("D29", { origen: nombreCliente, nombre: nombre, dns: dnsIp, equipo: servidor ? (servidor.nombre || servidor.id) : null });
    }
    var quien = servicio || reenvia ? (servidor.nombre || servidor.id) : dnsIp + " (" + publico + ")";
    agregar(titulo, nombreCliente + " le pregunta a su servidor DNS, " + quien + ", por " + nombre + " (tipo " + tipo + "). " +
      "Es una consulta recursiva: le pide la respuesta final.", true);
    if (reenvia) { return reenviarDns(); }

    function responder(registros, autoritativa, desdeCache) {
      var textoResp = registros.map(function (x) { return x.tipo + " " + x.valor; }).join(", ");
      Array.prototype.push.apply(tramasDns, tramasCon(vueltaDe(viaje),
        dnsUdp(53, puertoDns, "Respuesta estándar " + tipo + " " + nombre + ": " + textoResp, textoResp)));
      return {
        exito: true, pasos: pasos, diagnostico: null, saltos: viaje.saltos, tramas: tramasDns,
        respuesta: { registros: registros, servidor: quien, autoritativa: autoritativa, desdeCache: desdeCache }
      };
    }

    // El router reenvía: la consulta la resuelve su propio DNS, con sus pasos
    // y sus tramas, y el cliente recibe esa respuesta como no autoritativa.
    function reenviarDns() {
      agregar("Reenviar la consulta", quien + " no es el servidor de " + nombre + ": le pasa la consulta a su propio DNS (" +
        (servidor.dns || "sin servidor DNS") + ").", true);
      var arriba = resolverNombre(estado, servidor.id, nombre, tipo, (reenvios || 0) + 1);
      arriba.pasos.forEach(function (p) {
        pasos.push({ n: pasos.length + 1, titulo: p.titulo, detalle: p.detalle, ok: p.ok, capa: p.capa });
      });
      Array.prototype.push.apply(tramasDns, arriba.tramas || []);
      if (!arriba.exito) {
        agregar("Reenviar la consulta", quien + " no obtuvo respuesta de su DNS, así que no puede contestarle a " + nombreCliente + ".", false);
        Array.prototype.push.apply(tramasDns, tramasCon(vueltaDe(viaje),
          dnsUdp(53, puertoDns, "Respuesta: no se pudo resolver " + nombre)));
        return { exito: false, pasos: pasos, respuesta: null, diagnostico: arriba.diagnostico, saltos: viaje.saltos, tramas: tramasDns,
          nombreSinResolver: arriba.nombreSinResolver || null };
      }
      agregar("Responder al cliente", quien + " le contesta a " + nombreCliente + " con la respuesta de su DNS (no autoritativa).", true);
      return responder(arriba.respuesta.registros, false, false);
    }

    // Servidor propio: autoritativo de su zona.
    if (servicio) {
      var zona = String(servicio.zona || "");
      if (zona && dentroDeZona(nombre, zona)) {
        var propio = buscarRegistros(servicio.registros || [], nombre, tipo);
        if (!propio || !propio.registros.length) {
          agregar("Buscar en la zona " + zona, quien + " es el servidor de la zona " + zona + " y no tiene registros " + tipo + " para " + nombre + ".", false);
          return fallar("D25", { nombre: nombre, quien: quien, zona: zona });
        }
        agregar("Responder con autoridad (zona " + zona + ")", quien + " es el servidor de la zona " + zona + " y tiene el registro: " +
          propio.registros.map(textoRegistro).join("; ") + ".", true);
        return responder(propio.registros, true, false);
      }
      if (servicio.recursivo === false) {
        agregar("Buscar afuera de la zona", quien + " sólo responde por " + (zona || "su zona") + ": no busca " + nombre + " en internet.", false);
        return fallar("D25", { nombre: nombre, quien: quien, zona: zona || "?", noRecursivo: true });
      }
    }

    // Caché del resolver.
    estado.cacheDns = estado.cacheDns || {};
    var claveResolver = servicio ? servidor.id : dnsIp;
    var cache = estado.cacheDns[claveResolver] || (estado.cacheDns[claveResolver] = {});
    var ahora = estado.ahora || Date.now();
    var guardado = cache[nombre + "|" + tipo];
    if (guardado && guardado.vence > ahora) {
      var quedan = Math.max(1, Math.round((guardado.vence - ahora) / 1000));
      agregar("Responder desde la caché", quien + " ya resolvió " + nombre + " hace poco: lo tiene en su caché (le quedan " + quedan +
        " s). Responde sin preguntarle a nadie: " + guardado.registros.map(textoRegistro).join("; ") + ".", true);
      return responder(guardado.registros, false, true);
    }

    // Un servidor propio necesita llegar a internet para recursar.
    var aRaiz = null;
    if (servicio) {
      aRaiz = ejecutarPing(estado, servidor.id, JERARQUIA.raiz.ip, { registrar: false, profundidad: 0,
        paquete: { protocolo: "udp", puertoOrigen: puertoEfimero(JERARQUIA.raiz.ip, 53), puertoDestino: 53 } });
      if (!aRaiz.exito) {
        var dr = aRaiz.diagnostico;
        agregar("Preguntar a la raíz (consulta iterativa)", quien + " no tiene " + nombre + " en su zona y le quiere preguntar a la raíz (" +
          JERARQUIA.raiz.ip + "), pero la consulta no llega" + (dr ? ": " + dr.titulo.charAt(0).toLowerCase() + dr.titulo.slice(1) + "." : "."), false);
        return fallar("D30", { servidor: quien, nombre: nombre, causa: dr ? dr.explicacion : "" });
      }
    }
    var pasosAntes = pasos.length;
    var ipsIterativas = [];
    var resultado = iterarJerarquia(nombre, tipo, quien, function (t, d, ok, ipServidor) {
      ipsIterativas.push(ipServidor);
      agregar(t, d, ok);
    }, 0, estado);
    // Las consultas iterativas del servidor propio salen por su camino a
    // internet: una pregunta y su respuesta por cada servidor consultado.
    if (servicio && aRaiz && aRaiz.exito) {
      pasos.slice(pasosAntes).forEach(function (p, k) {
        var aQuien = p.titulo.replace(" (consulta iterativa)", "").replace("Preguntar ", "");
        var ipServ = ipsIterativas[k] || JERARQUIA.raiz.ip;
        var po = puertoEfimero(ipServ, 53);
        // El camino es el mismo hasta internet; cambia la IP del servidor.
        var consulta = dnsUdp(po, 53, consultaInfo + " (" + aQuien + ")");
        consulta.ipDestino = ipServ;
        var motivo = resultado.fallo && resultado.fallo.noCargado ? ": sin datos en la simulación" : ": no existe";
        var resp = dnsUdp(53, po, "Respuesta " + aQuien.replace(/^a la /, "de la ").replace(/^al /, "del ").replace(/^a un /, "de un ") + (p.ok ? "" : motivo));
        resp.ipOrigen = ipServ;
        Array.prototype.push.apply(tramasDns, tramasCon(idaDe(aRaiz), consulta));
        Array.prototype.push.apply(tramasDns, tramasCon(vueltaDe(aRaiz), resp));
      });
    }
    if (resultado.fallo) {
      var ctxFallo = resultado.fallo;
      ctxFallo.nombre = nombre;
      ctxFallo.tipo = tipo;
      ctxFallo.sinDnsReal = TIPOS_DNS_REAL.indexOf(tipo) < 0;
      var propia = ctxFallo.noCargado ? servidorDeZona(estado, ctxFallo.consulta || nombre) : null;
      if (propia) { ctxFallo.zonaPropia = propia.zona; ctxFallo.servidorPropio = propia.servidor; ctxFallo.consultado = quien; }
      var fallado = fallar(ctxFallo.arpa ? "D35" : "D25", ctxFallo);
      // La simulación no conocía el nombre: la interfaz puede preguntar afuera, si el alumno lo pidió.
      // Un nombre de la red no se ofrece para preguntarlo afuera.
      if (ctxFallo.simulado && !propia && !ctxFallo.sinDnsReal) {
        fallado.nombreSinResolver = { nombre: ctxFallo.consulta || nombre, tipo: tipo };
      }
      return fallado;
    }
    cache[nombre + "|" + tipo] = { registros: resultado.registros, vence: ahora + ttlDe(resultado.registros) * 1000 };
    agregar("Responder al cliente", quien + " le contesta a " + nombreCliente + " (respuesta no autoritativa: la obtuvo de otros servidores) " +
      "y la guarda en su caché por " + ttlDe(resultado.registros) + " s.", true);
    return responder(resultado.registros, false, false);
  }

  /* ---------------- Guía de configuración ----------------
   * Los pasos que le faltan a un equipo, leídos del diseño. Dicen qué falta y por qué; nunca
   * proponen direcciones: elegirlas es parte del ejercicio. */

  // Los puertos que están del otro lado de un puerto, atravesando switches y puntos de acceso.
  function vecinosDeDiseno(topologia, idDispositivo, idInterfaz) {
    var porId = {};
    (topologia.dispositivos || []).forEach(function (d) { porId[d.id] = d; });
    var vistos = {}, salida = [], cola = [{ dispositivo: idDispositivo, interfaz: idInterfaz }];
    vistos[idDispositivo] = true;
    while (cola.length) {
      var actual = cola.shift();
      (topologia.enlaces || []).forEach(function (e) {
        [[e.a, e.b], [e.b, e.a]].forEach(function (par) {
          if (par[0].dispositivo !== actual.dispositivo || (actual.interfaz && par[0].interfaz !== actual.interfaz)) { return; }
          var otro = porId[par[1].dispositivo];
          if (!otro || vistos[otro.id]) { return; }
          vistos[otro.id] = true;
          if (otro.tipo === "switch-l2" || otro.tipo === "ap" || otro.tipo === "splitter") { cola.push({ dispositivo: otro.id, interfaz: null }); return; }
          var iface = (otro.interfaces || []).filter(function (f) { return f.id === par[1].interfaz; })[0];
          if (iface) { salida.push({ dispositivo: otro, interfaz: iface }); }
        });
      });
    }
    return salida;
  }

  function guiaDeEquipo(topologia, idDispositivo) {
    var d = ((topologia && topologia.dispositivos) || []).filter(function (x) { return x.id === idDispositivo; })[0];
    if (!d) { return []; }
    var pasos = [];
    function paso(id, titulo, hecho, motivo, extra) {
      var p = { id: id, titulo: titulo, hecho: !!hecho, motivo: motivo, opcional: false, pestana: null, interfaz: null, campo: null };
      Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k]; });
      pasos.push(p);
    }
    var puertos = d.interfaces || [];
    // Una dirección 169.254.x.x es la que se pone solo quien no obtuvo respuesta por DHCP.
    function autoconfigurada(ip) { return !!ip && Red.esIpValida(ip) && Red.clasificar(ip) === "apipa"; }
    var SIN_DHCP = "Pidió la dirección por DHCP y ningún servidor respondió: la de autoconfiguración que tiene no sirve para salir de su cable.";
    function enRed(f, ip) { return !!f.ip && Red.esIpValida(f.ip) && Red.mismaRed(f.ip, ip, f.prefijo); }
    function pasoHabilitar(f) {
      paso("if-" + f.id, "Habilitar " + f.id, false, "Deshabilitado, el puerto no envía ni recibe.", { pestana: "ifs", interfaz: f.id, campo: "habilitada" });
    }
    function enlacesDelPuerto(f) {
      return (topologia.enlaces || []).filter(function (e) {
        return (e.a.dispositivo === d.id && e.a.interfaz === f.id) || (e.b.dispositivo === d.id && e.b.interfaz === f.id);
      });
    }
    var conCable = puertos.filter(function (f) { return enlacesDelPuerto(f).length > 0; });
    var activos = conCable.filter(function (f) {
      return f.habilitada && enlacesDelPuerto(f).some(function (e) { return e.estado === "up"; });
    });
    function pasoCable(titulo, motivo, minimo, extra) {
      var apagado = conCable.filter(function (f) { return !f.habilitada; })[0];
      var datos = extra || {};
      if (activos.length < minimo && apagado) {
        motivo = "El puerto " + apagado.id + " tiene cable pero está deshabilitado.";
        datos = { pestana: "ifs", interfaz: apagado.id, campo: "habilitada" };
      } else if (activos.length < minimo && conCable.length > activos.length) {
        motivo = "Hay un cable marcado como caído: seleccionalo y ponelo en estado activo.";
      }
      paso("cable", titulo, activos.length >= minimo, motivo, datos);
    }

    if (!d.encendido && !esSplitter(d)) {
      paso("encendido", "Encender el equipo", false, "Apagado no envía ni responde nada.", { pestana: "config", campo: "encendido" });
    }
    var tocar = " Tocá un puerto del lienzo y después el otro.";

    function conectado(f) { return activos.indexOf(f) >= 0; }
    if (esSplitter(d)) {
      paso("entrada", "Conectar la entrada (in) a la OLT", puertos.some(function (f) { return f.id === "in" && conectado(f); }),
        "Por ahí le llega la luz. No tiene IP ni se enciende." + tocar);
      paso("salidas", "Conectar una salida (out) a una ONT", puertos.some(function (f) { return f.id !== "in" && conectado(f); }),
        "Cada salida recibe una copia de todo lo que baja." + tocar);
      return pasos;
    }

    if (esOlt(d)) {
      paso("pon", "Conectar pon0 a la entrada de un splitter", puertos.some(function (f) { return f.medio === "fibra" && conectado(f); }),
        "Por ese puerto atiende a todas las ONT del árbol óptico." + tocar);
      paso("uplink", "Conectar up1 al router del proveedor", puertos.some(function (f) { return f.medio !== "fibra" && conectado(f); }),
        "Es la salida de los abonados hacia el resto de la red. La OLT trabaja como un switch: no necesita IP.");
      return pasos;
    }

    if (d.tipo === "switch-l2") {
      pasoCable("Conectar al menos dos equipos", (d.modelo === "hub"
        ? "Un hub repite cada señal por todos sus puertos. No necesita IP."
        : "Un switch une equipos de una misma red y reenvía las tramas mirando la MAC. No necesita IP.") + tocar, 2);
      return pasos;
    }

    if (d.tipo === "ap") {
      puertos.filter(function (f) { return !f.habilitada && (f.medio === "wireless" || conCable.indexOf(f) >= 0); }).forEach(pasoHabilitar);
      var radio = puertos.filter(function (f) { return f.medio === "wireless"; })[0];
      if (radio) {
        paso("radio", "Radio en modo ap", !radio.modoRadio || radio.modoRadio === "ap", "En modo ap sostiene la celda a la que se asocian los clientes.",
          { pestana: "ifs", interfaz: radio.id, campo: "radio" });
      }
      var cableados = activos.filter(function (f) { return f.medio !== "wireless"; });
      paso("cable", "Unirlo a la red cableada", cableados.length > 0, "Así los clientes llegan al resto de la red." + tocar, { opcional: true });
      paso("clientes", "Asociar al menos un cliente", activos.some(function (f) { return f.medio === "wireless"; }),
        "Elegí el cable inalámbrico y conectá su radio con la del cliente.");
      return pasos;
    }

    if (d.tipo === "internet") {
      var salida = activos[0] || conCable[0] || puertos[0];
      pasoCable("Conectar la nube", "Por ese cable le llegan los paquetes del router de tu red." + tocar, 1);
      if (salida) {
        var motivoNube = "La nube necesita una IP en la misma red que el puerto del router que la conecta, con la misma máscara.";
        var bien = !!salida.ip && !autoconfigurada(salida.ip);
        if (autoconfigurada(salida.ip)) { motivoNube = SIN_DHCP; }
        if (bien) {
          vecinosDeDiseno(topologia, d.id, salida.id).forEach(function (v) {
            var f = v.interfaz, vecino = v.dispositivo.nombre || v.dispositivo.id, quien = f.id + " de " + vecino;
            if (v.dispositivo.bridge && f.enBridge) { f = v.dispositivo.bridge; quien = "el bridge de " + vecino; }
            if (!bien || !f.ip) { return; }
            if (f.ip === salida.ip) { bien = false; motivoNube = "Tiene la misma IP que " + quien + ": cada puerto necesita la suya."; }
            else if (Number(f.prefijo) !== Number(salida.prefijo)) { bien = false; motivoNube = "Su máscara no es la misma que la de " + quien + "."; }
            else if (!Red.mismaRed(f.ip, salida.ip, salida.prefijo)) { bien = false; motivoNube = "No está en la misma red que " + quien + "."; }
          });
        }
        paso("ip", "IP y máscara en la red del router", bien, motivoNube, { pestana: "config", interfaz: salida.id, campo: "ip" });
      }
      return pasos;
    }

    if (d.tipo === "router") {
      pasoCable("Conectar un cable por cada red", "Un router une redes distintas: cada puerto conectado lleva a una." + tocar, 1);
      var ruteados = conCable.filter(function (f) { return !(d.bridge && f.enBridge); });
      var delBridge = conCable.filter(function (f) { return d.bridge && f.enBridge; });
      ruteados.forEach(function (f) {
        if (!f.habilitada) { pasoHabilitar(f); return; }
        // Router-on-a-stick: la IP va en cada subinterfaz; la del puerto es la de la VLAN nativa, y es opcional.
        var subs = (Array.isArray(f.subinterfaces) ? f.subinterfaces : []).filter(function (s) { return s && typeof s === "object"; });
        subs.forEach(function (s) {
          paso("if-" + f.id + "." + s.vlan, "IP y máscara en " + f.id + "." + s.vlan, !!s.ip && !autoconfigurada(s.ip),
            autoconfigurada(s.ip) ? SIN_DHCP : "Es la dirección del router en la VLAN " + s.vlan + ": la que sus equipos usan de puerta de enlace.",
            { pestana: "ifs", interfaz: f.id, campo: "subinterfaces" });
        });
        if (subs.length && !f.ip) { return; }
        paso("if-" + f.id, "IP y máscara en " + f.id, !!f.ip && !autoconfigurada(f.ip), autoconfigurada(f.ip) ? SIN_DHCP
          : "Es la dirección del router en esa red: la que sus equipos usan de puerta de enlace.",
          { pestana: "config", interfaz: f.id, campo: "ip" });
      });
      delBridge.filter(function (f) { return !f.habilitada; }).forEach(pasoHabilitar);
      if (delBridge.length) {
        paso("if-bridge", "IP y máscara del bridge", !!d.bridge.ip && !autoconfigurada(d.bridge.ip),
          autoconfigurada(d.bridge.ip) ? SIN_DHCP : "Los puertos del bridge comparten una sola red y una sola IP.",
          { pestana: "config", interfaz: "bridge", campo: "ip" });
      }
      if (!conCable.length) {
        paso("if", "IP y máscara en cada puerto conectado", false, "Primero conectá un cable: cada puerto conectado necesita su dirección.");
      }
      var aInternet = conCable.filter(function (f) {
        return vecinosDeDiseno(topologia, d.id, f.id).some(function (v) { return v.dispositivo.tipo === "internet"; });
      });
      var rutas = d.rutas || [];
      var incompleta = rutas.some(function (r) { return !r.siguienteSalto; });
      if (aInternet.length) {
        // La puerta de enlace del router, si está en una de sus redes, hace de ruta por defecto.
        var redes = puertos.filter(function (f) { return f.habilitada && !(d.bridge && f.enBridge); });
        if (d.bridge) { redes = redes.concat([d.bridge]); }
        puertos.forEach(function (f) {
          if (f.habilitada && Array.isArray(f.subinterfaces)) { redes = redes.concat(f.subinterfaces.filter(function (s) { return s && typeof s === "object"; })); }
        });
        var porGateway = !!d.gateway && Red.esIpValida(d.gateway) && redes.some(function (f) { return enRed(f, d.gateway); });
        paso("ruta", "Ruta por defecto hacia internet", porGateway || rutas.some(function (r) { return Number(r.prefijo) === 0 && r.siguienteSalto; }),
          "Lo que no es de sus redes tiene que salir hacia la nube: sin esa ruta, el router lo descarta. Lleva el siguiente salto.",
          { pestana: "rutas", campo: "ruta" });
        aInternet.forEach(function (f) {
          if (d.bridge && f.enBridge) {
            paso("nat-" + f.id, "Sacar " + f.id + " del bridge", d.bridge.nat === true,
              "La nube está en un puerto del bridge. El puerto hacia internet va aparte, con su propia IP y su NAT.",
              { pestana: "ifs", interfaz: f.id, campo: "bridge" });
            return;
          }
          paso("nat-" + f.id, "NAT en " + f.id, f.nat, "Cambia las IP privadas por la del puerto. Sin NAT, la respuesta de internet no vuelve.",
            { pestana: "ifs", interfaz: f.id, campo: "nat" });
        });
      } else {
        paso("ruta", "Rutas a redes que no tiene conectadas", rutas.length > 0 && !incompleta,
          incompleta ? "A una ruta le falta el siguiente salto." : "Sólo hacen falta si detrás de otro router hay redes que este no conoce.",
          { opcional: !incompleta, pestana: "rutas", campo: "ruta-nueva" });
      }
      return pasos;
    }

    // Equipos finales: PC, servidor, cámara e IoT.
    var principal = activos[0] || conCable[0] || puertos.filter(function (f) { return f.habilitada; })[0] || puertos[0];
    pasoCable("Conectar el equipo", (principal && principal.medio === "wireless"
      ? "Elegí el cable inalámbrico y conectalo a un punto de acceso."
      : "Sin conexión física no sale ningún paquete." + tocar), 1);
    if (!principal) { return pasos; }
    paso("ip", "IP y máscara en " + principal.id + ", o DHCP", !!principal.ip && !autoconfigurada(principal.ip),
      autoconfigurada(principal.ip) ? SIN_DHCP : "La IP identifica al equipo y la máscara dice cuál es su red.",
      { pestana: "config", interfaz: principal.id, campo: "ip" });
    var gw = d.gateway;
    var conIp = puertos.filter(function (f) { return f.habilitada && !!f.ip; });
    var gwAfuera = !!(gw && Red.esIpValida(gw) && conIp.length && !conIp.some(function (f) { return enRed(f, gw); }));
    paso("gateway", "Puerta de enlace", gw && !gwAfuera, gwAfuera
      ? "No está en la red de la IP del equipo, así que no puede alcanzarla."
      : "A ella van los paquetes para otras redes. Hace falta para salir de la propia.",
      { opcional: !gwAfuera, pestana: "config", campo: "gateway" });
    paso("dns", "Servidor DNS", !!d.dns, "Traduce nombres a direcciones. Hace falta para usar nombres en lugar de IP.",
      { opcional: true, pestana: "config", campo: "dns" });
    return pasos;
  }

  /* ---------------- Servicios, puertos y conexiones ----------------
   * Un servidor escucha en puertos (servicios.escuchando, más DNS en 53/UDP).
   * Una conexión TCP se abre con el handshake de tres pasos, lleva un
   * pedido y su respuesta, y se cierra con FIN; UDP manda datagramas sin
   * conexión. */
  var SERVICIOS_CONOCIDOS = [
    { id: "http", nombre: "HTTP", protocolo: "tcp", puerto: 80, pedido: "GET / HTTP/1.1", respuesta: "HTTP/1.1 200 OK (la página)" },
    { id: "https", nombre: "HTTPS", protocolo: "tcp", puerto: 443, pedido: "datos cifrados (TLS)", respuesta: "datos cifrados (TLS): no se ve el contenido" },
    { id: "ssh", nombre: "SSH", protocolo: "tcp", puerto: 22, pedido: "SSH-2.0-cliente", respuesta: "SSH-2.0-OpenSSH (pide usuario y clave)" },
    { id: "ftp", nombre: "FTP", protocolo: "tcp", puerto: 21, pedido: "USER alumno", respuesta: "220 Servicio FTP listo" },
    { id: "smtp", nombre: "SMTP", protocolo: "tcp", puerto: 25, pedido: "HELO cliente", respuesta: "220 ESMTP listo" },
    { id: "dns", nombre: "DNS", protocolo: "udp", puerto: 53, pedido: "consulta DNS", respuesta: "respuesta DNS" }
  ];
  var SERVICIOS_INTERNET = {
    "142.250.79.46": [["tcp", 80], ["tcp", 443]],
    "208.80.154.224": [["tcp", 80], ["tcp", 443]],
    "8.8.8.8": [["udp", 53], ["tcp", 53], ["tcp", 443]],
    "1.1.1.1": [["udp", 53], ["tcp", 53], ["tcp", 443]],
    "142.250.0.27": [["tcp", 25]]
  };
  // Los servidores de la jerarquía DNS atienden en el 53.
  [JERARQUIA.raiz].concat(
    Object.keys(JERARQUIA.tld).map(function (k) { return JERARQUIA.tld[k]; }),
    Object.keys(JERARQUIA.zonas).map(function (k) { return JERARQUIA.zonas[k]; })
  ).forEach(function (s) { SERVICIOS_INTERNET[s.ip] = SERVICIOS_INTERNET[s.ip] || [["udp", 53], ["tcp", 53]]; });

  function servicioConocido(protocolo, puerto) {
    return SERVICIOS_CONOCIDOS.filter(function (x) { return x.protocolo === protocolo && x.puerto === puerto; })[0] || null;
  }

  // El equipo que atiende en ip es el que respondió el ping. Si el ping
  // terminó en una nube que no tiene esa IP, atiende internet (null).
  function atiendeEn(estado, red, ip) {
    var dev = buscarDispositivo(estado, red && red.respondio);
    if (!dev) { return null; }
    var propia = (dev.interfaces || []).some(function (f) { return f.ip === ip && f.habilitada; });
    return esInternet(dev) && !propia ? null : dev;
  }

  // ¿Quién atiende protocolo/puerto en esa IP? dev es el equipo al que
  // llegó el paquete (null: internet). Devuelve el nombre del servicio o
  // null si el puerto está cerrado.
  // Los servidores de internet que el simulador conoce, más las IP que salieron de una resolución real
  // (que atienden web: así «Conectar» a un nombre real también funciona).
  function serviciosPublicosDe(estado, ip) {
    return SERVICIOS_INTERNET[ip] || (estado && estado.serviciosReales && estado.serviciosReales[ip]) || null;
  }

  function quienEscucha(dev, ip, protocolo, puerto, estado) {
    if (!dev) {
      var publicos = serviciosPublicosDe(estado, ip) || [];
      return publicos.some(function (p) { return p[0] === protocolo && p[1] === puerto; })
        ? (servicioConocido(protocolo, puerto) || { nombre: protocolo.toUpperCase() + " " + puerto }).nombre : null;
    }
    if (dev.tipo !== "servidor" || !dev.servicios) { return null; }
    if (dev.servicios.dns && protocolo === "udp" && puerto === 53) { return "DNS"; }
    var propio = (dev.servicios.escuchando || []).filter(function (x) { return x.protocolo === protocolo && Number(x.puerto) === puerto; })[0];
    if (!propio) { return null; }
    return propio.nombre || (servicioConocido(protocolo, puerto) || { nombre: protocolo.toUpperCase() + " " + puerto }).nombre;
  }

  function puertoEfimero(ip, puerto) {
    var suma = String(ip).split(".").reduce(function (a, b) { return a + Number(b); }, 0);
    return 49152 + ((suma + puerto) % 16000);
  }

  function conectar(estado, idCliente, destino, protocolo, puerto, opciones) {
    opciones = opciones || {};
    estado.ahora = opciones.ahora || Date.now();
    protocolo = protocolo === "udp" ? "udp" : "tcp";
    puerto = Number(puerto);
    var pasos = [];
    var segmentos = [];
    function agregar(titulo, detalle, ok, capa) { pasos.push({ n: pasos.length + 1, titulo: titulo, detalle: detalle, ok: !!ok, capa: capa }); }
    function fallo(diag) { return { exito: false, pasos: pasos, segmentos: segmentos, socket: null, diagnostico: diag, tramas: tramasDeSegmentos() }; }
    var red = null;
    // Cada segmento viaja por el camino de la red: los del cliente por la
    // ida, los del servidor por la vuelta.
    // Con una redirección, del router hacia adentro el puerto del servidor
    // es el interno.
    function tramasDeSegmentos() {
      var lista = tramasConexion.slice();
      var ri = red && red.redireccion;
      segmentos.forEach(function (x) {
        var base = x.de === "cliente" ? idaDe(red) : vueltaDe(red);
        base.forEach(function (t) {
          var po = x.puertoOrigen, pd = x.puertoDestino;
          if (ri && x.de === "cliente" && t.ipDestino === ri.ipInterna) { pd = ri.puertoInterno; }
          if (ri && x.de === "servidor" && t.ipOrigen === ri.ipInterna) { po = ri.puertoInterno; }
          // El nombre del protocolo sale del puerto del servidor en ese tramo.
          var puertoSrv = x.de === "cliente" ? pd : po;
          var nombreProt = x.datos && protocolo === "tcp" ? ((servicioConocido("tcp", puertoSrv) || {}).nombre || "TCP") : protocolo.toUpperCase();
          var info = po + " → " + pd + (x.flags ? " [" + x.flags.replace("-", ", ") + "]" : "") +
            (protocolo === "tcp" ? " Seq=" + x.seq + (x.ack ? " Ack=" + x.ack : "") : "") + (x.datos ? " «" + x.datos + "»" : "");
          Array.prototype.push.apply(lista, tramasCon([t], {
            protocolo: nombreProt, puertoOrigen: po, puertoDestino: pd,
            flags: x.flags || null, seq: x.seq, ack: x.ack, datos: x.datos, info: info, mensaje: protocolo.toUpperCase() + " " + info
          }));
        });
      });
      return lista;
    }
    var cliente = buscarDispositivo(estado, idCliente);
    var nombreCliente = cliente ? (cliente.nombre || cliente.id) : idCliente;
    var tramasConexion = [];
    if (!(puerto >= 1 && puerto <= 65535)) {
      return fallo({ codigo: "ENTRADA", titulo: "El puerto no es válido", explicacion: "Un puerto va de 1 a 65535.", sugerencia: "Revisá el número de puerto." });
    }
    var texto = String(destino === undefined || destino === null ? "" : destino).trim().toLowerCase();
    var ip = texto;
    if (!Red.esIpValida(texto)) {
      if (!pareceNombre(texto)) {
        return fallo({ codigo: "ENTRADA", titulo: "La dirección de destino no es válida", explicacion: "\"" + texto + "\" no es una dirección IP ni un nombre válido. Una IP tiene cuatro números del 0 al 255 separados por puntos, por ejemplo 10.45.7.122.", sugerencia: "Escribí una IP o un nombre como www.google.com." });
      }
      var resuelto = resolverNombre(estado, idCliente, texto, "A");
      Array.prototype.push.apply(pasos, resuelto.pasos);
      Array.prototype.push.apply(tramasConexion, resuelto.tramas || []);
      if (!resuelto.exito) {
        var fallada = fallo(resuelto.diagnostico);
        if (resuelto.nombreSinResolver) { fallada.nombreSinResolver = resuelto.nombreSinResolver; }
        return fallada;
      }
      var as = resuelto.respuesta.registros.filter(function (x) { return x.tipo === "A"; });
      if (!as.length) {
        return fallo(diagnosticoDe("D25", { nombre: texto, quien: resuelto.respuesta.servidor, sinRegistros: true, tipo: "A" }));
      }
      ip = as[as.length - 1].valor;
    }
    // La red tiene que llegar, de ida y de vuelta: lo dice el ping.
    var salida = cliente ? elegirInterfazOrigen(estado, cliente, ip) : null;
    var efimero = puertoEfimero((salida && salida.ip) || "0.0.0.0", puerto);
    red = ejecutarPing(estado, idCliente, ip, { registrar: false, profundidad: 0,
      paquete: { protocolo: protocolo, puertoOrigen: efimero, puertoDestino: puerto } });
    // Atiende el equipo al que llegó el paquete, no cualquiera con esa IP.
    var atiende = red.exito ? atiendeEn(estado, red, ip) : null;
    var nombreDestino = atiende ? (atiende.nombre || atiende.id) : ip;
    // Con una redirección, el servicio se busca en el puerto interno.
    var redir = red.exito ? red.redireccion : null;
    var puertoServicio = redir ? redir.puertoInterno : puerto;
    if (!red.exito) {
      agregar("Comprobar que la red llega a " + ip, "Antes de conectarse, el paquete tiene que poder ir y volver; " +
        (red.diagnostico ? red.diagnostico.titulo.charAt(0).toLowerCase() + red.diagnostico.titulo.slice(1) + "." : "no llega."), false, 3);
      return fallo(red.diagnostico);
    }
    var ida = (red.tramas || []).filter(function (t) { return t.sentido === "ida"; });
    var ipCliente = ida.length ? ida[0].ipOrigen : null;
    var ipVista = ida.length ? ida[ida.length - 1].ipOrigen : ipCliente;
    agregar("Comprobar que la red llega a " + ip, (redir
      ? "La red llega a " + ip + ", y " + nombreDe(estado, redir.router) + " redirige el puerto " + puerto + " a " + nombreDestino +
        " (" + redir.ipInterna + ":" + redir.puertoInterno + "). La respuesta vuelve: el resto es de las capas de arriba."
      : "La red llega a " + nombreDestino + " (" + ip + ") y vuelve: el resto es de las capas de arriba.") +
      (ipVista && ipVista !== ipCliente ? " Por el NAT, el servidor va a ver la conexión desde " + ipVista + "." : ""), true, 3);
    var socket = { cliente: ipCliente + ":" + efimero, servidor: ip + ":" + puerto, vistoPorServidor: (ipVista || ipCliente) + ":" + efimero, protocolo: protocolo };
    if (redir) { socket.redirigidoA = redir.ipInterna + ":" + redir.puertoInterno; }
    function seg(deCliente, flags, seq, ack, datos) {
      segmentos.push({
        n: segmentos.length + 1, de: deCliente ? "cliente" : "servidor", protocolo: protocolo,
        puertoOrigen: deCliente ? efimero : puerto, puertoDestino: deCliente ? puerto : efimero,
        flags: flags, seq: seq, ack: ack, datos: datos || null
      });
    }
    var servicio = quienEscucha(atiende, ip, protocolo, puertoServicio, estado);
    var info = servicioConocido(protocolo, puertoServicio);
    var etiqueta = protocolo.toUpperCase() + " " + puertoServicio;
    // El ping lo contestó la nube, pero en esa IP no hay nadie (D33): ni
    // un RST ni un ICMP, el pedido se pierde.
    var nadie = !atiende && !serviciosPublicosDe(estado, ip);
    function sinRespuesta() {
      var nube = buscarDispositivo(estado, red.respondio);
      return fallo(diagnosticoDe("D33", { ip: ip, puerto: puerto, protocolo: protocolo, nube: nube ? (nube.nombre || nube.id) : null }));
    }
    if (protocolo === "tcp") {
      seg(true, "SYN", 1000, 0);
      agregar("Abrir la conexión (SYN)", nombreCliente + " elige el puerto efímero " + efimero + " y manda un SYN a " + ip + ":" + puerto +
        " (seq=1000): «quiero conectarme».", true, 4);
      if (nadie) {
        seg(true, "SYN", 1000, 0);
        seg(true, "SYN", 1000, 0);
        agregar("Esperar la respuesta al SYN", "Nadie responde: en " + ip + " no hay ningún equipo que atienda. " + nombreCliente +
          " reenvía el SYN dos veces más, esperando cada vez el doble, y abandona: la conexión no se abre por tiempo agotado.", false, 4);
        return sinRespuesta();
      }
      if (!servicio) {
        seg(false, "RST-ACK", 0, 1001);
        agregar("Recibir la respuesta al SYN", nombreDestino + " no tiene ningún programa escuchando en " + etiqueta + ": responde RST («acá no hay nadie») y la conexión no se abre.", false, 4);
        return fallo(diagnosticoDe("D31", { equipo: nombreDestino, puerto: puertoServicio, protocolo: protocolo }));
      }
      seg(false, "SYN-ACK", 5000, 1001);
      agregar("Aceptar la conexión (SYN-ACK)", servicio + " escucha en " + etiqueta + " de " + nombreDestino + ": responde SYN-ACK (seq=5000, ack=1001): «acepto, y espero tu byte 1001».", true, 4);
      seg(true, "ACK", 1001, 5001);
      agregar("Confirmar (ACK)", nombreCliente + " confirma con un ACK (ack=5001). Handshake de tres pasos completo: la conexión está establecida. " +
        "Socket: " + socket.cliente + " ↔ " + socket.servidor + ".", true, 4);
      var pedido = info ? info.pedido : "datos";
      var respuesta = info ? info.respuesta : "respuesta del servicio";
      seg(true, "PSH-ACK", 1001, 5001, pedido);
      agregar("Enviar el pedido (" + servicio + ")", nombreCliente + " manda «" + pedido + "» (" + pedido.length + " bytes, seq=1001).", true, 7);
      seg(false, "PSH-ACK", 5001, 1001 + pedido.length, respuesta);
      agregar("Recibir la respuesta", servicio + " responde «" + respuesta + "», y con ack=" + (1001 + pedido.length) + " confirma que recibió todo el pedido.", true, 7);
      var seqC = 1001 + pedido.length, seqS = 5001 + respuesta.length;
      seg(true, "FIN-ACK", seqC, seqS);
      seg(false, "FIN-ACK", seqS, seqC + 1);
      seg(true, "ACK", seqC + 1, seqS + 1);
      agregar("Cerrar la conexión (FIN)", "Los dos lados se mandan FIN y lo confirman: la conexión se cierra y el puerto " + efimero + " queda libre.", true, 4);
    } else {
      var datos = info ? info.pedido : "datos";
      seg(true, "", null, null, datos);
      agregar("Enviar el datagrama (UDP)", nombreCliente + " manda un datagrama a " + ip + ":" + puerto + " desde el puerto " + efimero +
        ". UDP no establece conexión ni confirma la entrega: si se pierde, la aplicación tiene que darse cuenta.", true, 4);
      if (nadie) {
        agregar("Recibir la respuesta", "Nadie responde: en " + ip + " no hay ningún equipo, así que tampoco llega un ICMP de «puerto inalcanzable». El datagrama se pierde en silencio.", false, 4);
        return sinRespuesta();
      }
      if (!servicio) {
        agregar("Recibir la respuesta", nombreDestino + " no tiene ningún programa escuchando en " + etiqueta + ": responde con un ICMP de «puerto inalcanzable».", false, 4);
        return fallo(diagnosticoDe("D31", { equipo: nombreDestino, puerto: puertoServicio, protocolo: protocolo }));
      }
      var resp = info ? info.respuesta : "respuesta";
      seg(false, "", null, null, resp);
      agregar("Recibir la respuesta", servicio + " responde con otro datagrama («" + resp + "»).", true, 7);
    }
    return { exito: true, pasos: pasos, segmentos: segmentos, socket: socket, diagnostico: null, servicio: servicio, tramas: tramasDeSegmentos() };
  }

  // Herramienta tipo nslookup.
  function consultarDns(estado, idCliente, nombre, tipo, opciones) {
    opciones = opciones || {};
    estado.ahora = opciones.ahora || Date.now();
    var texto = String(nombre === undefined || nombre === null ? "" : nombre).trim().toLowerCase().replace(/\.$/, "");
    var t = TIPOS_REGISTRO.indexOf(tipo) >= 0 ? tipo : "A";
    // Una IP con tipo PTR se consulta por su nombre inverso, con un paso que lo dice.
    if (t === "PTR" && Red.esIpValida(texto)) {
      var arpa = nombreInverso(texto);
      var inverso = resolverNombre(estado, idCliente, arpa, "PTR");
      inverso.pasos = [{ n: 1, titulo: "Convertir la IP en su nombre de zona inversa",
        detalle: texto + " se busca como " + arpa + ": la IP al revés, con .in-addr.arpa al final.", ok: true, capa: 7 }]
        .concat(inverso.pasos.map(function (p) { return { n: p.n + 1, titulo: p.titulo, detalle: p.detalle, ok: p.ok, capa: p.capa }; }));
      return inverso;
    }
    if (!pareceNombre(texto)) {
      return {
        exito: false, pasos: [], respuesta: null, saltos: [],
        diagnostico: {
          codigo: "ENTRADA", titulo: "El nombre no es válido",
          explicacion: "\"" + texto + "\" no es un nombre de dominio: tiene que tener partes separadas por puntos, como www.google.com.",
          sugerencia: "Revisá lo que escribiste."
        }
      };
    }
    return resolverNombre(estado, idCliente, texto, t);
  }

  function pareceNombre(texto) {
    return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(texto) && /[a-z]/.test(texto);
  }

  function pingConNombre(estado, idOrigen, destino, opciones) {
    var texto = String(destino === undefined || destino === null ? "" : destino).trim().toLowerCase();
    if (Red.esIpValida(texto) || !pareceNombre(texto)) {
      return ejecutarPing(estado, idOrigen, Red.esIpValida(texto) ? texto : destino, opciones);
    }
    var origen = buscarDispositivo(estado, idOrigen);
    if (!origen) { return ejecutarPing(estado, idOrigen, texto, opciones); }
    var resuelto = resolverNombre(estado, idOrigen, texto, "A");
    if (!resuelto.exito) {
      return {
        exito: false, pasos: resuelto.pasos, saltos: resuelto.saltos && resuelto.saltos.length ? resuelto.saltos : [{ dispositivo: origen.id, interfaz: "" }],
        diagnostico: resuelto.diagnostico, respuestas: [], tramas: [], tramasPrevias: resuelto.tramas || [],
        nombreSinResolver: resuelto.nombreSinResolver || null
      };
    }
    var as = resuelto.respuesta.registros.filter(function (x) { return x.tipo === "A"; });
    // El nombre resuelve, pero termina en un CNAME sin dirección: no hay a dónde mandar el paquete.
    if (!as.length) {
      return {
        exito: false, pasos: resuelto.pasos, saltos: [{ dispositivo: origen.id, interfaz: "" }],
        diagnostico: diagnosticoDe("D25", { nombre: texto, quien: resuelto.respuesta.servidor, sinRegistros: true, tipo: "A" }),
        respuestas: [], tramas: [], tramasPrevias: resuelto.tramas || []
      };
    }
    var ip = as[as.length - 1].valor;
    var res = ejecutarPing(estado, idOrigen, ip, opciones);
    var previos = resuelto.pasos.length;
    res.pasos = resuelto.pasos.concat(res.pasos.map(function (pn) {
      return { n: pn.n + previos, titulo: pn.titulo, detalle: pn.detalle, ok: pn.ok, capa: pn.capa };
    }));
    res.nombre = texto;
    res.ipResuelta = ip;
    res.tramasPrevias = resuelto.tramas || [];
    return res;
  }

  /* ---------------- Calidad de servicio: ping de varios paquetes ----------------
   * Cada cable tiene latencia (retardoMs), jitter (jitterMs) y pérdida
   * (perdidaPct). Un ping de N paquetes recorre el mismo camino N veces:
   * cada vez suma la latencia de cada cable, más o menos su jitter, y en
   * cada cable puede perderse. Un generador con semilla hace que el mismo
   * ejercicio dé siempre lo mismo. */
  function generador(semilla) {
    var a = (semilla >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pingRepetido(estado, idOrigen, destino, opciones) {
    opciones = opciones || {};
    var cantidad = Math.max(1, Math.min(100, Number(opciones.cantidad) || 4));
    var azar = generador(opciones.semilla || 1);
    var res = ping(estado, idOrigen, destino);
    var resultado = { res: res, cantidad: cantidad, respuestas: [], estadisticas: null };
    if (!res.exito) { return resultado; }
    // Los cables del camino, de ida y de vuelta, en orden.
    var tramos = (res.tramas || []).map(function (t) {
      return (t.enlaces || []).map(function (id) {
        for (var i = 0; i < (estado.topologia.enlaces || []).length; i++) {
          if (estado.topologia.enlaces[i].id === id) { return estado.topologia.enlaces[i]; }
        }
        return null;
      }).filter(Boolean);
    });
    var cables = [].concat.apply([], tramos);
    var internet = (res.tramas || []).some(function (t) { return esInternet(buscarDispositivo(estado, t.a.dispositivo)); });
    var ttl = res.respuestas[0] ? res.respuestas[0].ttl : 64;
    for (var n = 1; n <= cantidad; n++) {
      var ms = internet ? 20 : 0;
      var perdidoEn = null;
      for (var k = 0; k < cables.length; k++) {
        var e = cables[k];
        var jit = Number(e.jitterMs) || 0;
        ms += (Number(e.retardoMs) || 0) + jit * (2 * azar() - 1);
        if ((Number(e.perdidaPct) || 0) > 0 && azar() * 100 < Number(e.perdidaPct)) { perdidoEn = e; break; }
      }
      if (perdidoEn) {
        resultado.respuestas.push({ n: n, perdido: true, enlace: perdidoEn.id });
      } else {
        resultado.respuestas.push({ n: n, ms: Math.max(1, Math.round(ms)), ttl: ttl });
      }
    }
    var recibidos = resultado.respuestas.filter(function (x) { return !x.perdido; });
    var tiempos = recibidos.map(function (x) { return x.ms; });
    resultado.estadisticas = {
      enviados: cantidad, recibidos: recibidos.length, perdidos: cantidad - recibidos.length,
      porcentajePerdida: Math.round((cantidad - recibidos.length) * 100 / cantidad),
      minimo: tiempos.length ? Math.min.apply(null, tiempos) : null,
      maximo: tiempos.length ? Math.max.apply(null, tiempos) : null,
      promedio: tiempos.length ? Math.round(tiempos.reduce(function (a, b) { return a + b; }, 0) / tiempos.length) : null
    };
    if (!recibidos.length) {
      var conPerdida = cables.filter(function (e) { return (Number(e.perdidaPct) || 0) > 0; });
      var unicos = [];
      conPerdida.forEach(function (e) { if (unicos.indexOf(e) < 0) { unicos.push(e); } });
      resultado.diagnostico = diagnosticoDe("D32", {
        enviados: cantidad,
        enlaces: unicos.map(function (e) { return "el cable " + nombreDe(estado, e.a.dispositivo) + " — " + nombreDe(estado, e.b.dispositivo); }).join(" y "),
        perdida: unicos.length ? Math.max.apply(null, unicos.map(function (e) { return Number(e.perdidaPct); })) : "?"
      });
    }
    return resultado;
  }

  function ping(estado, idOrigen, destinoIp) {
    estado.ahora = Date.now();
    return pingConNombre(estado, idOrigen, destinoIp, { registrar: true, profundidad: 0 });
  }

  function diagnosticar(estado, idOrigen, destinoIp) {
    var resultado = pingConNombre(estado, idOrigen, destinoIp, { registrar: false, profundidad: 0 });
    return resultado.diagnostico;
  }

  /* ---------------- Advertencias al configurar ---------------- */

  function advertenciasDe(estado, idDispositivo, opciones) {
    if (opciones === true || (opciones && opciones.modoDocente)) {
      return [];
    }
    var dev = buscarDispositivo(estado, idDispositivo);
    if (!dev) {
      return [];
    }
    var avisos = [];
    var vistos = {};
    function agregar(codigo, ctx) {
      if (vistos[codigo]) {
        return;
      }
      vistos[codigo] = true;
      var d = diagnosticoDe(codigo, ctx);
      avisos.push({
        codigo: d.codigo,
        titulo: d.titulo,
        explicacion: d.explicacion,
        sugerencia: d.sugerencia
      });
    }
    var i, j;
    for (i = 0; i < dev.interfaces.length; i++) {
      var iface = dev.interfaces[i];
      if (!iface.habilitada || !iface.ip || !Red.esIpValida(iface.ip)) {
        continue;
      }
      if (!prefijoValido(iface.prefijo)) {
        continue;
      }
      var red = Red.direccionDeRed(iface.ip, iface.prefijo);
      // D06: red o broadcast.
      if (Red.esDireccionDeRed(iface.ip, iface.prefijo) || Red.esBroadcast(iface.ip, iface.prefijo)) {
        agregar("D06", {
          ip: iface.ip,
          red: red,
          prefijo: iface.prefijo,
          rol: Red.esDireccionDeRed(iface.ip, iface.prefijo) ? "dirección de red" : "dirección de broadcast"
        });
      }
      // D07: duplicada en el mismo segmento.
      var pares = paresEnSegmento(estado, dev.id, iface.id);
      for (j = 0; j < pares.length; j++) {
        if (pares[j].interfaz.ip === iface.ip) {
          agregar("D07", { ip: iface.ip, origen: dev.nombre || dev.id, otro: nombreDe(estado, pares[j].dispositivo.id) });
          break;
        }
      }
      // D09: gateway fuera de la subred de todas las interfaces.
      if (dev.gateway && Red.esIpValida(dev.gateway)) {
        var gwEnAlguna = false;
        for (var k = 0; k < dev.interfaces.length; k++) {
          var otra = dev.interfaces[k];
          if (!otra.habilitada || !otra.ip || !prefijoValido(otra.prefijo)) {
            continue;
          }
          if (Red.mismaRed(otra.ip, dev.gateway, otra.prefijo)) {
            gwEnAlguna = true;
            break;
          }
        }
        if (!gwEnAlguna) {
          agregar("D09", { gateway: dev.gateway, red: red, prefijo: iface.prefijo, equipo: dev.nombre || dev.id });
        }
      }
      // D14 y D15 contra los pares del segmento.
      for (j = 0; j < pares.length; j++) {
        var par = pares[j];
        if (!prefijoValido(par.interfaz.prefijo) || !Red.esIpValida(par.interfaz.ip)) {
          continue;
        }
        var mismaMia = Red.mismaRed(iface.ip, par.interfaz.ip, iface.prefijo);
        var mismaSuya = Red.mismaRed(iface.ip, par.interfaz.ip, par.interfaz.prefijo);
        if (!mismaMia && !mismaSuya) {
          var redPar = Red.direccionDeRed(par.interfaz.ip, par.interfaz.prefijo);
          agregar("D15", {
            origen: dev.nombre || dev.id,
            destinoNombre: nombreDe(estado, par.dispositivo.id),
            redA: red + "/" + iface.prefijo,
            redB: redPar + "/" + par.interfaz.prefijo,
            aire: iface.medio === "wireless" || par.interfaz.medio === "wireless"
          });
        } else if (iface.prefijo !== par.interfaz.prefijo || mismaMia !== mismaSuya) {
          agregar("D14", {
            ipA: iface.ip, prefijoA: iface.prefijo, nombreA: dev.nombre || dev.id,
            ipB: par.interfaz.ip, prefijoB: par.interfaz.prefijo, nombreB: nombreDe(estado, par.dispositivo.id)
          });
        }
      }
    }
    // Router de borde: un puerto hacia la nube sin NAT, con redes privadas
    // detrás, deja sin respuesta todo lo que salga a internet (D28).
    if (esRouter(dev)) {
      var privada = null;
      dev.interfaces.forEach(function (f) {
        if (!privada && f.habilitada && f.ip && Red.esIpValida(f.ip) && Red.clasificar(f.ip) === "privada") { privada = f.ip; }
      });
      dev.interfaces.forEach(function (f) {
        if (!privada || f.nat || !f.habilitada) { return; }
        var haciaNube = enlacesDe(estado, dev.id, f.id).some(function (e) {
          var otro = puntaOpuesta(estado, e, dev.id, f.id);
          return esInternet(buscarDispositivo(estado, otro.dispositivo));
        });
        if (haciaNube) {
          agregar("D28", { ip: privada, destino: "internet", router: dev.nombre || dev.id, puerto: f.id, aviso: true });
        }
      });
    }
    return avisos.concat(avisosVlan(estado, dev), avisosBucle(estado, dev));
  }

  /* ---------------- Bucles de capa 2 (SRE-1770) ----------------
   * Dos cables entre los mismos switches, o un anillo, forman un bucle de capa 2. Sin STP, en un equipo real un
   * broadcast daría vueltas sin parar (una tormenta) y la red se caería. El simulador no se cuelga: la búsqueda
   * entra a cada switch una sola vez por VLAN, así que cada trama va por un camino sin vueltas y los cables que
   * sobran quedan de respaldo. Es redundancia: no suma los cables, no hay agregación de enlaces. Esto sólo lo avisa.
   * Un bucle es un ciclo en el grafo de los estados de una trama: el equipo que la reenvía (switch, hub, punto de
   * acceso o bridge de un router) y su VLAN en un switch, o su etiqueta en los demás. Un cable une dos estados si
   * la trama lo cruza en los dos sentidos (salidaVlan y entradaVlan, como en el recorrido). Así se ven los bucles
   * que pasan por un hub y los que cambian de VLAN (un cable entre puertos de acceso de VLAN distintas). */
  function nodoL2(dispositivo, iface) {
    if (!dispositivo || !iface) { return null; }
    if (esConmutador(dispositivo) && !esOlt(dispositivo)) { return dispositivo.id; }
    if (tieneBridge(dispositivo) && iface.enBridge) { return dispositivo.id; }
    return null;
  }

  // En qué estado queda del otro lado la trama que sale de «de» en el estado c; undefined si no pasa.
  function saltoL2(de, ifDe, a, ifA, c) {
    var sale = entiendeVlan(de) ? salidaVlan(de, ifDe, c) : { etiqueta: c };
    if (!sale) { return undefined; }
    var entra = entradaVlan(a, ifA, sale.etiqueta);
    if (entra.descarte) { return undefined; }
    return entiendeVlan(a) ? entra.vlan : sale.etiqueta;
  }

  // Las VLAN que ningún puerto distingue (no son de acceso ni nativas y figuran en las mismas listas de troncal)
  // se comportan igual: se calcula una por grupo. Devuelve { representante: [las del grupo] }.
  function clasesDeVlan(devs) {
    var propias = {}, listas = [];
    propias[VLAN_DE_FABRICA] = true;
    devs.forEach(function (d) {
      if (!entiendeVlan(d)) { return; }
      d.interfaces.forEach(function (f) {
        var cfg = vlanDePuerto(f);
        if (cfg.modo === "acceso") { propias[cfg.id] = true; return; }
        propias[cfg.nativa] = true;
        if (cfg.permitidas) {
          var lista = {};
          cfg.permitidas.forEach(function (v) { lista[v] = true; });
          listas.push(lista);
        }
      });
    });
    var grupos = {};
    vlanesEnUso(devs).forEach(function (v) {
      var firma = propias[v] ? "=" + v : "~" + listas.map(function (l) { return l[v] ? "1" : "0"; }).join("");
      (grupos[firma] || (grupos[firma] = [])).push(v);
    });
    var clases = {};
    Object.keys(grupos).forEach(function (k) { clases[grupos[k][0]] = grupos[k]; });
    return clases;
  }

  // ¿Los cables, sin mirar VLAN, cierran algún camino? Si no, no puede haber bucle en ninguna.
  function hayCicloDeCables(cables) {
    var padre = {};
    function raiz(x) { while (padre[x] !== x) { padre[x] = padre[padre[x]]; x = padre[x]; } return x; }
    return cables.some(function (c) {
      padre[c.a.nodo] = padre[c.a.nodo] || c.a.nodo;
      padre[c.b.nodo] = padre[c.b.nodo] || c.b.nodo;
      var ra = raiz(c.a.nodo), rb = raiz(c.b.nodo);
      if (ra === rb) { return true; }
      padre[ra] = rb;
      return false;
    });
  }

  // Las aristas que están en un ciclo: las que no son «puente» (algoritmo de Tarjan, con pila propia).
  function aristasEnCiclo(cantidad, aristas, vecinas) {
    var orden = [], bajo = [], reloj = 0, puente = {};
    for (var r = 0; r < cantidad; r++) {
      if (orden[r] !== undefined) { continue; }
      orden[r] = bajo[r] = reloj++;
      var pila = [{ n: r, entrada: -1, k: 0 }];
      while (pila.length) {
        var m = pila[pila.length - 1];
        if (m.k < vecinas[m.n].length) {
          var i = vecinas[m.n][m.k++];
          if (i === m.entrada) { continue; }
          var otro = aristas[i].a === m.n ? aristas[i].b : aristas[i].a;
          if (orden[otro] === undefined) {
            orden[otro] = bajo[otro] = reloj++;
            pila.push({ n: otro, entrada: i, k: 0 });
          } else {
            bajo[m.n] = Math.min(bajo[m.n], orden[otro]);
          }
        } else {
          pila.pop();
          if (pila.length) {
            var arriba = pila[pila.length - 1].n;
            bajo[arriba] = Math.min(bajo[arriba], bajo[m.n]);
            if (bajo[m.n] > orden[arriba]) { puente[m.entrada] = true; }
          }
        }
      }
    }
    return aristas.filter(function (x, j) { return !puente[j]; });
  }

  // Los bucles de capa 2 de la red: [{ vlanes, dispositivos, enlaces }]. `enlaces` son los cables que están en un
  // ciclo; `dispositivos`, los equipos que unen; `vlanes` queda vacío en un bucle entre hubs o bridges solos.
  function buclesL2(estado) {
    var cables = [];
    ((estado.topologia && estado.topologia.enlaces) || []).forEach(function (e) {
      if (!tramaPasa(estado, e)) { return; }
      var puntas = [e.a, e.b].map(function (p) {
        var dev = buscarDispositivo(estado, p.dispositivo), iface = buscarInterfaz(dev, p.interfaz);
        return { nodo: nodoL2(dev, iface), dev: dev, iface: iface };
      });
      if (puntas[0].nodo && puntas[1].nodo) { cables.push({ id: e.id, a: puntas[0], b: puntas[1] }); }
    });
    if (!hayCicloDeCables(cables)) { return []; }
    var devs = Object.keys(estado.porDispositivo).map(function (id) { return estado.porDispositivo[id]; });
    var clases = clasesDeVlan(devs);
    var porNodo = {};
    cables.forEach(function (c) {
      (porNodo[c.a.nodo] || (porNodo[c.a.nodo] = [])).push({ id: c.id, mio: c.a, otro: c.b, desdeA: true });
      (porNodo[c.b.nodo] || (porNodo[c.b.nodo] = [])).push({ id: c.id, mio: c.b, otro: c.a, desdeA: false });
    });
    var estados = [], indice = {}, vecinas = [], aristas = [], vistas = {};
    function estadoDe(punta, c) {
      var k = punta.nodo + "@" + (c === null ? "-" : c);
      if (indice[k] === undefined) {
        indice[k] = estados.length;
        estados.push({ nodo: punta.nodo, dev: punta.dev, c: c });
        vecinas.push([]);
      }
      return indice[k];
    }
    Object.keys(porNodo).forEach(function (n) {
      var punta = porNodo[n][0].mio;
      if (!entiendeVlan(punta.dev)) { estadoDe(punta, null); return; }
      Object.keys(clases).forEach(function (v) { estadoDe(punta, Number(v)); });
    });
    function recorrer(i) {
      var yo = estados[i];
      porNodo[yo.nodo].forEach(function (x) {
        var t = saltoL2(yo.dev, x.mio.iface, x.otro.dev, x.otro.iface, yo.c);
        if (t === undefined || saltoL2(x.otro.dev, x.otro.iface, yo.dev, x.mio.iface, t) !== yo.c) { return; }
        var j = estadoDe(x.otro, t);
        var k = x.id + "|" + (x.desdeA ? i + "|" + j : j + "|" + i);
        if (vistas[k]) { return; }
        vistas[k] = true;
        vecinas[i].push(aristas.length);
        if (j !== i) { vecinas[j].push(aristas.length); }
        aristas.push({ id: x.id, a: i, b: j });
      });
    }
    // La lista crece mientras se recorre: un hub suma las etiquetas que le llegan.
    for (var n = 0; n < estados.length; n++) { recorrer(n); }
    var enCiclo = aristasEnCiclo(estados.length, aristas, vecinas);
    // Los ciclos que comparten estados son un mismo bucle; los que usan los mismos cables, también.
    var padre = {};
    function raiz(x) { while (padre[x] !== x) { padre[x] = padre[padre[x]]; x = padre[x]; } return x; }
    enCiclo.forEach(function (x) {
      if (padre[x.a] === undefined) { padre[x.a] = x.a; }
      if (padre[x.b] === undefined) { padre[x.b] = x.b; }
      padre[raiz(x.a)] = raiz(x.b);
    });
    var componentes = {};
    enCiclo.forEach(function (x) {
      var r = raiz(x.a);
      var g = componentes[r] || (componentes[r] = { vlanes: {}, dispositivos: {}, enlaces: {} });
      g.enlaces[x.id] = true;
      [estados[x.a], estados[x.b]].forEach(function (e) {
        g.dispositivos[e.nodo] = true;
        if (entiendeVlan(e.dev)) { (clases[e.c] || [e.c]).forEach(function (v) { g.vlanes[v] = true; }); }
      });
    });
    var grupos = {};
    Object.keys(componentes).forEach(function (r) {
      var g = componentes[r];
      var enlaces = Object.keys(g.enlaces).sort(), clave = enlaces.join("|");
      var junto = grupos[clave] || (grupos[clave] = { vlanes: {}, dispositivos: Object.keys(g.dispositivos).sort(), enlaces: enlaces });
      Object.keys(g.vlanes).forEach(function (v) { junto.vlanes[v] = true; });
    });
    return Object.keys(grupos).sort().map(function (k) {
      var g = grupos[k];
      return { vlanes: Object.keys(g.vlanes).map(Number).sort(function (a, b) { return a - b; }), dispositivos: g.dispositivos, enlaces: g.enlaces };
    });
  }

  // Una lista de VLAN como se lee: «1, 10, 20-35». Ordenada, sin repetidas; tres o más seguidas van como rango.
  function textoRangos(lista) {
    var numeros = lista.slice().sort(function (a, b) { return a - b; }).filter(function (v, k, orden) { return v !== orden[k - 1]; });
    var partes = [];
    for (var i = 0; i < numeros.length; i++) {
      var j = i;
      while (j + 1 < numeros.length && numeros[j + 1] === numeros[j] + 1) { j++; }
      if (j - i >= 2) { partes.push(numeros[i] + "-" + numeros[j]); i = j; } else { partes.push(String(numeros[i])); }
    }
    return partes.join(", ");
  }

  function textoVlanesBucle(estado, vlanes) {
    if (!vlanes.length || !hayVlan(estado) || (vlanes.length === 1 && vlanes[0] === VLAN_DE_FABRICA)) { return ""; }
    return vlanes.length === 1 ? " en la VLAN " + vlanes[0] : " en las VLAN " + textoRangos(vlanes);
  }

  function avisosBucle(estado, dev) {
    var lista = [];
    buclesL2(estado).forEach(function (b) {
      if (b.dispositivos.indexOf(dev.id) < 0) { return; }
      var cables = b.enlaces.map(function (id) {
        var e = (estado.topologia.enlaces || []).filter(function (x) { return x.id === id; })[0];
        return e ? (e.nombre || e.id) + " (" + nombreDe(estado, e.a.dispositivo) + " ↔ " + nombreDe(estado, e.b.dispositivo) + ")" : id;
      });
      var equipos = b.dispositivos.map(function (id) { return nombreDe(estado, id); });
      lista.push({
        codigo: "BUCLE",
        titulo: "Bucle de capa 2: sin STP, una tormenta de broadcast",
        explicacion: (cables.length === 1 ? "El cable " + cables[0] + " forma" : "Los cables " + cables.join(", ") + " forman") +
          " un bucle de capa 2 entre " + equipos.join(", ") + textoVlanesBucle(estado, b.vlanes) +
          ". En un equipo real, sin STP, un broadcast daría vueltas sin parar por ese anillo (una tormenta de broadcast) y la red se caería. " +
          "El simulador no arma la tormenta: cada trama va por un camino sin vueltas y los cables que sobran quedan de respaldo, por si ese camino se corta. " +
          "No los suma: no hay agregación de enlaces.",
        sugerencia: "Sacá los cables que sobran, hasta que entre dos equipos quede un solo camino. Los equipos reales evitan el bucle con STP, que acá no se simula."
      });
    });
    return lista;
  }

  function tieneSubinterfaces(dispositivo, idPuerto) {
    return !!dispositivo && (dispositivo.interfaces || []).some(function (x) { return esSubinterfaz(x) && x.padre === idPuerto; });
  }

  // ¿El equipo del otro lado entiende las etiquetas 802.1Q que le llegan por ese puerto?
  function entiendeEtiquetas(dispositivo, iface) {
    return entiendeVlan(dispositivo) || esHub(dispositivo) ||
      (!!dispositivo && dispositivo.tipo === "router" && !!iface && tieneSubinterfaces(dispositivo, iface.id));
  }

  /* Avisos de VLAN: configuraciones que no impiden simular, pero que casi seguro no son lo que se quería.
   * No llevan un código D del catálogo: un aviso nunca es la causa de un ping que falla (y el catálogo
   * es el que se ofrece como «causa esperada» en los objetivos). Van con el código «VLAN». */
  function avisosVlan(estado, dev) {
    var lista = [];
    if (!hayVlan(estado)) { return lista; }
    var yo = nombreDe(estado, dev.id);
    function nuevo(titulo, explicacion, sugerencia) {
      for (var i = 0; i < lista.length; i++) { if (lista[i].explicacion === explicacion) { return; } }
      lista.push({ codigo: "VLAN", titulo: titulo, explicacion: explicacion, sugerencia: sugerencia });
    }
    dev.interfaces.forEach(function (f) {
      if (esSubinterfaz(f) || esInterfazBridge(f)) { return; }
      var v = vecinoDe(estado, dev.id, f.id);
      if (entiendeVlan(dev)) {
        var cfg = vlanDePuerto(f);
        if (cfg.modo === "troncal") {
          if (cfg.permitidas !== null && cfg.permitidas.indexOf(cfg.nativa) < 0) {
            nuevo("La VLAN nativa no está entre las permitidas",
              "El puerto " + f.id + " de " + yo + " usa la VLAN nativa " + cfg.nativa + ", pero no la permite (permite " + (textoRangos(cfg.permitidas) || "ninguna") +
                "): lo que va sin etiqueta por ese puerto no pasa.",
              "Agregá la VLAN " + cfg.nativa + " a las VLAN permitidas de " + f.id + ", o elegí como nativa una de las permitidas.");
          }
          if (v && v.interfaz && !entiendeEtiquetas(v.dispositivo, v.interfaz)) {
            var otro = nombreDe(estado, v.dispositivo.id);
            nuevo("Un troncal hacia un equipo que no entiende etiquetas",
              "El puerto " + f.id + " de " + yo + " es troncal y lo usa " + otro + ", que no entiende las etiquetas 802.1Q: sólo recibe lo que va sin etiqueta, " +
                "la VLAN nativa (" + cfg.nativa + "), y descarta el resto.",
              v.dispositivo.tipo === "router"
                ? "Creá las subinterfaces de cada VLAN en " + otro + " (puerto " + v.interfaz.id + "), o poné " + f.id + " en modo acceso."
                : "Poné " + f.id + " en modo acceso, en la VLAN de " + otro + ".");
          }
        } else if (v && v.interfaz && v.dispositivo.tipo === "router" && tieneSubinterfaces(v.dispositivo, v.interfaz.id)) {
          var router = nombreDe(estado, v.dispositivo.id);
          nuevo("Un puerto de acceso hacia un router con subinterfaces",
            "El puerto " + f.id + " de " + yo + " es de acceso, pero " + router + " tiene subinterfaces en " + v.interfaz.id +
              ": las etiquetas 802.1Q nunca le van a llegar, así que esas subinterfaces no sirven.",
            "Poné " + f.id + " de " + yo + " en modo troncal, con las VLAN de las subinterfaces de " + router + ".");
        }
      } else if (v && v.interfaz && entiendeVlan(v.dispositivo)) {
        var cfgVecino = vlanDePuerto(v.interfaz);
        var switchVecino = nombreDe(estado, v.dispositivo.id);
        if (cfgVecino.modo === "acceso" && dev.tipo === "router" && tieneSubinterfaces(dev, f.id)) {
          nuevo("Un puerto de acceso hacia un router con subinterfaces",
            "El puerto " + v.interfaz.id + " de " + switchVecino + " es de acceso, pero " + yo + " tiene subinterfaces en " + f.id +
              ": las etiquetas 802.1Q nunca le van a llegar, así que esas subinterfaces no sirven.",
            "Poné " + v.interfaz.id + " de " + switchVecino + " en modo troncal, con las VLAN de las subinterfaces de " + yo + ".");
        } else if (cfgVecino.modo === "troncal" && !entiendeEtiquetas(dev, f)) {
          nuevo("Conectado a un puerto troncal",
            yo + " está conectado a " + v.interfaz.id + " de " + switchVecino + ", un puerto troncal, y no entiende las etiquetas 802.1Q: sólo recibe lo que va " +
              "sin etiqueta, la VLAN nativa (" + cfgVecino.nativa + "), y descarta el resto.",
            dev.tipo === "router"
              ? "Creá las subinterfaces de cada VLAN en " + yo + " (puerto " + f.id + "), o poné " + v.interfaz.id + " en modo acceso."
              : "Poné " + v.interfaz.id + " de " + switchVecino + " en modo acceso, en la VLAN de " + yo + ".");
        }
      }
    });
    return lista;
  }

  /* ---------------- DHCP ---------------- */

  function ipANumeroSeguro(ip) {
    return Red.aNumero(ip);
  }

  function numeroAIpSeguro(n) {
    return Red.aTexto(n >>> 0);
  }

  function apipaPara(idDispositivo, idInterfaz) {
    var base = 0;
    var texto = String(idDispositivo) + ":" + String(idInterfaz);
    for (var i = 0; i < texto.length; i++) {
      base = (base * 33 + texto.charCodeAt(i)) >>> 0;
    }
    var x = 1 + (base % 200);
    var y = 1 + ((base >>> 8) % 250);
    return "169.254." + x + "." + y;
  }

  function dhcpSolicitar(estado, idDispositivo, idInterfaz) {
    var cliente = buscarDispositivo(estado, idDispositivo);
    if (!cliente) {
      return {
        exito: false,
        mensajes: [],
        ip: null,
        prefijo: null,
        gateway: null,
        diagnostico: diagnosticoDe("D01", { origen: nombreDe(estado, idDispositivo), interfaz: idInterfaz })
      };
    }
    var iface = buscarInterfaz(cliente, idInterfaz);
    if (!iface) {
      return {
        exito: false,
        mensajes: [],
        ip: null,
        prefijo: null,
        gateway: null,
        diagnostico: diagnosticoDe("D01", { origen: nombreDe(estado, idDispositivo), interfaz: idInterfaz })
      };
    }
    if (!cliente.encendido || !iface.habilitada) {
      return {
        exito: false,
        mensajes: [],
        ip: null,
        prefijo: null,
        gateway: null,
        diagnostico: diagnosticoDe("D01", { origen: nombreDe(estado, idDispositivo), interfaz: idInterfaz })
      };
    }
    var enlacesCliente = enlacesDe(estado, idDispositivo, idInterfaz);
    var enlaceCliente = null;
    for (var lic = 0; lic < enlacesCliente.length; lic++) {
      if (enlacesCliente[lic] && enlacesCliente[lic].estado === "up") {
        enlaceCliente = enlacesCliente[lic];
        break;
      }
    }
    if (!enlaceCliente) {
      return {
        exito: false,
        mensajes: [{ tipo: "discover", origen: idDispositivo, destino: "broadcast" }],
        ip: null,
        prefijo: null,
        gateway: null,
        diagnostico: diagnosticoDe("D02", { origen: nombreDe(estado, idDispositivo), interfaz: idInterfaz })
      };
    }

    // DISCOVER: difusión por todo el segmento del cliente. Cada router con
    // DHCP habilitado que la recibe responde sólo si su rango pertenece a la
    // red de la interfaz por la que le llegó.
    var inundadosCliente = enlacesDelSegmento(estado, idDispositivo, idInterfaz);
    var mensajes = [{
      tipo: "discover", origen: idDispositivo, destino: "broadcast",
      difusion: true, enlaces: [], inundados: inundadosCliente
    }];
    var servidores = [];
    var vistos = [];
    var motivos = [];
    var llenos = [];
    var claves = segmentoL2(estado, idDispositivo, idInterfaz);
    for (var i = 0; i < claves.length; i++) {
      var partes = claves[i].split(":");
      var dev = buscarDispositivo(estado, partes[0]);
      if (!esRouter(dev) || !dev.encendido || !dev.dhcp || !dev.dhcp.habilitado) {
        continue;
      }
      if (vistos.indexOf(dev.id) >= 0) {
        continue;
      }
      var ifServidor = buscarInterfaz(dev, partes.slice(1).join(":"));
      // Por un puerto del bridge atiende el bridge, que es el que tiene la IP.
      if (ifServidor && ifServidor.enBridge && tieneBridge(dev)) {
        ifServidor = buscarInterfaz(dev, ID_BRIDGE);
      }
      if (!ifServidor || !ifServidor.habilitada) {
        continue;
      }
      vistos.push(dev.id);
      var chequeo = poolAtiende(estado, dev, ifServidor);
      if (!chequeo.ok) {
        motivos.push(chequeo.motivo);
        continue;
      }
      var ipOfrecida = ipLibreEnPool(estado, dev, chequeo.rango, idDispositivo, idInterfaz, iface.ip);
      if (!ipOfrecida) {
        llenos.push(nombreDe(estado, dev.id));
        continue;
      }
      servidores.push({ dispositivo: dev, interfaz: ifServidor, ip: ipOfrecida });
    }

    if (servidores.length === 0) {
      // Si hay un servidor al que la red óptica no deja llegar, el problema es la señal.
      var equipos = Object.keys(estado.porDispositivo);
      for (var os = 0; os < equipos.length; os++) {
        var candidato = estado.porDispositivo[equipos[os]];
        if (!esRouter(candidato) || !candidato.encendido || !candidato.dhcp || !candidato.dhcp.habilitado) { continue; }
        for (var op = 0; op < candidato.interfaces.length; op++) {
          var optico = candidato.interfaces[op].ip
            ? problemaPonEnCamino(estado, idDispositivo, idInterfaz, candidato.id, candidato.interfaces[op].id) : null;
          if (optico) {
            return {
              exito: false, mensajes: mensajes, ip: null, prefijo: null, gateway: null, servidor: null, avisos: [],
              diagnostico: diagnosticoDe(optico.codigo, optico.ctx)
            };
          }
        }
      }
      var apipa = apipaPara(idDispositivo, idInterfaz);
      liberarConcesiones(estado, idDispositivo, idInterfaz);
      iface.ip = apipa;
      iface.prefijo = 16;
      iface.modo = "dhcp";
      cliente.gateway = null;
      var ctx = llenos.length ? { servidor: llenos[0] } : (motivos.length ? { motivo: motivos.join(" ") } : {});
      return {
        exito: false,
        mensajes: mensajes,
        ip: apipa,
        prefijo: 16,
        gateway: null,
        servidor: null,
        avisos: [],
        diagnostico: diagnosticoDe("D16", ctx)
      };
    }

    // OFFER: cada servidor que puede ofrece una dirección. El cliente pidió
    // las respuestas en difusión (todavía no tiene IP), así que también
    // inundan el segmento; el camino marcado es el que llega al cliente.
    for (var s = 0; s < servidores.length; s++) {
      var srv = servidores[s];
      mensajes.push({
        tipo: "offer", origen: srv.dispositivo.id, destino: idDispositivo,
        difusion: true, ip: srv.ip,
        enlaces: caminoL2(estado, srv.dispositivo.id, srv.interfaz.id, idDispositivo, idInterfaz),
        inundados: enlacesDelSegmento(estado, srv.dispositivo.id, srv.interfaz.id)
      });
    }

    // REQUEST: el cliente acepta la primera oferta y lo anuncia en difusión,
    // nombrando al servidor elegido para que los demás retiren la suya.
    var elegido = servidores[0];
    var cfg = elegido.dispositivo.dhcp;
    mensajes.push({
      tipo: "request", origen: idDispositivo, destino: "broadcast",
      difusion: true, ip: elegido.ip, servidor: elegido.dispositivo.id,
      enlaces: caminoL2(estado, idDispositivo, idInterfaz, elegido.dispositivo.id, elegido.interfaz.id),
      inundados: inundadosCliente
    });
    // ACK: el servidor elegido confirma la concesión.
    mensajes.push({
      tipo: "ack", origen: elegido.dispositivo.id, destino: idDispositivo,
      difusion: true, ip: elegido.ip,
      enlaces: caminoL2(estado, elegido.dispositivo.id, elegido.interfaz.id, idDispositivo, idInterfaz),
      inundados: enlacesDelSegmento(estado, elegido.dispositivo.id, elegido.interfaz.id)
    });

    liberarConcesiones(estado, idDispositivo, idInterfaz);
    if (!estado.concesiones[elegido.dispositivo.id]) {
      estado.concesiones[elegido.dispositivo.id] = {};
    }
    estado.concesiones[elegido.dispositivo.id][elegido.ip] = { cliente: idDispositivo, interfaz: idInterfaz, mac: iface.mac };
    iface.ip = elegido.ip;
    iface.prefijo = cfg.prefijo;
    iface.modo = "dhcp";
    cliente.gateway = cfg.gateway || null;
    return {
      exito: true,
      mensajes: mensajes,
      ip: elegido.ip,
      prefijo: cfg.prefijo,
      gateway: cfg.gateway || null,
      servidor: elegido.dispositivo.id,
      avisos: avisosPool(estado, elegido.dispositivo, elegido.interfaz),
      diagnostico: null
    };
  }

  // Rango de un servidor en números, o null si está mal cargado.
  function rangoDhcp(cfg) {
    var desde = ipANumeroSeguro(cfg.desde);
    var hasta = ipANumeroSeguro(cfg.hasta);
    if (desde === null || hasta === null || desde > hasta || !prefijoValido(cfg.prefijo)) {
      return null;
    }
    return { desde: desde, hasta: hasta };
  }

  // Un router atiende DHCP por una interfaz sólo si su rango está bien
  // cargado y pertenece a la red de esa interfaz.
  function poolAtiende(estado, router, iface) {
    var cfg = router.dhcp;
    var nombre = nombreDe(estado, router.id);
    var rango = rangoDhcp(cfg);
    if (!rango) {
      return {
        ok: false,
        motivo: nombre + " tiene el servidor DHCP habilitado, pero su rango (" + valor(cfg.desde, "?") + " – " +
          valor(cfg.hasta, "?") + " /" + valor(cfg.prefijo, "?") + ") está mal cargado."
      };
    }
    if (!iface.ip || !prefijoValido(iface.prefijo)) {
      return {
        ok: false,
        motivo: nombre + " tiene el servidor DHCP habilitado, pero su interfaz " + iface.id +
          " no tiene dirección IP: no sabe qué red atiende por ahí."
      };
    }
    if (!Red.mismaRed(cfg.desde, iface.ip, iface.prefijo) || !Red.mismaRed(cfg.hasta, iface.ip, iface.prefijo)) {
      return {
        ok: false,
        motivo: nombre + " tiene el servidor DHCP habilitado, pero su rango (" + cfg.desde + " – " + cfg.hasta +
          ") no pertenece a la red de su interfaz " + iface.id + " (" + Red.direccionDeRed(iface.ip, iface.prefijo) +
          "/" + iface.prefijo + "), así que no responde en esta red."
      };
    }
    return { ok: true, rango: rango };
  }

  // Primera dirección libre del rango. Si el cliente ya tiene una del rango
  // que nadie más usa (una renovación), se le ofrece la misma.
  function ipLibreEnPool(estado, router, rango, idCliente, idIfCliente, ipActual) {
    var concesiones = estado.concesiones[router.id] || {};
    function ocupada(ipTexto) {
      var c = concesiones[ipTexto];
      if (c && !(c.cliente === idCliente && c.interfaz === idIfCliente)) {
        return true;
      }
      var duenos = configuradosConIp(estado, ipTexto);
      for (var d = 0; d < duenos.length; d++) {
        if (duenos[d].dispositivo.id === idCliente && duenos[d].interfaz.id === idIfCliente) {
          continue;
        }
        return true;
      }
      return false;
    }
    var actual = ipActual ? ipANumeroSeguro(ipActual) : null;
    if (actual !== null && actual >= rango.desde && actual <= rango.hasta && !ocupada(ipActual)) {
      return ipActual;
    }
    for (var n = rango.desde; n <= rango.hasta; n++) {
      var textoIp = numeroAIpSeguro(n);
      if (!ocupada(textoIp)) {
        return textoIp;
      }
    }
    return null;
  }

  // Un cliente tiene a lo sumo una concesión por interfaz: al pedir de nuevo
  // se suelta la anterior, sea del servidor que sea.
  function liberarConcesiones(estado, idCliente, idIfCliente) {
    var routers = Object.keys(estado.concesiones);
    for (var r = 0; r < routers.length; r++) {
      var tabla = estado.concesiones[routers[r]];
      var ips = Object.keys(tabla);
      for (var k = 0; k < ips.length; k++) {
        if (tabla[ips[k]].cliente === idCliente && tabla[ips[k]].interfaz === idIfCliente) {
          delete tabla[ips[k]];
        }
      }
    }
  }

  // Lo que un servidor real entregaría igual, pero deja al cliente mal
  // configurado: se avisa sin cortar el DORA.
  function avisosPool(estado, router, iface) {
    var cfg = router.dhcp;
    var nombre = nombreDe(estado, router.id);
    var avisos = [];
    var red = Red.direccionDeRed(cfg.desde, cfg.prefijo) + "/" + cfg.prefijo;
    if (!cfg.gateway) {
      avisos.push(nombre + " no entrega puerta de enlace: el equipo sólo podrá hablar dentro de su red.");
    } else if (!Red.mismaRed(cfg.gateway, cfg.desde, cfg.prefijo)) {
      avisos.push("La puerta de enlace " + cfg.gateway + " que entrega " + nombre + " no está en la red " + red +
        ": el equipo no podrá salir de su red.");
    }
    if (iface && prefijoValido(iface.prefijo) && iface.prefijo !== cfg.prefijo) {
      avisos.push(nombre + " entrega el prefijo /" + cfg.prefijo + ", pero la red de su interfaz " + iface.id +
        " es /" + iface.prefijo + ".");
    }
    return avisos;
  }

  // Las concesiones se deducen de la topología: cada interfaz en modo DHCP
  // con una dirección que un servidor de su segmento atiende tiene concesión
  // de ese servidor. Así sobreviven a reconstruir el estado y a exportar.
  function reconstruirConcesiones(estado) {
    var ids = Object.keys(estado.porDispositivo);
    for (var i = 0; i < ids.length; i++) {
      var dev = estado.porDispositivo[ids[i]];
      if (esRouter(dev) || esConmutador(dev)) {
        continue;
      }
      for (var j = 0; j < dev.interfaces.length; j++) {
        var iface = dev.interfaces[j];
        if (iface.modo !== "dhcp" || !iface.ip || Red.clasificar(iface.ip) === "apipa") {
          continue;
        }
        var n = ipANumeroSeguro(iface.ip);
        var claves = segmentoL2(estado, dev.id, iface.id);
        for (var k = 0; k < claves.length; k++) {
          var partes = claves[k].split(":");
          var router = buscarDispositivo(estado, partes[0]);
          if (!esRouter(router) || !router.dhcp || !router.dhcp.habilitado) {
            continue;
          }
          var chequeo = poolAtiende(estado, router, buscarInterfaz(router, partes.slice(1).join(":")) || {});
          if (!chequeo.ok || n === null || n < chequeo.rango.desde || n > chequeo.rango.hasta) {
            continue;
          }
          if (!estado.concesiones[router.id]) {
            estado.concesiones[router.id] = {};
          }
          if (!estado.concesiones[router.id][iface.ip]) {
            estado.concesiones[router.id][iface.ip] = { cliente: dev.id, interfaz: iface.id, mac: iface.mac };
          }
          break;
        }
      }
    }
  }

  // Avisos de configuración de un servidor DHCP, para mostrarlos en su panel
  // antes de que algún cliente pida: el rango tiene que caer en la red de
  // alguna de sus interfaces, y lo que entrega tiene que tener sentido.
  function avisosServidorDhcp(estado, idRouter) {
    var router = buscarDispositivo(estado, idRouter);
    if (!router || !router.dhcp || !router.dhcp.habilitado) {
      return [];
    }
    for (var i = 0; i < router.interfaces.length; i++) {
      var chequeo = poolAtiende(estado, router, router.interfaces[i]);
      if (chequeo.ok) {
        return avisosPool(estado, router, router.interfaces[i]);
      }
      if (!rangoDhcp(router.dhcp)) {
        return [chequeo.motivo];
      }
    }
    return [nombreDe(estado, idRouter) + " tiene el servidor DHCP habilitado, pero su rango (" + router.dhcp.desde +
      " – " + router.dhcp.hasta + ") no pertenece a la red de ninguna de sus interfaces: no va a responder a nadie."];
  }

  /* ---------------- Tablas ---------------- */

  function tablaArp(estado, idDispositivo) {
    var tabla = estado.arp[idDispositivo] || [];
    var copia = [];
    for (var i = 0; i < tabla.length; i++) {
      if (tabla[i].vence >= estado.ahora) {
        copia.push({ ip: tabla[i].ip, mac: tabla[i].mac, vence: tabla[i].vence });
      }
    }
    return copia;
  }

  function tablaMac(estado, idSwitch) {
    var tabla = estado.mac[idSwitch] || [];
    var copia = [];
    for (var i = 0; i < tabla.length; i++) {
      if (tabla[i].vence >= estado.ahora) {
        copia.push({ mac: tabla[i].mac, puerto: tabla[i].puerto, vlan: tabla[i].vlan || VLAN_DE_FABRICA, vence: tabla[i].vence });
      }
    }
    return copia;
  }

  /* ---------------- Autopruebas ----------------
   * Topologías mínimas en memoria. Cada una arma lo justo para aislar un
   * diagnóstico, sin depender de los ejemplos de la capa 3. */

  function fabPc(id, ip, prefijo, gateway, extra) {
    extra = extra || {};
    return {
      id: id,
      tipo: "pc",
      nombre: id,
      x: extra.x !== undefined ? extra.x : 100,
      y: extra.y !== undefined ? extra.y : 100,
      encendido: extra.encendido !== undefined ? extra.encendido : true,
      interfaces: [
        {
          id: "eth0",
          nombre: "eth0",
          medio: "ethernet",
          habilitada: extra.habilitada !== undefined ? extra.habilitada : true,
          modo: extra.modo || "estatico",
          ip: ip !== undefined ? ip : null,
          prefijo: prefijo !== undefined ? prefijo : 24,
          mac: "02:00:00:00:01:" + id.slice(-2).padStart(2, "0")
        },
        {
          id: "wlan0",
          nombre: "wlan0",
          medio: "wireless",
          habilitada: false,
          modo: "estatico",
          ip: null,
          prefijo: 24,
          mac: "02:00:00:00:02:" + id.slice(-2).padStart(2, "0")
        }
      ],
      gateway: gateway !== undefined ? gateway : null,
      dns: "8.8.8.8",
      rutas: [],
      dhcp: null
    };
  }

  function fabSwitch(id, extra) {
    extra = extra || {};
    var interfaces = [];
    for (var i = 1; i <= 8; i++) {
      interfaces.push({
        id: "fa0/" + i,
        nombre: "fa0/" + i,
        medio: "ethernet",
        habilitada: true,
        modo: "estatico",
        ip: null,
        prefijo: 24,
        mac: "02:00:00:00:03:0" + i
      });
    }
    interfaces.push({
      id: "fib0", nombre: "fib0", medio: "fibra", habilitada: true,
      modo: "estatico", ip: null, prefijo: 24, mac: "02:00:00:00:03:09"
    });
    return {
      id: id, tipo: "switch-l2", nombre: id,
      x: extra.x !== undefined ? extra.x : 200,
      y: extra.y !== undefined ? extra.y : 200,
      encendido: extra.encendido !== undefined ? extra.encendido : true,
      interfaces: interfaces,
      gateway: null, dns: null, rutas: [], dhcp: null
    };
  }

  // Punto de acceso: bridge de capa 2 entre el aire (wlan0, modo ap) y el
  // cable (eth0). No enruta; la IP es sólo de gestión y puede ser nula.
  function fabAp(id, ipGestion, extra) {
    extra = extra || {};
    return {
      id: id, tipo: "ap", nombre: id,
      x: extra.x !== undefined ? extra.x : 200,
      y: extra.y !== undefined ? extra.y : 200,
      encendido: extra.encendido !== undefined ? extra.encendido : true,
      interfaces: [
        {
          id: "wlan0", nombre: "wlan0", medio: "wireless", modoRadio: "ap",
          habilitada: true, modo: "estatico",
          ip: ipGestion || null, prefijo: 24,
          mac: "02:00:00:00:05:01"
        },
        {
          id: "eth0", nombre: "eth0", medio: "ethernet", modoRadio: null,
          habilitada: true, modo: "estatico",
          ip: null, prefijo: 24,
          mac: "02:00:00:00:05:02"
        }
      ],
      gateway: null, dns: null, rutas: [], dhcp: null
    };
  }

  function fabRouter(id, bocas, rutas, extra) {
    extra = extra || {};
    // bocas: [{id, ip, prefijo, medio, modoRadio, habilitada}]
    var interfaces = [];
    for (var i = 0; i < bocas.length; i++) {
      interfaces.push({
        id: bocas[i].id,
        nombre: bocas[i].id,
        medio: bocas[i].medio || "ethernet",
        modoRadio: bocas[i].modoRadio || null,
        habilitada: bocas[i].habilitada !== undefined ? bocas[i].habilitada : true,
        modo: "estatico",
        ip: bocas[i].ip || null,
        prefijo: bocas[i].prefijo !== undefined ? bocas[i].prefijo : 24,
        mac: "02:00:00:00:04:0" + (i + 1)
      });
    }
    return {
      id: id, tipo: "router", nombre: id,
      x: extra.x !== undefined ? extra.x : 300,
      y: extra.y !== undefined ? extra.y : 200,
      encendido: extra.encendido !== undefined ? extra.encendido : true,
      interfaces: interfaces,
      gateway: null, dns: null,
      rutas: rutas || [],
      dhcp: extra.dhcp || null
    };
  }

  function fabEnlace(id, aDev, aIf, bDev, bIf, extra) {
    extra = extra || {};
    return {
      id: id,
      a: { dispositivo: aDev, interfaz: aIf },
      b: { dispositivo: bDev, interfaz: bIf },
      tipo: extra.tipo || "ethernet",
      estado: extra.estado || "up",
      velocidadMbps: 100,
      retardoMs: 1
    };
  }

  function fabTopo(dispositivos, enlaces) {
    return {
      version: 1,
      nombre: "prueba",
      dispositivos: dispositivos,
      enlaces: enlaces,
      escenario: null
    };
  }

  // Velocidad de los enlaces (SRE-1776): máximo y tope de cada puerto, y lo que negocia cada cable.
  function pruebasVelocidad(comparar) {
    function puerto(disp, id) { return disp.interfaces.filter(function (f) { return f.id === id; })[0]; }
    function hub(id) { var h = fabSwitch(id); h.modelo = "hub"; h.interfaces.pop(); return h; }
    function pc(id, tope) {
      var d = fabPc(id, null, 24, null);
      if (tope !== undefined) { d.interfaces[0].velocidadMbps = tope; }
      return d;
    }
    function camara(id) { var d = fabPc(id, null, 24, null); d.tipo = "camara"; return d; }
    function fibra(id, tipo, modelo, puertos) {
      return { id: id, tipo: tipo, modelo: modelo, nombre: id, x: 0, y: 0, encendido: true, gateway: null, dns: null, rutas: [], dhcp: null,
        interfaces: puertos.map(function (p) { return { id: p[0], nombre: p[0], medio: p[1], habilitada: true, modo: "estatico", ip: null, prefijo: 24, mac: null }; }) };
    }
    function olt() { return fibra("olt", "switch-l2", "olt", [["up1", "ethernet"], ["pon0", "fibra"]]); }
    function ont() { return fibra("ont", "router", "ont", [["pon0", "fibra"], ["lan1", "ethernet"]]); }
    function splitter() { return fibra("spl", "splitter", undefined, [["in", "fibra"], ["out1", "fibra"], ["out2", "fibra"]]); }
    function router(id) { return fabRouter(id, [{ id: "g0/0" }, { id: "g0/1" }, { id: "fib0", medio: "fibra" }, { id: "wlan0", medio: "wireless" }]); }

    var sw = fabSwitch("sw1"), r1 = router("r1"), h1 = hub("h1");
    comparar("velocidad: máximo del cobre de switch, hub, cámara, PC, router y subida de la OLT",
      [maximoPuerto(sw, puerto(sw, "fa0/1")), maximoPuerto(h1, puerto(h1, "fa0/1")), maximoPuerto(camara("c1"), puerto(camara("c1"), "eth0")),
        maximoPuerto(pc("p1"), puerto(pc("p1"), "eth0")), maximoPuerto(r1, puerto(r1, "g0/0")), maximoPuerto(olt(), puerto(olt(), "up1"))],
      [100, 100, 100, 1000, 1000, 1000]);
    comparar("velocidad: la fibra que no es GPON llega a 1000",
      [maximoPuerto(sw, puerto(sw, "fib0")), maximoPuerto(r1, puerto(r1, "fib0"))], [1000, 1000]);
    comparar("velocidad: la radio llega a 54 de fábrica; sin máximo los puertos GPON, el splitter y los puertos virtuales",
      [maximoPuerto(r1, puerto(r1, "wlan0")), maximoPuerto(olt(), puerto(olt(), "pon0")), maximoPuerto(ont(), puerto(ont(), "pon0")),
        maximoPuerto(splitter(), puerto(splitter(), "in")), maximoPuerto(r1, { id: "bridge", medio: "bridge" }),
        maximoPuerto(r1, { id: "g0/0.10", medio: "vlan" })],
      [54, null, null, null, null, null]);
    comparar("velocidad: se elige tope en cobre, no en fibra, hub ni radio",
      [puedeElegir(sw, puerto(sw, "fa0/1")), puedeElegir(r1, puerto(r1, "g0/0")), puedeElegir(r1, puerto(r1, "fib0")),
        puedeElegir(h1, puerto(h1, "fa0/1")), puedeElegir(r1, puerto(r1, "wlan0"))],
      [true, true, false, false, false]);
    function con(disp, id, tope) { var d = JSON.parse(JSON.stringify(disp)); puerto(d, id).velocidadMbps = tope; return velocidadPuerto(d, puerto(d, id)); }
    comparar("velocidad: el tope baja la del puerto; uno mayor o igual, o en un puerto sin selector, no hace nada",
      [velocidadPuerto(r1, puerto(r1, "g0/0")), con(r1, "g0/0", 100), con(r1, "g0/0", 10), con(sw, "fa0/1", 1000), con(sw, "fa0/1", 100),
        con(r1, "fib0", 10), con(h1, "fa0/1", 10), con(r1, "wlan0", 10)],
      [1000, 100, 10, 100, 100, 1000, 100, 54]);

    function red(dispositivos, enlaces) { return fabTopo(dispositivos, enlaces); }
    function uno(dispositivos, enlace) { return velocidades(red(dispositivos, [enlace]))[enlace.id]; }
    comparar("velocidad: gigabit en las dos puntas, empate sin quien limite",
      uno([router("r1"), router("r2")], fabEnlace("l1", "r1", "g0/0", "r2", "g0/0")),
      { clase: "negociada", medio: "ethernet", mbps: 1000, nominal: 1000, hub: false, limitan: [] });
    comparar("velocidad: limita el switch, no el 100 que trae el cable",
      uno([pc("p1"), fabSwitch("sw1")], fabEnlace("l1", "p1", "eth0", "sw1", "fa0/1")),
      { clase: "negociada", medio: "ethernet", mbps: 100, nominal: 100, hub: false, limitan: [{ dispositivo: "sw1", interfaz: "fa0/1", tope: false, medio: "ethernet", capacidad: 100 }] });
    comparar("velocidad: limita un tope elegido",
      uno([pc("p1"), pc("p2", 10)], fabEnlace("l1", "p1", "eth0", "p2", "eth0")),
      { clase: "negociada", medio: "ethernet", mbps: 10, nominal: 10, hub: false, limitan: [{ dispositivo: "p2", interfaz: "eth0", tope: true, medio: "ethernet", capacidad: 1000 }] });
    function caso(cambiar) {
      var t = red([pc("p1"), fabSwitch("sw1")], [fabEnlace("l1", "p1", "eth0", "sw1", "fa0/1")]);
      cambiar(t);
      var v = velocidades(t).l1;
      return [v.clase, v.mbps, v.nominal];
    }
    comparar("velocidad: cortado, apagado o con un puerto deshabilitado no hay enlace, pero sí lo que daría",
      [caso(function (t) { t.enlaces[0].estado = "down"; }), caso(function (t) { t.dispositivos[1].encendido = false; }),
        caso(function (t) { t.dispositivos[0].interfaces[0].habilitada = false; })],
      [["sin-enlace", null, 100], ["sin-enlace", null, 100], ["sin-enlace", null, 100]]);
    var gpon = red([olt(), splitter(), ont(), pc("p1")],
      [fabEnlace("f1", "olt", "pon0", "spl", "in", { tipo: "fibra" }), fabEnlace("f2", "spl", "out1", "ont", "pon0", { tipo: "fibra" }),
        fabEnlace("f3", "ont", "lan1", "p1", "eth0")]);
    var g = velocidades(gpon);
    comparar("velocidad: los cables GPON no negocian y el de la casa sí",
      [g.f1.clase, g.f1.mbps, g.f2.clase, g.f3.clase, g.f3.mbps], ["gpon", null, "gpon", "negociada", 1000]);
    comparar("velocidad: la regla de cable GPON",
      [esCablePon(gpon, gpon.enlaces[0]), esCablePon(gpon, gpon.enlaces[1]), esCablePon(gpon, gpon.enlaces[2])], [true, true, false]);
    gpon.enlaces[1].estado = "down";
    comparar("velocidad: un cable GPON cortado no tiene enlace", [velocidades(gpon).f2.clase, velocidades(gpon).f1.clase], ["sin-enlace", "gpon"]);
    gpon.dispositivos[1].encendido = false;
    gpon.enlaces[1].estado = "up";
    comparar("velocidad: el splitter es pasivo y no se apaga", velocidades(gpon).f2.clase, "gpon");

    // Un hub con tres PC (una con tope de 10) y subida a un switch, que tiene otra PC.
    function conHub() {
      return red([hub("h1"), pc("p1"), pc("p2"), pc("p3", 10), fabSwitch("sw1"), pc("p4")],
        [fabEnlace("a", "p1", "eth0", "h1", "fa0/1"), fabEnlace("b", "p2", "eth0", "h1", "fa0/2"), fabEnlace("c", "p3", "eth0", "h1", "fa0/3"),
          fabEnlace("u", "h1", "fa0/8", "sw1", "fa0/1"), fabEnlace("d", "p4", "eth0", "sw1", "fa0/2")]);
    }
    function mbps(t, ids) { var v = velocidades(t); return ids.map(function (id) { return v[id].mbps; }); }
    comparar("velocidad: el hub entero anda a la del más lento y el switch corta el efecto",
      mbps(conHub(), ["a", "b", "c", "u", "d"]), [10, 10, 10, 10, 100]);
    var porHub = velocidades(conHub());
    comparar("velocidad: en el hub se nombra al que frena",
      [porHub.a.hub, porHub.u.hub, porHub.d.hub, porHub.a.limitan, porHub.a.nominal],
      [true, true, false, [{ dispositivo: "p3", interfaz: "eth0", tope: true, medio: "ethernet", capacidad: 1000 }], 100]);
    var cortado = conHub();
    cortado.enlaces[2].estado = "down";
    var v2 = velocidades(cortado);
    comparar("velocidad: el cable lento cortado ya no frena y, si sólo limita el hub, no se nombra a nadie",
      [mbps(cortado, ["a", "b", "u"]), v2.a.limitan, v2.c.clase, v2.c.nominal], [[100, 100, 100], [], "sin-enlace", 10]);
    var cadena = red([hub("h1"), hub("h2"), pc("p1"), pc("p2", 10)],
      [fabEnlace("a", "p1", "eth0", "h1", "fa0/1"), fabEnlace("u", "h1", "fa0/8", "h2", "fa0/8"), fabEnlace("b", "p2", "eth0", "h2", "fa0/1")]);
    comparar("velocidad: dos hubs encadenados son un solo medio", mbps(cadena, ["a", "u", "b"]), [10, 10, 10]);
    cadena.enlaces[1].estado = "down";
    comparar("velocidad: sin la unión, cada hub por su lado", mbps(cadena, ["a", "b"]), [100, 10]);
    var original = conHub(), antes = JSON.stringify(original);
    velocidades(original);
    comparar("velocidad: calcularla no cambia la red", JSON.stringify(original) === antes, true);

    // Capacidad elegida de cada puerto (SRE-1777): tecnología del cobre, módulo de la fibra y estándar del Wi-Fi.
    function cap(disp, id, maximo, tope) {
      var d = JSON.parse(JSON.stringify(disp)), p = puerto(d, id);
      if (maximo !== undefined) { p.maxMbps = maximo; }
      if (tope !== undefined) { p.velocidadMbps = tope; }
      return d;
    }
    function maximoDe(d, id) { return maximoPuerto(d, puerto(d, id)); }
    comparar("velocidad: la capacidad de fábrica de cada puerto",
      [capacidadDeFabrica(sw, puerto(sw, "fa0/1")), capacidadDeFabrica(h1, puerto(h1, "fa0/1")), capacidadDeFabrica(camara("c1"), puerto(camara("c1"), "eth0")),
        capacidadDeFabrica(pc("p1"), puerto(pc("p1"), "eth0")), capacidadDeFabrica(r1, puerto(r1, "g0/0")), capacidadDeFabrica(olt(), puerto(olt(), "up1")),
        capacidadDeFabrica(sw, puerto(sw, "fib0")), capacidadDeFabrica(r1, puerto(r1, "fib0")), capacidadDeFabrica(r1, puerto(r1, "wlan0"))],
      [100, 100, 100, 1000, 1000, 1000, 1000, 1000, 54]);
    comparar("velocidad: sin capacidad de fábrica los puertos GPON, el splitter y los virtuales",
      [capacidadDeFabrica(olt(), puerto(olt(), "pon0")), capacidadDeFabrica(ont(), puerto(ont(), "pon0")), capacidadDeFabrica(splitter(), puerto(splitter(), "in")),
        capacidadDeFabrica(r1, { id: "bridge", medio: "bridge" })], [null, null, null, null]);
    comparar("velocidad: la tecnología elegida cambia la capacidad del cobre",
      [maximoDe(cap(pc("p1"), "eth0", 10000), "eth0"), maximoDe(cap(pc("p1"), "eth0", 2500), "eth0"), maximoDe(cap(pc("p1"), "eth0", 100), "eth0"),
        maximoDe(cap(sw, "fa0/1", 1000), "fa0/1"), maximoDe(cap(olt(), "up1", 10000), "up1"), maximoDe(cap(camara("c1"), "eth0", 5000), "eth0")],
      [10000, 2500, 100, 1000, 10000, 5000]);
    comparar("velocidad: el módulo elegido cambia la capacidad de la fibra",
      [maximoDe(cap(r1, "fib0", 10000), "fib0"), maximoDe(cap(r1, "fib0", 1000), "fib0"), maximoDe(cap(sw, "fib0", 10000), "fib0")], [10000, 1000, 10000]);
    comparar("velocidad: el estándar elegido cambia la capacidad del Wi-Fi",
      [maximoDe(cap(r1, "wlan0", 867), "wlan0"), maximoDe(cap(r1, "wlan0", 11), "wlan0"), maximoDe(cap(r1, "wlan0", 1201), "wlan0")], [867, 11, 1201]);
    comparar("velocidad: un valor de otro medio, o inventado, no cuenta",
      [maximoDe(cap(pc("p1"), "eth0", 867), "eth0"), maximoDe(cap(r1, "fib0", 2500), "fib0"), maximoDe(cap(r1, "wlan0", 1000), "wlan0"),
        maximoDe(cap(pc("p1"), "eth0", 25), "eth0"), maximoDe(cap(pc("p1"), "eth0", null), "eth0")],
      [1000, 1000, 54, 1000, 1000]);
    comparar("velocidad: un hub anda a 100 y un puerto GPON o de splitter no tiene capacidad, elijan lo que elijan",
      [maximoDe(cap(h1, "fa0/1", 10000), "fa0/1"), maximoDe(cap(olt(), "pon0", 10000), "pon0"), maximoDe(cap(splitter(), "in", 10000), "in")], [100, null, null]);
    comparar("velocidad: se elige la capacidad en cobre, fibra y Wi-Fi, no en un hub ni en un puerto GPON o virtual",
      [puedeElegirCapacidad(sw, puerto(sw, "fa0/1")), puedeElegirCapacidad(r1, puerto(r1, "fib0")), puedeElegirCapacidad(r1, puerto(r1, "wlan0")),
        puedeElegirCapacidad(h1, puerto(h1, "fa0/1")), puedeElegirCapacidad(olt(), puerto(olt(), "pon0")), puedeElegirCapacidad(r1, { id: "bridge", medio: "bridge" })],
      [true, true, true, false, false, false]);
    comparar("velocidad: el tope sigue siendo sólo del cobre fuera de un hub",
      [puedeElegir(sw, puerto(sw, "fa0/1")), puedeElegir(r1, puerto(r1, "fib0")), puedeElegir(r1, puerto(r1, "wlan0")), puedeElegir(h1, puerto(h1, "fa0/1"))],
      [true, false, false, false]);
    function anuncia(disp, id, maximo, tope) { var d = cap(disp, id, maximo, tope); return velocidadPuerto(d, puerto(d, id)); }
    comparar("velocidad: el tope va de 10 Mbps a 5 Gbps y baja la capacidad; uno igual o mayor no hace nada",
      [anuncia(pc("p1"), "eth0", 10000, 5000), anuncia(pc("p1"), "eth0", 10000, 10000), anuncia(pc("p1"), "eth0", 10000, 10),
        anuncia(pc("p1"), "eth0", undefined, 2500), anuncia(sw, "fa0/1", 1000, 100), anuncia(sw, "fa0/1", undefined, 1000)],
      [5000, 10000, 10, 1000, 100, 100]);
    comparar("velocidad: la fibra y el Wi-Fi no llevan tope",
      [anuncia(r1, "fib0", 10000, 100), anuncia(r1, "wlan0", 300, 10), anuncia(r1, "wlan0")], [10000, 300, 54]);

    function conCapacidad(a, b) { return uno([cap(pc("p1"), "eth0", a), cap(pc("p2"), "eth0", b)], fabEnlace("l1", "p1", "eth0", "p2", "eth0")); }
    comparar("velocidad: de 10 Gigabit a 2,5 Gigabit anda a 2,5 y lo limita el de 2,5",
      conCapacidad(10000, 2500),
      { clase: "negociada", medio: "ethernet", mbps: 2500, nominal: 2500, hub: false, limitan: [{ dispositivo: "p2", interfaz: "eth0", tope: false, medio: "ethernet", capacidad: 2500 }] });
    comparar("velocidad: dos de 10 Gigabit empatan", conCapacidad(10000, 10000).limitan, []);
    comparar("velocidad: un tope de 5 Gbps en un puerto de 10 Gigabit limita y se dice que es un tope",
      uno([cap(pc("p1"), "eth0", 10000, 5000), cap(pc("p2"), "eth0", 10000)], fabEnlace("l1", "p1", "eth0", "p2", "eth0")).limitan,
      [{ dispositivo: "p1", interfaz: "eth0", tope: true, medio: "ethernet", capacidad: 10000 }]);
    comparar("velocidad: un switch gigabit con una PC gigabit anda a 1 Gbps, y uno de fábrica a 100",
      [uno([pc("p1"), cap(fabSwitch("sw1"), "fa0/1", 1000)], fabEnlace("l1", "p1", "eth0", "sw1", "fa0/1")).mbps,
        uno([pc("p1"), fabSwitch("sw1")], fabEnlace("l1", "p1", "eth0", "sw1", "fa0/1")).mbps], [1000, 100]);
    function entreFibras(a, b) {
      return uno([cap(router("r1"), "fib0", a), cap(router("r2"), "fib0", b)], fabEnlace("l1", "r1", "fib0", "r2", "fib0", { tipo: "fibra" }));
    }
    comparar("velocidad: la fibra con módulos de 10 Gbps anda a 10 Gbps; con uno de 1 Gbps, a 1 Gbps",
      [entreFibras(10000, 10000).mbps, entreFibras(10000, undefined).mbps, entreFibras(10000, undefined).medio, entreFibras(10000, undefined).limitan],
      [10000, 1000, "fibra", [{ dispositivo: "r2", interfaz: "fib0", tope: false, medio: "fibra", capacidad: 1000 }]]);
    function porAire(a, b, dato) {
      var cable = fabEnlace("w1", "r1", "wlan0", "r2", "wlan0", { tipo: "wireless" });
      if (dato === undefined) { delete cable.velocidadMbps; } else { cable.velocidadMbps = dato; }
      return uno([cap(router("r1"), "wlan0", a), cap(router("r2"), "wlan0", b)], cable);
    }
    comparar("velocidad: un cliente 802.11n con un AP 802.11ac anda a 300 y lo limita el cliente",
      porAire(867, 300),
      { clase: "negociada", medio: "wireless", mbps: 300, nominal: 300, hub: false, limitan: [{ dispositivo: "r2", interfaz: "wlan0", tope: false, medio: "wireless", capacidad: 300 }] });
    comparar("velocidad: sin elegir estándar el Wi-Fi anda a 54, falte o sobre el dato del cable",
      [porAire(undefined, undefined, undefined).mbps, porAire(undefined, undefined, 300).mbps, porAire(undefined, undefined, 54).limitan], [54, 54, []]);
    function wifi(cambiar) {
      var t = red([router("r1"), router("r2")], [fabEnlace("w1", "r1", "wlan0", "r2", "wlan0", { tipo: "wireless" })]);
      cambiar(t);
      var v = velocidades(t).w1;
      return [v.clase, v.mbps, v.nominal];
    }
    comparar("velocidad: un Wi-Fi cortado, apagado o con una radio deshabilitada no tiene enlace",
      [wifi(function (t) { t.enlaces[0].estado = "down"; }), wifi(function (t) { t.dispositivos[1].encendido = false; }),
        wifi(function (t) { puerto(t.dispositivos[0], "wlan0").habilitada = false; })],
      [["sin-enlace", null, 54], ["sin-enlace", null, 54], ["sin-enlace", null, 54]]);
    var hubGigabit = red([hub("h1"), cap(pc("p1"), "eth0", 10000), pc("p2")],
      [fabEnlace("a", "p1", "eth0", "h1", "fa0/1"), fabEnlace("b", "p2", "eth0", "h1", "fa0/2")]);
    hubGigabit.dispositivos[0].interfaces.forEach(function (f) { f.maxMbps = 10000; });
    comparar("velocidad: el hub anda a 100 aunque sus puertos digan otra cosa, y no se nombra a nadie",
      [velocidades(hubGigabit).a.mbps, velocidades(hubGigabit).b.mbps, velocidades(hubGigabit).a.limitan], [100, 100, []]);
    comparar("velocidad: la subida de la OLT de 10 Gigabit con una PC de 10 Gigabit anda a 10 Gbps",
      uno([cap(olt(), "up1", 10000), cap(pc("p1"), "eth0", 10000)], fabEnlace("l1", "olt", "up1", "p1", "eth0")).mbps, 10000);
  }

  // Guía de configuración y diagnóstico del equipo apagado.
  function pruebasGuia(comparar) {
    function red(cambios) {
      var pc = fabPc("pc1", "192.168.10.10", 24, "192.168.10.1"); pc.dns = "8.8.8.8";
      var r1 = fabRouter("r1", [{ id: "g0/0", ip: "192.168.10.1", prefijo: 24 }, { id: "g0/1", ip: "200.45.7.2", prefijo: 30 }],
        [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }]);
      r1.interfaces[1].nat = true;
      var nube = { id: "nube", tipo: "internet", nombre: "Internet-1", x: 300, y: 0, encendido: true,
        interfaces: [{ id: "eth0", nombre: "eth0", medio: "ethernet", habilitada: true, modo: "estatico", ip: "200.45.7.1", prefijo: 30, mac: "02:00:00:00:09:01" }],
        gateway: null, dns: null, rutas: [], dhcp: null };
      var topo = fabTopo([pc, r1, nube], [fabEnlace("l1", "pc1", "eth0", "r1", "g0/0"), fabEnlace("l2", "r1", "g0/1", "nube", "eth0")]);
      if (cambios) { cambios(topo, pc, r1, nube); }
      return topo;
    }
    function resumen(topo, id) {
      return guiaDeEquipo(topo, id).map(function (p) { return p.id + (p.hecho ? "+" : (p.opcional ? "?" : "-")); }).join(" ");
    }
    comparar("guía: PC completa", resumen(red(), "pc1"), "cable+ ip+ gateway+ dns+");
    comparar("guía: PC recién agregada", resumen(red(function (t, pc) {
      t.enlaces.shift(); pc.interfaces[0].ip = null; pc.gateway = null; pc.dns = null;
    }), "pc1"), "cable- ip- gateway? dns?");
    comparar("guía: puerta de enlace fuera de la red", resumen(red(function (t, pc) { pc.gateway = "10.0.0.1"; }), "pc1"), "cable+ ip+ gateway- dns+");
    comparar("guía: router hacia internet completo", resumen(red(), "r1"), "cable+ if-g0/0+ if-g0/1+ ruta+ nat-g0/1+");
    comparar("guía: router sin ruta ni NAT", resumen(red(function (t, pc, r1) { r1.rutas = []; delete r1.interfaces[1].nat; }), "r1"),
      "cable+ if-g0/0+ if-g0/1+ ruta- nat-g0/1-");
    comparar("guía: router sin internet, las rutas son opcionales", resumen(red(function (t, pc, r1) { t.enlaces.pop(); r1.rutas = []; }), "r1"),
      "cable+ if-g0/0+ ruta?");
    comparar("guía: nube completa", resumen(red(), "nube"), "cable+ ip+");
    [["sin IP", null, 30, /necesita una IP/], ["con la IP del router", "200.45.7.2", 30, /misma IP que g0\/1 de/],
      ["con otra máscara", "200.45.7.1", 24, /máscara/], ["en otra red", "200.45.7.9", 30, /No está en la misma red/]].forEach(function (c) {
      var p = guiaDeEquipo(red(function (t, pc, r1, nube) { nube.interfaces[0].ip = c[1]; nube.interfaces[0].prefijo = c[2]; }), "nube")[1];
      comparar("guía: nube " + c[0], [p.hecho, c[3].test(p.motivo), /\d+\.\d+\.\d+\.\d+/.test(p.motivo)], [false, true, false]);
    });
    comparar("guía: un equipo apagado empieza por encenderlo", resumen(red(function (t, pc, r1, nube) { nube.encendido = false; }), "nube"),
      "encendido- cable+ ip+");
    comparar("guía: equipo inexistente", guiaDeEquipo(red(), "nadie"), []);

    function pasoDe(topo, id, paso) { return guiaDeEquipo(topo, id).filter(function (p) { return p.id === paso; })[0] || null; }
    var apipa = pasoDe(red(function (t, pc) { pc.interfaces[0].ip = "169.254.3.4"; pc.interfaces[0].prefijo = 16; pc.interfaces[0].modo = "dhcp"; }), "pc1", "ip");
    comparar("guía: una dirección de autoconfiguración no cuenta", [apipa.hecho, /ningún servidor/.test(apipa.motivo)], [false, true]);
    comparar("guía: la puerta de enlace del router vale como ruta por defecto",
      pasoDe(red(function (t, pc, r1) { r1.rutas = []; r1.gateway = "200.45.7.1"; }), "r1", "ruta").hecho, true);
    comparar("guía: una puerta de enlace fuera de sus redes no vale como ruta",
      pasoDe(red(function (t, pc, r1) { r1.rutas = []; r1.gateway = "10.0.0.1"; }), "r1", "ruta").hecho, false);
    comparar("guía: la puerta de enlace en la red de otra interfaz del equipo vale", pasoDe(red(function (t, pc) {
      pc.interfaces.push({ id: "wlan0", nombre: "wlan0", medio: "wireless", habilitada: true, modo: "estatico", ip: "10.0.0.10", prefijo: 24, mac: "02:00:00:00:0a:0a" });
      pc.gateway = "10.0.0.1";
    }), "pc1", "gateway").hecho, true);
    // La nube cableada a un puerto del bridge: la dirección es la del bridge.
    function conBridge(cambios) {
      return red(function (t, pc, r1, nube) {
        r1.bridge = { ip: "200.45.7.2", prefijo: 30 };
        r1.interfaces[1].enBridge = true; r1.interfaces[1].ip = null; delete r1.interfaces[1].nat;
        if (cambios) { cambios(t, pc, r1, nube); }
      });
    }
    comparar("guía: nube contra el bridge, bien", pasoDe(conBridge(), "nube", "ip").hecho, true);
    var repetida = pasoDe(conBridge(function (t, pc, r1, nube) { nube.interfaces[0].ip = "200.45.7.2"; }), "nube", "ip");
    comparar("guía: nube con la IP del bridge", [repetida.hecho, /misma IP que el bridge de/.test(repetida.motivo)], [false, true]);
    comparar("guía: internet por un puerto del bridge pide ruta y sacarlo del bridge",
      [resumen(conBridge(function (t, pc, r1) { r1.rutas = []; }), "r1"), (pasoDe(conBridge(), "r1", "nat-g0/1") || {}).titulo],
      ["cable+ if-g0/0+ if-bridge+ ruta- nat-g0/1-", "Sacar g0/1 del bridge"]);
    comparar("guía: un puerto del bridge deshabilitado se pide habilitar",
      (pasoDe(conBridge(function (t, pc, r1) { r1.interfaces[1].habilitada = false; }), "r1", "if-g0/1") || {}).titulo, "Habilitar g0/1");
    var ap = fabTopo([{ id: "ap1", tipo: "ap", nombre: "AP-1", x: 0, y: 0, encendido: true, interfaces: [
      { id: "wlan0", nombre: "wlan0", medio: "wireless", habilitada: false, modo: "estatico", modoRadio: "ap", ip: null, prefijo: 24, mac: "02:00:00:00:0c:01" },
      { id: "eth0", nombre: "eth0", medio: "ethernet", habilitada: true, modo: "estatico", ip: null, prefijo: 24, mac: "02:00:00:00:0c:02" }] }], []);
    comparar("guía: la radio deshabilitada de un punto de acceso se pide habilitar", resumen(ap, "ap1").indexOf("if-wlan0-") >= 0, true);
    comparar("guía: las rutas opcionales llevan a Agregar ruta",
      pasoDe(red(function (t, pc, r1) { t.enlaces.pop(); r1.rutas = []; }), "r1", "ruta").campo, "ruta-nueva");

    function fallo(topo) {
      var r = ping(crearEstado(topo), "pc1", "8.8.8.8");
      var d = r.diagnostico;
      return [d.codigo, /está apagado|está deshabilitado/.test(d.explicacion), d.explicacion.indexOf("Internet-1") >= 0 || d.explicacion.indexOf("r1") >= 0];
    }
    comparar("apagado: la nube, siguiente salto (D22)", fallo(red(function (t, pc, r1, nube) { nube.encendido = false; })), ["D22", true, true]);
    comparar("apagado: el puerto de la nube deshabilitado (D22)", fallo(red(function (t, pc, r1, nube) { nube.interfaces[0].habilitada = false; })), ["D22", true, true]);
    comparar("apagado: el router, puerta de enlace (D10)", fallo(red(function (t, pc, r1) { r1.encendido = false; })), ["D10", true, true]);
    comparar("apagado: sin dueño de la IP, el D22 de siempre",
      /está apagado/.test(ping(crearEstado(red(function (t, pc, r1, nube) { nube.interfaces[0].ip = null; })), "pc1", "8.8.8.8").diagnostico.explicacion), false);
    var saltoPc = ping(crearEstado(red(function (t, pc, r1) {
      r1.rutas[0].siguienteSalto = "200.45.7.1"; t.enlaces.pop();
      var otro = fabPc("pc9", "200.45.7.1", 30, null, { encendido: false }); t.dispositivos.push(otro);
      t.enlaces.push(fabEnlace("l9", "r1", "g0/1", "pc9", "eth0"));
    })), "pc1", "8.8.8.8").diagnostico;
    comparar("apagado: una PC no puede ser el siguiente salto, no se manda a encenderla",
      [saltoPc.codigo, /Encendé/.test(saltoPc.sugerencia)], ["D22", false]);
    var miembro = ping(crearEstado(red(function (t, pc, r1) {
      r1.bridge = { ip: "192.168.10.1", prefijo: 24 };
      r1.interfaces[0].enBridge = true; r1.interfaces[0].ip = null; r1.interfaces[0].habilitada = false;
    })), "pc1", "8.8.8.8").diagnostico;
    comparar("apagado: un puerto del bridge deshabilitado se nombra (D10)",
      [miembro.codigo, /su puerto g0\/0 está deshabilitado/.test(miembro.explicacion)], ["D10", true]);
    comparar("apagado: un dueño sin cable no se culpa", /está apagado/.test(ping(crearEstado(red(function (t, pc, r1, nube) {
      nube.encendido = false; t.enlaces.pop();
      var otro = fabPc("pc9", "192.168.99.9", 24, null); t.dispositivos.push(otro);
      t.enlaces.push(fabEnlace("l9", "r1", "g0/1", "pc9", "eth0"));
    })), "pc1", "8.8.8.8").diagnostico.explicacion), false);
  }

  // VLAN: la tabla de entrada y salida de cada clase de puerto (SRE-1740).
  function pruebasVlan(comparar) {
    function puertoSw(vlan) { var p = fabSwitch("sw1").interfaces[0]; if (vlan) { p.vlan = vlan; } return p; }
    var sw = fabSwitch("sw1");
    var e = function (dev, p, t) { return entradaVlan(dev, p, t); };
    var s = function (dev, p, v) { return salidaVlan(dev, p, v); };

    var fabrica = puertoSw(null);
    comparar("vlan: un puerto sin configurar es de acceso en la VLAN 1",
      [e(sw, fabrica, null), s(sw, fabrica, 1), s(sw, fabrica, 10)], [{ vlan: 1, interfaz: "fa0/1" }, { etiqueta: null }, null]);

    var acceso = puertoSw({ modo: "acceso", id: 10 });
    comparar("vlan: acceso en la 10",
      [e(sw, acceso, null), e(sw, acceso, 10), s(sw, acceso, 10), s(sw, acceso, 20)],
      [{ vlan: 10, interfaz: "fa0/1" }, { descarte: "etiquetada-en-acceso", vlan: 10 }, { etiqueta: null }, null]);

    var troncal = puertoSw({ modo: "troncal", permitidas: [10, 20, 99], nativa: 99 });
    comparar("vlan: troncal con 10, 20 y nativa 99",
      [e(sw, troncal, null), e(sw, troncal, 10), e(sw, troncal, 30), s(sw, troncal, 10), s(sw, troncal, 99), s(sw, troncal, 30)],
      [{ vlan: 99, interfaz: "fa0/1" }, { vlan: 10, interfaz: "fa0/1" }, { descarte: "no-permitida", vlan: 30 },
        { etiqueta: 10 }, { etiqueta: null }, null]);

    var todas = puertoSw({ modo: "troncal" });
    comparar("vlan: troncal sin lista lleva todas, nativa 1",
      [e(sw, todas, null), e(sw, todas, 4094), s(sw, todas, 1), s(sw, todas, 5)],
      [{ vlan: 1, interfaz: "fa0/1" }, { vlan: 4094, interfaz: "fa0/1" }, { etiqueta: null }, { etiqueta: 5 }]);

    var nativaAfuera = puertoSw({ modo: "troncal", permitidas: [10, 20], nativa: 1 });
    comparar("vlan: nativa fuera de las permitidas, lo que va sin etiqueta no pasa",
      [e(sw, nativaAfuera, null), s(sw, nativaAfuera, 1)], [{ descarte: "no-permitida", vlan: 1 }, null]);

    comparar("vlan: un id fuera de rango cuenta como la VLAN 1",
      e(sw, puertoSw({ modo: "acceso", id: 5000 }), null), { vlan: 1, interfaz: "fa0/1" });

    var r1 = fabRouter("r1", [{ id: "eth0", ip: "192.168.99.1", prefijo: 24 }], []);
    r1.interfaces.push({ id: "eth0.10", nombre: "eth0.10", medio: "vlan", padre: "eth0", vlan: 10, habilitada: true,
      modo: "estatico", ip: "192.168.10.1", prefijo: 24, mac: r1.interfaces[0].mac });
    var eth0 = r1.interfaces[0], sub10 = r1.interfaces[1];
    comparar("vlan: el router entrega lo etiquetado a su subinterfaz",
      [e(r1, eth0, null), e(r1, eth0, 10), e(r1, eth0, 30), s(r1, sub10, 10), s(r1, eth0, null)],
      [{ vlan: null, interfaz: "eth0" }, { vlan: 10, interfaz: "eth0.10" }, { descarte: "sin-subinterfaz", vlan: 30 },
        { etiqueta: 10 }, { etiqueta: null }]);

    var hub = fabSwitch("hub1"); hub.modelo = "hub";
    comparar("vlan: el hub repite la etiqueta tal cual",
      [e(hub, hub.interfaces[0], 10), s(hub, hub.interfaces[1], 10), e(hub, hub.interfaces[0], null)],
      [{ vlan: 10, interfaz: "fa0/1" }, { etiqueta: 10 }, { vlan: null, interfaz: "fa0/1" }]);

    var pc = fabPc("pc1", "192.168.10.11", 24, null), ap = fabAp("ap1", null);
    var olt = fabSwitch("olt1"); olt.modelo = "olt";
    comparar("vlan: PC, AP y OLT no entienden etiquetas",
      [e(pc, pc.interfaces[0], null), e(pc, pc.interfaces[0], 10), e(ap, ap.interfaces[1], 10), e(olt, olt.interfaces[0], 10),
        s(pc, pc.interfaces[0], null)],
      [{ vlan: null, interfaz: "eth0" }, { descarte: "etiqueta-a-equipo", vlan: 10 }, { descarte: "etiqueta-a-equipo", vlan: 10 },
        { descarte: "etiqueta-a-equipo", vlan: 10 }, { etiqueta: null }]);

    // Subinterfaces: crearEstado las agrega como interfaces del router y topologiaDe las saca.
    function conSubinterfaces(cambios) {
      var r = fabRouter("r1", [{ id: "eth0", ip: "192.168.99.1", prefijo: 24 }, { id: "eth1", ip: "10.0.0.1", prefijo: 24 }], []);
      r.interfaces[0].subinterfaces = [{ vlan: 10, ip: "192.168.10.1", prefijo: 24 }, { vlan: 20, ip: "192.168.20.1", prefijo: 24, nat: true }];
      var t = fabTopo([r, fabSwitch("sw1")], [fabEnlace("l1", "r1", "eth0", "sw1", "fa0/8")]);
      if (cambios) { cambios(t, r); }
      return t;
    }
    var est = crearEstado(conSubinterfaces());
    var r1e = buscarDispositivo(est, "r1");
    var s10 = buscarInterfaz(r1e, "eth0.10"), s20 = buscarInterfaz(r1e, "eth0.20");
    comparar("subinterfaces: interfaces ruteadas con la MAC del puerto",
      [r1e.interfaces.map(function (f) { return f.id; }), s10.medio, s10.padre, s10.vlan, s10.ip, s10.mac === r1e.interfaces[0].mac, s10.nat, s20.nat],
      [["eth0", "eth1", "eth0.10", "eth0.20"], "vlan", "eth0", 10, "192.168.10.1", true, false, true]);
    comparar("subinterfaces: salen por el cable de su puerto y el vecino es el del puerto",
      [enlacesDe(est, "r1", "eth0.10").map(function (x) { return x.id; }), vecinoDe(est, "r1", "eth0.20").dispositivo.id,
        vecinoDe(est, "r1", "eth0.20").interfaz.id],
      [["l1"], "sw1", "fa0/8"]);
    var vuelta = topologiaDe(est);
    comparar("subinterfaces: topologiaDe las saca y deja la declaración",
      [vuelta.dispositivos[0].interfaces.map(function (f) { return f.id; }), vuelta.dispositivos[0].interfaces[0].subinterfaces.length],
      [["eth0", "eth1"], 2]);
    comparar("subinterfaces: crear el estado otra vez no las duplica",
      buscarDispositivo(crearEstado(est.topologia), "r1").interfaces.length, 4);
    var raras = crearEstado(conSubinterfaces(function (t, r) {
      r.interfaces[0].subinterfaces.push({ vlan: 10, ip: "192.168.11.1", prefijo: 24 }, { vlan: 5000 }, null);
      r.interfaces[1].subinterfaces = [{ vlan: 30, ip: "192.168.30.1", prefijo: 24 }];
      r.interfaces[1].enBridge = true; r.bridge = { ip: "10.0.0.1", prefijo: 24 };
      r.interfaces[1].ip = null;
    }));
    comparar("subinterfaces: ni repetidas, ni fuera de rango, ni en un puerto del bridge",
      buscarDispositivo(raras, "r1").interfaces.map(function (f) { return f.id; }), ["eth0", "eth1", "bridge", "eth0.10", "eth0.20"]);
    var pcSub = fabPc("pc1", "192.168.10.11", 24, null);
    pcSub.interfaces[0].subinterfaces = [{ vlan: 10, ip: "192.168.10.2", prefijo: 24 }];
    comparar("subinterfaces: sólo en routers",
      buscarDispositivo(crearEstado(fabTopo([pcSub], [])), "pc1").interfaces.length, 2);

    pruebasSegmentoVlan(comparar);
  }

  /* Oficina con VLAN para las autopruebas: sw1 y sw2 unidos por un troncal (fa0/8, VLAN 10, 20 y 99
   * nativa) y r1 en el troncal fa0/7 de sw1, con eth0 en la 99 (sin etiqueta) y eth0.10 y eth0.20.
   * pc11 (VLAN 10) y pc13 (VLAN 20) en sw1; pc21 (10), pc24 (20) y pc99 (99) en sw2. pc12 está en la
   * VLAN 20 de sw1 pero con una IP de la red de la VLAN 10. */
  function oficinaVlan(cambios) {
    function pc(id, ip, gw) { return fabPc(id, ip, 24, gw); }
    var sw1 = fabSwitch("sw1"), sw2 = fabSwitch("sw2");
    var troncal = function () { return { modo: "troncal", permitidas: [10, 20, 99], nativa: 99 }; };
    sw1.interfaces[0].vlan = { modo: "acceso", id: 10 };
    sw1.interfaces[1].vlan = { modo: "acceso", id: 20 };
    sw1.interfaces[2].vlan = { modo: "acceso", id: 20 };
    sw1.interfaces[6].vlan = troncal();
    sw1.interfaces[7].vlan = troncal();
    sw2.interfaces[0].vlan = { modo: "acceso", id: 10 };
    sw2.interfaces[1].vlan = { modo: "acceso", id: 20 };
    sw2.interfaces[2].vlan = { modo: "acceso", id: 99 };
    sw2.interfaces[7].vlan = troncal();
    var r1 = fabRouter("r1", [{ id: "eth0", ip: "192.168.99.1", prefijo: 24 }], []);
    r1.interfaces[0].subinterfaces = [{ vlan: 10, ip: "192.168.10.1", prefijo: 24 }, { vlan: 20, ip: "192.168.20.1", prefijo: 24 }];
    var t = fabTopo(
      [pc("pc11", "192.168.10.11", "192.168.10.1"), pc("pc12", "192.168.10.12", "192.168.10.1"), pc("pc13", "192.168.20.13", "192.168.20.1"),
        pc("pc21", "192.168.10.21", "192.168.10.1"), pc("pc24", "192.168.20.24", "192.168.20.1"), pc("pc99", "192.168.99.10", "192.168.99.1"),
        sw1, sw2, r1],
      [fabEnlace("l11", "pc11", "eth0", "sw1", "fa0/1"), fabEnlace("l13", "pc13", "eth0", "sw1", "fa0/2"),
        fabEnlace("l12", "pc12", "eth0", "sw1", "fa0/3"), fabEnlace("lr", "r1", "eth0", "sw1", "fa0/7"),
        fabEnlace("lt", "sw1", "fa0/8", "sw2", "fa0/8"), fabEnlace("l21", "pc21", "eth0", "sw2", "fa0/1"),
        fabEnlace("l24", "pc24", "eth0", "sw2", "fa0/2"), fabEnlace("l99", "pc99", "eth0", "sw2", "fa0/3")]);
    if (cambios) { cambios(t, buscarEn(t, "sw1"), buscarEn(t, "sw2"), buscarEn(t, "r1")); }
    return t;
  }

  function buscarEn(topologia, id) {
    return topologia.dispositivos.filter(function (d) { return d.id === id; })[0];
  }

  function pruebasSegmentoVlan(comparar) {
    function equiposDe(est, id, puerto) {
      return segmentoL2(est, id, puerto).filter(function (c) { return !/^sw/.test(c); }).sort();
    }
    var est = crearEstado(oficinaVlan());
    comparar("segmento por VLAN: la 10 cruza el troncal y llega a la subinterfaz del router",
      equiposDe(est, "pc11", "eth0"), ["pc11:eth0", "pc21:eth0", "r1:eth0.10"]);
    comparar("segmento por VLAN: la nativa llega sin etiqueta al puerto físico del router",
      equiposDe(est, "pc99", "eth0"), ["pc99:eth0", "r1:eth0"]);
    comparar("segmento por VLAN: desde una subinterfaz, sólo su VLAN",
      equiposDe(est, "r1", "eth0.20"), ["pc12:eth0", "pc13:eth0", "pc24:eth0", "r1:eth0.20"]);
    var rec = recorrerSegmentoConVlan(est, "pc11", "eth0");
    comparar("segmento por VLAN: en el troncal la trama lleva la etiqueta; en el acceso, no",
      [caminoL2(est, "pc11", "eth0", "pc21", "eth0"), rec.visitados["sw2:fa0/8"].etiqueta, rec.visitados["sw2:fa0/8"].vlan,
        rec.visitados["pc21:eth0"].etiqueta, rec.descartes, rec.cruces],
      [["l11", "lt", "l21"], 10, 10, null, [], []]);
    est.sinVlan = true;
    comparar("segmento por VLAN: sin VLAN (camino físico) llega a todos",
      equiposDe(est, "pc11", "eth0").length, 7);

    var noPermitida = crearEstado(oficinaVlan(function (t, sw1, sw2) { sw2.interfaces[7].vlan.permitidas = [20, 99]; }));
    var recNo = recorrerSegmentoConVlan(noPermitida, "pc11", "eth0");
    comparar("segmento por VLAN: la 10 no permitida en sw2 se descarta en su troncal",
      [equiposDe(noPermitida, "pc11", "eth0"), recNo.descartes], [["pc11:eth0", "r1:eth0.10"],
        [{ clave: "sw2:fa0/8", enlace: "lt", motivo: "no-permitida", vlan: 10 }]]);

    var nativas = crearEstado(oficinaVlan(function (t, sw1, sw2) { sw2.interfaces[7].vlan = { modo: "troncal", nativa: 1 }; }));
    var recNat = recorrerSegmentoConVlan(nativas, "r1", "eth0");
    comparar("segmento por VLAN: nativas distintas, la trama sin etiqueta cambia de VLAN en el cable",
      [equiposDe(nativas, "r1", "eth0"), recNat.cruces], [["r1:eth0"], [{ enlace: "lt", de: 99, a: 1 }]]);

    var aPc = crearEstado(oficinaVlan(function (t, sw1) { sw1.interfaces[0].vlan = { modo: "troncal", permitidas: [10, 20], nativa: 20 }; }));
    comparar("segmento por VLAN: una PC en un troncal sólo recibe la nativa",
      [equiposDe(aPc, "r1", "eth0.20").indexOf("pc11:eth0") >= 0,
        recorrerSegmentoConVlan(aPc, "r1", "eth0.10").descartes.map(function (d) { return d.clave + " " + d.motivo; })],
      [true, ["pc11:eth0 etiqueta-a-equipo"]]);

    var ofi = crearEstado(oficinaVlan());
    var misma = ping(ofi, "pc11", "192.168.10.21");
    var otraVlan = ping(ofi, "pc11", "192.168.10.12");
    var entre = ping(ofi, "pc11", "192.168.20.24");
    comparar("ping por VLAN: misma VLAN por el troncal, en otra VLAN no, y entre VLAN por el router",
      [misma.exito, otraVlan.exito, entre.exito], [true, false, true]);

    // Tabla MAC por VLAN, después del ping entre VLAN.
    var macR1 = buscarInterfaz(buscarDispositivo(ofi, "r1"), "eth0").mac;
    var macPc11 = buscarInterfaz(buscarDispositivo(ofi, "pc11"), "eth0").mac;
    function filas(idSw, mac) {
      return tablaMac(ofi, idSw).filter(function (x) { return x.mac === mac; })
        .map(function (x) { return x.puerto + " " + x.vlan; }).sort();
    }
    comparar("tabla MAC por VLAN: sw1 aprende al router por el troncal en la VLAN 10 y en la 20",
      filas("sw1", macR1), ["fa0/7 10", "fa0/7 20"]);
    comparar("tabla MAC por VLAN: sw2 ve a pc11 por su troncal, en la VLAN 10",
      filas("sw2", macPc11), ["fa0/8 10"]);
    var sinVlan = crearEstado(fabTopo([fabPc("pc1", "10.0.0.1", 24, null), fabPc("pc2", "10.0.0.2", 24, null), fabSwitch("sw1")],
      [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"), fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]));
    ping(sinVlan, "pc1", "10.0.0.2");
    comparar("tabla MAC por VLAN: sin VLAN, todo queda en la 1",
      tablaMac(sinVlan, "sw1").map(function (x) { return x.puerto + " " + x.vlan; }).sort(), ["fa0/1 1", "fa0/2 1"]);

    // Tramas y pasos con la etiqueta 802.1Q.
    function tramasDe(res) { return res.tramas.map(function (t) { return [t.sentido, t.de.interfaz, t.a.interfaz, t.ttl, t.vlan, t.etiquetadaEn]; }); }
    function detalles(res) { return res.pasos.map(function (p) { return p.detalle; }).join(" | "); }
    var porTroncal = ping(crearEstado(oficinaVlan()), "pc11", "192.168.10.21");
    comparar("tramas con VLAN: dentro de la 10 sólo el troncal va etiquetado",
      tramasDe(porTroncal), [["ida", "eth0", "eth0", 64, 10, ["lt"]], ["vuelta", "eth0", "eth0", 64, 10, ["lt"]]]);
    comparar("pasos con VLAN: dice dónde se agrega y dónde se quita la etiqueta",
      [/sw1 agrega la etiqueta 802\.1Q de la VLAN 10 al salir por fa0\/8/.test(detalles(porTroncal)),
        /sw2 quita la etiqueta y entrega la trama por fa0\/1, de acceso en la VLAN 10/.test(detalles(porTroncal))], [true, true]);
    var entreVlan = ping(crearEstado(oficinaVlan()), "pc11", "192.168.20.24");
    comparar("tramas con VLAN: entre VLAN, ida y vuelta por el mismo cable con la 10 y la 20, TTL 63",
      tramasDe(entreVlan),
      [["ida", "eth0", "eth0.10", 64, 10, ["lr"]], ["ida", "eth0.20", "eth0", 63, 20, ["lr", "lt"]],
        ["vuelta", "eth0", "eth0.20", 64, 20, ["lt", "lr"]], ["vuelta", "eth0.10", "eth0", 63, 10, ["lr"]]]);
    comparar("pasos con VLAN: el router nombra la subinterfaz de entrada y la de salida",
      [/entró por la subinterfaz eth0\.10 \(VLAN 10\)/.test(detalles(entreVlan)), /lo envía por eth0\.20 \(subinterfaz de la VLAN 20\)/.test(detalles(entreVlan)),
        /r1 la manda por su subinterfaz eth0\.20 con la etiqueta 802\.1Q de la VLAN 20/.test(detalles(entreVlan))], [true, true, true]);
    var nativa = ping(crearEstado(oficinaVlan()), "pc99", "192.168.99.1");
    comparar("tramas con VLAN: la VLAN nativa viaja sin etiqueta y la trama no lleva los campos",
      [nativa.exito, nativa.tramas.every(function (t) { return !("vlan" in t) && !("etiquetadaEn" in t); }), /802\.1Q/.test(detalles(nativa))],
      [true, true, false]);
    var conectado = conectar(crearEstado(oficinaVlan()), "pc11", "192.168.20.24", "tcp", 80);
    comparar("tramas con VLAN: Conectar también lleva la etiqueta en cada tramo",
      conectado.tramas.length > 0 && conectado.tramas.every(function (t) { return t.vlan === 10 || t.vlan === 20; }), true);

    // Dominios de broadcast por VLAN.
    function resumenDom(d) { return d.vlan + " " + d.enlaces.slice().sort().join(",") + " " + d.puertos.slice().sort().join(","); }
    var dosVlan = fabTopo([fabPc("pc1", "10.0.0.1", 24, null), fabPc("pc2", "10.0.0.2", 24, null), fabPc("pc3", "10.0.0.3", 24, null), fabSwitch("sw1")],
      [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"), fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2"), fabEnlace("l3", "pc3", "eth0", "sw1", "fa0/3")]);
    var sinSeparar = dominios(crearEstado(dosVlan));
    dosVlan.dispositivos[3].interfaces[0].vlan = { modo: "acceso", id: 10 };
    dosVlan.dispositivos[3].interfaces[1].vlan = { modo: "acceso", id: 10 };
    dosVlan.dispositivos[3].interfaces[2].vlan = { modo: "acceso", id: 20 };
    var separados = dominios(crearEstado(dosVlan));
    comparar("dominios por VLAN: un switch con dos VLAN son dos dominios de broadcast, y la colisión no cambia",
      [sinSeparar.broadcast.map(resumenDom), separados.broadcast.map(resumenDom), separados.colision.length],
      [["1 l1,l2,l3 pc1:eth0,pc2:eth0,pc3:eth0"], ["10 l1,l2 pc1:eth0,pc2:eth0", "20 l3 pc3:eth0"], 3]);
    comparar("dominios por VLAN: la oficina tiene la 10, la 20 y la 99, con los troncales en las tres",
      dominios(crearEstado(oficinaVlan())).broadcast.map(resumenDom),
      ["10 l11,l21,lr,lt pc11:eth0,pc21:eth0,r1:eth0.10",
        "20 l12,l13,l24,lr,lt pc12:eth0,pc13:eth0,pc24:eth0,r1:eth0.20",
        "99 l99,lr,lt pc99:eth0,r1:eth0"]);
    var mezcla = dominios(crearEstado(oficinaVlan(function (t, sw1, sw2) { sw2.interfaces[7].vlan = { modo: "troncal", nativa: 1 }; })))
      .broadcast.filter(function (d) { return d.puertos.indexOf("r1:eth0") >= 0; })[0];
    comparar("dominios por VLAN: con nativas distintas, el dominio une las dos VLAN",
      [mezcla.vlanes, mezcla.puertos.slice().sort()], [[1, 99], ["pc99:eth0", "r1:eth0"]]);
    var sinUso = dominios(crearEstado(oficinaVlan(function (t, sw1, sw2) {
      sw1.interfaces[7].vlan.permitidas.push(30); sw2.interfaces[7].vlan.permitidas.push(30);
    }))).broadcast.length;
    comparar("dominios por VLAN: una VLAN permitida que nadie usa no suma un dominio", sinUso, 3);

    // La difusión de un DISCOVER no sale de su VLAN: la animación sólo recorre esos cables.
    var difusion = dhcpSolicitar(crearEstado(oficinaVlan(function (t, sw1, sw2, r1) {
      r1.dhcp = { habilitado: true, desde: "192.168.20.100", hasta: "192.168.20.150", prefijo: 24, gateway: "192.168.20.1" };
      var pc = t.dispositivos.filter(function (d) { return d.id === "pc24"; })[0]; pc.interfaces[0].modo = "dhcp"; pc.interfaces[0].ip = null;
    })), "pc24", "eth0");
    comparar("DHCP por VLAN: la difusión recorre los cables de la VLAN 20 (con los troncales) y ninguno de las demás",
      [difusion.exito, difusion.mensajes[0].inundados.slice().sort()], [true, ["l12", "l13", "l24", "lr", "lt"]]);

    // Cierre de la fase del motor: lo que piden las specs vlan y motor-ping de punta a punta.
    comparar("router-on-a-stick: la respuesta llega con TTL 63",
      [entreVlan.exito, entreVlan.respuestas[0].ttl], [true, 63]);
    var idaVlan = entreVlan.tramas.filter(function (t) { return t.sentido === "ida"; });
    comparar("router-on-a-stick: las dos tramas de ida usan el mismo cable, con las mismas IP y otras MAC",
      [idaVlan.map(function (t) { return t.ipOrigen + ">" + t.ipDestino; }), idaVlan[0].macOrigen !== idaVlan[1].macOrigen,
        idaVlan[0].macDestino !== idaVlan[1].macDestino, idaVlan[0].etiquetadaEn.indexOf("lr") >= 0 && idaVlan[1].etiquetadaEn.indexOf("lr") >= 0],
      [["192.168.10.11>192.168.20.24", "192.168.10.11>192.168.20.24"], true, true, true]);
    var sinVlanTramas = ping(crearEstado(fabTopo([fabPc("pc1", "10.0.0.1", 24, null), fabPc("pc2", "10.0.0.2", 24, null), fabSwitch("sw1")],
      [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"), fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")])), "pc1", "10.0.0.2");
    comparar("sin VLAN: las tramas no llevan los campos de VLAN y los pasos no hablan de etiquetas",
      [sinVlanTramas.exito, sinVlanTramas.tramas.every(function (t) { return !("vlan" in t) && !("etiquetadaEn" in t); }),
        /802\.1Q|subinterfaz/.test(detalles(sinVlanTramas))], [true, true, false]);
    var conHub = ping(crearEstado(oficinaVlan(function (t, sw1, sw2) {
      var hub = fabSwitch("hub1"); hub.modelo = "hub";
      t.dispositivos.push(hub);
      t.enlaces = t.enlaces.filter(function (e) { return e.id !== "lt"; });
      t.enlaces.push(fabEnlace("lh1", "sw1", "fa0/8", "hub1", "fa0/1"), fabEnlace("lh2", "hub1", "fa0/2", "sw2", "fa0/8"));
    })), "pc11", "192.168.10.21");
    comparar("hub entre dos troncales: repite la trama con su etiqueta y la VLAN 10 pasa",
      [conHub.exito, conHub.tramas[0].vlan, conHub.tramas[0].etiquetadaEn], [true, 10, ["lh1", "lh2"]]);

    // DHCP por VLAN: el servidor atiende sólo en la VLAN cuya subinterfaz tiene el rango.
    function conDhcp(t, sw1, sw2, r1) {
      r1.dhcp = { habilitado: true, desde: "192.168.20.100", hasta: "192.168.20.120", prefijo: 24, gateway: "192.168.20.1" };
      t.dispositivos.forEach(function (d) {
        if (d.id === "pc24" || d.id === "pc21") { d.interfaces[0].modo = "dhcp"; d.interfaces[0].ip = null; d.gateway = null; }
      });
    }
    var estDhcp = crearEstado(oficinaVlan(conDhcp));
    var enVentas = dhcpSolicitar(estDhcp, "pc24", "eth0"), enAdmin = dhcpSolicitar(estDhcp, "pc21", "eth0");
    comparar("DHCP por VLAN: la VLAN 20 recibe una IP de su rango y la VLAN 10 no, porque su subinterfaz es de otra red",
      [enVentas.exito, enVentas.ip, enVentas.gateway, enAdmin.exito, enAdmin.diagnostico.codigo, /eth0\.10/.test(enAdmin.diagnostico.explicacion)],
      [true, "192.168.20.100", "192.168.20.1", false, "D16", true]);

    // NAT hacia internet por una subinterfaz: el origen se traduce en el puerto WAN.
    function conInternet(t, sw1, sw2, r1) {
      r1.interfaces.push({ id: "eth1", nombre: "eth1", medio: "ethernet", habilitada: true, modo: "estatico", ip: "200.45.7.2", prefijo: 30, nat: true, mac: "02:00:00:00:04:09" });
      r1.rutas = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      t.dispositivos.push({ id: "nube", tipo: "internet", nombre: "Internet", x: 0, y: 0, encendido: true, gateway: null, dns: null, rutas: [], dhcp: null,
        interfaces: [{ id: "eth0", nombre: "eth0", medio: "ethernet", habilitada: true, modo: "estatico", ip: "200.45.7.1", prefijo: 30, mac: "02:00:00:00:09:01" }] });
      t.enlaces.push(fabEnlace("lw", "r1", "eth1", "nube", "eth0"));
    }
    var aInternet = ping(crearEstado(oficinaVlan(conInternet)), "pc24", "8.8.8.8");
    var idaInternet = aInternet.tramas.filter(function (t) { return t.sentido === "ida"; });
    comparar("NAT por subinterfaz: pc24 sale a internet con la IP pública y la trama de la LAN lleva su VLAN",
      [aInternet.exito, idaInternet[0].ipOrigen, idaInternet[0].vlan, idaInternet[idaInternet.length - 1].ipOrigen, "vlan" in idaInternet[idaInternet.length - 1]],
      [true, "192.168.20.24", 20, "200.45.7.2", false]);

    // Un punto de acceso en un puerto de acceso: sus clientes Wi-Fi quedan en esa VLAN.
    function conWifi(t, sw1) {
      sw1.interfaces[3].vlan = { modo: "acceso", id: 20 };
      var cliente = fabPc("c1", null, 24, "192.168.20.1", { x: 190, y: 200 });
      cliente.interfaces[0].habilitada = false;
      cliente.interfaces[1].habilitada = true; cliente.interfaces[1].modoRadio = "cliente"; cliente.interfaces[1].ip = "192.168.20.31";
      t.dispositivos.push(fabAp("ap1", null, { x: 200, y: 200 }), cliente);
      t.enlaces.push(fabEnlace("lap", "ap1", "eth0", "sw1", "fa0/4"), fabEnlace("lwifi", "c1", "wlan0", "ap1", "wlan0", { tipo: "wireless" }));
    }
    var wifi = crearEstado(oficinaVlan(conWifi));
    comparar("AP en un puerto de acceso: el cliente Wi-Fi ve la VLAN 20, llega a la 10 por el router y no a pc12 (en la 20 con IP de la 10)",
      [ping(wifi, "c1", "192.168.20.13").exito, ping(wifi, "c1", "192.168.20.24").exito, ping(wifi, "c1", "192.168.10.11").exito,
        ping(wifi, "c1", "192.168.10.21").exito, ping(wifi, "c1", "192.168.10.12").exito],
      [true, true, true, true, false]);

    // Code review: sin VLAN en ese tramo, el diagnóstico no habla de VLAN.
    var directo = diag(function (t, sw1, sw2, r1) {
      t.enlaces = t.enlaces.filter(function (e) { return e.id !== "l11" && e.id !== "lr"; });
      t.enlaces.push(fabEnlace("ld", "pc11", "eth0", "r1", "eth0"));
    }, "pc11", "8.8.8.8");
    comparar("D41 y D38 no se inventan con una VLAN sin definir: un equipo cableado directo al puerto del router da el diagnóstico de siempre",
      [directo[1] === "D41" || directo[1] === "D38", /VLAN \?/.test(directo[2] || "")], [false, false]);

    // Avisos de configuración de VLAN (no impiden simular).
    function avisos(cambios, id) {
      return advertenciasDe(crearEstado(oficinaVlan(cambios)), id).filter(function (a) { return a.codigo === "VLAN"; });
    }
    comparar("avisos de VLAN: la oficina sana no tiene ninguno",
      ["pc11", "pc99", "sw1", "sw2", "r1"].map(function (id) { return avisos(null, id).length; }), [0, 0, 0, 0, 0]);
    var pcEnTroncal = function (t, sw1) { sw1.interfaces[0].vlan = { modo: "troncal", permitidas: [10, 20, 99], nativa: 99 }; };
    var avPc = avisos(pcEnTroncal, "pc11"), avSw = avisos(pcEnTroncal, "sw1");
    comparar("avisos de VLAN: una PC en un troncal, desde la PC y desde el switch, con la VLAN nativa",
      [avPc.length, /pc11 está conectado a fa0\/1 de sw1, un puerto troncal/.test(avPc[0].explicacion), /VLAN nativa \(99\)/.test(avPc[0].explicacion),
        avSw.length, /El puerto fa0\/1 de sw1 es troncal y lo usa pc11/.test(avSw[0].explicacion)], [1, true, true, 1, true]);
    var nativaAfuera = avisos(function (t, sw1, sw2) { sw2.interfaces[7].vlan.permitidas = [10, 20]; }, "sw2");
    comparar("avisos de VLAN: la nativa que el troncal no permite",
      [nativaAfuera.length, /usa la VLAN nativa 99, pero no la permite \(permite 10, 20\)/.test(nativaAfuera[0].explicacion)], [1, true]);
    var accesoARouter = function (t, sw1) { sw1.interfaces[6].vlan = { modo: "acceso", id: 10 }; };
    comparar("avisos de VLAN: un puerto de acceso hacia un router con subinterfaces, desde el switch y desde el router",
      [avisos(accesoARouter, "sw1").map(function (a) { return a.titulo; }), avisos(accesoARouter, "r1").map(function (a) { return a.titulo; })],
      [["Un puerto de acceso hacia un router con subinterfaces"], ["Un puerto de acceso hacia un router con subinterfaces"]]);
    var routerSinSubs = avisos(function (t, sw1, sw2, r1) { r1.interfaces[0].subinterfaces = []; }, "sw1");
    comparar("avisos de VLAN: un troncal hacia un router sin subinterfaces",
      [routerSinSubs.length, /sw1 fa0\/7|El puerto fa0\/7 de sw1 es troncal y lo usa r1/.test(routerSinSubs[0].explicacion), /Creá las subinterfaces/.test(routerSinSubs[0].sugerencia)], [1, true, true]);
    comparar("avisos de VLAN: en modo docente no hay avisos",
      advertenciasDe(crearEstado(oficinaVlan(pcEnTroncal)), "pc11", { modoDocente: true }), []);
    var simulado = ping(crearEstado(oficinaVlan(pcEnTroncal)), "pc11", "192.168.10.21");
    comparar("avisos de VLAN: la configuración avisada igual se simula, y la PC en el troncal queda en la nativa",
      [simulado.exito, simulado.diagnostico.codigo, /pc11 \(VLAN 99\)/.test(simulado.diagnostico.explicacion),
        /sw1 fa0\/1 es un puerto troncal/.test(simulado.diagnostico.explicacion)], [false, "D38", true, true]);

    // Diagnósticos de VLAN: D38–D41.
    function diag(cambios, origen, destino) {
      var r = ping(crearEstado(oficinaVlan(cambios)), origen, destino);
      return [r.exito, r.diagnostico && r.diagnostico.codigo, r.diagnostico && r.diagnostico.explicacion];
    }
    var d38 = diag(null, "pc11", "192.168.10.12");
    comparar("D38: misma red en otra VLAN, nombra las dos VLAN y que un switch no pasa de una a otra",
      [d38[0], d38[1], /pc11 \(VLAN 10\) y pc12 \(VLAN 20\)/.test(d38[2]), /un switch no pasa tramas de una VLAN a otra/.test(d38[2])], [false, "D38", true, true]);
    var d38t = diag(function (t, sw1) { sw1.interfaces[2].vlan = { modo: "troncal", permitidas: [20], nativa: 20 }; }, "pc11", "192.168.10.12");
    comparar("D38: si el destino está en un puerto troncal, lo dice", [d38t[1], /sw1 fa0\/3 es un puerto troncal/.test(d38t[2])], ["D38", true]);
    var d39 = diag(function (t, sw1, sw2) { sw2.interfaces[7].vlan.permitidas = [20, 99]; }, "pc11", "192.168.10.21");
    comparar("D39: la VLAN que el troncal no permite, con el equipo, el puerto y la VLAN",
      [d39[1], /VLAN 10/.test(d39[2]), /sw2/.test(d39[2]), /puerto fa0\/8 es un puerto troncal que no permite la VLAN 10 \(permite 20, 99\)|el puerto fa0\/8: es un puerto troncal que no permite la VLAN 10 \(permite 20, 99\)/.test(d39[2])],
      ["D39", true, true, true]);
    var d39l = diag(function (t, sw1) { sw1.interfaces[7].vlan.permitidas = [20, 99]; }, "pc11", "192.168.10.21");
    comparar("D39: la punta local del troncal que no permite la VLAN (la trama ni sale), con sw1 y fa0/8",
      [d39l[1], /no pueden salir de sw1 por el puerto fa0\/8/.test(d39l[2]), /permite 20, 99/.test(d39l[2])], ["D39", true, true]);
    var d39g = diag(function (t, sw1) { sw1.interfaces[6].vlan.permitidas = [20, 99]; }, "pc11", "8.8.8.8");
    comparar("D39: lo mismo hacia la puerta de enlace, en el troncal que va al router",
      [d39g[1], /no pueden salir de sw1 por el puerto fa0\/7/.test(d39g[2])], ["D39", true]);
    var d39a = diag(function (t, sw1, sw2) { sw2.interfaces[7].vlan = { modo: "acceso", id: 10 }; }, "pc11", "192.168.10.21");
    comparar("D39: un troncal contra un puerto de acceso, que sólo recibe lo que va sin etiqueta",
      [d39a[1], /es un puerto de acceso/.test(d39a[2])], ["D39", true]);
    var d40 = diag(function (t, sw1, sw2) { sw2.interfaces[7].vlan = { modo: "troncal", nativa: 1 }; }, "pc99", "192.168.99.1");
    comparar("D40: nativas distintas, la ida llega y la vuelta no, y nombra el cable y las dos nativas",
      [d40[0], d40[1], /La ida llega a r1, pero la respuesta no vuelve/.test(d40[2]), /sw1 fa0\/8 \(troncal, VLAN nativa 99\)/.test(d40[2]),
        /sw2 fa0\/8 \(troncal, VLAN nativa 1\)/.test(d40[2])], [false, "D40", true, true, true]);
    var d40n = diag(function (t, sw1, sw2) { sw2.interfaces[7].vlan = { modo: "troncal", permitidas: [10, 20, 99], nativa: 1 }; }, "pc99", "192.168.99.1");
    comparar("D40: si además la nativa de una punta no está en sus permitidas, la causa que se explica son las nativas distintas",
      [d40n[1], /VLAN nativa 99/.test(d40n[2]), /VLAN nativa 1\)/.test(d40n[2])], ["D40", true, true]);
    var d40a = diag(function (t, sw1, sw2) {
      sw1.interfaces[7].vlan = { modo: "acceso", id: 10 }; sw2.interfaces[7].vlan = { modo: "acceso", id: 20 };
    }, "pc11", "192.168.10.21");
    comparar("D40: dos puertos de acceso en VLAN distintas unidos por un cable",
      [d40a[1], /acceso en la VLAN 10/.test(d40a[2]), /acceso en la VLAN 20/.test(d40a[2])], ["D40", true, true]);
    var d41s = diag(function (t, sw1, sw2, r1) { r1.interfaces[0].subinterfaces.pop(); }, "pc13", "8.8.8.8");
    comparar("D41: el router recibe la VLAN pero no tiene su subinterfaz",
      [d41s[1], /r1 recibe esa VLAN por eth0 pero no tiene una subinterfaz para ella \(eth0\.20\)/.test(d41s[2])], ["D41", true]);
    var d41v = diag(function (t, sw1) { sw1.interfaces[1].vlan = { modo: "acceso", id: 10 }; }, "pc13", "8.8.8.8");
    comparar("D41: el equipo está en otra VLAN que su puerta de enlace",
      [d41v[1], /pc13 está en la VLAN 10, pero su puerta de enlace 192\.168\.20\.1 está en r1 \(eth0\.20\), en la VLAN 20/.test(d41v[2])], ["D41", true]);
    comparar("D41: si el router está apagado, manda la causa de estado y no la VLAN",
      diag(function (t, sw1, sw2, r1) { sw1.interfaces[1].vlan = { modo: "acceso", id: 10 }; r1.encendido = false; }, "pc13", "8.8.8.8")[1], "D10");
    comparar("D38: un cable caído manda la causa física y no la VLAN",
      diag(function (t) { t.enlaces.filter(function (e) { return e.id === "l12"; })[0].estado = "down"; }, "pc11", "192.168.10.12")[1], "D20");
    var sanaVlan = ping(crearEstado(oficinaVlan()), "pc11", "192.168.20.24");
    comparar("diagnósticos de VLAN: la oficina sana no tiene ninguno", [sanaVlan.exito, sanaVlan.diagnostico && sanaVlan.diagnostico.codigo], [true, undefined]);

    // Un cable sólo cuenta en una VLAN si sus dos extremos la aceptan (code review).
    var cortada = dominios(crearEstado(oficinaVlan(function (t, sw1, sw2) { sw2.interfaces[7].vlan.permitidas = [20, 99]; })))
      .broadcast.map(resumenDom).filter(function (d) { return /^10 /.test(d); });
    comparar("dominios por VLAN: si el troncal no permite la 10, la 10 queda partida en dos y el troncal no está",
      cortada, ["10 l11,lr pc11:eth0,r1:eth0.10", "10 l21 pc21:eth0"]);
    var hubEnTroncal = oficinaVlan(function (t, sw1) {
      var hub = fabSwitch("hub1"); hub.modelo = "hub";
      t.dispositivos.push(hub, fabPc("pcH", "192.168.99.20", 24, "192.168.99.1"));
      t.enlaces = t.enlaces.filter(function (e) { return e.id !== "lt"; });
      t.enlaces.push(fabEnlace("lh", "sw1", "fa0/8", "hub1", "fa0/1"), fabEnlace("lp", "hub1", "fa0/2", "pcH", "eth0"));
    });
    comparar("dominios por VLAN: una PC en un hub sobre el troncal sólo está en la VLAN nativa",
      dominios(crearEstado(hubEnTroncal)).broadcast.filter(function (d) { return d.enlaces.indexOf("lp") >= 0; }).map(function (d) { return d.vlan + " " + d.enlaces.join(","); }),
      ["99 lr,lh,lp"]);

    // La guía del router con subinterfaces pide la IP de cada una, no la del puerto troncal.
    var guia = guiaDeEquipo(oficinaVlan(function (t, sw1, sw2, r1) { r1.interfaces[0].ip = null; r1.interfaces[0].subinterfaces.push({ vlan: 99, ip: null, prefijo: 24 }); }), "r1")
      .map(function (p) { return p.id + (p.hecho ? "+" : (p.opcional ? "?" : "-")); }).join(" ");
    comparar("guía: un router con subinterfaces pide la IP de cada una, no la del puerto", guia, "cable+ if-eth0.10+ if-eth0.20+ if-eth0.99- ruta?");

    // La subinterfaz es el mismo puerto: se deshabilita con él.
    var enlazada = crearEstado(oficinaVlan());
    var rEnl = buscarDispositivo(enlazada, "r1");
    rEnl.interfaces[0].habilitada = false;
    var seguia = [buscarInterfaz(rEnl, "eth0.10").habilitada, JSON.parse(JSON.stringify(buscarInterfaz(rEnl, "eth0.10"))).habilitada];
    buscarInterfaz(rEnl, "eth0.20").habilitada = true;
    comparar("subinterfaces: siguen el estado de su puerto, y habilitarlas habilita el puerto",
      [seguia, rEnl.interfaces[0].habilitada, buscarInterfaz(rEnl, "eth0.10").habilitada], [[false, false], true, true]);
  }

  /* Dos cables entre los mismos switches (SRE-1770). Sin STP no hay árbol de expansión: el simulador no se
   * cuelga ni pierde conectividad, usa un solo cable (redundancia, no agregación) y el otro entra si el primero
   * se corta. Estas pruebas fijan ese comportamiento. */
  function redDosCables(opciones) {
    opciones = opciones || {};
    var pc1 = fabPc("pc1", "192.168.10.11", 24, null), pc2 = fabPc("pc2", "192.168.10.12", 24, null);
    var sw1 = fabSwitch("sw1"), sw2 = fabSwitch("sw2");
    var enlaces = [fabEnlace("a1", "pc1", "eth0", "sw1", "fa0/1"), fabEnlace("a2", "pc2", "eth0", "sw2", "fa0/1"),
      fabEnlace("c1", "sw1", "fa0/7", "sw2", "fa0/7"), fabEnlace("c2", "sw1", "fa0/8", "sw2", "fa0/8")];
    if (opciones.vlan) {
      [sw1, sw2].forEach(function (sw) { sw.interfaces[0].vlan = { modo: "acceso", id: 10 }; });
      var troncal = function () { return { modo: "troncal", permitidas: [10, 20], nativa: 10 }; };
      [sw1, sw2].forEach(function (sw) { sw.interfaces[6].vlan = troncal(); });
      // El segundo cable: otro troncal, un acceso en la misma VLAN o un troncal que no lleva la VLAN 10.
      if (opciones.segundo === "troncal") { [sw1, sw2].forEach(function (sw) { sw.interfaces[7].vlan = troncal(); }); }
      if (opciones.segundo === "acceso") { [sw1, sw2].forEach(function (sw) { sw.interfaces[7].vlan = { modo: "acceso", id: 10 }; }); }
      if (opciones.segundo === "disjunta") { [sw1, sw2].forEach(function (sw) { sw.interfaces[7].vlan = { modo: "troncal", permitidas: [30], nativa: 30 }; }); }
      if (opciones.segundo === "otra") { [sw1, sw2].forEach(function (sw) { sw.interfaces[7].vlan = { modo: "troncal", permitidas: [20, 30], nativa: 20 }; }); }
    }
    (opciones.caidos || []).forEach(function (id) { enlaces.filter(function (e) { return e.id === id; })[0].estado = "down"; });
    return fabTopo([pc1, pc2, sw1, sw2], enlaces);
  }

  function pruebasDosCables(comparar) {
    function cablesDelPing(topo) {
      var r = ping(crearEstado(topo), "pc1", "192.168.10.12");
      return [r.exito ? "ok" : r.diagnostico.codigo, r.exito ? r.tramas[0].enlaces.join(",") : ""];
    }
    comparar("dos cables entre switches, sin VLAN: llega y usa un solo cable (el primero)", cablesDelPing(redDosCables()), ["ok", "a1,c1,a2"]);
    comparar("dos cables, sin VLAN: si el primero se corta, entra el segundo (respaldo)", cablesDelPing(redDosCables({ caidos: ["c1"] })), ["ok", "a1,c2,a2"]);
    comparar("dos cables, sin VLAN: con los dos cortados no llega (D20)", cablesDelPing(redDosCables({ caidos: ["c1", "c2"] })), ["D20", ""]);
    comparar("dos cables, sin VLAN: la difusión recorre un cable entre los switches, no los dos (no hay agregación)",
      Object.keys(recorrerSegmento(crearEstado(redDosCables()), "pc1", "eth0")).map(function (k) { return recorrerSegmento(crearEstado(redDosCables()), "pc1", "eth0")[k].enlace; })
        .filter(function (x, i, a) { return x && a.indexOf(x) === i && /^c/.test(x); }), ["c1"]);
    comparar("dos cables, sin VLAN: los dos cables están en el mismo dominio de broadcast",
      dominios(crearEstado(redDosCables())).broadcast.map(function (d) { return d.enlaces.slice().sort().join(","); }), ["a1,a2,c1,c2"]);
    var e = crearEstado(redDosCables());
    ping(e, "pc1", "192.168.10.12");
    comparar("dos cables, sin VLAN: cada switch aprende la MAC por un solo puerto (la tabla no se duplica)",
      [tablaMac(e, "sw1").filter(function (x) { return x.puerto !== "fa0/1"; }).map(function (x) { return x.puerto; }),
        tablaMac(e, "sw2").filter(function (x) { return x.puerto !== "fa0/1"; }).map(function (x) { return x.puerto; })], [["fa0/7"], ["fa0/7"]]);
    // Lo que cambió con SRE-1770: antes no había ningún aviso; ahora los dos switches (y sólo ellos) avisan el bucle.
    var avisosBase = ["sw1", "sw2", "pc1"].map(function (id) { return advertenciasDe(crearEstado(redDosCables()), id).map(function (a) { return a.codigo; }); });
    comparar("dos cables, sin VLAN: avisan el bucle los dos switches y no la PC", avisosBase, [["BUCLE"], ["BUCLE"], []]);

    comparar("dos troncales con VLAN: llega por el primero, y por el segundo si el primero se corta",
      [cablesDelPing(redDosCables({ vlan: true, segundo: "troncal" })), cablesDelPing(redDosCables({ vlan: true, segundo: "troncal", caidos: ["c1"] }))],
      [["ok", "a1,c1,a2"], ["ok", "a1,c2,a2"]]);
    comparar("un troncal y un acceso en la misma VLAN: llega y el segundo es respaldo",
      [cablesDelPing(redDosCables({ vlan: true, segundo: "acceso" })), cablesDelPing(redDosCables({ vlan: true, segundo: "acceso", caidos: ["c1"] }))],
      [["ok", "a1,c1,a2"], ["ok", "a1,c2,a2"]]);
    comparar("un troncal que no lleva la VLAN 10 no es respaldo: cortado el primero, no llega (D39)",
      [cablesDelPing(redDosCables({ vlan: true, segundo: "otra" }))[0], cablesDelPing(redDosCables({ vlan: true, segundo: "otra", caidos: ["c1"] }))[0]], ["ok", "D39"]);

    // El aviso de bucle de capa 2.
    function bucles(topo) { return buclesL2(crearEstado(topo)).map(function (b) { return b.vlanes.join("+") + " " + b.dispositivos.join(",") + " " + b.enlaces.join(","); }); }
    comparar("bucle: dos cables entre dos switches, sin VLAN", bucles(redDosCables()), ["1 sw1,sw2 c1,c2"]);
    comparar("bucle: con un cable caído, apagado un switch o un puerto deshabilitado ya no lo hay",
      [bucles(redDosCables({ caidos: ["c1"] })), bucles((function () { var t = redDosCables(); t.dispositivos[3].encendido = false; return t; })()),
        bucles((function () { var t = redDosCables(); t.dispositivos[2].interfaces[7].habilitada = false; return t; })())], [[], [], []]);
    var a = advertenciasDe(crearEstado(redDosCables()), "sw1")[0];
    comparar("bucle: el aviso dice el bucle, los cables, la tormenta, el respaldo y que no hay agregación",
      [a.codigo, a.titulo, /c1 \(sw1 ↔ sw2\), c2 \(sw1 ↔ sw2\)/.test(a.explicacion), /tormenta de broadcast/.test(a.explicacion), /sin STP/.test(a.explicacion),
        /un camino sin vueltas/.test(a.explicacion), /de respaldo/.test(a.explicacion), /no hay agregación de enlaces/.test(a.explicacion), /un solo camino/.test(a.sugerencia)],
      ["BUCLE", "Bucle de capa 2: sin STP, una tormenta de broadcast", true, true, true, true, true, true, true]);
    comparar("bucle: en modo docente no se avisa", advertenciasDe(crearEstado(redDosCables()), "sw1", { modoDocente: true }), []);
    comparar("bucle: sin VLAN el aviso no habla de VLAN", /VLAN/.test(a.explicacion), false);
    comparar("bucle: con VLAN, dos troncales lo forman en las VLAN que llevan; un troncal y un acceso, en la del acceso",
      [bucles(redDosCables({ vlan: true, segundo: "troncal" })), bucles(redDosCables({ vlan: true, segundo: "acceso" }))], [["10+20 sw1,sw2 c1,c2"], ["10 sw1,sw2 c1,c2"]]);
    comparar("bucle: el aviso con VLAN nombra la VLAN",
      [/en las VLAN 10, 20\./.test(advertenciasDe(crearEstado(redDosCables({ vlan: true, segundo: "troncal" })), "sw2")[0].explicacion),
        /en la VLAN 10\./.test(advertenciasDe(crearEstado(redDosCables({ vlan: true, segundo: "acceso" })), "sw2")[0].explicacion)], [true, true]);
    comparar("bucle: un cable que no lleva la VLAN del otro no forma bucle (el bucle es por VLAN)",
      [bucles(redDosCables({ vlan: true, segundo: "disjunta" })), bucles(redDosCables({ vlan: true, segundo: "otra" }))], [[], ["20 sw1,sw2 c1,c2"]]);

    function anillo(caidos) {
      var sws = ["sw1", "sw2", "sw3"].map(function (id) { return fabSwitch(id); });
      var enl = [fabEnlace("a1", "pc1", "eth0", "sw1", "fa0/1"), fabEnlace("a2", "pc2", "eth0", "sw3", "fa0/1"),
        fabEnlace("r12", "sw1", "fa0/7", "sw2", "fa0/7"), fabEnlace("r23", "sw2", "fa0/8", "sw3", "fa0/8"), fabEnlace("r31", "sw3", "fa0/7", "sw1", "fa0/8")];
      (caidos || []).forEach(function (id) { enl.filter(function (x) { return x.id === id; })[0].estado = "down"; });
      return fabTopo([fabPc("pc1", "192.168.10.11", 24, null), fabPc("pc2", "192.168.10.12", 24, null)].concat(sws), enl);
    }
    comparar("anillo de tres switches: llega por el lado corto, y por el otro si ese cable se corta",
      [cablesDelPing(anillo()), cablesDelPing(anillo(["r31"]))], [["ok", "a1,r31,a2"], ["ok", "a1,r12,r23,a2"]]);
    comparar("bucle: un anillo de tres switches es un solo bucle con los tres cables; cortado un cable ya no lo hay, y una cadena tampoco",
      [bucles(anillo()), bucles(anillo(["r23"]))], [["1 sw1,sw2,sw3 r12,r23,r31"], []]);
    comparar("bucle: los cables a una PC y los demás cables de la red no figuran", bucles((function () {
      var t = anillo(); t.dispositivos.push(fabSwitch("sw4")); t.enlaces.push(fabEnlace("cola", "sw3", "fa0/6", "sw4", "fa0/1")); return t;
    })()), ["1 sw1,sw2,sw3 r12,r23,r31"]);
    // Un hub, un punto de acceso y el bridge de un router también reenvían tramas.
    var conHub = redDosCables(); conHub.dispositivos[2].modelo = "hub"; conHub.dispositivos[2].interfaces = conHub.dispositivos[2].interfaces.slice(0, 8);
    comparar("bucle: un hub con dos cables a un switch", bucles(conHub), ["1 sw1,sw2 c1,c2"]);
    var conBridge = fabTopo([fabRouter("r1", [{ id: "e1" }, { id: "e2" }, { id: "e3" }], []), fabSwitch("sw1")],
      [fabEnlace("b1", "r1", "e1", "sw1", "fa0/1"), fabEnlace("b2", "r1", "e2", "sw1", "fa0/2")]);
    comparar("bucle: sin bridge, dos cables de un router a un switch no son un bucle (el router no reenvía de uno a otro)", bucles(conBridge), []);
    conBridge.dispositivos[0].bridge = { ip: "192.168.88.1", prefijo: 24 };
    conBridge.dispositivos[0].interfaces[0].enBridge = true; conBridge.dispositivos[0].interfaces[1].enBridge = true;
    comparar("bucle: con el bridge del router, dos de sus puertos a un mismo switch sí", bucles(conBridge), ["1 r1,sw1 b1,b2"]);
    comparar("bucle: un cable de un puerto de un switch a otro del mismo switch",
      bucles(fabTopo([fabSwitch("sw1")], [fabEnlace("y", "sw1", "fa0/1", "sw1", "fa0/2")])), ["1 sw1 y"]);
    comparar("bucle: el aviso aparece una sola vez por bucle en cada equipo, también con VLAN",
      advertenciasDe(crearEstado(redDosCables({ vlan: true, segundo: "troncal" })), "sw1").filter(function (x) { return x.codigo === "BUCLE"; }).length, 1);

    // Dos cables entre dos switches (o un switch y un hub) con los puertos de cada punta en la VLAN que se pide.
    function cruzados(a1, b1, a2, b2, conHub) {
      var sw1 = fabSwitch("sw1"), sw2 = fabSwitch("sw2");
      if (conHub) { sw2.modelo = "hub"; }
      [[sw1, 0, a1], [sw2, 0, b1], [sw1, 1, a2], [sw2, 1, b2]].forEach(function (x) { if (x[2]) { x[0].interfaces[x[1]].vlan = { modo: "acceso", id: x[2] }; } });
      return fabTopo([sw1, sw2], [fabEnlace("c1", "sw1", "fa0/1", "sw2", "fa0/1"), fabEnlace("c2", "sw1", "fa0/2", "sw2", "fa0/2")]);
    }
    comparar("bucle: un hub con dos cables a puertos de acceso en la VLAN 10", bucles(cruzados(10, null, 10, null, true)), ["10 sw1,sw2 c1,c2"]);
    comparar("bucle: un hub entre un acceso en la 10 y otro en la 20 pasa de una a otra, pero no da la vuelta",
      bucles(cruzados(10, null, 20, null, true)), []);
    comparar("bucle: dos cables que unen la VLAN 10 de un lado con la de fábrica (o la 20) del otro también dan vueltas",
      [bucles(cruzados(10, null, 10, null)), bucles(cruzados(10, 20, 10, 20))], [["1+10 sw1,sw2 c1,c2"], ["10+20 sw1,sw2 c1,c2"]]);
    comparar("bucle: VLAN distintas que no se vuelven a juntar no son un bucle",
      [bucles(cruzados(10, 10, 20, 20)), bucles(cruzados(10, 20, 20, 10))], [[], []]);
    var h1 = fabSwitch("h1"), h2 = fabSwitch("h2"), aparte = fabSwitch("sw9");
    h1.modelo = "hub"; h2.modelo = "hub";
    aparte.interfaces[0].vlan = { modo: "acceso", id: 10 }; aparte.interfaces[1].vlan = { modo: "acceso", id: 20 };
    var hubs = fabTopo([h1, h2, aparte], [fabEnlace("k1", "h1", "fa0/1", "h2", "fa0/1"), fabEnlace("k2", "h1", "fa0/2", "h2", "fa0/2")]);
    comparar("bucle: un bucle entre dos hubs solos no nombra VLAN de otra parte de la red",
      [bucles(hubs), /VLAN/.test(advertenciasDe(crearEstado(hubs), "h1")[0].explicacion)], [[" h1,h2 k1,k2"], false]);
    var anillado = anillo(), todas = [];
    for (var v = 1; v <= 4094; v++) { todas.push(v); }
    anillado.dispositivos.forEach(function (d) {
      if (d.tipo === "switch-l2") { [6, 7].forEach(function (k) { d.interfaces[k].vlan = { modo: "troncal", permitidas: todas.slice(), nativa: 1 }; }); }
    });
    var amplio = crearEstado(anillado);
    var delAmplio = buclesL2(amplio);
    comparar("bucle: un anillo de troncales «1-4094» es un bucle en las 4094 VLAN y el aviso las escribe como rango",
      [delAmplio.length, delAmplio[0].vlanes.length, delAmplio[0].enlaces.join(","), /en las VLAN 1-4094\./.test(advertenciasDe(amplio, "sw2")[0].explicacion)],
      [1, 4094, "r12,r23,r31", true]);
    var cadenaDoble = fabTopo([fabSwitch("sw1"), fabSwitch("sw2"), fabSwitch("sw3")],
      [fabEnlace("c1", "sw1", "fa0/1", "sw2", "fa0/1"), fabEnlace("c2", "sw1", "fa0/2", "sw2", "fa0/2"),
        fabEnlace("d1", "sw2", "fa0/3", "sw3", "fa0/1"), fabEnlace("d2", "sw2", "fa0/4", "sw3", "fa0/2")]);
    comparar("bucle: cables dobles en cadena se avisan juntos y la sugerencia no pide un solo cable para los tres equipos",
      [bucles(cadenaDoble), /entre dos equipos quede un solo camino/.test(advertenciasDe(crearEstado(cadenaDoble), "sw1")[0].sugerencia)],
      [["1 sw1,sw2,sw3 c1,c2,d1,d2"], true]);
    comparar("bucle: con un solo cable el aviso habla en singular",
      /^El cable y \(/.test(advertenciasDe(crearEstado(fabTopo([fabSwitch("sw1")], [fabEnlace("y", "sw1", "fa0/1", "sw1", "fa0/2")])), "sw1")[0].explicacion), true);
    var puente = fabTopo([fabPc("pc1", "192.168.88.10", 24, null), fabRouter("r1", [{ id: "e1" }, { id: "e2" }, { id: "e3" }], []), fabSwitch("sw1")],
      [fabEnlace("a1", "pc1", "eth0", "sw1", "fa0/5"), fabEnlace("b1", "sw1", "fa0/1", "r1", "e1"), fabEnlace("b2", "sw1", "fa0/2", "r1", "e2")]);
    puente.dispositivos[1].bridge = { ip: "192.168.88.1", prefijo: 24 };
    puente.dispositivos[1].interfaces[0].enBridge = true; puente.dispositivos[1].interfaces[1].enBridge = true;
    var estPuente = crearEstado(puente);
    var pingPuente = ping(estPuente, "pc1", "192.168.88.1");
    comparar("dos cables a un bridge de router: la trama entra por uno solo y la tabla MAC del bridge dice ese puerto",
      [pingPuente.exito, pingPuente.exito ? pingPuente.tramas[0].enlaces.join(",") : pingPuente.diagnostico.codigo,
        tablaMac(estPuente, "r1").map(function (x) { return x.puerto; })], [true, "a1,b1", ["e1"]]);
  }

  /* Un troncal «1-4094» (SRE-1773): contar los dominios recorría las 4094 VLAN y trababa la interfaz. Sólo
   * forman dominio la 1, las de acceso, las nativas y las de las subinterfaces. */
  function pruebasTroncalAmplio(comparar) {
    function red(permitidas) {
      var troncal = function () { return { modo: "troncal", permitidas: permitidas.slice(), nativa: 99 }; };
      var sw1 = fabSwitch("sw1"), sw2 = fabSwitch("sw2"), hub = fabSwitch("h1");
      hub.modelo = "hub";
      sw1.interfaces[0].vlan = { modo: "acceso", id: 10 };
      sw1.interfaces[1].vlan = { modo: "acceso", id: 20 };
      sw2.interfaces[0].vlan = { modo: "acceso", id: 10 };
      sw1.interfaces[6].vlan = troncal(); sw2.interfaces[6].vlan = troncal();
      sw1.interfaces[7].vlan = troncal(); sw2.interfaces[7].vlan = troncal();
      var r1 = fabRouter("r1", [{ id: "g0" }]);
      r1.interfaces[0].subinterfaces = [{ vlan: 10, ip: "192.168.10.1", prefijo: 24 }, { vlan: 30, ip: "192.168.30.1", prefijo: 24 }];
      return fabTopo([fabPc("pc1", "192.168.10.11", 24, null), fabPc("pc2", "192.168.10.12", 24, null), fabPc("pc3", "192.168.20.13", 24, null),
        fabPc("pc4", "192.168.99.14", 24, null), sw1, sw2, hub, r1],
        [fabEnlace("a1", "pc1", "eth0", "sw1", "fa0/1"), fabEnlace("a3", "pc3", "eth0", "sw1", "fa0/2"), fabEnlace("a2", "pc2", "eth0", "sw2", "fa0/1"),
          fabEnlace("t1", "sw1", "fa0/7", "sw2", "fa0/7"), fabEnlace("tr", "sw1", "fa0/8", "r1", "g0"),
          fabEnlace("th", "sw2", "fa0/8", "h1", "fa0/1"), fabEnlace("a4", "pc4", "eth0", "h1", "fa0/2")]);
    }
    function resumen(permitidas) {
      return dominios(crearEstado(red(permitidas))).broadcast.map(function (d) {
        return d.vlan + " [" + d.vlanes.join("+") + "] " + d.enlaces.slice().sort().join(",") + " " + d.puertos.slice().sort().join(",");
      });
    }
    var todas = [];
    for (var v = 1; v <= 4094; v++) { todas.push(v); }
    var antes = Date.now();
    var conTodas = resumen(todas);
    var tardo = Date.now() - antes;
    var conPocas = resumen([1, 10, 20, 30, 99]);
    comparar("troncal 1-4094: los dominios son los mismos que permitiendo sólo las VLAN que la red usa", conTodas, conPocas);
    comparar("troncal 1-4094: hay un dominio por VLAN usada (10, 20, la de la subinterfaz 30 y la nativa 99)",
      conTodas.map(function (x) { return Number(x.split(" ")[0]); }).sort(function (a, b) { return a - b; }), [10, 20, 30, 99]);
    // El margen es amplio a propósito: antes del arreglo, esta cuenta tardaba en Node más de un minuto.
    comparar("troncal 1-4094: contar los dominios no recorre las 4094 VLAN", tardo < 10000, true);
  }

  /* Los textos del motor escriben las listas de VLAN como rangos (SRE-1775): un troncal «1-4094» no puede
   * dar un diagnóstico ni un aviso de miles de caracteres. */
  function pruebasRangosVlan(comparar) {
    var todas = [];
    for (var v = 1; v <= 4094; v++) { todas.push(v); }
    var sin = function (id) { return todas.filter(function (x) { return x !== id; }); };
    var d39 = ping(crearEstado(oficinaVlan(function (t, sw1) { sw1.interfaces[7].vlan.permitidas = sin(10); })), "pc11", "192.168.10.21").diagnostico;
    comparar("rangos: D39 con casi todas las VLAN permitidas las escribe como «1-9, 11-4094»",
      [d39.codigo, d39.explicacion.indexOf("(permite 1-9, 11-4094)") >= 0, d39.explicacion.length < 400], ["D39", true, true]);
    var aviso = advertenciasDe(crearEstado(oficinaVlan(function (t, sw1, sw2) { sw2.interfaces[7].vlan = { modo: "troncal", permitidas: sin(1), nativa: 1 }; })), "sw2")
      .filter(function (a) { return a.titulo === "La VLAN nativa no está entre las permitidas"; });
    comparar("rangos: el aviso de la nativa no permitida escribe «2-4094»",
      [aviso.length, aviso[0].explicacion.indexOf("(permite 2-4094)") >= 0, aviso[0].explicacion.length < 400], [1, true, true]);
    comparar("rangos: ordena, no repite, y dos seguidas se escriben sueltas",
      [textoRangos([30, 10, 11, 12, 20, 21, 10]), textoRangos([99, 20, 10]), textoRangos([])], ["10-12, 20, 21, 30", "10, 20, 99", ""]);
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

    // 1. D01: interfaz deshabilitada.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, "192.168.1.1", { habilitada: false }),
         fabPc("pc2", "192.168.1.20", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D01 interfaz deshabilitada", ping(est, "pc1", "192.168.1.1").diagnostico.codigo, "D01");
    })();

    // 2. D02: enlace en down.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, "192.168.1.1"),
         fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }], []),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1", { estado: "down" }),
         fabEnlace("l2", "r1", "g0/0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D02 enlace caido", ping(est, "pc1", "192.168.1.1").diagnostico.codigo, "D02");
    })();

    // 3. D03: medios incompatibles (fibra contra ethernet).
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1", { tipo: "fibra" })]);
      var est = crearEstado(topo);
      comparar("D03 medios incompatibles", ping(est, "pc1", "192.168.1.20").diagnostico.codigo, "D03");
    })();

    // 4. D04: sin IP.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", null, 24, null),
         fabPc("pc2", "192.168.1.20", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D04 sin IP", ping(est, "pc1", "192.168.1.20").diagnostico.codigo, "D04");
    })();

    // 5. D05: prefijo inválido.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 33, null),
         fabPc("pc2", "192.168.1.20", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D05 mascara invalida", ping(est, "pc1", "192.168.1.20").diagnostico.codigo, "D05");
    })();

    // 6. D06: broadcast .95/27.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "10.45.7.95", 27, "10.45.7.65"),
         fabPc("pc2", "10.45.7.66", 27, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D06 broadcast", ping(est, "pc1", "10.45.7.66").diagnostico.codigo, "D06");
    })();

    // 7. D07: misma IP en el mismo segmento.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabPc("pc2", "192.168.1.10", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D07 duplicada", ping(est, "pc1", "192.168.1.10").diagnostico.codigo, "D07");
    })();

    // 8. D08: sin gateway a otra subred.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1")]);
      var est = crearEstado(topo);
      comparar("D08 sin gateway", ping(est, "pc1", "192.168.2.10").diagnostico.codigo, "D08");
    })();

    // 9. D09: gateway fuera de la subred. La tabla pedía 10.45.7.66/28 con
    // gateway 10.45.7.65, pero con aritmética correcta ambos caen en
    // 10.45.7.64/28 y no hay D09 (ver nota al final). Se prueba la intención
    // didáctica con una IP que sí queda fuera: 10.45.7.98/28 vs 10.45.7.65.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "10.45.7.98", 28, "10.45.7.65"),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1")]);
      var est = crearEstado(topo);
      comparar("D09 gateway fuera de subred", ping(est, "pc1", "8.8.8.8").diagnostico.codigo, "D09");
    })();

    // 10. D10: gateway sin ARP.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, "192.168.1.99"),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1")]);
      var est = crearEstado(topo);
      comparar("D10 gateway sin ARP", ping(est, "pc1", "8.8.8.8").diagnostico.codigo, "D10");
    })();

    // 11. D11: router de ida sin ruta.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, "192.168.1.1"),
         fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }], []),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "r1", "g0/0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      var res = ping(est, "pc1", "10.99.99.1");
      comparar("D11 sin ruta", res.diagnostico.codigo, "D11");
    })();

    // 12. D12: ida completa, falta la vuelta (pc2 sin gateway).
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, "192.168.1.1"),
         fabRouter("r1", [
           { id: "g0/0", ip: "192.168.1.1", prefijo: 24 },
           { id: "g0/1", ip: "192.168.2.1", prefijo: 24 }
         ], []),
         fabPc("pc2", "192.168.2.10", 24, null),
         fabSwitch("sw1"), fabSwitch("sw2")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "r1", "g0/0", "sw1", "fa0/2"),
         fabEnlace("l3", "r1", "g0/1", "sw2", "fa0/1"),
         fabEnlace("l4", "pc2", "eth0", "sw2", "fa0/2")]);
      var est = crearEstado(topo);
      var res = ping(est, "pc1", "192.168.2.10");
      comparar("D12 falta retorno", res.diagnostico.codigo, "D12");
      comparar("D12 no es D11", res.diagnostico.codigo === "D11", false);
    })();

    pruebasGuia(comparar);
    pruebasVlan(comparar);
    pruebasDosCables(comparar);
    pruebasTroncalAmplio(comparar);
    pruebasRangosVlan(comparar);

    // 13. D13: destino apagado.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabPc("pc2", "192.168.1.20", 24, null, { encendido: false }),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D13 destino apagado", ping(est, "pc1", "192.168.1.20").diagnostico.codigo, "D13");
    })();

    // 14. D14: /24 contra /25 en el mismo switch.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabPc("pc2", "192.168.1.130", 25, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D14 mascaras distintas", ping(est, "pc1", "192.168.1.130").diagnostico.codigo, "D14");
    })();

    // 15. D15: mismo switch, subredes distintas.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "10.45.7.66", 27, null),
         fabPc("pc2", "10.45.7.98", 28, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      comparar("D15 switch no enruta", ping(est, "pc1", "10.45.7.98").diagnostico.codigo, "D15");
    })();

    // 16. D17: wireless fuera de alcance, en un enlace punto a punto en modo
    // bridge (dos clientes no se asocian: eso ahora es D18).
    (function () {
      var pc1 = fabPc("pc1", null, 24, null, { x: 0, y: 0 });
      pc1.interfaces[0].habilitada = false;
      pc1.interfaces[0].ip = null;
      pc1.interfaces[1].habilitada = true;
      pc1.interfaces[1].modoRadio = "bridge";
      pc1.interfaces[1].ip = "10.0.0.1";
      pc1.interfaces[1].prefijo = 24;
      var pc2 = fabPc("pc2", null, 24, null, { x: 1000, y: 0 });
      pc2.interfaces[0].habilitada = false;
      pc2.interfaces[0].ip = null;
      pc2.interfaces[1].habilitada = true;
      pc2.interfaces[1].modoRadio = "bridge";
      pc2.interfaces[1].ip = "10.0.0.2";
      pc2.interfaces[1].prefijo = 24;
      var topo = fabTopo([pc1, pc2],
        [fabEnlace("l1", "pc1", "wlan0", "pc2", "wlan0", { tipo: "wireless" })]);
      var est = crearEstado(topo);
      comparar("D17 fuera de alcance", ping(est, "pc1", "10.0.0.2").diagnostico.codigo, "D17");
    })();

    // 17. Ping válido de punta a punta entre dos subredes.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 25, "192.168.1.1"),
         fabRouter("r1", [
           { id: "g0/0", ip: "192.168.1.1", prefijo: 25 },
           { id: "g0/1", ip: "192.168.1.129", prefijo: 25 }
         ], []),
         fabPc("pc2", "192.168.1.130", 25, "192.168.1.129"),
         fabSwitch("sw1"), fabSwitch("sw2")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "r1", "g0/0", "sw1", "fa0/2"),
         fabEnlace("l3", "r1", "g0/1", "sw2", "fa0/1"),
         fabEnlace("l4", "pc2", "eth0", "sw2", "fa0/2")]);
      var est = crearEstado(topo);
      var res = ping(est, "pc1", "192.168.1.130");
      comparar("ping valido exito", res.exito, true);
      comparar("ping valido diagnostico nulo", res.diagnostico, null);
      comparar("ping valido saltos", res.saltos.length, 3);
    })();

    // 18. rutaElegida prefiere la específica sobre la por defecto.
    (function () {
      var topo = fabTopo(
        [fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }],
          [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "192.168.1.254" },
           { destino: "10.0.0.0", prefijo: 16, siguienteSalto: "192.168.1.2" }])],
        []);
      var est = crearEstado(topo);
      var ruta = rutaElegida(est, "r1", "10.0.5.1");
      comparar("rutaElegida especifica", ruta && ruta.destino + "/" + ruta.prefijo, "10.0.0.0/16");
    })();

    // 19. DHCP: rango de dos direcciones, el tercer cliente falla con D16.
    (function () {
      function armar() {
        var r = fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }], [], {
          dhcp: { habilitado: true, desde: "192.168.1.10", hasta: "192.168.1.11", prefijo: 24, gateway: "192.168.1.1" }
        });
        var c1 = fabPc("c1", null, 24, null, { modo: "dhcp" });
        var c2 = fabPc("c2", null, 24, null, { modo: "dhcp" });
        var c3 = fabPc("c3", null, 24, null, { modo: "dhcp" });
        var sw = fabSwitch("sw1");
        return fabTopo([r, c1, c2, c3, sw],
          [fabEnlace("l1", "r1", "g0/0", "sw1", "fa0/1"),
           fabEnlace("l2", "c1", "eth0", "sw1", "fa0/2"),
           fabEnlace("l3", "c2", "eth0", "sw1", "fa0/3"),
           fabEnlace("l4", "c3", "eth0", "sw1", "fa0/4")]);
      }
      var est = crearEstado(armar());
      var r1 = dhcpSolicitar(est, "c1", "eth0");
      var r2 = dhcpSolicitar(est, "c2", "eth0");
      var r3 = dhcpSolicitar(est, "c3", "eth0");
      comparar("DHCP primero ok", r1.exito, true);
      comparar("DHCP segundo ok", r2.exito, true);
      comparar("DHCP tercero D16", r3.diagnostico && r3.diagnostico.codigo, "D16");
      comparar("DHCP tercero APIPA", Red.clasificar(r3.ip), "apipa");
    })();

    // 20. DHCP exitoso: IP del rango y cuatro mensajes DORA.
    (function () {
      var r = fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }], [], {
        dhcp: { habilitado: true, desde: "192.168.1.50", hasta: "192.168.1.60", prefijo: 24, gateway: "192.168.1.1" }
      });
      var c1 = fabPc("c1", null, 24, null, { modo: "dhcp" });
      var sw = fabSwitch("sw1");
      var est = crearEstado(fabTopo([r, c1, sw],
        [fabEnlace("l1", "r1", "g0/0", "sw1", "fa0/1"),
         fabEnlace("l2", "c1", "eth0", "sw1", "fa0/2")]));
      var res = dhcpSolicitar(est, "c1", "eth0");
      comparar("DHCP entrega en rango", res.ip, "192.168.1.50");
      comparar("DHCP cuatro mensajes",
        res.mensajes.map(function (m) { return m.tipo; }),
        ["discover", "offer", "request", "ack"]);
      comparar("DHCP servidor elegido", res.servidor, "r1");
      comparar("DHCP sin avisos", res.avisos, []);
    })();

    // 20b. DHCP sobre los cables: la difusión se queda en el segmento y el
    // OFFER recorre router → switch → PC. La concesión sobrevive a
    // reconstruir el estado y una renovación conserva la dirección.
    (function () {
      var r = fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }, { id: "g0/1", ip: "10.0.0.1", prefijo: 30 }], [], {
        dhcp: { habilitado: true, desde: "192.168.1.50", hasta: "192.168.1.60", prefijo: 24, gateway: "192.168.1.1" }
      });
      var r2 = fabRouter("r2", [{ id: "g0/0", ip: "10.0.0.2", prefijo: 30 }], []);
      var c1 = fabPc("c1", null, 24, null, { modo: "dhcp" });
      var c2 = fabPc("c2", "192.168.1.50", 24, "192.168.1.1");
      var sw = fabSwitch("sw1");
      var topo = fabTopo([r, r2, c1, c2, sw],
        [fabEnlace("l1", "r1", "g0/0", "sw1", "fa0/1"),
         fabEnlace("l2", "c1", "eth0", "sw1", "fa0/2"),
         fabEnlace("l3", "c2", "eth0", "sw1", "fa0/3"),
         fabEnlace("l9", "r1", "g0/1", "r2", "g0/0")]);
      var est = crearEstado(topo);
      var res = dhcpSolicitar(est, "c1", "eth0");
      var porTipo = {};
      res.mensajes.forEach(function (m) { porTipo[m.tipo] = m; });
      comparar("DHCP salta la IP estática ocupada", res.ip, "192.168.1.51");
      comparar("DHCP discover es difusión", porTipo.discover.difusion, true);
      comparar("DHCP discover inunda el segmento", porTipo.discover.inundados.slice().sort(), ["l1", "l2", "l3"]);
      comparar("DHCP offer sigue los cables", porTipo.offer.enlaces, ["l1", "l2"]);
      comparar("DHCP offer lleva la IP", porTipo.offer.ip, "192.168.1.51");
      comparar("DHCP request en difusión nombra al servidor",
        [porTipo.request.destino, porTipo.request.servidor, porTipo.request.enlaces], ["broadcast", "r1", ["l2", "l1"]]);
      comparar("DHCP concesión registrada", est.concesiones.r1["192.168.1.51"].cliente, "c1");
      var est2 = crearEstado(est.topologia);
      comparar("DHCP concesión reconstruida", est2.concesiones.r1 && est2.concesiones.r1["192.168.1.51"] &&
        est2.concesiones.r1["192.168.1.51"].cliente, "c1");
      var otra = dhcpSolicitar(est2, "c1", "eth0");
      comparar("DHCP renovación conserva la IP", otra.ip, "192.168.1.51");
      est2.topologia.dispositivos.forEach(function (d) {
        if (d.id === "c1") { d.interfaces[0].modo = "estatico"; }
      });
      comparar("DHCP estática libera la concesión", Object.keys(crearEstado(est2.topologia).concesiones.r1 || {}), []);
    })();

    // 20c. Rango de otra red: el router no responde y el D16 dice por qué.
    // Gateway fuera de la red del rango: se entrega igual, con aviso.
    (function () {
      function armar(dhcp) {
        var r = fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }], [], { dhcp: dhcp });
        var c1 = fabPc("c1", null, 24, null, { modo: "dhcp" });
        return crearEstado(fabTopo([r, c1], [fabEnlace("l1", "r1", "g0/0", "c1", "eth0")]));
      }
      var est = armar({ habilitado: true, desde: "192.168.2.10", hasta: "192.168.2.20", prefijo: 24, gateway: "192.168.2.1" });
      var res = dhcpSolicitar(est, "c1", "eth0");
      comparar("DHCP rango ajeno D16", res.diagnostico && res.diagnostico.codigo, "D16");
      comparar("DHCP rango ajeno explica", /no pertenece a la red/.test(res.diagnostico.explicacion), true);
      comparar("DHCP rango ajeno sólo discover", res.mensajes.map(function (m) { return m.tipo; }), ["discover"]);
      comparar("DHCP rango ajeno aviso del servidor", avisosServidorDhcp(est, "r1").length > 0, true);
      var est2 = armar({ habilitado: true, desde: "192.168.1.10", hasta: "192.168.1.20", prefijo: 24, gateway: "192.168.5.1" });
      var res2 = dhcpSolicitar(est2, "c1", "eth0");
      comparar("DHCP gateway ajeno igual entrega", res2.exito, true);
      comparar("DHCP gateway ajeno avisa", /no está en la red/.test((res2.avisos || []).join(" ")), true);
    })();

    // 20d. Dos servidores en el mismo segmento: dos OFFER, el cliente acepta
    // el primero y el ACK viene sólo de ése.
    (function () {
      var dhcpA = { habilitado: true, desde: "192.168.1.50", hasta: "192.168.1.60", prefijo: 24, gateway: "192.168.1.1" };
      var dhcpB = { habilitado: true, desde: "192.168.1.100", hasta: "192.168.1.110", prefijo: 24, gateway: "192.168.1.2" };
      var ra = fabRouter("ra", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }], [], { dhcp: dhcpA });
      var rb = fabRouter("rb", [{ id: "g0/0", ip: "192.168.1.2", prefijo: 24 }], [], { dhcp: dhcpB });
      var c1 = fabPc("c1", null, 24, null, { modo: "dhcp" });
      var sw = fabSwitch("sw1");
      var est = crearEstado(fabTopo([c1, sw, ra, rb],
        [fabEnlace("l1", "c1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "ra", "g0/0", "sw1", "fa0/2"),
         fabEnlace("l3", "rb", "g0/0", "sw1", "fa0/3")]));
      var res = dhcpSolicitar(est, "c1", "eth0");
      comparar("DHCP dos ofertas", res.mensajes.map(function (m) { return m.tipo + ":" + m.origen; }),
        ["discover:c1", "offer:ra", "offer:rb", "request:c1", "ack:ra"]);
      comparar("DHCP acepta la primera", [res.servidor, res.ip, res.gateway], ["ra", "192.168.1.50", "192.168.1.1"]);
    })();

    // 21. advertenciasDe detecta D06 y se apaga en modo docente.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "10.45.7.95", 27, "10.45.7.65"),
         fabPc("pc2", "10.45.7.66", 27, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      var avisos = advertenciasDe(est, "pc1");
      var codigos = avisos.map(function (a) { return a.codigo; });
      comparar("advertencia D06 presente", codigos.indexOf("D06") >= 0, true);
      comparar("modo docente apaga avisos", advertenciasDe(est, "pc1", { modoDocente: true }), []);
    })();

    // 22. diagnosticar coincide con ping sin animar.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1")]);
      var est = crearEstado(topo);
      var d = diagnosticar(est, "pc1", "192.168.2.10");
      comparar("diagnosticar D08", d && d.codigo, "D08");
    })();

    // 23. Tras un ping exitoso, la tabla ARP aprendió.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabPc("pc2", "192.168.1.20", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      var est = crearEstado(topo);
      ping(est, "pc1", "192.168.1.20");
      var arp = tablaArp(est, "pc1");
      var ips = arp.map(function (e) { return e.ip; });
      comparar("ARP aprendida", ips.indexOf("192.168.1.20") >= 0, true);
    })();

    // Celda de prueba para los modos de radio: un router con wlan0 en modo
    // ap y dos clientes asociados a menos de 250 unidades.
    function armarCelda(extraR1) {
      var r1 = fabRouter("r1",
        [{ id: "wlan0", ip: "10.0.0.1", prefijo: 26, medio: "wireless", modoRadio: "ap" }],
        [], extraR1 || { x: 150, y: 150 });
      var c1 = fabPc("c1", null, 24, null, { x: 90, y: 90 });
      c1.interfaces[0].habilitada = false;
      c1.interfaces[1].habilitada = true;
      c1.interfaces[1].modoRadio = "cliente";
      c1.interfaces[1].ip = "10.0.0.10";
      c1.interfaces[1].prefijo = 26;
      var c2 = fabPc("c2", null, 24, null, { x: 210, y: 90 });
      c2.interfaces[0].habilitada = false;
      c2.interfaces[1].habilitada = true;
      c2.interfaces[1].modoRadio = "cliente";
      c2.interfaces[1].ip = "10.0.0.20";
      c2.interfaces[1].prefijo = 26;
      return fabTopo([r1, c1, c2],
        [fabEnlace("l1", "r1", "wlan0", "c1", "wlan0", { tipo: "wireless" }),
         fabEnlace("l2", "r1", "wlan0", "c2", "wlan0", { tipo: "wireless" })]);
    }

    // 24. D18: dos clientes asociados entre sí no se entienden.
    (function () {
      var c1 = fabPc("c1", null, 24, null, { x: 0, y: 0 });
      c1.interfaces[0].habilitada = false;
      c1.interfaces[1].habilitada = true;
      c1.interfaces[1].modoRadio = "cliente";
      c1.interfaces[1].ip = "10.0.0.1";
      var c2 = fabPc("c2", null, 24, null, { x: 100, y: 0 });
      c2.interfaces[0].habilitada = false;
      c2.interfaces[1].habilitada = true;
      c2.interfaces[1].modoRadio = "cliente";
      c2.interfaces[1].ip = "10.0.0.2";
      var est = crearEstado(fabTopo([c1, c2],
        [fabEnlace("l1", "c1", "wlan0", "c2", "wlan0", { tipo: "wireless" })]));
      var res = ping(est, "c1", "10.0.0.2");
      comparar("D18 cliente contra cliente", res.diagnostico && res.diagnostico.codigo, "D18");
    })();

    // 25. D19: cliente asociado a un AP deshabilitado.
    (function () {
      var topo = armarCelda();
      for (var i = 0; i < topo.dispositivos.length; i++) {
        if (topo.dispositivos[i].id === "r1") {
          topo.dispositivos[i].interfaces[0].habilitada = false;
        }
      }
      var res = ping(crearEstado(topo), "c1", "10.0.0.20");
      comparar("D19 sin punto de acceso", res.diagnostico && res.diagnostico.codigo, "D19");
      comparar("D19 nunca es D02", res.diagnostico && res.diagnostico.codigo === "D02", false);
    })();

    // 26. Dos clientes de la misma celda se ven sin pasar por el router.
    (function () {
      var est = crearEstado(armarCelda());
      var res = ping(est, "c1", "10.0.0.20");
      comparar("celda mismo segmento exito", res.exito, true);
      comparar("celda sin saltos por el router", res.saltos.length, 2);
      var tocaRouter = res.saltos.some(function (s) { return s.dispositivo === "r1"; });
      comparar("celda el router no reenvía", tocaRouter, false);
      var texto = res.pasos.map(function (p) { return p.titulo + " " + p.detalle; }).join(" ");
      comparar("celda el paso nombra al AP", texto.indexOf("punto de acceso") >= 0, true);
    })();

    // 27. Bridge contra bridge en alcance: la trama pasa transparente.
    (function () {
      var pc1 = fabPc("pc1", null, 24, null, { x: 0, y: 0 });
      pc1.interfaces[0].habilitada = false;
      pc1.interfaces[1].habilitada = true;
      pc1.interfaces[1].modoRadio = "bridge";
      pc1.interfaces[1].ip = "10.0.0.1";
      var pc2 = fabPc("pc2", null, 24, null, { x: 100, y: 0 });
      pc2.interfaces[0].habilitada = false;
      pc2.interfaces[1].habilitada = true;
      pc2.interfaces[1].modoRadio = "bridge";
      pc2.interfaces[1].ip = "10.0.0.2";
      var est = crearEstado(fabTopo([pc1, pc2],
        [fabEnlace("l1", "pc1", "wlan0", "pc2", "wlan0", { tipo: "wireless" })]));
      comparar("bridge en alcance anda", ping(est, "pc1", "10.0.0.2").exito, true);
    })();

    // 28. D15 en el aire: misma celda, subredes distintas, con texto de AP.
    (function () {
      var topo = armarCelda();
      for (var i = 0; i < topo.dispositivos.length; i++) {
        if (topo.dispositivos[i].id === "c2") {
          topo.dispositivos[i].interfaces[1].ip = "10.0.1.5";
          topo.dispositivos[i].interfaces[1].prefijo = 24;
        }
      }
      var res = ping(crearEstado(topo), "c1", "10.0.1.5");
      comparar("D15 en el aire", res.diagnostico && res.diagnostico.codigo, "D15");
      comparar("D15 menciona al AP",
        res.diagnostico && res.diagnostico.explicacion.indexOf("punto de acceso") >= 0, true);
      comparar("D15 en el aire titula por el AP",
        res.diagnostico && res.diagnostico.titulo.indexOf("punto de acceso") >= 0, true);
    })();

    // Dos routers unidos punto a punto: pc1 — sw1 — r1 === r2 — sw2 — pc2.
    function dosRouters(rutasR1, rutasR2) {
      return fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, "192.168.1.1"),
         fabPc("pc2", "192.168.2.10", 24, "192.168.2.1"),
         fabRouter("r1", [
           { id: "g0/0", ip: "192.168.1.1", prefijo: 24 },
           { id: "g0/1", ip: "10.0.0.1", prefijo: 30 }
         ], rutasR1),
         fabRouter("r2", [
           { id: "g0/0", ip: "10.0.0.2", prefijo: 30 },
           { id: "g0/1", ip: "192.168.2.1", prefijo: 24 }
         ], rutasR2),
         fabSwitch("sw1"), fabSwitch("sw2")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "r1", "g0/0", "sw1", "fa0/2"),
         fabEnlace("l3", "r1", "g0/1", "r2", "g0/0"),
         fabEnlace("l4", "r2", "g0/1", "sw2", "fa0/1"),
         fabEnlace("l5", "pc2", "eth0", "sw2", "fa0/2")]);
    }
    function routerDe(topo, id) {
      for (var k = 0; k < topo.dispositivos.length; k++) {
        if (topo.dispositivos[k].id === id) { return topo.dispositivos[k]; }
      }
      return null;
    }

    // 29. El campo gateway del router funciona como ruta por defecto.
    (function () {
      var topo = dosRouters([], []);
      routerDe(topo, "r1").gateway = "10.0.0.2";
      routerDe(topo, "r2").gateway = "10.0.0.1";
      comparar("gateway de router como ruta por defecto",
        ping(crearEstado(topo), "pc1", "192.168.2.10").exito, true);
    })();

    // 30. Un gateway fuera de toda red conectada no sirve: D11.
    (function () {
      var topo = dosRouters([], []);
      routerDe(topo, "r1").gateway = "172.16.0.1";
      routerDe(topo, "r2").gateway = "10.0.0.1";
      comparar("gateway de router inalcanzable da D11",
        ping(crearEstado(topo), "pc1", "192.168.2.10").diagnostico.codigo, "D11");
    })();

    // 31. Una 0.0.0.0/0 explícita le gana al campo gateway.
    (function () {
      var topo = dosRouters([{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "10.0.0.2" }],
        [{ destino: "192.168.1.0", prefijo: 24, siguienteSalto: "10.0.0.1" }]);
      routerDe(topo, "r1").gateway = "192.168.1.99";
      var est = crearEstado(topo);
      var r = rutaElegida(est, "r1", "192.168.2.10");
      comparar("ruta por defecto explícita le gana al gateway", r && r.siguienteSalto, "10.0.0.2");
      comparar("ruta por defecto explícita llega", ping(est, "pc1", "192.168.2.10").exito, true);
    })();

    // 32. D21: ping al broadcast de la propia subred.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "10.45.7.66", 27, "10.45.7.65"), fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1")]);
      comparar("D21 ping a broadcast",
        ping(crearEstado(topo), "pc1", "10.45.7.95").diagnostico.codigo, "D21");
    })();

    // 33. D20: IP libre de la propia subred. D13 sólo si el equipo existe.
    (function () {
      var topo = fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null),
         fabPc("pc2", "192.168.1.20", 24, null),
         fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "pc2", "eth0", "sw1", "fa0/2")]);
      comparar("D20 IP libre, no D13",
        ping(crearEstado(topo), "pc1", "192.168.1.77").diagnostico.codigo, "D20");
      routerDe(topo, "pc2").interfaces[0].habilitada = false;
      comparar("D13 interfaz del destino deshabilitada",
        ping(crearEstado(topo), "pc1", "192.168.1.20").diagnostico.codigo, "D13");
    })();

    // 34. D22: la ruta existe pero el siguiente salto no es alcanzable.
    (function () {
      var topo = dosRouters([{ destino: "192.168.2.0", prefijo: 24, siguienteSalto: "10.99.99.99" }], []);
      var res = ping(crearEstado(topo), "pc1", "192.168.2.10");
      comparar("D22 siguiente salto fuera de las redes conectadas", res.diagnostico.codigo, "D22");
      comparar("D22 menciona el siguiente salto",
        res.diagnostico.explicacion.indexOf("10.99.99.99") >= 0, true);
    })();

    // 35. D23: bucle de enrutamiento entre r1 y r2.
    (function () {
      var topo = dosRouters([{ destino: "192.168.9.0", prefijo: 24, siguienteSalto: "10.0.0.2" }],
        [{ destino: "192.168.9.0", prefijo: 24, siguienteSalto: "10.0.0.1" }]);
      var res = ping(crearEstado(topo), "pc1", "192.168.9.5");
      comparar("D23 TTL agotado por bucle", res.diagnostico.codigo, "D23");
      comparar("D23 nombra los dos routers",
        res.diagnostico.explicacion.indexOf("r1 → r2 → r1") >= 0, true);
    })();

    // 37. D09 nombra al equipo que no alcanza su gateway.
    (function () {
      var pc = fabPc("pc1", "192.168.1.10", 24, "192.168.2.1");
      pc.nombre = "PC-Aula";
      var topo = fabTopo([pc, fabSwitch("sw1")], [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1")]);
      var res = ping(crearEstado(topo), "pc1", "10.9.9.9");
      comparar("D09 nombra al equipo", res.diagnostico && res.diagnostico.explicacion.indexOf("la red de PC-Aula") >= 0, true);
    })();

    // 38 a 42. Internet y nombres: pc — sw — r1 — nube.
    // r1 sale a internet con NAT en g0/1, salvo que se pida lo contrario.
    function conInternet(rutasR1, dnsPc, sinNat) {
      var pcN = fabPc("pc1", "192.168.1.10", 24, "192.168.1.1");
      pcN.dns = dnsPc;
      var nube = {
        id: "nube", tipo: "internet", nombre: "Internet", x: 300, y: 0, encendido: true,
        interfaces: [{ id: "eth0", nombre: "eth0", medio: "ethernet", habilitada: true, modo: "estatico", ip: "200.45.7.1", prefijo: 30, mac: "02:00:00:00:09:01" }],
        gateway: null, dns: null, rutas: [], dhcp: null
      };
      var r1N = fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }, { id: "g0/1", ip: "200.45.7.2", prefijo: 30 }], rutasR1);
      if (!sinNat) { r1N.interfaces[1].nat = true; }
      return fabTopo(
        [pcN, fabSwitch("sw1"), nube, r1N],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"),
         fabEnlace("l2", "r1", "g0/0", "sw1", "fa0/2"),
         fabEnlace("l3", "r1", "g0/1", "nube", "eth0")]);
    }
    (function () {
      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      var rIp = ping(crearEstado(conInternet(porDefecto, "8.8.8.8")), "pc1", "8.8.8.8");
      comparar("internet responde una IP pública", rIp.exito, true);
      var rNombre = ping(crearEstado(conInternet(porDefecto, "8.8.8.8")), "pc1", "google.com");
      comparar("ping a google.com resuelve y llega", rNombre.exito && rNombre.ipResuelta, "142.250.79.46");
      comparar("sin DNS configurado da D24",
        ping(crearEstado(conInternet(porDefecto, null)), "pc1", "google.com").diagnostico.codigo, "D24");
      comparar("nombre desconocido da D25",
        ping(crearEstado(conInternet(porDefecto, "8.8.8.8")), "pc1", "noexiste.example").diagnostico.codigo, "D25");
      var rSinRuta = ping(crearEstado(conInternet([], "8.8.8.8")), "pc1", "google.com");
      comparar("router sin salida a internet: el DNS no responde (D26)", rSinRuta.diagnostico.codigo, "D26");
    })();

    // 42b. DNS real: la interfaz entrega una respuesta de un resolvedor público; el Motor la valida y la usa.
    (function () {
      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      function est() { return crearEstado(conInternet(porDefecto, "8.8.8.8")); }
      // Sin respuesta real, un nombre que la simulación no conoce falla y avisa que se podría preguntar afuera.
      var sin = ping(est(), "pc1", "example.com");
      comparar("DNS real: sin dato, D25 y nombreSinResolver", [sin.diagnostico.codigo, sin.nombreSinResolver], ["D25", { nombre: "example.com", tipo: "A" }]);
      var sinDns = consultarDns(est(), "pc1", "www.example.com", "A");
      comparar("DNS real: consultarDns también avisa", sinDns.nombreSinResolver, { nombre: "www.example.com", tipo: "A" });
      var sinConectar = conectar(est(), "pc1", "example.com", "tcp", 80);
      comparar("DNS real: conectar también avisa", sinConectar.nombreSinResolver, { nombre: "example.com", tipo: "A" });
      var sinServidor = conInternet(porDefecto, null);
      comparar("DNS real: sin servidor DNS (D24) no avisa", ping(crearEstado(sinServidor), "pc1", "example.com").nombreSinResolver || null, null);
      comparar("DNS real: un PTR no avisa", consultarDns(est(), "pc1", "8.8.4.4", "PTR").nombreSinResolver || null, null);
      // Con la respuesta real cargada, resuelve y el recorrido lo dice.
      var e1 = est();
      var carga = cargarDnsReal(e1, "example.com", "A", { rcode: 0, registros: [{ nombre: "example.com", tipo: "A", valor: "93.184.216.34", ttl: 100 }] });
      comparar("DNS real: carga válida", [carga.ok, carga.registros.length], [true, 1]);
      var conReal = ping(e1, "pc1", "example.com");
      comparar("DNS real: el ping resuelve a la IP real", [conReal.exito, conReal.ipResuelta], [true, "93.184.216.34"]);
      comparar("DNS real: el recorrido dice que es real",
        conReal.pasos.some(function (x) { return /DNS público real/.test(x.titulo); }), true);
      // CNAME + A en una sola respuesta.
      var e2 = est();
      cargarDnsReal(e2, "www.example.com", "A", { rcode: 0, registros: [
        { nombre: "www.example.com", tipo: "CNAME", valor: "example.com.", ttl: 60 },
        { nombre: "example.com", tipo: "A", valor: "93.184.216.34", ttl: 60 }] });
      comparar("DNS real: CNAME y A", ping(e2, "pc1", "www.example.com").ipResuelta, "93.184.216.34");
      // Conectar a un nombre real: la IP atiende web; otro puerto no; y otro estado no hereda nada.
      comparar("DNS real: conectar al puerto 80 de un nombre real", conectar(e1, "pc1", "example.com", "tcp", 80).exito, true);
      comparar("DNS real: conectar al puerto 22 de un nombre real", conectar(e1, "pc1", "example.com", "tcp", 22).exito, false);
      comparar("DNS real: lo real no pasa a otro estado", conectar(est(), "pc1", "93.184.216.34", "tcp", 80).diagnostico.codigo, "D33");
      // Un nombre que no existe de verdad da el D25 de siempre.
      var e3 = est();
      cargarDnsReal(e3, "noexiste-de-verdad.com", "A", { rcode: 3, registros: [] });
      var inex = ping(e3, "pc1", "noexiste-de-verdad.com");
      comparar("DNS real: NXDOMAIN real da D25 sin volver a avisar", [inex.diagnostico.codigo, inex.nombreSinResolver || null], ["D25", null]);
      // Lo que la simulación ya sabe no se pisa con un dato real.
      var e4 = est();
      cargarDnsReal(e4, "google.com", "A", { rcode: 0, registros: [{ nombre: "google.com", tipo: "A", valor: "93.184.216.34", ttl: 60 }] });
      comparar("DNS real: google.com sigue siendo el simulado", ping(e4, "pc1", "google.com").ipResuelta, "142.250.79.46");
      // Validación de lo que viene de afuera.
      var e5 = est();
      var mezcla = cargarDnsReal(e5, "example.com", "A", { rcode: 0, registros: [
        { nombre: "example.com", tipo: "A", valor: "10.0.0.1", ttl: 60 },
        { nombre: "example.com", tipo: "A", valor: "127.0.0.1", ttl: 60 },
        { nombre: "example.com", tipo: "A", valor: "<img src=x onerror=alert(1)>", ttl: 60 },
        { nombre: "example.com", tipo: "TXT", valor: "hola", ttl: 60 },
        { nombre: "example.com", tipo: "A", valor: "93.184.216.34", ttl: 999999 }] });
      // Un CNAME que no termina en una dirección: falla limpio, sin romper ni decir «dirección no válida».
      var eCname = est();
      cargarDnsReal(eCname, "solo-cname.com", "A", { rcode: 0, registros: [{ nombre: "solo-cname.com", tipo: "CNAME", valor: "otro.net", ttl: 60 }] });
      var pCname = ping(eCname, "pc1", "solo-cname.com");
      var cCname = conectar(eCname, "pc1", "solo-cname.com", "tcp", 80);
      comparar("DNS real: un CNAME sin dirección falla limpio en ping y conectar",
        [pCname.exito, pCname.diagnostico.codigo, cCname.exito, cCname.diagnostico.codigo], [false, "D25", false, "D25"]);
      comparar("DNS real: dice que existe pero no tiene registros A", /existe, pero no tiene registros A/.test(pCname.diagnostico.explicacion), true);
      comparar("DNS real: sólo queda el registro válido, con el TTL acotado",
        [mezcla.ok, mezcla.registros.length, mezcla.registros[0].valor, mezcla.registros[0].ttl, mezcla.descartados], [true, 1, "93.184.216.34", 300, 4]);
      // Un registro de otro nombre no es la respuesta.
      var ajeno = cargarDnsReal(est(), "example.com", "A", { rcode: 0, registros: [
        { nombre: "example.com", tipo: "A", valor: "93.184.216.34", ttl: 60 },
        { nombre: "otro.net", tipo: "A", valor: "198.51.100.7", ttl: 60 }] });
      comparar("DNS real: un registro de otro nombre no entra", [ajeno.registros.length, ajeno.registros[0].valor], [1, "93.184.216.34"]);
      var soloAjeno = est();
      comparar("DNS real: si todo es de otro nombre no se carga",
        cargarDnsReal(soloAjeno, "example.com", "A", { rcode: 0, registros: [{ nombre: "otro.net", tipo: "A", valor: "198.51.100.7", ttl: 60 }] }).ok, false);
      comparar("DNS real: lo ajeno no queda como servidor web",
        conectar(soloAjeno, "pc1", "198.51.100.7", "tcp", 80).diagnostico.codigo, "D33");
      // NODATA: el nombre existe pero no tiene ese tipo; no es «no existe».
      var eVacio = est();
      comparar("DNS real: NODATA se carga", cargarDnsReal(eVacio, "example.com", "MX", { rcode: 0, registros: [] }).vacio, true);
      var rVacio = consultarDns(eVacio, "pc1", "example.com", "MX");
      comparar("DNS real: NODATA da D25 que dice que existe sin registros",
        [rVacio.diagnostico.codigo, /existe, pero no tiene registros MX/.test(rVacio.diagnostico.explicacion), rVacio.nombreSinResolver || null], ["D25", true, null]);
      // Un nombre público que la simulación no tiene cargado no se declara inexistente.
      ["mercadolibre.com", "clarin.com.ar", "sitio.io", "mail.google.com"].forEach(function (n) {
        var r = ping(est(), "pc1", n);
        var textos = r.pasos.map(function (x) { return x.detalle; }).concat((r.tramas || []).map(function (t) { return t.info || ""; })).join(" ");
        comparar("DNS: " + n + " sin cargar no dice que no existe",
          [r.diagnostico.codigo, r.diagnostico.titulo, /no existe en|puede estar mal escrito|no está registrado|: no existe/.test(r.diagnostico.explicacion + " " + textos)],
          ["D25", "La simulación no conoce ese nombre", false]);
      });
      comparar("DNS: un nombre reservado sigue sin existir afuera",
        [ping(est(), "pc1", "intranet.local").diagnostico.titulo, /\.local no existe en internet/.test(ping(est(), "pc1", "intranet.local").diagnostico.explicacion)],
        ["El nombre no existe", true]);
      // Un nombre cargado, pedido con un tipo que la simulación no tiene, no es un nombre desconocido.
      var sinTipo = consultarDns(est(), "pc1", "google.com", "CNAME");
      comparar("DNS: un nombre cargado sin ese tipo no figura como desconocido",
        [sinTipo.diagnostico.titulo, /no está entre/.test(sinTipo.diagnostico.explicacion),
          /no tiene cargado ese nombre/.test(sinTipo.pasos.map(function (x) { return x.detalle; }).join(" ")), sinTipo.nombreSinResolver],
        ["La simulación no tiene ese registro", false, false, { nombre: "google.com", tipo: "CNAME" }]);
      // La sugerencia sirve con el interruptor apagado o prendido, y no lo ofrece para un PTR.
      comparar("DNS: la sugerencia no manda a prender lo que puede estar prendido",
        /^Para preguntarlo afuera hace falta/.test(ping(est(), "pc1", "mercadolibre.com").diagnostico.sugerencia), true);
      var ptrNombre = consultarDns(est(), "pc1", "mercadolibre.com", "PTR");
      comparar("DNS: un PTR de un nombre no sugiere el DNS real",
        [/Resolver nombres reales/.test(ptrNombre.diagnostico.sugerencia), ptrNombre.nombreSinResolver || null], [false, null]);
      // Un nombre de la zona de un servidor de la red no se ofrece afuera.
      var conZona = conInternet(porDefecto, "8.8.8.8");
      var srvZona = fabPc("srvz", "192.168.1.53", 24, "192.168.1.1");
      srvZona.tipo = "servidor"; srvZona.nombre = "SRV-Escuela";
      srvZona.servicios = { dns: { zona: "escuela.edu.ar", registros: [], recursivo: true } };
      conZona.dispositivos.push(srvZona);
      var interno = ping(crearEstado(conZona), "pc1", "intranet.escuela.edu.ar");
      comparar("DNS: un nombre de una zona propia no se manda afuera",
        [interno.diagnostico.codigo, interno.nombreSinResolver || null, /SRV-Escuela/.test(interno.diagnostico.explicacion),
          /SRV-Escuela/.test(interno.diagnostico.sugerencia)],
        ["D25", null, true, true]);
      // Un subdominio de una zona simulada (mail.google.com) también se puede preguntar afuera.
      var eSub = est();
      comparar("DNS real: un subdominio de una zona simulada avisa", ping(eSub, "pc1", "mail.google.com").nombreSinResolver, { nombre: "mail.google.com", tipo: "A" });
      cargarDnsReal(eSub, "mail.google.com", "A", { rcode: 0, registros: [{ nombre: "mail.google.com", tipo: "A", valor: "142.250.80.5", ttl: 60 }] });
      comparar("DNS real: el subdominio resuelve con lo real", ping(eSub, "pc1", "mail.google.com").ipResuelta, "142.250.80.5");
      var muchos = [];
      for (var q = 0; q < 25; q++) { muchos.push({ nombre: "example.com", tipo: "A", valor: "93.184.216." + (q + 1), ttl: 60 }); }
      var tope = cargarDnsReal(est(), "example.com", "A", { rcode: 0, registros: muchos });
      comparar("DNS real: a lo sumo 20 registros", [tope.ok, tope.registros.length, tope.descartados], [true, 20, 5]);
      comparar("DNS real: sin registros válidos no se carga",
        cargarDnsReal(est(), "example.com", "A", { rcode: 0, registros: [{ nombre: "example.com", tipo: "A", valor: "10.1.1.1" }] }).ok, false);
      comparar("DNS real: nombre inválido", cargarDnsReal(est(), "a b.com", "A", { rcode: 3, registros: [] }).ok, false);
      comparar("DNS real: tipo no permitido", cargarDnsReal(est(), "example.com", "TXT", { rcode: 3, registros: [] }).ok, false);
      comparar("DNS real: rcode desconocido", cargarDnsReal(est(), "example.com", "A", { rcode: 5, registros: [] }).ok, false);
      comparar("DNS real: respuesta que no es un objeto", cargarDnsReal(est(), "example.com", "A", "hola").ok, false);
      comparar("DNS real: un MX necesita prioridad", cargarDnsReal(est(), "example.com", "MX", { rcode: 0, registros: [{ nombre: "example.com", tipo: "MX", valor: "mail.example.com", ttl: 60 }] }).ok, false);
      comparar("DNS real: nombres válidos e inválidos",
        ["example.com", "www.ejemplo.com.ar", "xn--bcher-kva.ch", "a-b.example.org", "solo", "a..b.com", "-a.com", "a.com-", "a.c", "a.123", "x".repeat(64) + ".com", "a b.com", ""].map(nombreDnsValido),
        [true, true, true, true, false, false, false, false, false, false, false, false, false]);
    })();

    // 43. Una PC con la nube como gateway directo llega a internet.
    (function () {
      var pcD = fabPc("pc1", "200.45.7.2", 30, "200.45.7.1");
      pcD.dns = "8.8.8.8";
      var nubeD = {
        id: "nube", tipo: "internet", nombre: "Internet", x: 300, y: 0, encendido: true,
        interfaces: [{ id: "eth0", nombre: "eth0", medio: "ethernet", habilitada: true, modo: "estatico", ip: "200.45.7.1", prefijo: 30, mac: "02:00:00:00:09:01" }],
        gateway: null, dns: null, rutas: [], dhcp: null
      };
      var topoD = fabTopo([pcD, nubeD], [fabEnlace("l1", "pc1", "eth0", "nube", "eth0")]);
      comparar("nube como gateway directo: ping a IP pública", ping(crearEstado(topoD), "pc1", "8.8.8.8").exito, true);
      comparar("nube como gateway directo: ping a google.com", ping(crearEstado(topoD), "pc1", "google.com").exito, true);
    })();

    // 44. Una IP privada que no existe no es un bucle: internet la descarta.
    (function () {
      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      var rPriv = ping(crearEstado(conInternet(porDefecto, "8.8.8.8")), "pc1", "10.9.9.9");
      comparar("IP privada inexistente: D11 en internet, no D23", rPriv.diagnostico.codigo, "D11");
      comparar("D11 de internet explica la dirección privada",
        rPriv.diagnostico.explicacion.indexOf("dirección privada") >= 0, true);
    })();

    // 45. Reglas de filtrado: huéspedes — r1 — servidores, y r1 — r2 — srv2.
    function conFiltro(reglasR1, reglasR2) {
      var r1 = fabRouter("r1", [
        { id: "g0/0", ip: "10.0.1.1", prefijo: 24 },
        { id: "g0/1", ip: "10.0.2.1", prefijo: 24 },
        { id: "g0/2", ip: "10.0.9.1", prefijo: 30 }
      ], [{ destino: "10.0.3.0", prefijo: 24, siguienteSalto: "10.0.9.2" }]);
      r1.reglas = reglasR1 || [];
      var r2 = fabRouter("r2", [
        { id: "g0/0", ip: "10.0.9.2", prefijo: 30 },
        { id: "g0/1", ip: "10.0.3.1", prefijo: 24 }
      ], [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "10.0.9.1" }]);
      r2.reglas = reglasR2 || [];
      return fabTopo(
        [fabPc("h1", "10.0.1.10", 24, "10.0.1.1"), fabPc("s1", "10.0.2.10", 24, "10.0.2.1"),
         fabPc("t3", "10.0.3.10", 24, "10.0.3.1"), r1, r2],
        [fabEnlace("l1", "h1", "eth0", "r1", "g0/0"), fabEnlace("l2", "s1", "eth0", "r1", "g0/1"),
         fabEnlace("l3", "r1", "g0/2", "r2", "g0/0"), fabEnlace("l4", "t3", "eth0", "r2", "g0/1")]);
    }
    (function () {
      var bloqueo = [{ accion: "bloquear", origen: "10.0.1.0/24", destino: "10.0.0.0/16" }];
      var rIda = ping(crearEstado(conFiltro(bloqueo)), "h1", "10.0.2.10");
      comparar("filtro: el huésped no llega al servidor (D27)", rIda.diagnostico && rIda.diagnostico.codigo, "D27");
      comparar("D27 nombra la regla", rIda.diagnostico.explicacion.indexOf("10.0.1.0/24 hacia 10.0.0.0/16") >= 0, true);
      comparar("filtro: el paso de reglas figura en el recorrido",
        rIda.pasos.some(function (p) { return p.titulo === "Revisar las reglas de filtrado de r1" && !p.ok; }), true);
      var rVuelta = ping(crearEstado(conFiltro(bloqueo)), "s1", "10.0.1.10");
      comparar("filtro: la respuesta bloqueada es D27, no D12", rVuelta.diagnostico && rVuelta.diagnostico.codigo, "D27");
      comparar("D27 de la vuelta lo explica", rVuelta.diagnostico.explicacion.indexOf("la respuesta") >= 0, true);
      comparar("filtro: lo que no coincide pasa", ping(crearEstado(conFiltro(bloqueo)), "s1", "10.0.3.10").exito, true);
      var conExcepcion = [{ accion: "permitir", origen: "10.0.1.0/24", destino: "10.0.2.0/24" }].concat(bloqueo);
      comparar("filtro: gana la primera regla que coincide", ping(crearEstado(conFiltro(conExcepcion)), "h1", "10.0.2.10").exito, true);
      var rLejos = ping(crearEstado(conFiltro([], [{ accion: "bloquear", origen: "10.0.1.0/24", destino: "10.0.3.0/24" }])), "h1", "10.0.3.10");
      comparar("filtro: un router intermedio con entrega directa también filtra", rLejos.diagnostico && rLejos.diagnostico.codigo, "D27");
      var desdeRouter = conFiltro([{ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0" }]);
      comparar("filtro: no se aplica al tráfico que genera el propio router",
        ping(crearEstado(desdeRouter), "r1", "10.0.2.10").exito, true);
      comparar("filtro: sin reglas todo pasa", ping(crearEstado(conFiltro()), "h1", "10.0.2.10").exito, true);
    })();

    // Firewall con estado: la respuesta de lo que dejó pasar vuelve aunque
    // una regla la bloquearía; lo que la regla frena a la ida, sigue frenado.
    (function () {
      var bloqueo = [{ accion: "bloquear", origen: "10.0.1.0/24", destino: "10.0.0.0/16" }];
      function conFirewall() {
        var topo = conFiltro(bloqueo);
        topo.dispositivos.forEach(function (d) { if (d.id === "r1") { d.modelo = "firewall"; } });
        return topo;
      }
      var resp = ping(crearEstado(conFirewall()), "s1", "10.0.1.10");
      comparar("firewall: deja volver la respuesta", resp.exito, true);
      comparar("firewall: el recorrido lo explica", (resp.pasos || []).some(function (p) {
        return /recuerda la conversación/.test(p.detalle || p.texto || p.descripcion || JSON.stringify(p));
      }) || JSON.stringify(resp).indexOf("recuerda la conversación") >= 0, true);
      comparar("firewall: lo que la regla frena a la ida sigue frenado",
        ping(crearEstado(conFirewall()), "h1", "10.0.2.10").diagnostico.codigo, "D27");
      comparar("router sin estado: la misma respuesta se bloquea",
        ping(crearEstado(conFiltro(bloqueo)), "s1", "10.0.1.10").diagnostico.codigo, "D27");
    })();

    // Rutas asimétricas: la ida va directo de r1 a r2 y la vuelta pasa por un
    // firewall que no vio el pedido. No conoce la conversación y aplica su regla.
    (function () {
      var r1 = fabRouter("r1", [
        { id: "g0/0", ip: "10.0.1.1", prefijo: 24 },
        { id: "g0/1", ip: "10.0.12.1", prefijo: 30 },
        { id: "g0/2", ip: "10.0.13.1", prefijo: 30 }
      ], [{ destino: "10.0.2.0", prefijo: 24, siguienteSalto: "10.0.12.2" }]);
      var r2 = fabRouter("r2", [
        { id: "g0/0", ip: "10.0.2.1", prefijo: 24 },
        { id: "g0/1", ip: "10.0.12.2", prefijo: 30 },
        { id: "g0/2", ip: "10.0.23.2", prefijo: 30 }
      ], [{ destino: "10.0.1.0", prefijo: 24, siguienteSalto: "10.0.23.1" }]);
      var fw = fabRouter("fw", [
        { id: "lan1", ip: "10.0.13.2", prefijo: 30 },
        { id: "wan", ip: "10.0.23.1", prefijo: 30 }
      ], [{ destino: "10.0.1.0", prefijo: 24, siguienteSalto: "10.0.13.1" },
          { destino: "10.0.2.0", prefijo: 24, siguienteSalto: "10.0.23.2" }]);
      fw.modelo = "firewall";
      fw.reglas = [{ accion: "bloquear", origen: "10.0.2.0/24", destino: "10.0.1.0/24" }];
      var topo = fabTopo(
        [fabPc("h1", "10.0.1.10", 24, "10.0.1.1"), fabPc("h2", "10.0.2.10", 24, "10.0.2.1"), r1, r2, fw],
        [fabEnlace("l1", "h1", "eth0", "r1", "g0/0"), fabEnlace("l2", "h2", "eth0", "r2", "g0/0"),
         fabEnlace("l3", "r1", "g0/1", "r2", "g0/1"), fabEnlace("l4", "r1", "g0/2", "fw", "lan1"),
         fabEnlace("l5", "fw", "wan", "r2", "g0/2")]);
      var res = ping(crearEstado(topo), "h1", "10.0.2.10");
      comparar("asimétrico: la respuesta la frena el firewall (D27)", res.diagnostico && res.diagnostico.codigo, "D27");
      comparar("asimétrico: el D27 explica que el firewall no vio la ida",
        /no pasó por él a la ida/.test(res.diagnostico.explicacion), true);
      comparar("asimétrico: no dice que el firewall deja volver la respuesta",
        /deja volver la respuesta/.test(res.diagnostico.explicacion), false);
    })();

    // Capas y tramas: pc1 — sw1 — r1 === r2 — sw2 — pc2.
    (function () {
      var rutas1 = [{ destino: "192.168.2.0", prefijo: 24, siguienteSalto: "10.0.0.2" }];
      var rutas2 = [{ destino: "192.168.1.0", prefijo: 24, siguienteSalto: "10.0.0.1" }];
      var topo = dosRouters(rutas1, rutas2);
      var est = crearEstado(topo);
      var res = ping(est, "pc1", "192.168.2.10");
      var ida = res.tramas.filter(function (t) { return t.sentido === "ida"; });
      var vuelta = res.tramas.filter(function (t) { return t.sentido === "vuelta"; });
      comparar("tramas: tres de ida y tres de vuelta", [ida.length, vuelta.length], [3, 3]);
      var macR1 = buscarInterfaz(buscarDispositivo(est, "r1"), "g0/0").mac;
      comparar("tramas: la primera va a la MAC de r1", [ida[0].de.dispositivo, ida[0].macDestino], ["pc1", macR1]);
      comparar("tramas: la primera cruza sw1 sin cambiar", ida[0].atraviesa, ["sw1"]);
      comparar("tramas: con los cables que cruza, en orden", ida[0].enlaces, ["l1", "l2"]);
      comparar("tramas: la última de ida termina en pc2", ida[2].a.dispositivo, "pc2");
      comparar("tramas: la IP no cambia en la ida", ida.every(function (t) {
        return t.ipOrigen === "192.168.1.10" && t.ipDestino === "192.168.2.10" && t.mensaje === "ICMP echo request";
      }), true);
      comparar("tramas: en cada salto las MAC son las de ese tramo", [ida[1].macOrigen, ida[1].macDestino], [
        buscarInterfaz(buscarDispositivo(est, "r1"), "g0/1").mac, buscarInterfaz(buscarDispositivo(est, "r2"), "g0/0").mac]);
      comparar("tramas: el TTL baja uno por router", ida.map(function (t) { return t.ttl; }), [64, 63, 62]);
      comparar("tramas: la vuelta invierte las IP", [vuelta[0].ipOrigen, vuelta[0].mensaje], ["192.168.2.10", "ICMP echo reply"]);
      comparar("TTL: r1 lo baja de 64 a 63", res.pasos.some(function (p) { return /de 64 a 63/.test(p.detalle); }), true);
      comparar("TTL: la respuesta llega con 62", res.respuestas[0].ttl, 62);
      comparar("capas: ARP es capa 2", res.pasos.filter(function (p) { return /ARP/.test(p.titulo); })
        .every(function (p) { return p.capa === 2; }), true);
      comparar("capas: la conexión física es capa 1", res.pasos[1].capa, 1);
      comparar("capas: buscar ruta es capa 3", res.pasos.filter(function (p) { return /^Buscar ruta/.test(p.titulo); })
        .every(function (p) { return p.capa === 3; }), true);
      comparar("capas: la tabla de capas", CAPAS[2], { osi: "Enlace", tcpip: "Acceso a la red", pdu: "trama" });

      var sinVuelta = ping(crearEstado(dosRouters(rutas1, [])), "pc1", "192.168.2.10");
      comparar("capas: los pasos de una vuelta fallida conservan la capa", sinVuelta.pasos.filter(function (p) {
        return /^Respuesta: /.test(p.titulo);
      }).every(function (p) { return p.capa !== undefined; }), true);
      comparar("tramas: la vuelta fallida llega hasta donde llegó",
        sinVuelta.tramas.filter(function (t) { return t.sentido === "vuelta"; }).length, 1);

      var bucle = ping(crearEstado(dosRouters([{ destino: "192.168.9.0", prefijo: 24, siguienteSalto: "10.0.0.2" }],
        [{ destino: "192.168.9.0", prefijo: 24, siguienteSalto: "10.0.0.1" }])), "pc1", "192.168.9.5");
      comparar("D23: el detalle no lista los 64 routers", bucle.diagnostico.explicacion.length < 300, true);

      var pcMal = fabPc("pc1", "192.168.1.10", 24, "192.168.2.1");
      var d09 = ping(crearEstado(fabTopo([pcMal, fabSwitch("sw1")], [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1")])), "pc1", "10.9.9.9");
      comparar("tramas: un D09 no llega a salir", [d09.diagnostico.codigo, d09.tramas.length], ["D09", 0]);
      comparar("tramas: un destino mal escrito tampoco", ping(est, "pc1", "1.2.3").tramas.length, 0);
    })();
    (function () {
      var topo = conFiltro([{ accion: "bloquear", origen: "10.0.1.0/24", destino: "10.0.0.0/16" }]);
      topo.dispositivos.forEach(function (d) { if (d.id === "r1") { d.modelo = "firewall"; } });
      var res = ping(crearEstado(topo), "h1", "10.0.2.10");
      comparar("tramas: el bloqueo corta en el firewall",
        res.tramas.map(function (t) { return t.sentido + ":" + t.a.dispositivo; }), ["ida:r1"]);
      var porNombre = ping(crearEstado(conInternet([{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }], "8.8.8.8")), "pc1", "google.com");
      comparar("capas: la consulta DNS es capa 7 y el ping empieza en la 1", [porNombre.pasos[0].capa,
        porNombre.pasos.filter(function (p) { return p.capa !== 7; })[0].capa], [7, 1]);
      comparar("tramas: el ping a internet sale y vuelve",
        porNombre.tramas.map(function (t) { return t.sentido + ":" + t.a.dispositivo; }), ["ida:r1", "ida:nube", "vuelta:r1", "vuelta:pc1"]);
    })();

    // NAT de salida: pc1 (192.168.1.10) — r1 (g0/1 200.45.7.2) — nube.
    (function () {
      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      var con = ping(crearEstado(conInternet(porDefecto, "8.8.8.8")), "pc1", "8.8.8.8");
      comparar("NAT: con NAT responde", con.exito, true);
      comparar("NAT: el paso de traducción figura", con.pasos.some(function (p) {
        return p.titulo === "Traducir la dirección de origen (NAT)" && p.capa === 3 && /192\.168\.1\.10 por la de su puerto g0\/1, 200\.45\.7\.2/.test(p.detalle);
      }), true);
      comparar("NAT: las tramas de ida cambian la IP de origen en r1",
        con.tramas.filter(function (t) { return t.sentido === "ida"; }).map(function (t) { return t.ipOrigen; }), ["192.168.1.10", "200.45.7.2"]);
      var vueltas = con.tramas.filter(function (t) { return t.sentido === "vuelta"; });
      comparar("NAT: la respuesta sale de 8.8.8.8 hacia la IP pública y vuelve a la privada",
        vueltas.map(function (t) { return t.ipOrigen + ">" + t.ipDestino; }), ["8.8.8.8>200.45.7.2", "8.8.8.8>192.168.1.10"]);
      comparar("NAT: la respuesta llega con TTL 63", con.respuestas[0].ttl, 63);

      var sin = ping(crearEstado(conInternet(porDefecto, "8.8.8.8", true)), "pc1", "8.8.8.8");
      comparar("NAT: sin NAT da D28", sin.diagnostico && sin.diagnostico.codigo, "D28");
      comparar("D28 nombra la IP privada y el router", /192\.168\.1\.10/.test(sin.diagnostico.explicacion) && /r1/.test(sin.diagnostico.explicacion), true);
      comparar("D28 sugiere el puerto", /g0\/1/.test(sin.diagnostico.sugerencia), true);
      var sinNombre = ping(crearEstado(conInternet(porDefecto, "8.8.8.8", true)), "pc1", "google.com");
      comparar("NAT: sin NAT, el ping por nombre da D26 por falta de NAT",
        [sinNombre.diagnostico.codigo, /privada/.test(sinNombre.diagnostico.explicacion)], ["D26", true]);
      var est = crearEstado(conInternet(porDefecto, "8.8.8.8", true));
      comparar("NAT: advertencia en el router de borde sin NAT", advertenciasDe(est, "r1").some(function (a) { return a.codigo === "D28"; }), true);
      comparar("NAT: sin advertencia con NAT",
        advertenciasDe(crearEstado(conInternet(porDefecto, "8.8.8.8")), "r1").some(function (a) { return a.codigo === "D28"; }), false);

      var publica = conInternet(porDefecto, "8.8.8.8");
      publica.dispositivos.forEach(function (d) {
        if (d.id === "pc1") { d.interfaces[0].ip = "190.10.10.10"; d.gateway = "190.10.10.1"; }
        if (d.id === "r1") { d.interfaces[0].ip = "190.10.10.1"; }
      });
      var rPub = ping(crearEstado(publica), "pc1", "8.8.8.8");
      comparar("NAT: un origen público no se traduce",
        [rPub.exito, rPub.pasos.some(function (p) { return /NAT/.test(p.titulo); })], [true, false]);

      var fw = conInternet(porDefecto, "8.8.8.8");
      fw.dispositivos.forEach(function (d) {
        if (d.id === "r1") { d.modelo = "firewall"; d.reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "192.168.1.0/24" }]; }
      });
      var rFw = ping(crearEstado(fw), "pc1", "8.8.8.8");
      comparar("NAT: un firewall con NAT deja volver la respuesta y la traduce",
        [rFw.exito, rFw.pasos.some(function (p) { return p.titulo === "Traducir la dirección de origen (NAT)"; })], [true, true]);
    })();

    // DNS: pc1 y un servidor de la zona oficina.local detrás de r1 (con NAT).
    (function () {
      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      function oficina(opc) {
        opc = opc || {};
        var topo = conInternet(porDefecto, opc.dnsPc || "192.168.1.53", opc.sinNat);
        var srv = fabPc("srv", "192.168.1.53", 24, "192.168.1.1");
        srv.tipo = "servidor";
        srv.interfaces = [srv.interfaces[0]];
        srv.servicios = { dns: { zona: "oficina.local", recursivo: opc.recursivo !== false, registros: [
          { nombre: "www.oficina.local", tipo: "A", valor: "192.168.1.53" },
          { nombre: "intranet.oficina.local", tipo: "CNAME", valor: "www.oficina.local" },
          { nombre: "oficina.local", tipo: "MX", valor: "correo.oficina.local", prioridad: 10 },
          { nombre: "correo.oficina.local", tipo: "A", valor: "192.168.1.53" }
        ] } };
        topo.dispositivos.push(srv);
        topo.enlaces.push(fabEnlace("l9", "srv", "eth0", "sw1", "fa0/3"));
        return topo;
      }
      function titulos(res) { return res.pasos.map(function (p) { return p.titulo; }).join(" | "); }
      var est = crearEstado(oficina());
      var www = consultarDns(est, "pc1", "www.oficina.local", "A");
      comparar("DNS: el servidor propio responde con autoridad",
        [www.exito, www.respuesta.autoritativa, www.respuesta.registros.map(function (x) { return x.valor; })], [true, true, ["192.168.1.53"]]);
      comparar("DNS: sin pasar por la raíz", /raíz/.test(titulos(www)), false);
      comparar("DNS: la consulta al servidor es recursiva", /consulta recursiva/.test(www.pasos[0].titulo) && www.pasos[0].capa === 7, true);
      var alias = consultarDns(est, "pc1", "intranet.oficina.local", "A");
      comparar("DNS: el CNAME trae la cadena", alias.respuesta.registros.map(function (x) { return x.tipo; }), ["CNAME", "A"]);
      var mx = consultarDns(est, "pc1", "oficina.local", "MX");
      comparar("DNS: MX con prioridad", [mx.respuesta.registros[0].valor, mx.respuesta.registros[0].prioridad], ["correo.oficina.local", 10]);
      var falta = consultarDns(est, "pc1", "fotos.oficina.local", "A");
      comparar("DNS: un nombre que no está en la zona da D25 sin salir",
        [falta.diagnostico.codigo, /oficina\.local/.test(falta.diagnostico.explicacion), /raíz/.test(titulos(falta))], ["D25", true, false]);

      var t0 = 1000000;
      var g1 = consultarDns(est, "pc1", "google.com", "A", { ahora: t0 });
      comparar("DNS: google.com por jerarquía", [g1.exito, g1.respuesta.registros[0].valor, g1.respuesta.autoritativa], [true, "142.250.79.46", false]);
      comparar("DNS: pasos raíz, .com y autoritativo, iterativos",
        ["Preguntar a la raíz (consulta iterativa)", "Preguntar al servidor de .com (consulta iterativa)", "Preguntar al autoritativo de google.com (consulta iterativa)"]
          .every(function (t) { return titulos(g1).indexOf(t) >= 0; }), true);
      comparar("DNS: respuesta no autoritativa", /respuesta no autoritativa/.test(g1.pasos[g1.pasos.length - 1].detalle), true);
      var g2 = consultarDns(est, "pc1", "google.com", "A", { ahora: t0 + 60000 });
      comparar("DNS: la segunda vez sale de la caché", [g2.respuesta.desdeCache, /raíz/.test(titulos(g2)), /le quedan 240 s/.test(titulos(g2) + g2.pasos.map(function (p) { return p.detalle; }).join(" "))],
        [true, false, true]);
      var g3 = consultarDns(est, "pc1", "google.com", "A", { ahora: t0 + 301000 });
      comparar("DNS: vencido el TTL, vuelve a preguntar", [g3.respuesta.desdeCache, /raíz/.test(titulos(g3))], [false, true]);
      vaciarCacheDns(est);
      comparar("DNS: vaciar la caché", consultarDns(est, "pc1", "google.com", "A", { ahora: t0 + 302000 }).respuesta.desdeCache, false);
      var ns = consultarDns(est, "pc1", "google.com", "NS");
      comparar("DNS: NS de google.com", ns.respuesta.registros[0].valor, "ns1.google.com");
      var wwwG = consultarDns(est, "pc1", "www.google.com", "A");
      comparar("DNS: www.google.com es un CNAME", wwwG.respuesta.registros.map(function (x) { return x.tipo; }), ["CNAME", "A"]);

      var afuera = consultarDns(crearEstado(oficina({ dnsPc: "8.8.8.8" })), "pc1", "www.oficina.local", "A");
      comparar("DNS: un nombre .local preguntado a 8.8.8.8 da D25 de la raíz",
        [afuera.diagnostico.codigo, /\.local no existe/.test(afuera.diagnostico.explicacion)], ["D25", true]);
      var publico = consultarDns(crearEstado(oficina({ dnsPc: "8.8.8.8" })), "pc1", "google.com", "A");
      comparar("DNS: 8.8.8.8 resuelve por jerarquía", [publico.exito, publico.respuesta.servidor], [true, "8.8.8.8 (Google Public DNS)"]);
      var noDns = consultarDns(crearEstado(oficina({ dnsPc: "192.168.1.1" })), "pc1", "google.com", "A");
      comparar("DNS: el router no es servidor DNS (D29)", [noDns.diagnostico.codigo, /router suele reenviar/.test(noDns.diagnostico.explicacion)], ["D29", true]);
      var sinSalida = consultarDns(crearEstado(oficina({ sinNat: true })), "pc1", "google.com", "A");
      comparar("DNS: el servidor sin salida a internet da D30", sinSalida.diagnostico.codigo, "D30");
      comparar("DNS: sin salida, los nombres propios igual responden",
        consultarDns(crearEstado(oficina({ sinNat: true })), "pc1", "www.oficina.local", "A").exito, true);
      var noRec = consultarDns(crearEstado(oficina({ recursivo: false })), "pc1", "google.com", "A");
      comparar("DNS: un servidor no recursivo no busca afuera", [noRec.diagnostico.codigo, /no busca nombres de afuera/.test(noRec.diagnostico.explicacion)], ["D25", true]);
      var pingNombre = ping(crearEstado(oficina()), "pc1", "intranet.oficina.local");
      comparar("DNS: ping a un nombre propio", [pingNombre.exito, pingNombre.ipResuelta], [true, "192.168.1.53"]);
      comparar("DNS: tipos de registro", TIPOS_REGISTRO, ["A", "CNAME", "MX", "NS", "PTR"]);

      // DNS inverso: el servidor tiene la zona 1.168.192.in-addr.arpa.
      var inv = oficina();
      inv.dispositivos.filter(function (d) { return d.id === "srv"; })[0].servicios.dns = { zona: "1.168.192.in-addr.arpa", recursivo: true, registros: [
        { nombre: "53.1.168.192.in-addr.arpa", tipo: "PTR", valor: "www.oficina.local" }
      ] };
      var estInv = crearEstado(inv);
      var ptr = consultarDns(estInv, "pc1", "192.168.1.53", "PTR");
      comparar("DNS inverso: la IP se consulta como su nombre in-addr.arpa",
        [ptr.exito, ptr.respuesta && ptr.respuesta.registros[0].valor, ptr.pasos[0].titulo, /53\.1\.168\.192\.in-addr\.arpa/.test(ptr.pasos[0].detalle)],
        [true, "www.oficina.local", "Convertir la IP en su nombre de zona inversa", true]);
      comparar("DNS inverso: responde con autoridad de su zona", ptr.respuesta.autoritativa, true);
      var sinPtr = consultarDns(estInv, "pc1", "192.168.1.54", "PTR");
      comparar("DNS inverso: una IP sin PTR en la zona da D25 nombrando la zona",
        [sinPtr.diagnostico.codigo, /1\.168\.192\.in-addr\.arpa/.test(sinPtr.diagnostico.explicacion)], ["D25", true]);
      var publicaPtr = consultarDns(crearEstado(oficina()), "pc1", "8.8.8.8", "PTR");
      var privadaSinZona = consultarDns(crearEstado(oficina()), "pc1", "192.168.1.54", "PTR");
      comparar("DNS inverso: una IP privada sin zona da D35 sin culpar al proveedor",
        [privadaSinZona.diagnostico.codigo, /proveedor/.test(privadaSinZona.diagnostico.explicacion), /privada/.test(privadaSinZona.diagnostico.explicacion)],
        ["D35", false, true]);
      // Router que reenvía DNS: la PC le pregunta al router, y el router resuelve con su DNS.
      var reenT = conInternet(porDefecto, "192.168.1.1", false);
      var rLan = reenT.dispositivos.filter(function (d) { return d.id === "r1"; })[0];
      rLan.reenviaDns = true;
      rLan.dns = "8.8.8.8";
      var reenvio = consultarDns(crearEstado(reenT), "pc1", "google.com", "A");
      comparar("DNS reenviado: el router resuelve con su DNS y responde al cliente",
        [reenvio.exito, reenvio.respuesta && reenvio.respuesta.registros[0].valor, reenvio.respuesta && reenvio.respuesta.autoritativa], [true, "142.250.79.46", false]);
      comparar("DNS reenviado: el paso dice que el router reenvía su consulta",
        titulos(reenvio).indexOf("Reenviar la consulta") >= 0, true);
      comparar("DNS reenviado: la respuesta viene del router, no de un servidor DNS propio",
        reenvio.respuesta && /r1|R1/.test(reenvio.respuesta.servidor), true);
      var sinReenvio = conInternet(porDefecto, "192.168.1.1", false);
      var consulta = consultarDns(crearEstado(sinReenvio), "pc1", "google.com", "A");
      comparar("DNS sin reenvío: el router no es servidor DNS (D29)", consulta.diagnostico && consulta.diagnostico.codigo, "D29");
      // Un router que reenvía a su propia IP no puede recursar sin fin: da un diagnóstico.
      var bucleT = conInternet(porDefecto, "192.168.1.1", false);
      var rBucle = bucleT.dispositivos.filter(function (d) { return d.id === "r1"; })[0];
      rBucle.reenviaDns = true;
      rBucle.dns = "192.168.1.1";
      var bucle = null;
      try { bucle = consultarDns(crearEstado(bucleT), "pc1", "google.com", "A"); } catch (e) { bucle = { error: String(e) }; }
      comparar("DNS reenviado en bucle: da un diagnóstico, sin error de pila",
        [!!bucle.diagnostico, bucle.error === undefined, bucle.diagnostico && bucle.diagnostico.codigo], [true, true, "D29"]);
      comparar("DNS: una IP pública da D35, no «el nombre no existe»",
        [publicaPtr.diagnostico.codigo, /no existe/.test(publicaPtr.diagnostico.explicacion), /árbol público de in-addr\.arpa/.test(publicaPtr.diagnostico.titulo)],
        ["D35", false, true]);
    })();

    // Hub y dominios: pc1 — sw1 — r1 === r2 — sw2 — pc2.
    (function () {
      var rutas1 = [{ destino: "192.168.2.0", prefijo: 24, siguienteSalto: "10.0.0.2" }];
      var rutas2 = [{ destino: "192.168.1.0", prefijo: 24, siguienteSalto: "10.0.0.1" }];
      var conSwitch = dominios(crearEstado(dosRouters(rutas1, rutas2)));
      comparar("dominios con switches: 5 de colisión y 3 de broadcast", [conSwitch.colision.length, conSwitch.broadcast.length], [5, 3]);
      var topoHub = dosRouters(rutas1, rutas2);
      routerDe(topoHub, "sw1").modelo = "hub";
      var conHub = dominios(crearEstado(topoHub));
      comparar("dominios con un hub: 4 de colisión y 3 de broadcast", [conHub.colision.length, conHub.broadcast.length], [4, 3]);
      comparar("el hub junta sus cables en un dominio de colisión",
        conHub.colision.some(function (d) { return d.enlaces.join(",") === "l1,l2"; }), true);
      var est = crearEstado(topoHub);
      var res = ping(est, "pc1", "192.168.2.10");
      comparar("ping a través de un hub", res.exito, true);
      var pc2Local = fabPc("pc3", "192.168.1.20", 24, "192.168.1.1");
      topoHub.dispositivos.push(pc2Local);
      topoHub.enlaces.push(fabEnlace("l6", "pc3", "eth0", "sw1", "fa0/3"));
      var local = ping(crearEstado(topoHub), "pc1", "192.168.1.20");
      comparar("el hub repite la trama por todos sus puertos",
        local.pasos.some(function (p) { return /repite la trama por todos sus puertos/.test(p.detalle); }), true);
      comparar("un hub no tiene tabla MAC", est.mac.sw1, undefined);
    })();

    // Conexiones TCP y UDP.
    (function () {
      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      var topo = conInternet(porDefecto, "192.168.1.53");
      var srv = fabPc("srv", "192.168.1.53", 24, "192.168.1.1");
      srv.tipo = "servidor";
      srv.interfaces = [srv.interfaces[0]];
      srv.servicios = { escuchando: [{ protocolo: "tcp", puerto: 80, nombre: "HTTP" }],
        dns: { zona: "oficina.local", recursivo: true, registros: [{ nombre: "www.oficina.local", tipo: "A", valor: "192.168.1.53" }] } };
      topo.dispositivos.push(srv);
      topo.enlaces.push(fabEnlace("l9", "srv", "eth0", "sw1", "fa0/3"));
      var sinPuerto;
      try { sinPuerto = conectar(crearEstado(topo), "pc1", "192.168.1.53", "tcp", NaN).diagnostico.codigo; } catch (e) { sinPuerto = e.message; }
      comparar("conectar sin puerto da un diagnóstico", sinPuerto, "ENTRADA");
      var http = conectar(crearEstado(topo), "pc1", "192.168.1.53", "tcp", 80);
      comparar("TCP: conexión HTTP establecida", http.exito, true);
      comparar("TCP: handshake de tres pasos", http.segmentos.slice(0, 3).map(function (x) { return x.flags; }), ["SYN", "SYN-ACK", "ACK"]);
      comparar("TCP: el ack del SYN-ACK es el seq del SYN más 1", http.segmentos[1].ack, http.segmentos[0].seq + 1);
      comparar("TCP: el pedido HTTP", http.segmentos[3].datos, "GET / HTTP/1.1");
      comparar("TCP: ocho segmentos con el cierre", http.segmentos.map(function (x) { return x.flags; }),
        ["SYN", "SYN-ACK", "ACK", "PSH-ACK", "PSH-ACK", "FIN-ACK", "FIN-ACK", "ACK"]);
      comparar("TCP: puerto efímero", http.segmentos[0].puertoOrigen >= 49152 && http.segmentos[0].puertoDestino === 80, true);
      comparar("TCP: pasos de capa 4 y 7", http.pasos.some(function (p) { return p.capa === 4; }) && http.pasos.some(function (p) { return p.capa === 7; }), true);
      var nombre = conectar(crearEstado(topo), "pc1", "www.oficina.local", "tcp", 80);
      comparar("TCP: se conecta a un nombre resolviéndolo antes", [nombre.exito, nombre.pasos[0].capa], [true, 7]);
      var cerrado = conectar(crearEstado(topo), "pc1", "192.168.1.53", "tcp", 22);
      comparar("TCP: puerto cerrado da D31 con SYN y RST",
        [cerrado.diagnostico.codigo, cerrado.segmentos.map(function (x) { return x.flags; })], ["D31", ["SYN", "RST-ACK"]]);
      var dnsUdp = conectar(crearEstado(topo), "pc1", "192.168.1.53", "udp", 53);
      comparar("UDP: DNS sin handshake, dos datagramas", [dnsUdp.exito, dnsUdp.segmentos.length, dnsUdp.segmentos[0].flags], [true, 2, ""]);
      var udpCerrado = conectar(crearEstado(topo), "pc1", "192.168.1.53", "udp", 69);
      comparar("UDP: puerto cerrado da D31 por ICMP", [udpCerrado.diagnostico.codigo, /ICMP/.test(udpCerrado.diagnostico.explicacion)], ["D31", true]);
      var google = conectar(crearEstado(topo), "pc1", "google.com", "tcp", 443);
      comparar("TCP: HTTPS a google.com con NAT",
        [google.exito, google.socket.cliente.split(":")[0], google.socket.vistoPorServidor.split(":")[0]], [true, "192.168.1.10", "200.45.7.2"]);
      comparar("TCP: el router no escucha en el 80 (D31)", conectar(crearEstado(topo), "pc1", "192.168.1.1", "tcp", 80).diagnostico.codigo, "D31");
      var sinRuta = conInternet([], "192.168.1.53");
      comparar("TCP: si la red no llega, el diagnóstico es el de la red",
        conectar(crearEstado(sinRuta), "pc1", "8.8.8.8", "tcp", 443).diagnostico.codigo, "D11");

      // Atiende el equipo al que llegó el paquete (SRE-1030). Un segundo
      // sitio, con su propia nube, tiene un servidor web público y otro con
      // la misma IP privada que srv.
      function conSitioB(abajo) {
        var t = JSON.parse(JSON.stringify(topo));
        var web = fabPc("web", "201.2.2.10", 24, "201.2.2.1");
        web.tipo = "servidor"; web.interfaces = [web.interfaces[0]]; web.interfaces[0].mac = "02:00:00:00:0b:10";
        web.servicios = { escuchando: [{ protocolo: "tcp", puerto: 80 }], dns: { zona: "sitio-b.local", recursivo: true, registros: [] } };
        var gemelo = fabPc("gemelo", "192.168.1.53", 24, "192.168.1.1");
        gemelo.tipo = "servidor"; gemelo.interfaces = [gemelo.interfaces[0]]; gemelo.interfaces[0].mac = "02:00:00:00:0b:53";
        gemelo.servicios = { escuchando: [{ protocolo: "tcp", puerto: 8080 }] };
        var rb = fabRouter("rb", [{ id: "g0/0", ip: "201.2.2.1", prefijo: 24 }, { id: "g0/1", ip: "200.9.9.2", prefijo: 30 }],
          [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.9.9.1" }]);
        rb.interfaces[0].mac = "02:00:00:00:0b:01"; rb.interfaces[1].mac = "02:00:00:00:0b:02";
        var nube2 = JSON.parse(JSON.stringify(t.dispositivos.filter(function (d) { return d.id === "nube"; })[0]));
        nube2.id = "nube2"; nube2.nombre = "Internet 2"; nube2.interfaces[0].ip = "200.9.9.1"; nube2.interfaces[0].mac = "02:00:00:00:0b:09";
        // El gemelo va primero: buscar la IP en toda la red lo encontraría a él.
        t.dispositivos.unshift(gemelo);
        t.dispositivos.push(web, rb, nube2, fabSwitch("swb"));
        t.enlaces.push(fabEnlace("b1", "web", "eth0", "swb", "fa0/1", abajo ? { estado: "down" } : {}),
          fabEnlace("b2", "rb", "g0/0", "swb", "fa0/2"), fabEnlace("b3", "rb", "g0/1", "nube2", "eth0", abajo ? { estado: "down" } : {}),
          fabEnlace("b4", "gemelo", "eth0", "swb", "fa0/3"));
        return t;
      }
      function cod(r) { return r.diagnostico ? r.diagnostico.codigo : null; }
      function expl(r) { return r.diagnostico ? r.diagnostico.explicacion : ""; }
      var lejos = conectar(crearEstado(conSitioB(true)), "pc1", "201.2.2.10", "tcp", 80);
      comparar("TCP: con el otro sitio desconectado, no se conecta a su servidor (D34)",
        [lejos.exito, cod(lejos), /es la IP de web/.test(expl(lejos)), /caído/.test(expl(lejos))], [false, "D34", true, true]);
      // Internet que une sitios (SRE-1031).
      var cruce = ping(crearEstado(conSitioB(false)), "pc1", "201.2.2.10");
      var deIda = cruce.tramas.filter(function (t) { return t.sentido === "ida"; });
      var deVuelta = cruce.tramas.filter(function (t) { return t.sentido === "vuelta"; });
      comparar("internet: la nube reenvía hacia el servidor de otro sitio",
        [cruce.exito, cruce.respondio, cruce.pasos.some(function (x) { return x.titulo === "Cruzar internet hacia web"; })], [true, "web", true]);
      comparar("internet: la ida cruza de una nube a la otra y llega por el router de borde",
        deIda.map(function (t) { return t.de.dispositivo + ">" + t.a.dispositivo + (t.medio === "internet" ? "*" : ""); }),
        ["pc1>r1", "r1>nube", "nube>nube2*", "nube2>rb", "rb>web"]);
      comparar("internet: la vuelta cruza al revés y el NAT la devuelve a la IP privada",
        [deVuelta.some(function (t) { return t.de.dispositivo === "nube2" && t.a.dispositivo === "nube" && t.medio === "internet"; }),
         deVuelta[deVuelta.length - 1].a.dispositivo, deVuelta[deVuelta.length - 1].ipDestino], [true, "pc1", "192.168.1.10"]);
      comparar("internet: los saltos pasan por las dos nubes (la animación cruza)",
        cruce.saltos.map(function (x) { return x.dispositivo; }).filter(function (id) { return /^nube/.test(id); }), ["nube", "nube2"]);
      var desdeNube = ping(crearEstado(conSitioB(false)), "nube", "201.2.2.10");
      comparar("internet: desde una nube, cruza directo; a una IP de afuera, responde sin dar vueltas",
        [desdeNube.exito, desdeNube.saltos.map(function (x) { return x.dispositivo; }).slice(0, 2),
         ping(crearEstado(conSitioB(false)), "nube", "8.8.8.8").exito], [true, ["nube", "nube2"], true]);
      var web = conectar(crearEstado(conSitioB(false)), "pc1", "201.2.2.10", "tcp", 80);
      comparar("TCP: se conecta al servidor de otro sitio, que ve la IP pública del NAT",
        [web.exito, web.socket && web.socket.vistoPorServidor.split(":")[0]], [true, "200.45.7.2"]);
      comparar("TCP: el servidor de otro sitio con el puerto cerrado da D31",
        cod(conectar(crearEstado(conSitioB(false)), "pc1", "201.2.2.10", "tcp", 22)), "D31");
      var sinNube = conSitioB(false);
      sinNube.enlaces = sinNube.enlaces.filter(function (e) { return e.id !== "b3"; });
      var aislado = ping(crearEstado(sinNube), "pc1", "201.2.2.10");
      comparar("internet: un sitio sin nube no se alcanza (D34)",
        [cod(aislado), /ninguna nube/.test(expl(aislado))], ["D34", true]);
      var sinNatB = conSitioB(false);
      sinNatB.dispositivos.forEach(function (d) { if (d.id === "r1") { d.interfaces[1].nat = false; } });
      comparar("internet: sin NAT, el origen privado no cruza (D28)", cod(ping(crearEstado(sinNatB), "pc1", "201.2.2.10")), "D28");
      // Dos sitios colgados de la misma nube, por un switch.
      var misma = JSON.parse(JSON.stringify(conSitioB(false)));
      misma.dispositivos = misma.dispositivos.filter(function (d) { return d.id !== "nube2"; });
      misma.dispositivos.forEach(function (d) {
        if (d.id === "nube") { d.interfaces[0].prefijo = 29; }
        if (d.id === "r1") { d.interfaces[1].prefijo = 29; }
        if (d.id === "rb") { d.interfaces[1].ip = "200.45.7.3"; d.interfaces[1].prefijo = 29; d.rutas = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }]; }
      });
      misma.dispositivos.push(fabSwitch("swi"));
      misma.enlaces = misma.enlaces.filter(function (e) { return e.id !== "l3" && e.id !== "b3"; });
      misma.enlaces.push(fabEnlace("i1", "nube", "eth0", "swi", "fa0/1"), fabEnlace("i2", "r1", "g0/1", "swi", "fa0/2"), fabEnlace("i3", "rb", "g0/1", "swi", "fa0/3"));
      // Una nube del sitio sin vecino en su red, cableada primero: se usa la
      // otra, que sí llega al servidor.
      var dosNubes = conSitioB(false);
      var nube3 = JSON.parse(JSON.stringify(dosNubes.dispositivos.filter(function (d) { return d.id === "nube2"; })[0]));
      nube3.id = "nube3"; nube3.interfaces[0].ip = "200.77.7.1"; nube3.interfaces[0].mac = "02:00:00:00:0c:09";
      dosNubes.dispositivos.push(nube3);
      dosNubes.enlaces.unshift(fabEnlace("b0", "swb", "fa0/5", "nube3", "eth0"));
      var porLaOtra = ping(crearEstado(dosNubes), "pc1", "201.2.2.10");
      comparar("internet: si una nube del sitio no tiene vecino, usa otra que sí", [porLaOtra.exito, porLaOtra.respondio], [true, "web"]);
      // Redirección de puertos (SRE-1021): el sitio B con el servidor privado,
      // RB con NAT y el TCP 8080 de su IP pública redirigido al 80 del servidor.
      function conPublicado() {
        var t = conSitioB(false);
        t.dispositivos.forEach(function (d) {
          if (d.id === "web") { d.interfaces[0].ip = "192.168.60.10"; d.gateway = "192.168.60.1"; }
          if (d.id === "rb") {
            d.interfaces[0].ip = "192.168.60.1"; d.interfaces[1].nat = true;
            d.redirecciones = [{ protocolo: "tcp", puerto: 8080, ipInterna: "192.168.60.10", puertoInterno: 80 }];
          }
        });
        return t;
      }
      var pub = conectar(crearEstado(conPublicado()), "pc1", "200.9.9.2", "tcp", 8080);
      function puertosSyn(r, de, a) {
        var t = r.tramas.filter(function (x) { return (x.flags === "SYN" || x.flags === "SYN-ACK") && x.de.dispositivo === de && x.a.dispositivo === a; })[0];
        return t ? t.ipOrigen + ":" + t.puertoOrigen + ">" + t.ipDestino + ":" + t.puertoDestino : null;
      }
      comparar("redirección: la conexión a la IP pública la atiende el servidor privado",
        [pub.exito, pub.socket && pub.socket.redirigidoA, pub.servicio], [true, "192.168.60.10:80", "HTTP"]);
      comparar("redirección: afuera el puerto público, adentro el interno, y la respuesta vuelve con el público",
        [puertosSyn(pub, "nube2", "rb").split(">")[1], puertosSyn(pub, "rb", "web").split(">")[1],
         puertosSyn(pub, "web", "rb").split(">")[0], puertosSyn(pub, "rb", "nube2").split(">")[0]],
        ["200.9.9.2:8080", "192.168.60.10:80", "192.168.60.10:80", "200.9.9.2:8080"]);
      var pingPub = ping(crearEstado(conPublicado()), "pc1", "200.9.9.2");
      var datosAdentro = pub.tramas.filter(function (x) { return x.datos && (x.ipDestino === "192.168.60.10" || x.ipOrigen === "192.168.60.10"); });
      var datosAfuera = pub.tramas.filter(function (x) { return x.datos && x.de.dispositivo === "nube2" && x.a.dispositivo === "rb"; });
      comparar("redirección: en la captura, adentro los datos son HTTP (puerto 80) y afuera, TCP (8080)",
        [datosAdentro.length > 0 && datosAdentro.every(function (x) { return x.protocolo === "HTTP"; }), datosAfuera.length > 0 && datosAfuera[0].protocolo],
        [true, "TCP"]);
      comparar("redirección: el ping (ICMP) a la IP pública lo responde el router",
        [pingPub.exito, pingPub.respondio, pingPub.redireccion], [true, "rb", null]);
      comparar("redirección: lo que genera el propio router no se redirige",
        cod(conectar(crearEstado(conPublicado()), "rb", "200.9.9.2", "tcp", 8080)), "D31");
      comparar("redirección: un puerto sin regla da D31 en el router",
        cod(conectar(crearEstado(conPublicado()), "pc1", "200.9.9.2", "tcp", 80)), "D31");
      var sinNatPub = conPublicado();
      sinNatPub.dispositivos.forEach(function (d) { if (d.id === "rb") { delete d.interfaces[1].nat; } });
      comparar("redirección: sólo se aplica a la IP del puerto con NAT",
        cod(conectar(crearEstado(sinNatPub), "pc1", "200.9.9.2", "tcp", 8080)), "D31");
      var cerradoPub = conPublicado();
      cerradoPub.dispositivos.forEach(function (d) { if (d.id === "web") { d.servicios.escuchando = []; } });
      var cerrado80 = conectar(crearEstado(cerradoPub), "pc1", "200.9.9.2", "tcp", 8080);
      comparar("redirección: si el servidor no escucha en el puerto interno, D31 con su nombre y ese puerto",
        [cod(cerrado80), /web/.test(expl(cerrado80)), /TCP 80\b/.test(expl(cerrado80))], ["D31", true, true]);
      // Un firewall con política bloquear: la regla ve el destino ya redirigido.
      var conFw = conPublicado();
      conFw.dispositivos.forEach(function (d) {
        if (d.id === "rb") {
          d.modelo = "firewall"; d.politica = "bloquear";
          d.reglas = [{ accion: "permitir", origen: "0.0.0.0/0", destino: "192.168.60.10/32", protocolo: "tcp", puerto: 80, entrada: "g0/1" }];
        }
      });
      comparar("redirección: el firewall filtra con el destino interno y deja volver la respuesta",
        conectar(crearEstado(conFw), "pc1", "200.9.9.2", "tcp", 8080).exito, true);
      var enMisma = ping(crearEstado(misma), "pc1", "201.2.2.10");
      comparar("internet: con los dos sitios en la misma nube, no cruza a otra",
        [enMisma.exito, enMisma.respondio, enMisma.tramas.some(function (t) { return t.medio === "internet"; })], [true, "web", false]);
      comparar("TCP: con la IP repetida en otro sitio, atiende el de su red",
        [conectar(crearEstado(conSitioB(false)), "pc1", "192.168.1.53", "tcp", 80).exito,
         cod(conectar(crearEstado(conSitioB(false)), "pc1", "192.168.1.53", "tcp", 8080))], [true, "D31"]);
      comparar("ping: respondio es la nube o el equipo de destino",
        [ping(crearEstado(topo), "pc1", "201.2.2.99").respondio, ping(crearEstado(topo), "pc1", "192.168.1.53").respondio], ["nube", "srv"]);
      var nadie = conectar(crearEstado(topo), "pc1", "201.2.2.99", "tcp", 80);
      comparar("TCP: IP pública sin nadie: el SYN se reintenta sin respuesta (D33)",
        [cod(nadie), nadie.segmentos.map(function (x) { return x.flags; }), /ping/.test(expl(nadie))],
        ["D33", ["SYN", "SYN", "SYN"], true]);
      var nadieUdp = conectar(crearEstado(topo), "pc1", "201.2.2.99", "udp", 53);
      comparar("UDP: IP pública sin nadie: no vuelve ni el ICMP (D33)", [cod(nadieUdp), nadieUdp.segmentos.length], ["D33", 1]);
      comparar("TCP: un servidor de internet con el puerto cerrado da D31", cod(conectar(crearEstado(topo), "pc1", "8.8.8.8", "tcp", 80)), "D31");
      comparar("UDP: la raíz y un autoritativo del DNS atienden en el 53",
        [conectar(crearEstado(topo), "pc1", JERARQUIA.raiz.ip, "udp", 53).exito, conectar(crearEstado(topo), "pc1", "216.239.32.10", "udp", 53).exito], [true, true]);
      comparar("TCP: SMTP de smtp.google.com",conectar(crearEstado(topo), "pc1", "smtp.google.com", "tcp", 25).exito, true);
      var conDnsLejano = conSitioB(false);
      conDnsLejano.dispositivos.forEach(function (d) { if (d.id === "pc1") { d.dns = "201.2.2.10"; } });
      var dnsLejano = resolverNombre(crearEstado(conDnsLejano), "pc1", "google.com", "A");
      comparar("DNS: la consulta cruza internet hasta el servidor DNS de otro sitio",
        [dnsLejano.exito, dnsLejano.respuesta && dnsLejano.respuesta.servidor], [true, "web"]);
    })();

    // Filtrado por protocolo, puerto, entrada y política por defecto.
    (function () {
      function conServidor(reglas, opc) {
        var topo = conFiltro(reglas);
        topo.dispositivos.forEach(function (d) {
          if (d.id === "s1") {
            d.tipo = "servidor"; d.interfaces = [d.interfaces[0]];
            d.servicios = { escuchando: [{ protocolo: "tcp", puerto: 80 }, { protocolo: "tcp", puerto: 22 }] };
          }
          if (d.id === "r1" && opc && opc.firewall) { d.modelo = "firewall"; }
          if (d.id === "r1" && opc && opc.politica) { d.politica = opc.politica; }
        });
        return topo;
      }
      var sinSsh = conServidor([{ accion: "bloquear", origen: "10.0.1.0/24", destino: "0.0.0.0/0", protocolo: "tcp", puerto: 22 }]);
      var ssh = conectar(crearEstado(sinSsh), "h1", "10.0.2.10", "tcp", 22);
      comparar("filtro por puerto: SSH bloqueado (D27)", [ssh.diagnostico.codigo, /TCP 22/.test(ssh.diagnostico.explicacion)], ["D27", true]);
      comparar("filtro por puerto: HTTP pasa", conectar(crearEstado(sinSsh), "h1", "10.0.2.10", "tcp", 80).exito, true);
      comparar("filtro por puerto: el ping pasa", ping(crearEstado(sinSsh), "h1", "10.0.2.10").exito, true);

      var porEntrada = conServidor([{ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", entrada: "g0/0" }]);
      var entra = ping(crearEstado(porEntrada), "h1", "10.0.2.10");
      comparar("filtro por entrada: lo que entra por g0/0 se bloquea", [entra.diagnostico.codigo, /entra por g0\/0/.test(entra.diagnostico.explicacion)], ["D27", true]);
      comparar("filtro por entrada: lo que entra por g0/1 pasa", ping(crearEstado(porEntrada), "s1", "10.0.3.10").exito, true);

      var lista = [{ accion: "permitir", origen: "0.0.0.0/0", destino: "10.0.2.10/32", protocolo: "tcp", puerto: 80 }];
      var fw = conServidor(lista, { firewall: true, politica: "bloquear" });
      comparar("lista blanca en un firewall: HTTP pasa y la respuesta vuelve", conectar(crearEstado(fw), "h1", "10.0.2.10", "tcp", 80).exito, true);
      var sshFw = conectar(crearEstado(fw), "h1", "10.0.2.10", "tcp", 22);
      comparar("lista blanca: SSH lo frena la política por defecto",
        [sshFw.diagnostico.codigo, /política por defecto es bloquear/.test(sshFw.diagnostico.explicacion)], ["D27", true]);
      comparar("lista blanca: el ping también", ping(crearEstado(fw), "h1", "10.0.2.10").diagnostico.codigo, "D27");
      var rt = conServidor(lista, { politica: "bloquear" });
      var httpRt = conectar(crearEstado(rt), "h1", "10.0.2.10", "tcp", 80);
      comparar("lista blanca en un router: la respuesta no vuelve",
        [httpRt.diagnostico.codigo, /la respuesta/.test(httpRt.diagnostico.explicacion), /bloquea por defecto/.test(httpRt.diagnostico.explicacion)], ["D27", true, true]);

      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      var sinDns = conInternet(porDefecto, "8.8.8.8");
      sinDns.dispositivos.forEach(function (d) {
        if (d.id === "r1") { d.reglas = [{ accion: "bloquear", origen: "0.0.0.0/0", destino: "0.0.0.0/0", protocolo: "udp", puerto: 53 }]; }
      });
      var nombreBloqueado = ping(crearEstado(sinDns), "pc1", "google.com");
      comparar("filtro de UDP 53: el DNS no llega (D26 por la regla)",
        [nombreBloqueado.diagnostico.codigo, /UDP 53/.test(nombreBloqueado.diagnostico.explicacion)], ["D26", true]);
      comparar("filtro de UDP 53: el ping a una IP sigue andando", ping(crearEstado(sinDns), "pc1", "8.8.8.8").exito, true);
    })();

    // Tramas para la captura: DNS, TCP y el ping con su protocolo.
    (function () {
      var porDefecto = [{ destino: "0.0.0.0", prefijo: 0, siguienteSalto: "200.45.7.1" }];
      var est = crearEstado(conInternet(porDefecto, "8.8.8.8"));
      var p = ping(est, "pc1", "8.8.8.8");
      comparar("captura: las tramas del ping son ICMP", p.tramas.every(function (t) { return t.protocolo === "ICMP"; }), true);
      var g = ping(crearEstado(conInternet(porDefecto, "8.8.8.8")), "pc1", "google.com");
      comparar("captura: el ping a un nombre trae la consulta y la respuesta DNS aparte",
        [g.tramasPrevias.length > 0, g.tramasPrevias.every(function (t) { return t.protocolo === "DNS"; }),
          g.tramasPrevias[0].puertoDestino, /Consulta estándar A google.com/.test(g.tramasPrevias[0].info)], [true, true, 53, true]);
      var c = conectar(crearEstado(conInternet(porDefecto, "8.8.8.8")), "pc1", "8.8.8.8", "tcp", 443);
      var tcp = c.tramas.filter(function (t) { return t.protocolo !== "DNS"; });
      comparar("captura: cada segmento TCP viaja por el camino de la red",
        [tcp.length, tcp[0].flags, tcp[0].puertoDestino, /\[SYN\] Seq=1000/.test(tcp[0].info)], [8 * 2, "SYN", 443, true]);
      comparar("captura: la respuesta del servidor va por la vuelta con los puertos invertidos",
        [tcp[2].sentido, tcp[2].puertoOrigen], ["vuelta", 443]);
    })();

    // QoS: latencia, jitter y pérdida en un ping de varios paquetes.
    (function () {
      var rutas1 = [{ destino: "192.168.2.0", prefijo: 24, siguienteSalto: "10.0.0.2" }];
      var rutas2 = [{ destino: "192.168.1.0", prefijo: 24, siguienteSalto: "10.0.0.1" }];
      var topo = dosRouters(rutas1, rutas2);
      topo.enlaces.forEach(function (e) { e.retardoMs = 2; });
      var limpio = pingRepetido(crearEstado(topo), "pc1", "192.168.2.10", { cantidad: 4, semilla: 7 });
      comparar("QoS: sin jitter ni pérdida, 4 de 4 con el mismo tiempo",
        [limpio.estadisticas.recibidos, limpio.estadisticas.minimo === limpio.estadisticas.maximo], [4, true]);
      comparar("QoS: la latencia suma los cables de ida y vuelta (5 cables × 2 × 2 ms)", limpio.estadisticas.promedio, 20);
      topo.enlaces.forEach(function (e) { if (e.id === "l3") { e.jitterMs = 5; } });
      var conJitter = pingRepetido(crearEstado(topo), "pc1", "192.168.2.10", { cantidad: 10, semilla: 7 });
      comparar("QoS: con jitter, los tiempos varían", conJitter.estadisticas.maximo > conJitter.estadisticas.minimo, true);
      var otraVez = pingRepetido(crearEstado(topo), "pc1", "192.168.2.10", { cantidad: 10, semilla: 7 });
      comparar("QoS: la misma semilla da los mismos tiempos",
        JSON.stringify(otraVez.respuestas) === JSON.stringify(conJitter.respuestas), true);
      topo.enlaces.forEach(function (e) { if (e.id === "l3") { e.perdidaPct = 30; } });
      var conPerdida = pingRepetido(crearEstado(topo), "pc1", "192.168.2.10", { cantidad: 100, semilla: 3 });
      comparar("QoS: con 30 % de pérdida por cruce se pierde una parte, no todo",
        conPerdida.estadisticas.perdidos > 20 && conPerdida.estadisticas.perdidos < 80, true);
      topo.enlaces.forEach(function (e) { if (e.id === "l3") { e.perdidaPct = 100; } });
      var todo = pingRepetido(crearEstado(topo), "pc1", "192.168.2.10", { cantidad: 4, semilla: 3 });
      comparar("QoS: con 100 % de pérdida, D32", [todo.estadisticas.recibidos, todo.diagnostico && todo.diagnostico.codigo], [0, "D32"]);
    })();

    // Transmitir a la vez (CSMA/CD).
    (function () {
      function hubCon() {
        var h = fabSwitch("hub1"); h.modelo = "hub";
        return h;
      }
      function red(extra) {
        extra = extra || {};
        var topo = fabTopo(
          [fabPc("pc1", "192.168.1.1", 24, null), fabPc("pc2", "192.168.1.2", 24, null), fabPc("pc3", "192.168.1.3", 24, null), hubCon()],
          [fabEnlace("l1", "pc1", "eth0", "hub1", "fa0/1"), fabEnlace("l2", "pc2", "eth0", "hub1", "fa0/2"), fabEnlace("l3", "pc3", "eth0", "hub1", "fa0/3")]);
        if (extra.antes) { extra.antes(topo); }
        return crearEstado(topo);
      }
      function secuencia(valores) { var i = 0; return function () { return valores[Math.min(i++, valores.length - 1)]; }; }
      var est = red();
      var antes = JSON.stringify([est.arp, est.mac]);
      var r = transmitirALaVez(est, "pc1", "pc2", { semilla: 5 });
      var ultimo = r.intentos[r.intentos.length - 1];
      comparar("CSMA/CD: con un hub hay colisión y termina entregando", [r.exito, r.resultado, r.colisiones >= 1, ultimo.colision], [true, "colision", true, false]);
      comparar("CSMA/CD: cada espera cae en 0..2^n-1",
        r.intentos.every(function (i) { return i.rango === Math.pow(2, i.n) - 1 && i.esperaA >= 0 && i.esperaA <= i.rango && i.esperaB >= 0 && i.esperaB <= i.rango; }), true);
      comparar("CSMA/CD: los eventos tienen envío, colisión, espera y dos entregas",
        ["envio", "colision", "espera", "entrega"].map(function (t) { return r.eventos.filter(function (e) { return e.tipo === t; }).length >= (t === "entrega" ? 2 : 1); }), [true, true, true, true]);
      comparar("CSMA/CD: la misma semilla da lo mismo", JSON.stringify(transmitirALaVez(red(), "pc1", "pc2", { semilla: 5 })) === JSON.stringify(r), true);
      comparar("CSMA/CD: no toca ARP ni MAC", JSON.stringify([est.arp, est.mac]), antes);
      var directo = transmitirALaVez(red(), "pc1", "pc2", { azar: secuencia([0, 0.99]) });
      comparar("CSMA/CD: la menor espera transmite primero", [directo.colisiones, directo.primero, directo.intentos[0].esperaA, directo.intentos[0].esperaB], [1, "a", 0, 1]);
      var repite = transmitirALaVez(red(), "pc1", "pc2", { azar: secuencia([0, 0, 0.99, 0]) });
      comparar("CSMA/CD: con esperas iguales chocan otra vez", [repite.colisiones, repite.intentos[0].colision, repite.intentos[1].rango, repite.primero], [2, true, 3, "b"]);
      var abandona = transmitirALaVez(red(), "pc1", "pc2", { azar: function () { return 0; } });
      comparar("CSMA/CD: a los 16 intentos abandona",
        [abandona.exito, abandona.colisiones, abandona.intentos.length, abandona.intentos[14].rango, /Demasiadas colisiones/.test(abandona.diagnostico.titulo)],
        [false, 16, 15, 1023, true]);
      var jam = r.eventos.filter(function (e) { return e.tipo === "colision"; })[0];
      comparar("CSMA/CD: el jam sale del hub hacia los tres equipos",
        jam.rutas.map(function (x) { return x[0] + ">" + x[x.length - 1]; }).sort(), ["hub1>pc1", "hub1>pc2", "hub1>pc3"]);
      comparar("CSMA/CD: la entrega llega a los otros dos", r.eventos.filter(function (e) { return e.tipo === "entrega"; })[0].rutas.length, 2);

      var conSwitch = transmitirALaVez(red({ antes: function (t) { t.dispositivos[3].modelo = null; } }), "pc1", "pc2", {});
      comparar("transmitir a la vez: con un switch no hay colisión",
        [conSwitch.resultado, conSwitch.colisiones, conSwitch.intentos.length, /está hub1/.test(conSwitch.pasos[0].detalle)], ["sin-colision", 0, 0, true]);
      var cruzado = crearEstado(fabTopo([fabPc("pc1", "192.168.1.1", 24, null), fabPc("pc2", "192.168.1.2", 24, null)], [fabEnlace("l1", "pc1", "eth0", "pc2", "eth0")]));
      var rCruzado = transmitirALaVez(cruzado, "pc1", "pc2", {});
      comparar("transmitir a la vez: un cable solo es full dúplex", [rCruzado.resultado, /full dúplex/.test(rCruzado.pasos[1].titulo)], ["sin-colision", true]);
      var hubDetras = crearEstado(fabTopo(
        [fabPc("pc1", "192.168.1.1", 24, null), fabPc("pc2", "192.168.1.2", 24, null), hubCon(), fabSwitch("sw1")],
        [fabEnlace("l1", "pc1", "eth0", "hub1", "fa0/1"), fabEnlace("l2", "hub1", "fa0/2", "sw1", "fa0/1"), fabEnlace("l3", "pc2", "eth0", "sw1", "fa0/2")]));
      var rDetras = transmitirALaVez(hubDetras, "pc1", "pc2", {});
      comparar("transmitir a la vez: hub de un lado de un switch, sin colisión entre ellos",
        [rDetras.resultado, /está sw1/.test(rDetras.pasos[0].detalle), /Del lado de hub1/.test(rDetras.pasos[0].detalle)], ["sin-colision", true, true]);
      var separados = crearEstado(fabTopo(
        [fabPc("pc1", "192.168.1.10", 24, null), fabPc("pc2", "192.168.2.10", 24, null),
          fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1", prefijo: 24 }, { id: "g0/1", ip: "192.168.2.1", prefijo: 24 }], [])],
        [fabEnlace("l1", "pc1", "eth0", "r1", "g0/0"), fabEnlace("l2", "pc2", "eth0", "r1", "g0/1")]));
      comparar("transmitir a la vez: un router separa", transmitirALaVez(separados, "pc1", "pc2", {}).resultado, "separados");
      var apagado = transmitirALaVez(red({ antes: function (t) { t.dispositivos[1].encendido = false; } }), "pc1", "pc2", {});
      comparar("transmitir a la vez: equipo apagado, D01", [apagado.diagnostico.codigo, apagado.equipo], ["D01", "pc2"]);
      var cortado = transmitirALaVez(red({ antes: function (t) { t.enlaces[0].estado = "down"; } }), "pc1", "pc2", {});
      comparar("transmitir a la vez: cable caído, D02", cortado.diagnostico.codigo, "D02");
      var hubApagado = transmitirALaVez(red({ antes: function (t) { t.dispositivos[3].encendido = false; } }), "pc1", "pc2", {});
      comparar("transmitir a la vez: con el hub apagado lo nombra a él",
        [hubApagado.diagnostico.codigo, hubApagado.equipo, /hub1 está apagado/.test(hubApagado.diagnostico.explicacion)], ["D02", "hub1", true]);
      comparar("transmitir a la vez: el mismo equipo o un hub no valen",
        [transmitirALaVez(red(), "pc1", "pc1", {}).diagnostico.codigo, transmitirALaVez(red(), "pc1", "hub1", {}).diagnostico.codigo], ["ENTRADA", "ENTRADA"]);

      // Sin conexión: el mismo motivo que daría el ping, no "no hay cable".
      function motivo(antes) {
        var r = transmitirALaVez(red({ antes: antes }), "pc1", "pc2", {});
        return [r.diagnostico.codigo, r.equipo, r.diagnostico.explicacion];
      }
      var deshabilitada = motivo(function (t) { t.dispositivos[0].interfaces[0].habilitada = false; });
      comparar("transmitir a la vez: puerto propio deshabilitado, D01",
        [deshabilitada[0], deshabilitada[1], /eth0 está deshabilitado/.test(deshabilitada[2])], ["D01", "pc1", true]);
      var puertoHub = motivo(function (t) { t.dispositivos[3].interfaces[0].habilitada = false; });
      comparar("transmitir a la vez: puerto de la otra punta deshabilitado, lo nombra",
        [puertoHub[0], puertoHub[1], /el puerto fa0\/1 de hub1 está deshabilitado/.test(puertoHub[2])], ["D02", "hub1", true]);
      var fibra = motivo(function (t) { t.enlaces[0].tipo = "fibra"; });
      comparar("transmitir a la vez: cable equivocado, D03", [fibra[0], fibra[1]], ["D03", "pc1"]);

      // Dos switches en el camino: la explicación va en plural.
      var dosSwitches = crearEstado(fabTopo(
        [fabPc("pc1", "192.168.1.1", 24, null), fabPc("pc2", "192.168.1.2", 24, null), fabSwitch("sw1"), fabSwitch("sw2")],
        [fabEnlace("l1", "pc1", "eth0", "sw1", "fa0/1"), fabEnlace("l2", "sw1", "fa0/2", "sw2", "fa0/1"), fabEnlace("l3", "pc2", "eth0", "sw2", "fa0/2")]));
      var rDos = transmitirALaVez(dosSwitches, "pc1", "pc2", {});
      comparar("transmitir a la vez: dos switches, en plural",
        [/están sw1 y sw2/.test(rDos.pasos[0].detalle), rDos.pasos[2].titulo], [true, "sw1 y sw2 almacenan y reenvían"]);

      // Wi-Fi: dos clientes del mismo punto de acceso, y un camino mixto.
      function cliente(id, ip, x) {
        var pc = fabPc(id, null, 24, null, { x: x, y: 200 });
        pc.interfaces[0].habilitada = false;
        pc.interfaces[1].habilitada = true;
        pc.interfaces[1].modoRadio = "cliente";
        pc.interfaces[1].ip = ip;
        return pc;
      }
      function celda(antes) {
        var topo = fabTopo(
          [cliente("c1", "192.168.1.1", 180), cliente("c2", "192.168.1.2", 220), fabAp("ap1", null), fabPc("pc3", "192.168.1.3", 24, null), fabSwitch("sw1")],
          [fabEnlace("l1", "c1", "wlan0", "ap1", "wlan0", { tipo: "wireless" }), fabEnlace("l2", "c2", "wlan0", "ap1", "wlan0", { tipo: "wireless" }),
            fabEnlace("l3", "ap1", "eth0", "sw1", "fa0/1"), fabEnlace("l4", "pc3", "eth0", "sw1", "fa0/2")]);
        if (antes) { antes(topo); }
        return crearEstado(topo);
      }
      comparar("Wi-Fi: dos clientes del mismo punto de acceso se hacen ping", ping(celda(), "c1", "192.168.1.2").exito, true);
      comparar("Wi-Fi: la difusión de un cliente llega al otro", segmentoL2(celda(), "c1", "wlan0").indexOf("c2:wlan0") >= 0, true);
      comparar("transmitir a la vez: dos clientes del mismo punto de acceso, CSMA/CA", transmitirALaVez(celda(), "c1", "c2", {}).resultado, "csma-ca");
      var mixto = transmitirALaVez(celda(), "c1", "pc3", {});
      comparar("transmitir a la vez: camino con Wi-Fi y cable explica el tramo half dúplex",
        [mixto.resultado, /half dúplex/.test(mixto.pasos[1].detalle), /En los tramos cableados/.test(mixto.pasos[1].detalle)], ["sin-colision", true, true]);
      var lejos = transmitirALaVez(celda(function (t) { t.dispositivos[0].x = 5000; }), "c1", "c2", {});
      comparar("transmitir a la vez: fuera de alcance, D17", [lejos.diagnostico.codigo, lejos.equipo], ["D17", "c1"]);
    })();

    // Bridge entre puertos del router (como en RouterOS).
    (function () {
      function oficina(antes) {
        var r = fabRouter("r1", [{ id: "ether1", ip: "200.1.1.2", prefijo: 30 }, { id: "ether2" }, { id: "ether3" }, { id: "ether4" },
          { id: "ether6", ip: "10.0.6.1", prefijo: 24 }, { id: "wlan1", medio: "wireless", modoRadio: "ap" }], [],
          { dhcp: { habilitado: true, desde: "192.168.88.10", hasta: "192.168.88.20", prefijo: 24, gateway: "192.168.88.1" } });
        ["ether2", "ether3", "ether4", "wlan1"].forEach(function (id) { buscarInterfaz(r, id).enBridge = true; });
        r.bridge = { ip: "192.168.88.1", prefijo: 24 };
        var movil = fabPc("p5", null, 24, null, { x: 320, y: 230 });
        movil.interfaces[0].habilitada = false;
        movil.interfaces[1].habilitada = true;
        movil.interfaces[1].modoRadio = "cliente";
        movil.interfaces[1].ip = "192.168.88.15";
        movil.gateway = "192.168.88.1";
        var topo = fabTopo(
          [r, fabPc("p1", "192.168.88.11", 24, "192.168.88.1"), fabPc("p2", "192.168.88.12", 24, "192.168.88.1"),
            fabPc("p3", "10.0.6.10", 24, "10.0.6.1"), fabPc("p4", null, 24, null, { modo: "dhcp" }), movil],
          [fabEnlace("l1", "p1", "eth0", "r1", "ether2"), fabEnlace("l2", "p2", "eth0", "r1", "ether3"),
            fabEnlace("l3", "p3", "eth0", "r1", "ether6"), fabEnlace("l4", "p4", "eth0", "r1", "ether4"),
            fabEnlace("l5", "p5", "wlan0", "r1", "wlan1", { tipo: "wireless" })]);
        if (antes) { antes(topo); }
        return crearEstado(topo);
      }
      var est = oficina();
      var mismo = ping(est, "p1", "192.168.88.12");
      comparar("bridge: dos puertos del bridge en la misma red, entrega directa",
        [mismo.exito, mismo.pasos.some(function (p) { return /Buscar ruta/.test(p.titulo); }),
          /bridge de r1 reenvía la trama/.test(mismo.pasos.filter(function (p) { return /Entregar/.test(p.titulo); })[0].detalle)],
        [true, false, true]);
      var ruteado = ping(est, "p1", "10.0.6.10");
      comparar("bridge: hacia un puerto ruteado pasa por el router",
        [ruteado.exito, ruteado.saltos.map(function (x) { return x.dispositivo + ":" + x.interfaz; })], [true, ["p1:eth0", "r1:ether6", "p3:eth0"]]);
      var vuelta = ping(est, "p3", "192.168.88.12");
      comparar("bridge: desde un puerto ruteado sale por la interfaz bridge",
        [vuelta.exito, vuelta.saltos[1].interfaz], [true, "bridge"]);
      comparar("bridge: el router responde por su IP del bridge y origina desde ella",
        [ping(est, "p2", "192.168.88.1").exito, ping(est, "r1", "192.168.88.11").exito], [true, true]);
      comparar("bridge: el Wi-Fi del bridge está en la misma LAN que el cable", ping(est, "p5", "192.168.88.11").exito, true);
      var dhcp = dhcpSolicitar(est, "p4", "eth0");
      comparar("bridge: DHCP por un puerto del bridge", [dhcp.exito, dhcp.ip || (dhcp.concesion && dhcp.concesion.ip)], [true, "192.168.88.10"]);
      comparar("bridge: aprende la MAC en el puerto de entrada",
        tablaMac(est, "r1").map(function (x) { return x.puerto; }).indexOf("ether2") >= 0, true);
      var dom = dominios(est);
      comparar("bridge: un dominio de broadcast para los miembros y uno de colisión por puerto",
        [dom.broadcast.filter(function (d) { return d.enlaces.indexOf("l1") >= 0; })[0].enlaces.sort(),
          dom.colision.filter(function (d) { return d.enlaces.indexOf("l1") >= 0; })[0].enlaces], [["l1", "l2", "l4", "l5"], ["l1"]]);
      comparar("bridge: con el puerto deshabilitado no pasa",
        ping(oficina(function (t) { t.dispositivos[0].interfaces[2].habilitada = false; }), "p1", "192.168.88.12").exito, false);
      comparar("bridge: con el router apagado no conmuta",
        ping(oficina(function (t) { t.dispositivos[0].encendido = false; }), "p1", "192.168.88.12").exito, false);
      comparar("bridge: sin el campo bridge, los puertos no conmutan",
        ping(oficina(function (t) { delete t.dispositivos[0].bridge; }), "p1", "192.168.88.12").exito, false);
      var sinCables = ping(oficina(function (t) { t.enlaces = t.enlaces.filter(function (e) { return e.id === "l3"; }); }), "p3", "192.168.88.12");
      comparar("bridge: sin ningún miembro conectado, D02 nombra el bridge",
        [sinCables.diagnostico && sinCables.diagnostico.codigo, /Ningún puerto del bridge/.test(sinCables.pasos[sinCables.pasos.length - 1].detalle)], ["D02", true]);
      var lento = oficina(function (t) { t.enlaces.forEach(function (e) { if (e.id === "l2") { e.retardoMs = 50; } }); });
      var otroLento = oficina(function (t) { t.enlaces.forEach(function (e) { if (e.id === "l1") { e.retardoMs = 50; } }); });
      comparar("bridge: el retardo es el del cable que usa la trama",
        [ping(lento, "p3", "192.168.88.12").respuestas[0].ms > 50, ping(otroLento, "p3", "192.168.88.12").respuestas[0].ms < 50], [true, true]);
      comparar("bridge: con el router apagado no hay un dominio de broadcast del bridge",
        dominios(oficina(function (t) { t.dispositivos[0].encendido = false; })).broadcast.filter(function (d) { return d.enlaces.indexOf("l1") >= 0; })[0].enlaces, ["l1"]);
      var routerSolo = ping(oficina(function (t) { t.enlaces = t.enlaces.filter(function (e) { return e.id === "l3"; }); }), "r1", "192.168.88.11");
      comparar("bridge: el router sin cables en el bridge lo dice así",
        /Ningún puerto del bridge de r1/.test(routerSolo.pasos[routerSolo.pasos.length - 1].detalle), true);
      function entrega(r) { return r.pasos.filter(function (p) { return /Entregar/.test(p.titulo); })[0].detalle; }
      comparar("bridge: con el router en una punta, la entrega habla del bridge y no de un punto de acceso",
        [/bridge de r1 manda la trama/.test(entrega(ping(est, "r1", "192.168.88.12"))), /entra a r1 por su bridge/.test(entrega(ping(est, "p1", "192.168.88.1"))),
          /punto de acceso/.test(entrega(ping(est, "p3", "192.168.88.12")))], [true, true, false]);
      var sinBridge = ping(oficina(function (t) { t.enlaces = t.enlaces.filter(function (e) { return e.id === "l3"; }); }), "p3", "192.168.88.11");
      comparar("bridge: D02 sin cables en el bridge no pide conectar un cable a «bridge»",
        [sinBridge.diagnostico.codigo, /Ningún puerto del bridge/.test(sinBridge.diagnostico.explicacion), /a bridge/.test(sinBridge.diagnostico.sugerencia)], ["D02", true, false]);
      comparar("bridge: la topología que vuelve al diseño no trae la interfaz virtual",
        topologiaDe(est).dispositivos[0].interfaces.map(function (f) { return f.id; }).indexOf("bridge"), -1);
      comparar("bridge: transmitir a la vez nombra al bridge",
        /está el bridge de r1/.test(transmitirALaVez(est, "p1", "p2", {}).pasos[0].detalle), true);
    })();

    // 36. Un destino mal escrito no es un diagnóstico de red.
    (function () {
      var topo = fabTopo([fabPc("pc-admin", "10.45.7.66", 27, "10.45.7.65")], []);
      var res = ping(crearEstado(topo), "pc-admin", "10.45.7.1000");
      comparar("destino inválido da ENTRADA", res.diagnostico.codigo, "ENTRADA");
      comparar("destino inválido sin pasos", res.pasos.length, 0);
    })();

    // Tabla MAC: cada conmutador anota la MAC en el puerto por el que le entró la trama.
    (function () {
      function red(modeloSw2) {
        var sw2 = fabSwitch("sw2");
        if (modeloSw2) { sw2.modelo = modeloSw2; }
        return fabTopo(
          [fabPc("p1", "192.168.5.11", 24, null), fabPc("p2", "192.168.5.12", 24, null), fabPc("p3", "192.168.5.13", 24, null),
            fabSwitch("sw1"), sw2],
          [fabEnlace("l1", "p1", "eth0", "sw1", "fa0/1"), fabEnlace("l2", "p2", "eth0", "sw1", "fa0/2"),
            fabEnlace("l3", "sw1", "fa0/8", "sw2", "fa0/7"), fabEnlace("l4", "p3", "eth0", "sw2", "fa0/3")]);
      }
      function puertos(est, idSw, ids) {
        return ids.map(function (id) {
          var mac = buscarInterfaz(buscarDispositivo(est, id), "eth0").mac;
          var fila = tablaMac(est, idSw).filter(function (x) { return x.mac === mac; })[0];
          return fila ? fila.puerto : null;
        });
      }
      var uno = crearEstado(red());
      ping(uno, "p1", "192.168.5.12");
      comparar("tabla MAC: cada PC en su puerto", puertos(uno, "sw1", ["p1", "p2"]), ["fa0/1", "fa0/2"]);
      var cascada = crearEstado(red());
      ping(cascada, "p1", "192.168.5.13");
      comparar("tabla MAC en cascada: el switch del origen ve al lejano por el puerto de unión",
        puertos(cascada, "sw1", ["p1", "p3"]), ["fa0/1", "fa0/8"]);
      comparar("tabla MAC en cascada: y el del destino, al revés", puertos(cascada, "sw2", ["p1", "p3"]), ["fa0/7", "fa0/3"]);
      var conHub = crearEstado(red("hub"));
      ping(conHub, "p1", "192.168.5.13");
      comparar("tabla MAC: el hub sigue sin aprender", [tablaMac(conHub, "sw2"), puertos(conHub, "sw1", ["p1", "p3"])],
        [[], ["fa0/1", "fa0/8"]]);
      // También al salir de la red: la pregunta por la puerta de enlace y por el siguiente router.
      var ruteada = crearEstado(fabTopo(
        [fabPc("p1", "192.168.1.11", 24, "192.168.1.1"), fabSwitch("sw1"), fabSwitch("sw2"), fabPc("p2", "192.168.3.12", 24, "192.168.3.1"),
          fabRouter("r1", [{ id: "g0/0", ip: "192.168.1.1" }, { id: "g0/1", ip: "192.168.2.1" }],
            [{ destino: "192.168.3.0", prefijo: 24, siguienteSalto: "192.168.2.2" }]),
          fabRouter("r2", [{ id: "g0/0", ip: "192.168.2.2" }, { id: "g0/1", ip: "192.168.3.1" }],
            [{ destino: "192.168.1.0", prefijo: 24, siguienteSalto: "192.168.2.1" }])],
        [fabEnlace("l1", "p1", "eth0", "sw1", "fa0/1"), fabEnlace("l2", "r1", "g0/0", "sw1", "fa0/2"),
          fabEnlace("l3", "r1", "g0/1", "sw2", "fa0/3"), fabEnlace("l4", "r2", "g0/0", "sw2", "fa0/4"),
          fabEnlace("l5", "r2", "g0/1", "p2", "eth0")]));
      function puerto(idSw, idDev, idIf) {
        var mac = buscarInterfaz(buscarDispositivo(ruteada, idDev), idIf).mac;
        var fila = tablaMac(ruteada, idSw).filter(function (x) { return x.mac === mac; })[0];
        return fila ? fila.puerto : null;
      }
      comparar("tabla MAC: el ping ruteado llega", ping(ruteada, "p1", "192.168.3.12").exito, true);
      comparar("tabla MAC: el switch de la PC aprende a la PC y a su puerta de enlace",
        [puerto("sw1", "p1", "eth0"), puerto("sw1", "r1", "g0/0")], ["fa0/1", "fa0/2"]);
      comparar("tabla MAC: el switch entre routers aprende a los dos",
        [puerto("sw2", "r1", "g0/1"), puerto("sw2", "r2", "g0/0")], ["fa0/3", "fa0/4"]);
    })();

    pruebasVelocidad(comparar);

    return { total: total, pasadas: pasadas, fallos: fallos };
  }

  return {
    crearEstado: crearEstado,
    cargarDnsReal: cargarDnsReal,
    nombreDnsValido: nombreDnsValido,
    guiaDeEquipo: guiaDeEquipo,
    SUFIJOS_RESERVADOS: SUFIJOS_RESERVADOS,
    ping: ping,
    diagnosticar: diagnosticar,
    advertenciasDe: advertenciasDe,
    dhcpSolicitar: dhcpSolicitar,
    avisosDhcp: avisosServidorDhcp,
    esFirewall: esFirewall,
    CAPAS: CAPAS,
    pingRepetido: pingRepetido,
    SERVICIOS_CONOCIDOS: SERVICIOS_CONOCIDOS,
    conectar: conectar,
    dominios: dominios,
    esHub: esHub,
    esConmutador: esConmutador,
    esSplitter: esSplitter,
    esOlt: esOlt,
    esOnt: esOnt,
    maximoPuerto: maximoPuerto,
    puedeElegir: puedeElegir,
    velocidadPuerto: velocidadPuerto,
    velocidades: velocidades,
    esCablePon: esCablePon,
    CAPACIDADES: CAPACIDADES,
    TOPES: TOPES,
    capacidadDeFabrica: capacidadDeFabrica,
    puedeElegirCapacidad: puedeElegirCapacidad,
    presupuestoPon: presupuestoPon,
    problemaPon: problemaPon,
    ontsDe: ontsDe,
    PON_PRESUPUESTO_DB: PON_PRESUPUESTO_DB,
    PON_KM_POR_DEFECTO: PON_KM_POR_DEFECTO,
    transmitirALaVez: transmitirALaVez,
    tieneBridge: tieneBridge,
    topologiaDe: topologiaDe,
    puedeTransmitir: puedeTransmitir,
    TIPOS_REGISTRO: TIPOS_REGISTRO,
    JERARQUIA_DNS: JERARQUIA,
    consultarDns: consultarDns,
    vaciarCacheDns: vaciarCacheDns,
    // Puertos ("equipo:interfaz") del mismo dominio de difusión que el dado.
    puertosDelSegmento: segmentoL2,
    rutaElegida: rutaElegida,
    tablaArp: tablaArp,
    tablaMac: tablaMac,
    buclesL2: buclesL2,
    textoRangos: textoRangos,
    CATALOGO: CATALOGO,
    UMBRAL_WIRELESS: UMBRAL_WIRELESS,
    umbralWireless: UMBRAL_WIRELESS,
    autopruebas: autopruebas
  };
})();
