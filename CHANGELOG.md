# Cambios

Cada versión de OpenRedLab tiene su entrada, de la más nueva a la más vieja. La versión se ve en la pestaña **Ayuda** del simulador.

Los números siguen la forma MAYOR.MENOR.PARCHE:

- **MAYOR:** cambia el formato de los archivos de red, o un laboratorio hecho con la versión anterior hay que rehacerlo.
- **MENOR:** algo nuevo para usar en clase, como un tema de la materia, un tipo de falla, una pestaña o un ejemplo.
- **PARCHE:** arreglos.

Los archivos de red llevan el número de su formato (`version`) y la versión del simulador que los exportó (`generador`). Un archivo de un formato anterior se actualiza solo al abrirlo.

## 1.31.1 — 2026-12-03

- **La Ayuda cuenta lo que simplifica la velocidad** (SRE-1797). La tarjeta «Qué simplifica el simulador» no nombraba la velocidad de los enlaces: ahora dice que es informativa, que no hay dúplex ni módulos de fibra que no coincidan, que un hub anda a 100 Mbps como máximo y que el Wi-Fi usa valores teóricos que no bajan con la distancia.
- **Capturas de las guías al día**: las de `docs/img/` se rehicieron con la interfaz actual.

## 1.31.0 — 2026-12-03

- **Todas las velocidades posibles en cada medio** (SRE-1777). Cada puerto elige su capacidad en **Interfaces**: en cobre, la **Tecnología** (Fast Ethernet, Gigabit, 2,5, 5 o 10 Gigabit), con el tope **Velocidad** de siempre (ahora de 10 Mbps a 5 Gbps); en fibra, el **Módulo** (SFP de 1 Gbps o SFP+ de 10 Gbps); en Wi-Fi, el **Estándar** (802.11b, g, n, ac o ax). Sin elegir nada, cada puerto anda como antes, así que las redes de cobre y de fibra no cambian de velocidad (el Wi-Fi sí cambia, ver más abajo). El cable anda a la menor de sus dos puntas en los tres medios, y el panel dice qué punta lo limita: la tecnología, el módulo, el estándar o un tope elegido. En la fibra explica que en la realidad no negocia, y en el Wi-Fi que los valores son teóricos (antena 2×2) y que, dentro del alcance, la distancia no los cambia.
- **Unidades**: desde 1000 Mbps las velocidades se escriben en Gbps («1 Gbps», «2,5 Gbps»), y el tiempo de una trama de 1500 bytes sale a cualquier velocidad (4,8 µs a 2,5 Gbps, 1,2 µs a 10 Gbps).
- **Wi-Fi calculado**: la velocidad de un cable inalámbrico ya no se lee del archivo, como pasa con el cobre y la fibra; sale de los estándares de sus dos radios (54 Mbps sin elegir). Un cable Wi-Fi cortado, o con una punta apagada o con la radio deshabilitada, dice *sin enlace* (antes mostraba siempre su velocidad). Los laboratorios publicados `lab1`, `lab2` y `lab3` y el desafío termal traían 100 Mbps escrito en sus cables Wi-Fi: ahora muestran 54.
- **Ejemplo ampliado**: *Velocidad del enlace* suma un switch con puertos Gigabit, una fibra de 10 Gbps entre dos switches y un cliente Wi-Fi 802.11n contra un punto de acceso 802.11ac, con tres preguntas más en el enunciado.
- **Archivos**: el puerto puede llevar `maxMbps` (la capacidad según su medio; el esquema y la guía para IA lo explican) y su tope `velocidadMbps` acepta de 10 a 10000. El formato sigue siendo el 1. **Aviso:** un archivo con un tope de 2500, 5000 o 10000 no se abre en la 1.30.0 (lo rechaza nombrando el puerto); la capacidad `maxMbps`, en cambio, la 1.30.0 la conserva sin efecto. Un valor escrito a mano en la velocidad de un cable Wi-Fi se ignora.

## 1.30.1 — 2026-12-03

- **Al compartir el enlace se ve una captura del simulador**, no sólo el ícono: WhatsApp, LinkedIn y las redes muestran un ping que falla con su diagnóstico. El título y la descripción de la página y de las tres guías dicen mejor qué es (subredes, VLSM, VLAN, NAT, DNS, GPON), y hay un `sitemap.xml` para los buscadores.
- **Arreglo** en el Autotest: la regla «sin peticiones de red» confundía la dirección canónica de la página con un recurso externo. Ahora la deja pasar y sigue rechazando cualquier otro `<link>` con dirección externa.

## 1.30.0 — 2026-12-03

- **La velocidad de un enlace la negocian sus puertos** (SRE-1776). Cada puerto Ethernet anuncia hasta dónde llega (1000 Mbps en una PC o un router, 100 en los `fa` de un switch, de un hub y de una cámara) y el cable anda a la menor de sus dos puntas. En **Interfaces**, un puerto de cobre tiene el selector **Velocidad** (*Automática*, *Hasta 100*, *Hasta 10*); elegir un tope no corta el enlace y se puede deshacer. El panel del cable dice a cuánto anda, qué punta lo limita y cuánto tarda en transmitirse una trama de 1500 bytes; los carteles del cable y del puerto muestran la velocidad. Un hub hace andar todo su dominio de colisión a la velocidad de su puerto más lento. Un cable de cobre o de fibra cortado, o con una punta apagada, dice *sin enlace*, y uno GPON, «2,5 Gbps de bajada y 1,25 de subida, compartidos». Es informativo: el ping, la conexión y las demás pruebas dan lo mismo.
- **Ejemplo nuevo**: *Velocidad del enlace*, con un switch que limita, dos PC directas a 1000 y un hub frenado por una PC con tope de 10.
- **Arreglo**. Un cable sin `velocidadMbps` en el archivo se veía como «undefined Mbps»; ahora siempre muestra una velocidad.
- **Archivos**: el puerto puede llevar `velocidadMbps` (10, 100 o 1000; otro número rechaza el archivo) y el esquema y la guía para IA lo explican. La velocidad de un cable de cobre o de fibra ya no se lee del archivo: se calcula y se escribe al exportar. **Aviso:** si editaste a mano la velocidad de un cable de cobre o de fibra, ese valor se ignora; para limitarlo, poné el tope en el puerto. El formato sigue siendo el 1: un archivo anterior se abre igual, y uno nuevo se abre en la 1.29.3 sin perder el tope del puerto.

