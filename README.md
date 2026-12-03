<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="img/openredlab-blanco.png">
    <img src="img/openredlab.png" alt="OpenRedLab" width="320">
  </picture>
</p>

# OpenRedLab

**Armá una red en el navegador, hacé ping y mirá en qué paso se corta y por qué.**

<p align="center">
  <a href="https://fhleonardi.github.io/openredlab/"><img src="https://img.shields.io/badge/%E2%96%B6%20Probar%20online-fhleonardi.github.io%2Fopenredlab-1d9bd1?style=for-the-badge" alt="Probar online"></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/fhleonardi/openredlab" alt="Licencia MIT"></a>
  <a href="https://github.com/fhleonardi/openredlab/releases/latest"><img src="https://img.shields.io/github/v/release/fhleonardi/openredlab?label=versi%C3%B3n" alt="Última versión"></a>
  <img src="https://img.shields.io/badge/interfaz-espa%C3%B1ol-informational" alt="Interfaz en español">
  <a href="README.en.md"><img src="https://img.shields.io/badge/README-English-lightgrey" alt="README in English"></a>
</p>

<p align="center">
  <img src="docs/img/ping-falla.gif" alt="Se corta el cable hacia Internet, PC-1 hace ping a 8.8.8.8 y el simulador muestra el paquete llegando hasta R-Borde y el diagnóstico: no hay conexión física (D02)" width="860">
</p>

**Simulador de redes para aprender direccionamiento IP, subredes y diagnóstico.** Configurás direcciones, máscaras, puertas de enlace y rutas, y al hacer ping ves el recorrido del paquete paso a paso. Si falla, el simulador te dice en qué paso se cortó, por qué, y qué revisar.

**Usalo online:** https://fhleonardi.github.io/openredlab/ · [Read this in English](README.en.md)

### Cómo se compara

| | **OpenRedLab** | Cisco Packet Tracer | GNS3 |
|---|---|---|---|
| **Instalación** | Ninguna: se abre la página, o un único `index.html` que anda sin conexión | Programa de escritorio; el instalador se baja con una cuenta de Cisco Networking Academy | Programa de escritorio; para equipos reales suele sumar una máquina virtual y las imágenes de los equipos |
| **Costo** | Gratis, licencia MIT | Gratis, con cuenta de Networking Academy | Gratis y de código abierto (GPLv3); las imágenes de Cisco necesitan licencia propia |
| **Idioma** | Interfaz y guías en español (README también en inglés) | Varios idiomas, entre ellos español | Interfaz y documentación principalmente en inglés |
| **Explica por qué falla** | Sí: dice en qué paso se cortó, por qué y qué revisar | Modo simulación: muestra el paquete capa por capa; el motivo lo deducís vos | No: ves lo que responde el equipo real (timeout, unreachable) |
| **Hasta dónde llega** | Direccionamiento, subredes, VLAN, NAT, DNS, GPON; rutas a mano (sin OSPF ni BGP) | Enrutamiento dinámico y consola de Cisco | Imágenes de equipos reales: llega hasta donde llegue el equipo |

Packet Tracer y GNS3 son la mejor opción para practicar la consola de Cisco o los protocolos de enrutamiento dinámico; OpenRedLab apunta a entender qué le pasa a un paquete y por qué no llega.

No hace falta instalar nada: es un único archivo HTML, sin dependencias y sin conexión a internet. También podés descargar [`index.html`](index.html) y abrirlo con doble clic. Tu trabajo se guarda solo en el navegador: la próxima vez que lo abras, te ofrece recuperarlo.

**Guías:** [para el alumno](docs/guia-rapida-alumno.md) · [para docentes](docs/guia-docente.md), que explica cómo usarlo en clase y cómo armar laboratorios y desafíos · [para armar una red con una IA](docs/guia-ia.md).

## Qué podés hacer

