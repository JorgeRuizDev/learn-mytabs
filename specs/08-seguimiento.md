# 08 · Estado del fork y seguimiento

[Alcance](01-alcance.md) · [Requisitos](03-requisitos.md) · [Datos](04-datos.md) · [Pruebas](05-criterios-aceptacion.md) · [Decisiones pendientes](06-preguntas-abiertas.md) · [Plan por fases](09-plan-fases.md)

**Base comparada** · Fork de [It's MyTabs](https://github.com/louislam/its-mytabs) 1.8.0, commit `2e2e4b9`, revisado el 25 de diciembre de 2026.

**Método** · Lectura del código para lo que no lleva fecha. Lo atribuido a alphaTab está por validar con la obra M.

**Actualizado el 26 de diciembre de 2026** · Fases 0 a 3 implementadas en la rama `fase-1-ensayo-preciso` y fase 4 en `fase-4-grabaciones-y-video`. Fase 5 implementada sobre `develop`. Los casos con fecha se ejecutaron en Chromium con la obra A, en el sintetizador de alphaTab salvo que se diga otra cosa. Faltan Firefox y WebKit.

## Fase 3 · Implementación y validación

La vista de ensayo permite cambiar la notación, el zoom y los compases por línea, consultar la leyenda de percusión y ver el recorrido de las repeticiones. La selección de uno o dos pentagramas requiere una pista con dos pentagramas originales. El sintetizador genera una ruta lineal para el bucle de ensayo y conserva la escritura. La vista consulta los nombres del banco Sonivox.

La importación y la sustitución muestran pistas, afinaciones, programas, estructura y advertencias antes de confirmar. El navegador y el servidor validan la partitura en procesos de trabajo con un plazo de 15 segundos. Los límites son 16 MiB de archivo, 64 MiB declarados al descomprimir, 64 pistas, 10 000 compases y 500 000 notas o pulsos. El servidor comprueba también el directorio y los CRC del ZIP de los .gp. Se detectan repeticiones abiertas y saltos sin destino. La vista incluye una tabla de técnicas y la advertencia de efectos que el importador podría omitir.

**Obra M** · `frontend/e2e/study.ts` genera un .gp con el exportador GP7 de alphaTab 1.8.4. La relación independiente de `test/score-view_test.ts` comprueba programas 27, 30, 33, batería y piano 0, y 88, 48, 88, 88 y 88 + 48 notas por pentagrama. Secciones en 1, 9 y 17. Diez compases reproducidos a 120 BPM, ocho a 100 y ocho de 3/4 a 90. Duración prevista de 55,2 s. El recorrido empieza 1, 2, 3, 1, 2, 4 y continúa hasta 24.

**Pruebas** · Compilación de producción y 66 pruebas Deno de `test`, `backend/no_login_test.ts` y `backend/tab_test.ts`. Chromium verificó la cancelación y confirmación de alta y sustitución, el cambio de notación sin perder el pulso, la leyenda, los dos pentagramas, el zoom persistente y el recorrido lineal. La prueba de ensayo del puente comprobó solo de bajo, vuelta a la mezcla, bucle 9–10 al 75 %, entrada, metrónomo, cambio de pista durante la reproducción y recuperación de la pista al reabrir. La selección temporal se mantiene al cambiar de pista.

**Primeras mediciones** · Intel Core i5-8600K, Sonivox SF2, síntesis sin dispositivo de salida a 44,1 kHz. Las cinco pistas de M dieron señal por separado al 100 % y al 50 %. N03 registró 8 819 200 muestras por canal en 100 vueltas de un compás de 4/4 a 120 BPM, 199,982 s y 18,14 ms de adelanto. N16 generó diez minutos de 16 pistas y 500 compases en 9,14 s, sin bloques silenciosos de 64 muestras. El percentil 95 de 200 cambios internos de mezcla fue 0,04 ms. La suma de las 16 pistas alcanzó 3,03 en una muestra de los picos, con riesgo de saturación.

**Pendiente de aceptación** · Contrastar archivos guardados por Guitar Pro en cada versión, verificar las pérdidas de efectos desconocidos y comprobar la lectura visual completa. Las mediciones de síntesis requieren todavía la comparación de cursor y ataque con salida real y la latencia visible del control. El tramo sin red corresponde a la fase 12.

## Fase 4 · Implementación y validación

El metrónomo y la entrada funcionan sobre audio y vídeo. Una grabación se alinea con marcas: compás, vuelta, pulso y segundo. Entre dos marcas el clic sigue el tempo escrito, y fuera de ellas no suena.

| Archivo | Función |
|---|---|
| [sync-map.ts](../backend/sync-map.ts) | Lectura y validación de marcas y comparación del recorrido, iguales en servidor y navegador. |
| [media-click.ts](../frontend/src/practice/media-click.ts) | Clic que proyecta la posición de la grabación y se suspende si deja de ser fiable. |
| [media-source.ts](../frontend/src/practice/media-source.ts) y [youtube-source.ts](../frontend/src/practice/youtube-source.ts) | Audio, pista incluida en el archivo y YouTube. |
| [SyncEditor.vue](../frontend/src/components/SyncEditor.vue) | Marcar, corregir, escuchar y confirmar. |

**Decisiones** · El clic exige dos marcas o más. La sincronía simple mueve el cursor, pero no da clic. Las marcas avanzadas guardadas antes de esta fase se conservan y hay que confirmarlas una vez.

**Con el reproductor real** · Vídeo público `M7lc1UVf-VE`, que no tiene pulsos con los que comparar. Reproduce, cambia de velocidad, pausa, salta y se detiene al salir. La posición proyectada varió entre 9 y 16 ms en 4 s mientras el vídeo avanzaba. Es estabilidad, no el desfase que pide N12.

**Con un reproductor simulado** · CA-R54, CA-R55, la parte de CA-R56 sin avisos ni micrófono, y CA-N13. Los tiempos del vídeo son conocidos, así que comprueba la lógica y no la precisión de YouTube.

**Defectos corregidos** · Las marcas dentro de un compás perdían su posición. El vídeo seguía sonando al cambiar de fuente. Una velocidad rechazada se mostraba como aceptada. El fin del vídeo ignoraba el bucle. Sin conexión con YouTube la página esperaba sin fin. Al pulsar Play muy pronto, la carga del banco de sonidos pausaba la grabación y YouTube respondía con un error de vídeo no válido.

**Pendiente de aceptación** · CA-R54, CA-R55 y CA-N12 con un vídeo V propio y una referencia externa. Firefox y WebKit.

## Fase 5 · Implementación y validación

La fase se aplica a la biblioteca del navegador. La del servidor, que se retira en la fase 5 bis, conserva su pantalla y solo gana la búsqueda sin acentos.

| Archivo | Función |
|---|---|
| [catalog.ts](../frontend/src/library/catalog.ts) | Búsqueda, filtros, afinaciones y orden, sin dependencias. Pruebas en [catalog_test.ts](../test/catalog_test.ts). |
| [store.ts](../frontend/src/library/store.ts) | IndexedDB versión 2, con listas y papelera. Cada cambio se guarda entero o no se guarda. |
| [Library.vue](../frontend/src/pages/Library.vue) | Vistas de la biblioteca, artista, listas y papelera. |
| [shell.ts](../frontend/src/library/shell.ts) y [sw.js](../frontend/public/sw.js) | Reapertura de la biblioteca sin red. |

**Decisiones** · El nivel es manual y por pista (Q03). Un arreglo está una sola vez en cada lista, y quitar la estrella no lo saca de ellas (Q04). Al restaurar un arreglo de la papelera vuelve a su sitio en las listas. Pistas, niveles y nombre de arreglo viajan en el GPC y con la cuenta. Las listas y la papelera se quedan en el navegador.

**Canciones anteriores** · No tienen pistas indexadas. La biblioteca lo avisa y las lee al pulsar un botón, para no cargar el motor musical al abrirse.

**Pruebas** · [catalog.spec.ts](../frontend/e2e/catalog.spec.ts) ejecuta CA-R01 a CA-R06, CA-N05 y CA-N15 en Chromium. [library.spec.ts](../frontend/e2e/library.spec.ts) comprueba listas y papelera con una cuenta simulada.

**Pendiente** · Firefox y WebKit. Supabase real. El alta abre el reproductor hasta que exista el editor.

## Resumen

| Prioridad | ✅ Hecho | 🟡 Parcial | ❌ Falta | ⚪ Sin medir |
|---|---|---|---|---|
| Imprescindible | 19 | 18 | 24 | 2 |
| Deseable | 2 | 7 | 11 | 0 |
| Futuro | 0 | 0 | 5 | 0 |
| **Total** | 21 | 25 | 40 | 2 |

El fork es un **reproductor** de tablaturas: importa, dibuja, suena y sincroniza con audio o YouTube. Faltan por completo el **editor** y las versiones, la **práctica con micrófono**, los **cues** y el proyecto portable **.gpc**.

## Defectos corregidos de la base

Corregidos en la fase 0, cada uno con su prueba.

| ID | Defecto | Prueba | Requisito |
|---|---|---|---|
| B1 | Con audio o vídeo, la cuenta usaba 120 BPM si el compás de inicio no contenía un cambio de tempo. En 6/8 contaba seis negras. | [count-in_test.ts](../test/count-in_test.ts), [practice_test.ts](../test/practice_test.ts) | R14 |
| B2 | Reanudar una pausa repetía la cuenta. | [practice_test.ts](../test/practice_test.ts), [practice.spec.ts](../frontend/e2e/practice.spec.ts) | R14 |
| B3 | El volumen de pista volvía a mostrar 100 al reabrir la lista. | [practice.spec.ts](../frontend/e2e/practice.spec.ts) | R57 |
| B4 | Los atajos actuaban mientras se escribía en un campo del reproductor. | [practice_test.ts](../test/practice_test.ts), [practice.spec.ts](../frontend/e2e/practice.spec.ts) | N04 |

## Diferencias de planteamiento

La biblioteca local y la sincronización opcional ya están implementadas. El servidor heredado sigue disponible. Su retirada está pendiente en la [fase 5 bis](09-plan-fases.md#fase-5-bis). Las demás decisiones se recogen en [06](06-preguntas-abiertas.md#decisiones-que-abre-el-fork).

| Tema | Specs | Fork | Decisión |
|---|---|---|---|
| Plataforma | Web sin servidor, datos en el navegador | Servidor Deno con datos en disco y cuenta de usuario opcional, desactivada por defecto | Q39 · Web estática, IndexedDB y Supabase opcional |
| Tecnología | Svelte, Vite y TypeScript | Vue 3, Vite y Deno, con parte del código en JavaScript | Q32 · Vue 3 y Vite. Deno para desarrollo |
| Documento | Modelo musical propio y versionado | Archivo original más `config.json` | Q40 |
| Compartir | Sin publicación remota | Enlace público opcional por tablatura | Q41 |
| Idioma | Sin definir (specs en español) | Inglés, con vue-i18n apenas usado | Q42 |

## Mezcla dentro del sintetizador

alphaTab solo cambia en vivo el volumen y el silencio, de golpe y por canal MIDI, que comparten todas las pistas de batería. El panorama no lo ofrece. Por eso alphaTab arranca desde un worker propio.

| Archivo | Función |
|---|---|
| [mixer.ts](../frontend/src/practice/mixer.ts) | Reglas de la mezcla y guardado. Pruebas en [practice_test.ts](../test/practice_test.ts). |
| [track-bus.ts](../frontend/src/practice/track-bus.ts) | Ganancia y panorama por pista, con rampas. Pruebas en [track-bus_test.ts](../test/track-bus_test.ts) contra el sintetizador real, sin navegador. |
| [synth-worker.ts](../frontend/src/practice/synth-worker.ts) y [synth.ts](../frontend/src/practice/synth.ts) | Worker y mensajes desde la página. |

**Al actualizar alphaTab** hay que pasar `track-bus_test.ts`: usa partes internas de la versión 1.8.4.

## Funciones del fork que las specs no recogían

- Separación de bajo, batería y guitarra por IA en el servidor, y mezcla sin uno de ellos.
- Pista de acompañamiento incluida en el archivo de Guitar Pro.
- Enlaces públicos, con pista y audio elegidos en la dirección.
- Control remoto de reproducción por Socket.IO, con adaptador para MPC-HC.
- Colores por cuerda, cuatro tipos de cursor, vista horizontal, tonalidad e instrumento preferido.
- Bloqueo de suspensión de pantalla durante la reproducción.
- Distribución como imagen Docker y ejecutable de Windows. Modo demostración.

## Detalle por requisito

### Biblioteca y lectura

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R01 | ✅ Hecho | Búsqueda por título, artista, arreglo y carpeta sin distinguir mayúsculas ni acentos. Cada fila muestra arreglo, tipo e instrumentos. CA-R01 aprobado el 26-12-2026. | — |
| R02 | ✅ Hecho | Instrumento, afinación y nivel sobre la misma pista, con el nivel desconocido aparte. Limpiar filtros, vacío con alta y recuperación de consulta y posición al volver. El nivel se asigna por pista en la ficha. CA-R02 aprobado el 26-12-2026. | — |
| R03 | ✅ Hecho | Página de artista, afinación personalizada de 4 a 8 cuerdas con el orden indicado y acceso directo a cada pista que coincide. CA-R03 aprobado el 26-12-2026. | — |
| R04 | ✅ Hecho | Vistas de recientes, favoritos y creaciones propias, con búsqueda y orden por carpeta, título, artista, incorporación o apertura. CA-R04 aprobado el 26-12-2026. | — |
| R05 | ✅ Hecho | Crear, renombrar, ordenar y borrar listas. Añadir, mover y retirar referencias sin repetirlas. Un fallo no cambia nada y nombra lista y arreglo. CA-R05 aprobado el 26-12-2026. | Las listas no se sincronizan entre equipos ni viajan en el GPC. |
| R06 | ✅ Hecho | Alta con título, artista, arreglo, métrica, tempo y primera pista. Copia independiente. Papelera con recuperación, que avisa de las listas afectadas. CA-R06 aprobado el 26-12-2026. | Abrir en escritura cuando exista el editor (fase 9). |
| R07 | ✅ Hecho | alphaTab dibuja la tablatura del archivo con ritmo, técnicas, secciones y cambios de compás. | Validar con la obra M, en especial cejilla y legibilidad. |
| R08 | 🟡 Parcial | Tablatura, partitura, ambas u horizontal, desde Ajustes. Batería en partitura. | Cambio desde el reproductor sin perder la posición. Leyenda de batería. |
| R09 | 🟡 Parcial | Cifrado y letra incluidos en el archivo, dibujados por alphaTab. | Hoja de solo acordes, diagramas propios y simplificación. |
| R10 | ❌ Falta | — | Inferir acordes en posiciones sin cifrado y gestionar las propuestas. |

### Transporte y ensayo

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R11 | ✅ Hecho | Clic sitúa, doble clic inicia. Salto por compás y sección, reanudar, volver al comienzo y parada al final. CA-R11 aprobado el 26-12-2026. | — |
| R12 | ✅ Hecho | El desplazamiento manual detiene el seguimiento sin cortar el sonido y un botón vuelve al pulso actual. CA-R12 aprobado el 26-12-2026. | — |
| R13 | ✅ Hecho | Selección de compases completos con tiradores, campos y teclado. Salir del bucle no salta de posición. CA-R13 aprobado el 26-12-2026. | Confirmar la granularidad (Q05). Las repeticiones escritas dentro del bucle suenan como están escritas (R33). |
| R14 | ✅ Hecho | 0–8 compases, vueltas sin cuenta, heredadas o propias, contador visible y cancelación, con todas las fuentes. CA-R14 y el caso de 75 % con cuenta por vuelta aprobados el 26-12-2026. También comprobado con audio y con un reproductor de vídeo simulado. | Confirmar la cuenta de 6/8, 9/8 y 12/8, ahora en negras con puntillo y corcheas opcionales (Q07). |
| R15 | ✅ Hecho | Metrónomo con síntesis, audio y vídeo, con acento en el primer pulso. Con grabación necesita al menos dos marcas confirmadas y, si no, dice qué falta. CA-R15 aprobado el 26-12-2026 con audio: cuatro clics a 500 ms en 4 y tres a 667 ms en 5. | Medir los clics con el sintetizador. |
| R16 | ✅ Hecho | Porcentaje, BPM escrito y efectivo, pasos de un BPM y restablecer, guardado por tablatura. CA-R16 aprobado el 26-12-2026. | La altura la conserva el sintetizador de alphaTab. No se ha medido el sonido. |
| R17 | 🟡 Parcial | Transpone la escucha hasta 12 semitonos, sin cambiar la escritura ni la batería. Solo con síntesis. | Transponer la presentación y comprobar digitaciones. |
| R18 | ✅ Hecho | Cambio de pista en marcha sin recargar, también con batería. Volumen, varios solos y silencio por pista, volumen y silencio generales y restablecer mezcla. Cada fila dice por qué no se oye. CA-R18 aprobado el 26-12-2026. | — |
| R19 | ❌ Falta | Se muestra una sola pista. | Vista multipista. |
| R20 | ❌ Falta | — | Todo. |
| R21 | ❌ Falta | — | Todo. |
| R22 | 🟡 Parcial | Tema de partitura, escala, cursor, desplazamiento, barra autoocultable, compases por línea y compensación de latencia. Copia opcional en el servidor, salvo la latencia, que es de cada navegador. | Silencios agrupados y dinámica. Distinguir la latencia por salida de audio. |
| R23 | ❌ Falta | — | Todo. |

### Escritura, forma y versiones

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R24 | ❌ Falta | — | Todo. |
| R25 | ❌ Falta | — | Todo. |
| R26 | ❌ Falta | — | Todo. |
| R27 | ❌ Falta | — | Todo. |
| R28 | ❌ Falta | — | Todo. |
| R29 | 🟡 Parcial | Solo lectura: lo que alphaTab reconoce del archivo. | Escritura. |
| R30 | 🟡 Parcial | Solo lectura: técnicas del archivo dibujadas por alphaTab. | Escritura y tabla de qué técnicas suenan. |
| R31 | 🟡 Parcial | Solo lectura, igual que R30. | Escritura. |
| R32 | ❌ Falta | — | Todo. |
| R33 | 🟡 Parcial | alphaTab interpreta repeticiones y casillas del archivo. | Mostrar el recorrido y detectar rutas sin salida. |
| R34 | ❌ Falta | — | Todo. |
| R35 | ❌ Falta | — | Todo. |
| R36 | ❌ Falta | — | Todo. |
| R37 | ❌ Falta | Al sustituir el archivo, el anterior queda en disco con marca de tiempo. | Historial visible, notas, escucha y recuperación. |
| R38 | ❌ Falta | — | Todo. |

### Grabaciones e intercambio

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R39 | ✅ Hecho | Audio propio (mp3, ogg, flac, m4a) con editor de marcas, escucha previa y confirmación. Si cambia la estructura, señala el compás y detiene el clic. Sin el archivo conserva la partitura y ofrece síntesis. CA-R39 aprobado el 26-12-2026. | — |
| R40 | ❌ Falta | — | Todo. |
| R41 | 🟡 Parcial | Importa gp, gpx, gp3, gp4, gp5, musicxml y capx, varios a la vez. Sustituye conservando el archivo previo. | Vista previa de pistas y pérdidas, confirmación al sustituir y matriz de versiones verificadas. |
| R42 | ❌ Falta | — | Todo. |
| R43 | ❌ Falta | — | Todo. |

### Práctica guiada y sincronización

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R44 | ❌ Falta | — | Todo. |
| R45 | ❌ Falta | — | Todo. |
| R46 | ❌ Falta | La separación de pistas por IA puede aportar partes aisladas. | Todo el análisis y la correspondencia. |
| R47 | ❌ Falta | — | Todo. |
| R48 | ❌ Falta | — | Todo. |
| R49 | ❌ Falta | — | Todo. |
| R50 | ❌ Falta | — | Todo. |
| R51 | ❌ Falta | — | Todo. |
| R52 | ❌ Falta | — | Todo. |
| R53 | ❌ Falta | — | Todo. |
| R54 | 🟡 Parcial | Varios vídeos por tablatura, reproductor oficial, marcas sobre la marcha, tramos de tempo variable y rechazo de tiempos no crecientes. Las marcas valen solo para el recorrido con el que se confirmaron. CA-R54 pasa con un reproductor simulado. | CA-R54 con el vídeo V real. Guardar por versión, cuando existan. |
| R55 | 🟡 Parcial | Clic propio alineado con la posición y la velocidad reales. Se detiene en pausas, esperas y saltos y vuelve al alinearse. Muestra la velocidad que tiene el vídeo y explica bloqueo de inicio, vídeo no insertable y falta de conexión. CA-R55 pasa con un reproductor simulado. | CA-R55 con el vídeo V real. |
| R56 | 🟡 Parcial | Entrada, vueltas y A–B con audio o vídeo. Antes de contar comprueba que la grabación está en su sitio, y avisa si arranca tarde. Ocho clics de entrada y cuatro por vuelta, comprobado con un reproductor simulado. | Avisos (fase 6) y micrófono (fase 7). |

### Mezcla y portabilidad

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R57 | ✅ Hecho | De 0 a 100 % con deslizador, teclado o número. Rampas de 10 ms. Se guarda por arreglo y se restablece por fila o entero. CA-R57 aprobado el 26-12-2026: nivel, orden y reapertura en el navegador, y chasquidos medidos en la salida del sintetizador. | Escucha con auriculares (Q31). |
| R58 | 🟡 Parcial | Nivel de metrónomo y cuenta por arreglo, y maestro por dispositivo. Con audio solo actúan el maestro y el clic. YouTube conserva el volumen de su reproductor y solo se silencia. Medido 0,40 con pista al 50 % y maestro al 80 %. | Avisos, fase 6. |
| R59 | ❌ Falta | — | Todo. |
| R60 | ❌ Falta | — | Todo. |
| R61 | ❌ Falta | — | Todo. |
| R62 | ❌ Falta | — | Todo. |
| R63 | ❌ Falta | — | Todo. |
| R64 | ✅ Hecho | De −100 a +100 en marcha, con rampa, teclado y botón de centrar. Sustituye al panorama escrito en el archivo. CA-R64 aprobado el 26-12-2026: 1/0, 0,707/0,707 y 0/1 medidos en la salida del sintetizador, sin cortar notas ni el bucle. | Escucha con auriculares, altavoces y salida mono (Q38). |
| R65 | 🟡 Parcial | Se guarda por arreglo y pista en este navegador, y se restaura aunque el archivo se sustituya con otro orden de pistas. | Trasladar la mezcla y perfiles v1 y v2, fase 6. |

### Calidad de lectura e instrumentos

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R66 | 🟡 Parcial | Síntesis de alphaTab con el banco SONiVOX incluido (`sonivox.sf2`). | Preparación sin red, aviso de ausencia y panorama. Valorar la calidad del banco. |
| R67 | 🟡 Parcial | Usa los programas del archivo y muestra el instrumento si la pista no tiene nombre. | Catálogo, preescucha, asignación y sustituciones. |
| R68 | 🟡 Parcial | Partitura a lo ancho, adaptada a la ventana, con barra fija de transporte y pistas. Salto por secciones. | Aplicar la [distribución y los gestos de F04](02-flujos.md#barra-de-ensayo) y comprobar CA-R68 con M. |
| R69 | ❌ Falta | alphaTab expone direcciones de púa y rasgueo por golpe. | Resolver el patrón por compás y mostrar la guía sincronizada con acceso a la digitación. |
| R70 | ❌ Falta | El GPC v1 admite ajustes de ensayo. | Crear y asignar patrones y guardar sus definiciones y referencias en el GPC. |

### No funcionales

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| N01 | 🟡 Parcial | Funciona con servidor en el propio equipo, sin internet salvo YouTube y la descarga del modelo de IA. | Reabrir la web estática y ensayar sin red con recursos preparados. Ver Q39. |
| N02 | ✅ Hecho | Escribe aparte y sustituye al terminar. Un `config.json` ilegible no se sobrescribe. CA-N02 aprobado el 26-12-2026 cortando el proceso, con error de disco y con archivo incompleto. | — |
| N03 | ⚪ Sin medir | Referencia de la cuenta: entre el primer clic y el inicio pasan 4,01 s de 4 previstos (tres medidas, 26-12-2026). Con cuenta en cada vuelta, cada vuelta de 8 s se alarga unos 0,1 s. | Medir cursor y ataque, y la deriva del bucle. |
| N04 | 🟡 Parcial | Atajos de transporte, bucle, cuenta, metrónomo y velocidad, con lista en Opciones. Los campos y los controles con foco reciben antes sus teclas. Solo y silencio enfocables. | Añadir ayuda por control, atajos de configuración y acceso a ⋯. Verificar el recorrido por teclado, incluida la partitura. |
| N05 | ✅ Hecho | Índice preparado al abrir y 50 filas por tanda. CA-N05 aprobado el 26-12-2026 con 10 000 arreglos y 100 búsquedas en Chromium: percentil 95 de 82 ms en un Intel Core i5-8600K. | Acordar el equipo de referencia (Q14). |
| N06 | 🟡 Parcial | El archivo musical no se altera al ensayar. Los ajustes van aparte. | Aplicarlo al guardar ediciones, cuando existan. |
| N07 | 🟡 Parcial | Lista de extensiones y lectura previa en el navegador. | Verificar en el navegador los límites y la integridad de los archivos antes de retirar el servidor. |
| N08 | 🟡 Parcial | Estilos para móvil y escala de partitura. | Comprobar zoom del 200 % y ventana estrecha. |
| N09 | ❌ Falta | — | Depende de R44–R48. |
| N10 | ❌ Falta | — | Depende de R44. |
| N11 | ❌ Falta | — | Depende de R44–R48. |
| N12 | 🟡 Parcial | Suspende el clic si el error estimado supera 100 ms y registra cada tramo y su recuperación. En simulación, percentil 95 de 10 ms en 200 pulsos y recuperación tras un salto de 250 ms en menos de 1 s. | Medir con el vídeo V y una referencia externa. |
| N13 | ✅ Hecho | Reproductor oficial de 356 × 200, sin nada encima a 1280, 600 y 390 píxeles de ancho. Se detiene al cambiar de fuente. Sin conexión, el resto del ensayo sigue. La separación por IA solo admite archivos subidos. Comprobado el 26-12-2026. | Repetir CA-N13 con cues y micrófono. |
| N14 | 🟡 Parcial | Uso en pestaña. La biblioteca se reabre sin red. Pruebas configuradas para Chromium, Firefox y WebKit. | Preparar el ensayo sin conexión, instalación y gestión de cuota. |
| N15 | ✅ Hecho | Cada página se carga aparte. CA-N15 aprobado el 26-12-2026: 139,6 KiB de JS y CSS con Brotli, sin motor musical, vídeo ni banco de sonidos, y reapertura sin red desde alojamiento estático. | Con Supabase configurado se añade su cliente, sin medir. |
| N16 | ⚪ Sin medir | — | Medir con 16 pistas y 500 compases. |
| N17 | 🟡 Parcial | Transporte, mapa de compases, velocidad, mezcla, atajos, clic y fuentes de audio y vídeo en `frontend/src/practice`, con pruebas sin navegador que citan su requisito. | Extender la relación entre pruebas y requisitos. `Tab.vue` sigue siendo grande. |
| N18 | ❌ Falta | — | Todo. |

## Cómo mantener este documento

Al terminar un cambio, actualizar aquí la fila del requisito y la columna Fork de [03](03-requisitos.md). ✅ indica que el código cubre el requisito. Cuando se ejecute su caso CA, anotar en la fila la fecha y el resultado.

**Documento ausente.** Varias specs enlazan un plan técnico `07-stack-web.md` que no está en el repositorio. Si se recupera, adaptarlo a la base decidida en Q32 y Q39. La base elegida es Vue 3 con alojamiento estático y sincronización opcional.
