// Sample files for the playground. Every fake credential is assembled from pieces at runtime,
// so this repository never contains a string that looks like a real secret (GitHub push
// protection and secret scanners, hushpoint included, would flag it otherwise).
// None of these values are real: they are pseudo-random strings in the right shape.

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPPER_NUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Deterministic pseudo-random string (mulberry32), so the samples look the same every time. */
function rand(length, seed, alphabet = ALNUM) {
  let a = seed >>> 0;
  let out = '';
  for (let i = 0; i < length; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out += alphabet[Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * alphabet.length)];
  }
  return out;
}

const j = (...parts) => parts.join('');

const fake = {
  stripe: () => j('sk', '_li', 've_', rand(24, 101)),
  github: () => j('gh', 'p_', rand(36, 102)),
  awsKeyId: () => j('AK', 'IA', rand(16, 103, UPPER_NUM)),
  awsSecret: () => j('Aa1', rand(37, 104, ALNUM + '/+')),
  slackWebhook: () =>
    j('https://hooks.', 'slack.com/services/T', rand(10, 105, UPPER_NUM), '/B', rand(10, 106, UPPER_NUM), '/', rand(24, 107)),
  openai: () => j('s', 'k-', 'proj-', 'Ab1', rand(45, 108)),
  password: () => j('Vt7', rand(13, 109)),
  random: (n, seed) => rand(n, seed),
};

/** check: a project whose .env has drifted away from its .env.example. */
export function checkSample() {
  const token = fake.github();
  const example = [
    '# Server',
    'PORT=3000',
    'NODE_ENV=development',
    '',
    '# Database (required)',
    'DATABASE_URL=',
    '',
    '# Payments',
    'STRIPE_SECRET_KEY= # required',
    `GITHUB_TOKEN=${token}`,
    '',
    '# Sessions',
    'SESSION_SECRET= # required',
    'SENTRY_DSN=',
    '',
  ].join('\n');
  const env = [
    'PORT=3000',
    'NODE_ENV=development',
    'DATABASE_URL=postgres://localhost:5432/shop',
    `STRIPE_SECRET_KEY=${fake.stripe()}`,
    `GITHUB_TOKEN=${token}`,
    'SESSION_SECRET=',
    'DEBUG=true',
    'PORT=8080',
    '',
  ].join('\n');
  return { env, example };
}

/** scan: files with secrets pasted into them, plus a few things that must NOT be flagged. */
export function scanSamples() {
  return [
    {
      name: 'src/config.js',
      text: [
        '// App configuration',
        'export const config = {',
        '  port: process.env.PORT ?? 3000,',
        `  stripeKey: "${fake.stripe()}",`,
        '  openaiKey: process.env.OPENAI_API_KEY, // read from the environment: fine',
        `  sessionSecret: "${fake.random(28, 110)}",`,
        '  dbPassword: "postgres",',
        '};',
        '',
      ].join('\n'),
    },
    {
      name: 'scripts/deploy.sh',
      text: [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        '',
        `export AWS_ACCESS_KEY_ID=${fake.awsKeyId()}`,
        `export AWS_SECRET_ACCESS_KEY=${fake.awsSecret()}`,
        'aws s3 sync ./dist s3://shop-site --delete',
        '',
        `curl -X POST -d '{"text":"Deployed"}' ${fake.slackWebhook()}`,
        '',
      ].join('\n'),
    },
    {
      name: 'docker-compose.yml',
      text: [
        'services:',
        '  db:',
        '    image: postgres:17',
        '    environment:',
        '      POSTGRES_PASSWORD: postgres   # local default: not reported',
        '  app:',
        '    build: .',
        '    environment:',
        `      DATABASE_URL: postgres://shop:${fake.password()}@db.internal:5432/shop`,
        `      OPENAI_API_KEY: ${fake.openai()}`,
        '      REDIS_URL: redis://localhost:6379',
        '',
      ].join('\n'),
    },
  ];
}

/** init: a real-looking .env to turn into a safe .env.example. */
export function initSample() {
  return [
    '# Server',
    'NODE_ENV=development',
    'PORT=3000',
    'LOG_LEVEL=info',
    '',
    '# Database (required)',
    `DATABASE_URL=postgres://shop:${fake.password()}@db.internal:5432/shop`,
    '',
    '# Third-party services',
    `GITHUB_TOKEN=${fake.github()}`,
    `STRIPE_SECRET_KEY=${fake.stripe()}`,
    `SESSION_SECRET="${fake.random(32, 111)}"`,
    '',
  ].join('\n');
}
