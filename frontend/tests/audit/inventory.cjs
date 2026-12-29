/* Inventario por origen JSX. Las marcas se añaden exclusivamente a la copia temporal. */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const tags = new Set([
  'button', 'a', 'input', 'textarea', 'select', 'summary', 'form',
  'Button', 'Link', 'Input', 'Checkbox', 'Switch',
]);
const roles = new Set(['button', 'link', 'tab', 'switch', 'checkbox', 'radio', 'menuitem', 'option', 'slider']);
const wrappers = /^components\/ui\/(button|input|checkbox|switch)\.tsx$/;
// Cada uso de estos componentes representa una herramienta distinta. El botón
// nativo de la copia temporal recibe la marca de su invocación.
const controlsByUse = new Set([
  'ToolButton', 'OfficeActionButton', 'FolderButton', 'SegmentedControl', 'ViewToggle', 'SelectMenu',
]);

function instrument(source, file, controls) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const insertions = [];
  function visit(node) {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText(tree).replace(/^motion\./, '');
      const attrs = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map(prop => [
        prop.name.getText(tree), prop.initializer && ts.isStringLiteral(prop.initializer) ? prop.initializer.text : '',
      ]));
      const owner = tag === 'button' && ts.findAncestor(node, ancestor =>
        ts.isFunctionDeclaration(ancestor) || ts.isFunctionExpression(ancestor));
      const forward = owner && controlsByUse.has(owner.name?.text) && attrs.get('role') !== 'option';
      const interactive = tags.has(tag) || controlsByUse.has(tag) || roles.has(attrs.get('role')) ||
        (attrs.has('tabIndex') && (attrs.has('onKeyDown') || attrs.has('onClick')));
      if (forward) {
        insertions.push({ index: node.attributes.pos, value: '{arguments[0]["data-pilot-control"]}' });
      } else if (interactive && !attrs.has('asChild') && attrs.get('type') !== 'hidden') {
        const firstText = ts.isJsxElement(node.parent)
          ? node.parent.children.find(child => ts.isJsxText(child) && child.text.trim())?.text.trim()
          : '';
        const label = attrs.get('aria-label') || attrs.get('title') || attrs.get('placeholder') ||
          attrs.get('ariaLabel') || attrs.get('label') || firstText || attrs.get('id') || '';
        const pos = tree.getLineAndCharacterOfPosition(node.getStart(tree));
        const id = controls.length;
        controls.push({
          id, file, line: pos.line + 1, column: pos.character + 1,
          type: attrs.get('role') || attrs.get('type') || tag,
          label: label.replace(/\s+/g, ' ').slice(0, 100),
        });
        insertions.push({ index: node.attributes.pos, value: JSON.stringify(String(id)) });
      }
    }
    ts.forEachChild(node, visit);
  }
  if (!wrappers.test(file)) visit(tree);
  for (const { index, value } of insertions.reverse()) {
    source = source.slice(0, index) + ' data-pilot-control=' + value + source.slice(index);
  }
  return source;
}

// Indicio para la revisión manual, sin excluir código histórico del inventario.
function importsFromApp(src, files) {
  const pending = [...files].filter(f => /^app\/(.+\/)?(page|layout|default|error|global-error|loading|not-found|template)\.tsx$/.test(f));
  const seen = new Set();
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(path.join(src, file), 'utf8');
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (!fileName.startsWith('@/') && !fileName.startsWith('.')) continue;
      const base = fileName.startsWith('@/') ? fileName.slice(2) : path.posix.join(path.posix.dirname(file), fileName);
      const found = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
        .map(ext => base + ext).find(f => files.has(f));
      if (found) pending.push(found);
    }
  }
  return seen;
}

function inventory(src, copy) {
  const controls = [], routes = [];
  const files = fs.readdirSync(src, { recursive: true }).filter(f => /\.tsx?$/.test(f)).map(f => f.replaceAll('\\', '/')).sort();
  const imported = importsFromApp(src, new Set(files));
  for (const file of files.filter(f => f.endsWith('.tsx'))) {
    if (/^app\/(.+\/)?page\.tsx$/.test(file)) routes.push(file.slice(3, -9) || '/');
    const code = fs.readFileSync(path.join(src, file), 'utf8');
    const marked = instrument(code, file, controls);
    if (copy && code !== marked) {
      const parsed = ts.createSourceFile(file, marked, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
      if (parsed.parseDiagnostics.length) throw new Error('Sintaxis del inventario: ' + file);
      fs.writeFileSync(path.join(copy, file), marked);
    }
  }
  for (const row of controls) row.imported = imported.has(row.file);
  return { routes, controls };
}

module.exports = { inventory, instrument };
