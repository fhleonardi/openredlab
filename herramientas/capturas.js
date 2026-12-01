// Rehace las capturas de las guías (docs/img/) desde index.html, en un Chrome headless propio.
// Uso: node herramientas/capturas.js
// Correrlo cuando cambie la interfaz y revisar las imágenes antes de subirlas.
// Chrome se busca en CHROME_PATH o en las rutas habituales (ver pruebas/cdp.js).
var fs = require('fs'), os = require('os'), path = require('path'), url = require('url');
var { abrirPagina } = require('./pruebas/cdp.js');
var RAIZ = path.resolve(__dirname, '..');
var DESTINO = path.join(RAIZ, 'docs', 'img');
var ANCHO = 1440, ALTO = 900;
var esperar = ms => new Promise(r => setTimeout(r, ms));

// Funciones que corren dentro de la página.
var AYUDAS = `
  window.cap = {
    red: function (id, cambios) {
      var topo = JSON.parse(JSON.stringify(Escenarios.EJEMPLOS.filter(function (e) { return e.id === id; })[0].topologia));
      if (cambios) { cambios(topo); }
      UI.cargarTopologia(topo);
      cap.boton('.simcuerpo', 'Ajustar');
    },
    boton: function (dentro, texto) {
      var botones = document.querySelectorAll(dentro + ' button');
      for (var i = 0; i < botones.length; i++) {
        if (botones[i].textContent.trim() === texto) { botones[i].click(); return; }
      }
      throw new Error('No está el botón «' + texto + '»');
    },
    pestana: function (id) { document.getElementById('sim-tab-inf-' + id).click(); },
    campo: function (rotulo) {
      var r = null;
      document.querySelectorAll('.siminf label').forEach(function (l) { if (l.textContent === rotulo) { r = document.getElementById(l.htmlFor); } });
      if (!r) { throw new Error('No está el campo «' + rotulo + '»'); }
      return r;
    },
    ping: function (origen, destino) {
      cap.pestana('simulacion');
      cap.campo('Origen').value = origen;
      var d = cap.campo('Destino');
      d.value = destino;
      d.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.siminf .simctrl button.primario').click();
    }
  };`;

// Cada captura: preparar la pantalla y decir qué parte se recorta (un selector, o la ventana entera).
var CAPTURAS = [
  { archivo: 'pantalla.png', recorte: null,
    preparar: `cap.red('oficina-dns'); cap.pestana('simulacion');` },
  { archivo: 'guia-configuracion.png', recorte: '.simprop',
    preparar: `cap.red('basica', function (t) { t.dispositivos = []; t.enlaces = []; t.escenario = null; });
      document.querySelector(".palitem[data-tipo='router']").click();` },
  { archivo: 'diagnostico.png', recorte: '.siminf',
    preparar: `cap.red('oficina-dns', function (t) { t.dispositivos.filter(function (d) { return d.id === 'pc1'; })[0].gateway = '192.168.20.1'; });
      cap.ping('pc1', '8.8.8.8');` },
  { archivo: 'como-viaja.png', recorte: '.siminf',
    preparar: `cap.red('oficina-dns'); cap.ping('pc1', '8.8.8.8');
      var b = Array.prototype.filter.call(document.querySelectorAll('.siminf button'), function (x) { return /^Cómo viaja el paquete/.test(x.textContent); })[0];
      b.click();` },
  { archivo: 'calculo-subred.png', recorte: '.siminf',
    preparar: `cap.red('oficina-dns'); UI.seleccionar('pc1'); cap.pestana('calculo');` },
  { archivo: 'fallas-en-vivo.png', recorte: '.simcuerpo',
    preparar: `cap.red('oficina-dns'); cap.pestana('simulacion');
      UI.alternarFalla('enlace', UI.topologiaActual().enlaces.filter(function (e) { return e.a.dispositivo === 'srv-dns' || e.b.dispositivo === 'srv-dns'; })[0].id);` },
  { archivo: 'laboratorio.png', recorte: '.siminf',
    preparar: `cap.red('complejo-roto'); UI.setModo('docente'); cap.pestana('laboratorio');` }
];

(async () => {
  fs.mkdirSync(DESTINO, { recursive: true });
  var perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'openredlab-capturas-'));
  var pag = await abrirPagina(url.pathToFileURL(path.join(RAIZ, 'index.html')).href, perfil, 1000);
  // Corre en la página y, si algo se rompe, dice en qué captura y con qué mensaje.
  async function enPagina(archivo, expresion) {
    var r = await pag.cmd('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: expresion });
    var falla = r.error || (r.result && r.result.exceptionDetails);
    if (falla) {
      var detalle = falla.exception ? falla.exception.description : (falla.message || falla.text);
      throw new Error(archivo + ': ' + String(detalle).split('\n')[0]);
    }
    return r.result.result.value;
  }
  try {
    await pag.cmd('Emulation.setDeviceMetricsOverride', { width: ANCHO, height: ALTO, deviceScaleFactor: 1, mobile: false });
    // Sin animaciones: la captura sale igual cada vez. El simulador anima siempre, así que se desmarca su
    // casilla «Animar» (queda guardada en el perfil y vale desde la primera recarga).
    await pag.cmd('Runtime.evaluate', { expression: "localStorage.setItem('simuladorRedes.animacion', 'no')" });
    for (var c of CAPTURAS) {
      // Cada captura parte de la página recién abierta: nada queda de la anterior.
      await pag.cmd('Page.reload', {});
      await esperar(900);
      // Las guías son páginas claras: las capturas salen en tema claro (el simulador arranca en oscuro).
      // La elección queda guardada en el perfil: de la segunda captura en adelante ya arranca en claro.
      await enPagina(c.archivo, `(function () { var t = Array.from(document.querySelectorAll('.simbarra button')).find(b => b.textContent === 'Tema claro');
        if (t) { t.click(); }
        if (document.querySelector('.simraiz.oscuro')) { throw new Error('No se pudo pasar al tema claro'); }
        return 'ok'; })()`);
      await enPagina(c.archivo, `(function () { ${AYUDAS} ${c.preparar} return 'ok'; })()`);
      // El cartel de aviso dura unos segundos: no es parte de lo que se quiere mostrar.
      await esperar(10000);
      // La casilla se muestra como viene de fábrica, marcada (sólo se pinta: no vuelve a animar).
      await enPagina(c.archivo, `(function () { var a = document.querySelector("input[data-foco='animar']"); if (a) { a.checked = true; } return 'ok'; })()`);
      var zona = c.recorte ? await enPagina(c.archivo, `(function () { var e = document.querySelector('${c.recorte}');
        if (!e) { throw new Error('No está «${c.recorte}»'); }
        var b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`)
        : { x: 0, y: 0, width: ANCHO, height: ALTO };
      if (!(zona.width > 0 && zona.height > 0)) { throw new Error(c.archivo + ': la parte a recortar no está a la vista'); }
      var foto = await pag.cmd('Page.captureScreenshot', { format: 'png', clip: Object.assign({ scale: 1 }, zona) });
      var archivo = path.join(DESTINO, c.archivo);
      fs.writeFileSync(archivo, Buffer.from(foto.result.data, 'base64'));
      console.log(c.archivo, Math.round(zona.width) + '×' + Math.round(zona.height), Math.round(fs.statSync(archivo).size / 1024) + ' KB');
    }
  } finally {
    pag.cerrar();
  }
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