## 1.29.3 — 2026-12-02

- **Arreglo** (SRE-1774). Dos cables entre los mismos equipos podían quedar uno encima del otro y verse como uno solo, por ejemplo entre dos switches a la misma altura unidos por bocas vecinas. Ahora el primero va recto y los que coinciden se curvan, así cada uno se ve y se elige por separado. Las asas, las franjas de «Dominios» y «Redes IP», el resalte de las tramas, la animación de DHCP y la imagen exportada siguen la curva. Los cables que ya se distinguían se dibujan igual que antes.

## 1.29.2 — 2026-12-02

- **Arreglo** (SRE-1775). Un troncal que permite muchas VLAN, como `1-4094`, las enumeraba una por una en la descripción del puerto, en el aviso de la VLAN nativa y en el diagnóstico D39. Ahora se escriben como rango: «1-4094» o «1-9, 11-4094». Y un troncal que una falla deja sin VLAN permitidas dice «ninguna».
- **Arreglo** (SRE-1775). Los puntitos de un puerto troncal muestran sólo VLAN que la red usa: las de los puertos de acceso, las nativas y las de las subinterfaces. Una VLAN que figura únicamente en listas de troncal ya no tiene puntito.

## 1.29.1 — 2026-12-02

- **Arreglo** (SRE-1773). Un troncal con muchas VLAN permitidas, como `1-4094`, podía trabar el simulador en cada redibujo (entre 10 y 15 segundos en la red con la que se midió, en Chrome). Contar los dominios ahora recorre sólo las VLAN que pueden formar uno (la 1, las de acceso, las nativas y las de las subinterfaces) y las cuentas son las mismas.

## 1.29.0 — 2026-12-02

- **Se ve cuándo hay un ejercicio abierto**. Bajo la barra aparece una franja de color que dice si la red es un **laboratorio** (ámbar) o un **desafío VLSM** (violeta), con su nombre, cuántos objetivos, sectores o fallas tiene y con qué botón se comprueba. Se ve en cualquier modo, también en Presentación, y no aparece en una red libre.

## 1.28.1 — 2026-12-02

- **El panel sigue a las fallas en vivo** (SRE-1771). Al cortar o restaurar un cable, apagar o encender un equipo o usar **Restaurar todo**, el panel de la derecha se actualiza solo: los avisos de la pestaña **Estado** (por ejemplo, el de bucle de capa 2) y el cartel de **Cortado en vivo** ya no quedan con lo de antes hasta volver a elegir el equipo o el cable.

## 1.28.0 — 2026-12-02

- **Bucles de capa 2** (SRE-1770). Dos cables entre los mismos switches, o un anillo de switches, ya no pasan como una red cualquiera: los cables llevan un halo ámbar y el rótulo *bucle*, al conectar el que cierra el anillo aparece un aviso, y la pestaña **Estado** de cada equipo explica que en un equipo real, sin STP, sería una tormenta de broadcast. Con VLAN, el bucle se calcula por VLAN, también a través de un hub o de un cable que une puertos de acceso de VLAN distintas. En un laboratorio y en modo Docente no se marca ni se avisa.
- **Redundancia, no agregación.** Cada trama va por un camino sin vueltas y los cables que sobran quedan de respaldo: si ese camino se corta, entra otro. No suma velocidades ni simula STP ni EtherChannel/LACP.
- **Para clase.** Ejemplo nuevo *Dos cables entre switches (bucle)*, con su enunciado, y el criterio 59 del Autotest.
- **Arreglo.** Con dos cables entre un switch y el bridge de un router, la tabla MAC del bridge podía anotar el equipo en el puerto que no se usaba.

## 1.27.0 — 2026-12-02

- **VLAN** (SRE-1740). En la pestaña **Interfaces** de un switch, cada puerto es de *acceso* (una VLAN) o *troncal* (varias, con la etiqueta 802.1Q y una VLAN nativa), y se pueden nombrar las VLAN de la red. Dos equipos en VLAN distintas no se ven aunque tengan IP de la misma red; en un router, una **subinterfaz** por VLAN (`g0/0.10`) enruta entre ellas por un solo cable, como en un *router-on-a-stick*, con NAT, DHCP y reglas de filtrado.
- **Se ve en el lienzo.** Cada VLAN tiene su color: los puertos de acceso y sus cables lo llevan, el troncal se dibuja con doble línea y una fila de puntitos bajo su puerto, y si un cable une dos accesos en VLAN distintas, cada mitad lleva el color de su punta. **Dominios** cuenta un dominio de broadcast por VLAN y parte el troncal en tramos; **Redes IP** dice la VLAN de cada red y avisa la misma red en dos VLAN.
- **Cómo viaja la etiqueta.** El recorrido dice dónde cada switch agrega y quita la etiqueta 802.1Q y por qué subinterfaz entra y sale el router; la ficha del equipo y el cartel de cada puerto dicen su VLAN, la tabla MAC del switch lleva una fila por VLAN, y la **Captura** muestra `[VLAN n]`, la línea 802.1Q y los filtros `vlan` y `vlan==10`.
- **Cuatro diagnósticos nuevos.** D38: la misma red en VLAN distintas. D39: una VLAN que el troncal no deja pasar. D40: VLAN nativas distintas en las dos puntas de un cable. D41: la puerta de enlace en otra VLAN, o un router sin la subinterfaz de esa VLAN. Un switch con VLAN mal configuradas también avisa.
- **Para clase.** Ejemplos nuevos: *Oficina con VLAN* y el laboratorio *VLAN mal configuradas (docente)*. Tres fallas para laboratorios: *Puerto en otra VLAN*, *VLAN fuera del troncal* y *VLAN nativa distinta*. Los criterios 57 y 58 del Autotest.
- **Los archivos no cambian de formato.** `vlan`, `subinterfaces` y `vlanes` son campos opcionales: una red sin VLAN se abre y se simula igual que antes, y el esquema JSON y la guía para IA los incluyen. Sin STP, VTP ni QinQ, y sin switch de capa 3.

## 1.26.1 — 2026-12-01

