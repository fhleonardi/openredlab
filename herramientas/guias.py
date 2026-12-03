"""Convierte las guías (docs/*.md) en las páginas que se publican junto al simulador.

El Markdown es la fuente; el HTML es un derivado y no se edita a mano. Lo genera y lo
controla herramientas/ensamblar.py. Sólo usa la biblioteca estándar y entiende nada más
que lo que las guías usan: títulos, párrafos, listas sin anidar, tablas, citas, bloques
de código, líneas divisorias, negrita, cursiva, código, enlaces e imágenes. Ante algo que
no entiende (una lista anidada, por ejemplo) se detiene, para no publicar una página rota.
"""
import html
import re

GUIAS = ["guia-rapida-alumno", "guia-docente", "guia-ia"]
TITULOS = {"guia-rapida-alumno": "Guía del alumno", "guia-docente": "Guía para docentes", "guia-ia": "Armar una red con una IA"}
REPO = "https://github.com/fhleonardi/openredlab"
SITIO = "https://fhleonardi.github.io/openredlab/"
IMAGEN = SITIO + "docs/img/social-preview.png"
# Lo que dicen los buscadores y las vistas previas al compartir cada guía.
DESCRIPCIONES = {
    "guia-rapida-alumno": "Guía rápida de OpenRedLab para el alumno: armar una red, configurar direcciones y máscaras, hacer ping, leer el recorrido del paquete y entender por qué falla.",
    "guia-docente": "Guía de OpenRedLab para docentes: usar el simulador en clase, qué mostrar en cada unidad, armar laboratorios de diagnóstico y desafíos de diseño VLSM, y formato de los archivos.",
    "guia-ia": "Cómo pedirle a una IA (ChatGPT, Claude, Gemini) que arme una red, un laboratorio o un desafío VLSM para OpenRedLab, con el esquema JSON del formato.",
}

ESTILO = """
:root{--fondo:#f7f9fb;--panel:#ffffff;--texto:#14181f;--tenue:#5a6472;--borde:#c9d1dc;--acento:#1a5fb4;--cabecera:#13355e}
@media (prefers-color-scheme:dark){:root{--fondo:#070b12;--panel:#0f172a;--texto:#f1f5f9;--tenue:#94a3b8;--borde:#27344b;--acento:#22d3ee;--cabecera:#0b1220}}
body{margin:0;background:var(--fondo);color:var(--texto);font:16px/1.6 system-ui,'Segoe UI',Roboto,Arial,sans-serif}
nav{background:var(--cabecera);padding:10px 16px}
nav a{color:#fff;margin-right:18px;font-size:14px}
main{max-width:860px;margin:0 auto;padding:8px 16px 48px}
h1,h2,h3{line-height:1.25;text-wrap:balance}
h1{font-size:1.7rem}
h2{font-size:1.35rem;margin-top:2em;border-bottom:1px solid var(--borde);padding-bottom:4px}
h3{font-size:1.1rem;margin-top:1.6em}
a{color:var(--acento);overflow-wrap:anywhere}
img{display:block;max-width:100%;height:auto;margin:14px 0;border:1px solid var(--borde);border-radius:8px}
.tabla{overflow-x:auto}
table{border-collapse:collapse;width:100%;margin:12px 0;font-size:.94rem}
th,td{border:1px solid var(--borde);padding:6px 10px;text-align:left;vertical-align:top}
th{background:var(--panel)}
code{overflow-wrap:anywhere;font:.9em ui-monospace,Consolas,monospace;background:var(--panel);border:1px solid var(--borde);border-radius:4px;padding:0 4px}
pre{background:var(--panel);border:1px solid var(--borde);border-radius:8px;padding:10px 12px;overflow-x:auto}
pre code{border:0;padding:0;background:none}
blockquote{margin:12px 0;padding:2px 16px;background:var(--panel);border-left:4px solid var(--acento);border-radius:0 8px 8px 0}
hr{border:0;border-top:1px solid var(--borde);margin:32px 0}
footer{color:var(--tenue)}
@media print{nav{display:none}body{background:#fff;color:#000;font-size:11pt}img,table,pre,blockquote{break-inside:avoid}}
""".strip()


def ancla(titulo, usadas):
    """La misma ancla que arma GitHub, así el índice sirve en los dos lugares."""
    base = re.sub(r"[^\w\- ]", "", titulo.strip().lower()).replace(" ", "-")
    nueva, n = base, 0
    while nueva in usadas:
        n += 1
        nueva = base + "-" + str(n)
    usadas.add(nueva)
    return nueva


def destino(url):
    """Los enlaces entre guías apuntan a las páginas; las carpetas, al repositorio."""
    for guia in GUIAS:
        if url == guia + ".md" or url.startswith(guia + ".md#"):
            return url.replace(".md", ".html", 1)
    if url.startswith("../") and url.endswith("/"):
        return REPO + "/tree/main/" + url[3:]
    return url


