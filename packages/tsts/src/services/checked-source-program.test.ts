import { elementAccess, propertyAccess } from "./type-checker-test-support.js";
import { requireApplicableCallInfo } from "./type-checker-test-support.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { GoPtr } from "../go/compat.js";
import type { Node } from "../internal/ast/ast.js";
import {
  createCompilerSessionFromFiles,
  defineExtensionFactKey,
  type CompilerExtension,
} from "../index.js";
import { createSourceProgramQueries } from "../extensions/source-program.js";
import {
  findNodes,
  sourceProviderExtension,
  testCoreDeclarations,
  testNoLibCompilerOptions,
  testProviderModel,
} from "../extensions/source-provider-test-support.js";
import type { ResolvedSourcePropertyAccessInfo } from "./type-checker.js";

// The member arm of a property access's result. Nothing stays nothing; the other arm is not expected in this file.
function memberAccess(info: ResolvedSourcePropertyAccessInfo | undefined): Extract<ResolvedSourcePropertyAccessInfo, { readonly kind: "member" }> | undefined {
  if (info === undefined || info.kind === "member") return info;
  throw new Error("A member access was expected.");
}

test("original compiler program order remains frozen independently of included source traversal", () => {
  const checked = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts", "/src/extra.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/dependency.ts": "export const value = 1;",
      "/src/index.ts": "import { value } from './dependency.js'; export const result = value;",
      "/src/extra.ts": "export const extra = 2;",
    },
    compilerOptions: testNoLibCompilerOptions,
  }).checkSource();
  assert.equal(checked.diagnostics.length, 0, "the actual dependency program checks");
  assert.equal(checked.extensionDiagnostics.length, 0, "the original file-order fixture is valid");
  assert.deepEqual(checked.programSourceFiles.map(file => checked.ast.getFileName(file)),
    ["/src/core.d.ts", "/src/dependency.ts", "/src/index.ts", "/src/extra.ts"],
    "the dependency precedes its importer in the actual original compiler order");
  assert.equal(Object.isFrozen(checked.programSourceFiles), true, "the one original vector cannot be reordered");
  const index = checked.getSourceFile("/src/index.ts");
  assert.equal(index !== undefined, true, "the original included file is retained");
  const filtered = createSourceProgramQueries(checked.program, { includeSourceFile: file => file === index });
  assert.equal(filtered.getSourceFiles().length === 1 && filtered.getSourceFiles()[0] === index, true,
    "the existing inclusion policy controls only public traversal");
  assert.equal(filtered.programSourceFiles.length === checked.programSourceFiles.length
    && filtered.programSourceFiles.every((file, position) => file === checked.programSourceFiles[position]), true,
    "filtering retains every exact original identity and its original order");
  assert.equal(filtered.containsSourceFile(checked.programSourceFiles[0]), true,
    "the original excluded library is still owned by this checked program");
});

