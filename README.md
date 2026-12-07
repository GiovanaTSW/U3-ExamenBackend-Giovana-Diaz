# Auditoría y corrección de un dashboard financiero

Examen práctico del tercer parcial. API GraphQL (FastAPI + Strawberry) y
dashboard web que muestran el movimiento diario de las cuentas de una empresa.
Las instrucciones originales están en [INSTRUCCIONES_EXAMEN.md](INSTRUCCIONES_EXAMEN.md).

## 1. Ejecución

### Requisitos

- Python 3.10 o superior (la entrega se probó con **Python 3.13.9** en Windows 11).
- Git.

### Clonar

```bash
git clone https://github.com/GiovanaTSW/U3-ExamenBackend-Giovana-Diaz.git
cd U3-ExamenBackend-Giovana-Diaz
```

### Ambiente virtual y dependencias

Windows (PowerShell):

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Si PowerShell bloquea la activación, ejecuta antes
`Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned`.

macOS / Linux:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

No se necesitan variables de ambiente, base de datos ni archivos de
configuración.

### Iniciar la aplicación

```bash
uvicorn app.main:app --reload
```

- Dashboard: <http://127.0.0.1:8000>
- GraphiQL: <http://127.0.0.1:8000/graphql> (hay ejemplos en `operaciones.graphql`)

Si el puerto 8000 está ocupado, agrega `--port 8001` y usa esa URL.

Para autorizar una consulta en GraphiQL, agrega en el panel *Headers*:

```json
{ "Authorization": "Bearer admin-empresa-a" }
```

### Sesiones de demostración

Son identificadores ficticios incluidos en el proyecto, no secretos.

| Sesión                  | Empresa | Permisos                                                  |
| ----------------------- | ------- | --------------------------------------------------------- |
| `admin-empresa-a`       | A       | `accounts.read`, `transactions.read`, `transactions.write` |
| `consulta-empresa-a`    | A       | `accounts.read`, `transactions.read`                      |
| `admin-empresa-b`       | B       | `accounts.read`, `transactions.read`, `transactions.write` |
| `sin-lectura-empresa-a` | A       | ninguno                                                   |

### Pruebas

```bash
pytest
```

Resultado esperado: **15 passed**, 0 failed, 0 skipped. Aparece un aviso de
deprecación de Starlette/HTTPX que no es una falla.

### Notas para reproducir

- Los datos viven en memoria. El botón **Ejecutar doble envío** agrega un
  ingreso de 10.00 en la fecha *Hasta* de la cuenta elegida, así que cambia el
  saldo. Reinicia el servidor para volver a los datos originales.
- Si el navegador muestra el diseño o el JavaScript anterior, recarga con
  `Ctrl+F5`.
- El dashboard carga la tipografía Manrope desde Google Fonts. Sin conexión usa
  una fuente del sistema y funciona igual.

## 2. Diagnóstico inicial (TODO 0)

> Este registro se redactó después de aplicar las correcciones, no antes como
> pide el enunciado. La evidencia citada sí se obtuvo del proyecto original:
> la ejecución inicial de `pytest`, la lectura del código y la reproducción en
> el navegador con el `app.js` sin modificar.

Ejecución inicial de `pytest`: **4 passed, 8 failed, 3 skipped**.

| Síntoma reproducido | Hipótesis inicial | Evidencia |
| ------------------- | ----------------- | --------- |
| Una sesión de la Empresa A podía consultar `account-b-private`, y una cuenta cerrada respondía con datos. | `get_account_for_session` solo comprueba que la cuenta exista. | Fallan `test_foreign_account_is_not_visible` y `test_inactive_account_is_not_available`. |
| Saldos incorrectos y días faltantes en la serie. | No se suman los movimientos anteriores, se incluyen los inactivos y solo se recorren días con movimientos. | Fallan 4 pruebas: `test_series_preserves_financial_invariants`, `test_partial_period_uses_prior_active_transactions`, `test_cash_account_can_close_negative` y `test_savings_account_returns_zero_days`. |
| Repetir una llave creaba otro movimiento. | `Store.create_transaction` recibe la llave pero nunca la busca. | Fallan `test_repeating_the_same_key_returns_the_same_transaction` y `test_reusing_a_key_with_different_data_is_rejected`; la segunda mostró que se creó `tx-101` con importe 26.00. |
| Una respuesta lenta reemplazaba a una más reciente. | `loadSeries` pinta cualquier respuesta sin comprobar si sigue vigente. | En el navegador, tras pedir 1–7 nov con 1.2 s y luego 4–7 nov sin retraso, la pantalla terminó en 1–7 nov. |

