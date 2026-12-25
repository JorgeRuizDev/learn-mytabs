# 08 · Estado del fork y seguimiento

[Alcance](01-alcance.md) · [Requisitos](03-requisitos.md) · [Datos](04-datos.md) · [Pruebas](05-criterios-aceptacion.md) · [Decisiones pendientes](06-preguntas-abiertas.md) · [Plan por fases](09-plan-fases.md)

**Base comparada** · Fork de [It's MyTabs](https://github.com/louislam/its-mytabs) 1.8.0, commit `2e2e4b9`, revisado el 25 de diciembre de 2026.

**Método** · Lectura del código para lo que no lleva fecha. Lo atribuido a alphaTab está por validar con la obra M.

**Actualizado el 26 de diciembre de 2026** · Fases 0 y 1 implementadas en la rama `fase-1-ensayo-preciso`. Los casos con fecha se ejecutaron en Chromium con la obra A, en el sintetizador de alphaTab salvo que se diga otra cosa. Faltan Firefox y WebKit.

## Resumen

| Prioridad | ✅ Hecho | 🟡 Parcial | ❌ Falta | ⚪ Sin medir |
|---|---|---|---|---|
| Imprescindible | 8 | 22 | 31 | 2 |
| Deseable | 0 | 7 | 10 | 1 |
| Futuro | 0 | 0 | 5 | 0 |
| **Total** | 8 | 29 | 46 | 3 |

El fork es un **reproductor** de tablaturas: importa, dibuja, suena y sincroniza con audio o YouTube. Faltan por completo el **editor** y las versiones, la **práctica con micrófono**, los **cues** y el proyecto portable **.gpc**. La biblioteca y la mezcla están a medias.

## Defectos corregidos de la base

Corregidos en la fase 0, cada uno con su prueba.

| ID | Defecto | Prueba | Requisito |
|---|---|---|---|
| B1 | Con audio o vídeo, la cuenta usaba 120 BPM si el compás de inicio no contenía un cambio de tempo. En 6/8 contaba seis negras. | [count-in_test.ts](../test/count-in_test.ts), [practice_test.ts](../test/practice_test.ts) | R14 |
| B2 | Reanudar una pausa repetía la cuenta. | [practice_test.ts](../test/practice_test.ts), [practice.spec.ts](../frontend/e2e/practice.spec.ts) | R14 |
| B3 | El volumen de pista volvía a mostrar 100 al reabrir la lista. | [practice.spec.ts](../frontend/e2e/practice.spec.ts) | R57 |
| B4 | Los atajos actuaban mientras se escribía en un campo del reproductor. | [practice_test.ts](../test/practice_test.ts), [practice.spec.ts](../frontend/e2e/practice.spec.ts) | N04 |

## Diferencias de planteamiento

Las specs se escribieron antes de elegir este fork. La plataforma y la tecnología ya están decididas: se mantiene la base del fork. El resto está pendiente en [06](06-preguntas-abiertas.md#decisiones-que-abre-el-fork).

| Tema | Specs | Fork | Decisión |
|---|---|---|---|
| Plataforma | Web sin servidor, datos en el navegador | Servidor Deno con datos en disco y cuenta de usuario opcional, desactivada por defecto | Q39 · Se mantiene el fork |
| Tecnología | Svelte, Vite y TypeScript | Vue 3, Vite y Deno, con parte del código en JavaScript | Q32 · Se mantiene el fork |
| Documento | Modelo musical propio y versionado | Archivo original más `config.json` | Q40 |
| Compartir | Sin publicación remota | Enlace público opcional por tablatura | Q41 |
| Idioma | Sin definir (specs en español) | Inglés, con vue-i18n apenas usado | Q42 |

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
| R01 | 🟡 Parcial | Búsqueda por título o artista sin distinguir mayúsculas. | Ignorar acentos. Nombre de arreglo, instrumentos y tipo para separar homónimos. |
| R02 | 🟡 Parcial | Estado vacío y limpiar texto. Alta accesible desde la barra. | Filtros de instrumento, afinación y nivel. Recuperar consulta y posición al volver. |
| R03 | ❌ Falta | Solo agrupa la lista por artista (ajuste). | Página de artista, afinación personalizada y elección de pista. |
| R04 | 🟡 Parcial | Favoritos y columna de abiertos recientemente. | Orden seleccionable y búsqueda dentro de favoritos y creaciones. |
| R05 | ❌ Falta | — | Listas completas. |
| R06 | 🟡 Parcial | Alta desde plantilla vacía de guitarra o bajo, edición de título y artista, borrado con confirmación a `tabs/deleted`. | Métrica, tempo y arreglo en el alta. Duplicar. Recuperar lo borrado desde la interfaz. |
| R07 | ✅ Hecho | alphaTab dibuja la tablatura del archivo con ritmo, técnicas, secciones y cambios de compás. | Validar con la obra M, en especial cejilla y legibilidad. |
| R08 | 🟡 Parcial | Tablatura, partitura, ambas u horizontal, desde Ajustes. Batería en partitura. | Cambio desde el reproductor sin perder la posición. Leyenda de batería. |
| R09 | 🟡 Parcial | Cifrado y letra incluidos en el archivo, dibujados por alphaTab. | Hoja de solo acordes, diagramas propios y simplificación. |
| R10 | ❌ Falta | — | Todo. |

### Transporte y ensayo

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R11 | ✅ Hecho | Clic sitúa, doble clic inicia. Salto por compás y sección, reanudar, volver al comienzo y parada al final. CA-R11 aprobado el 26-12-2026. | — |
| R12 | ✅ Hecho | El desplazamiento manual detiene el seguimiento sin cortar el sonido y un botón vuelve al pulso actual. CA-R12 aprobado el 26-12-2026. | — |
| R13 | ✅ Hecho | Selección de compases completos con tiradores, campos y teclado. Salir del bucle no salta de posición. CA-R13 aprobado el 26-12-2026. | Confirmar la granularidad (Q05). Las repeticiones escritas dentro del bucle suenan como están escritas (R33). |
| R14 | ✅ Hecho | 0–8 compases, vueltas sin cuenta, heredadas o propias, contador visible y cancelación, con todas las fuentes. CA-R14 y el caso de 75 % con cuenta por vuelta aprobados el 26-12-2026. También comprobado con audio. | Confirmar la cuenta de 6/8, 9/8 y 12/8, ahora en negras con puntillo y corcheas opcionales (Q07). Comprobar con YouTube. |
| R15 | 🟡 Parcial | Metrónomo de alphaTab con síntesis. Con audio o vídeo explica por qué no está disponible. | Metrónomo con audio o vídeo. |
| R16 | ✅ Hecho | Porcentaje, BPM escrito y efectivo, pasos de un BPM y restablecer, guardado por tablatura. CA-R16 aprobado el 26-12-2026. | La altura la conserva el sintetizador de alphaTab. No se ha medido el sonido. |
| R17 | 🟡 Parcial | Transpone la escucha hasta 12 semitonos, sin cambiar la escritura ni la batería. Solo con síntesis. | Transponer la presentación y comprobar digitaciones. |
| R18 | 🟡 Parcial | Elegir pista, volumen, solo y silencio por pista. | Volumen y silencio generales, varios solos y restaurar mezcla. Al tocar batería se recarga la obra. |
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
| R39 | 🟡 Parcial | Audio propio (mp3, ogg, flac, m4a) con desfase simple o puntos de sincronía. Vuelve a síntesis si no encuentra la fuente. | Editor visual de anclajes e invalidación al cambiar la estructura. |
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
| R54 | 🟡 Parcial | Varios vídeos por tablatura, reproductor oficial y sincronía simple o por puntos escritos en texto. | Marcar pulsos sobre el vídeo, validar el mapa y rechazar puntos no crecientes. |
| R55 | ❌ Falta | El metrónomo se desactiva con vídeo. | Todo. |
| R56 | 🟡 Parcial | Cuenta configurable y selección repetida con audio o vídeo. | Avisos, micrófono y verificación de la posición real antes de contar. |

### Mezcla y portabilidad

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R57 | 🟡 Parcial | Volumen numérico por pista (0–1000 %), conservado al silenciar, usar solo y reabrir la lista. | Límite 0–100, guardar por arreglo y restablecer. |
| R58 | ❌ Falta | Solo existe el volumen por pista. | Niveles de metrónomo, avisos y maestro. |
| R59 | ❌ Falta | — | Todo. |
| R60 | ❌ Falta | — | Todo. |
| R61 | ❌ Falta | — | Todo. |
| R62 | ❌ Falta | — | Todo. |
| R63 | ❌ Falta | — | Todo. |
| R64 | ❌ Falta | — | Todo. |
| R65 | ❌ Falta | — | Todo. |

### Calidad de lectura e instrumentos

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| R66 | 🟡 Parcial | Síntesis de alphaTab con el banco SONiVOX incluido (`sonivox.sf2`). | Preparación sin red, aviso de ausencia y panorama. Valorar la calidad del banco. |
| R67 | 🟡 Parcial | Usa los programas del archivo y muestra el instrumento si la pista no tiene nombre. | Catálogo, preescucha, asignación y sustituciones. |
| R68 | 🟡 Parcial | Partitura a lo ancho, adaptada a la ventana, con barra fija de transporte y pistas. Salto por secciones. | Comprobar CA-R68 con M. |

### No funcionales

| ID | Estado | Lo que hay en el fork | Lo que falta |
|---|---|---|---|
| N01 | 🟡 Parcial | Funciona con servidor en el propio equipo, sin internet salvo YouTube y la descarga del modelo de IA. | Ensayar sin conexión con el servidor, con recursos ya preparados. Ver Q39. |
| N02 | ✅ Hecho | Escribe aparte y sustituye al terminar. Un `config.json` ilegible no se sobrescribe. CA-N02 aprobado el 26-12-2026 cortando el proceso, con error de disco y con archivo incompleto. | — |
| N03 | ⚪ Sin medir | Referencia de la cuenta: entre el primer clic y el inicio pasan 4,01 s de 4 previstos (tres medidas, 26-12-2026). Con cuenta en cada vuelta, cada vuelta de 8 s se alarga unos 0,1 s. | Medir cursor y ataque, y la deriva del bucle. |
| N04 | 🟡 Parcial | Atajos de transporte, bucle, cuenta, metrónomo y velocidad, con lista en Opciones. Los campos y los controles con foco reciben antes sus teclas. Solo y silencio enfocables. | Recorrido básico completo por teclado, incluida la partitura. |
| N05 | ⚪ Sin medir | Filtro en el navegador sobre la lista completa. | Medir con 10 000 arreglos. |
| N06 | 🟡 Parcial | El archivo musical no se altera al ensayar. Los ajustes van aparte. | Aplicarlo al guardar ediciones, cuando existan. |
| N07 | 🟡 Parcial | Lista de extensiones y lectura previa en el navegador. | Límite y validación del contenido en el servidor. |
| N08 | 🟡 Parcial | Estilos para móvil y escala de partitura. | Comprobar zoom del 200 % y ventana estrecha. |
| N09 | ❌ Falta | — | Depende de R44–R48. |
| N10 | ❌ Falta | — | Depende de R44. |
| N11 | ❌ Falta | — | Depende de R44–R48. |
| N12 | ❌ Falta | — | Depende de R55. |
| N13 | ✅ Hecho | Reproductor oficial. La separación por IA solo admite archivos subidos. | Validar visibilidad en móvil y con la barra autoocultable. |
| N14 | 🟡 Parcial | Uso en pestaña. Pruebas configuradas para Chromium, Firefox y WebKit. | Preparación sin conexión, instalación y gestión de cuota. |
| N15 | ❌ Falta | El reproductor se carga aparte. | La biblioteca importa alphaTab a través de `zod.ts` y las páginas de alta y ajustes. Medir después. |
| N16 | ⚪ Sin medir | — | Medir con 16 pistas y 500 compases. |
| N17 | 🟡 Parcial | Transporte, mapa de compases, velocidad, mezcla y atajos en `frontend/src/practice`, con pruebas sin navegador que citan su requisito. | Extender la relación entre pruebas y requisitos. `Tab.vue` conserva las fuentes de audio y vídeo. |
| N18 | ❌ Falta | — | Todo. |

## Cómo mantener este documento

Al terminar un cambio, actualizar aquí la fila del requisito y la columna Fork de [03](03-requisitos.md). ✅ indica que el código cubre el requisito. Cuando se ejecute su caso CA, anotar en la fila la fecha y el resultado.

**Documento ausente.** Varias specs enlazan un plan técnico `07-stack-web.md` que no está en el repositorio. Si se recupera, adaptarlo a la base decidida en Q32 y Q39. Lo que proponga sobre Svelte o una web sin servidor queda sin efecto.