- **Armar la red** con PC, servidores, routers, firewalls, switches, cámaras, dispositivos IoT, puntos de acceso, equipos de fibra (OLT, splitter y ONT) y una nube Internet, unidos por cables de cobre, fibra o enlaces inalámbricos.
- **Llevar fibra hasta el hogar (GPON):** la OLT del proveedor, un splitter óptico 1:8 o 1:32 y una ONT por casa. El recorrido explica la subida por turnos y la bajada en difusión, la animación muestra las copias y cada cable tiene su longitud: si el presupuesto óptico (28 dB) no alcanza, el diagnóstico dice cuántos dB faltan (D37). El ejemplo *Barrio con GPON* viene armado.
- **Elegir el equipo como en la realidad:** un router estándar (g0/0, fib0…) o tipo MikroTik (ether1, sfp1…), un firewall (wan, lan, dmz), switches de 8, 24 o 48 puertos, o un hub. En routers y firewalls podés agregar o quitar puertos y elegir el medio de cada uno.
- **Hacer ping** entre equipos o a un nombre (google.com) y seguir el recorrido: la decisión con IP «AND» máscara, la puerta de enlace, ARP, las tablas de rutas de cada router y la vuelta de la respuesta.
- **Ver las capas y el encapsulamiento:** cada paso del recorrido dice en qué capa ocurre (modelos OSI y TCP/IP), y *Cómo viaja el paquete* muestra las tramas de cada tramo: cambian las MAC en cada router, el paquete IP conserva su origen y su destino y el TTL baja uno por router.
- **Ver el paquete viajar:** después de un ping, una consulta DNS o una conexión, un paquete se mueve por el lienzo trama por trama, con su estela y un rótulo que dice qué mensaje es: azul el pedido, verde la respuesta y, en TCP, violeta la apertura y naranja el cierre, con la leyenda sobre el lienzo. Hay botones para pausar, repetir y cambiar la velocidad (×0.5 a ×4), y un clic en una trama salta a ese tramo. Si algo se corta o se rechaza, un destello y una ✗ marcan dónde. El DORA de DHCP se anima igual, mensaje por mensaje. La casilla **Animar** desactiva el movimiento.
- **Conectarse a servicios con TCP y UDP:** un servidor atiende HTTP, HTTPS, SSH, FTP, SMTP o un puerto propio; *Conectar* muestra el socket (IP:puerto ↔ IP:puerto), el handshake de tres pasos, el pedido y la respuesta, y el cierre, o los datagramas de UDP. Si nadie escucha en el puerto, el diagnóstico lo dice (D31): la red llega, el servicio no.
- **Capturar el tráfico como Wireshark:** la pestaña *Captura* registra lo que pasa por un cable (o por todos) mientras hacés pings, consultas DNS y conexiones: número, origen, destino, protocolo e info, el detalle por capas de cada paquete y un filtro (`icmp`, `dns`, `tcp.port==80`, `ip.addr==…`).
- **Negociar la velocidad de cada enlace:** cada puerto anuncia hasta dónde llega (en cobre, la tecnología: Fast Ethernet, Gigabit, 2,5, 5 o 10 Gigabit; en fibra, el módulo SFP o SFP+; en Wi-Fi, el estándar 802.11b a ax) y el cable anda a la menor de sus dos puntas; un hub frena a todo su dominio de colisión. El panel del cable dice qué punta lo limita y cuánto tarda una trama de 1500 bytes. El ejemplo *Velocidad del enlace* viene armado así. Es informativa: no cambia el resultado del ping.
- **Medir la calidad del enlace (QoS):** cada cable tiene latencia, jitter y pérdida; el ping manda 1, 4, 10 o 50 paquetes y, como el ping real, informa los perdidos y el tiempo mínimo, medio y máximo. Si no vuelve ninguno, el diagnóstico lo explica (D32).
- **Armar un bridge en el router, como un MikroTik:** en la pestaña Interfaces, marcás qué puertos van «en el bridge»: conmutan entre sí como un switch y comparten una sola IP, y el resto sigue ruteado. El ejemplo *MikroTik de fábrica* viene armado así.
- **Partir una red en VLAN:** en la pestaña Interfaces de un switch, cada puerto es de *acceso* (una VLAN) o *troncal* (varias, con la etiqueta 802.1Q y una VLAN nativa), y el router enruta entre VLAN con una subinterfaz por VLAN, en un solo cable. Cada VLAN tiene su color en los puertos y los cables, el troncal se dibuja con doble línea, el recorrido y la Captura muestran la etiqueta, y los diagnósticos D38 a D41 explican por qué dos equipos no se ven. El ejemplo *Oficina con VLAN* viene armado así.
- **Reconocer un bucle de capa 2:** dos cables entre los mismos switches, o un anillo, se marcan en el lienzo y se avisan: en un equipo real, sin STP, sería una tormenta de broadcast. El simulador usa un camino sin vueltas y deja de respaldo los cables que sobran (no los suma). El ejemplo *Dos cables entre switches (bucle)* viene armado así.
- **Ver las colisiones (CSMA/CD):** con *Transmitir a la vez*, dos equipos mandan una trama en el mismo instante. En un hub se ven la colisión, la señal de atasco, la espera al azar y el reintento; con un switch no hay choque. En Wi-Fi se explica CSMA/CA.
- **Leer los equipos y sus puertos:** con el puntero quieto sobre un equipo (o llegando con *Tab*) aparece su ficha, con las direcciones y cada puerto dibujado con el equipo al que lleva; al pasar sobre un puerto, un cartel dice si está libre, ocupado o cortado y a qué equipo y puerto va; el selector *Puertos* además escribe el nombre de cada uno sobre el dibujo.
- **Ver los dominios de colisión y de broadcast:** la cuenta está siempre abajo a la izquierda del lienzo, y un clic en ella (o el selector *Dominios*) pinta cada dominio con un color. El hub repite cada trama por todos sus puertos; el switch separa un dominio de colisión por puerto; el router corta el broadcast.
- **Saber qué ejercicio está abierto:** bajo la barra, una franja de color dice si la red es un laboratorio (ámbar) o un desafío VLSM (violeta), cuántos objetivos o sectores tiene y con qué botón se comprueba.
- **Leer el enunciado:** cada ejemplo, laboratorio y desafío trae su consigna (la situación, qué hacer y cómo comprobarlo) en el panel derecho. En modo Docente se escribe la propia, y viaja con el archivo.
- **Con una IA:** la guía [Armar una red con una IA](docs/guia-ia.md) y el [esquema JSON](schema/openredlab.schema.json) del formato permiten pedirle a un asistente el archivo de una red o de un laboratorio.
- **Edición ágil:** elegir varios equipos, moverlos juntos, copiar, pegar y duplicar (las copias salen sin IP), **Ordenar** la red por niveles y la tecla **?** con todos los atajos.
- **Exportar imagen:** la red entera en PNG o SVG, sin los paneles, para informes y enunciados.
- **Guía de configuración:** al agregar un equipo, el panel muestra los pasos que le faltan y los marca a medida que se cargan, sin proponer direcciones.
- **Resolver nombres reales de internet (a pedido):** con el interruptor «Resolver nombres reales» prendido, los nombres que la simulación no conoce (example.com, por ejemplo) se consultan a Cloudflare por DNS sobre HTTPS. Es lo único que la página manda por la red: viene apagado, solo sale el nombre que escribís, y una política de seguridad la limita a ese único servidor.
- **Resolver nombres con DNS:** un servidor DNS propio con su zona (registros A, CNAME, MX, NS y PTR) y, para los nombres de internet, la resolución por la jerarquía: consulta recursiva al servidor y consultas iterativas a la raíz, al TLD y al autoritativo, con caché. El DNS inverso también: un servidor con una zona `in-addr.arpa` responde qué nombre tiene una IP. **Consultar DNS** muestra la respuesta como `nslookup`, para cualquier tipo de registro.
- **Cortar y apagar en vivo:** un clic corta un cable o apaga un equipo, y otro lo restaura, sin cambiar el diseño; después se repite el ping, el DNS o la conexión para ver qué pasa cuando algo se cae.
- **Entender las fallas:** cada problema tiene un diagnóstico (D01 a D41) que explica qué pasó en lenguaje llano y sugiere qué revisar: máscara mal elegida, puerta de enlace fuera de la red, ruta de vuelta faltante, IP duplicada, cable caído, regla de filtrado, entre otros.
- **Calcular subredes** con el equipo seleccionado: IP y máscara en binario, clase de la IP (y si es privada o pública), red, broadcast, rango de hosts y si la puerta de enlace está en la red. Con **Probar prefijo** se ve qué cambiaría con otra máscara, sin tocar el equipo.
- **Ver DHCP** con los cuatro mensajes DORA animados sobre los cables.
- **Salir a internet con NAT:** el router o firewall de borde cambia la IP privada de origen por su IP pública, y a la respuesta la traduce de vuelta; se ve en el recorrido y en las tramas. Sin NAT, el pedido llega pero la respuesta no vuelve, y el simulador lo explica (D28).
- **Unir sitios por internet:** si la IP pública de destino es de un equipo del lienzo, la nube le lleva el paquete hasta su sitio. Cada sitio puede tener su nube, pero todas son la misma internet. El ejemplo *Dos sitios por internet* tiene una PC en su casa que consulta un servidor web de la oficina. Si internet no llega hasta ese equipo, el diagnóstico lo dice (D34).
- **Publicar un servidor con redirección de puertos:** en la pestaña *NAT* del router, lo que llega a su IP pública por un protocolo y un puerto se reenvía a un equipo de adentro. Las tramas muestran el cambio de IP y de puerto de destino en el borde. El ejemplo *Servidor publicado con redirección de puertos* lo arma con el servidor de la oficina en una IP privada.
- **Filtrar tráfico** con reglas por red de origen y destino, protocolo (ICMP, TCP, UDP), puerto de destino y puerto por el que entra el paquete, más una política por defecto (permitir o bloquear). El router revisa cada paquete; el firewall recuerda las conversaciones y deja volver las respuestas. Un firewall nuevo bloquea lo que entra por wan.
- **Verificar un diseño VLSM:** el de un desafío del docente o uno propio. En una red armada por vos, el simulador detecta los sectores solo y revisa subredes solapadas o desalineadas y puertas de enlace; si cargás los hosts de cada sector y el bloque, también revisa si alcanzan.
- **Resolver laboratorios de diagnóstico:** redes con fallas plantadas y objetivos que hay que cumplir. En un laboratorio el simulador no avisa las fallas mientras configurás: encontrarlas es el ejercicio.
- Exportar e importar la red como JSON, deshacer y rehacer, tema oscuro y modo presentación para el aula.

