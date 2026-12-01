#!/usr/bin/env node
// Revisa el diseño de escritorio en varios anchos de ventana (la franja que no es de celular): el
// lienzo conserva al menos el 55 % del ancho (criterio 14), la barra del lienzo no se sale de él, los
// paneles laterales no necesitan desplazarse de costado y la paleta no se alarga arriba de 900 px.
// En ventanas bajas, además: la leyenda de redes no tapa la barra y «Ajustar» deja todos los equipos
// a la vista, debajo de la barra. En todos los tamaños, la ficha de cada equipo queda dentro del
// lienzo sin taparlo (o, si no entra, no se muestra); a 1400 px tienen que mostrarla todos.
// Uso: node herramientas/pruebas/anchos.js [url]   (sin argumentos usa el index.html del repo)
var fs = require('fs'), os = require('os'), path = require('path'), url = require('url');
var { abrirPagina } = require('./cdp.js');

var INDEX = path.join(__dirname, '..', '..', 'index.html');
var ANCHOS = [641, 700, 800, 844, 845, 900, 901, 1024, 1099, 1100, 1366, 1400];
var BAJAS = [[800, 600], [1024, 600], [900, 650], [1366, 650]];

// Corre dentro de la página. Elige uno por uno equipos con paneles anchos (tablas, formularios) y
// abre cada una de sus pestañas.
var MEDIR = `(function () {
  var topo = JSON.parse(JSON.stringify(Escenarios.EJEMPLOS.filter(function (e) { return e.id === 'oficina-dns'; })[0].topologia));
  UI.cargarTopologia(topo);
  var w = innerWidth, fallas = [];
  function caja(q) { return document.querySelector(q).getBoundingClientRect(); }
  var lienzo = caja('.simlienzo');
  if (lienzo.width / w < 0.55) { fallas.push('el lienzo ocupa ' + Math.floor(lienzo.width / w * 1000) / 10 + ' %'); }
  var barra = caja('.simtools');
  if (barra.right > lienzo.right + 0.5) { fallas.push('la barra del lienzo se sale ' + Math.round(barra.right - lienzo.right) + ' px'); }
  function costado(donde) {
    ['.simpaleta', '.simprop'].forEach(function (q) {
      var n = document.querySelector(q);
      if (n.scrollWidth > n.clientWidth + 1) { fallas.push(q + ' se desplaza de costado ' + (n.scrollWidth - n.clientWidth) + ' px' + donde); }
    });
  }
  costado('');
  topo.dispositivos.forEach(function (d) {
    UI.seleccionar(d.id);
    var n = document.querySelectorAll('.simprop .tabs button').length;
    for (var i = 0; i < n; i++) {
      var b = document.querySelectorAll('.simprop .tabs button')[i];
      b.click();
      costado(' (' + d.nombre + ', ' + b.textContent + ')');
    }
  });
  if (document.documentElement.scrollWidth > w) { fallas.push('la página se desplaza de costado'); }
  return { fallas: fallas, altoPaleta: document.querySelector('.simpaleta').scrollHeight, paleta: Math.round(caja('.simpaleta').width), lienzo: Math.round(lienzo.width), propiedades: Math.round(caja('.simprop').width) };
})()`;

// La ficha de cada equipo de la oficina, con la vista ajustada. En «exigir», todos tienen que mostrarla.
var FICHAS = `(function (exigir) {
  var fallas = [], sin = 0;
  UI.cargarTopologia(JSON.parse(JSON.stringify(Escenarios.EJEMPLOS.filter(function (e) { return e.id === 'oficina-dns'; })[0].topologia)));
  UI.seleccionar(null);
  document.querySelector('.simtools button[data-h=ajustar]').click();
  var equipos = UI.topologiaActual().dispositivos;
  equipos.forEach(function (d) {
    if (!UI.mostrarFicha(d.id)) { sin++; if (exigir) { fallas.push(d.nombre + ' no muestra la ficha'); } return; }
    var f = document.querySelector('.fichaequipo').getBoundingClientRect();
    var e = document.querySelector("svg.lienzo g.nodo[data-id='" + d.id + "']").getBoundingClientRect();
    var z = document.querySelector('.simlienzo').getBoundingClientRect();
    var barra = document.querySelector('.simtools').getBoundingClientRect();
    if (f.left < e.right - 0.5 && e.left < f.right - 0.5 && f.top < e.bottom - 0.5 && e.top < f.bottom - 0.5) { fallas.push(d.nombre + ': la ficha lo tapa'); }
    if (f.left < z.left - 0.5 || f.right > z.right + 0.5 || f.bottom > z.bottom + 0.5 || f.top < barra.bottom - 0.5) { fallas.push(d.nombre + ': la ficha se sale del lienzo o tapa la barra'); }
    UI.ocultarFicha();
  });
  return { fallas: fallas, con: equipos.length - sin, total: equipos.length };
})`;