test("checked raw program membership retains excluded canonical native owners and refuses foreign identities", () => {
  const specifier = "@test/raw-program-owner.js";
  const model = testProviderModel(specifier, "Test.RawProgramOwner", [{ id: "Native", name: "Native", kind: "class",
    members: [{ id: "Native::field", name: "field", kind: "property", type: { kind: "number" } },
      { id: "Native::read", name: "read", kind: "method", signatures: [{ id: "Native::read(number)",
        parameters: [{ name: "value", type: { kind: "number" } }], returnType: { kind: "number" } }] }] }]);
  const create = () => createCompilerSessionFromFiles({ currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts"],
    files: { "/src/core.d.ts": testCoreDeclarations,
      "/src/index.ts": `import type { Native } from "${specifier}"; export declare const value: Native;` },
    compilerOptions: testNoLibCompilerOptions,
    extensionHostOptions: { extensions: [sourceProviderExtension(new Map([[specifier, model]]))] },
  }).checkSource();
  const checked = create();
  assert.equal(checked.diagnostics.length, 0, "the actual native provider program checks");
  assert.equal(checked.extensionDiagnostics.length, 0, "the provider model is admitted");
  const index = checked.getSourceFile("/src/index.ts")!;
  const core = checked.getSourceFile("/src/core.d.ts")!;
  const queries = checked.getSourceFileQueries(index);
  const variable = findNodes(index, checked.ast.children, checked.ast.is.IsVariableDeclaration)[0];
  const type = queries.checker.getTypeFromTypeNode(checked.ast.typeNode(variable))?.type;
  const symbol = queries.checker.getTypeSymbol(type);
  const declaration = queries.checker.getPrimarySymbolDeclaration(symbol);
  const nativeFile = checked.ast.getSourceFile(declaration);
  assert.equal(nativeFile !== undefined, true, "the real checked native type retains its canonical owner file");
  assert.equal(checked.sourceFiles.includes(nativeFile), false, "the canonical owner is excluded from public source traversal");
  assert.equal(checked.getSourceFile(checked.ast.getFileName(nativeFile)) === undefined, true,
    "filtered source lookup does not expose the canonical native owner");
  const nativeQueries = checked.getSourceFileQueries(nativeFile);
  assert.equal(nativeQueries.sourceFile === nativeFile, true, "semantic queries use the actual checked native owner file");
  assert.equal(checked.getSourceFileQueries(nativeFile) === nativeQueries, true, "the exact native semantic context is cached");
  assert.equal(nativeQueries.checker.getSymbolAtLocation(checked.ast.name(declaration)) === symbol, true,
    "the native owner context retains the original bound declaration symbol");
  const method = findNodes(declaration, checked.ast.children, checked.ast.is.IsMethodDeclaration)[0];
  assert.ok(method);
  const signature = nativeQueries.checker.getSignatureFromDeclaration(method);
  assert.ok(signature);
  assert.equal(nativeQueries.checker.getSignatureDeclaration(signature) === method, true, "the raw signature retains its native declaration");
  const parameters = nativeQueries.checker.getSignatureParameters(signature);
  assert.equal(parameters.length, 1, "the native signature retains its complete checked parameter vector");
  assert.equal(nativeQueries.checker.getPrimarySymbolDeclaration(parameters[0]) === checked.ast.parameters(method)[0], true,
    "native parameter symbols retain the original declaration Nodes");
  assert.equal(checked.getSourceFiles().includes(nativeFile), false, "semantic access never broadens public source traversal");
  assert.equal(checked.getSourceFile(checked.ast.getFileName(nativeFile)) === undefined, true,
    "semantic access never broadens filtered source lookup");
  for (const [label, file] of [["source", index], ["library", core], ["excluded native owner", nativeFile]] as const) {
    assert.equal(checked.containsSourceFile(file), true, `${label} retains actual raw program identity`);
    assert.equal(checked.containsSourceFile(file), true, `${label} membership is a stable identity read`);
  }
  assert.equal(queries.checker.getSymbolAtLocation(checked.ast.name(declaration)) === symbol, true,
    "the actual included consumer checker resolves the native declaration without a guessed context");
  const foreign = create();
  const foreignIndex = foreign.getSourceFile("/src/index.ts")!;
  const foreignChecker = foreign.getSourceFileQueries(foreignIndex).checker;
  const foreignVariable = findNodes(foreignIndex, foreign.ast.children, foreign.ast.is.IsVariableDeclaration)[0];
  const foreignType = foreignChecker.getTypeFromTypeNode(foreign.ast.typeNode(foreignVariable))?.type;
  const foreignFile = foreign.ast.getSourceFile(foreignChecker.getPrimarySymbolDeclaration(foreignChecker.getTypeSymbol(foreignType)));
  assert.equal(foreignFile !== undefined, true, "a second checked program has an actual same-spelled owner file");
  assert.equal(foreign.ast.getFileName(foreignFile), checked.ast.getFileName(nativeFile), "the canonical owner URI is deliberately identical across programs");
  assert.equal(foreign.containsSourceFile(foreignFile), true, "the other program owns its own exact file");
  assert.equal(checked.containsSourceFile(foreignFile), false, "matching file names never admit another program's AST");
  assert.equal(checked.containsSourceFile(foreignIndex), false, "foreign ordinary source identities are also refused");
  assert.equal(checked.containsSourceFile(undefined), false, "absence is not program membership");
  for (const [label, file] of [["native owner", foreignFile], ["ordinary source", foreignIndex], ["absent source", undefined]] as const) {
    assert.throws(() => checked.getSourceFileQueries(file), /exact source file/u,
      `${label}: semantic contexts reject foreign or absent identities even after the local cache is populated`);
  }
});

