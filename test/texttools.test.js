// The text tools page: compare, clean lines, change case, count, find and replace.

import { webcrypto } from 'node:crypto';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toLines, diffLines, diffStats, cleanLines, changeCase, countText, duration, topWords, findReplace, convertText, makePassword, makeUuid, makeKey } from '../site/texttools.js';

// Node 18 has no global crypto yet.
globalThis.crypto ??= webcrypto;

const shape = (rows) => rows.map((r) => `${{ same: ' ', added: '+', removed: '-' }[r.type]}${r.text}`);

describe('lines', () => {
  it('splits on every kind of line ending and ignores one final break', () => {
    assert.deepEqual(toLines('a\r\nb\rc\nd\n'), ['a', 'b', 'c', 'd']);
    assert.deepEqual(toLines(''), []);
    assert.deepEqual(toLines('a\n\n'), ['a', '']);
  });
});

describe('compare', () => {
  it('identical texts have no changes', () => {
    const rows = diffLines('one\ntwo\n', 'one\r\ntwo');
    assert.deepEqual(shape(rows), [' one', ' two']);
    assert.equal(diffStats(rows).identical, true);
  });

  it('finds a changed line, an added line and a removed line', () => {
    const rows = diffLines('a\nb\nc\nd\ne', 'a\nB\nc\ne\nf');
    assert.deepEqual(shape(rows), [' a', '-b', '+B', ' c', '-d', ' e', '+f']);
    assert.deepEqual(diffStats(rows), { same: 3, added: 2, removed: 2, identical: false });
  });

  it('keeps line numbers of both sides', () => {
    const rows = diffLines('x\ny', 'new\nx\ny');
    assert.deepEqual(rows[0], { type: 'added', text: 'new', a: null, b: 1 });
    assert.deepEqual(rows[2], { type: 'same', text: 'y', a: 2, b: 3 });
  });

  it('handles an empty side', () => {
    assert.deepEqual(shape(diffLines('', 'a\nb')), ['+a', '+b']);
    assert.deepEqual(shape(diffLines('a\nb', '')), ['-a', '-b']);
    assert.deepEqual(diffLines('', ''), []);
  });

  it('can ignore case and spacing, and still shows the second text as written', () => {
    assert.equal(diffStats(diffLines('Hello  World', 'hello world')).identical, false);
    const rows = diffLines('Hello  World ', 'hello world', { ignoreCase: true, ignoreSpace: true });
    assert.deepEqual(shape(rows), [' hello world']);
  });

  it('rebuilds both texts exactly from the rows', () => {
    const a = 'k1=1\nk2=2\nk3=3\nk4=4\nshared\nk6=6';
    const b = 'k0=0\nk1=1\nk3=three\nk4=4\nshared\nk7=7\nk8=8';
    const rows = diffLines(a, b);
    assert.equal(rows.filter((r) => r.type !== 'added').map((r) => r.text).join('\n'), a);
    assert.equal(rows.filter((r) => r.type !== 'removed').map((r) => r.text).join('\n'), b);
  });

  it('a large text with one change is fast and exact', () => {
    const lines = Array.from({ length: 20000 }, (_, i) => `line ${i}`);
    const changed = lines.slice();
    changed[12345] = 'changed';
    const t = Date.now();
    const s = diffStats(diffLines(lines.join('\n'), changed.join('\n')));
    assert.deepEqual([s.added, s.removed, s.same], [1, 1, 19999]);
    assert.ok(Date.now() - t < 2000);
  });

  it('texts with nothing in common still give a complete answer', () => {
    const a = Array.from({ length: 300 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 300 }, (_, i) => `b${i}`).join('\n');
    const s = diffStats(diffLines(a, b, { maxEdits: 50 }));
    assert.deepEqual([s.added, s.removed, s.same], [300, 300, 0]);
  });
});

