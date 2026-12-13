import assert from "node:assert/strict";
import { test } from "node:test";
import { targetAstNodeEncoding } from "../internal/ast/generated/encoder.js";
import {
  NewJSDocParameterOrPropertyTag,
  NewJSDocTypeExpression,
  NewKeywordTypeNode,
} from "../internal/ast/generated/factory.js";
import {
  KindJSDocParameterTag,
  KindJSDocPropertyTag,
  KindStringKeyword,
} from "../internal/ast/generated/kinds.js";
import { NewNodeFactory } from "../internal/ast/spine.js";
import type { SourceFileParseOptions } from "../internal/ast/parseoptions.js";
import { ScriptKindTS } from "../internal/core/scriptkind.js";
import { ParseSourceFile } from "../internal/parser/parser/statements-declarations.js";
import {
  HEADER_OFFSET_EXTENDED_DATA,
  HEADER_OFFSET_NODES,
  HEADER_OFFSET_STRING_TABLE_OFFSETS,
  HEADER_OFFSET_STRUCTURED_DATA,
  NODE_OFFSET_DATA,
  NODE_OFFSET_FLAGS,
  KIND_NODE_LIST,
  NODE_LEN,
} from "../internal/ast/generated/protocol.js";
import {
  AsIdentifier,
  AsPropertyAssignment,
  AsPropertySignatureDeclaration,
  AsShorthandPropertyAssignment,
  encodeTargetSourceFileForPrinting,
  IsIdentifier,
  IsImportDeclaration,
  IsPropertyAssignment,
  IsPropertySignatureDeclaration,
  IsShorthandPropertyAssignment,
  IsSourceFile,
  NewIdentifier,
  transformTargetSourceFile,
} from "./target-ast.js";

const sourceText = `import { original } from "./dependency.js";
export const value: number = original + 2;
`;

test("target AST encodes JSDoc names before types for both source orders", () => {
  const factory = NewNodeFactory({});
  for (const kind of [KindJSDocParameterTag, KindJSDocPropertyTag]) {
    const tag = NewIdentifier(factory, kind === KindJSDocParameterTag ? "param" : "property");
    const name = NewIdentifier(factory, "value");
    const type = NewJSDocTypeExpression(factory, NewKeywordTypeNode(factory, KindStringKeyword));
    assert.ok(tag && name && type);
    for (const nameFirst of [false, true]) {
      const node = NewJSDocParameterOrPropertyTag(factory, kind, tag, name, false, type, nameFirst, undefined);
      assert.ok(node);
      const row = targetAstNodeEncoding(node);
      assert.equal(row.wireKind, kind);
      assert.equal(row.commonData, nameFirst ? 1 << 25 : 0);
      assert.equal(row.children[0]?.node === tag, true);
      assert.equal(row.children[1]?.node === name, true);
      assert.equal(row.children[2]?.node === type, true);
    }
  }
});

test("target AST rewrite transforms exact nodes without a second parser", () => {
  const sourceFile = parse(sourceText);
  let rewritten = 0;
  const transformed = transformTargetSourceFile(sourceFile, (original, updated, factory) => {
    if (!IsIdentifier(original)) return updated;
    const identifier = AsIdentifier(original);
    if (identifier?.Text !== "original") return updated;
    rewritten += 1;
    return NewIdentifier(factory, "replacement")!;
  });

  assert.equal(rewritten, 2);
  const payload = encodeTargetSourceFileForPrinting(transformed);
  assert.ok(payload.length > sourceText.length);
});

test("target AST rewrite removes list elements without a text patch", () => {
  const transformed = transformTargetSourceFile(parse(sourceText), (original, updated) =>
    IsImportDeclaration(original) ? undefined : updated,
  );

  assert.equal(transformed.Statements?.Nodes.length, 1);
  assert.equal(IsImportDeclaration(transformed.Statements?.Nodes[0]), false);
});

test("target AST rewrite cannot remove the source-file root", () => {
  assert.throws(
    () => transformTargetSourceFile(parse(sourceText), (original, updated) =>
      IsSourceFile(original) ? undefined : updated,
    ),
    /target AST rewrite removed the source file/u,
  );
});

test("target AST print encoding preserves parsed node-list ranges", () => {
  const sourceFile = parse(sourceText);
  const payload = encodeTargetSourceFileForPrinting(sourceFile);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const nodesOffset = view.getUint32(HEADER_OFFSET_NODES, true);
  const rows = (payload.byteLength - nodesOffset) / NODE_LEN;
  let lists = 0;
  let rangedLists = 0;
  for (let row = 1; row < rows; row += 1) {
    const offset = nodesOffset + row * NODE_LEN;
    if (view.getUint32(offset, true) !== KIND_NODE_LIST) continue;
    lists += 1;
    if (view.getUint32(offset + 8, true) > view.getUint32(offset + 4, true)) {
      rangedLists += 1;
    }
  }
  assert.ok(lists > 0);
  assert.equal(rangedLists, lists);
});

