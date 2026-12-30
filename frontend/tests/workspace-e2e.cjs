const assert = require("node:assert/strict");
const { student, newSession } = require("./pilot-e2e.cjs");

async function verifyWorkspace(browser, { WEB, request, pdfFixture, output }) {
  const user = await student(request, "Alumno del espacio");
  const note = await request("/notebooks", user.token, "POST", {
    title: "Apunte de prueba",
    content: "Texto inicial",
  });
  await request("/tasks", user.token, "POST", {
    title: "Ejercicios de álgebra",
  });
  for (const width of [1280, 390]) {
    const page = await newSession(browser, WEB, user, { width });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const panel = page.getByRole("dialog", { name: "Mi espacio" });
    const btn = (name, root = panel) =>
      root.getByRole("button", { name, exact: true });
    try {
      await page.goto(WEB + "/", { waitUntil: "networkidle" });
      await btn("Mis materiales y favoritos", page).click();
      const select = panel.getByLabel("Seleccionar Apunte de prueba", {
        exact: true,
      });
      await select.waitFor();
      await page.screenshot({ path: output + "/workspace-" + width + ".png" });
      await btn("Favorito · Apunte de prueba").click();
      await panel.getByRole("status").waitFor();
      await btn("Favoritos").click();
      await select.check();
      await btn("Vista previa").click();
      await panel.getByText("Texto inicial").waitFor();
      await btn("Volver").click();
      await btn("A la papelera").click();
      await btn("Deshacer", page).click();
      await select.waitFor();
      await btn("Favorito · Apunte de prueba").click();
      await select.waitFor({ state: "hidden" });
      await btn("Materiales").click();
      await select.waitFor();
      await panel.getByRole("button",{name:/^Seleccionar todo/}).click();
      await btn("Mover").click();
      await panel.getByLabel("Carpeta de destino").fill("Curso "+width);
      await btn("Confirmar").click();
      await btn("Curso "+width).waitFor();
      const result = await request("/workspace",user.token);
      assert.equal(result.filter(it=>it.folder==="Curso "+width).length,2);
      await btn("Deshacer",page).click();
      await btn("Curso "+width).waitFor({state:"hidden"});
      await btn("Crear").click();
      await btn("+ Tarea").waitFor();
      await btn("Cerrar panel").click();
      assert.equal(
        (await request("/notebooks/" + note.id, user.token)).content,
        "Texto inicial",
      );
      await page.keyboard.press("Control+Alt+n");
      await btn("+ Cuaderno").waitFor();
      await page.keyboard.press("Escape");
      await panel.waitFor({state:"hidden"});
      await page.goto(WEB + "/library");
      await page
        .locator("input[type=file]")
        .setInputFiles({
          name: "lectura.pdf",
          mimeType: "application/pdf",
          buffer: pdfFixture(),
        });
      const link = page.locator('a[href^="/library/"]:visible').first();
      await link.click();
      await page
        .locator(".pdf-reader canvas")
        .first()
        .waitFor({ timeout: 30000 });
      await btn("Estudiar con cuaderno", page).click();
      const editor = page.getByLabel("Contenido del cuaderno");
      await page.getByLabel("Cuaderno de estudio activo").selectOption(note.id);
      const saved = page.waitForResponse(
        (r) =>
          r.request().method() === "PATCH" &&
          r.url().endsWith("/notebooks/" + note.id) &&
          r.request().postDataJSON().content.includes("pág. 1"),
      );
      await editor.fill("Prueba de lectura " + width);
      await btn("Vincular página 1", page).click();
      assert.match(await editor.inputValue(), /pág. 1/);
      assert.ok(!(await editor.inputValue()).includes("/library/"));
      await page.screenshot({ path: output + "/study-" + width + ".png" });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.keyboard.press("Control+s");
      assert.ok((await saved).ok());
      assert.match(
        (await request("/notebooks/" + note.id, user.token)).content,
        /pág. 1/,
      );
      const currentPath = page.url();
      await page.locator("a[data-citation]").first().click();
      assert.equal(page.url(),currentPath);
      if (width === 390) {
        await btn("Apuntes", page).click();
        await btn("Ver PDF", page).click();
        await btn("Apuntes", page).click();
        assert.match(await editor.inputValue(), /pág. 1/);
      }
      await btn("Cerrar apuntes", page).click();
      assert.deepEqual(errors, []);
      console.log("PASS Mis materiales, deshacer y lectura", width);
    } catch (error) {
      await page.screenshot({ path: output + "/workspace-error.png" });
      throw error;
    } finally {
      await page.context().close();
    }
    await request("/notebooks/" + note.id, user.token, "PATCH", {
      content: "Texto inicial",
    });
  }
}
module.exports = { verifyWorkspace };