def en_linea(texto):
    codigos = []

    def guardar(m):
        codigos.append("<code>" + html.escape(m.group(1), quote=False) + "</code>")
        return "\x00%d\x00" % (len(codigos) - 1)

    t = re.sub(r"`([^`]+)`", guardar, texto)
    t = html.escape(t, quote=False)
    t = re.sub(r"!\[([^\]]*)\]\(([^)\s]+)\)",
               lambda m: '<img src="%s" alt="%s" loading="lazy">' % (m.group(2), m.group(1).replace('"', "&quot;")), t)

    def enlace(m):
        url = destino(m.group(2))
        afuera = ' target="_blank" rel="noopener"' if url.startswith("http") else ""
        return '<a href="%s"%s>%s</a>' % (url, afuera, m.group(1))

    t = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", enlace, t)
    t = re.sub(r"(?<![\"=>/])(https://[^\s<)*]+[^\s<)*.,;:])", r'<a href="\1" target="_blank" rel="noopener">\1</a>', t)
    t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
    t = re.sub(r"(?<!\*)\*(?![\s*])(.+?)(?<![\s*])\*(?!\*)", r"<em>\1</em>", t)
    return re.sub(r"\x00(\d+)\x00", lambda m: codigos[int(m.group(1))], t)


def celdas(linea):
    partes = re.split(r"(?<!\\)\|", linea.strip())[1:-1]
    return [p.strip().replace("\\|", "|") for p in partes]


def controlar(lineas, nombre):
    """Detiene ante lo que se convertiría mal en silencio, fuera de los bloques de código."""
    en_codigo = False
    for linea in lineas:
        if linea.startswith("```"):
            en_codigo = not en_codigo
        elif en_codigo or not linea.strip() or linea.startswith("<!--"):
            continue
        elif linea[0].isspace():
            raise SystemExit(nombre + ": renglón sangrado (no hay listas anidadas ni renglones de continuación): " + linea.strip()[:60])
        elif linea.startswith("####"):
            raise SystemExit(nombre + ": sólo hay títulos hasta el tercer nivel: " + linea[:60])
        elif linea.startswith("|") and not linea.rstrip().endswith("|"):
            raise SystemExit(nombre + ": fila de tabla sin la barra final: " + linea[:60])


def bloques(lineas, usadas, nombre):
    controlar(lineas, nombre)
    salida, i = [], 0
    while i < len(lineas):
        linea = lineas[i]
        if not linea.strip() or linea.startswith("<!--"):
            # Las marcas en comentario (por ejemplo, las de la tabla generada) no se publican.
            i += 1
        elif linea.startswith("```"):
            fin = i + 1
            while fin < len(lineas) and not lineas[fin].startswith("```"):
                fin += 1
            if fin == len(lineas):
                raise SystemExit(nombre + ": hay un bloque de código sin cerrar.")
            salida.append("<pre><code>" + html.escape("\n".join(lineas[i + 1:fin]), quote=False) + "</code></pre>")
            i = fin + 1
        elif re.match(r"#{1,3} ", linea):
            nivel = len(linea) - len(linea.lstrip("#"))
            titulo = linea[nivel + 1:].strip()
            salida.append('<h%d id="%s">%s</h%d>' % (nivel, ancla(titulo, usadas), en_linea(titulo), nivel))
            i += 1
        elif linea.strip() == "---":
            salida.append("<hr>")
            i += 1
        elif linea.startswith(">"):
            dentro = []
            while i < len(lineas) and lineas[i].startswith(">"):
                dentro.append(re.sub(r"^> ?", "", lineas[i]))
                i += 1
            salida.append("<blockquote>\n" + bloques(dentro, usadas, nombre) + "\n</blockquote>")
        elif linea.startswith("|"):
            filas = []
            while i < len(lineas) and lineas[i].startswith("|"):
                filas.append(lineas[i])
                i += 1
            if len(filas) < 2 or not re.match(r"^\|[\s:|-]+\|$", filas[1].strip()):
                raise SystemExit(nombre + ": tabla sin fila de separación: " + filas[0][:60])
            cab = "".join("<th>" + en_linea(c) + "</th>" for c in celdas(filas[0]))
            cuerpo = "\n".join("<tr>" + "".join("<td>" + en_linea(c) + "</td>" for c in celdas(f)) + "</tr>" for f in filas[2:])
            salida.append('<div class="tabla"><table>\n<thead><tr>%s</tr></thead>\n<tbody>\n%s\n</tbody>\n</table></div>' % (cab, cuerpo))
        elif re.match(r"(-|\d+\.) ", linea):
            etiqueta = "ul" if linea.startswith("- ") else "ol"
            marca = r"- " if etiqueta == "ul" else r"\d+\. "
            if etiqueta == "ol" and not linea.startswith("1. "):
                raise SystemExit(nombre + ": una lista numerada empieza en 1 y va sin líneas en blanco: " + linea[:60])
            items = []
            while i < len(lineas) and re.match(marca, lineas[i]):
                items.append("<li>" + en_linea(re.sub("^" + marca, "", lineas[i])) + "</li>")
                i += 1
            salida.append("<%s>\n%s\n</%s>" % (etiqueta, "\n".join(items), etiqueta))
        elif re.match(r"\s+(-|\*|\d+\.) ", linea) or linea.startswith(("#", "* ")) or re.match(r"<[a-zA-Z/!]", linea):
            raise SystemExit(nombre + ": formato que las páginas no entienden: " + linea[:60])
        else:
            parrafo = []
            while i < len(lineas) and lineas[i].strip() and not re.match(r"(```|#{1,3} |>|\||- |\d+\. |---$|<!--)", lineas[i]):
                parrafo.append(lineas[i])
                i += 1
            salida.append("<p>" + en_linea(" ".join(parrafo)) + "</p>")
    return "\n".join(salida)


