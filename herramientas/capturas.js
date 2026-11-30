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
  try {
    await pag.cmd('Emulation.setDeviceMetricsOverride', { width: ANCHO, height: ALTO, deviceScaleFactor: 1, mobile: false });
    // Sin animaciones: la captura sale igual cada vez.
    await pag.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
    for (var c of CAPTURAS) {
      // Cada captura parte de la página recién abierta: nada queda de la anterior.
      await pag.cmd('Page.reload', {});
      await esperar(900);
      var r = await pag.evaluar(`(function () { ${AYUDAS} ${c.preparar} return 'ok'; })()`);
      if (r !== 'ok') { throw new Error(c.archivo + ': ' + JSON.stringify(r).slice(0, 400)); }
      // El cartel de aviso dura unos segundos: no es parte de lo que se quiere mostrar.
      await esperar(10000);
      var zona = c.recorte ? await pag.evaluar(`(function () { var b = document.querySelector('${c.recorte}').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`)
        : { x: 0, y: 0, width: ANCHO, height: ALTO };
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
