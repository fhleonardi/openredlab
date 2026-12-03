// Rehace el GIF de la portada del README (docs/img/ping-falla.gif): se corta el cable a Internet, PC-1
// hace ping a 8.8.8.8 y el simulador muestra el paquete y el diagnóstico.
// Uso: node herramientas/gif-portada.js [salida.gif]
// Necesita Chrome (CHROME_PATH o rutas habituales, ver pruebas/cdp.js) y ffmpeg en el PATH.
// Correrlo cuando cambie la interfaz y mirar el GIF antes de subirlo.
//
// Graba con el screencast de CDP en una segunda conexión a la misma página. Headless a veces entrega
// pocos cuadros durante la animación del paquete: si salen menos de CUADROS_MINIMOS en esa ventana,
// repite la grabación (hasta INTENTOS veces).
var fs = require('fs'), os = require('os'), path = require('path'), url = require('url');
var { spawnSync } = require('child_process');
var { abrirPagina } = require('./pruebas/cdp.js');

var RAIZ = path.resolve(__dirname, '..');
var SALIDA = path.resolve(process.argv[2] || path.join(RAIZ, 'docs', 'img', 'ping-falla.gif'));
var ANCHO = 1280, ALTO = 840;       // ventana de la grabación
var ANCHO_GIF = 960, FPS = 15, DURACION = 14.8;
var T_PING = 4.5, T_DIAGNOSTICO = 11.5, T_FIN = 15;   // segundos de la línea de tiempo
var CUADROS_MINIMOS = 40, INTENTOS = 5;
var esperar = ms => new Promise(r => setTimeout(r, ms));

// Rótulo que explica cada momento: sólo existe en la grabación, no en el simulador.
var PREPARAR = `(function () {
  var t = JSON.parse(JSON.stringify(Escenarios.EJEMPLOS.filter(function (e) { return e.id === 'oficina-dns'; })[0].topologia));
  delete t.enunciado;
  UI.cargarTopologia(t);
  window.cap = {
    boton: function (dentro, texto) {
      var b = Array.from(document.querySelectorAll(dentro + ' button')).find(function (x) { return x.textContent.trim() === texto; });
      if (!b) { throw new Error('No está el botón «' + texto + '»'); }
      b.click();
    },
    campo: function (rotulo) {
      var r = null;
      document.querySelectorAll('.siminf label').forEach(function (l) { if (l.textContent === rotulo) { r = document.getElementById(l.htmlFor); } });
      if (!r) { throw new Error('No está el campo «' + rotulo + '»'); }
      return r;
    },
    rotulo: function (texto) {
      var d = document.getElementById('gif-rotulo');
      if (!d) {
        d = document.createElement('div'); d.id = 'gif-rotulo';
        d.style.cssText = 'position:fixed;left:218px;top:120px;max-width:250px;line-height:1.25;border-radius:18px;z-index:99999;' +
          'background:#0b3d91;color:#fff;font:600 17px system-ui,sans-serif;padding:9px 16px;box-shadow:0 2px 10px #0006';
        document.body.appendChild(d);
      }
      d.textContent = texto;
    }
  };
  cap.boton('.simcuerpo', 'Ajustar');
  document.getElementById('sim-tab-inf-simulacion').click();
  return 'ok';
})()`;

var CORTAR = `(function () {
  cap.rotulo('Cortamos el cable hacia Internet');
  UI.alternarFalla('enlace', 'l-nube');
  // El cartel de aviso tapa el lienzo: el rótulo ya dice lo que pasó.
  var av = Array.from(document.querySelectorAll('*')).find(function (e) { return e.hidden === false && e.children.length === 0 && /Repetí la prueba/.test(e.textContent); });
  if (av) { av.hidden = true; }
  // Velocidad lenta: el paquete se alcanza a seguir.
  var sv = Array.from(document.querySelectorAll('.siminf select')).find(function (s) { return Array.from(s.options).some(function (o) { return o.value === 'lenta'; }); });
  sv.value = 'lenta'; sv.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})()`;

var PING = `(function () {
  cap.rotulo('Ping de PC-1 a 8.8.8.8');
  cap.campo('Origen').value = 'pc1';
  var d = cap.campo('Destino'); d.value = '8.8.8.8'; d.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('.siminf .simctrl button.primario').click();
  return 'ok';
})()`;

