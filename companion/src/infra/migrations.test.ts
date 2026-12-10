import { describe, expect, it } from 'vitest';
import { checkMigration } from './migrations';

const rules = (sql: string): string[] => checkMigration(sql).map((i) => i.rule);

describe('SQL migration rules', () => {
  it('flags ADD COLUMN NOT NULL without DEFAULT as high', () => {
    const issues = checkMigration('ALTER TABLE users ADD COLUMN age int NOT NULL;\n');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: 'sql-add-not-null', severity: 'high', line: 1 });
    expect(issues[0]?.summary).toContain('already has rows');
  });

  it('does not flag NOT NULL with a DEFAULT, nullable columns, or constraints', () => {
    expect(rules('ALTER TABLE users ADD COLUMN age int NOT NULL DEFAULT 0;')).toEqual([]);
    expect(rules('ALTER TABLE users ADD COLUMN age int;')).toEqual([]);
    expect(rules('ALTER TABLE users ADD CONSTRAINT u UNIQUE (a) ;')).toEqual([]);
    expect(rules('ALTER TABLE users ADD COLUMN id bigserial NOT NULL;')).toEqual([]);
  });

  it('finds the offending clause in a multi-clause ALTER', () => {
    expect(rules('ALTER TABLE t\n  ADD COLUMN a int DEFAULT 1,\n  ADD COLUMN b text NOT NULL;')).toEqual(['sql-add-not-null']);
  });

  it('flags DROP COLUMN and DROP TABLE', () => {
    expect(rules('ALTER TABLE users DROP COLUMN legacy;')).toEqual(['sql-drop']);
    expect(rules('DROP TABLE IF EXISTS orders;')).toEqual(['sql-drop']);
    expect(rules('ALTER TABLE users DROP CONSTRAINT fk;')).toEqual([]);
  });

  it('flags renames', () => {
    expect(rules('ALTER TABLE users RENAME COLUMN a TO b;')).toEqual(['sql-rename']);
    expect(rules('ALTER TABLE users RENAME TO people;')).toEqual(['sql-rename']);
    expect(rules('RENAME TABLE a TO b;')).toEqual(['sql-rename']);
  });

  it('flags column type changes', () => {
    expect(rules('ALTER TABLE t ALTER COLUMN a TYPE bigint;')).toEqual(['sql-alter-type']);
    expect(rules('ALTER TABLE t ALTER COLUMN a SET DATA TYPE text;')).toEqual(['sql-alter-type']);
    expect(rules('ALTER TABLE t MODIFY COLUMN a bigint;')).toEqual(['sql-alter-type']);
    expect(rules('ALTER TABLE t ALTER COLUMN a SET NOT NULL;')).toEqual([]);
  });

  it('flags CREATE INDEX without CONCURRENTLY on an existing table', () => {
    expect(rules('CREATE INDEX idx_a ON users (email);')).toEqual(['sql-index-lock']);
    expect(rules('CREATE UNIQUE INDEX idx_a ON public.users USING btree (email);')).toEqual(['sql-index-lock']);
    expect(rules('CREATE INDEX CONCURRENTLY idx_a ON users (email);')).toEqual([]);
  });

  it('does not flag index, NOT NULL column, or drop on a table created in the same file', () => {
    const sql = 'CREATE TABLE IF NOT EXISTS public.events (id int);\nCREATE INDEX idx_e ON events (id);\nALTER TABLE events ADD COLUMN x int NOT NULL;\nDROP TABLE events;\n';
    expect(rules(sql)).toEqual([]);
  });

  it('ignores comments and string contents and reports the statement lines', () => {
    const sql = "-- ALTER TABLE a DROP COLUMN b;\n/* DROP TABLE x; */\nINSERT INTO t VALUES ('DROP TABLE y; --');\n\nALTER TABLE users\n  DROP COLUMN legacy;\n";
    const issues = checkMigration(sql);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ line: 5, endLine: 6 });
    expect(issues[0]?.excerpt).toBe('ALTER TABLE users\n  DROP COLUMN legacy;');
  });
});