## Escenarios

El botón **Nueva red** vacía el lienzo (pregunta antes y se puede deshacer). En el selector **Ejemplos…** vienen redes listas: una básica, dos subredes, un complejo turístico completo, el mismo complejo con fallas, un desafío VLSM, un router de 8 puertos, un MikroTik de fábrica (con bridge), una oficina con VLAN (y su laboratorio *VLAN mal configuradas*), dos switches unidos por dos cables, una oficina con DNS propio y cuatro topologías: estrella, bus (con un hub), malla entre routers y dos LAN unidas por una WAN, y dos proveedores de internet unidos por peering, con un proveedor de tránsito, además de un barrio con fibra hasta el hogar (GPON), dos sitios unidos por internet, un servidor publicado con redirección de puertos y una red para ver cómo se negocia la velocidad de los enlaces. La dirección de la página nombra el ejemplo abierto (por ejemplo [`#ejemplo=mikrotik`](https://fhleonardi.github.io/openredlab/#ejemplo=mikrotik)), así se puede compartir como enlace.

En [`escenarios/`](escenarios/) hay archivos para abrir con **Importar** o arrastrándolos al lienzo:

| Archivo | Para qué |
|---|---|
| `lab1-ALUMNO.json` | Lab 1: un solo problema |
| `lab2-ALUMNO.json` | Lab 2: tres problemas |
| `lab3-ALUMNO.json` | Lab 3: el problema invisible |
| `lab4-ALUMNO.json` | Lab 4: la oficina sin servicios (intranet, DNS e internet) |
| `desafio-complejo-termal.json` | Desafío VLSM: Complejo Termal Río Verde, sin direccionar |

## Para docentes

- La [guía para docentes](docs/guia-docente.md) explica el uso en clase, cómo armar laboratorios y desafíos, y el formato de los archivos.
- En modo **Docente**, la pestaña **Laboratorio** arma fallas, objetivos y sectores en pantalla, eligiendo de la red abierta, y compara cada objetivo en la red sana y en la del alumno. El botón **Exportar para el alumno** genera la versión que se reparte: la red con las fallas aplicadas y sin la lista de fallas (en un desafío VLSM, sin direccionar).
- Las versiones docentes de los laboratorios incluidos, con la red resuelta, no se publican para que los alumnos no tengan las soluciones a mano. Si las necesitás, pedíselas al autor. Para armar las tuyas, el ejemplo **Complejo roto (docente)** sirve de plantilla.

## Cómo está hecho

Cinco capas en JavaScript sin dependencias. Cada una tiene sus propias autopruebas y no conoce a las siguientes:

| Capa | Archivo | Qué hace |
|---|---|---|
| 1 | [`capa1-red.js`](capa1-red.js) | Aritmética de direcciones: máscaras, subredes, binario |
| 2 | [`capa2-motor.js`](capa2-motor.js) | El motor: ping paso a paso, ARP, rutas, DHCP, DNS, filtrado y diagnósticos |
| 3 | [`capa3-escenarios.js`](capa3-escenarios.js) | Validación, importar y exportar, ejemplos, laboratorios, modelos de equipos y verificación VLSM |
| 4 | [`capa4-ui.js`](capa4-ui.js) | La interfaz: lienzo, paleta, propiedades y paneles |
| 5 | [`capa5-autotest.js`](capa5-autotest.js) | Arranque y Autotest |

`index.html` se genera a partir de las cinco capas; no se edita a mano. Después de cambiar una capa:

```sh
python3 herramientas/ensamblar.py              # reescribe index.html
python3 herramientas/ensamblar.py --verificar  # comprueba que coincida con las capas
```

Para probar, abrí `index.html` en el navegador. El botón **Autotest** muestra los casos de redes; en la consola, `Autotest.correr({ tecnico: true })` corre además los criterios de la interfaz y las autopruebas de las capas 1 a 3 (también disponibles por separado: `Red.autopruebas()`, `Motor.autopruebas()`, `Escenarios.autopruebas()`).

**Carpetas del repositorio:**

| Carpeta | Contenido |
|---|---|
| raíz | `index.html` y las cinco capas |
| [`docs/`](docs/) | Las guías para alumnos, docentes e IA (los `.html` se generan desde los `.md` con el ensamblador), con sus capturas en `docs/img/` (se rehacen con `node herramientas/capturas.js`) |
| [`escenarios/`](escenarios/) | Laboratorios y desafíos para importar |
| [`schema/`](schema/) | El esquema JSON del formato de red (se genera con `node herramientas/esquema.js`) |
| [`herramientas/`](herramientas/) | El ensamblador de `index.html`, los generadores de capturas, del GIF de esta portada (`gif-portada.js`) y del esquema, y las pruebas del simulador (`pruebas/`) |
| [`img/`](img/) | Logo (color y blanco), marca y favicons |

## Versiones

OpenRedLab numera sus versiones como MAYOR.MENOR.PARCHE. La versión actual figura al pie de la pestaña **Ayuda**, y en [`CHANGELOG.md`](CHANGELOG.md) está lo que trajo cada una. Cada versión publicada tiene su [release](https://github.com/fhleonardi/openredlab/releases).

- **Archivos de red:** llevan el número de su formato (`version`, hoy 1) y la versión del simulador que los exportó (`generador`).
  - El formato solo cambia si un dato existente cambia o desaparece. Un archivo de un formato anterior se actualiza solo al abrirlo.
  - Un archivo de un formato más nuevo no se abre: el simulador dice con qué versión se hizo.
- **Para contribuir:** cada cambio a una capa sube la versión en `Escenarios.VERSION_APP` (`capa3-escenarios.js`) y suma su entrada al tope de `CHANGELOG.md`. Si no coinciden, `ensamblar.py` no arma el `index.html`. Al mergear, la versión se publica con su tag (`vX.Y.Z`) y su release.

## Simplificaciones

Es una herramienta para aprender, no un emulador: las rutas se cargan a mano (no hay OSPF, BGP ni RIP), no hay IPv6, no hay STP ni agregación de enlaces (un bucle de capa 2 se avisa y los cables que sobran quedan de respaldo), las VLAN no llevan VTP ni DTP y no hay switch de capa 3 (enruta el router, con subinterfaces), el NAT es de salida y con redirección de puertos (sin otras formas de NAT de destino), no hay retransmisiones ni control de congestión en TCP, DHCP reparte un rango por router y sin relay, el wireless se modela por distancia, la velocidad de un enlace es informativa (no hay dúplex, un hub anda a 100 Mbps y el Wi-Fi usa valores teóricos), y en GPON no hay longitudes de onda ni ranging y el presupuesto óptico usa valores didácticos (0,35 dB por km; 10,5 y 17,5 dB por splitter; máximo 28 dB). La pestaña **Ayuda** del simulador lista todas.

## Reportar un problema

Si algo no funciona como esperabas o un diagnóstico explica mal lo que pasó, abrí un [issue](https://github.com/fhleonardi/openredlab/issues) con la red exportada (*Exportar*) y los pasos para reproducirlo.

## Quién lo hace

OpenRedLab lo desarrolla Francisco Leonardi con [Open Tecnología](https://opentecnologia.ar), una empresa de servicios de IT de Gualeguaychú, Entre Ríos. Nació para la cátedra de redes y se publica como código abierto para que cualquier docente o alumno lo use y lo mejore.

## Licencia

[MIT](LICENSE) © 2026 Francisco Leonardi

Los iconos de varios equipos son de [Tabler Icons](https://tabler.io/icons), también con licencia MIT: ver [AVISOS.md](AVISOS.md).