- **Deshacer vuelve atrás lo escrito** (SRE-1767). Cambiar una IP, una puerta de enlace, una ruta o cualquier otro campo de texto y apretar **Deshacer** devuelve el valor de antes, entero y de a un campo por vez. Antes no lo deshacía y, si se había abierto otra red, Deshacer volvía a esa.

## 1.26.0 — 2026-12-01

- **La ficha se puede usar.** Al llevar el puntero del equipo a su ficha, la ficha queda abierta. Un clic en una boca libre empieza o termina un cable, como en los puertos del lienzo; en una ocupada, elige ese cable y abre sus propiedades.
- **Cablear desde la ficha.** Mientras se arma un cable o se mueve una punta, la ficha también aparece, con las bocas que no sirven atenuadas.

## 1.25.1 — 2026-12-01

- **Nombre de los cables.** Las propiedades de un cable tienen el campo **Nombre**: lo que se escribe se ve sobre el cable, en su cartel, en la pestaña **Captura** y al elegirlo en una falla de laboratorio. Vacío, figura su identificador, como antes, que no cambia.

## 1.25.0 — 2026-12-01

- **Ficha del equipo.** Con el puntero quieto sobre un equipo, o al llegar con **Tab**, aparece a su costado una ficha que imita al aparato: una carpeta del color de su tipo con nombre, estado, direcciones, puerta de enlace y DNS, y un frente con las bocas (RJ45, fibra, PON o antena), sus luces y el equipo al que lleva cada una. Con **Redes IP** elegido, cada boca lleva el color de su red. **Esc** o un clic la cierran; en el celular, o si no entra al lado del equipo, queda el cartel de siempre.
- **Puerto cortado.** Con el cable caído o cortado en vivo, el cartel y la descripción del puerto dicen «cortado» (antes, «ocupado»).

## 1.24.0 — 2026-12-01

- **Enunciados.** Los 16 ejemplos, los laboratorios y los desafíos traen su consigna: la situación, qué hacer y cómo comprobarlo. Se lee en el panel de la derecha al abrir la red (en el celular, en **Configurar**); con un equipo elegido, **Ver el enunciado** la trae de vuelta.
- **Escribir el propio.** En modo **Docente**, la pestaña **Laboratorio** tiene la sección **Enunciado**. El texto viaja con el archivo, también en el que se exporta para el alumno.

## 1.23.1 — 2026-12-01

- **Rótulos de puertos más cortos.** El selector **Puertos** queda en **sin rótulos** o **nombre**, y elegir un equipo ya no agrega textos sobre el dibujo. Quien tenía **nombre y vecino** pasa a **nombre**.
- **Un solo cartel por puerto.** Al pasar el mouse dice si está libre u ocupado y a qué equipo y puerto lleva; ya no aparece además el cartel del navegador, y no se sale del lienzo.
- En la pestaña **Interfaces**, cada puerto conectado dice también a qué puerto del otro equipo va, útil en el celular.

## 1.23.0 — 2026-12-01

- **Los dominios, siempre a la vista.** Abajo a la izquierda del lienzo se ve cuántos dominios de **colisión** y de **broadcast** tiene la red, y se actualiza al cambiarla. Un clic en cada número los pinta. La caja se pliega con **Dominios**, por ejemplo para preguntar antes de mostrar la respuesta, y queda recordado.
- **Probar otro prefijo.** En **Cálculo de subred** un deslizador recorre de /0 a /32 y se ve correr la frontera entre bits de red y de host, con la dirección de red, el broadcast, los hosts y la puerta de enlace de ese caso. No cambia el equipo: **Volver** regresa a su prefijo.
- En ventanas angostas, **Velocidad** ya no queda separada de su lista.
- La pestaña **Ayuda**, las guías y la presentación del proyecto describen lo nuevo.

## 1.22.0 — 2026-12-01

- **El paquete se sigue mejor.** En el ping, Consultar DNS y Conectar viaja con estela y brillo, y lleva un rótulo que dice qué mensaje es: *echo request*, *SYN*, *DNS consulta*…
- **Leyenda de colores sobre el lienzo** mientras el paquete se mueve.
- **Destello donde falla**, además de la ✗.
- **Se anima siempre**, también cuando el sistema pide reducir el movimiento (antes, en esas computadoras no se movía nada y parecía roto). La casilla **Animar**, en la franja de abajo, lo desactiva (lo que se esté moviendo salta al final) y se recuerda; las transiciones de la interfaz siguen respetando la preferencia del sistema.
- Nada se mueve si no se lanza una prueba.

## 1.21.0 — 2026-12-01

- **El tema oscuro, renovado.** Colores nuevos con más contraste, la paleta, las propiedades y la franja inferior en tarjetas, una grilla de puntos en el lienzo y un brillo en el equipo elegido.
- **Iconos luminosos en el tema oscuro**, con la misma familia de color de siempre (router ámbar, switch verde, firewall rojizo), salvo **IoT**, que pasa a violeta para no confundirse con Servidor.
- El **tema claro** y la **imagen exportada** no cambian.
- En la pestaña **DNS** de un servidor, los registros entran en el panel angosto sin desplazarse de costado.

## 1.20.0 — 2026-11-30

- **El simulador arranca en tema oscuro**, aunque el sistema use el claro. El botón **Tema claro** de la barra lo cambia, y la elección **queda guardada** en el navegador. La imagen exportada sigue saliendo en claro.
- **Pantallas angostas.** En tabletas, proyectores y ventanas de menos de 1100 px, los paneles laterales se angostan para que el lienzo conserve su lugar, y la barra del lienzo pasa a varios renglones en vez de salirse. **Ajustar** deja la red debajo de la barra y, en ventanas bajas, aleja más para que entre entera.

## 1.19.1 — 2026-11-30

