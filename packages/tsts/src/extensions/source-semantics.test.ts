import { test } from "node:test";
import assert from "node:assert/strict";
import type { bool } from "../go/scalars.js";
import type { GoPtr } from "../go/compat.js";
import { Type_Symbol } from "../internal/checker/types.js";
import { Background } from "../go/context.js";
import type { Node, SourceFile } from "../internal/ast/ast.js";
import {
  Node_Arguments,
  Node_Elements,
  Node_Expression,
  Node_ImportClause,
  Node_Initializer,
  Node_ModuleSpecifier,
  Node_PropertyName,
  Node_Statements,
  Node_Symbol,
  Node_Text,
  Node_Type,
  Node_TypeArguments,
  SourceFile_FileName,
} from "../internal/ast/ast.js";
import { Node_ForEachChild, Node_Name } from "../internal/ast/spine.js";
import { GetSourceFileOfNode } from "../internal/ast/utilities.js";
import { AsExportDeclaration, AsImportClause, AsNamespaceImport, AsQualifiedName, AsTypeReferenceNode } from "../internal/ast/generated/casts.js";
import {
  KindClassDeclaration,
  KindExportDeclaration,
  KindCallExpression,
  KindFunctionDeclaration,
  KindImportDeclaration,
  KindInterfaceDeclaration,
  KindNamedImports,
  KindNamedExports,
  KindNamespaceImport,
  KindQualifiedName,
  KindTypeAliasDeclaration,
  KindTypeReference,
  KindVariableDeclaration,
} from "../internal/ast/generated/kinds.js";
import { LibPath, WrapFS } from "../internal/bundled/bundled.js";
import type { CompilerOptions } from "../internal/core/compileroptions.js";
import { NewCompilerHost } from "../internal/compiler/host.js";
import {
  NewProgram,
  Program_GetProgramDiagnostics,
  Program_GetSemanticDiagnostics,
  Program_GetSourceFile,
  Program_GetSyntacticDiagnostics,
} from "../internal/compiler/program.js";
import type { Program, ProgramOptions } from "../internal/compiler/program.js";
import type { ParseConfigHost } from "../internal/tsoptions/tsconfigparsing.js";
import { GetParsedCommandLineOfConfigFile } from "../internal/tsoptions/tsconfigparsing.js";
import { FromMap } from "../internal/vfs/vfstest/vfstest.js";
import {
  attachExtensionHost,
  argumentPassingFactKey,
  attributeFactKey,
  canonicalIdentityFactKey,
  createSourceFactQueries,
  createSourceSemanticsExtension,
  defaultValueFactKey,
  fieldFactKey,
  flowStateFactKey,
  functionPointerFactKey,
  pointerFactKey,
  pointerOperationFactKey,
  rawPointerFactKey,
  rawPointerOperationFactKey,
  sourcePrimitive,
  sourceMarkerFactKey,
  sourcePrimitiveFactKey,
  structFactKey,
} from "./index.js";
import { finalizeExtensionSemantics } from "./compiler-integration.js";
import { Diagnostic_Code, Diagnostic_String } from "../internal/ast/diagnostic.js";
import type { ExtendedProgram } from "./index.js";

const exampleTypesModule = "@example/native/types.js";
const exampleLangModule = "@example/native/lang.js";

function createExampleSourceSemanticsExtension() {
  return createSourceSemanticsExtension({
    modules: [{
      moduleSpecifier: exampleTypesModule,
      packageName: "@example/native",
      subpath: "types.js",
      exports: [
        sourcePrimitive("bool", "bool", "boolean"),
        sourcePrimitive("char", "char", "string", false, 16),
        sourcePrimitive("int", "int32", "number", true, 32),
        sourcePrimitive("INT", "int32", "number", true, 32),
        sourcePrimitive("I32", "int32", "number", true, 32),
        sourcePrimitive("SystemInt32", "int32", "number", true, 32),
        sourcePrimitive("uint", "uint32", "number", false, 32),
        sourcePrimitive("long", "int64", "bigint", true, 64),
        { kind: "type-marker", exportName: "ptr", marker: "pointer" },
        { kind: "type-marker", exportName: "rawptr", marker: "raw-pointer" },
        { kind: "type-marker", exportName: "fnptr", marker: "function-pointer" },
        { kind: "type-marker", exportName: "fixed", marker: "fixed-array" },
        { kind: "type-marker", exportName: "JsString", marker: "js-string" },
      ],
    }, {
      moduleSpecifier: exampleLangModule,
      packageName: "@example/native",
      subpath: "lang.js",
      exports: [
        { kind: "call-marker", exportName: "out", marker: "write-only-reference" },
        { kind: "call-marker", exportName: "ref", marker: "read-write-reference" },
        { kind: "call-marker", exportName: "inref", marker: "read-only-reference" },
        { kind: "call-marker", exportName: "borrow", marker: "shared-borrow" },
        { kind: "call-marker", exportName: "borrowMut", marker: "mutable-borrow" },
        { kind: "call-marker", exportName: "move", marker: "move" },
        { kind: "call-marker", exportName: "struct", marker: "struct" },
        { kind: "call-marker", exportName: "field", marker: "field" },
        { kind: "call-marker", exportName: "attribute", marker: "attribute" },
        { kind: "call-marker", exportName: "defaultof", marker: "default-value" },
        { kind: "call-marker", exportName: "addressOf", marker: "address-of" },
        { kind: "call-marker", exportName: "allocatePointer", marker: "allocate" },
        { kind: "call-marker", exportName: "loadPointer", marker: "load" },
        { kind: "call-marker", exportName: "storePointer", marker: "store" },
        { kind: "call-marker", exportName: "equalPointer", marker: "equal-pointer" },
        { kind: "call-marker", exportName: "hashPointer", marker: "hash-pointer" },
        { kind: "call-marker", exportName: "bindPointer", marker: "bind-pointer" },
        { kind: "call-marker", exportName: "projectPointer", marker: "project-pointer" },
        { kind: "call-marker", exportName: "bindRawPointer", marker: "bind-raw-pointer" },
        { kind: "call-marker", exportName: "equalRawPointer", marker: "equal-raw-pointer" },
        { kind: "call-marker", exportName: "hashRawPointer", marker: "hash-raw-pointer" },
        { kind: "call-marker", exportName: "memoryLayout", marker: "memory-value-layout" },
        { kind: "call-marker", exportName: "bindMemoryField", marker: "memory-field-binding" },
        { kind: "call-marker", exportName: "bindMemoryRecord", marker: "memory-record-binding" },
        { kind: "call-marker", exportName: "sizeOf", marker: "memory-size" },
        { kind: "call-marker", exportName: "jsstr", marker: "js-string" },
      ],
    }],
  });
}

function finalizeSourceSemantics(extended: ExtendedProgram): void {
  assert.equal(finalizeExtensionSemantics(extended.program), extended.extensionHost);
}

test("source-semantics records configured primitive facts from canonical named imports", () => {
  const { extended, program, index } = createProgram(`
    import type { int as i32, long } from "@example/native/types.js";

    let left!: i32;
    let right!: long;
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const i32Specifier = getNamedImportSpecifier(index, "i32");
  const i32Symbol = Node_Symbol(i32Specifier);
  assert.ok(i32Symbol !== undefined);

  assert.equal(extended.extensionHost.facts.get(i32Specifier, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.facts.get(i32Specifier, sourcePrimitiveFactKey)?.width, 32);
  assert.equal(extended.extensionHost.facts.get(i32Symbol, sourcePrimitiveFactKey)?.runtimeBase, "number");
  assert.equal(extended.extensionHost.facts.get(i32Symbol, canonicalIdentityFactKey)?.exportName, "int");
  assert.equal(extended.extensionHost.facts.get(i32Symbol, canonicalIdentityFactKey)?.id, `${exampleTypesModule}::int`);
  const canonicalSymbolId = extended.extensionHost.facts.get(i32Symbol, canonicalIdentityFactKey)?.canonicalSymbolId;
  assert.ok(canonicalSymbolId !== undefined);
  assert.equal(canonicalSymbolId.includes("[object Object]"), false);
  assert.equal(canonicalSymbolId.endsWith(":undefined"), false);

  const longSpecifier = getNamedImportSpecifier(index, "long");
  const longSymbol = Node_Symbol(longSpecifier);
  assert.ok(longSymbol !== undefined);
  assert.equal(extended.extensionHost.facts.get(longSymbol, sourcePrimitiveFactKey)?.kind, "int64");
  assert.equal(extended.extensionHost.facts.get(longSymbol, sourcePrimitiveFactKey)?.runtimeBase, "bigint");

  assert.equal(finalizeExtensionSemantics(extended.program), extended.extensionHost);
  const consumer = createSourceFactQueries(extended.extensionHost);
  assert.equal(consumer.getSourcePrimitive(i32Symbol)?.kind, "int32");
  assert.equal(consumer.getSourcePrimitive(longSymbol)?.kind, "int64");
});

test("source-semantics records exact marker identity on unused named imports", () => {
  const { extended, program, index } = createProgram(`
    import type { ptr } from "@example/native/types.js";
    import { loadPointer } from "@example/native/lang.js";

    export const value = 1;
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const pointerImport = getNamedImportSpecifier(index, "ptr");
  const loadImport = getNamedImportSpecifier(index, "loadPointer");
  assert.deepEqual(
    extended.extensionHost.facts.get(pointerImport, sourceMarkerFactKey),
    { kind: "type-marker", marker: "pointer" },
  );
  assert.deepEqual(
    extended.extensionHost.facts.get(loadImport, sourceMarkerFactKey),
    { kind: "call-marker", marker: "load" },
  );
  assert.deepEqual(
    extended.extensionHost.facts.get(Node_Symbol(loadImport), sourceMarkerFactKey),
    { kind: "call-marker", marker: "load" },
  );
});

test("configured primitive and marker imports retain the qualified specifier's actual import kind", () => {
  const { extended, program, index } = createProgram(`
    import { type int as inline, long as ordinary, type ptr } from "@example/native/types.js";
    import { type loadPointer as typeOfLoad, loadPointer as callable } from "@example/native/lang.js";
    import type { int as whole } from "@example/native/types.js";
    export type Slots = [inline, ordinary, whole, typeof typeOfLoad, typeof callable];
  `);
  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);
  const imports: readonly (readonly [string, string])[] = [["inline", "type"], ["ordinary", "value"], ["ptr", "type"],
    ["typeOfLoad", "type"], ["callable", "value"], ["whole", "type"]];
  for (const [local, kind] of imports) {
    const node = getNamedImportSpecifier(index, local);
    const symbol = Node_Symbol(node);
    assert.ok(symbol !== undefined);
    const identity = extended.extensionHost.facts.get(node, canonicalIdentityFactKey);
    assert.equal(identity?.importKind, kind);
    assert.deepEqual(extended.extensionHost.facts.get(symbol, canonicalIdentityFactKey), identity);
  }
});

