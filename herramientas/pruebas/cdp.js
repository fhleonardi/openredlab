// Ayudas para correr código en un Chrome headless propio, por CDP, en un puerto libre que elige
// Chrome: con un puerto fijo, un Chrome que quedó abierto respondía en lugar del nuevo y la prueba
// medía otra página.
// Chrome se busca en CHROME_PATH o en las rutas habituales de cada sistema.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const esperar = ms => new Promise(r => setTimeout(r, ms));

function chromePath() {
  if (process.env.CHROME_PATH) { return process.env.CHROME_PATH; }
  if (process.platform === 'win32') {
    const candidatos = [
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ];
    return candidatos.find(p => fs.existsSync(p)) || candidatos[0];
  }
  if (process.platform === 'darwin') { return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; }
  return 'google-chrome';
}

// Abre url en un Chrome headless con el perfil dado y devuelve
// { evaluar(expresion), cmd(metodo, parametros), cerrar() }. evaluar devuelve el valor de la
// expresión (awaitPromise incluido); cmd manda un comando CDP cualquiera (las capturas lo usan).
// Llamar a cerrar() siempre, aunque falle algo.
async function abrirPagina(url, perfil, esperaCarga = 3000) {
  // Chrome anota en el perfil el puerto que eligió. Se borra antes el de una corrida anterior.
  const anotado = path.join(perfil, 'DevToolsActivePort');
  fs.rmSync(anotado, { force: true });
  const chrome = spawn(chromePath(),
    ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + perfil, '--window-size=1400,900', '--no-first-run', 'about:blank'],
    { stdio: 'ignore' });
  let pag;
  for (let i = 0; i < 50 && !pag; i++) {
    await esperar(200);
    try {
      const puerto = Number(fs.readFileSync(anotado, 'utf8').split(String.fromCharCode(10))[0]);
      pag = (await (await fetch('http://127.0.0.1:' + puerto + '/json')).json()).find(p => p.type === 'page');
    } catch (e) { /* aún no escucha */ }
  }
  if (!pag) { chrome.kill(); throw new Error('Chrome no abrió el puerto de depuración (CHROME_PATH: ' + chromePath() + ')'); }

  const ws = new WebSocket(pag.webSocketDebuggerUrl);
  let id = 0; const pendientes = {};
  ws.onmessage = m => { const d = JSON.parse(m.data); if (pendientes[d.id]) { pendientes[d.id](d); delete pendientes[d.id]; } };
  await new Promise(r => ws.onopen = r);
  const cmd = (method, params) => new Promise(r => { const n = ++id; pendientes[n] = r; ws.send(JSON.stringify({ id: n, method, params })); });

  await cmd('Page.enable');
  await cmd('Page.navigate', { url });
  await esperar(esperaCarga);

  return {
    evaluar: async expresion => {
      const r = await cmd('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: expresion });
      return r.result.result ? r.result.result.value : r.result;
    },
    cmd,
    cerrar: () => { ws.close(); chrome.kill(); }
  };
}

module.exports = { abrirPagina, chromePath };
