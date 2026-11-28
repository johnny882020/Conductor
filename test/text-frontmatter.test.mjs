import assert from "node:assert/strict";
import { test } from "node:test";
import { asList, parseFrontmatter, parseYaml, splitFrontmatter } from "../scripts/lib/frontmatter.mjs";
import { normalizePhrase, stem, tokens, words } from "../scripts/lib/text.mjs";

test("frontmatter: scalars, quotes, block scalars, lists, booleans, numbers", () => {
  const { data, body } = parseFrontmatter(`---
name: deck
description: "Quoted: with colon, and \\"escapes\\""
single: 'it''s'
folded: >
  line one
  line two
literal: |
  a
  b
multi: "starts here
  and continues"
plain: continues
  on the next line
list:
  - one
  - "two"
inline: [a, "b c", 3]
flag: true
off: false
none: null
n: 42
nested:
  key: value
empty:
---
Body here`);
  assert.equal(data.name, "deck");
  assert.equal(data.description, 'Quoted: with colon, and "escapes"');
  assert.equal(data.single, "it's");
  assert.equal(data.folded, "line one line two");
  assert.equal(data.literal, "a\nb");
  assert.equal(data.multi, "starts here and continues");
  assert.equal(data.plain, "continues on the next line");
  assert.deepEqual(data.list, ["one", "two"]);
  assert.deepEqual(data.inline, ["a", "b c", 3]);
  assert.equal(data.flag, true);
  assert.equal(data.off, false);
  assert.equal(data.none, null);
  assert.equal(data.n, 42);
  assert.match(data.nested, /key: value/);
  assert.equal(data.empty, "");
  assert.equal(body, "Body here");
});

test("frontmatter: none, BOM, comments, inline empty list, asList", () => {
  assert.deepEqual(splitFrontmatter("no frontmatter"), { yaml: "", body: "no frontmatter" });
  assert.equal(parseFrontmatter("﻿---\nname: x # comment\n---\n").data.name, "x");
  assert.deepEqual(parseYaml("a: []"), { a: [] });
  assert.deepEqual(parseYaml("  indented: ignored\nk: v"), { k: "v" });
  assert.deepEqual(asList("a, b ,c"), ["a", "b", "c"]);
  assert.deepEqual(asList(["x", 1]), ["x", "1"]);
  assert.deepEqual(asList(undefined), []);
  assert.deepEqual(asList(""), []);
});

test("text: words, stems, stopwords, phrases", () => {
  assert.deepEqual(words("Make a PitchDeck, café-style! C++ and C#"), ["make", "pitch", "deck", "cafe", "style", "c++", "and", "c#"]);
  assert.equal(stem("decks"), stem("deck"));
  assert.equal(stem("reviewing"), stem("review"));
  assert.equal(stem("debugging"), "debug");
  assert.equal(stem("companies"), stem("company"));
  assert.equal(stem("boxes"), "box");
  assert.equal(stem("quickly"), "quick");
  assert.equal(stem("go"), "go");
  assert.deepEqual(tokens("please help me make the decks"), ["deck"]);
  assert.equal(normalizePhrase("Pitch-Deck!"), " pitch deck ");
});