// Ventana baja: «Redes IP» y «Ajustar» sobre los ejemplos más grandes.
var BAJO = `(function () {
  var fallas = [];
  var dom = document.querySelector(".simtools select[aria-label='Mostrar dominios']");
  ['complejo', 'router-8'].forEach(function (id) {
    UI.cargarTopologia(JSON.parse(JSON.stringify(Escenarios.EJEMPLOS.filter(function (e) { return e.id === id; })[0].topologia)));
    dom.value = 'redes'; dom.dispatchEvent(new Event('change'));
    document.querySelector('.simtools button[data-h=ajustar]').click();
    var barra = document.querySelector('.simtools').getBoundingClientRect();
    var lienzo = document.querySelector('.simlienzo').getBoundingClientRect();
    var ley = document.querySelector('.leyenda-redes').getBoundingClientRect();
    if (ley.top < barra.bottom - 0.5) { fallas.push(id + ': la leyenda tapa la barra ' + Math.round(barra.bottom - ley.top) + ' px'); }
    var fuera = 0;
    document.querySelectorAll('svg.lienzo g.nodo > g:not(.etiqueta)').forEach(function (n) {
      var b = n.getBoundingClientRect();
      if (b.bottom > lienzo.bottom + 0.5 || b.top < barra.bottom - 0.5) { fuera++; }
    });
    if (fuera) { fallas.push(id + ': tras Ajustar quedan ' + fuera + ' equipos fuera de la vista o bajo la barra'); }
    // Alejar con la rueda o con «−», después de «Ajustar», nunca acerca.
    var svg = document.querySelector('svg.lienzo');
    function escala() { return parseFloat(svg.querySelector('g').getAttribute('transform').split('scale(')[1]); }
    [function () { svg.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); },
     function () { document.querySelector('.simtools button[data-h=menos]').click(); }].forEach(function (alejar, i) {
      document.querySelector('.simtools button[data-h=ajustar]').click();
      var antes = escala(); alejar();
      if (escala() > antes + 1e-9) { fallas.push(id + ': alejar con ' + (i ? '«−»' : 'la rueda') + ' acerca (' + antes.toFixed(2) + ' → ' + escala().toFixed(2) + ')'); }
    });
    dom.value = ''; dom.dispatchEvent(new Event('change'));
  });
  return fallas;
})()`;

(async () => {
  var destino = process.argv[2] || url.pathToFileURL(INDEX).href;
  var perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'openredlab-anchos-'));
  var pag = await abrirPagina(destino, perfil);
  var mal = 0, altoEscritorio = 0;
  try {
    for (var ancho of [1400].concat(ANCHOS)) {
      await pag.cmd('Emulation.setDeviceMetricsOverride', { width: ancho, height: 800, deviceScaleFactor: 1, mobile: false });
      await new Promise(r => setTimeout(r, 300));
      var r = await pag.evaluar(MEDIR);
      var unicas = Array.from(new Set(r.fallas));
      var fichas = await pag.evaluar(FICHAS + '(' + (ancho >= 1400) + ')');
      // La primera vuelta, a 1400 px, toma la medida de referencia y exige las fichas.
      if (!altoEscritorio) {
        altoEscritorio = r.altoPaleta;
        if (fichas.fallas.length) { mal++; }
        console.log('1400 px  fichas ' + fichas.con + '/' + fichas.total + '  ' + (fichas.fallas.length ? 'FALLA: ' + fichas.fallas.join('; ') : 'bien'));
        continue;
      }
      unicas = unicas.concat(fichas.fallas);
      if (ancho > 900 && r.altoPaleta > altoEscritorio + 20) { unicas.push('la paleta se alarga ' + (r.altoPaleta - altoEscritorio) + ' px'); }
      if (unicas.length) { mal++; }
      console.log(ancho + ' px  paleta ' + r.paleta + ' · lienzo ' + r.lienzo + ' · propiedades ' + r.propiedades +
        ' · fichas ' + fichas.con + '/' + fichas.total + '  ' + (unicas.length ? 'FALLA: ' + unicas.join('; ') : 'bien'));
    }
    for (var v of BAJAS) {
      await pag.cmd('Emulation.setDeviceMetricsOverride', { width: v[0], height: v[1], deviceScaleFactor: 1, mobile: false });
      await new Promise(r => setTimeout(r, 300));
      var fallas = await pag.evaluar(BAJO);
      var bajas = await pag.evaluar(FICHAS + '(false)');
      fallas = fallas.concat(bajas.fallas);
      if (fallas.length) { mal++; }
      console.log(v[0] + '×' + v[1] + '  fichas ' + bajas.con + '/' + bajas.total + '  ' + (fallas.length ? 'FALLA: ' + fallas.join('; ') : 'bien'));
    }
  } finally { await pag.cerrar(); }
  var total = ANCHOS.length + BAJAS.length + 1;
  console.log(mal ? mal + ' de ' + total + ' tamaños con fallas.' : 'Los ' + total + ' tamaños están bien.');
  process.exit(mal ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