test("target AST print encoding preserves absent property metadata on the wire", () => {
  const sourceFile = parse(`interface Shape { value: number }
const shorthand = 2;
export const shape = { value: 1, shorthand };
`);
  let propertyAssignments = 0;
  let propertySignatures = 0;
  let shorthandAssignments = 0;
  let propertyAssignment: ReturnType<typeof AsPropertyAssignment>;
  let propertySignature: ReturnType<typeof AsPropertySignatureDeclaration>;
  let shorthandAssignment: ReturnType<typeof AsShorthandPropertyAssignment>;
  transformTargetSourceFile(sourceFile, (original, updated) => {
    if (IsPropertyAssignment(original)) {
      propertyAssignments += 1;
      propertyAssignment = AsPropertyAssignment(original);
      assert.equal(propertyAssignment?.Type, undefined);
    }
    if (IsPropertySignatureDeclaration(original)) {
      propertySignatures += 1;
      propertySignature = AsPropertySignatureDeclaration(original);
      assert.equal(propertySignature?.Initializer, undefined);
    }
    if (IsShorthandPropertyAssignment(original)) {
      shorthandAssignments += 1;
      shorthandAssignment = AsShorthandPropertyAssignment(original);
      assert.equal(shorthandAssignment?.Type, undefined);
    }
    return updated;
  });

  assert.equal(propertyAssignments, 1);
  assert.equal(propertySignatures, 1);
  assert.equal(shorthandAssignments, 1);
  const payload = encodeTargetSourceFileForPrinting(sourceFile);
  assert.ok(payload.length > sourceText.length);
  const masks = wireRows(payload).map(({ kind, mask }) => [kind, mask]);
  assert.deepEqual(masks.filter(([kind]) => kind === 172 || kind === 303 || kind === 304), [
    [172, 0b01010],
    [303, 0b10010],
    [304, 0b00010],
  ]);
  assert.equal(propertyAssignment?.Type, undefined);
  assert.equal(propertySignature?.Initializer, undefined);
  assert.equal(shorthandAssignment?.Type, undefined);
});

test("printer schema owns keyword ordinals, module slots, clause shapes and trailing commas", () => {
  const payload = encodeTargetSourceFileForPrinting(parse(`
namespace Example { export const items = [1,2,]; }
function f(input: number) { switch(input) { case 1: break; default: break; } }
`));
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  assert.equal(payload[3], 10);
  assert.equal(view.getUint32(HEADER_OFFSET_STRING_TABLE_OFFSETS, true), 64);
  const rows = wireRows(payload);
  assert.equal(rows.filter(row => row.kind === 149).length, 1);
  assert.equal(rows.find(row => row.kind === 268)?.mask, 0b1010);
  assert.equal(rows.find(row => row.kind === 298)?.mask, 1);
  assert.equal(rows.find(row => row.kind === 297)?.mask, 3);
  assert.equal(rows.filter(row => row.kind === KIND_NODE_LIST && row.flags === 1).length, 1);
});

test("printer encodes source metadata and multi-byte reference positions and lengths", () => {
  const source = parse("");
  source.ReferencedFiles.push({ pos: 256, end: 0x12345, FileName: "界".repeat(100), ResolutionMode: 0, Preserve: true });
  const payload = encodeTargetSourceFileForPrinting(source);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const structured = view.getUint32(HEADER_OFFSET_STRUCTURED_DATA, true);
  const extended = view.getUint32(HEADER_OFFSET_EXTENDED_DATA, true);
  assert.equal(structured - extended, 20 * 4);
  assert.equal(view.getUint32(extended + 13 * 4, true), view.getUint32(extended, true));
  assert.deepEqual([...payload.subarray(structured, structured + 13)], [
    0x91, 0x95, 0xcd, 1, 0, 0xce, 0, 1, 0x23, 0x45, 0xda, 1, 0x2c,
  ]);
});

function wireRows(payload: Uint8Array) {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const start = view.getUint32(HEADER_OFFSET_NODES, true);
  const result = [];
  for (let offset = start + NODE_LEN; offset < payload.length; offset += NODE_LEN) {
    result.push({
      kind: view.getUint32(offset, true),
      flags: view.getUint32(offset + NODE_OFFSET_FLAGS, true),
      mask: view.getUint32(offset + NODE_OFFSET_DATA, true) & 0xff,
    });
  }
  return result;
}

function parse(text: string) {
  const sourceFile = ParseSourceFile(
    { FileName: "/src/index.ts", Path: "/src/index.ts" } satisfies SourceFileParseOptions,
    text,
    ScriptKindTS,
  );
  assert.ok(sourceFile !== undefined);
  return sourceFile;
}
