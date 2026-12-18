# Ruta Repositor (app del celular)

App web instalable (PWA) para los repositores. Funciona **sin internet**: todo queda guardado en el teléfono
y se manda a la oficina como archivo por WhatsApp. En GitHub va **solo el código**, sin datos de clientes.

## Fase 1 (esta versión)
- Cargar la ruta (archivo `ruta-NOMBRE.json` que va a generar Logicom App) o probar con datos de ejemplo.
- Ingreso con teléfono + PIN de 4 números (el PIN viaja como hash en el archivo de ruta).
- Ruta por día (lunes a sábado) y turno, con las horas pedidas en cada punto de venta.
- Marcar entrada y salida (hora del teléfono + GPS si está disponible, sin bloquear).
- No visitado: motivo + comentario + fecha.
- Resumen del día: visitas hechas, horas reales vs. pedidas, registros sin enviar.
- Enviar a la oficina: arma `registro-NOMBRE-FECHA-HHMM.json` y abre el menú de compartir (WhatsApp).
  El archivo lleva TODOS los registros que siguen en el teléfono; Logicom App no duplica (cada uno tiene `uid`).

- Días de empresa: lunes, miércoles y viernes (`oficina.dias` en la ruta). Si cae feriado (`feriados`), pasa al día
  hábil siguiente = lunes a viernes no feriado, nunca sábado ni domingo (lunes feriado → martes; viernes 25/12 → lunes 28/12,
  que ya era de empresa: queda uno solo). Misma regla que `rp_dia_empresa()` de Logicom App. Ese día la app avisa "🏢 Hoy venís a la empresa: enviá tu registro".
- **Mi jornada** (bloque violeta arriba de las visitas, solo en el día de hoy; el usuario de supervisión también la tiene desde `rr-v13`, pero solo se REGISTRA, ver más abajo):
  - Se piden **8:45** de lunes a viernes que no sean feriado (`jornada_min` en la ruta, si no viene 525). El sábado se registra pero no se exige.
    Lo que importa es el total del día; el corte del mediodía es opcional (o de corrido) y no cuenta.
  - Botones: ▶️ Empezar jornada (🏢 en la empresa los días de empresa, 🚗 en ruta los demás; debajo, uno chico para la otra opción:
    "🏢 Hoy me pidieron ir a la empresa" o "🚗 Hoy no voy a la empresa", sin observación) → 🚗 Salgo a la ruta (solo si arrancó en la empresa)
    → 🍽️ Corte del mediodía / ↩️ Vuelvo del corte (una sola vez en el día, opcional, en la empresa o en ruta: al volver queda donde estaba)
    → ⏹️ Terminar jornada. Cada marca guarda la hora al instante y el GPS después.
    Se ven las marcas (▶️ 08:00 🏢 · 🚗 09:30 · 🍽️ 13:00–14:00 · ⏹️ 17:45), el reloj de la jornada (sin el corte) y "↩️ Deshacer última marca"
    (deshace la marca más nueva; deshacer el inicio o el fin de una jornada ya enviada avisa que en la oficina queda la versión enviada
    hasta que se mande una nueva). No se puede deshacer la salida a la ruta ni la vuelta del corte si ya hay visitas marcadas después.
  - "▶️ Marcar entrada" en un cliente queda deshabilitado (con el motivo) si no empezó la jornada, si está en la empresa sin salir, en el corte o si ya terminó.
    "🚫 No" (no visitado) sigue andando. Con una visita abierta no se puede empezar el corte ni terminar la jornada.
  - Terminar: muestra Jornada H:MM de 8:45 · 🏢 Empresa · 🛒 Clientes · 🚗 Traslados y otros (mismo cálculo que Logicom App) y avisa
    si hay visitas fuera de la jornada (antes del inicio, después del fin o en el corte).
    Si el día se exige y faltan más de 5 minutos, la observación es obligatoria. Después se puede cambiar con "✏️ Observación".
  - **Terminar sin salir a la ruta** (solo empresa: inventario, recepción de mercadería, reunión…): en la empresa, debajo de "🚗 Salgo a la ruta",
    el botón "⏹️ Terminar sin salir a la ruta" termina la jornada ahí mismo. La observación es obligatoria siempre (aunque llegue a 8:45).
    Toda la jornada cuenta como 🏢 Empresa (clientes y traslados 0; si hubiera visitas marcadas ese día, van como fuera de la jornada) y las marcas dicen "🏢 Solo empresa". No hay campo nuevo en el archivo:
    `lugar_inicio` empresa + `salida_empresa` null + `fin` con hora. "↩️ Deshacer última marca" vuelve a "en la empresa".
  - Si quedó abierta la jornada de un día anterior y todavía no se envió, avisa "quedó sin terminar: avisá en la oficina" (no se cargan horas a mano)
    y deja empezar la de hoy. Ya enviada no se avisa: la oficina la ve como abierta.
  - El envío (y "Guardar copia") lleva en `jornadas` TODAS las que siguen en el teléfono, como las visitas: Logicom App no duplica
    (repositor + fecha). Las no enviadas o cambiadas desde el último envío cuentan en "sin enviar".
    "Borrar lo ya enviado" borra también las jornadas enviadas de días anteriores (terminadas o abiertas) que no cambiaron después.