describe('clean lines', () => {
  it('removes duplicates and keeps the first of each', () => {
    const r = cleanLines('b\na\nb\nA\na', { dedupe: true });
    assert.equal(r.text, 'b\na\nA');
    assert.deepEqual([r.before, r.after, r.removed], [5, 3, 2]);
    assert.equal(cleanLines('b\na\nB\nA', { dedupe: true, dedupeIgnoreCase: true }).text, 'b\na');
  });

  it('trims and removes empty lines', () => {
    assert.equal(cleanLines('  a  \n\n   \nb', { trim: true, removeEmpty: true }).text, 'a\nb');
  });

  it('sorts the way people expect: numbers by value, case ignored', () => {
    assert.equal(cleanLines('item 10\nitem 2\nApple\nbanana', { sort: 'az' }).text, 'Apple\nbanana\nitem 2\nitem 10');
    assert.equal(cleanLines('b\na\nc', { sort: 'za' }).text, 'c\nb\na');
    assert.equal(cleanLines('ccc\na\nbb', { sort: 'short' }).text, 'a\nbb\nccc');
    assert.equal(cleanLines('a\nccc\nbb', { sort: 'long' }).text, 'ccc\nbb\na');
  });

  it('reverses and numbers', () => {
    assert.equal(cleanLines('a\nb\nc', { reverse: true }).text, 'c\nb\na');
    assert.equal(cleanLines('a\nb', { number: true }).text, '1. a\n2. b');
  });

  it('with no options the text comes back unchanged', () => {
    assert.equal(cleanLines('x\n\ny', {}).text, 'x\n\ny');
  });
});

describe('change case', () => {
  it('upper, lower, title and sentence', () => {
    assert.equal(changeCase('hello World', 'upper'), 'HELLO WORLD');
    assert.equal(changeCase('Hello WORLD', 'lower'), 'hello world');
    assert.equal(changeCase("the cat's HAT. second one", 'title'), "The Cat's Hat. Second One");
    assert.equal(changeCase('hELLO there. how ARE you? fine!\nnew line', 'sentence'), 'Hello there. How are you? Fine!\nNew line');
  });

  it('names for code, one per line', () => {
    assert.equal(changeCase('Hello big world', 'camel'), 'helloBigWorld');
    assert.equal(changeCase('hello big world', 'pascal'), 'HelloBigWorld');
    assert.equal(changeCase('helloBigWorld', 'snake'), 'hello_big_world');
    assert.equal(changeCase('Hello Big_World', 'kebab'), 'hello-big-world');
    assert.equal(changeCase('apiKey for XMLParser', 'constant'), 'API_KEY_FOR_XML_PARSER');
    assert.equal(changeCase('first name\nlast name', 'snake'), 'first_name\nlast_name');
  });

  it('works with accents and other alphabets', () => {
    assert.equal(changeCase('élan vital', 'title'), 'Élan Vital');
    assert.equal(changeCase('привет мир', 'upper'), 'ПРИВЕТ МИР');
  });

  it('an unknown style changes nothing', () => {
    assert.equal(changeCase('abc', 'nope'), 'abc');
  });
});

describe('count', () => {
  it('counts words, characters, lines, sentences and paragraphs', () => {
    const c = countText("Hello there. It's a fine day!\n\nSecond paragraph here?");
    assert.equal(c.words, 9);
    assert.equal(c.sentences, 3);
    assert.equal(c.paragraphs, 2);
    assert.equal(c.lines, 3);
    assert.equal(c.characters, 53);
    assert.equal(c.noSpaces, 44);
  });

  it('empty text is all zeros', () => {
    const c = countText('');
    assert.deepEqual([c.words, c.characters, c.lines, c.sentences, c.paragraphs, c.bytes], [0, 0, 0, 0, 0, 0]);
  });

  it('counts an emoji as one character and gives its real size', () => {
    const c = countText('hi 👋');
    assert.equal(c.characters, 4);
    assert.equal(c.bytes, 7);
  });

  it('reading time and its wording', () => {
    assert.equal(countText('word '.repeat(460)).readSeconds, 120);
    assert.equal(duration(45), '45 sec');
    assert.equal(duration(120), '2 min');
    assert.equal(duration(135), '2 min 15 sec');
  });

  it('lists the most used words', () => {
    assert.deepEqual(topWords('the cat and the dog and the bird a a a', 2), [
      { word: 'the', count: 3 },
      { word: 'and', count: 2 },
    ]);
  });
});

