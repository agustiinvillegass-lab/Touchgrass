# Informe de costos: un puesto con 100 opiniones

Medido en Stellar testnet el 18 de diciembre de 2026 con `web/medir-costos.mjs` (`npm run costos` dentro de `web/`). Los datos completos, con el hash de cada una de las 100 transacciones, están en [`costos.json`](costos.json).

## Resumen

- Llenar un puesto con 100 opiniones (el máximo que acepta el contrato) costó **71,66 XLM de testnet** en comisiones: 0,70 XLM por opinión de 140 bytes y 0,85 XLM por opinión de 280 bytes.
- **El costo no crece con el puesto.** La opinión 1 y la opinión 99 gastaron lo mismo en cómputo (1.096.086 instrucciones) y escribieron lo mismo (1.112 bytes, 3 claves). Es el efecto de guardar cada opinión en su propia clave.
- **El 99,9 % de la comisión es arriendo de almacenamiento**, no cómputo. El cómputo, el ancho de banda y los eventos suman 0,0008 XLM por opinión.
- La tarifa de arriendo de testnet está hoy 6,5 veces más alta que la de mainnet. Con las tarifas de mainnet de hoy, **estimamos** 0,12 XLM por opinión y unos 12 XLM por un puesto lleno. Es un cálculo, no una medición: no hay nada desplegado en mainnet.

## Cómo se midió