test("checked source program exposes one exact AST and direct checker decision surface", () => {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/index.ts": [
        "interface Box { value: number; [key: string]: number; }",
        "declare function identity<T>(value: T): T;",
        "declare const box: Box;",
        "declare const maybeBox: Box | undefined;",
        "const callResult = identity<number>(box.value);",
        "const explicitElementResult = box['value'];",
        "const indexSignatureResult = box['other'];",
        "const optionalResult = maybeBox?.value;",
        "for (const item of [callResult]) { identity(item); }",
      ].join("\n"),
    },
    compilerOptions: testNoLibCompilerOptions,
  });

  const checked = session.checkSource();
  assert.equal(checked.diagnostics.length, 0);
  assert.equal(checked.extensionDiagnostics.length, 0);
  assert.equal(Object.isFrozen(checked), true);
  assert.equal(Object.isFrozen(checked.sourceFiles), true);
  assert.equal(Object.isFrozen(checked.sourceFacts), true);
  assert.ok(checked.program === session.program);
  assert.ok(session.checkSource() === checked, "Checked source program must be retained exactly per session.");

  const sourceFile = checked.getSourceFile("/src/index.ts");
  assert.ok(sourceFile !== undefined);
  const source = checked.getSourceFileQueries(sourceFile);
  assert.ok(source.ast === checked.ast);
  assert.ok(checked.getSourceFileQueries(sourceFile) === source);
  assert.equal(Object.isFrozen(source.checker), true);
  assert.equal(Object.isFrozen(source.typeShape), true);
  const calls = findNodes(sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  const properties = findNodes(sourceFile, source.ast.children, source.ast.is.IsPropertyAccessExpression);
  const elements = findNodes(sourceFile, source.ast.children, source.ast.is.IsElementAccessExpression);
  const iterations = findNodes(sourceFile, source.ast.children, source.ast.is.IsForOfStatement);
  assert.equal(calls.length, 2);
  assert.equal(properties.length, 2);
  assert.equal(elements.length, 2);
  assert.equal(iterations.length, 1);

  const explicitCall = calls.find((call) => source.ast.typeArguments(call).length === 1);
  assert.ok(explicitCall !== undefined);
  const call = requireApplicableCallInfo(source.checker.getResolvedCallInfo(explicitCall));
  assert.equal(call?.kind, "applicable");
  assert.ok(call?.call === explicitCall, "Resolved call evidence must retain the exact call node.");
  assert.equal(call?.selection.application.signatureTypeArguments?.length, 1);
  assert.equal(call?.selection.application.signatureTypeArguments?.[0]?.typeParameter.symbol?.Name, "T");
  assert.ok(
    call?.selection.application.signatureTypeArguments?.[0]?.explicitTypeNode
      === source.ast.typeArguments(explicitCall)[0],
    "Explicit method type-argument evidence must retain the exact authored type node.",
  );
  assert.equal(call?.selection.argumentValues.length, 1);
  assert.equal(call?.selection.arguments.values.length, 1);
  assert.equal(call?.selection.parameters.length, 1);
  assert.ok(
    requireApplicableCallInfo(source.checker.getResolvedCallInfo(explicitCall)) === call,
    "Repeated direct call queries must retain the exact resolved call result.",
  );

  const propertyInfos = properties.map((property) => ({
    property,
    info: memberAccess(propertyAccess(source.checker, property)),
  }));
  const ordinaryProperty = propertyInfos.find(({ info }) => info?.optionalChain === false);
  const optionalProperty = propertyInfos.find(({ info }) => info?.optionalChain === true);
  assert.ok(ordinaryProperty !== undefined);
  assert.ok(optionalProperty !== undefined);
  const ordinaryPropertyInfo = ordinaryProperty.info;
  const optionalPropertyInfo = optionalProperty.info;
  assert.equal(ordinaryPropertyInfo?.accessMode, "read");
  assert.equal(ordinaryPropertyInfo?.optionalChain, false);
  assert.equal(ordinaryPropertyInfo?.selectedDeclaration !== undefined, true);
  assert.equal(optionalPropertyInfo?.optionalChain, true);
  assert.ok(
    optionalPropertyInfo?.selectedDeclaration === ordinaryPropertyInfo?.selectedDeclaration,
    "Optional and ordinary access must select the same declared property.",
  );

  const explicitElementInfo = elementAccess(source.checker, elements[0]);
  assert.equal(explicitElementInfo?.accessMode, "read");
  assert.equal(explicitElementInfo?.selectedSymbol !== undefined, true);
  assert.equal(explicitElementInfo?.selectedDeclaration !== undefined, true);
  assert.equal(source.checker.typeToString(explicitElementInfo?.sourceReadType), "number");

  const indexSignatureInfo = elementAccess(source.checker, elements[1]);
  assert.equal(indexSignatureInfo?.accessMode, "read");
  assert.equal(indexSignatureInfo?.selectedSymbol === undefined, true);
  assert.equal(indexSignatureInfo?.selectedDeclaration !== undefined, true);
  assert.equal(source.checker.typeToString(indexSignatureInfo?.sourceReadType), "number");

  const iteration = source.checker.acquireResolvedIteration(iterations[0], () => null);
  assert.equal(iteration.kind, "complete");
  assert.equal(iteration.value.iterationKind, "for-of");
  assert.equal(source.checker.typeToString(iteration.value.sourceElementType), "number");
});

