// Mide en testnet cuánto cuesta llenar un puesto con 100 opiniones.
// Despliega una copia aparte del contrato (mismo WASM que la demo) para no
// ensuciar la demo, abre un puesto, deja 100 opiniones desde 100 cuentas y
// anota la comisión cobrada por cada transacción. Deja todo en
// testnet/costos.json. Uso: npm run costos
import { writeFileSync, readFileSync } from "node:fs";
import {
  rpc, Keypair, TransactionBuilder, Operation, Address, Contract, nativeToScVal,
  scValToNative, hash, BASE_FEE, xdr,
} from "@stellar/stellar-sdk";

const cfg = JSON.parse(readFileSync(new URL("../demo/testnet.json", import.meta.url)));
const SALIDA = new URL("../testnet/costos.json", import.meta.url);
const servidor = new rpc.Server(cfg.rpc);
const N = 100;
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

async function friendbot(pub) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch("https://friendbot.stellar.org/?addr=" + pub);
    if (r.ok) return;
    await pausa(3000);
  }
  throw new Error("friendbot no respondió para " + pub);
}

// Arma, simula, firma y envía una operación. Devuelve lo que se cobró.
async function enviar(firma, op, etiqueta) {
  for (let intento = 0; ; intento++) {
    try {
      const cuenta = await servidor.getAccount(firma.publicKey());
      const tx = new TransactionBuilder(cuenta, { fee: BASE_FEE, networkPassphrase: cfg.passphrase })
        .addOperation(op).setTimeout(120).build();
      const sim = await servidor.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw Object.assign(new Error(sim.error), { simulacion: true });
      const lista = rpc.assembleTransaction(tx, sim).build();
      lista.sign(firma);
      const env = await servidor.sendTransaction(lista);
      if (env.status === "ERROR") throw new Error("rechazada: " + JSON.stringify(env.errorResult));
      return await medir(env.hash, sim, lista, etiqueta).catch((e) => { throw Object.assign(e, { enviada: true }); });
    } catch (e) {
      if (e.simulacion || e.enviada || intento >= 3) throw e;
      console.log("reintento", etiqueta, e.message);
      await pausa(4000);
    }
  }
}

// Espera el resultado de una transacción ya enviada y anota lo que se cobró.
async function medir(hashTx, sim, lista, etiqueta) {
  {
    {
      const env = { hash: hashTx };
      const fin = await servidor.pollTransaction(env.hash, { attempts: 40, sleepStrategy: () => 1500 });
      if (fin.status !== "SUCCESS") throw new Error(etiqueta + " terminó " + fin.status);
      const rec = sim.transactionData.build().resources;
      const medida = {
        etiqueta, hash: env.hash,
        comision_stroops: Number(String(fin.resultXdr.feeCharged)),
        instrucciones: rec.instructions,
        bytes_leidos: rec.diskReadBytes,
        bytes_escritos: rec.writeBytes,
        claves_escritas: rec.footprint.readWrite.length,
        claves_leidas: rec.footprint.readOnly.length,
        bytes_tx: Buffer.from(lista.toXDR(), "base64").length,
      };
      try {
        const c = rpc.inspectChargedFees(fin).charged;
        Object.assign(medida, {
          inclusion: Number(c.inclusion), no_reembolsable: Number(c.resource.nonRefundable),
          renta: Number(c.resource.rent), eventos: Number(c.resource.refundable) - Number(c.resource.rent),
        });
      } catch { /* el desglose es opcional */ }
      return { medida, valor: fin.returnValue ? scValToNative(fin.returnValue) : null };
    }
  }
}

// Solo simula (lecturas y casos que deben fallar): no cuesta nada.
async function simular(pub, op) {
  const cuenta = await servidor.getAccount(pub);
  const tx = new TransactionBuilder(cuenta, { fee: BASE_FEE, networkPassphrase: cfg.passphrase })
    .addOperation(op).setTimeout(120).build();
  const sim = await servidor.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return { error: sim.error };
  const rec = sim.transactionData.build().resources;
  return {
    instrucciones: rec.instructions, bytes_leidos: rec.diskReadBytes,
    claves_leidas: rec.footprint.readOnly.length,
    bytes_respuesta: (() => { try { return Buffer.from(sim.result.retval.toXDR("base64"), "base64").length; } catch { return null; } })(),
  };
}

// El contrato cuenta bytes, no letras: una tilde o la ñ pesan 2 bytes.
const texto = (n, i) => {
  let t = `Opinión ${i + 1}: ` + "prueba el flujo con gente real en la feria y anota dónde se traba cada persona. ".repeat(5);
  while (Buffer.byteLength(t) > n) t = t.slice(0, -1);
  return t;
};

const datos = { red: "testnet", fecha: new Date().toISOString(), contrato_demo: cfg.contrato, opiniones: [] };
const guardar = () => writeFileSync(SALIDA, JSON.stringify(datos, null, 2));

