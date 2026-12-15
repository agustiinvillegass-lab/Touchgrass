/* Conexión de la demo con el contrato Touchgrass en Stellar testnet.
   Lee demo/testnet.json (lo escribe el workflow "Desplegar en testnet") y expone
   window.TOUCHGRASS_RED con lecturas (simuladas en el RPC, sin costo) y escrituras
   (transacciones reales en testnet).
   Hay dos formas de firmar:
   - Passkey: un smart account cuya llave es la huella del celular (js/passkey.js).
     Las comisiones las paga el relayer a través de /api/send.
   - Cuenta de prueba: una llave que vive en este navegador y se financia con
     Friendbot. Queda como respaldo donde no hay passkeys o si el relayer falla,
     y la demo siempre dice cuál de las dos se está usando. */
(function () {
  "use strict";
  var S = window.StellarSdk;
  var base = (document.currentScript && document.currentScript.src) || location.href;
  var URL_CFG = new URL("../testnet.json", base).href;
  var CLAVE = "touchgrass-testnet-cuenta";

  var PK = window.TOUCHGRASS_PASSKEY || null;
  var cfg = null, server = null, kp = null, enCurso = Promise.resolve();
  /* Dirección del smart account (C…) cuando se entró con passkey. */
  var cuentaPasskey = null;

  function hex(h) { var a = new Uint8Array(h.length / 2); for (var i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16); return a; }
  var A = {
    dir: function (g) { return S.nativeToScVal(g, { type: "address" }); },
    u32: function (n) { return S.nativeToScVal(n, { type: "u32" }); },
    u64: function (n) { return S.nativeToScVal(BigInt(n), { type: "u64" }); },
    bool: function (b) { return S.nativeToScVal(!!b, { type: "bool" }); },
    str: function (s) { return S.nativeToScVal(String(s), { type: "string" }); },
    bytes: function (u8) { return S.xdr.ScVal.scvBytes(u8); }
  };

  var listo = (async function () {
    if (!S) throw new Error("No cargó stellar-sdk");
    var r = await fetch(URL_CFG, { cache: "no-store" });
    if (!r.ok) throw new Error("Todavía no hay despliegue en testnet (falta testnet.json)");
    cfg = await r.json();
    server = new S.rpc.Server(cfg.rpc);
    try { var s = localStorage.getItem(CLAVE); if (s) kp = S.Keypair.fromSecret(s); } catch (e) {}
    if (PK) { try { PK.iniciar(cfg); cuentaPasskey = await PK.restaurar(); } catch (e) {} }
    return cfg;
  })();

  function tx(origen, fn, args) {
    return new S.TransactionBuilder(origen, { fee: S.BASE_FEE, networkPassphrase: cfg.passphrase })
      .addOperation(new S.Contract(cfg.contrato).call(fn, ...args))
      .setTimeout(60).build();
  }

  async function leer(fn, args) {
    await listo;
    var sim = await server.simulateTransaction(tx(new S.Account(cfg.personas.organizador, "0"), fn, args || []));
    if (S.rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return S.scValToNative(sim.result.retval);
  }

  async function cuenta() {
    await listo;
    if (kp) return kp;
    var nueva = S.Keypair.random();
    var r = await fetch("https://friendbot.stellar.org/?addr=" + encodeURIComponent(nueva.publicKey()));
    if (!r.ok) throw new Error("Friendbot no pudo crear la cuenta de prueba");
    kp = nueva;
    try { localStorage.setItem(CLAVE, kp.secret()); } catch (e) {}
    return kp;
  }

  // Las escrituras van en fila: cada una usa el número de secuencia de la anterior.
  function escribir(fn, args) {
    var p = enCurso.then(async function () {
      await listo;
      if (cuentaPasskey) {
        // Con passkey: la persona firma con su huella y el relayer paga la comisión.
        var yo = cuentaPasskey, vals = await args({ publicKey: function () { return yo; } });
        return PK.enviar(fn, vals.map(function (v) { return v.toXDR("base64"); }));
      }
      var k = await cuenta();
      var argumentos = await args(k);
      var t = await server.prepareTransaction(tx(await server.getAccount(k.publicKey()), fn, argumentos));
      t.sign(k);
      var env = await server.sendTransaction(t);
      if (env.status === "ERROR") throw new Error("La red rechazó la transacción");
      // Espera la confirmación (unos 5 s en testnet), hasta 60 s.
      var fin = { status: "NOT_FOUND" };
      for (var i = 0; i < 60 && fin.status === "NOT_FOUND"; i++) {
        await new Promise(function (r) { setTimeout(r, 1000); });
        fin = await server.getTransaction(env.hash);
      }
      if (fin.status !== "SUCCESS") throw new Error(fin.status === "NOT_FOUND" ? "sin confirmación en 60 s" : "la transacción falló");
      return env.hash;
    });
    enCurso = p.catch(function () {});
    return p;
  }

  // Firma del QR de la puerta del evento demo (la llave es pública solo en testnet).
  async function firmaPuerta(evento) {
    var ventana = Math.floor(Date.now() / 30000);
    var prefijo = new TextEncoder().encode("touchgrass:puerta:");
    var n = prefijo.length;
    var m = new Uint8Array(n + 4 + 8);
    m.set(prefijo, 0);
    new DataView(m.buffer).setUint32(n, evento);
    new DataView(m.buffer).setBigUint64(n + 4, BigInt(ventana));
    var puerta = S.Keypair.fromRawEd25519Seed(hex(cfg.puerta_semilla));
    return { ventana: ventana, firma: new Uint8Array(puerta.sign(m)) };
  }

  /* La cuenta con la que se firma: el smart account si hay passkey, si no la de prueba. */
  function yo() { return cuentaPasskey || (kp ? kp.publicKey() : null); }

  window.TOUCHGRASS_RED = {
    listo: listo,
    get cfg() { return cfg; },
    /* "passkey" o "prueba": con qué se está firmando. */
    get modo() { return cuentaPasskey ? "passkey" : "prueba"; },
    get hayPasskeys() { return !!(PK && PK.hayPasskeys()); },
    get direccion() { return yo(); },
    /* Crea el passkey y despliega el smart account por el relayer. */
    crearConHuella: async function (nombre) {
      await listo;
      var r = await PK.crear(nombre); cuentaPasskey = r.direccion; return r;
    },
    /* Entra a un smart account que ya existe con un passkey de este celular. */
    entrarConHuella: async function () {
      await listo;
      var r = await PK.entrar(); cuentaPasskey = r.direccion; return r;
    },
    canceloHuella: function (e) { return !!(PK && PK.cancelo(e)); },
    enlaceTx: function (h) { return cfg.explorador + "/tx/" + h; },
    enlaceContrato: function () { return cfg.explorador + "/contract/" + cfg.contrato; },
    enlaceCuenta: function () { var d = yo(); return d ? cfg.explorador + (d[0] === "C" ? "/contract/" : "/account/") + d : null; },
    cuenta: cuenta,
    contar: function () { return leer("contar", [A.u32(cfg.evento)]); },
    juntos: function () { return leer("juntos_ahora", [A.u32(cfg.evento)]); },
    nivel: async function () { if (!yo()) return 0; return Number(await leer("nivel", [A.dir(yo())])); },
    progreso: async function () { if (!yo()) return null; return leer("progreso", [A.dir(yo())]); },
    asistio: async function () { if (!yo()) return false; return leer("asistio", [A.dir(yo()), A.u32(cfg.evento)]); },
    checkIn: function (visible) {
      return escribir("check_in", async function (k) {
        var f = await firmaPuerta(cfg.evento);
        return [A.dir(k.publicKey()), A.u32(cfg.evento), A.bool(visible), A.u64(f.ventana), A.bytes(f.firma)];
      });
    },
    pintar: function (x, y, color) {
      return escribir("pintar", function (k) { return [A.dir(k.publicKey()), A.u32(x % 32), A.u32(y % 32), A.u32(color % 8)]; });
    },
    conectar: function (con, enEvento) {
      return escribir("proponer_conexion", function (k) { return [A.dir(k.publicKey()), A.dir(con), A.u32(enEvento ? cfg.evento : 0)]; });
    },
    visibilidad: function (visible) {
      return escribir("cambiar_visibilidad", function (k) { return [A.dir(k.publicKey()), A.u32(cfg.evento), A.bool(visible)]; });
    },

    /* ---- Feria de proyectos: puestos, opiniones, avances y noche de feria ----
       Escrituras devuelven el hash de la tx; el id que retorna el contrato se lee
       después (puestos()/ferias()) porque la fila de escritura solo guarda el hash. */
    abrirPuesto: function (nombre, idea, etapa, buscaEquipo) {
      return escribir("abrir_puesto", function (k) { return [A.dir(k.publicKey()), A.str(nombre), A.str(idea), A.u32(etapa), A.bool(buscaEquipo)]; });
    },
    mostrarAvance: function (puesto, nota) {
      return escribir("mostrar_avance", function (k) { return [A.dir(k.publicKey()), A.u32(puesto), A.str(nota)]; });
    },
    opinar: function (puesto, texto) {
      return escribir("opinar", function (k) { return [A.dir(k.publicKey()), A.u32(puesto), A.str(texto)]; });
    },
    marcarUtil: function (puesto, opinion, queHice) {
      return escribir("marcar_util", function (k) { return [A.dir(k.publicKey()), A.u32(puesto), A.u32(opinion), A.str(queHice)]; });
    },
    /* La feria va ligada al evento demo: solo vota quien hizo check-in ahí. */
    crearFeria: function (puestos, inicio, fin) {
      return escribir("crear_feria", function (k) {
        return [A.dir(k.publicKey()), A.u32(cfg.evento), S.xdr.ScVal.scvVec(puestos.map(A.u32)), A.u64(inicio), A.u64(fin)];
      });
    },
    ocultar: function (puesto, opinion) {
      return escribir("ocultar", function (k) { return [A.dir(k.publicKey()), A.u32(puesto), A.u32(opinion)]; });
    },
    votar: function (feria, puesto) {
      return escribir("votar", function (k) { return [A.dir(k.publicKey()), A.u32(feria), A.u32(puesto)]; });
    },
    puesto: function (id) { return leer("puesto", [A.u32(id)]); },
    puestos: async function () { return Number(await leer("puestos", [])); },
    /* El contrato entrega las opiniones visibles por páginas de 20; aquí se juntan todas.
       Cada una trae su `indice`, que es el que pide marcar_util. */
    opiniones: async function (puesto) {
      var p = await leer("puesto", [A.u32(puesto)]);
      var total = Number((p && p.opiniones) || 0), todas = [];
      for (var desde = 0; desde < total; desde += 20) {
        var pagina = await leer("opiniones", [A.u32(puesto), A.u32(desde), A.u32(20)]);
        todas = todas.concat(pagina || []);
      }
      return todas;
    },
    avances: function (puesto) { return leer("avances", [A.u32(puesto)]); },
    feria: function (id) { return leer("feria", [A.u32(id)]); },
    resultados: async function (feria) { var r = await leer("resultados", [A.u32(feria)]); return (r || []).map(Number); },
    reputacion: async function (persona) {
      var g = persona || yo();
      if (!g) return 0;
      return Number(await leer("reputacion", [A.dir(g)]));
    },
    ferias: async function () { return Number(await leer("ferias", [])); }
  };
})();