test("checked source program resolves authored module literals on demand", () => {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts", "/src/worker.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/index.ts": [
        "declare function startWorker(path: string): void;",
        "startWorker('./worker.js');",
        "startWorker('./missing.js');",
      ].join("\n"),
      "/src/worker.ts": "export const workerValue = 1;",
    },
    compilerOptions: testNoLibCompilerOptions,
  });

  const checked = session.checkSource();
  assert.equal(checked.diagnostics.length, 0);
  const index = checked.getSourceFile("/src/index.ts");
  const worker = checked.getSourceFile("/src/worker.ts");
  assert.ok(index !== undefined);
  assert.ok(worker !== undefined);
  const literals = findNodes(index, checked.ast.children, checked.ast.is.IsStringLiteral);
  const workerSpecifier = literals.find((literal) => checked.ast.text(literal) === "./worker.js");
  const missingSpecifier = literals.find((literal) => checked.ast.text(literal) === "./missing.js");
  assert.ok(workerSpecifier !== undefined);
  assert.ok(missingSpecifier !== undefined);

  const resolved = checked.resolveModuleSourceFile(workerSpecifier);
  assert.ok(resolved === worker);
  assert.ok(
    checked.resolveModuleSourceFile(workerSpecifier) === resolved,
    "Repeated authored module resolution must retain exact source-file identity.",
  );
  assert.equal(checked.resolveModuleSourceFile(missingSpecifier), undefined);
});

test("compiler sessions normalize nil Go diagnostic slices at the public boundary", () => {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: [
      "/src/core.d.ts",
      "/src/api.ts",
      "/src/direct.ts",
      "/src/namespace.ts",
    ],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/api.ts":
        "export const transform = (value: number): number => value + 1;",
      "/src/direct.ts": [
        'import { transform as apply } from "./api.js";',
        "export const direct = apply(1);",
      ].join("\n"),
      "/src/namespace.ts": [
        'import * as api from "./api.js";',
        "export const namespaced = api.transform(2);",
      ].join("\n"),
    },
    compilerOptions: testNoLibCompilerOptions,
  });

  assert.deepEqual(session.getDiagnostics("global"), []);
  assert.deepEqual(session.getDiagnostics("all"), []);
  assert.deepEqual(session.ensureChecked(), []);
  assert.deepEqual(session.checkSource().diagnostics, []);
});