describe('find and replace', () => {
  it('plain text, ignoring case by default', () => {
    assert.deepEqual(findReplace('Cat cat CAT', 'cat', 'dog'), { text: 'dog dog dog', count: 3 });
    assert.deepEqual(findReplace('Cat cat CAT', 'cat', 'dog', { matchCase: true }), { text: 'Cat dog CAT', count: 1 });
  });

  it('plain text is literal on both sides', () => {
    assert.equal(findReplace('price (a.b) is $5', '(a.b)', '$1 & $&').text, 'price $1 & $& is $5');
    assert.equal(findReplace('a.b axb', 'a.b', '_').text, '_ axb');
  });

  it('whole words only', () => {
    assert.equal(findReplace('cat catalog concat cat.', 'cat', 'dog', { wholeWord: true }).text, 'dog catalog concat dog.');
  });

  it('regular expressions with groups', () => {
    const r = findReplace('2026-12-23 and 2027-01-05', '(\\d{4})-(\\d{2})-(\\d{2})', '$3/$2/$1', { regex: true });
    assert.deepEqual(r, { text: '23/12/2026 and 05/01/2027', count: 2 });
    assert.equal(findReplace('ab', '(a)(b)?', '[$&|$2|$$|$9]', { regex: true }).text, '[ab|b|$|$9]');
  });

  it('a broken regular expression gives a message, not a crash', () => {
    const r = findReplace('abc', '(', 'x', { regex: true });
    assert.ok(r.error && !('text' in r));
  });

  it('nothing to find changes nothing', () => {
    assert.deepEqual(findReplace('abc', '', 'x'), { text: 'abc', count: 0 });
  });
});

describe('convert', () => {
  const c = (t, k) => convertText(t, k);
  it('formats and shrinks JSON, and says where it breaks', () => {
    assert.equal(c('{"a":[1,2]}', 'json-pretty').text, '{\n  "a": [\n    1,\n    2\n  ]\n}');
    assert.equal(c('{ "a" : 1 }', 'json-min').text, '{"a":1}');
    const bad = c('{\n  "a": 1,\n  b: 2\n}', 'json-pretty');
    assert.equal(bad.text, '');
    assert.match(bad.error, /line 3, column 3/);
  });
  it('Base64 round-trips every script, accepts the URL form, refuses the rest', () => {
    for (const t of ['hello', 'żółć 日本 👋', 'a\nb']) assert.equal(c(c(t, 'b64-enc').text, 'b64-dec').text, t);
    assert.equal(c('8J-Riw', 'b64-dec').text, '👋');
    assert.ok(c('not base64!', 'b64-dec').error);
    assert.match(c('/9j/4AAQ', 'b64-dec').error, /not text/);
  });
  it('URL text round-trips and bad codes are explained', () => {
    assert.equal(c('a b&c=ü', 'url-enc').text, 'a%20b%26c%3D%C3%BC');
    assert.equal(c('a+b%26c', 'url-dec').text, 'a b&c');
    assert.ok(c('100%', 'url-dec').error);
  });
});

describe('passwords and ids', () => {
  it('has the asked length and one of every chosen kind', () => {
    for (let i = 0; i < 200; i += 1) {
      const p = makePassword({ length: 8 }).text;
      assert.equal(p.length, 8);
      assert.match(p, /[a-z]/);
      assert.match(p, /[A-Z]/);
      assert.match(p, /\d/);
      assert.match(p, /[^A-Za-z0-9]/);
    }
    assert.match(makePassword({ length: 40, symbols: false, digits: false }).text, /^[A-Za-z]{40}$/);
    assert.doesNotMatch(makePassword({ length: 128, clear: true }).text, /[Il1O0o]/);
    assert.equal(makePassword({ length: 9999 }).text.length, 128);
  });
  it('makes valid, different UUIDs and keys', () => {
    const ids = new Set(Array.from({ length: 100 }, makeUuid));
    assert.equal(ids.size, 100);
    for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.match(makeKey(), /^[0-9a-f]{64}$/);
  });
});