- **Importar avisa antes de que algo se rompa.** Ya no se abren archivos con el `escenario` mal formado (por ejemplo, `fallas` que no es una lista), que dejaban sin funcionar el panel **Laboratorio**; ni cables sin `estado` o sin `tipo`, que se abrían con la red cortada o con un mensaje confuso; ni registros DNS CNAME, MX, NS o PTR con una IP donde va un nombre. Cuando un archivo no se puede abrir, el motivo ahora aparece en pantalla y dice qué elemento está mal (antes quedaba sólo en el registro). Los ejercicios a medio armar se abren como antes.
- **Recuperar el trabajo anterior** ya no pierde la red cuando quedó a medio escribir un registro DNS, una regla de filtrado, una redirección o el servidor DHCP. Si una versión anterior guardó algo que hoy no se acepta, se recupera la red: los cables sin estado quedan caídos, como se comportaban, y de un escenario mal formado se descarta sólo lo roto.
- **Verificar** no se interrumpe porque un objetivo esté a medio completar: lo marca como «sin probar» y dice por qué. Antes, un objetivo de falla con un dato mal cargado podía darse por cumplido.
- **Guía para IA corregida:** puertos del router, campos obligatorios y recomendados, modo de radio `bridge`, bridge de un router, `reenviaDns` y conexión de la red GPON. El esquema JSON revisa también el valor de cada registro DNS.

## 1.19.0 — 2026-11-30

- **Puertos con nombre en el lienzo.** El selector **Puertos** de la barra muestra el nombre de cada puerto (fa0/1, ether2, eth0…) o el nombre y el equipo del otro lado del cable («fa0/2 → PC-1»). El equipo elegido muestra los suyos siempre. Sirve para leer una tabla MAC o una tabla de ruteo con el dibujo al lado.
- **Redes IP.** El selector **Dominios** suma la opción **Redes IP**: cada segmento se pinta con el color de su red y una leyenda lista cada red con su prefijo y sus equipos. La leyenda avisa cuando una interfaz quedó en otra red que el resto del segmento (por ejemplo, con la máscara equivocada), cuando la misma red aparece en dos segmentos y cuando un equipo tomó una IP APIPA porque no le respondió ningún servidor DHCP.
- **Exportar imagen** incluye los rótulos de puertos y la leyenda de redes, tal como se ven.

## 1.18.0 — 2026-11-30