Orden de trabajo:

1. Aislamiento entre empresas, porque expone datos de terceros.
2. Serie financiera, porque es el resultado principal del dashboard.
3. Idempotencia, porque duplica dinero.
4. Respuestas fuera de orden.
5. Pruebas propias y ejecución completa.
6. Rediseño visual del dashboard, solo después de que todo lo anterior pasara.

## 3. Diagnóstico y decisiones por TODO

### TODO 1 — Aislamiento entre empresas

- **Síntoma y causa:** `get_account_for_session` rechazaba solo cuentas
  inexistentes. No comparaba `company_id` ni revisaba `is_active`.
- **Solución:** en [app/services.py](app/services.py) la misma función exige
  `accounts.read` y rechaza con `Cuenta no disponible` cuando la cuenta no
  existe, está inactiva o es de otra empresa. La usan la consulta y la
  mutación. La empresa sale siempre de la sesión.
- **Alternativa descartada:** filtrar en cada resolver de
  [app/schema.py](app/schema.py). Duplica la regla y una operación nueva podría
  olvidarla. También se descartó usar mensajes distintos por caso, porque
  revelan si una cuenta ajena existe.
- **Evidencia:** pasan las dos pruebas visibles que fallaban y
  `test_writer_cannot_create_a_transaction_in_another_company`, que además
  comprueba que no se agregó ninguna fila.

### TODO 2 — Serie financiera

- **Síntoma y causa:** el saldo inicial era solo el saldo base, se sumaba el
  movimiento inactivo de 9,999.00 y se omitían los días vacíos. Con el código
  original, Banco del 1 al 7 empezaba en 1,000.00 y terminaba en 11,249.00.
- **Solución:** se descartan primero los inactivos; el saldo inicial es el saldo
  base más el net de los movimientos anteriores a `fromDate`; la serie recorre
  el calendario completo y todo se calcula con `Decimal`. En el modelo, el campo
  `Account.opening_balance` es el saldo base.
- **Alternativa descartada:** rellenar los días vacíos en el dashboard. La API
  seguiría devolviendo una serie incompleta a otros clientes. También se
  descartó `float`, por sus errores de redondeo.
- **Evidencia:** pasan las cuatro pruebas visibles de la serie y
  `test_same_day_cents_add_exactly_and_inactive_prior_rows_are_ignored`.

### TODO 3 — Idempotencia

- **Síntoma y causa:** el almacén guardaba la llave pero siempre insertaba.
- **Solución:** en [app/store.py](app/store.py), la búsqueda, la comparación y
  la inserción ocurren dentro del mismo `with self._lock`. Se comparan cuenta,
  fecha, tipo e importe como `Decimal` (`"25.0"` equivale a `"25.00"`). Si
  coinciden se devuelve el movimiento original; si no, se lanza
  `ValidationError` con la frase `otros datos`.
- **Alcance de la llave: única por empresa.** La empresa se obtiene de la cuenta,
  que ya fue validada contra la sesión.
- **Alternativa descartada:** llave única en todo el almacén. Una empresa podría
  chocar con la llave de otra, quedar bloqueada y deducir que esa llave existe.
  También se descartó deducir duplicados solo por los datos, porque dos
  movimientos legítimos pueden ser iguales.
- **Evidencia:** pasan las dos pruebas visibles y
  `test_equivalent_amount_text_with_the_same_key_is_one_transaction`.
- **Límite:** el candado y los datos viven en un solo proceso. Con una base de
  datos o varios procesos haría falta una restricción única sobre
  (empresa, llave).

### TODO 4 — Respuestas fuera de orden

- **Síntoma y causa:** cada respuesta se pintaba al llegar, sin importar si
  había una petición más nueva.
