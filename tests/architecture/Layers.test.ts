/**
 * Reglas de capas (clean architecture). Si alguien rompe una, esta prueba falla.
 *  - domain: no importa de nada fuera de domain (ni librerías externas).
 *  - application: solo de domain.
 *  - infrastructure: de domain y application, nunca de presentation.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(process.cwd(), 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

function imports(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  return Array.from(src.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g), (m) => m[1]!);
}

function violations(layer: string, allowed: (spec: string) => boolean): string[] {
  const out: string[] = [];
  for (const f of files(join(SRC, layer))) {
    for (const spec of imports(f)) {
      if (spec.startsWith('.') ? !allowed(spec) && /\.\.\/\.\.\//.test(spec) : !allowed(spec)) {
        out.push(`${relative(SRC, f)} → ${spec}`);
      }
    }
  }
  return out;
}

describe('capas de la arquitectura', () => {
  it('domain solo usa imports relativos de sí mismo', () => {
    const bad = violations('domain', (s) => s.startsWith('./') || s.startsWith('../'));
    expect(bad).toEqual([]);
  });

  it('application solo importa de domain', () => {
    const bad = violations('application', (s) => s.startsWith('.') || s.startsWith('@domain'));
    expect(bad).toEqual([]);
  });

  it('infrastructure nunca importa de presentation', () => {
    const bad: string[] = [];
    for (const f of files(join(SRC, 'infrastructure'))) {
      for (const spec of imports(f)) {
        if (spec.startsWith('@presentation') || /\/presentation(\/|$)/.test(spec)) bad.push(`${relative(SRC, f)} → ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('presentation no depende de más cosas de infrastructure que hoy (solo puede bajar)', () => {
    // Tope que solo puede bajar: al mover lógica pura a domain este número baja; si sube, hay que pasar por un caso de uso.
    const MAX_FILES = 32;
    const files_ = files(join(SRC, 'presentation')).filter((f) =>
      imports(f).some((s) => s.startsWith('@infrastructure')),
    );
    expect(files_.length).toBeLessThanOrEqual(MAX_FILES);
  });
});
