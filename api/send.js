/* /api/send: puente entre la demo y el OpenZeppelin Relayer (Stellar Channels).

   El navegador no tiene la clave del relayer. Smart Account Kit manda aquí
   { func, auth } (una llamada a contrato y sus autorizaciones firmadas con el
   passkey), esta función le pone la clave y la reenvía. El relayer arma la
   transacción con una de sus cuentas y paga la comisión.

   Qué se patrocina, y nada más:
   1. Llamadas al contrato Touchgrass (el de demo/testnet.json) autorizadas
      por un smart account, es decir, por una dirección de contrato. Una cuenta
      clásica (G…) no pasa: tiene que pagar su propia comisión.
   2. La creación del smart account, solo con el código de cuenta aceptado.

   Límites por día, por IP y por cuenta. Viven en la memoria de la función:
   frenan una ráfaga, pero se reinician cuando Vercel recicla la instancia.
   El límite durable (con base de datos) está pendiente y se declara en el README.

   Variables de entorno (Vercel → Settings → Environment Variables):
   - RELAYER_API_KEY   clave de https://channels.openzeppelin.com/testnet/gen
   - RELAYER_BASE_URL  opcional; por defecto el relayer de testnet */
"use strict";

const BASE = process.env.RELAYER_BASE_URL || "https://channels.openzeppelin.com/testnet";

/* Código del smart account que se acepta crear (stellar-accounts v0.8.0, testnet). */
const WASM_CUENTA = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";

const LIMITES = {
  ip: 60,        // envíos por IP y por día
  cuenta: 40,    // envíos por smart account y por día
  crear: 5,      // cuentas nuevas por IP y por día
};

let contrato = null;
function idContrato() {
  if (!contrato) contrato = strkeyAContrato(require("../demo/testnet.json").contrato);
  return contrato;
}

/* "C…" (base32 con versión y CRC) → los 32 bytes del id del contrato. */
function strkeyAContrato(c) {
  const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, valor = 0; const salida = [];
  for (const ch of String(c)) {
    const i = ABC.indexOf(ch);
    if (i < 0) throw new Error("dirección de contrato inválida");
    valor = (valor << 5) | i; bits += 5;
    if (bits >= 8) { bits -= 8; salida.push((valor >> bits) & 0xff); }
  }
  if (salida.length !== 35 || salida[0] !== 2 << 3) throw new Error("dirección de contrato inválida");
  return Buffer.from(salida.slice(1, 33));
}

/* Lee lo justo del XDR de la HostFunction para saber qué se quiere ejecutar.
   Devuelve { tipo: "llamada" } o { tipo: "crear" }, o lanza si no se patrocina. */
function revisarFunc(func) {
  const b = Buffer.from(String(func), "base64");
  if (b.length < 40) throw rechazo("función inválida");
  const tipo = b.readUInt32BE(0);
  if (tipo === 0) {
    // invokeContract: ScAddress (tipo 1 = contrato + 32 bytes), nombre, argumentos
    if (b.readUInt32BE(4) !== 1 || !b.subarray(8, 40).equals(idContrato())) {
      throw rechazo("solo se patrocinan llamadas al contrato Touchgrass");
    }
    return { tipo: "llamada" };
  }
  if (tipo === 3) {
    // createContractV2: preimagen desde dirección (cuenta) + sal, ejecutable Wasm + hash
    if (b.length < 116 || b.readUInt32BE(4) !== 0 || b.readUInt32BE(8) !== 0 || b.readUInt32BE(12) !== 0) {
      throw rechazo("creación de contrato no admitida");
    }
    if (b.readUInt32BE(80) !== 0 || b.subarray(84, 116).toString("hex") !== WASM_CUENTA) {
      throw rechazo("solo se patrocina la creación del smart account aceptado");
    }
    return { tipo: "crear" };
  }
  throw rechazo("operación no admitida");
}

/* Cada autorización tiene que venir de una dirección de contrato (un smart
   account). Devuelve las direcciones en hex, para el límite por cuenta. */
function cuentasQueAutorizan(auth) {
  if (!Array.isArray(auth) || !auth.length || auth.length > 4) throw rechazo("autorizaciones inválidas");
  return auth.map((a) => {
    const b = Buffer.from(String(a), "base64");
    // SorobanCredentials: 0 = cuenta de origen (no sirve aquí); después, ScAddress
    if (b.length < 40 || b.readUInt32BE(0) === 0 || b.readUInt32BE(4) !== 1) {
      throw rechazo("solo se patrocinan cuentas creadas con passkey");
    }
    return b.subarray(8, 40).toString("hex");
  });
}

function rechazo(mensaje) { const e = new Error(mensaje); e.status = 403; return e; }

/* Contadores por día, en memoria. */
const uso = { dia: "", n: new Map() };
function contar(clave, tope) {
  const hoy = new Date().toISOString().slice(0, 10);
  if (uso.dia !== hoy) { uso.dia = hoy; uso.n.clear(); }
  const n = (uso.n.get(clave) || 0) + 1;
  uso.n.set(clave, n);
  if (n > tope) { const e = new Error("límite diario alcanzado, vuelve mañana"); e.status = 429; throw e; }
}

function responder(res, status, cuerpo) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(cuerpo));
}

async function manejar(req, res) {
  if (req.method !== "POST") return responder(res, 405, { success: false, error: "solo POST" });

  // Primera barrera, barata: que la petición venga de la propia demo.
  // Un programa puede falsificar este encabezado; por eso lo de más abajo.
  let origen = null;
  try { origen = new URL(req.headers.origin).host; } catch (e) {}
  if (!origen || origen !== req.headers.host) return responder(res, 403, { success: false, error: "origen no permitido" });

  if (!process.env.RELAYER_API_KEY) return responder(res, 503, { success: false, error: "el relayer no está configurado" });

  const cuerpo = req.body && typeof req.body === "object" ? req.body : null;
  if (!cuerpo || typeof cuerpo.func !== "string" || cuerpo.xdr) {
    return responder(res, 400, { success: false, error: "se espera { func, auth }" });
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "sin-ip";
  try {
    const que = revisarFunc(cuerpo.func);
    if (que.tipo === "crear") {
      contar("crear:" + ip, LIMITES.crear);
    } else {
      for (const c of cuentasQueAutorizan(cuerpo.auth)) contar("cuenta:" + c, LIMITES.cuenta);
    }
    contar("ip:" + ip, LIMITES.ip);
  } catch (e) {
    return responder(res, e.status || 400, { success: false, error: e.message });
  }

  try {
    const r = await fetch(BASE + "/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.RELAYER_API_KEY },
      body: JSON.stringify({ params: { func: cuerpo.func, auth: cuerpo.auth || [] } }),
    });
    // El kit espera el mismo sobre { success, data } que entrega el relayer.
    const texto = await r.text();
    let json; try { json = JSON.parse(texto); } catch (e) { json = { success: false, error: "respuesta inesperada del relayer" }; }
    return responder(res, r.ok ? 200 : r.status, json);
  } catch (e) {
    return responder(res, 502, { success: false, error: "el relayer no respondió" });
  }
}

module.exports = manejar;
module.exports.revisarFunc = revisarFunc;
module.exports.cuentasQueAutorizan = cuentasQueAutorizan;