const admin = Keypair.random(), builder = Keypair.random();
await friendbot(admin.publicKey());
await friendbot(builder.publicKey());

// Mismo código que la demo: se toma el hash del WASM ya instalado en la red.
const wasm = await servidor.getContractWasmByContractId(cfg.contrato);
const wasmHash = hash(wasm);
datos.wasm_hash = Buffer.from(wasmHash).toString("hex");
datos.wasm_bytes = wasm.length;

const dep = await enviar(admin, Operation.createCustomContract({
  address: new Address(admin.publicKey()), wasmHash,
  constructorArgs: [new Address(admin.publicKey()).toScVal()],
}), "desplegar");
const contratoId = dep.valor;
const contrato = new Contract(contratoId);
datos.contrato = contratoId;
datos.desplegar = dep.medida;
console.log("contrato de medición", contratoId);

// 100 cuentas que opinan, creadas en una sola transacción clásica.
const personas = Array.from({ length: N }, () => Keypair.random());
{
  const cuenta = await servidor.getAccount(admin.publicKey());
  const b = new TransactionBuilder(cuenta, { fee: "1000", networkPassphrase: cfg.passphrase });
  for (const p of personas) b.addOperation(Operation.createAccount({ destination: p.publicKey(), startingBalance: "20" }));
  const tx = b.setTimeout(120).build();
  tx.sign(admin);
  const env = await servidor.sendTransaction(tx);
  const fin = await servidor.pollTransaction(env.hash, { attempts: 40, sleepStrategy: () => 1500 });
  if (fin.status !== "SUCCESS") throw new Error("no se crearon las cuentas: " + fin.status);
}

const dir = (k) => new Address(k.publicKey()).toScVal();
const u32 = (n) => nativeToScVal(n, { type: "u32" });
const str = (s) => nativeToScVal(s, { type: "string" });

const ap = await enviar(builder, contrato.call("abrir_puesto", dir(builder), str("Puesto de medición"),
  str("Puesto creado solo para medir cuánto cuesta recibir 100 opiniones en testnet."), u32(1), xdr.ScVal.scvBool(false)), "abrir_puesto");
const puesto = ap.valor;
datos.puesto = puesto;
datos.abrir_puesto = ap.medida;
datos.lecturas = {};
guardar();

const leerPagina = async (desde) => simular(admin.publicKey(), contrato.call("opiniones", u32(puesto), u32(desde), u32(20)));

for (let i = 0; i < N; i++) {
  // Texto típico de 140 bytes; cada décima opinión usa el máximo (280).
  const largo = (i + 1) % 10 === 0 ? 280 : 140;
  const r = await enviar(personas[i], contrato.call("opinar", dir(personas[i]), u32(puesto), str(texto(largo, i))), "opinar_" + (i + 1));
  datos.opiniones.push({ n: i + 1, bytes_texto: largo, ...r.medida });
  if ([1, 20, 50, 100].includes(i + 1)) {
    datos.lecturas["pagina_con_" + (i + 1)] = await leerPagina(Math.max(0, i + 1 - 20));
    datos.lecturas["puesto_con_" + (i + 1)] = await simular(admin.publicKey(), contrato.call("puesto", u32(puesto)));
  }
  guardar();
  console.log(i + 1, r.medida.comision_stroops, r.medida.instrucciones, r.medida.bytes_escritos);
}

// El puesto está lleno: la opinión 101 debe fallar en la simulación.
datos.opinion_101 = await simular(admin.publicKey(), contrato.call("opinar", dir(admin), u32(puesto), str(texto(140, 100))));

// Marcar útil la primera y la última: el costo no depende de la posición.
datos.marcar_util_primera = (await enviar(builder, contrato.call("marcar_util", dir(builder), u32(puesto), u32(0),
  str("Agregué un paso de prueba con gente real antes de cada feria.")), "marcar_util_1")).medida;
datos.marcar_util_ultima = (await enviar(builder, contrato.call("marcar_util", dir(builder), u32(puesto), u32(N - 1),
  str("Anoté dónde se traba cada persona y corregí el orden de los botones.")), "marcar_util_100")).medida;
datos.ocultar = (await enviar(builder, contrato.call("ocultar", dir(builder), u32(puesto), u32(1)), "ocultar")).medida;

const total = datos.opiniones.reduce((s, o) => s + o.comision_stroops, 0);
datos.resumen = {
  total_100_opiniones_stroops: total,
  total_100_opiniones_xlm: total / 1e7,
  promedio_stroops: Math.round(total / N),
  minimo_stroops: Math.min(...datos.opiniones.map((o) => o.comision_stroops)),
  maximo_stroops: Math.max(...datos.opiniones.map((o) => o.comision_stroops)),
};
guardar();
console.log(datos.resumen);