1. Se desplegó una copia aparte del contrato con el mismo WASM de la demo (hash `1c5852f0…580e`, 35.489 bytes) para no llenar la demo de opiniones de prueba: [`CBQ6SLA4…DZOF`](https://stellar.expert/explorer/testnet/contract/CBQ6SLA4IPYPSJFG44W4O7JFQ36DI3TYHT5RWXOW6QYX466I5HRYDZOF).
2. Un builder abrió un puesto y 100 cuentas distintas dejaron una opinión cada una, en orden. 90 opiniones de 140 bytes y 10 de 280 bytes (el máximo), una cada diez.
3. De cada transacción se anotó la comisión cobrada por la red y su desglose, las instrucciones, los bytes escritos y las claves tocadas.
4. Las lecturas (`opiniones`, `puesto`) se simularon con 1, 20, 50 y 100 opiniones. Leer no cuesta comisión; se mide para ver que no se acerca a los límites de la red.

Las cuentas que opinaron son cuentas clásicas que firman y pagan su propia transacción. La entrada con passkey agrega el costo de verificar la firma; está medido aparte más abajo.

## Escribir

| Llamada | Comisión (XLM testnet) | De eso, arriendo | Instrucciones | Bytes escritos | Transacción |
|---|---|---|---|---|---|
| `abrir_puesto` | 0,8399 | 0,8393 | 896.161 | 796 | [`bd35d5f6…`](https://stellar.expert/explorer/testnet/tx/bd35d5f6a18096745f879309c33e69c452a126b8387a5afb036efda5efb0555b) |
| `opinar` n.º 1 (140 bytes) | 0,7011 | 0,7003 | 1.096.086 | 1.112 | [`8729b929…`](https://stellar.expert/explorer/testnet/tx/8729b929863791fb74f37f4571bbb590b2f70d6644b89d5073aa5e318c7179e8) |
| `opinar` n.º 99 (140 bytes) | 0,7017 | 0,7009 | 1.096.086 | 1.112 | [`6c4c3654…`](https://stellar.expert/explorer/testnet/tx/6c4c36540ab804f613501690b32630d725a0c3d6b195397190f7d3458acf2407) |
| `opinar` n.º 10 (280 bytes) | 0,8524 | 0,8516 | 1.105.778 | 1.252 | [`8d25e756…`](https://stellar.expert/explorer/testnet/tx/8d25e756f6c45fb0838e311049010f5fb9407efe698e2de7e558d824669d61b6) |
| `opinar` n.º 100 (280 bytes) | 0,8531 | 0,8522 | 1.105.778 | 1.252 | [`34de1717…`](https://stellar.expert/explorer/testnet/tx/34de17178c867f2cd7caf4070975be3b85e9d88dd0769cfd7e4fcdcf7b254d26) |
| `marcar_util` a la opinión 1 | 0,5893 | 0,5884 | 1.302.424 | 1.048 | [`e8c255cd…`](https://stellar.expert/explorer/testnet/tx/e8c255cdc4e76374a0b80760a966cd21227dc44688732236f400c8a01e7788d3) |
| `marcar_util` a la opinión 100 | 0,5980 | 0,5971 | 1.308.147 | 1.196 | [`221ea27e…`](https://stellar.expert/explorer/testnet/tx/221ea27ebc7042d339365300715fc40f42d56c72619a801ed0743c7d8abf53ba) |
| `ocultar` | 0,0006 | 0 | 1.029.283 | 968 | [`842ad589…`](https://stellar.expert/explorer/testnet/tx/842ad589414a7bacfc77d5418e98634316d1fd17b50b79653ca48d2ca54871ce) |

Total de las 100 opiniones: **71,6557 XLM de testnet** (promedio 0,7166; mínimo 0,7011; máximo 0,8531). Entre opiniones del mismo largo la comisión varió menos de 0,1 %, y esa variación viene de la tarifa de arriendo de la red, que se mueve sola, no del contrato.

Con el puesto lleno, la opinión 101 se rechaza en la simulación (`PuestoLleno`, error 27) y no llega a cobrarse.

`ocultar` cuesta casi nada porque no crea datos nuevos: solo cambia una marca. `marcar_util` paga arriendo porque crea la clave del tope de útiles y agranda la opinión con el texto de "qué hice".

## Leer

| Lectura | Instrucciones | Claves leídas | Tamaño de la respuesta |
|---|---|---|---|
| `puesto` (con 1, 20, 50 o 100 opiniones) | 735.081 | 3 | 372 bytes |
| `opiniones`, página con 1 opinión | 826.310 | 4 | 416 bytes |
| `opiniones`, página de 20 (puesto con 20, 50 o 100) | 3.340.391 | 23 | 8.372 bytes |

Una página completa usa el 0,8 % del límite de cómputo por transacción (400 millones de instrucciones) y 23 de las 200 claves permitidas. Leer el puesto entero son 5 páginas.

## Por qué el arriendo pesa tanto y cuánto sería en mainnet

Cada opinión crea dos entradas nuevas (la opinión y la marca de "esta cuenta ya opinó aquí") y el contrato las deja vivas 120 días. Soroban cobra ese arriendo por adelantado, según el tamaño y una tarifa por KB que sube cuando el estado total de la red se acerca a su tamaño objetivo.

| | Testnet | Mainnet |
|---|---|---|
| Estado de Soroban sobre el objetivo (18 dic 2026) | 87 % | 54 % |
| Tarifa de arriendo por KB que resulta | 6.482 stroops | 1.000 stroops (el mínimo) |
| Vida mínima de una entrada nueva | 7 días | 120 días |

Las demás tarifas (cómputo, escritura, eventos, ancho de banda) son iguales en las dos redes. Aplicando la tarifa de arriendo de mainnet a los mismos tamaños medidos:

| Llamada | Estimación en mainnet |
|---|---|
| `opinar` (140 bytes) | 0,12 XLM |
| `opinar` (280 bytes) | 0,14 XLM |
| `marcar_util` | 0,10 XLM |
| `abrir_puesto` | 0,14 XLM |
| Puesto lleno, 100 opiniones | unos 12 XLM |

Esto es una estimación con los parámetros de red leídos el 18 de diciembre de 2026. Si el estado de mainnet crece, la tarifa sube. Y en mainnet 120 días es el mínimo de la red, así que acortar la vida de los datos en el contrato no lo abarata; lo único que lo baja es guardar menos bytes por opinión.

## Con passkey y relayer

La opinión firmada con passkey y enviada por el relayer ([`62abcd58…`](https://stellar.expert/explorer/testnet/tx/62abcd58ffd641997b02bc62fe1fa28104e0ced082d217e22d94d7e2b87c5bec), cuenta `CCCGAVQD…ZYRB`) pagó 0,6845 XLM de testnet, de los cuales 0,6832 son arriendo. La parte que no es arriendo fue de 12.187 stroops, contra 7.548 de una cuenta clásica: verificar la firma del passkey agrega unos 0,0005 XLM por opinión. La comisión la paga el relayer, no la persona.

## Qué significa para el proyecto

- En este sprint todo corre en testnet: el costo en dinero es cero y las comisiones las cubre el servicio de relayer de testnet.
- La meta del entregable 2 (40 opiniones en 8 puestos) equivale a unos 35 XLM de testnet. En mainnet serían cerca de 6 XLM con las tarifas de hoy.
- Quien patrocine las comisiones en mainnet paga sobre todo arriendo. Los límites del relayer (opiniones por cuenta y por IP al día) son, en la práctica, el tope de gasto.
- El límite de texto del contrato cuenta bytes, no letras: una tilde o la ñ pesan 2 y un emoji 4. Una opinión de 280 letras con tildes se rechaza. La demo debería contar bytes al escribir; queda anotado como pendiente.
- Pasados los 120 días, una opinión que nadie extienda se archiva. No se pierde, pero hay que restaurarla (pagando) para volver a leerla. Hoy el contrato no extiende las opiniones viejas; es una decisión abierta para el historial público del entregable 2.
