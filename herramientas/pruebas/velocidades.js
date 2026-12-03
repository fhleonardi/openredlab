// Compara la velocidad de cada cable (Motor.velocidades) de una referencia de git (por defecto main) con la del
// disco, en todos los ejemplos y escenarios. Sirve para comprobar que una red sin tecnología, módulo ni estándar
// elegidos anda a la misma velocidad que antes. Las redes que usan `maxMbps` no se comparan: la referencia no lo conoce.
// Uso: node herramientas/pruebas/velocidades.js [ref]
// escenarios-docente/ se usa sólo si existe (no se publica con el repo).
var fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
var RAIZ = path.resolve(__dirname, '..', '..');
var ref = process.argv[2] || 'origin/main';
function cargar(leer) {
  var ctx = { console: console }; ctx.window = ctx; vm.createContext(ctx);
  ['capa1-red.js', 'capa2-motor.js', 'capa3-escenarios.js'].forEach(function (f) {
    vm.runInContext(leer(f) + '\n;this.Motor=typeof Motor!=="undefined"?Motor:this.Motor;this.Escenarios=typeof Escenarios!=="undefined"?Escenarios:this.Escenarios;', ctx, { filename: f });
  });
  return ctx;
}
var viejo = cargar(function (f) { return cp.execFileSync('git', ['-C', RAIZ, 'show', ref + ':' + f], { encoding: 'utf8', maxBuffer: 1 << 26 }); });
if (typeof viejo.Motor.velocidades !== 'function') { console.log('La referencia ' + ref + ' no tiene Motor.velocidades (es anterior a la 1.30.0): probá con una más nueva, por ejemplo origin/main.'); process.exit(2); }
var nuevo = cargar(function (f) { return fs.readFileSync(path.join(RAIZ, f), 'utf8'); });
var E = nuevo.Escenarios;
var lista = E.EJEMPLOS.map(function (e) { return { id: 'EJ:' + e.id, topo: e.topologia }; });
[path.join(RAIZ, 'escenarios'), path.join(RAIZ, 'escenarios-docente')].forEach(function (dir) {
  if (!fs.existsSync(dir)) { return; }
  fs.readdirSync(dir).filter(function (f) { return f.endsWith('.json'); }).forEach(function (f) {
    var imp = E.importar(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (imp.ok) { lista.push({ id: 'JSON:' + f, topo: imp.topologia }); }
  });
});
function usaCapacidad(t) { return JSON.stringify(t).indexOf('"maxMbps"') >= 0; }
// Lo que se compara de cada cable. La clase `radio` de antes es la `negociada` de ahora.
function resumen(v) {
  var clase = v.clase === 'radio' ? 'negociada' : v.clase;
  return JSON.stringify([clase, v.mbps, v.hub, (v.limitan || []).map(function (x) { return [x.dispositivo, x.interfaz, x.tope]; })]);
}
var cables = 0, difs = 0, esperadas = 0, salteadas = [];
lista.forEach(function (x) {
  if (usaCapacidad(x.topo)) { salteadas.push(x.id); return; }
  var a = viejo.Motor.velocidades(JSON.parse(JSON.stringify(x.topo))), b = nuevo.Motor.velocidades(JSON.parse(JSON.stringify(x.topo)));
  x.topo.enlaces.forEach(function (e) {
    cables++;
    if (resumen(a[e.id]) === resumen(b[e.id])) { return; }
    // Esperada: un cable Wi-Fi con otro dato escrito. Antes se mostraba ese dato; ahora se calcula con los estándares de las radios.
    // También lo es un Wi-Fi cortado o con una punta apagada: antes mostraba siempre su dato, ahora dice sin enlace.
    if (e.tipo === 'wireless' && a[e.id].clase === 'radio' && (b[e.id].clase === 'sin-enlace' || (a[e.id].mbps === e.velocidadMbps && b[e.id].mbps === 54))) {
      esperadas++; console.log('esperada (Wi-Fi):', x.id, e.id, ':', a[e.id].mbps, '=>', b[e.id].mbps === null ? 'sin enlace' : b[e.id].mbps); return;
    }
    difs++; console.log(x.id, e.id, ':', resumen(a[e.id]), '=>', resumen(b[e.id]));
  });
});
if (salteadas.length) { console.log('sin comparar (usan maxMbps):', salteadas.join(', ')); }
console.log('redes:', lista.length - salteadas.length, 'cables:', cables, 'diferencias:', difs + (esperadas ? ' (y ' + esperadas + ' esperadas de Wi-Fi)' : ''));
process.exitCode = difs ? 1 : 0;