def autoprueba():
    """Casos que el conversor tiene que entender o rechazar. Devuelve los que fallan."""
    def probar(texto):
        try:
            return bloques(texto.split("\n"), set(), "prueba")
        except SystemExit:
            return None

    rechazar = {
        "renglón sangrado en una lista": "1. uno\n   sigue\n2. dos",
        "lista numerada cortada por una línea en blanco": "1. uno\n\n2. dos",
        "fila de tabla sin cerrar": "| a | b |\n|---|---|\n| 1 | 2",
        "lista anidada después de un párrafo": "texto\n  - anidada",
        "título de cuarto nivel después de un párrafo": "texto\n#### cuatro",
        "bloque de código sin cerrar": "```\nx",
    }
    entender = {
        "lista numerada": ("1. uno\n2. dos", "<ol>\n<li>uno</li>\n<li>dos</li>\n</ol>"),
        "tabla": ("| a |\n|---|\n| **1** |", "<td><strong>1</strong></td>"),
        "código sangrado": ("```\n  {\n#### \n```", "<pre><code>  {\n#### </code></pre>"),
        "enlace entre guías": ("[g](guia-docente.md#x)", 'href="guia-docente.html#x"'),
        "texto con etiquetas": ("a <b> `<i>`", "a &lt;b&gt; <code>&lt;i&gt;</code>"),
        "marca en comentario pegada a un párrafo": ("texto\n<!-- marca -->\n\notro", "<p>texto</p>\n<p>otro</p>"),
    }
    fallan = [nombre for nombre, texto in rechazar.items() if probar(texto) is not None]
    return fallan + [nombre for nombre, (texto, parte) in entender.items() if parte not in (probar(texto) or "")]


def pagina(texto, nombre):
    """La página completa de una guía, a partir de su Markdown (con fines de línea \\n)."""
    cuerpo = bloques(texto.split("\n"), set(), nombre)
    titulo = re.search(r"^# (.+)$", texto, re.MULTILINE)
    titulo_pagina = html.escape(titulo.group(1) if titulo else nombre)
    descripcion = html.escape(DESCRIPCIONES[nombre])
    direccion = SITIO + "docs/" + nombre + ".html"
    otras_guias = "".join('<a href="%s.html">%s</a>' % (g, TITULOS[g]) for g in GUIAS if g != nombre)
    return "\n".join([
        "<!doctype html>",
        "<!-- Generado desde %s.md por herramientas/ensamblar.py: no editar a mano. -->" % nombre,
        '<html lang="es">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>" + html.escape(titulo.group(1) if titulo else nombre, quote=False) + "</title>",
        '<meta name="description" content="%s">' % descripcion,
        '<link rel="canonical" href="%s">' % direccion,
        '<meta property="og:type" content="article">',
        '<meta property="og:site_name" content="OpenRedLab">',
        '<meta property="og:locale" content="es_AR">',
        '<meta property="og:title" content="%s">' % titulo_pagina,
        '<meta property="og:description" content="%s">' % descripcion,
        '<meta property="og:url" content="%s">' % direccion,
        '<meta property="og:image" content="%s">' % IMAGEN,
        '<meta name="twitter:card" content="summary_large_image">',
        '<link rel="icon" href="../img/favicon.ico">',
        "<style>",
        ESTILO,
        "</style>",
        "</head>",
        "<body>",
        '<nav><a href="../index.html">Abrir el simulador</a>%s</nav>' % otras_guias,
        "<main>",
        cuerpo,
        "</main>",
        "</body>",
        "</html>",
        ""])