- **Solución:** en [dashboard/app.js](dashboard/app.js) cada carga aborta la
  anterior con `AbortController` y toma un número de secuencia. Antes de pintar
  o mostrar un error se comprueba que el número siga siendo el último.
- **Qué pasa con la petición anterior:** el navegador la cancela y su
  `AbortError` se ignora, así que no limpia el resultado nuevo. Si la respuesta
  ya había llegado, la secuencia la descarta. Cancelar en el navegador no
  garantiza que el servidor deje de procesarla.
- **Cambio de sesión:** también invalida lo pendiente y limpia la pantalla, para
  no mostrar datos de la sesión anterior.
- **Alternativa descartada:** deshabilitar el botón **Actualizar** mientras
  carga. Impide corregir el período y no cubre el cambio de cuenta o de sesión.
- **Evidencia:** no tiene prueba automatizada. En el navegador, con la misma
  secuencia que fallaba, la pantalla se quedó en 4–7 nov (4 filas, saldo inicial
  1,400.00). `delayMs` se conserva.

### TODO 5 — Pruebas propias

En [tests/test_student.py](tests/test_student.py):

| Tipo | Prueba | Condición adicional que comprueba |
| ---- | ------ | --------------------------------- |
| Financiera | `test_same_day_cents_add_exactly_and_inactive_prior_rows_are_ignored` | Centavos exactos en un mismo día, período de un solo día, inactivo anterior y movimiento posterior excluidos. |
| Seguridad | `test_writer_cannot_create_a_transaction_in_another_company` | Un usuario con permiso de escritura no puede modificar otra empresa. |
| Idempotencia | `test_equivalent_amount_text_with_the_same_key_is_one_transaction` | `"10.0"` y `"10.00"` son la misma operación; otra llave crea otra fila. |

- **Alternativa descartada:** repetir los casos visibles con otros importes,
  porque no comprobarían ninguna condición nueva.

### Cambios adicionales

- `NaN` e `Infinity` como importe ahora devuelven `Importe inválido` en lugar de
  un error genérico.
- El dashboard se rediseñó (tarjetas, sesiones como botones, gráfica con detalle
  al pasar el cursor). Se mantienen las cuatro sesiones fijas, sin selector
  libre de empresa.

## 4. Resultados

### `pytest`

```text
15 passed, 1 warning
```

### Banco, del 1 al 7 de noviembre de 2026

- Saldo inicial: **1,200.00** (base 1,000.00 + ingreso de 200.00 del 31 de octubre).
- Saldo final: **1,450.00**.

| Fecha      | Ingresos | Egresos |     Net |    Saldo |
| ---------- | -------: | ------: | ------: | -------: |
| 2026-11-01 |   300.00 |    0.00 |  300.00 | 1,500.00 |
| 2026-11-02 |     0.00 |  100.00 | -100.00 | 1,400.00 |
| 2026-11-03 |     0.00 |    0.00 |    0.00 | 1,400.00 |
| 2026-11-04 |    50.00 |    0.00 |   50.00 | 1,450.00 |
| 2026-11-05 |     0.00 |    0.00 |    0.00 | 1,450.00 |
| 2026-11-06 |     0.00 |    0.00 |    0.00 | 1,450.00 |
| 2026-11-07 |     0.00 |    0.00 |    0.00 | 1,450.00 |

### Un día sin movimientos

El 3 de noviembre solo tiene un movimiento **inactivo** de 9,999.00, que no
participa. El día aparece con ingresos, egresos y net en 0.00, y conserva el
saldo del día anterior (1,400.00). Aparece porque la serie recorre el
calendario, no la lista de movimientos.

### Identificadores al repetir una llave

Con el servidor recién iniciado, dos envíos de la misma operación con la llave
`demo-readme` (ingreso de 10.00 en Banco, 2026-11-07):

| Envío | Identificador |
| ----- | ------------- |
| Primero | `tx-100` |
| Segundo | `tx-100` |

Solo queda una fila. El número depende de cuántos movimientos se hayan creado
desde que inició el servidor.

## 5. Decisión arquitectónica

> La empresa quiere avisar al navegador cuando una cuenta entre en números
> rojos, aunque el cálculo se realice en segundo plano.

