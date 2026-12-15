/* Pruebas del filtro de /api/send: qué se patrocina y qué no.
   Arma XDR real con stellar-sdk y lo pasa por las mismas funciones que usa la ruta.
   Correr con `npm test` en esta carpeta. */
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { xdr, Address, Keypair, StrKey, nativeToScVal } from "@stellar/stellar-sdk";

const require = createRequire(import.meta.url);
const { revisarFunc, cuentasQueAutorizan } = require("../api/send.js");
const TOUCHGRASS = require("../demo/testnet.json").contrato;
const WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const otroContrato = StrKey.encodeContract(Buffer.alloc(32, 7));
const cuentaPasskey = StrKey.encodeContract(Buffer.alloc(32, 9));

const llamada = (contrato) => xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
  contractAddress: new Address(contrato).toScAddress(), functionName: "opinar",
  args: [new Address(cuentaPasskey).toScVal(), nativeToScVal(1, { type: "u32" }), nativeToScVal("hola", { type: "string" })],
})).toXDR("base64");

const crear = (hash) => xdr.HostFunction.hostFunctionTypeCreateContractV2(new xdr.CreateContractArgsV2({
  contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({
    address: new Address(Keypair.random().publicKey()).toScAddress(), salt: Buffer.alloc(32, 3) })),
  executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(hash, "hex")),
  constructorArgs: [],
})).toXDR("base64");

const auth = (direccion) => new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
    address: new Address(direccion).toScAddress(), nonce: 5n, signatureExpirationLedger: 100, signature: xdr.ScVal.scvVoid() })),
  rootInvocation: new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
      contractAddress: new Address(TOUCHGRASS).toScAddress(), functionName: "opinar", args: [] })),
    subInvocations: [] }),
}).toXDR("base64");
const authOrigen = new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
  rootInvocation: new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
      contractAddress: new Address(TOUCHGRASS).toScAddress(), functionName: "opinar", args: [] })),
    subInvocations: [] }),
}).toXDR("base64");

assert.deepEqual(revisarFunc(llamada(TOUCHGRASS)), { tipo: "llamada" });
assert.throws(() => revisarFunc(llamada(otroContrato)), /solo se patrocinan llamadas al contrato Touchgrass/);
assert.deepEqual(revisarFunc(crear(WASM)), { tipo: "crear" });
assert.throws(() => revisarFunc(crear("ab".repeat(32))), /smart account aceptado/);
assert.throws(() => revisarFunc(xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.alloc(64)).toXDR("base64")), /no admitida/);
assert.throws(() => revisarFunc("AAAA"), /inválida/);

assert.deepEqual(cuentasQueAutorizan([auth(cuentaPasskey)]), [Buffer.alloc(32, 9).toString("hex")]);
assert.throws(() => cuentasQueAutorizan([auth(Keypair.random().publicKey())]), /creadas con passkey/);
assert.throws(() => cuentasQueAutorizan([authOrigen]), /creadas con passkey/);
assert.throws(() => cuentasQueAutorizan([]), /inválidas/);

console.log("ok: 10 casos del filtro de /api/send");
