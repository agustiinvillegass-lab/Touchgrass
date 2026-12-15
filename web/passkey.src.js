/* Entrada con passkey para la demo de Touchgrass.

   Este archivo es la fuente. `npm run build` (en esta carpeta) lo empaqueta con
   Smart Account Kit en demo/js/passkey.js, que es lo que carga el navegador.

   Cada persona tiene un smart account de OpenZeppelin (un contrato en Stellar)
   cuya única llave es el passkey de su celular: huella, cara o PIN. No hay frase
   semilla ni extensión. Las transacciones no las paga la persona: salen por
   /api/send, que les pone la clave del relayer en el servidor.

   La demo usa su propia copia de stellar-sdk (js/stellar-sdk-17.5.0.min.js) y
   este paquete trae otra adentro. Los objetos de una no sirven en la otra, así
   que los argumentos cruzan como XDR en base64. */
import { SmartAccountKit, IndexedDBStorage } from "smart-account-kit";
import { contract, xdr } from "@stellar/stellar-sdk";

/* Despliegue compartido de testnet (stellar-accounts v0.8.0), tomado de
   demo/.env.example del repo stellar/smart-account-kit. */
const WASM_CUENTA = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const VERIFICADOR_WEBAUTHN = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

let kit = null, cfg = null;

function hayPasskeys() {
  return typeof window !== "undefined" && !!window.PublicKeyCredential && !!window.indexedDB && window.isSecureContext;
}

/* `c` es demo/testnet.json: { rpc, passphrase, contrato }. */
function iniciar(c) {
  cfg = c;
  if (kit || !hayPasskeys()) return;
  kit = new SmartAccountKit({
    rpcUrl: c.rpc,
    networkPassphrase: c.passphrase,
    accountWasmHash: WASM_CUENTA,
    webauthnVerifierAddress: VERIFICADOR_WEBAUTHN,
    relayerUrl: new URL("/api/send", location.origin).href,
    storage: new IndexedDBStorage(),
    rpName: "Touchgrass",
    timeoutInSeconds: 30,
  });
}

function exigir() {
  if (!kit) throw new Error("Este navegador no tiene passkeys");
  return kit;
}

/* El usuario cerró la ventana de la huella: no es un error que mostrar. */
function cancelo(e) {
  const nombres = ["NotAllowedError", "AbortError"];
  return nombres.includes(e && e.name) || nombres.includes(e && e.cause && e.cause.name);
}

/* Sesión guardada en este navegador, sin pedir la huella. */
async function restaurar() {
  if (!kit) return null;
  try { const r = await kit.connectWallet(); return r ? kit.contractId || null : null; }
  catch (e) { return null; }
}

/* Crea el passkey y despliega el smart account por el relayer. */
async function crear(nombre) {
  const k = exigir();
  const r = await k.createWallet("Touchgrass", nombre || "Touchgrass", { autoSubmit: true });
  if (r && r.submitResult && r.submitResult.success === false) {
    throw new Error(r.submitResult.error ? r.submitResult.error.message : "no se pudo desplegar la cuenta");
  }
  if (!k.contractId) throw new Error("la cuenta no quedó conectada");
  return { direccion: k.contractId, hash: (r && r.submitResult && r.submitResult.hash) || null };
}

/* Entra a una cuenta que ya existe: el celular muestra sus passkeys. */
async function entrar() {
  const k = exigir();
  await k.connectWallet({ prompt: true });
  if (!k.contractId) throw new Error("no se encontró una cuenta para ese passkey");
  return { direccion: k.contractId };
}

async function salir() { if (kit) await kit.disconnect(); }

/* Llama a `fn` del contrato Touchgrass. `args` son ScVal en base64.
   Pide la huella una vez y envía por el relayer. Devuelve el hash. */
async function enviar(fn, args) {
  const k = exigir();
  if (!k.contractId) throw new Error("primero entra con tu huella");
  const tx = await contract.AssembledTransaction.build({
    contractId: cfg.contrato,
    method: fn,
    args: args.map((a) => xdr.ScVal.fromXDR(a, "base64")),
    networkPassphrase: cfg.passphrase,
    rpcUrl: cfg.rpc,
    parseResultXdr: (v) => v,
  });
  const r = await k.signAndSubmit(tx);
  if (!r.success) {
    const e = new Error((r.error && r.error.message) || "la transacción falló");
    e.codigo = r.error && r.error.code;
    throw e;
  }
  return r.hash;
}

window.TOUCHGRASS_PASSKEY = {
  hayPasskeys, iniciar, restaurar, crear, entrar, salir, enviar, cancelo,
  get direccion() { return (kit && kit.contractId) || null; },
  get credencial() { return (kit && kit.credentialId) || null; },
};
