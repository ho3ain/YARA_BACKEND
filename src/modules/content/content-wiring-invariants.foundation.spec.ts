import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Wiring invariants for the content module, checked against the source.
 *
 * These three properties were each broken in this codebase and none of them was
 * visible to a unit test: a unit spec hands its service a repository stub and never
 * asks whether Nest could have provided it, and it never builds a QueryBuilder, so a
 * join that PostgreSQL and TypeORM both reject stays invisible too. Every one of the
 * three failures below produced a 500 or a boot failure that a real request would
 * have hit immediately, which is exactly what makes them worth pinning here, where
 * they cost nothing to check.
 */
const MODULE_ROOT = join(__dirname);
const SRC_ROOT = join(__dirname, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) {
      out.push(full);
    }
  }
  return out;
}

const sourceOf = (file: string): string => readFileSync(file, 'utf8');
const moduleSource = sourceOf(join(MODULE_ROOT, 'content.module.ts'));

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Entities whose repository a module provides through `TypeOrmModule.forFeature`. */
function forFeatureOf(text: string): string[] {
  const out: string[] = [];
  for (const match of withoutComments(text).matchAll(
    /forFeature\(\[([\s\S]*?)\]\)/g,
  )) {
    for (const token of match[1]!.split(',')) {
      const name = token.trim();
      if (/^[A-Z][\w]*$/.test(name)) out.push(name);
    }
  }
  return out;
}

/**
 * What a service in the content module can inject as a repository: what the module
 * registers itself, plus what an imported module hands on by exporting
 * `TypeOrmModule` (the way this codebase reuses the auth and profile repositories
 * rather than declaring its own).
 */
function availableRepositories(): Set<string> {
  const available = new Set(forFeatureOf(moduleSource));
  for (const match of moduleSource.matchAll(/^\s*([A-Z][\w]*Module),$/gm)) {
    const name = match[1]!;
    const dirName = name
      .replace(/Module$/, '')
      .replace(/([A-Z])/g, '-$1')
      .toLowerCase()
      .replace(/^-/, '');
    let text: string;
    try {
      text = readFileSync(
        join(SRC_ROOT, 'modules', dirName, `${dirName}.module.ts`),
        'utf8',
      );
    } catch {
      continue;
    }
    const exportsBlock =
      /exports:\s*\[([\s\S]*?)\]/.exec(withoutComments(text))?.[1] ?? '';
    if (exportsBlock.includes('TypeOrmModule')) {
      for (const entity of forFeatureOf(text)) available.add(entity);
    }
  }
  return available;
}

describe('content module wiring invariants', () => {
  const files = walk(MODULE_ROOT);

  it('provides a repository for every @InjectRepository in the module', () => {
    const registered = availableRepositories();
    const missing: string[] = [];
    for (const file of files) {
      const src = sourceOf(file);
      const pattern = /@InjectRepository\(\s*([A-Z][\w]*)\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(src)) !== null) {
        const entity = match[1]!;
        if (!registered.has(entity)) {
          missing.push(`${relative(SRC_ROOT, file)} -> ${entity}`);
        }
      }
    }
    // Without this, the application does not start: Nest resolves the repository at
    // boot and answers "can't resolve dependencies of the ContentAudienceSubjectService".
    expect(missing).toEqual([]);
  });

  it('only injects services from modules that ContentModule imports and that export them', () => {
    const problems: string[] = [];
    for (const file of files) {
      const src = sourceOf(file);
      const pattern = /from '\.\.\/([\w-]+)\/services\/([\w.]+)\.service'/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(src)) !== null) {
        const moduleName = match[1]!;
        const serviceFile = match[2]!;
        if (moduleName === 'content') continue;
        const moduleFile = join(
          SRC_ROOT,
          'modules',
          moduleName,
          `${moduleName}.module.ts`,
        );
        let moduleText: string;
        try {
          moduleText = readFileSync(moduleFile, 'utf8');
        } catch {
          continue; // the provider lives somewhere else; the boot test covers it
        }
        const exported =
          new RegExp(`exports:\\s*\\[([\\s\\S]*?)\\]`).exec(moduleText)?.[1] ??
          '';
        const className =
          serviceFile.charAt(0).toUpperCase() + serviceFile.slice(1);
        const globalModule = /@Global\\(\\)/.test(moduleText);
        const importedHere = new RegExp(
          `\\b${moduleName
            .split('-')
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join('')}Module\\b`,
        ).test(moduleSource);
        if (!importedHere && !globalModule) {
          problems.push(
            `${relative(SRC_ROOT, file)} uses ${className} from ${moduleName}, which ContentModule does not import`,
          );
        } else if (
          !globalModule &&
          !exported.includes(className) &&
          !exported.includes('TypeOrmModule')
        ) {
          problems.push(
            `${relative(SRC_ROOT, file)} injects ${className}, provided by ${moduleName}Module but not exported by it`,
          );
        }
      }
    }
    // `Nest can't resolve dependencies of the …` at boot is the only way this fails,
    // so it is worth a test rather than a production deploy.
    expect(problems).toEqual([]);
  });

  it('never joins with a schema-qualified string, which a QueryBuilder reads as an alias path', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const src = sourceOf(file);
      const pattern =
        /\.(?:inner|left|right|full)[a-zA-Z]*Join\(\s*['"`]([\w"]+\.[\w"]+)['"`]/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(src)) !== null) {
        offenders.push(`${relative(SRC_ROOT, file)} -> ${match[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the estimate query and the compiled rule on the same patient alias', () => {
    const compiler = sourceOf(
      join(MODULE_ROOT, 'rules', 'rule-sql-compiler.ts'),
    );
    const estimate = sourceOf(
      join(MODULE_ROOT, 'services', 'content-audience-estimate.service.ts'),
    );
    const alias = /const PATIENT_ALIAS = '(\w+)';/.exec(compiler)?.[1];
    expect(alias).toBeTruthy();
    // A rule that reads patient columns compiles to SQL mentioning that alias; the
    // query that runs it has to carry the join, or PostgreSQL refuses the statement.
    expect(estimate).toContain('needsPatientJoin');
    expect(estimate).toContain('AUDIENCE_PATIENT_JOIN');
    expect(compiler).toContain('export const AUDIENCE_PATIENT_JOIN');
    expect(compiler).toContain('export function needsPatientJoin');
  });
});
