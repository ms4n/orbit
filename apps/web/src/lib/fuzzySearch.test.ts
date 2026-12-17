import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NUMBER_MATCH,
  STRONG_MATCH,
  allowedEdits,
  damerauLevenshtein,
  fuzzyRank,
  fuzzyScore,
  normalize,
  parseQuery,
  prepareDoc,
  scoreDoc,
} from "./fuzzySearch";

const docs = [
  { id: "wa", doc: prepareDoc({ number: 18, fields: [{ text: "WhatsApp order alerts are delayed" }, { text: "Liwip Core", weight: 0.6 }] }) },
  { id: "sup", doc: prepareDoc({ number: 5, fields: [{ text: "Supplier onboarding form loses GST number" }] }) },
  { id: "src", doc: prepareDoc({ number: 7, fields: [{ text: "Sourcing dashboard" }, { text: "B2B Portal", weight: 0.6 }] }) },
  { id: "inv", doc: prepareDoc({ number: 181, fields: [{ text: "Invoice PDF totals are rounded wrong" }] }) },
  { id: "sku", doc: prepareDoc({ number: 40, fields: [{ text: "SKU-43 stock mismatch after import" }] }) },
  { id: "utr", doc: prepareDoc({ number: 41, fields: [{ text: "UPI Transaction Reference missing on refunds" }] }) },
];
const ids = (q: string) => fuzzyRank(docs.map((d) => ({ item: d.id, doc: d.doc })), q).map((h) => h.item);

describe("damerauLevenshtein", () => {
  it("counts insertions, deletions, substitutions and transpositions", () => {
    assert.equal(damerauLevenshtein("kitten", "kitten"), 0);
    assert.equal(damerauLevenshtein("kitten", "sitten"), 1);
    assert.equal(damerauLevenshtein("suplier", "supplier"), 1);
    assert.equal(damerauLevenshtein("invoice", "invocie"), 1);
    assert.equal(damerauLevenshtein("", "abc"), 3);
  });

  it("gives up past the bound", () => {
    assert.equal(damerauLevenshtein("abcdef", "uvwxyz", 1), 2);
    assert.equal(damerauLevenshtein("a", "abcdef", 2), 3);
  });

  it("allows 1 edit for 4-6 letters and 2 from 7", () => {
    assert.equal(allowedEdits(3), 0);
    assert.equal(allowedEdits(4), 1);
    assert.equal(allowedEdits(6), 1);
    assert.equal(allowedEdits(7), 2);
  });
});

describe("parseQuery", () => {
  it("reads #number and bare numbers", () => {
    assert.equal(parseQuery("#18").number, 18);
    assert.equal(parseQuery("18").number, 18);
    assert.equal(parseQuery("# 5").number, 5);
    assert.equal(parseQuery("sku43").number, null);
  });

  it("normalizes accents and punctuation", () => {
    assert.equal(normalize("  Café_SKU-43!  "), "cafe sku 43");
  });
});

describe("fuzzy search", () => {
  it("puts an exact #number first, above text matches", () => {
    assert.equal(ids("#18")[0], "wa");
    assert.equal(ids("18")[0], "wa");
    assert.equal(ids("#5")[0], "sup");
    const q = parseQuery("#18");
    assert.equal(scoreDoc(q, docs[0]!.doc), NUMBER_MATCH);
    // #18 is not #181.
    assert.notEqual(scoreDoc(q, docs[3]!.doc), NUMBER_MATCH);
  });

  it("matches prefixes, word boundaries and substrings", () => {
    assert.equal(ids("b2b")[0], "src");
    assert.equal(ids("sku43")[0], "sku");
    assert.equal(ids("invoic")[0], "inv");
    assert.ok(fuzzyScore("whats", "WhatsApp order alerts") >= STRONG_MATCH);
  });

  it("matches acronyms and subsequences", () => {
    assert.equal(ids("utr")[0], "utr");
    assert.ok(fuzzyScore("srcdsh", "Sourcing dashboard") > 0);
  });

  it("tolerates typos", () => {
    assert.equal(ids("watsap")[0], "wa");
    assert.equal(ids("suplier")[0], "sup");
    assert.equal(ids("sorsng")[0], "src");
    assert.equal(ids("invocie")[0], "inv");
    assert.ok(fuzzyScore("watsap", "WhatsApp") > 0);
    assert.ok(fuzzyScore("suplier", "supplier") > 0);
    assert.ok(fuzzyScore("sorsng", "Sourcing") > 0);
  });

  it("ranks exact over prefix over typo", () => {
    const exact = fuzzyScore("supplier", "Supplier onboarding");
    const prefix = fuzzyScore("suppl", "Supplier onboarding");
    const typo = fuzzyScore("suplier", "Supplier onboarding");
    assert.ok(exact > prefix, `${exact} > ${prefix}`);
    assert.ok(prefix > typo, `${prefix} > ${typo}`);
  });

  it("scores every token of a multi-word query", () => {
    const both = fuzzyScore("whatsapp delayed", "WhatsApp order alerts are delayed");
    const one = fuzzyScore("whatsapp", "WhatsApp order alerts are delayed");
    assert.ok(both > 0);
    assert.ok(one > 0);
    // Two words where only one lands: no match.
    assert.equal(fuzzyScore("whatsapp zebra", "WhatsApp order alerts are delayed"), 0);
    // Three or more words may miss one, at a cost.
    const loose = fuzzyScore("whatsapp alerts zebra", "WhatsApp order alerts are delayed");
    assert.ok(loose > 0 && loose < fuzzyScore("whatsapp alerts", "WhatsApp order alerts are delayed"));
    // Words from different fields count together.
    assert.equal(ids("sourcing b2b")[0], "src");
  });

  it("rejects noise", () => {
    assert.deepEqual(ids("qwxz"), []);
    assert.deepEqual(ids("zzzzzz"), []);
    assert.equal(fuzzyScore("xylophone", "WhatsApp order alerts"), 0);
    // Short tokens get no typo slack: "inx" is not "inv".
    assert.equal(fuzzyScore("inx", "Invoice"), 0);
    assert.equal(fuzzyScore("", "anything"), 0);
  });

  it("weights fields and keeps the caller's order on ties", () => {
    const items = [
      { item: "body", doc: prepareDoc({ fields: [{ text: "Checkout" }, { text: "refund flow", weight: 0.35, fuzzy: false }] }) },
      { item: "title", doc: prepareDoc({ fields: [{ text: "Refund flow" }] }) },
    ];
    assert.deepEqual(fuzzyRank(items, "refund").map((h) => h.item), ["title", "body"]);
    const tie = [
      { item: "a", doc: prepareDoc({ fields: [{ text: "Alerts" }] }) },
      { item: "b", doc: prepareDoc({ fields: [{ text: "Alerts" }] }) },
    ];
    assert.deepEqual(fuzzyRank(tie, "alerts").map((h) => h.item), ["a", "b"]);
  });

  it("skips typo matching on non-fuzzy fields", () => {
    const doc = prepareDoc({ fields: [{ text: "Supplier onboarding", fuzzy: false }] });
    assert.equal(scoreDoc(parseQuery("suplier"), doc), 0);
    assert.ok(scoreDoc(parseQuery("supplier"), doc) > 0);
  });
});
