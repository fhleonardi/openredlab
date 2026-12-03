# Pruebas del simulador

Scripts de verificación. Se corren desde la raíz del repo con Node (versión 22 o más nueva, por `fetch` y `WebSocket`). Las pruebas por CDP necesitan Google Chrome; si no está en la ruta habitual, indicarlo con la variable `CHROME_PATH`.

- `node herramientas/esquema.js --verificar`: comprueba que `schema/openredlab.schema.json` y la tabla de puertos de `docs/guia-ia.md` estén al día, que los ejemplos, los escenarios y el ejemplo de la guía cumplan el esquema (y se importen), y que el esquema rechace errores típicos. Sin `--verificar`, los regenera; después hay que correr `python herramientas/ensamblar.py`, que rehace la página de la guía.
- `node herramientas/pruebas/correr.js`: autopruebas de las capas 1 a 3, en Node y sin UI (63 + 517 + 381 = 961 con la 1.31.0). También sirve de módulo: `require('./correr.js')` devuelve `{Red, Motor, Escenarios}`.
- `node herramientas/pruebas/revisar.js [filtro]`: resume cada escenario de `escenarios/` (y de `escenarios-docente/`, si existe): validación, matriz de pings, objetivos, desafío, DHCP e ida y vuelta de exportar e importar. Sirve para detectar cambios de comportamiento comparando la salida con una línea base.
- `node herramientas/pruebas/diferencial.js [ref]`: compara el motor de una referencia de git (por defecto `main`) con el del disco: ping y Conectar TCP 80 desde cada equipo a cada IP de cada escenario. Lista cada caso que cambió.
- `node herramientas/pruebas/velocidades.js [ref]`: compara la velocidad de cada cable (`Motor.velocidades`) de una referencia de git (por defecto `origin/main`) con la del disco, en todos los ejemplos y escenarios. Una red sin tecnología, módulo ni estándar elegidos tiene que dar lo mismo que antes; las que usan `maxMbps` no se comparan. Lista aparte, como esperadas, las diferencias de un cable Wi-Fi con otro dato escrito, o cortado o con una punta apagada. Sale con 1 si hay una diferencia que no es esa.
- `node herramientas/pruebas/dos-sitios.js`: dos sitios unidos por internet (SRE-1031). La última línea, con el sitio B desconectado, tiene que dar Conectar en `false` con D34: el cruce por internet no llega al servidor.
- `node herramientas/pruebas/redireccion.js`: caso de SRE-1021, servidor publicado con una redirección de puertos en el router de borde.
- `node herramientas/pruebas/autotest-cdp.js [url] [carpeta-de-perfil]`: corre `Autotest.correr({tecnico:true})` en un Chrome headless propio, a 1400 × 900 (el criterio 54 sólo comprueba la ubicación de la ficha desde 1400 × 800; su detalle dice si lo hizo). Sin argumentos usa el `index.html` del repo.
- `node herramientas/pruebas/anchos.js [url]`: diseño de escritorio de 641 a 1400 px de ancho: el lienzo conserva el 55 %, la barra del lienzo no se sale, los paneles no se desplazan de costado y la paleta no se alarga; en ventanas bajas, la leyenda no tapa la barra y «Ajustar» deja todos los equipos a la vista. En todos los tamaños, la ficha de cada equipo queda dentro del lienzo sin taparlo o no se muestra; a 1400 px la tienen que mostrar todos. El Autotest sólo ve el ancho con el que se lo corre.
- `node herramientas/pruebas/verificar-registro.js`: comprueba en el navegador el aviso de registro truncado (más de 400 entradas).

## Regresión con revisar.js

La salida de `revisar.js` se guarda como línea base y se compara después de cada cambio:

    node herramientas/pruebas/revisar.js > base.txt
    # ... hacer el cambio ...
    node herramientas/pruebas/revisar.js > nuevo.txt && diff base.txt nuevo.txt

La línea base depende de qué escenarios hay en disco: si falta `escenarios-docente/`, la salida cambia. Guardar la base en el mismo equipo donde se compara.

## Autotest en el navegador

Abrir `index.html` y ejecutar `Autotest.correr({tecnico:true})` en la consola. Da 1024/1024: 961 pruebas internas de las capas 1 a 3 más 63 criterios (con la 1.31.0).
