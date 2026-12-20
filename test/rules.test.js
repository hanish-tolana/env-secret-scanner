import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { entropy, isPlaceholder, isSecretName, listRules, looksRandom, redact, splitWords } from '../src/rules.js';
import { scanText } from '../src/scan.js';
import { fake, rand } from './helpers.js';

const rulesIn = (text, path = 'config.txt') => scanText(text, { path }).map((f) => f.rule);

// [rule id, positive lines, negative lines]
const CASES = [
  ['private-key', [fake.privateKeyHeader(), fake.privateKeyHeader('OPENSSH '), fake.privateKeyHeader('')], [
    '-----BEGIN PUBLIC KEY-----',
    '-----BEGIN CERTIFICATE-----',
  ]],
  ['aws-access-key-id', [`id = ${fake.awsKeyId()}`], ['AKIA_NOT_A_KEY', 'AKIAshort123']],
  ['aws-secret-access-key', [
    `aws_secret_access_key = ${fake.awsSecret()}`,
    // .env style: the "=" right before the key must not hide it
    `AWS_SECRET_ACCESS_KEY=${fake.awsSecret()}`,
    `AWS_KEY=${fake.awsSecret()}`,
  ], [
    // the first 40 characters of a longer base64 value
    `aws_blob = ${fake.awsSecret()}${rand(8, 'ABCDEFGHabcdefgh0123', 5)}=`,
    // 40 hex chars, e.g. a git commit id, is not an AWS secret
    `aws_commit = ${rand(40, '0123456789abcdef', 3)}`,
    // a random 40-char string with nothing AWS-related nearby
    `checksum = ${fake.awsSecret()}`,
  ]],
  ['github-token', [fake.githubToken('p'), fake.githubToken('o'), fake.githubToken('s'), `"token": "${fake.githubToken('u')}"`], [
    'ghp_short',
    'ghx_' + rand(36),
  ]],
  ['github-fine-grained-token', [fake.githubFineGrained()], ['github_pat_tooShort']],
  ['gitlab-token', [`GITLAB=${fake.gitlab()}`], ['glpat-short']],
  ['slack-token', [fake.slackToken(), fake.slackAppToken()], ['xoxz-123456789012', 'xoxb-short']],
  ['slack-webhook', [`url: ${fake.slackWebhook()}`], ['https://hooks.slack.com/', 'https://example.com/services/T00/B00/x']],
  ['stripe-secret-key', [fake.stripe('sk'), fake.stripe('rk')], [
    ['sk', '_test_', rand(24)].join(''),
    ['pk', '_live_', rand(24)].join(''),
  ]],
  ['google-api-key', [`key=${fake.google()}`], ['AIzaShort']],
  ['anthropic-api-key', [fake.anthropic()], ['sk-ant-short']],
  ['openai-api-key', [fake.openai(), `OPENAI_API_KEY=${fake.openaiLegacy()}`], [
    'sk-this-is-a-long-kebab-case-identifier-name',
    'risk-' + rand(40),
  ]],
  ['twilio-api-key', [fake.twilioKey()], ['SK' + '0'.repeat(32), 'SKU-12345']],
  ['twilio-auth-token', [`TWILIO_AUTH_TOKEN=${fake.twilioToken()}`], [`OTHER_TOKEN_HASH=${fake.twilioToken()}`]],
  ['sendgrid-api-key', [fake.sendgrid()], ['SG.short.short']],
  ['npm-token', [`//registry.npmjs.org/:_authToken=${fake.npm()}`], ['npm_short', 'npm_install_script']],
  ['jwt', [`Authorization: Bearer ${fake.jwt()}`], ['eyJhbGciOi.notajwt', 'eyJ.eyJ.x']],
  ['connection-string-password', [
    `DATABASE_URL=postgres://app:${fake.password().replace(/[@/]/g, 'x')}@db.internal:5432/app`,
    `MONGO=mongodb+srv://admin:${['Zx81', 'Kq0Lp2'].join('')}@cluster0.mongodb.net/test`,
  ], [
    'postgres://postgres:postgres@localhost:5432/dev',
    'postgres://user:password@db.example.com/app',
    'redis://default:S3cretValue9@127.0.0.1:6379',
    'https://user:${TOKEN}@github.com/org/repo.git',
    'mysql://root:root@db:3306/app',
  ]],
];

describe('every rule finds its secret and ignores look-alikes', () => {
  for (const [id, positives, negatives] of CASES) {
    test(id, () => {
      for (const line of positives) {
        assert.ok(rulesIn(line).includes(id), `${id} should match: ${line.slice(0, 40)}…`);
      }
      for (const line of negatives) {
        assert.ok(!rulesIn(line).includes(id), `${id} should not match: ${line}`);
      }
    });
  }

  test('all rules are covered by these cases', () => {
    const covered = new Set(CASES.map(([id]) => id));
    const missing = listRules().map((r) => r.id).filter((id) => id !== 'generic-secret' && !covered.has(id));
    assert.deepEqual(missing, []);
  });
});