- **Armar una red o un laboratorio con una IA.** La guía nueva [Armar una red con una IA](https://fhleonardi.github.io/openredlab/docs/guia-ia.html) le explica a un asistente (ChatGPT, Claude, Gemini) qué preguntar y cómo escribir el archivo, con un ejemplo completo. Está enlazada desde la pestaña **Ayuda**, **Acerca de** y la guía para docentes, que trae un pedido de ejemplo.
- **Esquema JSON del formato** en [`schema/openredlab.schema.json`](https://fhleonardi.github.io/openredlab/schema/openredlab.schema.json): equipos, puertos exactos de cada tipo y modelo, cables, rutas, servicios, fallas y objetivos. Se genera desde las mismas tablas que usa el simulador para validar, y todos los ejemplos y escenarios lo cumplen.

## 1.17.0 — 2026-11-30

- **Elegir varios equipos.** Shift+clic suma o quita un equipo; con Shift se arrastra un recuadro sobre el fondo; Ctrl+A elige todos. Arrastrando cualquiera (o con las flechas) se mueven juntos, y Supr los borra.
- **Copiar, cortar, pegar y duplicar** (Ctrl+C, Ctrl+X, Ctrl+V y Ctrl+D, o el botón **Duplicar** del panel, también en el celular). Las copias salen al costado, con el nombre siguiente (PC-3, SRV-DNS-2) y **sin dirección IP**, para no repetirla; conservan la máscara, la puerta de enlace, el DNS y los cables entre ellas.
- **Ordenar**, en la barra del lienzo, acomoda la red por niveles, desde internet hacia los equipos. Sólo cambia posiciones: un enlace inalámbrico que estaba en alcance sigue en alcance, uno que no (un D17 armado a propósito) sigue sin estarlo, y ningún resultado cambia. Se deshace con Ctrl+Z.
- **La tecla ?** muestra todos los atajos de teclado.
- Después de deshacer, la selección ya no apunta a equipos que no existen.
- **Mover equipos arrastrándolos se deshace** con Ctrl+Z, y el equipo queda en la grilla de 10.

## 1.16.0 — 2026-11-30

- **Exportar la red como imagen.** En la barra del lienzo, **Exportar imagen** baja toda la red en **PNG** (para un documento o una presentación) o **SVG** (se agranda sin perder nitidez), con su nombre arriba, sin los paneles ni la selección y con los colores del tema claro, aunque se esté usando el oscuro. Funciona sin conexión; también en el celular.

## 1.15.1 — 2026-11-30

- **Los manuales se abren desde el simulador.** La pestaña **Ayuda** y la ventana **Acerca de** enlazan la guía del alumno y la guía para docentes, publicadas junto al simulador (necesitan internet).
- **Modo Docente:** la falla que quedaba como «Gateway incorrecto» ahora dice «Puerta de enlace incorrecta», como el resto del simulador. El formato de los archivos no cambia.
- **La Ayuda se puso al día:** ya no dice que el hub no tiene colisiones (se ven en *Transmitir a la vez*) y nombra la guía de configuración y «Nueva red».
- **Guías ordenadas y completas:** índice, cómo se guarda y se recupera el trabajo, la barra y los equipos nuevos; las fallas en vivo y las herramientas generales quedaron en su lugar.
- **Capturas de pantalla** en las dos guías, que se rehacen con `node herramientas/capturas.js`.

## 1.15.0 — 2026-11-30

- **Botón «Nueva red».** Junto a «Ejemplos…» (en el celular, en el menú ☰), deja el lienzo vacío. Antes pregunta y dice cuántos equipos se quitan; **Deshacer** trae la red anterior.
- **Al volver a otra red con Deshacer**, se la encuadra en el lienzo, y la última verificación no queda a la vista al cambiar de red.

## 1.14.0 — 2026-11-30

- **Fibra hasta el hogar (GPON).** Tres equipos nuevos: la **OLT** del proveedor, el **splitter** óptico (1:8 o 1:32, sin IP ni energía) y la **ONT**, el router de cada casa. La fibra va de la OLT al splitter y del splitter a las ONT o a otro splitter.
- **Cómo viaja por GPON.** El recorrido del ping explica la **subida por turnos** (TDMA) y la **bajada en difusión** (todas las ONT reciben la trama y sólo una la acepta); la animación muestra esas copias.
- **Presupuesto óptico.** Cada cable de la red óptica tiene su **longitud en kilómetros**. Si la pérdida de la fibra y los splitters pasa los 28 dB, la ONT queda sin señal y el diagnóstico **D37** dice cuántos dB faltan. Un cableado que no corresponde da **D36**.
- **Ejemplo «Barrio con GPON»**: tres casas detrás de un splitter 1:8.
- Una red con estos equipos no se puede abrir en una versión anterior del simulador.

## 1.13.2 — 2026-11-30

- **Tabla MAC del switch.** Cada switch y punto de acceso anota la MAC en el puerto por el que le entró la trama. Antes podía anotarla en otro, incluso en uno sin cable. También aprenden cuando el paquete sale de la red: antes, entre una PC y su router la tabla quedaba vacía.

## 1.13.1 — 2026-11-30

- **El logo abre «Acerca de».** Tocando el logo o el nombre de la barra se abre la misma ventana que con el botón **ⓘ**; en el celular es el camino más corto.

## 1.13.0 — 2026-11-27

- **Acerca de.** El botón **ⓘ** de la barra (en el celular, *Acerca de* dentro del menú) abre una ventana con quién hace OpenRedLab, el enlace al repositorio, la licencia, cómo reportar un problema, qué pasa con tus datos, la bibliografía de la materia y los avisos de terceros. También se abre agregando `#acerca` al final de la dirección.
- **Menú del celular:** *Exportar para el alumno* aparece sólo en modo Docente. Antes se veía, deshabilitado, en todos los modos.

## 1.12.0 — 2026-11-27

- **Guía de configuración al agregar un equipo.** El panel de la derecha muestra los pasos de ese tipo de equipo (cables, IP y máscara, puerta de enlace, DNS, rutas, NAT), explica para qué sirve el que falta, lleva a su campo y lo marca cuando está hecho. No propone direcciones. Un laboratorio sólo de fallas que se baja para el alumno queda marcado como ejercicio. Se puede ocultar, y no aparece en laboratorios, desafíos ni en modo Docente.
- **Un equipo apagado se nombra.** Si nadie responde porque la puerta de enlace o el siguiente salto está apagado, o tiene el puerto deshabilitado, el diagnóstico (D10 o D22) dice cuál es, en lugar de «ningún router responde».

## 1.11.0 — 2026-11-27

- **Enlaces a un ejemplo.** Al elegir un ejemplo, la dirección de la página termina en `#ejemplo=` y su nombre (por ejemplo `#ejemplo=mikrotik`). Copiala y compartila: quien la abra ve ese ejemplo. Si tiene una red guardada de antes, no se pisa: puede recuperarla o abrir el ejemplo.
- **Abrir otra red se puede deshacer.** Después de elegir un ejemplo, importar un archivo o seguir un enlace, **Deshacer** trae la red que había. Antes el historial quedaba vacío.
- **El equipo que se arrastra desde la paleta** vuelve a verse con su recuadro.
- **El tema oscuro se lee mejor.** Los nombres de los cables, los avisos en rojo y los carteles de las animaciones usan colores propios de cada tema. Los puertos libres ya no son cuadrados blancos, y las filas de colores de la captura tienen contraste. En el tema claro, los carteles azules y violetas son un poco más oscuros.
- **Los botones responden al apretarlos:** se hunden y cambian de brillo.
- **La página se presenta al compartirla:** tiene descripción, título e icono para la vista previa de un enlace.

## 1.10.4 — 2026-11-27

- **Un nombre de internet que la simulación no tiene ya no figura como inexistente.** Al hacer ping, Consultar DNS o Conectar a un nombre que no está cargado (mercadolibre.com, por ejemplo), el diagnóstico D25 y el recorrido decían que no existía o que estaba mal escrito. Ahora dicen que la simulación no lo conoce. Los nombres reservados (`.local`, `.home`, `.test`) y los de la zona de un servidor propio se explican como antes.
- **Nombre cargado sin ese tipo de registro** (CNAME de google.com, por ejemplo): dice que la simulación no tiene ese registro.
- **Nombre de la zona de un servidor de la red**, preguntado a otro DNS: el diagnóstico nombra al servidor que atiende la zona, y ese nombre no se consulta afuera.
- **Botón «Consultar en el DNS real» en el diagnóstico.** Prende «Resolver nombres reales» y repite la prueba. El interruptor sigue apagado al abrir, y nada sale a la red sin apretarlo.

## 1.10.3 — 2026-11-27

- **La animación sigue a los equipos.** Al mover un equipo (arrastrándolo, con las flechas o con Deshacer y Rehacer), el recorrido del DORA, la prueba de colisión, el paquete que quedó en el lienzo y el cable resaltado de una trama se vuelven a dibujar en el lugar nuevo. Antes quedaban donde estaban los equipos al hacer la prueba. Si se borra un equipo por donde pasó el paquete, la animación se descarta.
- **La captura vuelve al principio** al cambiar el filtro o tocar Limpiar. Antes quedaba desplazada donde estaba.

## 1.10.2 — 2026-11-27

- **Cablear tocando un puerto.** Tocar un puerto libre arranca un cable desde ahí, sin pasar antes por «Conectar con un cable». Volver a tocar el mismo puerto cancela el cable, y tocar el cuerpo de un equipo (con el mouse o con Enter) sale del modo cableado. Arrastrar un equipo agarrándolo de un puerto lo sigue moviendo, sin arrancar un cable.
- **Puerto ocupado, aviso en el primer toque.** Si el puerto de partida ya tiene un cable, el aviso aparece al tocarlo y no recién al elegir el segundo puerto. Un puerto ocupado o deshabilitado avisa sin activar el modo, y con el modo activo esos puertos se ven atenuados desde el principio.

## 1.10.1 — 2026-11-27

- **La captura no se traba con muchos paquetes.** Con más de 50 paquetes, la tabla dibuja sólo las filas que se ven y las demás a medida que se baja, así refrescarla durante una captura no pesa en las compus del aula. Con las flechas, Re Pág, Av Pág, Inicio y Fin se pasa de un paquete a otro, y al volver a la pestaña la tabla queda donde estaba.
- **Los avisos se pueden leer.** El cartel que aparece arriba del lienzo duraba siempre 2,8 segundos. Ahora dura según el largo del texto, hasta 9 segundos.
- **Títulos de sección.** «Bridge» y «Otros servicios» son títulos de verdad: el lector de pantalla los ofrece para saltar de uno a otro.
- **El traductor del navegador no toca lo técnico.** El lienzo (nombres de equipos y puertos, IP, MAC), la consola y la tabla de la captura quedan sin traducir.
- **Números alineados** en la tabla de esperas de las colisiones.

## 1.10.0 — 2026-11-27

- **Bridge entre puertos del router, como en un MikroTik.** Un router puede agrupar puertos en un **bridge**. En la pestaña Interfaces, cada puerto tiene la casilla «en el bridge» y hay una sección con la IP y la máscara del bridge. Los puertos del bridge conmutan entre sí como un switch interno y comparten una sola IP. Los demás puertos siguen ruteados, cada uno con su red.
- **Cómo lo usa la simulación.** Dos equipos en puertos distintos del bridge están en la misma red: la trama pasa sin enrutar y sin bajar el TTL, y el recorrido dice que el bridge la reenvía como un switch. Hacia un puerto ruteado, el paquete pasa por el router y sale de la IP del bridge. El bridge reparte direcciones por DHCP, aprende las MAC (se ven en la pestaña Estado) y es un solo dominio de broadcast. En el lienzo, sus puertos tienen borde verde.
- **Ejemplo nuevo: «MikroTik de fábrica».** ether1 va a internet con NAT, el bridge agrupa ether2 a ether5 y el Wi-Fi con 192.168.88.1/24 y DHCP, y ether6 queda afuera, ruteado, con un servidor.
- **Validación.** Un puerto del bridge con IP propia, un bridge sin puertos o puertos marcados sin bridge se avisan al importar. Al meter un puerto con IP en el bridge, la IP pasa al bridge si el bridge no tenía una.
- **Cambiar el modelo de un router ya no rompe sus reglas.** Al pasar, por ejemplo, de un router estándar a uno de 8 puertos, los puertos se renombran (g0/1 pasa a ser ether2). Las reglas de filtrado que decían por qué puerto entra el paquete seguían con el nombre viejo, y la red quedaba inválida. Ahora siguen al puerto renombrado, y lo mismo pasa al meter o sacar un puerto del bridge.

## 1.9.0 — 2026-11-27

- **Transmitir a la vez: las colisiones se ven.** En la franja de Simulación, junto a Ping, Consultar DNS y Conectar, hay una herramienta nueva. Elegís dos equipos y los dos mandan una trama en el mismo instante. Con un **hub** en el medio chocan: se ve la colisión, la señal de atasco (jam), la espera al azar de cada uno (espera exponencial binaria de CSMA/CD) y el reintento, hasta que las dos tramas llegan. Una tabla muestra, colisión por colisión, entre qué valores eligió cada equipo y qué eligió. Con un **switch** no hay choque, y el recorrido explica por qué. En una celda Wi-Fi se explica CSMA/CA, y si un router separa a los dos equipos, que no comparten el medio.
- **Animación sobre el lienzo.** Las dos señales viajan al hub, chocan, el jam sale por todos los puertos, cada equipo espera su turno y el hub repite cada trama. Tiene Pausar, Repetir y velocidad, y un clic en un paso del recorrido salta a ese momento. Cada prueba sortea esperas distintas.
- **Dos equipos Wi-Fi del mismo punto de acceso ahora se comunican.** Un ping o una conexión entre dos clientes del mismo punto de acceso fallaba, como si no se vieran. Ahora la trama entra por la radio del punto de acceso y vuelve a salir hacia el otro.
- **Modo presentación después de una consulta DNS o una conexión.** Al pasar a presentación (F) después de Consultar DNS o de Conectar, la franja quedaba vacía por un error interno. Ahora muestra el resumen de la última operación.

## 1.8.0 — 2026-10-13

- **Resolver nombres reales de internet, a pedido.** Hasta ahora el DNS simulado sólo conocía cuatro nombres de internet (google.com, wikipedia.org, dns.google y one.one.one.one). En la franja de Simulación hay un interruptor **«Resolver nombres reales (requiere internet)»**, apagado al abrir. Prendido, un nombre que la simulación no conoce (por ejemplo example.com) se consulta de verdad a Cloudflare por DNS sobre HTTPS, y el ping, Consultar DNS (A, CNAME, MX y NS) y Conectar lo usan. El recorrido dice cuál es la respuesta real y de dónde viene. El ping y la conexión siguen simulados, hacia la IP real: los navegadores no mandan ICMP.
- **Qué sale a la red.** Sólo el nombre que escribís, y sólo si prendiste el interruptor, la simulación no lo conocía y es un nombre público válido (no una IP, ni `.local`, `.lan`, `.home` u otros nombres de redes privadas). Hasta 10 consultas por minuto, de a una, con 5 segundos de tiempo máximo y sin credenciales ni datos de la página. Se apaga al recargar o al abrir otra red. La página tiene una política de seguridad que sólo la deja conectarse a `cloudflare-dns.com`, y lo que vuelve se valida antes de usarse (se descartan las IP privadas, lo que no tiene forma de nombre o dirección y lo que no corresponde al nombre pedido). Un nombre que existe pero no tiene registros del tipo pedido se distingue de uno que no existe.
- **Con un error, la consola vuelve a verse.** Cuando un ping, una consulta o una conexión fallaba, el resultado quedaba en dos columnas y la consola se escondía debajo de la tarjeta roja, fuera de la vista. Ahora la consola tiene su propia columna también con un error, igual que con un resultado correcto.
- **La franja de abajo es más alta.** Simulación, Captura, DHCP y las demás pestañas tienen más lugar (el 38 % de la ventana, entre 290 y 480 px, en vez de 260 px fijos). Si hace falta más lienzo, el botón «Colapsar» la deja en una línea.
- **Sin conexión, todo sigue igual.** Si no hay internet o el servicio no responde, la herramienta avisa y queda el DNS simulado de siempre.

## 1.7.0 — 2026-10-13

- **Fallas en vivo: cortar un cable o apagar un equipo con un clic.** En la paleta, debajo de «Conectar con un cable», hay una sección **Fallas en vivo** con **Cortar cable**, **Apagar equipo** y **Restaurar todo**. Con una herramienta activa, un clic en un cable (o en un equipo) lo cae y otro clic lo restaura; Esc o un clic en el fondo del lienzo sale. Las propiedades de un cable o equipo fallado en vivo lo avisan y traen un botón para restaurarlo. El cable cortado se ve rojo y punteado con ⚡ y el equipo apagado, atenuado con ⚡. Después se repite el ping, la consulta DNS, la conexión o el DORA para ver el efecto, con el diagnóstico de siempre («el cable… está marcado como caído»).
- **No cambian el diseño.** Una falla en vivo vale sólo para lo que se simula: no entra en Deshacer, ni en la sesión guardada, ni en lo que se exporta, y «Verificar diseño» sigue juzgando el diseño. Si algo ya está caído o apagado en el diseño, la herramienta avisa que ya lo está. Al abrir otra red se limpian. Cada falla y cada recuperación se anota en la consola con la hora, y la paleta dice qué está fallado ahora.

## 1.6.0 — 2026-10-13

- **Consultar DNS y Conectar también se ven viajar.** Cada consulta y cada conexión recorre el lienzo trama por trama, igual que el ping, con los mismos botones (pausar, repetir y velocidad) y con el salto al hacer clic en una trama. En DNS se ve la consulta recursiva y las tres consultas iterativas (raíz, TLD y autoritativo) con sus respuestas. En TCP cada fase tiene su color: apertura (SYN, SYN-ACK y ACK), datos (pedido y respuesta) y cierre (FIN), y un rechazo (RST, o un «no existe» de DNS) sale en rojo con una ✗ en el equipo que lo dio. Debajo de los botones, una leyenda dice qué significa cada color.
- **El DORA de DHCP se puede controlar.** La animación de la pestaña DHCP tiene ahora Pausar, Repetir y velocidad. Un clic en uno de los cuatro mensajes (Discover, Offer, Request, Ack) salta a ese mensaje, y el que se está mostrando queda resaltado en la lista.

## 1.5.1 — 2026-10-13

- **Iconos de equipos más modernos.** Cada equipo se dibuja ahora dentro de un recuadro redondeado con el color de su tipo y un glifo de trazo parejo. PC, servidor, firewall, internet, cámara, punto de acceso e IoT usan iconos de Tabler Icons (licencia MIT, detallada en `AVISOS.md`). El router, el switch y el hub mantienen sus símbolos clásicos de diagrama de redes, redibujados con el mismo estilo.

## 1.5.0 — 2026-10-13

- **El ping se ve viajar por la topología.** Al hacer un ping, un paquete recorre el lienzo trama por trama, pasando por los equipos intermedios: azul para el pedido (request) y verde para la respuesta (reply). Si el ping se corta, el paquete llega hasta donde pudo, queda en rojo y marca con una cruz el equipo donde paró.

- **Se puede pausar, repetir y cambiar la velocidad.** Debajo del recorrido hay botones para pausar o reanudar, repetir la animación y elegir la velocidad (×0.5, ×1, ×2, ×4). En «Cómo viaja el paquete», un clic en una trama salta a ese tramo de la animación, y la trama que se está mostrando queda resaltada.

## 1.4.0 — 2026-10-05

- **El router puede reenviar el DNS, como en una red hogareña.** En la configuración de un router hay una casilla «Reenviar consultas DNS a su servidor DNS». Con ella activada, las PC que usan la IP del router como DNS reciben la respuesta que el router consigue con su propio DNS, y el recorrido muestra el reenvío. Sin la casilla, el diagnóstico D29 sigue diciendo que la IP no es un servidor DNS, y su sugerencia menciona la opción.

## 1.3.0 — 2026-10-05

- **DNS inverso.** Un servidor puede tener una zona inversa (por ejemplo `1.168.192.in-addr.arpa`) con registros PTR, y Consultar DNS acepta una IP con tipo PTR: el simulador la convierte en su nombre `in-addr.arpa` y muestra el paso.
- **Una IP pública no inventa su nombre.** Si la IP no está en una zona inversa del lienzo, el diagnóstico dice que el simulador no tiene el árbol público de `in-addr.arpa` (D35). No dice que el nombre no existe.

## 1.2.5 — 2026-10-05

- **«Puerta de enlace» en todo el simulador.** Los textos que decían «gateway» (la ayuda de laboratorio, la lista de lo que se borra al exportar para el alumno y el panel de cálculo) ahora dicen «puerta de enlace».
- **La Ayuda aclara la escala.** Al lado de la distancia máxima del wireless se indica que la escala del dibujo es aproximada.

## 1.2.4 — 2026-10-05

- **Modos de radio con el mismo criterio en todo el simulador.** Donde antes decía «no se entienden», ahora dice «no combinan» y dice qué combinación falta: el diagnóstico del ping, el paso del recorrido y el aviso al importar usan el mismo texto.
- **Entrada de destino con un solo título.** Un destino que no es una IP ni un nombre válido se titula «La dirección de destino no es válida», igual que en el ping.
- **Falla de internet más precisa.** El diagnóstico de un servidor sin servicio en internet aclara que el «SYN» es el pedido de conexión.

## 1.2.3 — 2026-10-05

- **Mensajes de archivos más claros.** Si un equipo es de un tipo que no existe, el mensaje ahora incluye «servidor» en la lista de tipos válidos.
- **Enlaces inalámbricos con modos incompatibles.** El mensaje dice qué falta según el caso: dos clientes necesitan un punto de acceso; dos puntos de acceso se unen en bridge.

## 1.2.2 — 2026-10-04

- **El registro avisa cuando se truncó.** Conserva hasta 400 entradas; al copiarlo o exportarlo, una marca indica cuántas entradas anteriores se descartaron.
- La documentación aclara que el registro contiene eventos seleccionados y no es un historial completo.

## 1.2.1 — 2026-10-03

- **La consola tiene su propia columna.** Cuando el ping, la consulta DNS o la conexión salen bien, el panel de abajo muestra tres columnas: el recorrido, el resultado y la consola. Antes la consola quedaba debajo del resultado y, con una conexión TCP, no se veía. Si algo falla, la consola sigue plegada debajo del diagnóstico.

## 1.2.0 — 2026-10-03

- **Redirección de puertos (NAT de destino).** Un router o firewall puede publicar un servidor con IP privada. Lo que llega a la IP de su puerto con NAT por un protocolo y un puerto (por ejemplo TCP 80) se reenvía a un equipo de adentro, en el puerto que se elija. En el recorrido aparece el paso «Redirigir el puerto (NAT de destino)». En las tramas y en la captura se ve el puerto público afuera y el interno adentro, y la respuesta vuelve con el origen público del router. El ping a esa IP lo sigue respondiendo el router.
- **Pestaña NAT** en routers y firewalls: muestra qué puertos hacen NAT de origen y permite agregar y quitar redirecciones.
- **Falla nueva para laboratorios: «Sin redirección».** Quita una redirección. Desde afuera, el pedido lo recibe el router, que no da servicios: D31.
- **Ejemplo nuevo: Servidor publicado con redirección de puertos.** Es el de los dos sitios, pero con el servidor de la oficina en una IP privada.
- En un desafío, el archivo del alumno sale sin redirecciones, igual que sin el resto del direccionamiento.

## 1.1.0 — 2026-10-03

- **Internet une sitios.** Si la IP pública de destino es de un equipo del lienzo, la nube de Internet ya no responde ella: le lleva el paquete hasta el sitio de ese equipo. Cada sitio puede tener su propia nube, pero todas son la misma internet, y el paquete cruza de una a la otra. En el recorrido aparece el paso «Cruzar internet hacia …». En *Cómo viaja el paquete* y en la captura, el tramo de una nube a la otra figura «por internet». La animación pasa de una nube a la otra. La respuesta vuelve por el mismo camino, y el NAT la traduce al llegar.
- **Diagnóstico nuevo D34, «Internet no llega hasta ese equipo».** Aparece cuando la IP es de un equipo del lienzo pero su sitio no está conectado a ninguna nube, o está caído el cable o apagado el router entre la nube y el sitio. Falla el ping, y también cualquier conexión.
- **Ejemplo nuevo: Dos sitios por internet.** Una PC en su casa, detrás de un router con NAT, consulta un servidor web de la oficina por su IP pública.
- Las demás IP públicas las sigue respondiendo la nube (y al conectarse a una IP sin servicio, D33).

## 1.0.3 — 2026-10-03

- **Conectar ya no da éxito con un servidor al que el paquete no llega.** Antes, un servidor con IP pública detrás de otra nube de Internet «atendía» la conexión aunque estuviera desenchufado, porque la nube contesta el ping a cualquier IP pública. Ahora atiende sólo el equipo al que llegó el paquete, y un objetivo «conectar» de un laboratorio ya no puede dar «cumple» con el servidor desconectado.
- **Diagnóstico nuevo D33, «Nadie atiende en esa IP de internet».** Al conectarse a una IP pública donde no hay ningún servidor, el SYN se reintenta sin respuesta, ni siquiera un RST, y la conexión se abandona por tiempo agotado. Antes daba D31 (puerto cerrado), como si ahí hubiera un equipo. Si la IP es de un equipo de otro sitio del lienzo, el diagnóstico lo explica: la nube de Internet todavía no reenvía hacia otros sitios.
- **DNS:** un servidor DNS de otro sitio ya no contesta una consulta que terminó en la nube. Da D29 y explica por qué.
- **smtp.google.com** atiende SMTP (TCP 25), y los servidores de la jerarquía DNS (raíz, TLD y autoritativos) atienden en el 53.
- Con dos sitios que usan la misma IP privada, atiende el equipo de la propia red.

## 1.0.2 — 2026-10-03

- **Captura:** guarda los últimos 500 paquetes. La numeración sigue, y la pestaña avisa «se muestran los últimos 500». En una clase larga ya no se pone lenta.
- **Textos de ejemplo:** los de los campos terminan en «…», para que no se confundan con un valor cargado.
- **Títulos:** reparten mejor sus líneas.
- **Movimiento reducido:** con esa opción del sistema, la interfaz no anima transiciones.

## 1.0.1 — 2026-10-03

- Crédito de Open Tecnología, junto a la versión en la pestaña Ayuda, con un enlace a opentecnologia.ar.

## 1.0.0 — 2026-10-03

Primera versión numerada: todo lo que el simulador ya hace.

**Armar y configurar la red**
- PC, servidores, routers (estándar o tipo MikroTik), firewalls, switches de 8, 24 o 48 puertos, hubs, cámaras, IoT, puntos de acceso y una nube Internet. Se conectan por cobre, fibra o inalámbrico.
- Direccionamiento estático o por DHCP, rutas a mano, NAT de salida y reglas de filtrado por red, protocolo, puerto y puerto de entrada.
- Servidores con servicios TCP y UDP, y un DNS propio con su zona (A, CNAME, MX y NS).

**Ver cómo viaja el paquete**
- Ping paso a paso: la decisión con IP «AND» máscara, la puerta de enlace, ARP, las tablas de rutas y la vuelta.
- Capas OSI y TCP/IP en cada paso, y las tramas de cada tramo con su encapsulamiento.
- *Conectar* muestra el socket, el handshake de TCP, el pedido y la respuesta, y el cierre.
- *Consultar DNS* muestra la resolución recursiva e iterativa por la jerarquía, como `nslookup`.
- Captura por cable, al estilo Wireshark, con filtro y detalle por capas.
- Calidad del enlace (latencia, jitter y pérdida) y ping de varios paquetes con estadísticas.
- Dominios de colisión y de broadcast pintados sobre el lienzo.
- Diagnósticos D01 a D32, que explican cada falla en lenguaje de la materia.

**Para la clase**
- Cálculo de subred en binario y verificación de diseños VLSM.
- Animación de DHCP (DORA).
- Ejemplos de topologías (estrella, bus, malla, WAN, dos ISP con peering y tránsito).
- Laboratorios de diagnóstico con fallas y objetivos. En modo Docente, la pestaña *Laboratorio* los arma en pantalla, y *Exportar para el alumno* genera la versión que se reparte.
- Modo presentación, tema claro y oscuro, deshacer y rehacer, y autoguardado.

**Accesibilidad y celular**
- Se usa entero con el teclado: el foco no se pierde, las pestañas se recorren con flechas y el primer Tab lleva al lienzo.
- El tema arranca como el del sistema, con buen contraste en los dos.
- Diseño de celular en vertical y en horizontal, con la barra Agregar, Configurar y Ping siempre a la vista.