test("source-semantics records exact authored marker references without spelling inference", () => {
  const { extended, program, index } = createProgram(`
    import { loadPointer as load } from "@example/native/lang.js";
    import * as lang from "@example/native/lang.js";
    import { loadPointer as localLoad } from "./local.js";

    export const direct = load;
    export const namespaced = lang.loadPointer;
    export const ordinary = localLoad;
  `, new Map([
    ["/src/local.ts", "export function loadPointer(value: unknown): unknown { return value; }"],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const direct = Node_Initializer(getVariableDeclaration(index, "direct"));
  const namespaced = Node_Initializer(getVariableDeclaration(index, "namespaced"));
  const ordinary = Node_Initializer(getVariableDeclaration(index, "ordinary"));
  assert.deepEqual(
    extended.extensionHost.facts.get(direct, sourceMarkerFactKey),
    { kind: "call-marker", marker: "load" },
  );
  assert.deepEqual(
    extended.extensionHost.facts.get(namespaced, sourceMarkerFactKey),
    { kind: "call-marker", marker: "load" },
  );
  assert.equal(
    extended.extensionHost.facts.get(ordinary, sourceMarkerFactKey),
    undefined,
  );
});

test("source-semantics primitive spelling is entirely consumer configured", () => {
  const { extended, program, index } = createProgram(`
    import type { INT, I32, SystemInt32 } from "@example/native/types.js";

    let first!: INT;
    let second!: I32;
    let third!: SystemInt32;
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  for (const exportName of ["INT", "I32", "SystemInt32"]) {
    const importSpecifier = getNamedImportSpecifier(index, exportName);
    const importSymbol = Node_Symbol(importSpecifier);
    assert.ok(importSymbol !== undefined);
    assert.equal(extended.extensionHost.facts.get(importSpecifier, sourcePrimitiveFactKey)?.kind, "int32");
    assert.equal(extended.extensionHost.facts.get(importSymbol, sourcePrimitiveFactKey)?.kind, "int32");
    assert.equal(extended.extensionHost.facts.get(importSymbol, canonicalIdentityFactKey)?.exportName, exportName);
    assert.equal(extended.extensionHost.facts.get(importSymbol, canonicalIdentityFactKey)?.id, `${exampleTypesModule}::${exportName}`);
  }
});

test("source-semantics does not guess primitives from local names or unrelated modules", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "./local.js";

    type shadowedInt = int;
    type uint = string;
  `, new Map([
    ["/src/local.ts", "export type int = string;"],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const unrelatedImport = getNamedImportSpecifier(index, "int");
  const unrelatedImportSymbol = Node_Symbol(unrelatedImport);
  assert.ok(unrelatedImportSymbol !== undefined);
  assert.equal(extended.extensionHost.facts.get(unrelatedImportSymbol, sourcePrimitiveFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(unrelatedImportSymbol, canonicalIdentityFactKey), undefined);

  const localUint = getTopLevelDeclaration(index, KindTypeAliasDeclaration, "uint");
  const localUintSymbol = Node_Symbol(localUint);
  assert.ok(localUintSymbol !== undefined);
  assert.equal(extended.extensionHost.facts.get(localUintSymbol, sourcePrimitiveFactKey), undefined);
});

test("source-semantics records namespace import identity without manufacturing primitive facts", () => {
  const { extended, program, index } = createProgram(`
    import type * as core from "@example/native/types.js";

    let value!: core.int;
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const namespaceImport = getNamespaceImport(index, exampleTypesModule);
  const namespaceSymbol = Node_Symbol(namespaceImport);
  assert.ok(namespaceSymbol !== undefined);

  assert.equal(extended.extensionHost.facts.get(namespaceSymbol, canonicalIdentityFactKey)?.kind, "module");
  assert.equal(extended.extensionHost.facts.get(namespaceSymbol, canonicalIdentityFactKey)?.id, exampleTypesModule);
  assert.equal(extended.extensionHost.facts.get(namespaceSymbol, sourcePrimitiveFactKey), undefined);
});

test("source-semantics records primitive facts on type references from explicit source-semantics imports", () => {
  const { extended, program, index } = createProgram(`
    import type { int as i32 } from "@example/native/types.js";
    import type * as core from "@example/native/types.js";

    type Direct = i32;
    type Namespaced = core.uint;
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const directReference = getTypeAliasType(index, "Direct");
  assert.equal(directReference?.Kind, KindTypeReference);
  assert.equal(extended.extensionHost.facts.get(directReference, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.facts.get(AsTypeReferenceNode(directReference)!.TypeName, canonicalIdentityFactKey)?.id, `${exampleTypesModule}::int`);

  const namespacedReference = getTypeAliasType(index, "Namespaced");
  assert.equal(namespacedReference?.Kind, KindTypeReference);
  const namespacedTypeName = AsTypeReferenceNode(namespacedReference)!.TypeName;
  assert.equal(namespacedTypeName?.Kind, KindQualifiedName);
  assert.equal(extended.extensionHost.facts.get(namespacedReference, sourcePrimitiveFactKey)?.kind, "uint32");
  assert.equal(extended.extensionHost.facts.get(namespacedTypeName, canonicalIdentityFactKey)?.id, `${exampleTypesModule}::uint`);
  assert.equal(extended.extensionHost.facts.get(AsQualifiedName(namespacedTypeName)!.Right, sourcePrimitiveFactKey)?.kind, "uint32");
});

test("source-semantics selects primitive references by exact checked declaration across generic shadows", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";

    class Box<int> {
      value!: int;
    }

    interface Shape<int> {
      value: int;
    }

    type Alias<int> = int;

    function identity<int>(value: int): int {
      return value;
    }

    export type Imported = int;
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const shadowOwners = [
    getTopLevelDeclaration(index, KindClassDeclaration, "Box"),
    getTopLevelDeclaration(index, KindInterfaceDeclaration, "Shape"),
    getTopLevelDeclaration(index, KindTypeAliasDeclaration, "Alias"),
    getTopLevelDeclaration(index, KindFunctionDeclaration, "identity"),
  ];
  const shadowedReferences = shadowOwners.flatMap((owner) =>
    findNodes(owner, (node) =>
      node?.Kind === KindTypeReference &&
      Node_Text(AsTypeReferenceNode(node)?.TypeName) === "int"));
  assert.equal(shadowedReferences.length, 5);
  for (const reference of shadowedReferences) {
    assert.equal(extended.extensionHost.facts.get(reference, sourcePrimitiveFactKey), undefined);
    assert.equal(extended.extensionHost.facts.get(reference, canonicalIdentityFactKey), undefined);
  }

  const importedReference = getTypeAliasType(index, "Imported");
  assert.equal(extended.extensionHost.facts.get(importedReference, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.facts.get(importedReference, canonicalIdentityFactKey)?.id, `${exampleTypesModule}::int`);
});

test("source-semantics fact resolver returns primitive type-reference facts from canonical imports", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";

    type Direct = int;
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const directReference = getTypeAliasType(index, "Direct");
  assert.equal(directReference?.Kind, KindTypeReference);
  assert.equal(extended.extensionHost.facts.get(directReference, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.factResolver.resolve(directReference, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.facts.get(directReference, sourcePrimitiveFactKey)?.runtimeBase, "number");
});

test("source-semantics records primitive facts on canonical named re-exports", () => {
  const { extended, program, index } = createProgram(`
    export type { int as i32, uint } from "@example/native/types.js";
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const i32Specifier = getNamedExportSpecifier(index, "i32");
  const i32Symbol = Node_Symbol(i32Specifier);
  assert.ok(i32Symbol !== undefined);
  assert.equal(extended.extensionHost.facts.get(i32Specifier, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.facts.get(i32Symbol, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.facts.get(i32Symbol, canonicalIdentityFactKey)?.id, `${exampleTypesModule}::int`);

  const uintSpecifier = getNamedExportSpecifier(index, "uint");
  const uintSymbol = Node_Symbol(uintSpecifier);
  assert.ok(uintSymbol !== undefined);
  assert.equal(extended.extensionHost.facts.get(uintSymbol, sourcePrimitiveFactKey)?.kind, "uint32");
  assert.equal(extended.extensionHost.facts.get(uintSymbol, canonicalIdentityFactKey)?.exportName, "uint");
});

test("source-semantics preserves exact marker identity through named re-exports", () => {
  const { extended, program, index } = createProgram(`
    import type { ptr } from "@example/native/types.js";
    import { load } from "./barrel.js";

    declare let pointer: ptr<number>;
    export const value = load(pointer);
  `, new Map([
    [
      "/src/barrel.ts",
      "export { loadPointer as load } from '@example/native/lang.js';\n",
    ],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const barrel = Program_GetSourceFile(program, "/src/barrel.ts");
  assert.ok(barrel !== undefined);
  const markerExport = getNamedExportSpecifier(barrel, "load");
  assert.deepEqual(
    extended.extensionHost.facts.get(markerExport, sourceMarkerFactKey),
    { kind: "call-marker", marker: "load" },
  );
  assert.deepEqual(
    extended.extensionHost.facts.get(
      getNamedImportSpecifier(index, "load"),
      sourceMarkerFactKey,
    ),
    { kind: "call-marker", marker: "load" },
  );
  assert.equal(
    extended.extensionHost.facts.get(getCallExpression(index, "load", 0), pointerOperationFactKey)?.operation,
    "load",
  );
});

test("source-semantics preserves exact type-marker identity through named re-exports", () => {
  const { extended, program, index } = createProgram(`
    import type { Ptr } from "./barrel.js";
    export type NumberPointer = Ptr<number>;
  `, new Map([
    [
      "/src/barrel.ts",
      "export type { ptr as Ptr } from '@example/native/types.js';\n",
    ],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  assert.deepEqual(
    extended.extensionHost.facts.get(
      getNamedImportSpecifier(index, "Ptr"),
      sourceMarkerFactKey,
    ),
    { kind: "type-marker", marker: "pointer" },
  );
  assert.equal(
    extended.extensionHost.facts.get(
      getTypeAliasType(index, "NumberPointer"),
      pointerFactKey,
    )?.mutability,
    "readwrite",
  );
});

test("source-semantics records out ref inref borrow move call-site facts without name guessing", () => {
  const { extended, program, index } = createProgram(`
    import { out, ref as refArg, inref, borrow, borrowMut, move } from "@example/native/lang.js";
    import { out as localOut } from "./local.js";

    let value!: number;
    out(value);
    refArg(value);
    inref(value);
    borrow(value);
    borrowMut(value);
    move(value);
    out(value + 1);
    localOut(value);
  `, new Map([
    ["/src/local.ts", "export function out<T>(value: T): T { return value; }"],
  ]));

  assert.equal(Program_GetSemanticDiagnostics(program, Background(), index).length, 0);
  finalizeSourceSemantics(extended);
  const diagnostics = extended.extensionHost.diagnostics.all();
  assert.equal(diagnostics.length, 0, "Legacy records original marker occurrences; the Host owns place validity");

  const outCall = getCallExpression(index, "out", 0);
  const refCall = getCallExpression(index, "refArg", 0);
  const inrefCall = getCallExpression(index, "inref", 0);
  const borrowCall = getCallExpression(index, "borrow", 0);
  const borrowMutCall = getCallExpression(index, "borrowMut", 0);
  const moveCall = getCallExpression(index, "move", 0);
  const invalidOutCall = getCallExpression(index, "out", 1);
  const localOutCall = getCallExpression(index, "localOut", 0);

  assert.equal(extended.extensionHost.facts.get(outCall, argumentPassingFactKey)?.mode, "byref-writeonly-must-init");
  assert.equal(extended.extensionHost.facts.get(refCall, argumentPassingFactKey)?.mode, "byref-readwrite");
  assert.equal(extended.extensionHost.facts.get(inrefCall, argumentPassingFactKey)?.mode, "byref-readonly");
  assert.equal(extended.extensionHost.facts.get(getFirstCallArgument(outCall), argumentPassingFactKey)?.mode, "byref-writeonly-must-init");
  const nonStorageExpression = getFirstCallArgument(invalidOutCall);
  const nonStorageFact = extended.extensionHost.facts.get(nonStorageExpression, argumentPassingFactKey);
  assert.equal(nonStorageFact?.role === "argument" && nonStorageFact.storageExpression === nonStorageExpression, true,
    "the original nonstorage occurrence remains available to the Host place owner");
  const outFact = extended.extensionHost.facts.get(outCall, argumentPassingFactKey);
  assert.equal(outFact?.role === "argument" && outFact.storageExpression === getFirstCallArgument(outCall), true,
    "the genuine marker retains its exact original storage occurrence");
  assert.equal(extended.extensionHost.facts.get(localOutCall, argumentPassingFactKey), undefined);

  assert.equal(extended.extensionHost.facts.get(borrowCall, flowStateFactKey)?.state, "borrowed-shared");
  assert.equal(extended.extensionHost.facts.get(borrowMutCall, flowStateFactKey)?.state, "borrowed-mut");
  assert.equal(extended.extensionHost.facts.get(moveCall, flowStateFactKey)?.state, "moved");
  assert.equal(extended.extensionHost.facts.get(getFirstCallArgument(moveCall), flowStateFactKey)?.state, "moved");

  assert.equal(finalizeExtensionSemantics(extended.program), extended.extensionHost);
  const consumer = createSourceFactQueries(extended.extensionHost);
  assert.equal(consumer.getArgumentPassing(outCall)?.mode, "byref-writeonly-must-init");
  assert.equal(consumer.getFact(moveCall, flowStateFactKey)?.state, "moved");
});

test("source-semantics does not record marker facts for invalid marker arity", () => {
  const { extended, program, index } = createProgram(`
    import type { int, ptr, fnptr } from "@example/native/types.js";
    import { borrow, borrowMut, defaultof, field, move, out, struct } from "@example/native/lang.js";

    let value!: number;
    out();
    out(value, value);
    borrow();
    borrow(value, value);
    borrowMut();
    borrowMut(value, value);
    move();
    move(value, value);
    const missingStruct = struct();
    const extraStruct = struct({}, {});
    const fieldWithArgument = struct({ x: field<int>(value) });
    const defaultWithArgument = defaultof<int>(value);
    type MissingPointer = ptr;
    type ExtraPointer = ptr<int, int>;
    type MissingFunctionPointer = fnptr<[int]>;
    type ExtraFunctionPointer = fnptr<[int], int, int>;
  `);

  const diagnostics = Program_GetSemanticDiagnostics(program, Background(), index);
  const diagnosticText = diagnostics.map(Diagnostic_String).join("\n");
  assert.match(diagnosticText, /Expected 1 arguments?, but got 0/);
  assert.match(diagnosticText, /Expected 1 arguments?, but got 2/);
  assert.match(diagnosticText, /Expected 0 arguments?, but got 1/);
  assert.match(diagnosticText, /Generic type 'ptr' requires 1 type argument/);
  assert.match(diagnosticText, /Generic type 'fnptr' requires 2 type argument/);
  finalizeSourceSemantics(extended);

  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "out", 0), argumentPassingFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "out", 1), argumentPassingFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "borrow", 0), flowStateFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "borrow", 1), flowStateFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "borrowMut", 0), flowStateFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "borrowMut", 1), flowStateFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "move", 0), flowStateFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "move", 1), flowStateFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "struct", 0), structFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "struct", 1), structFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "field", 0), fieldFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "defaultof", 0), defaultValueFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getTypeAliasType(index, "MissingPointer"), pointerFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getTypeAliasType(index, "ExtraPointer"), pointerFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getTypeAliasType(index, "MissingFunctionPointer"), functionPointerFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getTypeAliasType(index, "ExtraFunctionPointer"), functionPointerFactKey), undefined);
});

test("source-semantics marker imports are alias and shadow safe", () => {
  const { extended, program, index } = createProgram(`
    import { out } from "@example/native/lang.js";
    import * as lang from "@example/native/lang.js";

    function callShadow(out: (value: number) => number) {
      let value!: number;
      out(value);
    }

    function namespaceShadow(lang: { out(value: number): number }) {
      let value!: number;
      lang.out(value);
    }
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const shadowedOutCall = getCallExpression(index, "out", 0);
  const shadowedNamespaceCall = getCallExpression(index, "out", 1);
  assert.equal(extended.extensionHost.facts.get(shadowedOutCall, argumentPassingFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getFirstCallArgument(shadowedOutCall), argumentPassingFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(shadowedNamespaceCall, argumentPassingFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getFirstCallArgument(shadowedNamespaceCall), argumentPassingFactKey), undefined);
});

test("source-semantics records exact type-marker facts without conflating fixed arrays and function pointers", () => {
  const { extended, program, index } = createProgram(`
    import type { fixed, int, ptr, fnptr } from "@example/native/types.js";
    import type { ptr as localPtr } from "./local.js";

    type Pointer = ptr<int>;
    type FunctionPointer = fnptr<[int], int>;
    type Fixed = fixed<int, 4>;
    type LocalPointer = localPtr<int>;
  `, new Map([
    ["/src/local.ts", "export type ptr<T> = T;"],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const pointerReference = getTypeAliasType(index, "Pointer");
  const functionPointerReference = getTypeAliasType(index, "FunctionPointer");
  const fixedArrayReference = getTypeAliasType(index, "Fixed");
  const localPointerReference = getTypeAliasType(index, "LocalPointer");

  assert.equal(pointerReference?.Kind, KindTypeReference);
  assert.equal(functionPointerReference?.Kind, KindTypeReference);
  assert.equal(extended.extensionHost.facts.get(pointerReference, pointerFactKey)?.mutability, "readwrite");
  assert.equal((extended.extensionHost.facts.get(pointerReference, pointerFactKey)?.pointee as GoPtr<Node>)?.Kind, KindTypeReference);
  assert.equal(extended.extensionHost.facts.get(functionPointerReference, functionPointerFactKey)?.parameters.length, 1);
  assert.equal((extended.extensionHost.facts.get(functionPointerReference, functionPointerFactKey)?.parameters[0] as GoPtr<Node>)?.Kind, KindTypeReference);
  assert.equal((extended.extensionHost.facts.get(functionPointerReference, functionPointerFactKey)?.result as GoPtr<Node>)?.Kind, KindTypeReference);
  assert.deepEqual(
    extended.extensionHost.facts.get(fixedArrayReference, sourceMarkerFactKey),
    { kind: "type-marker", marker: "fixed-array" },
  );
  assert.equal(extended.extensionHost.facts.get(fixedArrayReference, functionPointerFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(localPointerReference, pointerFactKey), undefined);

  assert.equal(finalizeExtensionSemantics(extended.program), extended.extensionHost);
  const consumer = createSourceFactQueries(extended.extensionHost);
  assert.equal(consumer.getPointer(pointerReference)?.mutability, "readwrite");
  assert.equal(consumer.getFunctionPointer(functionPointerReference)?.parameters.length, 1);
});

test("source-semantics records explicit JavaScript string type and conversion markers", () => {
  const { extended, program, index } = createProgram(`
    import type { JsString } from "@example/native/types.js";
    import { jsstr } from "@example/native/lang.js";

    type Exact = JsString;
    const converted = jsstr("value");
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const exactReference = getTypeAliasType(index, "Exact");
  const conversionCall = getCallExpression(index, "jsstr", 0);
  assert.deepEqual(
    extended.extensionHost.facts.get(exactReference, sourceMarkerFactKey),
    { kind: "type-marker", marker: "js-string" },
  );
  assert.deepEqual(
    extended.extensionHost.facts.get(conversionCall, sourceMarkerFactKey),
    { kind: "call-marker", marker: "js-string" },
  );
});

test("JavaScript string markers follow exact imports and reject same-spelled local calls", () => {
  const { extended, program, index } = createProgram(`
    import type { JsString as ExactString } from "@example/native/types.js";
    import type * as nativeTypes from "@example/native/types.js";
    import { jsstr as convert } from "@example/native/lang.js";
    import * as nativeLang from "@example/native/lang.js";
    import { jsstr as localJsstr } from "./local.js";

    type Aliased = ExactString;
    type Namespaced = nativeTypes.JsString;
    const aliased = convert("a");
    const namespaced = nativeLang.jsstr("b");
    const local = localJsstr("c");
    function shadow(convert: (value: string) => string): string {
      return convert("d");
    }
  `, new Map([
    ["/src/local.ts", "export function jsstr(value: string): string { return value; }"],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  for (const name of ["Aliased", "Namespaced"]) {
    assert.deepEqual(
      extended.extensionHost.facts.get(getTypeAliasType(index, name), sourceMarkerFactKey),
      { kind: "type-marker", marker: "js-string" },
    );
  }
  for (const name of ["aliased", "namespaced"]) {
    assert.deepEqual(
      extended.extensionHost.facts.get(Node_Initializer(getVariableDeclaration(index, name)), sourceMarkerFactKey),
      { kind: "call-marker", marker: "js-string" },
    );
  }
  assert.equal(
    extended.extensionHost.facts.get(Node_Initializer(getVariableDeclaration(index, "local")), sourceMarkerFactKey),
    undefined,
  );
  assert.equal(
    extended.extensionHost.facts.get(getCallExpression(index, "convert", 1), sourceMarkerFactKey),
    undefined,
  );
});

test("static memory roles belong to actual applicable selected calls, not matching names", () => {
  const { extended, index } = createProgram(`
    import { memoryLayout as descriptor, sizeOf as measure } from "@example/native/lang.js";
    const layout = descriptor(true, 8, 8, 8);
    const size = measure(layout);
    const failed = measure(false);
    function local(measure: (layout: number) => number): number { return measure(layout); }
  `);
  finalizeSourceSemantics(extended);
  const facts = extended.extensionHost.facts;
  assert.deepEqual(facts.get(Node_Initializer(getVariableDeclaration(index, "layout")), sourceMarkerFactKey),
    { kind: "call-marker", marker: "memory-value-layout" });
  assert.deepEqual(facts.get(Node_Initializer(getVariableDeclaration(index, "size")), sourceMarkerFactKey),
    { kind: "call-marker", marker: "memory-size" });
  assert.equal(facts.get(Node_Initializer(getVariableDeclaration(index, "failed")), sourceMarkerFactKey), undefined);
  assert.equal(facts.get(getCallExpression(index, "measure", 2), sourceMarkerFactKey), undefined);
});

test("memory bindings require the actual applicable provider declaration", () => {
  const { extended, index } = createProgram(`
    import { bindMemoryField as field, bindMemoryRecord as record } from "@example/native/lang.js";
    import type { ptr } from "@example/native/types.js";
    let pointer!: ptr<number>;
    const bound = field(8, pointer);
    const view = record(true, bound);
    const empty = record(true);
    const wrongPointer = field<number>(8, false);
    const wrongLayout = record(0, bound);
    function local(field: (size: number, address: ptr<number>) => number, record: (layout: boolean) => number): void {
      const localField = field(8, pointer);
      const localRecord = record(true);
    }
  `);
  finalizeSourceSemantics(extended);
  const facts = extended.extensionHost.facts;
  const marker = (name: string) => facts.get(Node_Initializer(getVariableDeclaration(index, name)), sourceMarkerFactKey);
  assert.deepEqual(marker("bound"), { kind: "call-marker", marker: "memory-field-binding" });
  for (const name of ["view", "empty"])
    assert.deepEqual(marker(name), { kind: "call-marker", marker: "memory-record-binding" });
  for (const name of ["wrongPointer", "wrongLayout", "localField", "localRecord"])
    assert.equal(marker(name), undefined, name);
});

test("a conversion call marker does not fabricate a type marker for plain or foreign results", () => {
  const { extended, program, index } = createProgram(`
    import { jsstr } from "@example/native/lang.js";
    import { other } from "./local.js";
    const plain = jsstr("plain");
    const foreign = other();
  `, new Map([
    ["/src/node_modules/@example/native/lang.d.ts", "export declare function jsstr(value: string): string;"],
    ["/src/local.ts", "interface JsString { readonly length: number; } export declare function other(): JsString;"],
  ]));
  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);
  const source = extended.extensionHost.getCompilerQueryContext().getSourceFileQueries(index);
  const conversion = getCallExpression(index, "jsstr", 0);
  assert.deepEqual(extended.extensionHost.facts.get(conversion, sourceMarkerFactKey), { kind: "call-marker", marker: "js-string" });
  for (const name of ["plain", "foreign"]) {
    const declaration = getVariableDeclaration(index, name);
    const type = source.checker.getTypeAtLocation(declaration)?.type;
    assert.equal(extended.extensionHost.facts.get(type, sourceMarkerFactKey) === undefined, true, name + ": no invented type fact");
    assert.equal(extended.extensionHost.facts.get(Type_Symbol(type), sourceMarkerFactKey) === undefined, true, name + ": no invented symbol fact");
  }
});

test("source-semantics qualified source facts require exact module receiver identity", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";
    import type * as types from "@example/native/types.js";

    type CanonicalPointer = types.ptr<int>;
    type CanonicalInt = types.int;
    function shadowedPointer<types>(): types.ptr<int> {
      throw new Error("shadowed namespace import");
    }
    function shadowedInt<types>(): types.int {
      throw new Error("shadowed namespace import");
    }
  `);

  const diagnostics = Program_GetSemanticDiagnostics(program, Background(), index);
  assert.ok(diagnostics.length > 0);
  finalizeSourceSemantics(extended);

  const canonicalPointer = getTypeAliasType(index, "CanonicalPointer");
  const shadowedPointer = Node_Type(
    getTopLevelDeclaration(index, KindFunctionDeclaration, "shadowedPointer"),
  );
  const canonicalInt = getTypeAliasType(index, "CanonicalInt");
  const shadowedInt = Node_Type(
    getTopLevelDeclaration(index, KindFunctionDeclaration, "shadowedInt"),
  );
  assert.equal(
    extended.extensionHost.facts.get(canonicalPointer, pointerFactKey)?.mutability,
    "readwrite",
  );
  assert.equal(
    extended.extensionHost.facts.get(shadowedPointer, pointerFactKey),
    undefined,
  );
  assert.equal(
    extended.extensionHost.facts.get(canonicalInt, sourcePrimitiveFactKey)?.kind,
    "int32",
  );
  assert.equal(
    extended.extensionHost.facts.get(shadowedInt, sourcePrimitiveFactKey),
    undefined,
  );
});

test("source-semantics records exact pointer observations without Source writable-storage admission", () => {
  const { extended, program, index } = createProgram(`
    import type { int, ptr } from "@example/native/types.js";
    import {
      addressOf,
      addressOf as takeAddress,
      allocatePointer,
      loadPointer,
      storePointer,
      equalPointer,
      hashPointer,
      bindPointer,
      projectPointer,
    } from "@example/native/lang.js";
    import * as lang from "@example/native/lang.js";
    import { addressOf as localAddressOf } from "./local.js";

    interface Box { value: int; readonly frozen: int; }
    interface Slots { [index: number]: int; }

    let value!: int;
    let box!: Box;
    let slots!: Slots;
    const direct = addressOf(value);
    const aliased = takeAddress(box.value);
    const indexed = addressOf(slots[0]);
    const allocated = lang.allocatePointer<int>(2);
    const loaded = loadPointer(direct);
    storePointer(allocated, loaded);
    const equal = equalPointer(direct, aliased);
    const nilEqual = equalPointer<int>(undefined, undefined);
    const hash = hashPointer(direct);
    const storage = { value: 3 };
    const bound = bindPointer<int>(
      storage,
      () => storage.value,
      (next) => { storage.value = next; },
    );
    const projected = projectPointer<int, int>(
      direct,
      (source) => source,
      (target) => target,
    );
    const rejected = addressOf(box.frozen);
    const rejectedExpression = addressOf(value + 1);
    const constant: int = 1;
    const rejectedConstant = addressOf(constant);
    const local = localAddressOf(value);
  `, new Map([
    ["/src/local.ts", [
      "export type LocalPointer<T> = { value: T };",
      "export function addressOf<T>(value: T): LocalPointer<T> { return { value }; }",
    ].join("\n")],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const direct = extended.extensionHost.facts.get(
    getCallExpression(index, "addressOf", 0),
    pointerOperationFactKey,
  );
  const aliased = extended.extensionHost.facts.get(
    getCallExpression(index, "takeAddress", 0),
    pointerOperationFactKey,
  );
  const indexed = extended.extensionHost.facts.get(
    getCallExpression(index, "addressOf", 1),
    pointerOperationFactKey,
  );
  const allocated = extended.extensionHost.facts.get(
    getCallExpression(index, "allocatePointer", 0),
    pointerOperationFactKey,
  );
  const loaded = extended.extensionHost.facts.get(
    getCallExpression(index, "loadPointer", 0),
    pointerOperationFactKey,
  );
  const stored = extended.extensionHost.facts.get(
    getCallExpression(index, "storePointer", 0),
    pointerOperationFactKey,
  );
  const equal = extended.extensionHost.facts.get(
    getCallExpression(index, "equalPointer", 0),
    pointerOperationFactKey,
  );
  const nilEqual = extended.extensionHost.facts.get(
    getCallExpression(index, "equalPointer", 1),
    pointerOperationFactKey,
  );
  const hash = extended.extensionHost.facts.get(
    getCallExpression(index, "hashPointer", 0),
    pointerOperationFactKey,
  );
  const bound = extended.extensionHost.facts.get(
    getCallExpression(index, "bindPointer", 0),
    pointerOperationFactKey,
  );
  const projected = extended.extensionHost.facts.get(
    getCallExpression(index, "projectPointer", 0),
    pointerOperationFactKey,
  );
  const rejectedCall = getCallExpression(index, "addressOf", 2);
  const rejectedExpressionCall = getCallExpression(index, "addressOf", 3);
  const rejectedConstantCall = getCallExpression(index, "addressOf", 4);
  const localCall = getCallExpression(index, "localAddressOf", 0);

  assert.equal(direct?.operation, "address-of", JSON.stringify(extended.extensionHost.diagnostics.all().map(
    diagnostic => ({ code: diagnostic.publicCode, message: diagnostic.message }),
  )));
  assert.equal(direct?.pointee.kind === "available" && direct.pointee.explicitTypeNode === undefined, true);
  assert.equal(aliased?.operation, "address-of");
  assert.equal(aliased?.exportName, "addressOf", "the marker spelling is original, not its imported alias");
  assert.equal(indexed?.operation, "address-of");
  assert.equal(allocated?.operation, "allocate");
  assert.equal(allocated?.pointee.kind === "available" && allocated.pointee.explicitTypeNode?.Kind === KindTypeReference, true);
  assert.equal(loaded?.operation, "load");
  assert.equal(stored?.operation, "store");
  assert.equal(equal?.operation, "equal-pointer");
  assert.equal(nilEqual?.operation, "equal-pointer");
  assert.equal(hash?.operation, "hash-pointer");
  assert.equal(bound?.operation, "bind-pointer");
  assert.equal(projected?.operation, "project-pointer");
  for (const fact of [direct, aliased, indexed, allocated, loaded, stored, equal, nilEqual, hash, bound, projected]) {
    assert.equal(fact !== undefined && fact.pointee.kind === "available", true, "every original selected pointee remains available");
    assert.equal(fact?.selection.kind === "observed" && fact.selection.value.kind === "applicable", true);
    assert.equal(fact?.arguments.every((argument, ordinal) => argument === Node_Arguments(fact.call)?.[ordinal]), true);
    assert.equal(fact?.typeArguments.every((argument, ordinal) => argument === Node_TypeArguments(fact.call)?.[ordinal]), true);
  }
  assert.equal(bound?.arguments[1] === Node_Arguments(bound?.call)?.[1], true);
  assert.equal(bound?.arguments[2] === Node_Arguments(bound?.call)?.[2], true);
  assert.equal(projected?.arguments[0] === Node_Arguments(projected?.call)?.[0], true);
  assert.equal(projected?.arguments[1] === Node_Arguments(projected?.call)?.[1], true);
  assert.equal(equal?.arguments[0] === Node_Arguments(equal?.call)?.[0], true);
  assert.equal(equal?.arguments[1] === Node_Arguments(equal?.call)?.[1], true);
  for (const original of [rejectedCall, rejectedExpressionCall, rejectedConstantCall]) {
    const fact = extended.extensionHost.facts.get(original, pointerOperationFactKey);
    assert.equal(fact?.operation, "address-of");
    assert.equal(fact?.arguments[0] === Node_Arguments(original)?.[0], true, "Source receives the exact original storage operand");
    assert.equal(fact?.selection.kind === "observed", true);
  }
  assert.equal(extended.extensionHost.facts.get(localCall, pointerOperationFactKey) === undefined, true);
  assert.deepEqual(extended.extensionHost.diagnostics.all().map(diagnostic => diagnostic.publicCode), []);
});

test("imported pointer storage retains canonical declaration identity and mutability", () => {
  const { extended, program, index } = createProgram(`
    import { addressOf } from "@example/native/lang.js";
    import { fixed, mutable } from "./values.js";
    import { fixed as reexportedFixed, mutable as reexportedMutable } from "./exports.js";
    const first = addressOf(mutable);
    const second = addressOf(reexportedMutable);
    const invalid = addressOf(fixed);
    const invalidAlias = addressOf(reexportedFixed);
  `, new Map([
    ["/src/values.ts", `import type { int } from "@example/native/types.js";
      export const fixed: int = 7; export let mutable: int = 11;`],
    ["/src/exports.ts", `export { fixed, mutable } from "./values.js";`],
  ]));
  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);
  const facts = [0, 1, 2, 3].map(ordinal => extended.extensionHost.facts.get(
    getCallExpression(index, "addressOf", ordinal), pointerOperationFactKey,
  ));
  const first = facts[0];
  const second = facts[1];
  assert.equal(first?.operation, "address-of");
  assert.equal(second?.operation, "address-of");
  assert.ok(first?.operation === "address-of" && second?.operation === "address-of");
  const checker = extended.extensionHost.getCompilerQueryContext().getSourceFileQueries(index).checker;
  const firstStorage = checker.getResolvedStorageInfo(first.arguments[0]);
  const secondStorage = checker.getResolvedStorageInfo(second.arguments[0]);
  assert.equal(firstStorage?.declaration?.Kind, KindVariableDeclaration);
  assert.equal(firstStorage?.declaration !== undefined && firstStorage.declaration === secondStorage?.declaration, true);
  assert.equal(firstStorage?.symbol !== undefined && firstStorage.symbol === secondStorage?.symbol, true);
  assert.equal(GetSourceFileOfNode(firstStorage?.declaration) === Program_GetSourceFile(program, "/src/values.ts"), true);
  assert.equal(firstStorage?.writable && secondStorage?.writable, true);
  for (const ordinal of [2, 3]) {
    const fact = facts[ordinal];
    assert.equal(fact?.operation, "address-of", "readonly storage remains a recognized marker for the Host place owner");
    assert.equal(fact?.arguments[0] === Node_Arguments(fact?.call)?.[0], true);
    assert.equal(checker.getResolvedStorageInfo(fact?.arguments[0])?.writable, false);
  }
  assert.deepEqual(extended.extensionHost.diagnostics.all().map(diagnostic => diagnostic.publicCode), []);
});

test("recognized pointer markers retain an explicitly missing selected pointee", () => {
  const { extended, program, index } = createProgram(`
    import { addressOf } from "@example/native/lang.js";
    let value = 1;
    const pointer = addressOf(value);
  `, new Map([["/src/node_modules/@example/native/lang.d.ts", "export declare function addressOf(storage: unknown): unknown;"]]));
  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);
  const call = getCallExpression(index, "addressOf", 0);
  const fact = extended.extensionHost.facts.get(call, pointerOperationFactKey);
  assert.equal(fact?.operation, "address-of");
  assert.equal(fact?.selection.kind === "observed" && fact.selection.value.kind === "applicable", true);
  assert.equal(fact?.arguments[0] === Node_Arguments(call)?.[0], true);
  assert.equal(fact?.pointee.kind === "unavailable" && fact.pointee.reason === "missing", true);
  assert.deepEqual(extended.extensionHost.diagnostics.all().map(diagnostic => diagnostic.publicCode), []);
});

test("recognized pointer markers retain conditional and untyped observations", () => {
  for (const [declaration, expected] of [
    ["export declare function addressOf(value: string): string;", "conditional-candidates"],
    ["export declare const addressOf: any;", "untyped"],
  ] as const) {
    const { extended, program, index } = createProgram(`
      import { addressOf } from "@example/native/lang.js";
      const pointer = addressOf(4);
    `, new Map([["/src/node_modules/@example/native/lang.d.ts", declaration]]));
    Program_GetSemanticDiagnostics(program, Background(), index);
    finalizeSourceSemantics(extended);
    const call = getCallExpression(index, "addressOf", 0);
    const fact = extended.extensionHost.facts.get(call, pointerOperationFactKey);
    assert.equal(fact?.operation, "address-of");
    assert.equal(fact?.selection.kind === "observed" && fact.selection.value.kind === expected, true, expected);
    assert.equal(fact?.pointee.kind === "unavailable" && fact.pointee.reason === "not-applicable", true);
    assert.deepEqual(extended.extensionHost.diagnostics.all().map(diagnostic => diagnostic.publicCode), []);
  }
});

test("unresolved and cyclic aliases do not publish configured marker or primitive subjects", () => {
  for (const mode of ["missing", "cyclic"] as const) {
    const files = new Map([
      ["/src/node_modules/@example/native/types.d.ts", mode === "missing"
        ? "export {};" : "export { int } from './types-cycle.js';"],
      ["/src/node_modules/@example/native/types-cycle.d.ts", "export { int } from './types.js';"],
      ["/src/node_modules/@example/native/lang.d.ts", mode === "missing"
        ? "export {};" : "export { addressOf } from './lang-cycle.js';"],
      ["/src/node_modules/@example/native/lang-cycle.d.ts", "export { addressOf } from './lang.js';"],
    ]);
    const { extended, program, index } = createProgram(`
      import type { int } from "@example/native/types.js";
      import { addressOf } from "@example/native/lang.js";
      let value: int;
      addressOf(value);
    `, files);
    const filesWithDiagnostics = [index];
    for (const path of [
      "/src/node_modules/@example/native/types.d.ts",
      "/src/node_modules/@example/native/lang.d.ts",
      ...(mode === "cyclic" ? ["/src/node_modules/@example/native/types-cycle.d.ts", "/src/node_modules/@example/native/lang-cycle.d.ts"] : []),
    ]) {
      const file = Program_GetSourceFile(program, path);
      assert.ok(file !== undefined, path + ": the original alias declaration file is loaded");
      filesWithDiagnostics.push(file);
    }
    const diagnostics = filesWithDiagnostics.flatMap(file => Program_GetSemanticDiagnostics(program, Background(), file));
    assert.equal(diagnostics.some(diagnostic => Diagnostic_Code(diagnostic) === (mode === "cyclic" ? 2303 : 2305)), true,
      mode + ": the actual original alias diagnostic remains at its owning import/export declaration");
    finalizeSourceSemantics(extended);
    const checker = extended.extensionHost.getCompilerQueryContext().getSourceFileQueries(index).checker;
    for (const statement of Node_Statements(index) ?? []) {
      if (statement?.Kind !== KindImportDeclaration) continue;
      const bindings = Node_ImportClause(statement);
      const named = bindings === undefined ? undefined : AsImportClause(bindings)?.NamedBindings;
      for (const specifier of Node_Elements(named) ?? []) {
        const symbol = Node_Symbol(specifier);
        assert.equal(symbol !== undefined, true);
        assert.equal(checker.getAliasedSymbol(symbol) === undefined, true, mode + ": unresolved target is not a public Symbol");
      }
    }
    const call = getCallExpression(index, "addressOf", 0);
    assert.equal(extended.extensionHost.facts.get(call, pointerOperationFactKey) === undefined, true);
    assert.equal(extended.extensionHost.facts.get(Node_Expression(call), sourceMarkerFactKey) === undefined, true);
    assert.equal(extended.extensionHost.facts.get(Node_Type(getVariableDeclaration(index, "value")), sourcePrimitiveFactKey) === undefined, true);
  }
});

test("source-semantics records opaque raw-pointer identity operations by declaration identity", () => {
  const { extended, program, index } = createProgram(`
    import type { rawptr } from "@example/native/types.js";
    import { bindRawPointer, equalRawPointer, hashRawPointer } from "@example/native/lang.js";
    import * as lang from "@example/native/lang.js";
    import { bindRawPointer as localBindRawPointer } from "./local.js";

    type Raw = rawptr;
    const identity = {};
    const first = bindRawPointer(identity); const second = lang.bindRawPointer(identity);
    const equal = equalRawPointer(first, second);
    const hash = hashRawPointer(first);
    const local = localBindRawPointer(identity);
  `, new Map([
    ["/src/local.ts", "export function bindRawPointer(identity: object): object { return identity; }"],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const rawType = getTypeAliasType(index, "Raw");
  const first = extended.extensionHost.facts.get(getCallExpression(index, "bindRawPointer", 0), rawPointerOperationFactKey);
  const second = extended.extensionHost.facts.get(getCallExpression(index, "bindRawPointer", 1), rawPointerOperationFactKey);
  const equal = extended.extensionHost.facts.get(getCallExpression(index, "equalRawPointer", 0), rawPointerOperationFactKey);
  const hash = extended.extensionHost.facts.get(getCallExpression(index, "hashRawPointer", 0), rawPointerOperationFactKey);

  assert.equal(extended.extensionHost.facts.get(rawType, rawPointerFactKey)?.representation, "opaque-identity");
  assert.equal(first?.operation, "bind-raw-pointer");
  assert.equal(second?.operation, "bind-raw-pointer");
  assert.equal(equal?.operation, "equal-raw-pointer");
  assert.equal(hash?.operation, "hash-raw-pointer");
  assert.equal(
    extended.extensionHost.facts.get(getCallExpression(index, "localBindRawPointer", 0), rawPointerOperationFactKey),
    undefined,
  );
});

test("source-semantics records struct field attribute and default facts from canonical imports only", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";
    import { attribute, defaultof, field, struct } from "@example/native/lang.js";
    import { attribute as localAttribute, defaultof as localDefaultof, field as localField, struct as localStruct } from "./local.js";

    type RouteAttribute = { route: string };
    const Point = struct({
      x: field<int>(),
      y: field<int>(),
    });
    const route = attribute<RouteAttribute>("/users");
    const zero = defaultof<int>();
    const Fake = localStruct({
      x: localField<int>(),
    });
    const fakeRoute = localAttribute<RouteAttribute>("/fake");
    const fakeDefault = localDefaultof<int>();
  `, new Map([
    ["/src/local.ts", [
      "export function struct<T>(shape: T): T { return shape; }",
      "export function field<T>(): T { throw new Error('local'); }",
      "export function attribute<T>(value?: unknown): unknown { return value; }",
      "export function defaultof<T>(): T { throw new Error('local'); }",
    ].join("\n")],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  const pointDeclaration = getVariableDeclaration(index, "Point");
  const pointSymbol = Node_Symbol(pointDeclaration);
  assert.ok(pointSymbol !== undefined);
  const structCall = getCallExpression(index, "struct", 0);
  const structFact = extended.extensionHost.facts.get(structCall, structFactKey);
  assert.equal(structFact?.valueType, true);
  assert.deepEqual(structFact?.fields?.map((field) => field.name), ["x", "y"]);
  assert.equal(extended.extensionHost.facts.get(pointDeclaration, structFactKey)?.fields?.length, 2);
  assert.equal(extended.extensionHost.facts.get(pointSymbol, structFactKey)?.fields?.length, 2);

  const xFieldCall = getCallExpression(index, "field", 0);
  const xFieldFact = extended.extensionHost.facts.get(xFieldCall, fieldFactKey);
  assert.equal(xFieldFact?.name, "x");
  assert.equal(extended.extensionHost.facts.get(xFieldFact?.type, sourcePrimitiveFactKey)?.kind, "int32");

  const routeDeclaration = getVariableDeclaration(index, "route");
  const routeSymbol = Node_Symbol(routeDeclaration);
  assert.ok(routeSymbol !== undefined);
  const attributeCall = getCallExpression(index, "attribute", 0);
  assert.equal(extended.extensionHost.facts.get(attributeCall, attributeFactKey)?.attributeName, "RouteAttribute");
  assert.equal(extended.extensionHost.facts.get(attributeCall, attributeFactKey)?.arguments?.length, 1);
  assert.equal(extended.extensionHost.facts.get(routeSymbol, attributeFactKey)?.attributeName, "RouteAttribute");

  const zeroDeclaration = getVariableDeclaration(index, "zero");
  const zeroSymbol = Node_Symbol(zeroDeclaration);
  assert.ok(zeroSymbol !== undefined);
  const defaultCall = getCallExpression(index, "defaultof", 0);
  const defaultValueFact = extended.extensionHost.facts.get(defaultCall, defaultValueFactKey);
  assert.equal(extended.extensionHost.facts.get(defaultValueFact?.type, sourcePrimitiveFactKey)?.kind, "int32");
  assert.equal(extended.extensionHost.facts.get(zeroSymbol, defaultValueFactKey)?.type, defaultValueFact?.type);

  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "localStruct", 0), structFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "localField", 0), fieldFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "localAttribute", 0), attributeFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(getCallExpression(index, "localDefaultof", 0), defaultValueFactKey), undefined);

  assert.equal(finalizeExtensionSemantics(extended.program), extended.extensionHost);
  const consumer = createSourceFactQueries(extended.extensionHost);
  assert.equal(consumer.getStruct(pointSymbol)?.fields?.length, 2);
  assert.equal(consumer.getField(xFieldCall)?.name, "x");
  assert.equal(consumer.getAttribute(routeSymbol)?.attributeName, "RouteAttribute");
  assert.equal(consumer.getDefaultValue(zeroSymbol)?.type, defaultValueFact?.type);
});

test("source-semantics records field markers only for exact class and object field owners", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";
    import { field, struct } from "@example/native/lang.js";

    class Counter {
      value = field<int>();
    }
    const Shape = struct({ enabled: field<int>() });
    const orphan = field<int>();
  `);

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  assert.equal(
    extended.extensionHost.facts.get(getCallExpression(index, "field", 0), fieldFactKey)?.name,
    "value",
  );
  assert.equal(
    extended.extensionHost.facts.get(getCallExpression(index, "field", 1), fieldFactKey)?.name,
    "enabled",
  );
  assert.equal(
    extended.extensionHost.facts.get(getCallExpression(index, "field", 2), fieldFactKey),
    undefined,
  );
  assert.deepEqual(
    extended.extensionHost.facts
      .get(getCallExpression(index, "struct", 0), structFactKey)
      ?.fields?.map((field) => field.name),
    ["enabled"],
  );
});

test("source-semantics field facts use checked computed names and exclude unique-symbol fields", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";
    import { field, struct } from "@example/native/lang.js";
    const key = "constant";
    declare const unique: unique symbol;
    class Holder { ["class-field"] = field<int>(); }
    const Shape = struct({ ["literal"]: field<int>(), [key]: field<int>(), [-0]: field<int>(), [unique]: field<int>() });
  `);
  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);
  for (const [position, name] of ["class-field", "literal", "constant", "0"].entries()) {
    const call = getCallExpression(index, "field", position);
    const field = extended.extensionHost.facts.get(call, fieldFactKey);
    assert.equal(field?.name, name, `field ${position} consumes the canonical checked name`);
    const owner = extended.extensionHost.facts.get(call?.Parent, fieldFactKey);
    assert.equal(owner?.name, name, `field ${position} owner preserves the same checked name`);
    assert.equal(owner?.type === field?.type, true, `field ${position} owner preserves exact field type-node identity`);
    assert.equal(field !== undefined && owner !== undefined && Object.isFrozen(field) && Object.isFrozen(owner), true,
      `field ${position} facts are independent immutable boundary snapshots`);
  }
  const symbolCall = getCallExpression(index, "field", 4);
  assert.equal(extended.extensionHost.facts.get(symbolCall, fieldFactKey) === undefined, true, "a unique symbol is never a string/numeric FieldFact");
  assert.equal(extended.extensionHost.facts.get(symbolCall?.Parent, fieldFactKey) === undefined, true, "the symbol owner gets no invented field fact");
  const fields = extended.extensionHost.facts.get(getCallExpression(index, "struct", 0), structFactKey)?.fields;
  assert.deepEqual(fields?.map(field => field.name), ["literal", "constant", "0"]);
});

test("source-semantics attribute targets preserve authored type queries without text access on type nodes", () => {
  const { extended, program, index } = createProgram(`
    import { attribute } from "@example/native/lang.js";
    function target(): void {}
    const annotation = attribute<typeof target>();
  `, new Map([["/src/node_modules/@example/native/lang.d.ts", "export declare function attribute<T>(): unknown;"]]));
  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);
  const call = getCallExpression(index, "attribute", 0);
  const fact = extended.extensionHost.facts.get(call, attributeFactKey);
  assert.equal(fact?.target, (Node_TypeArguments(call) ?? [])[0]);
  assert.equal(fact?.attributeName, "target");
  assert.deepEqual(extended.extensionHost.diagnostics.all(), []);
});

test("source-semantics handles primitive references inside destructured parameters", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";

    function sum([first, second]: [int, int]): int {
      return first + second;
    }

    const result = sum([1, 2]);
  `);

  assertCleanProgram(program, index);
  assert.doesNotThrow(() => finalizeSourceSemantics(extended));
});

test("source-semantics ignores non-field marker positions without lifecycle failures", () => {
  const { extended, program, index } = createProgram(`
    import type { int } from "@example/native/types.js";
    import { attribute, field } from "@example/native/lang.js";

    class RouteAttribute {}
    type User = { id: int };
    const value = field<int>();
    const route = attribute<User>().add(RouteAttribute);
  `, new Map([
    ["/src/node_modules/@example/native/lang.d.ts", [
      "export declare function field<T>(): T;",
      "export declare function attribute<T>(value?: unknown): { add(value: unknown): unknown };",
    ].join("\n")],
  ]));

  assertCleanProgram(program, index);
  finalizeSourceSemantics(extended);

  assert.equal(extended.extensionHost.diagnostics.all().some((diagnostic) => diagnostic.extensionCode === "LIFECYCLE_HOOK_FAILED"), false);

  const fieldCall = getCallExpression(index, "field", 0);
  const fieldType = (Node_TypeArguments(fieldCall) ?? [])[0];
  assert.equal(extended.extensionHost.facts.get(fieldCall, fieldFactKey), undefined);
  assert.equal(extended.extensionHost.facts.get(fieldType, sourcePrimitiveFactKey)?.kind, "int32");

  const attributeCall = getCallExpression(index, "attribute", 0);
  assert.equal(extended.extensionHost.facts.get(attributeCall, attributeFactKey)?.attributeName, "User");
});

function createProgram(indexText: string, extraFiles: ReadonlyMap<string, string> = new Map()): {
  readonly extended: ExtendedProgram<ProgramOptions>;
  readonly program: GoPtr<Program>;
  readonly index: GoPtr<SourceFile>;
} {
  const files = new Map<string, string>([
    ["/src/index.ts", indexText],
    ["/src/node_modules/@example/native/package.json", JSON.stringify({
      name: "@example/native",
      version: "1.0.0",
      type: "module",
      exports: {
        "./types.js": {
          types: "./types.d.ts",
          default: "./types.js",
        },
        "./lang.js": {
          types: "./lang.d.ts",
          default: "./lang.js",
        },
      },
    })],
    ["/src/node_modules/@example/native/types.d.ts", [
      "export type bool = boolean;",
      "export type char = string;",
      "export type int = number;",
      "export type INT = number;",
      "export type I32 = number;",
      "export type SystemInt32 = number;",
      "export type uint = number;",
      "export type long = bigint;",
      "export type ulong = bigint;",
      "export type ptr<T> = T;",
      "export interface rawptr { readonly __rawPointerIdentity: unique symbol; }",
      "export type fnptr<Args, Result> = unknown;",
      "export interface fixed<T, N extends number> { [index: number]: T; readonly length: N; }",
      "export interface JsString { readonly __jsStringIdentity: unique symbol; }",
    ].join("\n")],
    ["/src/node_modules/@example/native/lang.d.ts", [
      "import type { ptr, rawptr } from './types.js';",
      "export declare function out<T>(value: T): T;",
      "export declare function ref<T>(value: T): T;",
      "export declare function inref<T>(value: T): T;",
      "export declare function borrow<T>(value: T): T;",
      "export declare function borrowMut<T>(value: T): T;",
      "export declare function move<T>(value: T): T;",
      "export declare function struct<T>(shape: T): T;",
      "export declare function field<T>(): T;",
      "export declare function attribute<T>(value?: unknown): unknown;",
      "export declare function defaultof<T>(): T;",
      "export declare function addressOf<T>(storage: T): ptr<T>;",
      "export declare function allocatePointer<T>(initial: T): ptr<T>;",
      "export declare function loadPointer<T>(pointer: ptr<T>): T;",
      "export declare function storePointer<T>(pointer: ptr<T>, value: T): void;",
      "export declare function equalPointer<T>(left: ptr<T> | undefined, right: ptr<T> | undefined): boolean;",
      "export declare function hashPointer<T>(pointer: ptr<T> | undefined): number;",
      "export declare function bindPointer<T>(identity: object, read: () => T, write: (value: T) => void): ptr<T>;",
      "export declare function projectPointer<F, T>(pointer: ptr<F> | undefined, fromSource: (value: F) => T, toSource: (value: T) => F): ptr<T> | undefined;",
      "export declare function bindRawPointer(identity: object): rawptr;",
      "export declare function equalRawPointer(left: rawptr | undefined, right: rawptr | undefined): boolean;",
      "export declare function hashRawPointer(pointer: rawptr | undefined): number;",
      "export declare function memoryLayout(abi: boolean, byteSize: number, byteAlignment: number, stride: number): number;",
      "export declare function bindMemoryField<T>(field: number, pointer: ptr<T>): ptr<T>;",
      "export declare function bindMemoryRecord<T>(layout: boolean, ...fields: ptr<T>[]): number;",
      "export declare function sizeOf(layout: number): number;",
      "export declare function jsstr(value: string): import('./types.js').JsString;",
    ].join("\n")],
    ["/src/tsconfig.json", JSON.stringify({
      compilerOptions: {
        noLib: true,
        module: "esnext",
        moduleResolution: "bundler",
      },
      files: ["index.ts"],
    })],
    ...extraFiles,
  ]);
  let fs = FromMap(files, false as bool);
  fs = WrapFS(fs);

  const host = NewCompilerHost("/src", fs, LibPath(), undefined, undefined);
  const [parsed, configErrors] = GetParsedCommandLineOfConfigFile("/src/tsconfig.json", {} as CompilerOptions, undefined, host as ParseConfigHost, undefined);
  assert.equal((configErrors ?? []).length, 0);

  const options = {
    Config: parsed,
    Host: host,
  } satisfies ProgramOptions;
  const extended = attachExtensionHost(options, {
    extensions: [createExampleSourceSemanticsExtension()],
  });
  const program = NewProgram(options);
  const index = Program_GetSourceFile(program, "/src/index.ts");
  assert.ok(index !== undefined);
  assert.equal(SourceFile_FileName(index), "/src/index.ts");
  return { extended, program, index };
}

function assertCleanProgram(program: GoPtr<Program>, sourceFile: GoPtr<SourceFile>): void {
  assert.equal(Program_GetProgramDiagnostics(program).length, 0);
  assert.equal(Program_GetSyntacticDiagnostics(program, Background(), sourceFile).length, 0);
  assert.equal(Program_GetSemanticDiagnostics(program, Background(), sourceFile).length, 0);
}

function getNamedImportSpecifier(sourceFile: GoPtr<SourceFile>, localName: string): GoPtr<Node> {
  for (const statement of Node_Statements(sourceFile) ?? []) {
    if (statement?.Kind !== KindImportDeclaration) {
      continue;
    }
    const namedBindings = AsImportClause(Node_ImportClause(statement))?.NamedBindings;
    if (namedBindings?.Kind !== KindNamedImports) {
      continue;
    }
    for (const importSpecifier of Node_Elements(namedBindings) ?? []) {
      if (Node_Text(Node_Name(importSpecifier)) === localName) {
        return importSpecifier;
      }
    }
  }
  assert.fail(`Missing named import '${localName}'.`);
}

function getNamespaceImport(sourceFile: GoPtr<SourceFile>, moduleSpecifierText: string): GoPtr<Node> {
  for (const statement of Node_Statements(sourceFile) ?? []) {
    if (statement?.Kind !== KindImportDeclaration) {
      continue;
    }
    const moduleSpecifier = Node_ModuleSpecifier(statement);
    if (moduleSpecifier === undefined || Node_Text(moduleSpecifier) !== moduleSpecifierText) {
      continue;
    }
    const namedBindings = AsImportClause(Node_ImportClause(statement))?.NamedBindings;
    if (namedBindings?.Kind === KindNamespaceImport) {
      assert.ok(AsNamespaceImport(namedBindings)?.name !== undefined);
      return namedBindings;
    }
  }
  assert.fail(`Missing namespace import from '${moduleSpecifierText}'.`);
}

function getTopLevelDeclaration(sourceFile: GoPtr<SourceFile>, kind: number, name: string): GoPtr<Node> {
  for (const statement of Node_Statements(sourceFile) ?? []) {
    if (statement?.Kind === kind && Node_Text(Node_Name(statement)) === name) {
      return statement;
    }
  }
  assert.fail(`Missing top-level declaration '${name}'.`);
}

function getVariableDeclaration(sourceFile: GoPtr<SourceFile>, name: string): GoPtr<Node> {
  const declaration = findNode(sourceFile, (node) => node?.Kind === KindVariableDeclaration && Node_Text(Node_Name(node)) === name);
  assert.ok(declaration !== undefined, `Missing variable declaration '${name}'.`);
  return declaration;
}

function getTypeAliasType(sourceFile: GoPtr<SourceFile>, name: string): GoPtr<Node> {
  return Node_Type(getTopLevelDeclaration(sourceFile, KindTypeAliasDeclaration, name));
}

function getNamedExportSpecifier(sourceFile: GoPtr<SourceFile>, exportedName: string): GoPtr<Node> {
  for (const statement of Node_Statements(sourceFile) ?? []) {
    if (statement?.Kind !== KindExportDeclaration) {
      continue;
    }
    const exportClause = AsExportDeclaration(statement)!.ExportClause;
    if (exportClause?.Kind !== KindNamedExports) {
      continue;
    }
    for (const exportSpecifier of Node_Elements(exportClause) ?? []) {
      if (Node_Text(Node_Name(exportSpecifier)) === exportedName) {
        return exportSpecifier;
      }
    }
  }
  assert.fail(`Missing named export '${exportedName}'.`);
}

function getCallExpression(sourceFile: GoPtr<SourceFile>, calleeText: string, occurrence: number): GoPtr<Node> {
  let seen = 0;
  const found = findNode(sourceFile, (node) => {
    if (node?.Kind !== KindCallExpression) {
      return false;
    }
    const callee = Node_Expression(node);
    if (Node_Text(Node_Name(callee) ?? callee) !== calleeText) {
      return false;
    }
    if (seen === occurrence) {
      return true;
    }
    seen += 1;
    return false;
  });
  assert.ok(found !== undefined, `Missing call '${calleeText}' occurrence ${occurrence}.`);
  return found;
}

function getFirstCallArgument(callExpression: GoPtr<Node>): GoPtr<Node> {
  const argument = (Node_Arguments(callExpression) ?? [])[0];
  assert.ok(argument !== undefined);
  return argument;
}

function findNode(root: GoPtr<Node>, predicate: (node: GoPtr<Node>) => boolean): GoPtr<Node> {
  if (root === undefined) {
    return undefined;
  }
  if (predicate(root)) {
    return root;
  }
  let found: GoPtr<Node>;
  Node_ForEachChild(root, (child) => {
    found = findNode(child, predicate);
    return (found !== undefined) as bool;
  });
  return found;
}

function findNodes(root: GoPtr<Node>, predicate: (node: GoPtr<Node>) => boolean): readonly Node[] {
  if (root === undefined) {
    return [];
  }
  const found = predicate(root) ? [root] : [];
  Node_ForEachChild(root, (child) => {
    found.push(...findNodes(child, predicate));
    return false as bool;
  });
  return found;
}
