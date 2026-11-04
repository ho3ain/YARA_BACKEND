const ts = require('typescript');
const fs = require('fs'),
  path = require('path');
const root = process.cwd();
const files = [];
function visitDir(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) visitDir(p);
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts'))
      files.push(p);
  }
}
visitDir(path.join(root, 'src'));
function decs(n, s) {
  return (ts.canHaveDecorators(n) ? ts.getDecorators(n) || [] : []).map((x) =>
    x.expression.getText(s),
  );
}
function literalArg(dec) {
  if (!ts.isCallExpression(dec.expression)) return null;
  const arg = dec.expression.arguments[0];
  if (!arg) return '';
  return ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)
    ? arg.text
    : null;
}
const controllers = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  for (const node of sf.statements) {
    if (!ts.isClassDeclaration(node) || !node.name) continue;
    const ds = ts.canHaveDecorators(node) ? ts.getDecorators(node) || [] : [];
    const ctl = ds.find(
      (d) =>
        ts.isCallExpression(d.expression) &&
        d.expression.expression.getText(sf) === 'Controller',
    );
    if (!ctl) continue;
    const base = literalArg(ctl);
    const classDecorators = decs(node, sf);
    for (const m of node.members) {
      if (!ts.isMethodDeclaration(m) || !m.name) continue;
      const md = ts.canHaveDecorators(m) ? ts.getDecorators(m) || [] : [];
      for (const d of md) {
        if (!ts.isCallExpression(d.expression)) continue;
        const method = d.expression.expression.getText(sf).toUpperCase();
        if (
          ![
            'GET',
            'POST',
            'PUT',
            'PATCH',
            'DELETE',
            'OPTIONS',
            'HEAD',
            'ALL',
          ].includes(method)
        )
          continue;
        const sub = literalArg(d);
        const full =
          base !== null && sub !== null
            ? '/' +
              [base, sub]
                .filter(Boolean)
                .join('/')
                .replace(/^\/+|\/+$/g, '')
            : null;
        const normalized = full
          ? full.replace(/:([A-Za-z0-9_]+)/g, '{$1}')
          : null;
        controllers.push({
          class: node.name.text,
          handler: m.name.getText(sf),
          method,
          path: normalized,
          source: path.relative(root, file),
          classDecorators,
          methodDecorators: decs(m, sf),
          text: m.getText(sf),
        });
      }
    }
  }
}
const output =
  process.env.CONTROLLER_INVENTORY_OUTPUT ||
  path.join(root, 'docs/audit/evidence/controller-route-metadata.json');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(controllers, null, 2) + '\n');
console.log(`Wrote ${controllers.length} controller methods to ${output}`);
