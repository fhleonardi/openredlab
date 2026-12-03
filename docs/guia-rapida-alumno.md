# OpenRedLab — Guía rápida para el alumno

*Sistemas Operativos y Redes · Unidades 7 a 11: topologías, modelos de capas, direccionamiento IP, transporte y servicios de red*

> **Para arrancar**
>
> Abrí **https://fhleonardi.github.io/openredlab/** en cualquier navegador. También podés descargar el archivo `index.html` y abrirlo con doble clic: no hay que instalar nada, no necesita internet y funciona igual en tu notebook, en la máquina virtual del laboratorio o en el celular. En el celular, los paneles se abren desde abajo con los botones **Agregar**, **Configurar** y **Ping** (este último trae todas las pestañas de abajo, incluida la Ayuda); los modos, los ejemplos y el resto de la barra están en el menú **☰**.
>
> Esta guía se abre desde el simulador, en la pestaña **Ayuda** y en **Acerca de**.
>
> Si el profesor te pasó un archivo `.json`, arrastralo encima del lienzo o abrilo con **Importar**.

**En esta guía**

- [La pantalla](#la-pantalla)
- [Lo primero que tenés que saber hacer](#lo-primero-que-tenés-que-saber-hacer)
- [Tu trabajo: guardar, recuperar y compartir](#tu-trabajo-guardar-recuperar-y-compartir)
- [Cuando el ping falla — que es lo importante](#cuando-el-ping-falla--que-es-lo-importante)
- [La pestaña Cálculo de subred](#la-pestaña-cálculo-de-subred)
- [Cómo viaja el paquete](#cómo-viaja-el-paquete)
- [Guía de configuración](#guía-de-configuración)
- [Internet y NAT](#internet-y-nat)
- [Puertos y conexiones (TCP y UDP)](#puertos-y-conexiones-tcp-y-udp)
- [DNS: de un nombre a una IP](#dns-de-un-nombre-a-una-ip)
- [Captura: lo que pasa por un cable](#captura-lo-que-pasa-por-un-cable)
- [Hub, switch y router: los dominios](#hub-switch-y-router-los-dominios)
- [Velocidad de un enlace: la negocian los puertos](#velocidad-de-un-enlace-la-negocian-los-puertos)
- [Wi-Fi: router inalámbrico y punto de acceso](#wi-fi-router-inalámbrico-y-punto-de-acceso)
- [Fibra hasta el hogar (GPON)](#fibra-hasta-el-hogar-gpon)
- [Calidad del enlace (QoS)](#calidad-del-enlace-qos)
- [Fallas en vivo: ¿qué pasa si se cae?](#fallas-en-vivo-qué-pasa-si-se-cae)
- [Verificar tu trabajo](#verificar-tu-trabajo)
- [Qué entregar](#qué-entregar)

## La pantalla

![La pantalla del simulador con la red «Oficina con DNS propio»: la barra arriba, la paleta a la izquierda, el lienzo en el centro, las propiedades a la derecha y la franja de Simulación abajo](img/pantalla.png)

| Zona | Para qué sirve |
|---|---|
| **Barra de arriba** | Los cuatro modos (Topología, Subredes, Desafío, Docente), **Ejemplos…**, **Nueva red**, **Importar** y **Exportar**, **Tema claro** (arranca en oscuro y recuerda lo que elijas), **Presentación** y **Acerca de** (el botón ⓘ o el logo). |
| **Franja del ejercicio** | Bajo la barra, solo cuando hay un laboratorio o un desafío abierto: dice cuál es (ámbar el laboratorio, violeta el desafío VLSM), cuántos objetivos o sectores tiene y con qué botón se comprueba. |
| **Columna izquierda** | Los dispositivos que podés agregar y la herramienta de cable. Arrastrá un ítem al lienzo, o hacé clic en él y después donde lo querés poner. |
| **Lienzo (el centro)** | La red. Cada equipo muestra sus puertos como cuadraditos en el borde: los cables salen de ahí. Debajo de cada equipo ves su IP y su puerta de enlace (la línea «gw»); los routers muestran una IP por cada red que conectan. Arriba tiene **Deshacer** y **Rehacer**, el zoom (**−** y **+**), **Ajustar** (muestra toda la red), **Dominios** (también **Redes IP**), **Puertos** (el nombre de cada puerto), **Ordenar** (acomoda la red por niveles) y **Exportar imagen**. La rueda del mouse también hace zoom, y arrastrando el fondo se mueve la vista. |
| **Panel derecho** | La configuración del equipo seleccionado, en pestañas (las de cada equipo están en la tabla de abajo). En routers y switches también elegís el **modelo**. |
| **Franja de abajo** | Cinco pestañas: **Simulación** (ping, consulta DNS y conexiones), **Captura**, **DHCP**, **Cálculo de subred** y **Ayuda**. **Colapsar** la achica; con la tecla **F** (modo presentación) queda reducida a una línea para proyectar. |

Las pestañas del panel derecho dependen del equipo:

| Equipo | Pestañas |
|---|---|
| **PC, cámara, IoT, switch, OLT, punto de acceso e Internet** | **Configuración** (IP y máscara; puerta de enlace y DNS en los que las usan), **Interfaces** (habilitar cada puerto, ver a qué equipo y puerto está conectado, elegir su velocidad —tecnología, módulo o estándar Wi-Fi—, el modo de radio de las inalámbricas y, en un switch, las VLAN) y **Estado**. |
| **Servidor** | Las mismas, más **Servicios** (los puertos en los que escucha) y **DNS** (su zona y sus registros). |
| **Router, firewall y ONT** | Las mismas, más **Rutas**, **Filtrado** (las reglas), **NAT** (NAT de origen y redirecciones de puertos) y **DHCP**. |
| **Splitter** | Solo **Configuración**: no tiene direcciones. |

**Atajos:** **Ctrl+Z** deshace y **Ctrl+Y** rehace, **Supr** borra lo seleccionado, **Esc** cancela y **F** pasa al modo presentación. La tecla **?** muestra todos.

**Varios equipos a la vez:** Shift+clic suma o quita un equipo de la selección (o, con Shift, arrastrá un recuadro sobre el fondo; Ctrl+A elige todos). Arrastrando uno se mueven todos. **Ctrl+C** y **Ctrl+V** copian y pegan, **Ctrl+D** duplica (también con el botón **Duplicar** del panel). Las copias salen con el nombre siguiente y **sin dirección IP**: cargales una nueva, que no se repita.

## Lo primero que tenés que saber hacer

1. **Conectar dos equipos:** hacé clic en un puerto libre del primer equipo (eso arranca el cable) y después en un puerto libre del segundo. Si el puerto se atenúa, ese cable no va ahí. Para salir sin conectar, tocá un equipo o apretá Esc. El botón *Conectar con un cable* de la columna izquierda también arranca el modo, y ahí elegís el tipo de cable.
2. **Configurar un equipo:** hacé clic sobre él y completá IP, máscara y puerta de enlace en el panel derecho.
3. **Probar:** en la pestaña **Simulación**, elegí el origen, escribí la IP de destino y apretá **Ping**.

En **Ejemplos…** (barra de arriba) hay redes armadas para mirar y romper: desde una red básica hasta dos sitios conectados por internet. Cada una trae su **enunciado** (la situación, qué hacer y cómo comprobarlo), igual que los laboratorios y los desafíos: se lee en el panel derecho cuando no hay nada elegido. Con un equipo elegido, **← Ver el enunciado** lo trae de vuelta; en el celular está en **Configurar**.

Para empezar de cero, **Nueva red** deja el lienzo vacío. Antes pregunta, y **Deshacer** trae la red que había.

## Tu trabajo: guardar, recuperar y compartir

- **Se guarda solo, en este navegador**, cada medio minuto y al cerrar la página. No viaja a ningún servidor.
- **Al volver a abrir**, el lienzo aparece vacío y ofrece **Recuperar el trabajo anterior** o **Descartar**. No se carga solo, porque en una computadora compartida el siguiente no tiene por qué verlo. Se recupera la última red que tenía equipos. **Recuperalo antes de agregar equipos o abrir otra red:** si no, el ofrecimiento desaparece y lo nuevo reemplaza lo guardado.
- **Para conservarlo o entregarlo, exportalo.** **Exportar** baja un archivo `.json`; con **Importar**, o arrastrándolo al lienzo, se vuelve a abrir en cualquier computadora. Borrar los datos del navegador o usar una ventana privada hace que se pierda lo guardado.
- **Cambiar de red se puede deshacer:** después de abrir un ejemplo, importar un archivo o usar **Nueva red**, **Deshacer** trae la que había.
- **Compartir un ejemplo:** al elegirlo, la dirección de la página termina en `#ejemplo=` y su nombre; quien abra ese enlace ve el mismo ejemplo.

## Cuando el ping falla — que es lo importante

El simulador no te dice solo que falló. A la izquierda tenés el **recorrido paso a paso**: cada cosa que el sistema operativo verifica antes de mandar el paquete, y cuál de esos pasos se rompió, con la cuenta que dio mal. A la derecha aparece el **diagnóstico**: un título (al lado, un código chico como D09, que podés buscar en la tabla de abajo), una explicación, una sugerencia y el botón *Ir a configurar*, que te lleva al equipo. *Ver los pasos* muestra el detalle completo.

![Un ping que falla: a la izquierda el recorrido se detiene en el paso 6; en el centro el diagnóstico D09, «La puerta de enlace está fuera de tu red», con su sugerencia; a la derecha la consola](img/diagnostico.png)

Cada paso lleva su **capa** (por ejemplo «Capa 2 · Enlace»): pasá el mouse por encima para ver el nombre en el modelo TCP/IP y qué viaja en esa capa (bits, trama, paquete).

### Los diagnósticos más comunes

| Código | Qué pasó | Por dónde empezar |
|---|---|---|
| **D01** | El equipo está apagado o su interfaz está deshabilitada | Panel derecho, pestaña Interfaces |
| **D02** | No hay conexión física | Mirá el cable en el lienzo: rojo y cortado es caído |
| **D03** | El cable no corresponde a los puertos | Mirá el tipo de cada puerto (cobre, fibra o inalámbrico) y el del cable |
| **D04** | El equipo no tiene dirección IP | Panel derecho, pestaña Configuración |
| **D05** | La máscara no es válida | Panel derecho, pestaña Configuración: el campo de máscara |
| **D06** | Esa IP no se puede asignar a un equipo | Pestaña Cálculo de subred: el rango asignable |
| **D07** | Dos equipos tienen la misma IP | Comparalas en el lienzo |
| **D08** | Falta la puerta de enlace | Panel derecho, puerta de enlace |
| **D09** | La puerta de enlace está fuera de tu red | Pestaña Cálculo de subred: fijate en el «AND» |
| **D10** | La puerta de enlace no responde | Que esa IP sea la del router en tu red, y que el router esté conectado |
| **D11** | El router no sabe cómo llegar al destino | Pestaña Rutas del router |
| **D12** | La respuesta no puede volver | Rutas del router del **otro** lado |
| **D13** | El equipo de destino está apagado | Encendelo o habilitá su puerto |
| **D14** | Equipos de la misma red con máscaras distintas | Compará los prefijos: cada uno calcula una red diferente |
| **D15** | Están en el mismo switch, pero en subredes distintas | Ni un switch ni un punto de acceso enrutan: hace falta un router |
| **D16** | No se obtuvo una IP por DHCP | Pestaña DHCP del router de esa red: que esté habilitado y con direcciones libres |
| **D17** | El equipo está fuera del alcance inalámbrico | Acercalo a su punto de acceso |
| **D18** | Los modos de radio no son compatibles | Un cliente se asocia a un punto de acceso, no a otro cliente |
| **D19** | El equipo inalámbrico no está conectado a un punto de acceso | Que el AP esté encendido y con su radio en modo ap |
| **D20** | Nadie tiene esa IP en tu red | Que la IP de destino esté bien escrita y el equipo exista |
| **D21** | El destino es la dirección de broadcast | Hacé ping a la IP de un equipo concreto de esa red |
| **D22** | La ruta apunta a un router que no está al alcance | Pestaña Rutas del router: el siguiente salto de esa ruta |
| **D23** | El paquete quedó dando vueltas entre routers | La ruta hacia ese destino en cada router del recorrido |
| **D24** | El equipo no tiene servidor DNS | Panel derecho, Configuración: el campo DNS |
| **D25** | El nombre no existe, o la simulación no lo conoce | Cómo está escrito, y si el servidor DNS que preguntás conoce esa zona. Un nombre de internet se puede consultar en el DNS real |
| **D26** | El servidor DNS no responde | Que la PC llegue a la IP de su servidor DNS (es un ping como cualquier otro) |
| **D27** | Una regla de filtrado bloqueó el paquete | Pestaña Filtrado del router o firewall: el orden de las reglas |
| **D28** | Falta NAT: la respuesta no puede volver de internet | Casilla NAT del puerto del router que va a internet |
| **D29** | Esa IP no es un servidor DNS | El DNS de la PC tiene que ser un servidor con DNS, un público como 8.8.8.8, o un router con «Reenviar consultas DNS» |
| **D30** | El servidor DNS no llega a internet | La salida a internet del servidor: puerta de enlace, rutas y NAT |
| **D31** | Puerto cerrado: la red llega, pero nadie atiende ese servicio | Pestaña Servicios del servidor, y el puerto y protocolo elegidos |
| **D32** | Se perdieron todos los paquetes | La pérdida (%) de los cables del recorrido |
| **D33** | Nadie atiende en esa IP de internet | Que la IP de destino exista |
| **D34** | Internet no llega hasta ese equipo | La conexión del otro sitio con su nube: el cable, el router de borde y su IP en la red de la nube |
| **D35** | El simulador no tiene el árbol público de in-addr.arpa | La zona inversa del servidor: que la IP tenga su PTR en una zona que el lienzo tenga cargada |
| **D36** | Esos puertos no se conectan así en una red GPON | La fibra va de la OLT a la entrada (in) del splitter, y de sus salidas a una ONT u otro splitter |
| **D37** | La señal óptica no alcanza | La longitud de cada cable de fibra y cuántas salidas tienen los splitters del camino |
| **D38** | Están en la misma red, pero en VLAN distintas | La VLAN de cada puerto en la pestaña Interfaces del switch: tienen que ser la misma, o hace falta un router |
| **D39** | Esa VLAN no pasa por el troncal | Las VLAN permitidas del puerto troncal que nombra el diagnóstico, o si un puerto de acceso está unido a un troncal |
| **D40** | Los extremos del cable no coinciden en la VLAN sin etiqueta | La VLAN nativa de las dos puntas del troncal: tiene que ser la misma |
| **D41** | La puerta de enlace no está en la VLAN del equipo | La VLAN del puerto del equipo, y que el router tenga una subinterfaz para esa VLAN |

## La pestaña Cálculo de subred

Es la que más te conviene tener abierta mientras configurás. Seleccioná un equipo y vas a ver su dirección en binario, la **clase** de la IP (A, B o C, si es privada o pública, y qué máscara le daba el sistema de clases frente al prefijo CIDR que usás de verdad), con los bits de red en un color y los de host en otro, y la línea donde corta la máscara. Cambiás el prefijo y la línea se mueve: eso es exactamente lo que hace la máscara. Con el deslizador **Probar prefijo** podés ver qué pasaría con otra máscara (la dirección de red, el broadcast, la cantidad de hosts y si la puerta de enlace queda adentro) sin cambiar el equipo; **Volver** regresa al suyo.

![La pestaña Cálculo de subred de PC-1: la IP y la máscara en binario, la dirección de red, el broadcast y el rango de hosts, y la comprobación de la puerta de enlace](img/calculo-subred.png)

A la derecha está **«¿Tu puerta de enlace está en tu red?»**: muestra el «AND» de tu IP y el «AND» de tu puerta de enlace, uno debajo del otro. Si los dos resultados no son iguales, tu equipo no puede hablar con su propia puerta de enlace, y ahí está el problema. Ese cálculo es el mismo que hacés a mano en el TP.

## Cómo viaja el paquete

Después de un ping, el botón **Cómo viaja el paquete** cambia los pasos por las **tramas**: lo que viaja por el cable entre dos equipos que entienden IP (PC, routers, firewalls). Una línea por tramo, de ida y de vuelta. Fijate en tres cosas:

![«Cómo viaja el paquete» después de un ping: una línea por trama, con lo que cambia en cada router marcado](img/como-viaja.png)

- **En cada router cambia la trama:** la MAC de origen y la de destino son las de ese tramo.
- **El paquete IP no cambia:** la IP de origen y la de destino son las mismas de punta a punta (salvo en un router con NAT: lo ves en la sección siguiente).
- **El TTL baja uno por router.** Sale con 64; si llega a 0, el paquete se descarta (D23).

Los switches y puntos de acceso aparecen como «pasa por… sin cambiar la trama»: trabajan con la MAC y no la modifican. **Ver los encabezados** muestra cada trama con lo que lleva adentro: la trama (MAC), el paquete IP (IP y TTL) y el mensaje ICMP del ping, con lo que cambió resaltado. Al pasar el mouse por una línea se resalta su cable en el lienzo.

### El paquete en movimiento

Cuando hacés un ping, una consulta DNS o una conexión, un punto recorre la topología siguiendo esas mismas tramas: **azul** es el pedido y **verde** es la respuesta que vuelve. Pasa por los switches y los routers del camino, igual que en la lista. Mientras se mueve lleva una etiqueta con el mensaje (por ejemplo *echo request* o *SYN*) y sobre el lienzo aparece la leyenda con los colores de esa operación, que también está debajo de los botones. Donde la prueba falla se abre un destello rojo.

- **DNS:** ves el pedido a tu servidor DNS y, si el nombre es de internet, las consultas del servidor a la raíz, al servidor del TLD y al autoritativo, cada una con su respuesta.
- **Conectar (TCP):** la **apertura** (SYN, SYN-ACK y ACK) va en **violeta**; después los datos (pedido azul, respuesta verde); y el **cierre** (FIN) va en **naranja**. UDP solo tiene pedido y respuesta.
- **Rechazo:** un RST (puerto cerrado) o una respuesta «no existe» de DNS salen en **rojo**, y la ✗ queda en el equipo que dijo que no.

Debajo del recorrido tenés los controles:

- **Pausar / Reanudar** detiene el punto donde está, para mirar con calma.
- **Repetir** lo vuelve a largar desde el principio.
- **×0.5, ×1, ×2, ×4** cambia la velocidad.

En la pestaña **DHCP**, el DORA (Discover, Offer, Request, Ack) se anima mensaje por mensaje con los mismos botones; hacé clic en uno de los cuatro mensajes de la lista para verlo de nuevo, y el que se está mostrando queda resaltado.

En *Cómo viaja el paquete*, hacé clic en una línea (o Enter con el teclado) y el punto salta a ese tramo; la línea que se está mostrando queda resaltada.

Si la operación **no llega**, el punto avanza hasta donde pudo, se pone **rojo** y marca con una ✗ el último equipo que alcanzó: ahí está el problema. Si preferís no ver movimiento, desmarcá **Animar** en la franja de abajo: se muestra el último punto, sin botones de animación, y queda recordado.

## Guía de configuración

Al agregar un equipo, el panel de la derecha muestra **Guía de configuración**: los pasos que le faltan según su tipo. El que está marcado con una flecha explica para qué sirve; al apretar un paso se abre su campo. Cada uno se marca solo cuando está hecho. La guía no elige las direcciones por vos y no dice si la red funciona: eso lo comprobás con un ping. Se puede ocultar y volver a mostrar. No aparece en laboratorios, desafíos ni en modo Docente.

![La guía de configuración de un router recién agregado: el paso marcado con una flecha explica para qué sirve](img/guia-configuracion.png)

## Internet y NAT

La nube **Internet** representa todas las direcciones públicas. Una IP privada (10.x, 172.16–31.x, 192.168.x) no viaja por internet: para salir y para que te encuentren desde afuera hace falta NAT.

**Salir a internet: NAT de origen.** El router que da a internet cambia la IP privada de origen por la IP pública de su puerto (paso *Traducir la dirección de origen (NAT)*) y, cuando vuelve la respuesta, la traduce al revés. En las tramas se ve: la línea del router a Internet dice «cambia: … IP». El NAT se activa con la casilla **NAT** del puerto que va a internet (pestaña Interfaces del router); un firewall nuevo ya lo trae en wan. Sin NAT, el pedido llega pero la respuesta no puede volver: **D28**.

**Entre dos sitios, el paquete cruza internet.** Si la IP pública de destino es de un equipo de otro sitio del lienzo, la nube no responde ella: le lleva el paquete a la nube de ese sitio, porque todas son la misma internet (paso *Cruzar internet hacia …*). En las tramas, ese tramo dice «por internet». En la realidad son muchos saltos entre routers de los proveedores, cada uno con su trama, que el simulador no dibuja. Si internet no puede llegar hasta ese equipo (su sitio no tiene nube, o está caído el cable o apagado el router del borde), el diagnóstico es **D34**. El ejemplo **Dos sitios por internet** lo tiene armado.

**Las demás IP públicas las contesta la nube.** Un ping a cualquier IP pública que no sea de un equipo del lienzo responde, como si ahí hubiera alguien. Pero si te conectás a un servicio en una IP donde no hay ningún servidor, nadie contesta, ni siquiera con un «no»: **D33**.

**Publicar un servidor: redirección de puertos (NAT de destino).** Un servidor con IP privada no se puede alcanzar desde afuera por su IP. Para publicarlo, en la pestaña **NAT** del router agregás una redirección: lo que llegue a la IP pública del router por, por ejemplo, TCP 80, va a la IP y el puerto del servidor. Desde afuera te conectás a la IP del router (paso *Redirigir el puerto (NAT de destino)*). En las tramas, afuera se ve el puerto público y adentro el del servidor, y la respuesta vuelve con el origen del router. Sin la redirección, el pedido lo recibe el router, que no da servicios: **D31**. El ejemplo **Servidor publicado con redirección de puertos** lo tiene armado.

### Qué direcciones sirven para internet

Estos son los **principales** rangos que **no** sirven para internet:

| Rango | Para qué está reservado |
|---|---|
| 0.0.0.0/8 | «Esta red» |
| 10.0.0.0/8 | Privada |
| 100.64.0.0/10 (100.64.x.x a 100.127.x.x) | Compartida: la usa el proveedor para su NAT (CGNAT) |
| 127.0.0.0/8 | Loopback: el propio equipo |
| 169.254.0.0/16 | Autoasignada (APIPA) |
| 172.16.0.0/12 (172.16.x.x a 172.31.x.x) | Privada |
| 192.0.0.0/24 | Asignaciones especiales de la IETF |
| 192.0.2.0/24, 198.51.100.0/24 y 203.0.113.0/24 | Documentación y ejemplos |
| 192.168.0.0/16 | Privada |
| 198.18.0.0/15 | Pruebas de rendimiento |
| 224.0.0.0/4 (224 a 239) | Multicast |
| 240.0.0.0/4 (240 a 255) | Reservada; incluye el broadcast 255.255.255.255 |

Además, en cada subred la **dirección de red** y la de **broadcast** no se asignan a ningún equipo.

**En el simulador**, las de documentación, 192.0.0.0/24 y 198.18.0.0/15 funcionan como públicas: varios ejemplos usan 203.0.113.x. En una red real no se usan en internet. En la pestaña **Cálculo de subred** ves de qué tipo es la **primera IP** del equipo elegido (en un router, la de su primer puerto configurado).

### Cambiar las direcciones de un enlace

Si cambiás la red del enlace entre un router y su vecino, cambiá también, en los dos routers, las **rutas** cuyo siguiente salto sea una de las direcciones que cambiaste: una ruta estática no se corrige sola. Por ejemplo, en **Dos sitios por internet**, para pasar el enlace de la casa de 200.45.7.x a 200.45.8.x son tres cambios:

| Dónde | Antes | Después |
|---|---|---|
| **Internet (casa)**, puerto eth0 | 200.45.7.1 | 200.45.8.1 |
| **R-Casa**, puerto g0/1 | 200.45.7.2 | 200.45.8.2 |
| **R-Casa**, pestaña **Rutas**: siguiente salto de 0.0.0.0/0 | 200.45.7.1 | 200.45.8.1 |

Si falta el último, el ping de **PC-Casa** a **8.8.8.8** da **D22**. Ese enlace es **/30**: en 200.45.8.0/30 solo se pueden asignar la .1 y la .2.

## Puertos y conexiones (TCP y UDP)

Un **servicio** es un programa que escucha en un **puerto** de un servidor (pestaña **Servicios**: HTTP 80, HTTPS 443, SSH 22, FTP 21, SMTP 25 o uno propio). En **Simulación → Conectar** elegís el destino y el servicio y ves:

- el **socket**: tu IP y un puerto efímero (49152 o más) ↔ la IP y el puerto del servidor;
- en **TCP**, el **handshake de tres pasos** (SYN → SYN-ACK → ACK), el pedido y la respuesta, y el cierre (FIN), con los números de secuencia (`seq`) y de confirmación (`ack`);
- en **UDP**, solo los datagramas: no hay conexión ni confirmación.

Si la red llega pero nadie atiende ese puerto, el resultado es **D31**: en TCP el servidor responde RST («acá no hay nadie»). Fijate en la diferencia con **D33**: ahí no contesta nadie y el SYN se reintenta hasta que se abandona.

Las reglas de **Filtrado** de un router o firewall pueden mirar el protocolo, el puerto y por dónde entra el paquete; lo que no coincide con ninguna lo decide la **política por defecto**. Si una regla te frena, el diagnóstico es **D27** y dice cuál.

## DNS: de un nombre a una IP

Cuando hacés ping a un nombre, primero se averigua su IP, y eso se ve en el recorrido (pasos de **Capa 7 · Aplicación**):

1. **Consulta recursiva:** tu PC le pregunta a su servidor DNS (el de Configuración) y le pide la respuesta final.
2. Si el nombre es de la **zona** de ese servidor (por ejemplo `oficina.local`), responde él, con autoridad.
3. Si no, el servidor hace **consultas iterativas**: le pregunta a la **raíz**, que lo deriva al servidor del **TLD** (.com), que lo deriva al **autoritativo** del dominio (google.com), que le da la IP.
4. El servidor guarda la respuesta en su **caché** por el TTL del registro: la segunda vez contesta sin preguntarle a nadie.

Para preguntar sin hacer ping, en **Simulación** elegí **Consultar DNS**: escribís el nombre y el tipo de registro y ves la respuesta como en `nslookup` (qué servidor respondió, si es autoritativa, si vino de la caché). **Vaciar caché** sirve para volver a ver la consulta a la raíz.

Un servidor se agrega desde la paleta (**Servidor**); en su pestaña **DNS** se cargan la zona y los registros: **A** (nombre → IP), **CNAME** (un nombre que es alias de otro), **MX** (el servidor de correo de un dominio) y **NS** (el servidor DNS de un dominio). El ejemplo **Oficina con DNS propio** trae todo armado. Los problemas de DNS tienen sus propios diagnósticos (D24 a D26, D29 y D30): están en la tabla de arriba.

### Nombres reales de internet (a pedido)

La simulación solo conoce unos pocos nombres de internet (google.com, wikipedia.org, dns.google y one.one.one.one). Si querés probar con otros, por ejemplo `example.com`, prendé **«Resolver nombres reales (requiere internet)»** en la franja de Simulación, o apretá **«Consultar en el DNS real»** en el diagnóstico. Ese nombre se consulta de verdad a **Cloudflare** (por DNS sobre HTTPS) y el ping, la consulta DNS y Conectar usan la IP real; el recorrido te dice qué respuesta es real.

Tené en cuenta:

- **Sale a internet el nombre que escribís**, y nada más. Por eso viene apagado y se apaga solo al recargar o al abrir otra red.
- No se consultan IP ni nombres de redes privadas (`.local`, `.lan`, `.home`…): esos los resuelve tu propio servidor DNS. **Ojo:** un nombre interno con un dominio real (por ejemplo `intranet.miempresa.com`) sí se enviaría. Si estás modelando una red verdadera, apagá el interruptor o usá nombres inventados.
- El ping y la conexión **siguen siendo simulados**: llegan a la IP real, pero no hay un servidor de verdad del otro lado. Que el ping responda no prueba que ahí haya un servicio.
- Sin conexión, el simulador avisa y sigue con el DNS simulado.

## Captura: lo que pasa por un cable

En la pestaña **Captura** elegís un cable (o todos), apretás **Iniciar captura** y después hacés pings, consultas DNS o conexiones en Simulación. Cada paquete que pase por ese cable aparece numerado, como en Wireshark: origen, destino, protocolo e información (por ejemplo `49612 → 80 [SYN] Seq=1000`). Al tocar uno, ves sus capas: la trama (MAC), el paquete IP (IP y TTL), el segmento TCP o el datagrama UDP (puertos, indicadores) y los datos de la aplicación.

El **filtro** acepta palabras como `icmp`, `tcp`, `udp`, `dns` o `http`, y expresiones como `ip.addr==10.45.7.66`, `ip.src==…`, `ip.dst==…`, `tcp.port==80` o `vlan==10` (sola, `vlan` deja las tramas con etiqueta 802.1Q), separadas por espacios (se tienen que cumplir todas). Una trama etiquetada muestra `[VLAN 10]` en Info y la línea *802.1Q* entre la trama y el paquete IP; con un cable elegido, la etiqueta se ve solo si ese cable la lleva. La captura guarda los últimos 500 paquetes y no muestra ARP ni DHCP.

## Hub, switch y router: los dominios

Un **hub** (en la Configuración del switch, modelo *Hub de 8 puertos*) repite cada trama por todos sus puertos: la reciben todos y solo el destino la acepta. Un **switch** la manda solo por el puerto del destino, gracias a su tabla MAC. Un **router** no deja pasar los broadcast de una red a otra.

Abajo a la izquierda del lienzo está siempre la cuenta de dominios (un clic en un número los pinta; con **Dominios** se pliega). La cuenta es la de la red dibujada: un cable caído no la cambia. Apagar un router con bridge sí, porque sus puertos dejan de conmutar entre ellos. El selector **Dominios** de la barra del lienzo pinta y cuenta los **dominios de colisión** (los equipos que comparten el medio: todo lo que cuelga de un hub, o una celda inalámbrica; cada puerto de switch es uno) y los **dominios de broadcast** (hasta dónde llega un broadcast: los corta el router).

Su tercera opción, **Redes IP**, pinta cada segmento con el color de su red y abre una leyenda con cada red (dirección y prefijo) y sus equipos. La leyenda avisa tres errores típicos:

- **otra red en el mismo segmento**: una interfaz quedó en una red distinta a la del resto del segmento. Casi siempre es una máscara o una IP mal cargada.
- **la misma red en dos segmentos**: un router tiene dos interfaces en la misma red, y no sabe por cuál entregar.
- **APIPA**: el equipo pidió IP por DHCP, nadie le respondió y se puso una 169.254.x.x.

Pasá el mouse por una fila de la leyenda para resaltar sus cables. El triángulo de arriba la pliega.

### Los puertos con nombre

El selector **Puertos**, en **nombre**, escribe junto a cada puerto su nombre (por ejemplo «fa0/2»). Sirve para leer la tabla MAC de un switch o la tabla de ruteo de un router con el dibujo al lado. Para saber a qué lleva un puerto, pasá el mouse por encima (o llegá con **Tab**): el cartel dice si está libre, ocupado o cortado y a qué equipo y puerto va. En el celular, donde no se puede pasar por encima, lo mismo está en la pestaña **Interfaces** del equipo.

### La ficha de un equipo

Dejá el puntero quieto sobre un equipo (o llegá con **Tab**) y a su costado aparece la **ficha**: nombre y tipo, si está encendido, la dirección de cada interfaz (con la marca **DHCP** si la pide así), la puerta de enlace y el DNS, y el frente del equipo, con una boca por puerto dibujada según lo que es: RJ45 (cobre), ranura de módulo (fibra), conector verde (PON) o antena (Wi-Fi). La luz verde dice que hay enlace (las dos puntas encendidas y habilitadas) y la roja, que el cable está cortado, que además se ve tachado, o que falta señal óptica; debajo de cada boca figura a qué equipo lleva, o si está libre, deshabilitada o cortada. En una PC o un servidor, un «—» en la puerta de enlace o el DNS quiere decir que no están cargados. Con muchos puertos (un switch de 48) muestra los que tienen cable o dirección y cuenta el resto. Con **Redes IP** elegido, cada boca lleva además el color de su red.

Podés llevar el puntero hasta la ficha: queda abierta. Un clic en una boca libre empieza un cable (y en la ficha del otro equipo, otro clic lo termina); en una ocupada, abre las propiedades de ese cable. Mientras armás un cable, las bocas que no sirven se ven atenuadas.

La ficha no avisa errores: muestra lo cargado, para que lo leas. **Esc** o un clic fuera de ella la cierran, y vuelve cuando salís del equipo y entrás otra vez. Si no entra al lado del equipo (una ventana chica), queda el cartel corto: probá **Ajustar** o alejar el zoom. En el celular no hay ficha.

### Transmitir a la vez: ¿qué pasa si dos hablan juntos?

En la franja de Simulación elegí **Transmitir a la vez**, un **Equipo A** y un **Equipo B**, y apretá **Transmitir**. Los dos mandan una trama en el mismo instante. Probalo primero con el ejemplo *Bus (medio compartido con un hub)* y después con *Topología en estrella*.

- **Con un hub** (medio compartido, *half dúplex*) las señales **chocan**. Cada equipo lo detecta porque recibe mientras transmite, manda la **señal de atasco** (jam) y **espera un número al azar de ranuras** antes de reintentar: entre 0 y 1 después de la primera colisión, entre 0 y 3 después de la segunda, entre 0 y 7 después de la tercera, y así (*espera exponencial binaria*). Si los dos eligen lo mismo, chocan otra vez. A los 16 intentos la trama se descarta. Es **CSMA/CD**.
- **Con un switch** no hay colisión: cada puerto es un dominio de colisión propio y en *full dúplex* se envía y se recibe a la vez.
- **En Wi-Fi** no se puede detectar la colisión mientras se transmite, así que se la evita (**CSMA/CA**): el simulador lo explica, sin animarlo.

Fijate en la tabla de esperas: repetí la prueba varias veces y anotá cuántas colisiones hubo. ¿Por qué cada vez es menos probable que vuelvan a chocar? En la animación, las dos tramas salen exactamente al mismo tiempo (el peor caso); en la red real basta con que empiecen antes de enterarse una de la otra.

### El bridge del router: un switch adentro del router

Un router como el MikroTik viene de fábrica con casi todos sus puertos en un **bridge**: ether2 a ether5 y el Wi-Fi conmutan entre sí como un switch y comparten una sola IP (192.168.88.1/24), mientras ether1 va a internet. Abrí el ejemplo *MikroTik de fábrica*:

- Un ping de PC-1 a PC-2 no pasa por el enrutamiento: están en la misma red y el bridge reenvía la trama como un switch, sin bajar el TTL.
- Un ping de PC-1 al servidor sí pasa por el router: el servidor está en ether6, un puerto ruteado con otra red, y el TTL baja.

En la pestaña **Interfaces** del router se marca qué puertos van **en el bridge** y se carga su IP. En el lienzo, los puertos del bridge tienen borde verde, y en la pestaña Estado se ve la tabla MAC del bridge. Un puerto del bridge no lleva IP propia: la IP va en el bridge.

### VLAN: varias redes en un mismo switch

Una **VLAN** parte un switch en redes de capa 2 que no se ven entre sí, aunque estén enchufadas al mismo aparato. Abrí el ejemplo *Oficina con VLAN*: Administración, Ventas y Gestión comparten dos switches, pero cada una es su propia red.

- Un puerto de **acceso** pertenece a una sola VLAN y manda y recibe las tramas sin etiqueta. En el lienzo, el borde del puerto y el cable llevan el color de su VLAN.
- Un puerto **troncal** (*trunk*) lleva varias VLAN por un solo cable, y a cada trama le pone una **etiqueta 802.1Q** con el número de VLAN. La VLAN **nativa** es la única que va sin etiqueta. Se dibuja con doble línea, y una fila de puntitos bajo el puerto dice cuáles de las VLAN que usa la red pasan por ahí (la 1 no se marca; si son más de tres, se ven dos y una cruz).
- Dos equipos en VLAN distintas no se ven aunque tengan IP de la misma red: el diagnóstico es D38. Para pasar de una VLAN a otra hace falta un **router**: el de la oficina tiene una **subinterfaz** por VLAN (`g0/0.10`, `g0/0.20`) en un solo cable, y esa IP es la puerta de enlace de cada VLAN.
- Un ping de PC-Admin-1 a PC-Ventas-1 pasa por el router: entra con la etiqueta de la VLAN 10, sale con la de la 20 y el TTL baja. Lo ves en **Cómo viaja el paquete**.

En la pestaña **Interfaces** de un switch elegís, por puerto, si es de acceso (con su VLAN) o troncal (con las VLAN permitidas, por ejemplo `10,20,30-35`, y la nativa), y podés ponerles nombre a las VLAN. En la del router agregás las subinterfaces. Un valor fuera de rango (las VLAN van de 1 a 4094) se marca en el campo y no se aplica. Con **Dominios** en *de broadcast* hay un dominio por VLAN, y **Redes IP** dice a qué VLAN pertenece cada red.

### Dos cables entre los mismos switches: un bucle de capa 2

Abrí el ejemplo *Dos cables entre switches (bucle)*. Los dos cables que unen los switches aparecen marcados como **bucle**, y en la pestaña Estado de cada switch está el aviso.

- **En una red real**, sin STP, un broadcast sale por un cable, vuelve por el otro y vuelve a salir, sin parar: es una **tormenta de broadcast**, y la red se cae. Pasa lo mismo con tres o más switches unidos en anillo.
- **En el simulador** no hay tormenta: con dos cables usa uno y deja el otro de **respaldo**. Cortá el que está usando (**Fallas en vivo**) y repetí el ping: pasa por el otro.
- **No se suman**: dos cables de 100 Mbps no dan 200. Para eso haría falta agregación de enlaces (EtherChannel/LACP), que el simulador no modela, igual que STP.

## Velocidad de un enlace: la negocian los puertos

Cada puerto anuncia hasta dónde llega, y el cable anda a **la menor velocidad de sus dos puntas**. En Ethernet se llama *autonegociación*. Un puerto de PC o de router llega a 1 Gbps, uno de switch (`fa`) a 100 Mbps: por eso una PC con placa gigabit conectada a un switch de 100 anda a 100 Mbps.

Abrí el ejemplo *Velocidad del enlace* y elegí cada cable: el panel dice a cuánto anda y **qué punta lo limita**. Dos PC unidas directo andan a 1 Gbps.

- **Cobre: tecnología y velocidad.** En la pestaña **Interfaces**, **Tecnología** dice qué placa tiene el puerto: *Fast Ethernet* (100 Mbps), *Gigabit*, *2,5 Gigabit*, *5 Gigabit* o *10 Gigabit*; «De fábrica» es la que trae el equipo. **Velocidad** pone un tope menor (*Hasta 100 Mbps*, *Hasta 1 Gbps*…) sin cambiar la placa. Elegir no corta el enlace: lo hace más lento, y se puede deshacer. Cambiar la tecnología de un puerto `fa` de un switch a *Gigabit* no le cambia el nombre.
- **Fibra: módulo.** Un puerto de fibra tiene **Módulo**: *SFP* de 1 Gbps o *SFP+* de 10 Gbps. En la realidad la fibra no negocia: la velocidad la fija el módulo de cada punta, y el simulador toma la menor. Para una fibra de 10 Gbps hacen falta dos módulos SFP+.
- **Wi-Fi: estándar.** Un puerto inalámbrico tiene **Estándar Wi-Fi** (802.11b, g, n, ac o ax), y el cable anda al menor de los dos. Los valores son los teóricos de una antena 2×2 y, **dentro del alcance, la distancia no los cambia** (fuera de alcance, el panel lo avisa y no hay comunicación).
- **Un hub repite bits.** No puede pasar de una velocidad a otra, así que todos los cables de un hub andan a la velocidad del puerto **más lento** de ese dominio de colisión (y nunca más de 100 Mbps). Un switch o un router cortan el efecto. Poné «Hasta 10 Mbps» en una PC del hub del ejemplo y mirá los otros cables; después volvela a *Automática*.
- **Cortado o apagado.** Un cable cortado, o con una punta apagada o deshabilitada, dice *sin enlace*.
- **Tiempo de transmisión.** El panel dice cuánto tarda en salir una trama de 1500 bytes: 1,2 ms a 10 Mbps, 120 µs a 100 Mbps, 12 µs a 1 Gbps, 4,8 µs a 2,5 Gbps y 1,2 µs a 10 Gbps. Es solo el tiempo de poner los bits en el cable; no incluye la latencia ni la demora de los equipos.
- **GPON** no negocia: la fibra óptica compartida dice *2,5 Gbps de bajada y 1,25 de subida, compartidos*.

La velocidad se ve y se explica, pero **no cambia el resultado de un ping** ni de ninguna otra prueba del simulador.

## Wi-Fi: router inalámbrico y punto de acceso

Cada interfaz inalámbrica tiene un modo de radio y un estándar (802.11b a ax, ver *Velocidad de un enlace*), que elegís en la pestaña Interfaces del panel derecho. En modo **ap** sostiene la red Wi-Fi (la celda) y admite varios clientes; en modo **cliente** se asocia a un ap; en modo **bridge** une dos puntos a distancia. Dos clientes no se conectan entre sí: siempre hace falta un ap.

En el ejemplo *Complejo turístico* vas a ver los dos usos. **R1** es un router inalámbrico: su wlan0 en modo ap crea una subred nueva (10.45.7.0/26) para los huéspedes, y R1 enruta entre esa red y las demás. **AP-Admin** es un punto de acceso: cuelga del switch de Administración y extiende al aire una subred que ya existía (10.45.7.64/27). Un AP no enruta, igual que un switch.

El alcance es limitado: si alejás un cliente de su punto de acceso, el ping falla con D17.

## Fibra hasta el hogar (GPON)

Abrí el ejemplo *Barrio con GPON*. Hay tres equipos nuevos:

- **OLT:** está en la central del proveedor. Trabaja como un switch: `up1` va al router y `pon0` a la red de fibra.
- **Splitter:** reparte la luz sin energía y sin IP, con una entrada (`in`) y 8 o 32 salidas (`out`).
- **ONT:** el router que queda en tu casa. Llega la fibra a `pon0`, hace NAT y arma la red del hogar.

Un solo hilo de fibra se comparte entre muchas casas, y por eso cada sentido funciona distinto:

- **Bajada (de la OLT a las casas):** es **difusión**. Todas las ONT reciben la misma trama y solo la destinataria la acepta; viaja cifrada.
- **Subida (de una casa a la OLT):** es **por turnos** (TDMA). La OLT le asigna a cada ONT cuándo transmitir, así no se pisan.

Hacé un ping de PC-Casa1 a internet y buscá en el recorrido los dos pasos GPON. Después hacé uno a la IP `pon0` de otra casa: el splitter no une dos ONT, así que la trama sube hasta la OLT y vuelve a bajar.

**Presupuesto óptico.** La señal se debilita con la distancia (0,35 dB por kilómetro) y al repartirse (10,5 dB en un splitter 1:8, 17,5 dB en uno 1:32). El equipo admite hasta **28 dB**. Tocá un cable de fibra para cambiar su **longitud**, y una ONT para ver su cuenta. ¿Hasta cuántos kilómetros llega un 1:32? ¿Y dos 1:8 en cascada?

## Calidad del enlace (QoS)

En las propiedades de un cable podés ponerle un **nombre** (se ve sobre el cable, en lugar de su identificador) y cargar su **latencia** (lo que tarda en cruzarlo), su **jitter** (cuánto varía ese tiempo) y su **pérdida** (el porcentaje de paquetes que no llegan). El ping manda 4 paquetes por defecto (podés elegir 1, 10 o 50) y, como el ping real, muestra cada respuesta o «Tiempo de espera agotado», los perdidos y el tiempo mínimo, medio y máximo. La pérdida se aplica cada vez que el paquete cruza el cable: a la ida y a la vuelta. Si no vuelve ninguno, el diagnóstico es **D32**.

## Fallas en vivo: ¿qué pasa si se cae?

En la paleta, debajo de *Conectar con un cable*, está **Fallas en vivo**:

![Un cable cortado en vivo: se ve rojo, punteado y con un rayo; el botón «Restaurar todo» lo devuelve](img/fallas-en-vivo.png)

- **Cortar cable:** hacé clic en un cable y se corta (rojo, punteado y con ⚡). Otro clic lo restaura.
- **Apagar equipo:** hacé clic en un equipo y se apaga (atenuado, con ⚡). Otro clic lo enciende.
- **Restaurar todo** deja todo como estaba. Para salir de la herramienta, **Esc** o un clic en el fondo del lienzo (las fallas aplicadas siguen hasta que las restaures). En las propiedades de un cable o de un equipo cortado en vivo aparece un aviso con el botón **Restaurar**.

Después de cortar algo, **repetí el ping** (o la consulta DNS, o la conexión): el recorrido se detiene donde corresponde y el diagnóstico te dice qué pasó. Probá cortar un cable que no sea el del camino y fijate que el ping sigue funcionando: así se ve qué enlaces son imprescindibles y cuáles no.

Estas fallas **no cambian tu diseño**: no se guardan, no se exportan y no cuentan al verificar tu trabajo. Si abrís otra red, desaparecen. Si un cable ya está caído en el diseño, el simulador te avisa y no hace nada.

## Verificar tu trabajo

En la pestaña Simulación, el botón de verificar cambia de nombre según la red abierta:

- **Verificar**, en un **laboratorio**: revisa si se cumplen los objetivos (por ejemplo, que la cámara llegue al servidor);
- **Verificar diseño VLSM**, en un **desafío**: revisa el diseño contra lo que pide el enunciado (subredes que se solapan o no están alineadas, si alcanzan las direcciones para los hosts pedidos y si las puertas de enlace están bien);
- **Verificar diseño**, en una **red que armaste vos**: el mismo control de diseño, por sector. Si cargás cuántos hosts necesita cada sector y el bloque a repartir, también revisa si alcanzan.

## Qué entregar

- Captura del recorrido paso a paso con el diagnóstico, por cada problema que hayas encontrado.
- El registro de eventos: botón **Exportar registro** en la pestaña Simulación. Anota algunos eventos del simulador con hora, pero no es un historial completo. Conserva como máximo las últimas 400 entradas; si se descartaron anteriores, el archivo lo indica.
- Tu topología corregida: botón **Exportar** de la barra de arriba. Nombrala `ApellidoNombre_lab.json`.
- Si el informe lleva el dibujo de la red, usá **Exportar imagen** (arriba del lienzo): baja un PNG o un SVG de toda la red, sin los paneles.
- Una línea por problema explicando qué estaba mal y cómo lo arreglaste. El código del diagnóstico no alcanza como explicación.

> **Dos advertencias**
>
> El simulador **no reemplaza el cálculo a mano**. Si diseñás el direccionamiento acá a fuerza de probar hasta que deje de fallar, en el parcial —que es en papel— no te va a servir de nada. Calculá primero, verificá después.
>
> En los laboratorios de diagnóstico, el simulador **no te avisa de los errores mientras configurás**: tenés que encontrarlos vos. Es a propósito.

---

*OpenRedLab es un proyecto de Francisco Leonardi con [Open Tecnología](https://opentecnologia.ar). Se publica con licencia MIT.*
