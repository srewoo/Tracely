import { describe, expect, it } from 'vitest';
import { checkDockerfile } from './dockerfile';

const rules = (text: string): string[] => checkDockerfile(text).map((i) => i.rule);

describe('Dockerfile rules', () => {
  it('flags a final stage with no USER, pointing at the FROM line', () => {
    const issues = checkDockerfile('FROM node:20\nRUN npm ci\nCMD ["node","a.js"]\n');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: 'docker-root-user', category: 'security', severity: 'medium', line: 1 });
  });

  it('flags USER root and USER 0 but not a named user', () => {
    expect(rules('FROM node:20\nUSER root\n')).toEqual(['docker-root-user']);
    expect(rules('FROM node:20\nUSER 0:0\n')).toEqual(['docker-root-user']);
    expect(rules('FROM node:20\nUSER root\nUSER app\n')).toEqual([]);
  });

  it('only judges the final stage of a multi-stage build', () => {
    const text = 'FROM node:20 AS build\nRUN npm run build\nFROM node:20-slim\nUSER app\nCOPY --from=build /out /app\n';
    expect(rules(text)).toEqual([]);
  });

  it('flags :latest and untagged images but not digests, scratch, or earlier stages', () => {
    expect(rules('FROM node:latest\nUSER a\n')).toEqual(['docker-latest-tag']);
    expect(rules('FROM --platform=linux/amd64 node AS b\nUSER a\n')).toEqual(['docker-latest-tag']);
    expect(rules('FROM node@sha256:abc\nUSER a\n')).toEqual([]);
    expect(rules('FROM golang:1.22 AS builder\nFROM scratch\nCOPY --from=builder /x /x\nUSER 1000\n')).toEqual([]);
    expect(rules('FROM golang:1.22 AS builder\nFROM builder\nUSER a\n')).toEqual([]);
    expect(rules('FROM registry:5000/team/app:1.2\nUSER a\n')).toEqual([]);
    expect(rules('FROM registry:5000/team/app\nUSER a\n')).toEqual(['docker-latest-tag']);
  });

  it('flags literal secrets in ENV and ARG and redacts the value', () => {
    const issues = checkDockerfile('FROM node:20\nENV API_KEY=abc123 NODE_ENV=production\nARG db_password="hunter2"\nUSER a\n');
    expect(issues.map((i) => i.rule)).toEqual(['docker-secret-literal', 'docker-secret-literal']);
    expect(issues[0]).toMatchObject({ severity: 'high', category: 'security', excerpt: 'ENV API_KEY=***' });
    expect(issues.map((i) => i.excerpt).join()).not.toMatch(/abc123|hunter2/);
  });

  it('flags the legacy ENV NAME value form', () => {
    expect(rules('FROM node:20\nENV AUTH_TOKEN s3cr3t\nUSER a\n')).toEqual(['docker-secret-literal']);
  });

  it('ignores secret names with references, empty values, or file paths', () => {
    expect(rules('FROM node:20\nENV TOKEN=${TOKEN}\nENV SECRET=$SECRET\nARG PASSWORD\nENV API_KEY=\nENV TOKEN_FILE=/run/secrets/t\nUSER a\n')).toEqual([]);
  });

  it('flags curl or wget piped to a shell, including across continuation lines', () => {
    const issues = checkDockerfile('FROM node:20\nRUN curl -fsSL https://x.sh \\\n  | bash\nRUN wget -qO- https://y | sh\nUSER a\n');
    expect(issues.map((i) => i.rule)).toEqual(['docker-pipe-to-shell', 'docker-pipe-to-shell']);
    expect(issues[0]).toMatchObject({ line: 2, endLine: 3, severity: 'medium' });
    expect(rules('FROM node:20\nRUN curl -o /tmp/x https://x && sh /tmp/x\nUSER a\n')).toEqual([]);
  });

  it('ignores comments', () => {
    expect(rules('# FROM node:latest\nFROM node:20\n# USER root\nUSER app\n')).toEqual([]);
  });
});