test("checked source facts are immutable consumer capabilities over exact source subjects", () => {
  const extensionId = "test.checked-source-facts";
  const factKey = defineExtensionFactKey<string>({
    extensionId,
    name: "call",
    snapshot: (value) => value,
  });
  let selectedCall: GoPtr<Node>;
  const extension: CompilerExtension = {
    identity: {
      id: extensionId,
      version: "1.0.0",
    },
    analyzeSource(context): void {
      const sourceFile = context.source.getSourceFile("/src/index.ts");
      const source = context.source.getSourceFileQueries(sourceFile);
      selectedCall = findNodes(sourceFile, source.ast.children, source.ast.is.IsCallExpression)[0];
      assert.ok(selectedCall !== undefined);
      assert.equal(requireApplicableCallInfo(source.checker.getResolvedCallInfo(selectedCall))?.kind, "applicable");
      assert.equal(context.facts.set(selectedCall, factKey, "identity(1)"), "inserted");
    },
  };
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/index.ts": [
        "declare function identity(value: number): number;",
        "export const value = identity(1);",
      ].join("\n"),
    },
    compilerOptions: testNoLibCompilerOptions,
    extensionHostOptions: { extensions: [extension] },
  });

  const checked = session.checkSource();
  assert.equal(checked.diagnostics.length, 0);
  assert.equal(checked.extensionDiagnostics.length, 0);
  assert.equal(checked.sourceFacts?.getFact(selectedCall, factKey), "identity(1)");
  assert.deepEqual(checked.sourceFacts?.getFacts(selectedCall).map((entry) => entry.key.id), [factKey.id]);
});

test("checked query capabilities preserve checker ownership independently for every source file", () => {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/left.ts", "/src/right.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/left.ts": 'export const value = "left";',
      "/src/right.ts": "export const value = 1;",
    },
    compilerOptions: testNoLibCompilerOptions,
  });

  const checked = session.checkSource();
  assert.equal(checked.diagnostics.length, 0);
  const leftFile = checked.getSourceFile("/src/left.ts");
  const rightFile = checked.getSourceFile("/src/right.ts");
  assert.ok(leftFile !== undefined);
  assert.ok(rightFile !== undefined);
  const leftDeclaration = findNodes(
    leftFile,
    checked.ast.children,
    checked.ast.is.IsVariableDeclaration,
  )[0];
  const rightDeclaration = findNodes(
    rightFile,
    checked.ast.children,
    checked.ast.is.IsVariableDeclaration,
  )[0];
  const leftName = checked.ast.name(leftDeclaration);
  const rightName = checked.ast.name(rightDeclaration);
  const leftQueries = checked.getSourceFileQueries(leftFile);
  const rightQueries = checked.getSourceFileQueries(rightFile);
  const leftSymbol = leftQueries.checker.getSymbolAtLocation(leftName);
  const rightSymbol = rightQueries.checker.getSymbolAtLocation(rightName);

  assert.notEqual(leftQueries.checker, rightQueries.checker);
  assert.notEqual(leftQueries.typeShape, rightQueries.typeShape);
  assert.ok(leftQueries.checker.getSymbolSourceFile(leftSymbol) === leftFile);
  assert.ok(rightQueries.checker.getSymbolSourceFile(rightSymbol) === rightFile);
  assert.equal(leftQueries.checker.typeToString(leftQueries.checker.getTypeAtLocation(leftName)?.type), '"left"');
  assert.equal(rightQueries.checker.typeToString(rightQueries.checker.getTypeAtLocation(rightName)?.type), "1");
});