// Una grabación: deja los cuadros en dir y devuelve sus marcas de tiempo (ms desde el inicio).
async function grabar(dir) {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  var perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'openredlab-gif-'));
  var pag = await abrirPagina(url.pathToFileURL(path.join(RAIZ, 'index.html')).href, perfil, 1500);
  var ev = async e => {
    var r = await pag.cmd('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: e });
    if (r.result.exceptionDetails) { throw new Error(r.result.exceptionDetails.exception.description); }
    return r.result.result.value;
  };
  var puerto = Number(fs.readFileSync(path.join(perfil, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  var objetivo = (await (await fetch('http://127.0.0.1:' + puerto + '/json')).json()).find(p => p.type === 'page');
  var ws = new WebSocket(objetivo.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  var marcas = [], grabando = false, t0 = 0;
  ws.onmessage = m => {
    var d = JSON.parse(m.data);
    if (d.method !== 'Page.screencastFrame') { return; }
    ws.send(JSON.stringify({ id: 1000 + marcas.length, method: 'Page.screencastFrameAck', params: { sessionId: d.params.sessionId } }));
    if (grabando) {
      fs.writeFileSync(path.join(dir, String(marcas.length).padStart(5, '0') + '.jpg'), Buffer.from(d.params.data, 'base64'));
      marcas.push(Date.now() - t0);
    }
  };
  try {
    await pag.cmd('Emulation.setDeviceMetricsOverride', { width: ANCHO, height: ALTO, deviceScaleFactor: 1, mobile: false });
    await esperar(500);
    await ev(PREPARAR);
    await esperar(1200);
    ws.send(JSON.stringify({ id: 1, method: 'Page.startScreencast', params: { format: 'jpeg', quality: 92, everyNthFrame: 1 } }));
    await esperar(300);
    t0 = Date.now(); grabando = true;
    var en = async (seg, js) => { var esp = seg * 1000 - (Date.now() - t0); if (esp > 0) { await esperar(esp); } await ev(js); };
    await en(0, `cap.rotulo('La red funciona: PC-1 llega a Internet')`);
    await en(2.5, CORTAR);
    await en(T_PING, PING);
    await en(T_DIAGNOSTICO, `cap.rotulo('El diagnóstico dice en qué paso se cortó y por qué')`);
    await esperar(Math.max(0, (T_FIN + 2) * 1000 - (Date.now() - t0)));
    grabando = false;
    return marcas;
  } finally {
    ws.close(); pag.cerrar();
  }
}

(async () => {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openredlab-gif-cuadros-'));
  var marcas;
  for (var intento = 1; intento <= INTENTOS; intento++) {
    marcas = await grabar(dir);
    var enAnimacion = marcas.filter(t => t >= T_PING * 1000 && t < T_PING * 1000 + 3000).length;
    console.log('intento ' + intento + ': ' + marcas.length + ' cuadros, ' + enAnimacion + ' durante la animación');
    if (enAnimacion >= CUADROS_MINIMOS) { break; }
    if (intento === INTENTOS) { throw new Error('Chrome entregó pocos cuadros en ' + INTENTOS + ' intentos: no se escribe el GIF'); }
  }
  // Lista de concat de ffmpeg: cada cuadro dura hasta el siguiente; el último se sostiene hasta T_FIN.
  var lista = marcas.map((t, i) => {
    var sig = i + 1 < marcas.length ? marcas[i + 1] : T_FIN * 1000;
    return "file '" + path.join(dir, String(i).padStart(5, '0') + '.jpg').replace(/\\/g, '/') + "'\nduration " + ((sig - t) / 1000).toFixed(3);
  });
  lista.push("file '" + path.join(dir, String(marcas.length - 1).padStart(5, '0') + '.jpg').replace(/\\/g, '/') + "'");
  var archivoLista = path.join(dir, 'lista.txt');
  fs.writeFileSync(archivoLista, lista.join('\n'));
  fs.mkdirSync(path.dirname(SALIDA), { recursive: true });
  var filtro = 'fps=' + FPS + ',scale=' + ANCHO_GIF + ':-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=200:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a';
  var r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', archivoLista, '-t', String(DURACION), '-vf', filtro, '-loop', '0', SALIDA], { stdio: 'inherit' });
  fs.rmSync(dir, { recursive: true, force: true });
  if (r.status !== 0) { throw new Error('ffmpeg falló (¿está en el PATH?)'); }
  console.log(SALIDA, Math.round(fs.statSync(SALIDA).size / 1024) + ' KB');
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
