async function logoutViaSidebarMenu(page, { evaluateClick = false } = {}) {
  const menuitem = page.getByRole('menuitem', { name: 'Cerrar sesión', exact: true });
  if (!(await menuitem.isVisible().catch(() => false))) {
    const trigger = page.locator('aside[aria-label="Barra lateral"] button[aria-haspopup="menu"]').first();
    if (evaluateClick) {
      await trigger.evaluate((el) => el.click());
      await menuitem.waitFor({ state: 'attached', timeout: 5000 });
    } else {
      await trigger.click();
    }
  }
  if (evaluateClick) {
    await menuitem.evaluate((el) => el.click());
  } else {
    await menuitem.click();
  }
}

module.exports = { logoutViaSidebarMenu };
