"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  buildApiForwardUrl,
  createLocalHttpsHandler,
  hasLocalWebBundle,
  registerLocalAppProtocol,
  resolveLocalBundleFile,
} = require("./local-app-protocol.cjs");

function createTempBundle() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlantium-bundle-test-"));
  const write = (rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  };
  write("index.html", "<html><body>home</body></html>");
  write("planner/index.html", "<html><body>planner</body></html>");
  write("classes/__shell__/index.html", "<html><body>class-shell</body></html>");
  write("classes/__shell__/index.txt", "class-rsc-payload");
  write("library/__shell__/index.html", "<html><body>library-shell</body></html>");
  write("office/__shell__/index.html", "<html><body>office-shell</body></html>");
  write("_next/static/css/app.css", "body{color:black}");
  write("pdf.worker.min.mjs", "export default {};");
  return dir;
}

test("resolveLocalBundleFile sirve rutas estáticas, dinámicas __shell__ y bloquea traversal", () => {
  const root = createTempBundle();
  try {
    assert.equal(hasLocalWebBundle(root), true);
    assert.equal(resolveLocalBundleFile(root, "/"), path.join(root, "index.html"));
    assert.equal(resolveLocalBundleFile(root, "/planner"), path.join(root, "planner/index.html"));
    assert.equal(resolveLocalBundleFile(root, "/planner/"), path.join(root, "planner/index.html"));
    assert.equal(
      resolveLocalBundleFile(root, "/_next/static/css/app.css"),
      path.join(root, "_next/static/css/app.css"),
    );

    // Rutas dinámicas [id] -> __shell__
    assert.equal(
      resolveLocalBundleFile(root, "/classes/abc-123-uuid"),
      path.join(root, "classes/__shell__/index.html"),
    );
    assert.equal(
      resolveLocalBundleFile(root, "/classes/abc-123-uuid/index.txt"),
      path.join(root, "classes/__shell__/index.txt"),
    );
    assert.equal(
      resolveLocalBundleFile(root, "/library/book-99"),
      path.join(root, "library/__shell__/index.html"),
    );
    assert.equal(
      resolveLocalBundleFile(root, "/office/doc-42"),
      path.join(root, "office/__shell__/index.html"),
    );

    // Seguridad: traversal y null bytes rechazados (no escapan de root)
    assert.equal(resolveLocalBundleFile(root, "/../../../etc/passwd"), null);
    assert.equal(resolveLocalBundleFile(root, "/%2e%2e/%2e%2e/package.json"), null);
    assert.equal(resolveLocalBundleFile(root, "/index.html%00.png"), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("createLocalHttpsHandler sirve bundle local, hace proxy de /api/* y pasa dominios externos", async () => {
  const root = createTempBundle();
  const forwarded = [];
  const netFetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    forwarded.push({ url, method: init?.method || input?.method || "GET" });
    return new Response(JSON.stringify({ ok: true, url }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const handler = createLocalHttpsHandler({
      bundleRoot: root,
      bundledOrigins: ["https://academicautopilot.vercel.app"],
      apiBaseUrl: "https://api.example.test",
      netFetch,
    });

    // 1. Página principal desde disco local (sin red)
    const homeRes = await handler(new Request("https://academicautopilot.vercel.app/"));
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get("X-Atlantium-Local-Bundle"), "1");
    assert.match(await homeRes.text(), /home/);
    assert.equal(forwarded.length, 0);

    // 2. CSS inmutable con Cache-Control largo
    const cssRes = await handler(new Request("https://academicautopilot.vercel.app/_next/static/css/app.css"));
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get("Content-Type"), /text\/css/);
    assert.match(cssRes.headers.get("Cache-Control"), /immutable/);

    // 3. /api/* reenviado al backend real preservando query string
    const apiRes = await handler(new Request("https://academicautopilot.vercel.app/api/v1/tasks?status=pending"));
    assert.equal(apiRes.status, 200);
    assert.equal(forwarded.length, 1);
    assert.equal(forwarded[0].url, "https://api.example.test/api/v1/tasks?status=pending");

    // 4. Dominio externo pasa sin interceptar
    const extRes = await handler(new Request("https://api.github.com/repos/test/test"));
    assert.equal(extRes.status, 200);
    assert.equal(forwarded.length, 2);
    assert.equal(forwarded[1].url, "https://api.github.com/repos/test/test");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("registerLocalAppProtocol devuelve false si no existe app-web y true cuando está listo", () => {
  const root = createTempBundle();
  try {
    let registeredScheme = null;
    const mockSession = {
      protocol: {
        handle(scheme) {
          registeredScheme = scheme;
        },
      },
    };
    assert.equal(
      registerLocalAppProtocol({
        appSession: mockSession,
        bundleRoot: path.join(root, "no-existe"),
        bundledOrigins: ["https://academicautopilot.vercel.app"],
        netFetch: async () => new Response("ok"),
      }),
      false,
    );
    assert.equal(registeredScheme, null);

    assert.equal(
      registerLocalAppProtocol({
        appSession: mockSession,
        bundleRoot: root,
        bundledOrigins: ["https://academicautopilot.vercel.app"],
        netFetch: async () => new Response("ok"),
      }),
      true,
    );
    assert.equal(registeredScheme, "https");
    assert.equal(
      buildApiForwardUrl("https://api.example.test/", "https://academicautopilot.vercel.app/api/v1/me?x=1"),
      "https://api.example.test/api/v1/me?x=1",
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("resolveLocalBundleFile soporta IDs con punto en rutas dinámicas sin exponer assets inexistentes", () => {
  const root = createTempBundle();
  try {
    assert.equal(
      resolveLocalBundleFile(root, "/classes/2024.1"),
      path.join(root, "classes", "__shell__", "index.html"),
    );
    assert.equal(
      resolveLocalBundleFile(root, "/classes/missing.png"),
      null,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
