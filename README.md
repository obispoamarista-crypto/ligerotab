# Ligerotab

Extensión que bloquea anuncios, rastreadores y ventanas emergentes, y duerme las pestañas inactivas para liberar memoria.

## Instalar

**Chrome, Edge, Brave, Opera, Vivaldi** (Chromium 122 o posterior)
1. Descomprime `ligerotab-chromium.zip` en una carpeta que no vayas a borrar.
2. Abre `chrome://extensions` (en Edge, `edge://extensions`) y activa el **Modo de desarrollador**.
3. Pulsa **Cargar descomprimida** y elige la carpeta.
4. Desactiva otros bloqueadores: dos a la vez gastan más y pueden romper páginas.

**Firefox** (128 o posterior)
1. Abre `about:debugging#/runtime/this-firefox`.
2. Pulsa **Cargar complemento temporal** y elige `ligerotab-firefox.zip`.

Firefox la retira al cerrarse. Para dejarla fija hay que firmarla en addons.mozilla.org.

**Safari**: no hay paquete. Exige convertirla con Xcode en un Mac, y Safari no permite a las extensiones dormir pestañas.

## Ahorro máximo

Interruptor opcional del panel. No descarga imágenes, vídeos ni fuentes, pide versiones ligeras a los sitios y duerme las pestañas a los 2 minutos. Cada sitio puede conservar sus imágenes y vídeos.

Medido con `node tests/medir.mjs 20` en Chromium con páginas simuladas: las 20 pestañas dormidas liberaron el 96 % de lo que ocupaban (71 % del navegador entero), y una portada de peso mediano sin anuncios pasó de 1.990 a 801 KB (60 % menos). No reduce el vídeo de YouTube y similares, que llega por otra vía.

## Muchas pestañas a la vez

Hay un máximo de pestañas despiertas (de fábrica, solo la visible; ajustable). Las que se abren de golpe por encima de él quedan en espera: solo se descarga su HTML, para tener dirección y título, y se cargan al entrar. Las demás duermen tras el tiempo elegido (5 segundos, 1 minuto de fábrica, y hasta 2 horas); con un máximo mayor que uno, también se duerme la menos usada que sobre, salvo las protegidas. Medido con `node tests/rafaga.mjs 100 10` y `100 0` (páginas simuladas): 1.042 MB frente a 5.813 MB.

En ahorro máximo, YouTube y los bancos de imágenes y vídeo conocidos conservan sus imágenes; la lista se edita en Ajustes.

## Desarrollo

```
npm install
npm run filtros          # descarga las listas más recientes
npm run build            # genera dist/chromium y dist/firefox
npm test                 # pruebas del compilador de filtros
npm run test:navegador   # pruebas en Chromium (variable CHROME = ruta del ejecutable)
node tests/capturas.mjs <carpeta>   # imágenes de la ficha de la tienda
```

Si `Cargar descomprimida` rechaza una expresión regular tras actualizar las listas, ejecuta `node scripts/check-regex.mjs` y vuelve a compilar.

- `filtros/ligero.txt`: filtros propios, para lo que las listas públicas no cubren.
- `scripts/`: convierte las listas a reglas del navegador, filtros por sitio y scriptlets.
- `src/blocking.js`, `src/memory.js`: el bloqueo y el ahorro de memoria.
- `src/content.js`: lo único que corre en todas las páginas.

## Límites conocidos

- Los filtros van dentro del paquete: se renuevan al publicar una versión nueva, no a diario.
- La primera visita a un sitio que necesita scriptlets puede llegar tarde a los anuncios incrustados en la página. Desde la segunda se aplican antes de que cargue. Esos sitios (máximo 400) se guardan solo en el equipo, y nunca los visitados en privado.
- Una pestaña abierta antes de instalar Ligerotab no duerme hasta recargarla, porque no se sabe si tiene texto sin enviar.
- YouTube puede tardar varios segundos en empezar un vídeo cuando detecta un bloqueador; pasa con cualquiera, no solo con Ligerotab.
- Un vídeo en pausa puede volver al principio si su pestaña se durmió.
- Se omiten los filtros que abren contenido de pago, porque la Chrome Web Store lo prohíbe (`opensPaywall` en `scripts/parse.mjs`).
- Se omiten los filtros que Manifest V3 no permite expresar (el recuento está en `info.json`).

## Licencia

GPL-3.0. Incluye funciones y recursos de [uBlock Origin](https://github.com/gorhill/uBlock) (Raymond Hill) y filtros de EasyList, EasyPrivacy, uBlock Origin y AdGuard; detalle en `AVISOS.txt`. Privacidad: `PRIVACIDAD.md`.