describe('generic secret rule', () => {
  test('flags random values assigned to secret-like names', () => {
    const secret = fake.password();
    for (const line of [
      `DB_PASSWORD=${secret}`,
      `password: "${secret}"`,
      `const apiKey = "${secret}";`,
      `"client_secret": "${secret}",`,
      `$config['auth_token'] => '${secret}'`,
      `SESSION_SECRET='${secret}'`,
    ]) {
      assert.deepEqual(rulesIn(line, line.startsWith('const') ? 'app.js' : 'settings.conf'), ['generic-secret'], line);
    }
  });

  test('ignores placeholders, references and low-entropy values', () => {
    for (const line of [
      'DB_PASSWORD=changeme',
      'DB_PASSWORD=your-password-here',
      'DB_PASSWORD=${DB_PASSWORD}',
      'password: "{{ vault.password }}"',
      'API_KEY=xxxxxxxxxxxxxxxx',
      'API_KEY=<your api key>',
      'SECRET=aaaaaaaaaaaa',
      'TOKEN=hello',
      'PASSWORD=correcthorse',
      'token: ${{ secrets.NPM_TOKEN }}',
    ]) {
      assert.deepEqual(rulesIn(line), [], line);
    }
  });

  test('ignores non-secret names and code references', () => {
    const value = fake.password();
    assert.deepEqual(rulesIn(`TOKEN_URL=${value}`), []);
    assert.deepEqual(rulesIn(`PASSWORD_MIN_LENGTH=${value}`), []);
    assert.deepEqual(rulesIn(`tokenizer = "${value}"`, 'a.py'), []);
    assert.deepEqual(rulesIn(`const password = req.body.password${value};`, 'login.js'), []);
    assert.deepEqual(rulesIn(`const key = "${value}";`, 'cache.js'), []);
  });

  test('unquoted values count in config files but not in code', () => {
    const value = fake.password();
    assert.deepEqual(rulesIn(`password = ${value}`, 'app.ini'), ['generic-secret']);
    assert.deepEqual(rulesIn(`password = ${value}`, 'app.py'), []);
  });

  test('a specific rule wins over the generic one on the same value', () => {
    assert.deepEqual(rulesIn(`GITHUB_TOKEN=${fake.githubToken()}`), ['github-token']);
  });
});

describe('helpers', () => {
  test('entropy', () => {
    assert.equal(entropy(''), 0);
    assert.equal(entropy('aaaa'), 0);
    assert.equal(entropy('abcd'), 2);
    assert.ok(entropy(rand(40)) > 4.5);
  });

  test('looksRandom', () => {
    assert.equal(looksRandom('short'), false);
    assert.equal(looksRandom('correcthorsebattery'), false);
    assert.equal(looksRandom(fake.password()), true);
    assert.equal(looksRandom(rand(32, 'abcdefghijklmnopqrstuvwxyz')), true);
  });

  test('isPlaceholder', () => {
    for (const v of ['', 'changeme', 'CHANGE_ME', '$VAR', '${VAR}', '%VAR%', '<token>', 'xxxxxxxx', '********', 'null', 'your_api_key']) {
      assert.equal(isPlaceholder(v), true, v);
    }
    assert.equal(isPlaceholder(fake.password()), false);
  });

  test('splitWords and isSecretName', () => {
    assert.deepEqual(splitWords('stripeAPIKey'), ['stripe', 'api', 'key']);
    assert.deepEqual(splitWords('DB_PASSWORD'), ['db', 'password']);
    for (const n of ['DB_PASSWORD', 'apiKey', 'API_KEY', 'client-secret', 'GITHUB_TOKEN', 'privateKey', 'SECRET_KEY_BASE', 'DB_PASS', 'apikey', 'PGPASSWORD', 'CLIENTSECRET', 'authtoken']) {
      assert.equal(isSecretName(n), true, n);
    }
    for (const n of ['TOKEN_URL', 'PASSWORD_MIN_LENGTH', 'tokenizer', 'key', 'cacheKey', 'SECRET_NAME', 'PORT', 'NODE_ENV']) {
      assert.equal(isSecretName(n), false, n);
    }
  });

  test('redact keeps at most 4 characters', () => {
    assert.equal(redact(fake.githubToken()).length, 5);
    assert.ok(redact(fake.githubToken()).endsWith('…'));
    assert.equal(redact('abcdefgh'), 'ab…');
  });

  test('envkeeper:allow on a line silences it', () => {
    assert.deepEqual(rulesIn(`TOKEN=${fake.githubToken()} # envkeeper:allow`), []);
  });

  test('long lines of identifiers do not make a rule backtrack for minutes', () => {
    // Each of these took 20+ seconds before the rules were bounded (cubic / quadratic backtracking).
    for (const line of ['twilio_auth_'.repeat(2000), 'eyJ-'.repeat(50000)]) {
      const start = Date.now();
      scanText(line, { path: 'bundle.txt' });
      assert.ok(Date.now() - start < 3000, `${line.slice(0, 12)}… took ${Date.now() - start} ms`);
    }
  });

  test('old Mac line endings (\\r) count as line breaks', () => {
    const [f] = scanText(`a=1\rb=2\rtoken=${fake.githubToken()}\r`, { path: 'x.txt' });
    assert.equal(f.line, 3);
    assert.equal(f.column, 'token='.length + 1);
  });

  test('findings carry line, column and a redacted preview', () => {
    const token = fake.githubToken();
    const [f] = scanText(`first line\nexport TOKEN=${token}\n`, { path: 'x.sh' });
    assert.equal(f.line, 2);
    assert.equal(f.column, 'export TOKEN='.length + 1);
    assert.equal(f.preview, token.slice(0, 4) + '…');
    assert.ok(!JSON.stringify(f).includes(token));
  });
});