**Decisión:** una combinación. Una **cola** (con patrón *outbox*) para la
comunicación interna y **SSE** para llevar el aviso al navegador. Esta función
no está implementada.

### Flujo propuesto

1. La mutación guarda el movimiento y, en la misma transacción de base de datos,
   un evento `MovimientoRegistrado` en una tabla *outbox*. Así no puede existir
   uno sin el otro.
2. Un publicador lee la *outbox* y envía el evento a una cola durable.
3. Un *worker* recalcula el saldo. Avisa solo cuando la cuenta **cruza** de saldo
   mayor o igual a cero a saldo negativo, no en cada movimiento mientras sigue
   en rojo.
4. El *worker* guarda la notificación (id, empresa, cuenta, fecha, estado) y la
   publica por publicación/suscripción a las instancias web.
5. La instancia que mantiene la conexión SSE la envía solo a usuarios de esa
   empresa con permiso de lectura.
6. El navegador muestra el aviso y vuelve a consultar la serie.

### Comunicación interna y transporte al navegador

- **Interna (cola y pub/sub):** conecta servicios del servidor. La cola garantiza
  que cada trabajo se procese y se reintente; pub/sub reparte el aviso a todas
  las instancias web. El navegador nunca se conecta a ellas.
- **Transporte al navegador (SSE):** una conexión HTTP del servidor al cliente.
  Basta porque el aviso viaja en un solo sentido y la reconexión es sencilla.
  Como `EventSource` no permite enviar el encabezado `Authorization`, usaría una
  cookie de sesión segura o `fetch` con respuesta en *streaming*, nunca el token
  en la URL.
- **Descartados:** WebSocket, porque no se necesita comunicación en ambos
  sentidos; *polling* como mecanismo principal, por las consultas repetidas y la
  demora (sí serviría de respaldo).

### Si el consumidor está desconectado

- **Worker caído:** los eventos permanecen en la cola y se procesan al volver.
  Los que fallan varias veces pasan a una cola de errores para revisarlos.
- **Navegador desconectado:** la notificación ya está guardada. Al reconectar
  envía el último id recibido (`Last-Event-ID`) y el servidor reenvía lo
  pendiente; al abrir el dashboard también puede consultar las no leídas. Pub/sub
  por sí solo no basta porque no conserva mensajes para quien no está conectado.

### Cómo evitar repetir el efecto de un evento duplicado

- Las colas suelen entregar **al menos una vez**, así que se asume que habrá
  duplicados.
- Cada evento tiene un `eventId` estable. El *worker* lo registra con una
  restricción única en la misma transacción que crea la notificación; si ya
  existe, confirma el mensaje y no hace nada más.
- El navegador ignora los ids de notificación que ya mostró.

## 6. Uso responsable de IA

### Tareas en las que se usó

Se usó **Claude Code** (Claude Sonnet 5.5) para auditar el código, corregir los
TODO 1 a 4, escribir las tres pruebas propias, rediseñar el dashboard, hacer las
comprobaciones descritas abajo y redactar este README.

### Código que hubo que corregir

Durante el trabajo asistido se detectaron y corrigieron estos problemas en el
código generado por la IA:

- Un script de edición duplicó un bloque de `app.js`; `node --check` lo detectó
  y se eliminó el duplicado.
- La gráfica mostraba una barra de desplazamiento innecesaria por redondeo del
  ancho.
- En una pantalla de 360 px, la gráfica y la tabla de 7 días se desbordaban
  dentro de sus tarjetas.

### Cómo se comprobó que se respetan las invariantes

- `pytest`: 15 pruebas correctas, sin modificar `tests/test_visible.py`.
- 200 series con movimientos aleatorios, comparadas contra un cálculo
  independiente (fechas, ingresos, egresos, net y saldo de cada día).
- Rechazos de acceso en consulta y mutación para cuenta ajena, cerrada e
  inexistente, y para sesiones sin permiso, sin token o con token falso.
- 100 rondas de 16 envíos simultáneos con la misma llave: una sola fila en cada
  una.
- En el navegador: respuesta fuera de orden antes y después del cambio, cambio de
  sesión con una petición pendiente, doble envío y vista de 360 px.

Las comprobaciones aleatorias, de concurrencia y de navegador fueron temporales y
no forman parte del repositorio.