- **Supervisión (`rr-v13`, etapa 2):** el usuario de supervisión (ve las rutas de todos) puede empezar la jornada (empresa o ruta), salir a la ruta,
  hacer el corte y terminar, como un repositor. Solo se registra: no se le exige 8:45, no hay "faltan X min", ni barra de avance, ni observación obligatoria
  (tampoco al terminar sin salir a la ruta), ni aviso de "visitas fuera de la jornada". El resumen muestra Jornada, En la empresa y En la ruta. **No marca visitas
  ni freezers** (las cartas de los clientes son solo para mirar; "Marcar entrada" y "No" no aparecen). Va en `jornadas` del mismo archivo; en Logicom App solo la ve
  quien tiene la herramienta "Evaluación de supervisión" (pestaña 🔍 Supervisión). Después de instalar en el servidor hay que actualizar los celulares a `rr-v13`.
- **Auditorías de supervisión (`rr-v14`, etapa 3):** solo para el usuario de supervisión. En la pantalla de hoy, bloque "🔍 Auditorías" con el resumen del día
  (cantidad y ⏱️ tiempo total en clientes; la abierta cuenta en vivo en pantalla, el servidor suma solo las cerradas).
  - "🔍 Nueva auditoría": se elige el cliente de las rutas (buscador por código o nombre) y el repositor auditado (por defecto el de esa visita de hoy, editable entre los
    repositores de la ruta) → "▶️ Marcar entrada" → contador de tiempo → fotos opcionales (hasta 10, JPEG achicado, en IndexedDB) → 6 tildes grandes Sí / No / No aplica
    (tocar de nuevo desmarca) → observación (500) → "⏹️ Marcar salida" (avisa si faltan tildes). Una sola abierta a la vez; cada toque se guarda: se puede cerrar la app y seguir.
    "Cancelar" borra una abierta que todavía no se envió.
  - **rr-v15:** las auditorías que siguen en el teléfono (abiertas y cerradas) viajan SIEMPRE en cada archivo, como las jornadas: si un archivo no llega a la oficina
    (compartir dice "ok" pero no se subió), el siguiente la vuelve a traer y la oficina cuenta como repetida la que ya tiene. Las ya enviadas llevan sus fotos como `enviada`
    (sin bytes). Tope de 100 por archivo: primero las pendientes, después las más recientes. El contador "Enviar a la oficina (N)" sigue contando solo lo pendiente de verdad.
    "Borrar lo ya enviado" y el borrado de fotos enviadas no cambian. Los celulares de supervisión hay que actualizarlos a `rr-v15`.
  - **rr-v16:** GPS de la auditoría: al marcar la entrada y la salida se guarda la hora primero y el GPS después (`gps_entrada` / `gps_salida`: `{lat, lng, precision}` o `{error}`;
    nunca bloquea, si falla se registra igual con el motivo). Se muestra como en las visitas ("📍 a N m del negocio ⚠️" si pasa de 300 m; "Buscando ubicación…" mientras tanto).
    Si la auditoría se cancela mientras busca, no se guarda. Hay que actualizar los celulares de supervisión a `rr-v16` y la oficina necesita la migración 072.
  - **rr-v17:** (1) la supervisora no puede abrir ni guardar una auditoría nueva si su jornada de hoy no está en ruta (sin empezar, en la empresa sin salir, en el corte o terminada): mismos avisos que las visitas, y el botón muestra el motivo; una auditoría ya abierta se puede cerrar siempre. (2) "Cargar producto" busca por código o por descripción; el código se compara como texto (ceros iniciales) y, si coincide con un artículo, se guarda con su código y descripción; si no coincide con nada, queda texto libre sin código. Sin cambios en el servidor ni en el formato del archivo.
  - **rr-v18:** al tocar 📲 Enviar con la jornada de hoy sin terminar (repositores y supervisión) la app avisa «Tu jornada de hoy sigue abierta… ¿Enviar igual?»: se puede enviar igual. Solo cambia la app (no toca PHP ni la base).
  - Va en el archivo como `auditorias` (📲 y "Guardar copia"): (desde rr-v15, todas las del teléfono; antes solo las sin enviar o cambiadas), abiertas y cerradas, con `id`, `generado` y fotos `nueva` (base64) / `enviada`.
    Reenviar no duplica (el servidor es idempotente por `id`); al cerrar una ya enviada se reenvía con `salida` y `generado` nuevo. Solo se registra: sin horas exigidas ni avisos.
  - Foto ilegible o dañada: se reintenta en los próximos envíos (tope `FZ_MAX_FALLOS`, igual que freezers; 1 si es de un día anterior); después la auditoría se manda sin ella,
    la foto queda "⚠️ foto perdida" (no viaja más, no repite el aviso) y la auditoría llega a "enviada". Una foto que no se encuentra se manda sin ella de una vez.
  - **Necesita** que la ruta de supervisión traiga `repositor_id` en cada visita (junto a `repositor`); si no, avisa que se genere la ruta de nuevo. Prueba: "🧪 Probar como supervisión (ejemplo)" en el inicio.
