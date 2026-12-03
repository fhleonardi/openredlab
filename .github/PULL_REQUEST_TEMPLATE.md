## Qué cambia

<!-- En lenguaje de la materia: qué ve o qué puede hacer ahora quien usa el simulador. -->

## Antes de pedir la revisión

- [ ] Si toca una capa (`capa*.js`): subí `Escenarios.VERSION_APP` y escribí la entrada al tope de `CHANGELOG.md`.
- [ ] `python herramientas/ensamblar.py` y `python herramientas/ensamblar.py --verificar` sin diferencias.
- [ ] `node herramientas/pruebas/correr.js` y `node herramientas/pruebas/autotest-cdp.js` pasan.
- [ ] Si toca la interfaz: lo probé en el navegador (y, si cambia el diseño, `node herramientas/pruebas/anchos.js`).
- [ ] Si sólo toca documentación: no cambia la versión.
