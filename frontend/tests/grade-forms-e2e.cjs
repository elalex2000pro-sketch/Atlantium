const assert = require('node:assert/strict');

async function verifyGradeForms(page, { WEB, request, token }) {
  const button = (parent, name) => parent.getByRole('button', { name, exact: true });
  const course = await request('/courses', token, 'POST', { name: 'Música' });
  const exam = await request('/grades', token, 'POST', {
    title: 'Ritmo y tempo', course_id: course.id, graded_at: '2031-04-04',
    max_score: 100, is_exam: true, weight: 20, notes: 'Anotación inicial',
  });
  const getGrades = () => request('/grades?course_id=' + course.id, token);
  const patches = [];
  page.on('request', req => {
    if (req.method() === 'PATCH' && req.url().endsWith('/grades/' + exam.id)) patches.push(req.postDataJSON());
  });

  await page.goto(WEB + '/academics');
  await page.getByRole('button').filter({ hasText: course.name }).first().click();
  const subject = page.getByRole('dialog', { name: course.name, exact: true });
  await button(subject, 'Editar Ritmo y tempo').click();
  const editor = page.getByRole('dialog', { name: 'Editar examen' });
  await editor.waitFor();
  const score = editor.locator('#exam-score');
  await score.pressSequentially('8,5');
  assert.equal(await score.inputValue(), '8,5', 'Una coma no debe multiplicar por diez la puntuación');
  await editor.locator('#exam-weight').fill('40,5');
  await editor.locator('#exam-max').fill('20');
  const save = button(editor, 'Guardar cambios');
  const box = await save.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 320 && box.y + box.height <= 640);
  await score.fill('8,5.1');
  await save.click();
  await editor.getByRole('alert').waitFor();
  assert.equal(patches.length, 0, 'Un decimal inválido no se puede guardar como nota pendiente');
  await score.fill('8,5');

  // Un cambio de otro dispositivo en una columna distinta se debe conservar.
  await request('/grades/' + exam.id, token, 'PATCH', { notes: 'Aula de música' });
  await page.route('**/grades/' + exam.id, route => route.fulfill({
    status: 503, json: { detail: 'No se pudo guardar el examen' },
  }), { times: 1 });
  await save.click();
  await editor.getByRole('alert').filter({ hasText: /guardar|disponible/i }).waitFor();
  assert.equal(await score.inputValue(), '8,5');
  await save.click();
  await editor.waitFor({ state: 'hidden' });
  assert.equal(patches.length, 2);
  assert.deepEqual(patches[1], { score: 8.5, max_score: 20, weight: 40.5 });
  const [stored] = await getGrades();
  assert.equal(stored.percentage, 42.5);
  assert.equal(stored.notes, 'Aula de música');

  await button(subject, 'Añadir nota').click();
  const form = subject.locator('#academic-add-grade');
  await form.getByPlaceholder('Parcial 1').fill('Lectura');
  await form.getByLabel('Nota', { exact: true }).pressSequentially('7,25');
  await form.getByLabel('Sobre', { exact: true }).fill('10');
  await button(form, 'Registrar').click();
  const reading = subject.getByRole('article', { name: 'Lectura', exact: true });
  await reading.waitFor();
  assert.equal((await getGrades()).find(g => g.title === 'Lectura').score, 7.25);
  await button(reading, 'Editar Lectura').click();
  await reading.getByLabel('Puntuación', { exact: true }).fill('8,75');
  await button(reading, 'Guardar nota').click();
  await button(reading, 'Guardar nota').waitFor({ state: 'hidden' });
  assert.equal((await getGrades()).find(g => g.title === 'Lectura').score, 8.75);
  await button(reading, 'Eliminar Lectura').click();
  await button(reading, 'Cancelar').click();
  assert.equal((await getGrades()).length, 2);
  await button(reading, 'Eliminar Lectura').click();
  await button(reading, 'Confirmar eliminación').click();
  await reading.waitFor({ state: 'hidden' });
  assert.equal((await getGrades()).length, 1);
}

async function verifyUnassignedExam(page, { WEB, request, token }) {
  // El alta rápida del Planificador admite un examen sin asignatura.
  const monday = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return date.toLocaleDateString('sv-SE');
  });
  const original = await request('/grades', token, 'POST', {
    title: 'Francés', graded_at: monday, is_exam: true,
  });
  await page.goto(WEB + '/planner');
  await page.getByRole('button', { name: 'Semana', exact: true }).first().click();
  await page.locator('[data-planner-week-grid]').getByText('Francés', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar examen' });
  await dialog.locator('#exam-title').fill('Francés en la biblioteca');
  const submit = dialog.getByRole('button', { name: 'Guardar cambios' });
  assert.ok(await submit.isEnabled());
  await submit.click();
  await dialog.waitFor({ state: 'hidden' });
  const [stored] = await request('/grades', token);
  assert.equal(stored.title, 'Francés en la biblioteca');
  assert.equal(stored.course_id, null);
  assert.equal(stored.score, null);
  // Recuperar y puntuar sin asignatura, incluso sin ninguna materia creada.
  await page.goto(WEB + '/academics');
  const unassigned = page.getByRole('region', { name: 'Exámenes sin asignatura' });
  const row = unassigned.getByRole('button', { name: /Francés en la biblioteca/ });
  await row.getByText(/Pendiente de nota/).waitFor();
  const search = page.getByRole('textbox', { name: /Buscar asignatura/ });
  await search.fill('italiano');
  await unassigned.waitFor({ state: 'hidden' });
  await search.fill('BIBLIOTECA');
  await row.click();
  await dialog.locator('#exam-score').fill('8,5');
  await submit.click();
  await dialog.waitFor({ state: 'hidden' });
  await row.getByText(/8,5\/10/).waitFor();

  const course = await request('/courses', token, 'POST', { name: 'Idiomas' });
  await page.reload();
  await row.getByText(/8,5\/10/).waitFor();
  await row.click();
  await dialog.locator('#exam-course').selectOption(course.id);
  await submit.click();
  await dialog.waitFor({ state: 'hidden' });
  await unassigned.waitFor({ state: 'hidden' });
  await search.fill('biblioteca');
  await page.getByRole('button').filter({ hasText: course.name }).first().click();
  await page.getByRole('button', { name: 'Editar ' + stored.title, exact: true }).waitFor();
  const grades = await request('/grades', token);
  assert.equal(grades.length, 1);
  assert.equal(grades[0].id, original.id);
  assert.equal(grades[0].course_id, course.id);
  assert.equal(grades[0].graded_at, stored.graded_at);
  assert.equal(grades[0].score, 8.5);
  await request('/grades/' + original.id, token, 'DELETE');
  await request('/courses/' + course.id, token, 'DELETE');
}

module.exports = { verifyGradeForms, verifyUnassignedExam };
