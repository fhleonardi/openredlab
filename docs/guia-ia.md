# OpenRedLab — Armar una red con una IA

Esta guía es para un asistente de inteligencia artificial (ChatGPT, Claude, Gemini u otro) que ayuda a un docente o a un alumno a armar una red para [OpenRedLab](https://fhleonardi.github.io/openredlab/). El resultado es un archivo `.json` que se abre con **Importar** en el simulador. Si sos docente, pasale al asistente el enlace a esta página o copiale su texto, y pedile lo que necesitás («una oficina con dos subredes y salida a internet», «un laboratorio con dos fallas de DNS»).

El formato exacto está en el esquema JSON: **https://fhleonardi.github.io/openredlab/schema/openredlab.schema.json**. Esta guía explica cómo usarlo.

## 1. Qué preguntar antes de escribir

Preguntá lo que falte, de a pocas preguntas, y no inventes datos que cambien el ejercicio:

1. **Para qué es:** una red para mirar y probar, un **laboratorio** (una red con fallas para que el alumno las encuentre) o un **desafío VLSM** (una red sin direccionar con sectores y un bloque a repartir).
2. **Qué equipos hay** y cómo se conectan: PC, servidores, switches, routers, firewall, punto de acceso, internet, cámaras, IoT o fibra (GPON).
3. **El direccionamiento:** las redes y máscaras de cada sector, o el bloque a repartir. Si el usuario no lo sabe, proponé uno con redes privadas (10.x, 172.16–31.x o 192.168.x) y decilo.
4. **Internet y servicios:** si sale a internet (hace falta NAT en el router de borde), si hay un servidor DNS propio, servicios web, reglas de filtrado.
5. En un laboratorio: **qué fallas** plantar y **qué objetivos** tiene que cumplir el alumno.

## 2. Cómo escribir el archivo

- `"version": 1` y un `"nombre"` para la red.
- **Equipos** (`dispositivos`): cada uno con `id` (único, en minúsculas y con guiones, por ejemplo `pc-admin`), `tipo`, `nombre` (el que se ve), `x`, `y`, `"encendido": true` e `interfaces`.
- **Posición:** repartí los equipos en filas, cada 190 en `x` y cada 170 en `y` (internet arriba, después los routers, los switches y los equipos). No hace falta que quede perfecto: el botón **Ordenar** del simulador la acomoda.
- **Puertos** (`interfaces`): los de la tabla de abajo, con el mismo `id` y `medio` (el router admite otros). Cada puerto lleva `id`, `nombre` (igual al `id`), `medio`, `habilitada`, `modo` (`"estatico"` o `"dhcp"`), `ip` (o `null`), `prefijo` (por ejemplo 24, también sin IP) y `"mac": null` (el simulador la asigna). Un puerto sin usar va con `"ip": null`.
- **Puerta de enlace y DNS:** `gateway` y `dns` en cada equipo que los use, con una IP o `null`. La puerta de enlace tiene que estar en la red del equipo: es la IP del router en esa red.
- **Routers:** una IP por cada red que conectan, `rutas` hacia las redes que no tienen conectadas (o una ruta por defecto `0.0.0.0/0` hacia el siguiente router), y `"nat": true` en el puerto que va a internet.
- **Internet:** el equipo de tipo `internet` es la nube. Su único puerto `eth0` lleva una IP pública en la misma red que el puerto del router que la conecta (por ejemplo 200.45.7.1/30 y el router 200.45.7.2/30). Cualquier IP pública que no sea de un equipo de la red la contesta la nube, y el DNS 8.8.8.8 resuelve nombres como google.com.
- **Cables** (`enlaces`): cada uno con `id` único, `a` y `b` (`{ "dispositivo": id, "interfaz": puerto }`), `tipo` igual al `medio` de los dos puertos, `estado` (`"up"` activo o `"down"` caído) y `retardoMs`. En un cable de cobre o de fibra no escribas `velocidadMbps`: el simulador la calcula con los puertos, y lo que pongas se ignora (un cable inalámbrico sí la lleva, por ejemplo 54). Un puerto de cobre o de fibra lleva un solo cable; un puerto inalámbrico en modo `"ap"` admite uno por cliente.
- **Servidor DNS** (sólo en un `servidor`): en `servicios.dns`, con `zona` (por ejemplo `oficina.local`), `recursivo` y `registros` (`nombre`, `tipo` y `valor`). Los registros tienen que ser de la zona. En un registro **A** el valor es una IP; en **CNAME, MX, NS y PTR** es un nombre, nunca una IP. Un MX puede llevar `prioridad`. El servidor es autoritativo de su zona; con `"recursivo": true` (lo normal) resuelve además los nombres de afuera, y con `false` sólo responde por su zona.
- **Router que reenvía DNS** (como el de una casa): `"reenviaDns": true` en el router, y en el router `dns` con el servidor al que le pregunta (por ejemplo `"8.8.8.8"`). Los equipos ponen como `dns` la IP del router. Sin `reenviaDns`, el router no contesta consultas DNS.

### Qué es obligatorio

| Dónde | Sin estos campos el archivo no se abre | Recomendados (el esquema pide además `nombre` en la red y en cada equipo) |
|---|---|---|
| La red | `version`, `dispositivos`, `enlaces` | `nombre`, `enunciado`, `escenario` |
| Cada equipo | `id`, `tipo`, `x`, `y`, `encendido`, `interfaces` | `nombre`, `gateway`, `dns`, `rutas`, `dhcp` |
| Cada puerto | `id`, `medio`, `habilitada`, `prefijo` | `nombre`, `modo`, `ip`, `mac`, `maxMbps`, `velocidadMbps` |
| Cada cable | `id`, `a`, `b`, `tipo`, `estado` | `retardoMs`, `nombre` |

**Valores vacíos:** una IP, una puerta de enlace o un DNS sin configurar van en `null` (se acepta `""`); `rutas` en `[]`; `dhcp` y `escenario` en `null`. En un registro DNS no puede quedar nada vacío.

### Velocidad de los enlaces

- Un cable de cobre, de fibra o inalámbrico (no GPON) anda a la **menor velocidad de sus dos puntas**. Cada puerto dice hasta dónde llega con `"maxMbps"`; sin ese campo (o con `null`) vale el de fábrica:

| Medio | Qué es `maxMbps` | Valores (Mbps) | De fábrica |
|---|---|---|---|
| Cobre (`ethernet`) | La tecnología: Fast Ethernet, Gigabit, 2,5, 5 y 10 Gigabit | 100, 1000, 2500, 5000, 10000 | 100 en los `fa` de un switch o de un hub y en una cámara; 1000 en el resto (PC, servidor, router, firewall, punto de acceso, ONT, internet y el `up1` de la OLT) |
| Fibra (`fibra`, no GPON) | El módulo: SFP (1 Gbps) o SFP+ (10 Gbps) | 1000, 10000 | 1000 |
| Inalámbrico (`wireless`) | El estándar: 802.11b, g, n, ac, ax (velocidades teóricas de una antena 2×2) | 11, 54, 300, 867, 1201 | 54 |

- Un puerto de cobre que no sea de un hub puede llevar además `"velocidadMbps"`: un **tope** menor que su capacidad (10, 100, 1000, 2500, 5000 o 10000). Sin él anda a su capacidad; un tope igual o mayor no cambia nada. La fibra y el Wi-Fi no llevan tope.
- Un hub anda siempre a 100 y todo su dominio de colisión, a la velocidad del puerto más lento; ignora estos campos. La red óptica GPON no negocia.
- Un valor que existe en otro medio (por ejemplo `867` en un puerto de cobre) se ignora; un número que no está en ninguna lista rechaza el archivo.
- La velocidad del **cable** no se escribe: el simulador la calcula, y lo que pongas en `velocidadMbps` de un cable de cobre, de fibra o inalámbrico se ignora.
- Es informativa: el ping, la conexión y las demás pruebas dan lo mismo con cualquier velocidad.

### Redes inalámbricas

- Cada puerto `wireless` tiene un modo de radio, `modoRadio`: `"ap"`, `"cliente"` o `"bridge"`. Si no se escribe, es `"ap"` en los puntos de acceso y los routers, y `"cliente"` en el resto.
- Un enlace inalámbrico une un `ap` con un `cliente`, o dos puertos en `bridge` (un enlace punto a punto, por ejemplo entre dos edificios). No se unen dos `ap` ni dos `cliente`.
- Los dos equipos tienen que estar a menos de 250 de distancia en el lienzo.

### El bridge de un router

No es el modo de radio `bridge`: es unir varios puertos de un router para que conmuten entre sí, como en MikroTik. El router lleva `"bridge": { "ip": "192.168.88.1", "prefijo": 24 }` y cada puerto miembro `"enBridge": true`. Los puertos miembro van **sin IP** y sin `nat`: la IP del bridge es la puerta de enlace de esa red.

### VLAN

- Un puerto de **switch** (no el de un hub ni una OLT) puede llevar `"vlan"`. De **acceso**, en una sola VLAN y sin etiqueta: `{ "modo": "acceso", "id": 10 }`. **Troncal**, con varias VLAN etiquetadas (802.1Q): `{ "modo": "troncal", "permitidas": [10, 20, 99], "nativa": 99 }`. Sin `vlan`, el puerto es de acceso en la VLAN 1; sin `permitidas`, el troncal lleva todas; sin `nativa`, la nativa es la 1. Las VLAN van de 1 a 4094.
- Dos equipos en **VLAN distintas no se ven, aunque sus direcciones sean de la misma red**: cada VLAN es su propia red, y para pasar de una a otra hace falta un **router**.
- El router enruta entre VLAN con una **subinterfaz** por VLAN en el puerto que va al troncal: `"subinterfaces": [{ "vlan": 10, "ip": "192.168.10.1", "prefijo": 24 }]` dentro de ese puerto. Su IP es la puerta de enlace de la VLAN. La IP del puerto físico, si la tiene, es la de la VLAN nativa. No van en un puerto del bridge ni en uno inalámbrico.
- Las dos puntas de un troncal tienen la **misma VLAN nativa**, y la nativa tiene que estar entre las permitidas. Un troncal conectado a una PC, un servidor o un punto de acceso sólo entrega la nativa.
- `"vlanes": [{ "id": 10, "nombre": "Administración" }]` (a nivel de la red, no de un equipo) pone nombre a las VLAN. Es opcional.
- El ejemplo «Oficina con VLAN» del simulador (**Ejemplos…**) arma todo junto.

### Fibra hasta el hogar (GPON)

- **OLT** (el equipo del proveedor): `"tipo": "switch-l2"`, `"modelo": "olt"`. Su puerto `up1` va por cobre al router y `pon0` a la fibra.
- **Splitter** (divisor óptico): `"tipo": "splitter"`, 1:8, o 1:32 con `"modelo": "1x32"`.
- **ONT** (el equipo de la casa): `"tipo": "router"`, `"modelo": "ont"`.
- La fibra va de `pon0` de la OLT a la entrada `in` de un splitter, y de una salida `out` al puerto `pon0` de una ONT, o a la entrada `in` de otro splitter. La OLT **no** se conecta directo a una ONT.
- La longitud de cada cable de fibra es `distanciaKm` (1 si falta). Muchos divisores o mucha distancia agotan el presupuesto óptico (28 dB) y la ONT no sincroniza.

Un archivo que se abre no alcanza: comprobá con cuidado que **la red funcione**, haciendo vos el cálculo de cada máscara, puerta de enlace y ruta. En un laboratorio, la red tiene que funcionar **sin** las fallas.

### Los puertos de cada equipo

<!-- puertos:inicio (la genera herramientas/esquema.js) -->
| `tipo` | `modelo` | Puertos (`id` y `medio`) |
|---|---|---|
| `pc` (PC) | sin modelo | `eth0` (ethernet), `wlan0` (wireless) |
| `servidor` (Servidor) | sin modelo | `eth0` (ethernet) |
| `switch-l2` (Switch) | sin modelo | `fa0/1` (ethernet), `fa0/2` (ethernet), `fa0/3` (ethernet), `fa0/4` (ethernet), `fa0/5` (ethernet), `fa0/6` (ethernet), `fa0/7` (ethernet), `fa0/8` (ethernet), `fib0` (fibra) |
| `switch-l2` | `24-puertos` | `fa0/1` (ethernet), `fa0/2` (ethernet) … `fa0/24` (ethernet), `fib0` (fibra) (25 puertos) |
| `switch-l2` | `48-puertos` | `fa0/1` (ethernet), `fa0/2` (ethernet) … `fa0/48` (ethernet), `fib0` (fibra) (49 puertos) |
| `switch-l2` | `hub` | `fa0/1` (ethernet), `fa0/2` (ethernet), `fa0/3` (ethernet), `fa0/4` (ethernet), `fa0/5` (ethernet), `fa0/6` (ethernet), `fa0/7` (ethernet), `fa0/8` (ethernet) |
| `switch-l2` | `olt` | `up1` (ethernet), `pon0` (fibra) |
| `router` | sin modelo | `g0/0` (ethernet), `g0/1` (ethernet), `fib0` (fibra), `wlan0` (wireless) |
| `router` | `8-puertos` | `ether1` (ethernet), `ether2` (ethernet), `ether3` (ethernet), `ether4` (ethernet), `ether5` (ethernet), `ether6` (ethernet), `ether7` (ethernet), `ether8` (ethernet), `sfp1` (fibra), `wlan1` (wireless) |
| `router` | `firewall` | `wan` (ethernet), `lan1` (ethernet), `lan2` (ethernet), `lan3` (ethernet), `dmz` (ethernet) |
| `router` | `ont` | `pon0` (fibra), `lan1` (ethernet), `lan2` (ethernet), `lan3` (ethernet), `lan4` (ethernet), `wlan0` (wireless) |
| `camara` (Cámara) | sin modelo | `eth0` (ethernet), `wlan0` (wireless) |
| `iot` (IoT) | sin modelo | `wlan0` (wireless) |
| `ap` (Punto de acceso) | sin modelo | `wlan0` (wireless), `eth0` (ethernet) |
| `internet` (Internet (la nube)) | sin modelo | `eth0` (ethernet) |
| `splitter` (Splitter óptico) | sin modelo | `in` (fibra), `out1` (fibra), `out2` (fibra), `out3` (fibra), `out4` (fibra), `out5` (fibra), `out6` (fibra), `out7` (fibra), `out8` (fibra) |
| `splitter` | `1x32` | `in` (fibra), `out1` (fibra) … `out31` (fibra), `out32` (fibra) (33 puertos) |

En todos los equipos **menos el router** van exactamente esos puertos, ni más ni menos. Un router trae los de la tabla al agregarlo, pero puede tener entre 1 y 16 puertos, con cualquier nombre.
<!-- puertos:fin -->

## 3. Laboratorios y desafíos

Un **laboratorio** lleva `"escenario": { "modo": "docente", "fallas": [...], "objetivos": [...] }`. El archivo con las fallas es la **versión docente**: la red sana y la lista de lo que se rompe. El docente lo abre, lo revisa en la pestaña Laboratorio del modo Docente y genera la versión del alumno con **Exportar para el alumno**. Nunca le pases al alumno el archivo con la lista de fallas.

- `fallas`, `objetivos`, `requerimientos` y los `dispositivos` de cada sector son **listas**, y cada falla, objetivo y sector es un **objeto**. Pueden estar vacías. En cada sector escribí siempre `sector`, `hosts` y `dispositivos`: el simulador abre uno incompleto, pero el esquema pide los tres.
- Cada **falla** tiene un `tipo` y sus campos, que nombran equipos, puertos y cables por su `id`: por ejemplo `{ "tipo": "gateway-incorrecto", "dispositivo": "pc-admin", "gateway": "10.45.7.200" }`. La lista completa de tipos y campos está en la [guía para docentes](guia-docente.md#5-formato-de-los-archivos) y en el esquema.
- Cada **objetivo** dice qué tiene que pasar: `{ "tipo": "ping", "origen": "pc-admin", "destino": "10.45.7.122", "esperado": "exito" }`. También hay `"conectar"` (con `protocolo` y `puerto`) y `"resolver"` (con `nombre`). Con `"esperado": "falla"` se puede exigir la causa con `codigo`, por ejemplo `"D27"`.
- Elegí fallas que el recorrido del ping explique (máscara, puerta de enlace, ruta, cable caído, NAT, DNS, un puerto en otra VLAN o una VLAN que el troncal no deja pasar) y que cada una rompa al menos un objetivo.

Un **desafío VLSM** lleva `"escenario": { "modo": "desafio", "bloqueBase": "10.45.7.0/24", "requerimientos": [{ "sector": "Administración", "hosts": 25, "dispositivos": ["pc-admin", "r1:g0/0"] }] }`. En `dispositivos`, un puerto de router se nombra `"id:puerto"`; incluí siempre el del router de cada sector.

El **enunciado** es la consigna que lee el alumno al abrir la red. Va fuera de `escenario`, como un solo texto: `"enunciado": "Situación: …\nQué hacer:\n1. …\nCómo comprobarlo: …"`. Cada `\n` empieza un renglón y los que empiezan con «1. » se ven como lista. En un laboratorio describí los síntomas, nunca las fallas.

## 4. Un ejemplo completo

Una PC, un switch, un router con NAT e internet. Es un laboratorio de una falla: sin NAT, la PC no llega a internet.

```json
{
  "version": 1,
  "nombre": "Oficina con salida a internet",
  "dispositivos": [
    { "id": "nube", "tipo": "internet", "nombre": "Internet", "x": 400, "y": 0, "encendido": true,
      "interfaces": [
        { "id": "eth0", "nombre": "eth0", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": "200.45.7.1", "prefijo": 30, "mac": null }
      ],
      "gateway": null, "dns": null, "rutas": [], "dhcp": null },
    { "id": "r1", "tipo": "router", "nombre": "R1", "x": 400, "y": 170, "encendido": true,
      "interfaces": [
        { "id": "g0/0", "nombre": "g0/0", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": "192.168.10.1", "prefijo": 24, "mac": null },
        { "id": "g0/1", "nombre": "g0/1", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": "200.45.7.2", "prefijo": 30, "mac": null, "nat": true },
        { "id": "fib0", "nombre": "fib0", "medio": "fibra", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "wlan0", "nombre": "wlan0", "medio": "wireless", "habilitada": false, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null }
      ],
      "gateway": null, "dns": null, "dhcp": null,
      "rutas": [ { "destino": "0.0.0.0", "prefijo": 0, "siguienteSalto": "200.45.7.1" } ] },
    { "id": "sw1", "tipo": "switch-l2", "nombre": "SW1", "x": 400, "y": 340, "encendido": true,
      "interfaces": [
        { "id": "fa0/1", "nombre": "fa0/1", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fa0/2", "nombre": "fa0/2", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fa0/3", "nombre": "fa0/3", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fa0/4", "nombre": "fa0/4", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fa0/5", "nombre": "fa0/5", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fa0/6", "nombre": "fa0/6", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fa0/7", "nombre": "fa0/7", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fa0/8", "nombre": "fa0/8", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null },
        { "id": "fib0", "nombre": "fib0", "medio": "fibra", "habilitada": true, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null }
      ],
      "gateway": null, "dns": null, "rutas": [], "dhcp": null },
    { "id": "pc1", "tipo": "pc", "nombre": "PC-1", "x": 400, "y": 510, "encendido": true,
      "interfaces": [
        { "id": "eth0", "nombre": "eth0", "medio": "ethernet", "habilitada": true, "modo": "estatico", "ip": "192.168.10.10", "prefijo": 24, "mac": null },
        { "id": "wlan0", "nombre": "wlan0", "medio": "wireless", "habilitada": false, "modo": "estatico", "ip": null, "prefijo": 24, "mac": null }
      ],
      "gateway": "192.168.10.1", "dns": "8.8.8.8", "rutas": [], "dhcp": null }
  ],
  "enlaces": [
    { "id": "l1", "a": { "dispositivo": "r1", "interfaz": "g0/1" }, "b": { "dispositivo": "nube", "interfaz": "eth0" }, "tipo": "ethernet", "estado": "up", "retardoMs": 1 },
    { "id": "l2", "a": { "dispositivo": "r1", "interfaz": "g0/0" }, "b": { "dispositivo": "sw1", "interfaz": "fa0/1" }, "tipo": "ethernet", "estado": "up", "retardoMs": 1 },
    { "id": "l3", "a": { "dispositivo": "pc1", "interfaz": "eth0" }, "b": { "dispositivo": "sw1", "interfaz": "fa0/2" }, "tipo": "ethernet", "estado": "up", "retardoMs": 1 }
  ],
  "escenario": {
    "modo": "docente",
    "fallas": [ { "tipo": "nat-faltante", "dispositivo": "r1", "interfaz": "g0/1" } ],
    "objetivos": [
      { "tipo": "ping", "origen": "pc1", "destino": "google.com", "esperado": "exito",
        "descripcion": "La PC de la oficina llega a internet por nombre." }
    ]
  }
}
```

## 5. Antes de entregar

- El JSON es válido y cumple el esquema.
- Cada equipo tiene sus puertos exactos y cada cable une dos puertos que existen, del mismo medio.
- Las IP no se repiten, cada máscara y puerta de enlace está bien calculada, y cada router tiene rutas de ida y de **vuelta**.
- En un laboratorio, la red sin fallas cumple todos los objetivos, y cada falla rompe al menos uno.
- Decile al usuario cómo abrirlo: **Importar** (o arrastrar el archivo al lienzo), **Ordenar** si quedó desprolijo, y un **ping** para probar. En un laboratorio, el docente lo revisa en modo **Docente**, pestaña **Laboratorio**, sección **Verificar**.

---

*OpenRedLab es un proyecto de Francisco Leonardi con [Open Tecnología](https://opentecnologia.ar). Se publica con licencia MIT.*