> ⛔ **No publicar rr-v12 en GitHub Pages hasta que la recepción de freezers (etapa 4) esté instalada en el servidor de Logicom App.**

- **Limpieza de freezers** (solo freezers de la empresa que vienen en `freezers` de la ruta; en supervisión no se muestra):
  - En la carta del cliente, "🧊 Freezers (N)": por freezer, "📷 Antes" y "📷 Después" (miniatura, se puede volver a sacar) y una observación.
    Solo con la visita en curso (entre Marcar entrada y Marcar salida). No hay avisos de "toca limpiar".
  - La foto se achica en el teléfono (máx. 1024 px, JPEG 0.7, unas 50–150 KB) y se guarda en IndexedDB (`rr-fotos`), no en localStorage.
  - Va en el registro como `freezers` (solo las limpiezas sin enviar o cambiadas; foto en base64 sin `data:`). Por foto, `estado_antes`/`estado_despues`:
    `nueva` (va la foto), `enviada` (ya se mandó: foto `null`) o `falta` (no hay foto). Si una foto no se puede leer del teléfono, va `falta`,
    la limpieza sigue "sin enviar" y avisa que la saque de nuevo (si es de un día anterior, se manda igual como `falta`).
  - El archivo se arma de antemano (compartir tiene que salir del toque): si recién cambió algo, "Preparando el archivo… tocá 📲 de nuevo".
    Si compartir no está permitido, se descarga y pregunta "¿Ya lo mandaste?". Al abrir la app se borran las fotos huérfanas.
  - Al confirmar el envío (el primero) se borran solas las fotos enviadas y lo ya enviado de días anteriores (lo mismo que "Borrar lo ya enviado").
    Lo de hoy queda. Decisión de Cesar: manda en los días de empresa, cada archivo junta 2–3 días y queda en el chat de WhatsApp para reenviarlo.
- Vencimientos: el repositor carga producto, cantidad y fecha por cliente; los ve con semáforo y los actualiza en cada visita.
  | Etapa | Qué se hace |
  |---|---|
  | 🟡 60 días o menos | Se avisa al grupo de supervisores y vendedores |
  | 🟠 30 días o menos | Se habla con el vendedor (participa el supervisor): ¿se acciona? |
  | 🔴 10 días o menos | Acción: regalar el producto |
  | ⚫ Vencido | Retirar de la góndola y avisar |
  Estados: sigue en el negocio · se vendió todo · se regaló · se retiró (queda el historial de cada cambio).
  El archivo de envío lleva la foto de todos los productos con sus días y etapa.

## Usuario de prueba
| Dato | Valor |
|---|---|
| Repositor | REPO PRUEBA |
| Teléfono | 3764000000 |
| PIN | 1234 |

Clientes inventados (códigos 90001 a 90018, todos con "(PRUEBA)"), en `datos-prueba.js`.

## Probar en la PC
Preview `repositores-celular` (php -S localhost:8095). En el navegador, vista de celular.
Jornada: con los datos de ejemplo, en el día de hoy tocar ▶️ Empezar jornada → (🚗 Salgo a la ruta) → marcar una visita →
🍽️ Corte / ↩️ Vuelvo → ⏹️ Terminar antes de 8:45: tiene que pedir la observación. Después, 📲 Enviar: el archivo trae `jornadas`.
Solo empresa: un día de empresa, ▶️ Empezar → "⏹️ Terminar sin salir a la ruta" → sin observación no deja; con observación termina con
"🏢 Solo empresa" y Clientes/Traslados en 0:00. ↩️ Deshacer vuelve a "en la empresa".

Freezers: con los datos de ejemplo, lunes (cliente 90001, dos freezers) o viernes (90014, uno): marcar entrada → "📷 Antes" (en la PC
elegir una imagen) → "📷 Después" → salida → 📲 Enviar → "¿Ya lo mandaste?" Sí → las fotos quedan "✅ enviada" y se borran del teléfono.

Auditorías (supervisión): inicio → "🧪 Probar como supervisión (ejemplo)" → teléfono 3764000000, PIN 1234 → bloque 🔍 Auditorías → Nueva auditoría → elegir cliente → Marcar entrada → foto (elegir imagen) → tildes → Marcar salida → 📲 Enviar o 💾 Guardar copia (menú ☰): el archivo trae `auditorias`.

## Archivos
| Archivo | Qué es |
|---|---|
| index.html / app.css / app.js | La app |
| sw.js | Guarda la app en el teléfono para abrir sin señal (cambiar VERSION al actualizar) |
| manifest.webmanifest + íconos | Para "Agregar a pantalla de inicio" |
| datos-prueba.js | Ruta de ejemplo |

## Próximas fases
2. Logicom App: "Bajar ruta" por repositor (con teléfono y PIN) y "Recibir registros" (subir los archivos de WhatsApp).
3. Control de horas en la oficina: pedidas vs. reales, no visitados automáticos, Excel.
4. Artículos y vencimientos por cliente (alerta a 60 días).
