import { describe, expect, it } from 'vitest';
import { FindingSchema } from '@tracely/shared';
import { makeRepo } from '../../test/helpers';
import { checkInfra, isInfraFile } from './index';

describe('isInfraFile', () => {
  it('recognizes Dockerfile names', () => {
    for (const p of ['Dockerfile', 'svc/Dockerfile.prod', 'a/app.dockerfile', 'Containerfile']) expect(isInfraFile(p)).toBe('dockerfile');
    expect(isInfraFile('docs/Dockerfile.md.txt')).toBe('dockerfile');
    expect(isInfraFile('src/dockerfile-parser.ts')).toBeNull();
  });

  it('recognizes migrations by path and skips down scripts', () => {
    expect(isInfraFile('db/migrations/001_init.sql')).toBe('migration');
    expect(isInfraFile('src/db/seed.sql')).toBe('migration');
    expect(isInfraFile('flyway/V1__a.sql')).toBe('migration');
    expect(isInfraFile('queries/report.sql')).toBeNull();
    expect(isInfraFile('mydb/report.sql')).toBeNull();
    expect(isInfraFile('db/migrations/001_init.down.sql')).toBeNull();
  });

  it('needs text for Kubernetes and ignores Helm templates', () => {
    const text = 'apiVersion: apps/v1\nkind: Deployment\n';
    expect(isInfraFile('k8s/a.yaml')).toBeNull();
    expect(isInfraFile('k8s/a.yaml', text)).toBe('kubernetes');
    expect(isInfraFile('k8s/a.yml', 'apiVersion: v1\nkind: Service\n')).toBeNull();
    expect(isInfraFile('chart/templates/a.yaml', `${text}name: {{ .Values.n }}\n`)).toBeNull();
  });
});

const DEP = 'apiVersion: apps/v1\nkind: Deployment\nspec:\n  template:\n    spec:\n      containers:\n        - name: a\n          image: a:1\n          readinessProbe: {}\n';

describe('checkInfra', () => {
  it('returns valid findings with ids, evidence, flow names, and a report', async () => {
    const repo = makeRepo({
      Dockerfile: 'FROM node:latest\nENV TOKEN=abc\n',
      'k8s/dep.yaml': DEP,
      'db/migrations/1.sql': 'ALTER TABLE u DROP COLUMN x;\n',
      'src/app.ts': 'export {};\n',
    });
    const { findings, report } = await checkInfra(repo, ['Dockerfile', 'k8s/dep.yaml', 'db/migrations/1.sql', 'src/app.ts']);
    expect(report).toEqual({ dockerfiles: 1, kubernetes: 1, migrations: 1 });
    expect(findings.map((f) => f.id)).toEqual(findings.map((_, i) => `i${i + 1}`));
    for (const f of findings) {
      expect(FindingSchema.safeParse(f).success).toBe(true);
      expect(f).toMatchObject({ confidence: 'medium', flow: { inferred: true, steps: [] } });
      expect(f.evidence[0]?.type).toBe('static');
    }
    expect(new Set(findings.map((f) => f.flow.name))).toEqual(new Set(['Dockerfile', 'Kubernetes', 'Database migration']));
    expect(findings.find((f) => f.title.includes('TOKEN'))?.evidence[0]?.excerpt).toBe('ENV TOKEN=***');
  });

  it('skips Helm templates, oversized files, and symlinks without counting them', async () => {
    const repo = makeRepo({ 'chart/templates/d.yaml': `${DEP}x: {{ .Values.a }}\n`, 'big/Dockerfile': `FROM node\n${'#'.repeat(401 * 1024)}\n` });
    const { findings, report } = await checkInfra(repo, ['chart/templates/d.yaml', 'big/Dockerfile', 'missing/Dockerfile']);
    expect(findings).toEqual([]);
    expect(report).toMatchObject({ dockerfiles: 0, kubernetes: 0 });
  });

});

describe('isInfraFile: schema snapshots', () => {
  it('leaves out schema.sql and data.sql unless they are migrations', () => {
    expect(isInfraFile('src/main/resources/db/h2/schema.sql')).toBeNull();
    expect(isInfraFile('db/data.sql')).toBeNull();
    expect(isInfraFile('db/migrations/schema.sql')).toBe('migration');
  });
});
