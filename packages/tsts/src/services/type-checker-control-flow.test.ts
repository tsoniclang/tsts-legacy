import assert from "node:assert/strict";
import { test } from "node:test";
import { Background } from "../go/context.js";
import { Diagnostic_Code } from "../internal/ast/diagnostic.js";
import { Program_GetSemanticDiagnostics } from "../internal/compiler/program.js";
import {
  KindAwaitExpression,
  KindComputedPropertyName,
  KindForOfStatement,
  KindFunctionDeclaration,
  KindInterfaceDeclaration,
  KindMethodDeclaration,
  KindVariableDeclaration,
  KindYieldExpression,
} from "../internal/ast/generated/kinds.js";
import { AsAwaitExpression, AsForInOrOfStatement, AsYieldExpression } from "../internal/ast/generated/casts.js";
import { Node_Expression } from "../internal/ast/ast.js";
import { Type_Target, TypeFlagsBoolean, TypeFlagsNumberLike, TypeFlagsString } from "../internal/checker/types.js";
import { createAstReader } from "./ast-reader.js";
import { createTypeCheckerQueries } from "./type-checker.js";
import type { NativeCheckerResult } from "../internal/checker/resource-admission.js";
import {
  assertCleanSemanticDiagnostics,
  createProgram,
  findNodesByKind,
} from "./type-checker-test-support.js";

const disposalGlobals = `
  interface SymbolConstructor {
    readonly dispose: unique symbol;
    readonly asyncDispose: unique symbol;
  }
  interface Disposable {
    [Symbol.dispose](): void;
  }
  interface AsyncDisposable {
    [Symbol.asyncDispose](): PromiseLike<void>;
  }
`;

function completed<Value>(result: NativeCheckerResult<Value, object>): Value {
  assert.equal(result.kind, "complete");
  return result.value;
}

test("await selections belong to the original completed occurrence, not its result type", () => {
  const { program, index } = createProgram(`
    interface Send { then(accept: (item: number) => void): void; }
    async function read(first: Promise<number>, second: Promise<number>, scalar: number, structural: Send, opaque: unknown) {
      await first; await second; await scalar; await structural; await opaque;
    }
  `, { noLib: false });
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const [first, second, scalar, structural, opaque] = findNodesByKind(index, KindAwaitExpression);
  assert.ok(first && second && scalar && structural && opaque);
  assert.equal(queries.acquireResolvedAwait(first, () => null).kind, "unavailable");
  assertCleanSemanticDiagnostics(program, index);
  const expression = Node_Expression(first);
  const data = AsAwaitExpression(first)!;
  const descriptor = Object.getOwnPropertyDescriptor(data, "Expression")!;
  Object.defineProperty(data, "Expression", { configurable: true, get(): never { throw new Error("Reopened checked await operand"); } });
  let native;
  try { native = completed(queries.acquireResolvedAwait(first, () => null)); }
  finally { Object.defineProperty(data, "Expression", descriptor); }
  const other = completed(queries.acquireResolvedAwait(second, () => null));
  const immediate = completed(queries.acquireResolvedAwait(scalar, () => null));
  assert.ok(native.kind === "native-promise" && other.kind === "native-promise" && immediate.kind === "immediate");
  assert.equal(native.occurrence === first && native.expression === expression, true);
  assert.equal(other.occurrence === second && other.expression === Node_Expression(second) && other.expression !== native.expression, true);
  assert.equal(native.target === Type_Target(native.operandType) && native.target === other.target && native.parameter === other.parameter, true);
  assert.equal(native.parameter !== native.argument && native.argument === native.completion && other.completion === native.completion, true);
  assert.equal(immediate.expression === Node_Expression(scalar) && immediate.operandType === native.completion, true);
  const protocol = completed(queries.acquireResolvedAwait(structural, () => null));
  assert.ok(protocol.kind === "thenable");
  assert.equal(protocol.occurrence === structural && protocol.expression === Node_Expression(structural), true);
  assert.equal(protocol.argument === native.argument && protocol.completion === native.completion, true);
  assert.equal(protocol.method.declaration !== undefined && protocol.member.Declarations?.includes(protocol.method.declaration) === true, true);
  assert.equal(protocol.callback.declaration !== undefined && protocol.callback !== protocol.method, true);
  assert.equal(queries.acquireResolvedAwait(opaque, () => null).kind, "unavailable");
  assert.equal(queries.acquireResolvedAwait({ ...first }, () => null).kind, "unavailable");
  assert.equal(queries.acquireResolvedAwait(native.expression, () => null).kind, "unavailable");
  const stop = { reason: "await admission" };
  const unopened = { ...first, get Kind(): never { throw new Error("Unadmitted await kind"); } };
  const refused = queries.acquireResolvedAwait(unopened, () => stop);
  assert.equal(refused.kind === "refused" && refused.stop === stop, true);
  for (const occurrence of [first, scalar, structural]) {
    const required = { work: 0, retained: 0 };
    completed(queries.acquireResolvedAwait(occurrence, (axis, units) => { required[axis] += units; return null; }));
    assert.ok(required.work > 0 && required.retained > 0);
    for (const limited of ["work", "retained"] as const) {
      for (let limit = 0; limit < required[limited]; limit++) {
        let used = 0;
        const cut = queries.acquireResolvedAwait(occurrence, (axis, units) => {
          if (axis === limited) used += units;
          return used > limit ? stop : null;
        });
        assert.equal(cut.kind === "refused" && cut.stop === stop, true);
      }
    }
  }
});

test("one warm promised type cannot lend an unrelated then method or suppress the original await diagnostic", () => {
  const { program, index } = createProgram(`
    interface Left { then(ready: (item: string) => void): void; }
    interface Right { then(ready: (item: string) => void): void; }
    interface Many { then(ready: (item: string) => void): void; then(ready: (other: string) => void, extra?: boolean): void; }
    interface Bad { then(ready: number): void; }
    async function read(left: Left, right: Right, many: Many, bad: Bad) { await left; await right; await many; await bad; }
  `, { noLib: false });
  const original = Program_GetSemanticDiagnostics(program, Background(), index);
  assert.deepEqual(original.map(Diagnostic_Code), [1320]);
  const [left, right, many, bad] = findNodesByKind(index, KindAwaitExpression);
  assert.ok(left && right && many && bad);
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const first = completed(queries.acquireResolvedAwait(left, () => null));
  const second = completed(queries.acquireResolvedAwait(right, () => null));
  assert.ok(first.kind === "thenable" && second.kind === "thenable");
  assert.equal(first.argument === second.argument && first.completion === second.completion, true);
  assert.equal(first.member !== second.member && first.method !== second.method && first.callback !== second.callback, true);
  assert.equal(queries.acquireResolvedAwait(many, () => null).kind, "unavailable");
  assert.equal(queries.acquireResolvedAwait(bad, () => null).kind, "unavailable");
  assert.equal(Program_GetSemanticDiagnostics(program, Background(), index)[0] === original[0], true);
});

test("paid synchronous iteration retains the exact acquire, next, result arms and close", () => {
  const { program, index } = createProgram(`
    interface Item { done?: false; value: number }
    interface Completed { done: true; value: string }
    interface Next { next(): Item | Completed }
    interface Closed extends Next { return(): Completed }
    interface MayClose extends Next { return?(): Completed }
    interface Ambiguous extends Next {
      return(value?: string): Completed;
      return(value?: number): Completed;
    }
    interface Stream<Cursor> { [Symbol.iterator](): Cursor }
    declare const absent: Stream<Next>;
    declare const required: Stream<Closed>;
    declare const optional: Stream<MayClose>;
    declare const ambiguous: Stream<Ambiguous>;
    declare const peer: Stream<Next>;
    for (const value of absent) { value; }
    for (const value of required) { value; }
    for (const value of optional) { value; }
    for (const value of ambiguous) { value; }
    for (const value of peer) { value; }
  `, { noLib: false });
  const statements = findNodesByKind(index, KindForOfStatement);
  assert.equal(statements.length, 5);
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  assert.equal("getResolvedIterationInfo" in queries, false, "iteration has no unmetered entry point");
  const first = statements[0]!;
  assert.equal(queries.acquireResolvedIteration(first, () => null).kind, "unavailable",
    "a parsed loop is not a completed checked RHS");
  assertCleanSemanticDiagnostics(program, index);

  const cases = ["none", "required", "optional", "unavailable", "none"] as const;
  const complete = cases.map((expected, ordinal) => {
    const statement = statements[ordinal]!;
    const result = queries.acquireResolvedIteration(statement, () => null);
    assert.equal(result.kind, "complete", expected);
    const selection = result.value;
    assert.equal(selection.iterationKind, "for-of", expected);
    assert.equal(selection.subject.node === statement, true, expected);
    assert.equal(selection.subject.expression === Node_Expression(statement), true, expected);
    assert.equal(selection.mechanism.kind, "synchronous-iterator-protocol", expected);
    const execution = selection.mechanism.execution;
    if (expected === "unavailable") {
      assert.equal(execution.kind, "unavailable");
      assert.equal(execution.role, "close");
      return selection;
    }
    assert.equal(execution.kind, "selected", expected);
    assert.equal(execution.close.kind, expected);
    assert.equal(execution.acquire.receiverType === selection.sourceIterableType, true, expected);
    assert.equal(execution.next.receiverType === execution.acquire.resultType, true, expected);
    for (const call of [execution.acquire, execution.next]) {
      assert.equal(queries.getSignatureDeclaration(call.signature) === call.declaration, true, expected);
      assert.equal(queries.getInvocationReturnTypeOfSignature(call.signature) === call.resultType, true, expected);
      assert.equal(queries.getSymbolDeclarations(call.symbol).includes(call.memberDeclaration), true, expected);
    }
    if (execution.close.kind !== "none") {
      const close = execution.close.call;
      assert.equal(close.receiverType === execution.acquire.resultType, true, expected);
      assert.equal(queries.getPropertyOfType(close.receiverType, "return") === close.symbol, true, expected);
      assert.equal(queries.getSignatureDeclaration(close.signature) === close.declaration, true, expected);
    }
    assert.equal(execution.resultArms.length, 2, expected);
    const item = execution.resultArms.find(arm => arm.value !== null);
    const completed = execution.resultArms.find(arm => arm.mayComplete);
    assert.ok(item !== undefined && item.value !== null && completed !== undefined, expected);
    assert.equal(item.mayComplete, false, expected);
    assert.equal(completed.value === null, true, "the terminal value is not the loop element");
    assert.equal(item.done.kind, "read", expected);
    assert.equal(completed.done.kind, "read", expected);
    assert.equal(item.done.optional, true, expected);
    assert.equal(completed.done.optional, false, expected);
    assert.equal(item.done.member.symbol === queries.getPropertyOfType(item.type, "done"), true, expected);
    assert.equal(completed.done.member.symbol === queries.getPropertyOfType(completed.type, "done"), true, expected);
    assert.equal(item.value.symbol === queries.getPropertyOfType(item.type, "value"), true, expected);
    assert.equal(item.value.type === selection.sourceElementType, true, expected);
    const borrower = createTypeCheckerQueries(program, { sourceFile: index });
    const repeated = borrower.acquireResolvedIteration(statement, cost => {
      assert.equal(cost, "work", "borrowing the completed checker receipt must not allocate");
      return null;
    });
    assert.equal(repeated.kind === "complete" && repeated.value === selection, true, expected);
    return selection;
  });
  assert.equal(complete[0]?.sourceIterableType === complete[4]?.sourceIterableType, true);
  assert.equal(complete[0]?.subject.node === complete[4]?.subject.node, false);
  assert.equal(complete[0] === complete[4], false);
  assert.equal(queries.acquireResolvedIteration({ ...first }, () => null).kind, "unavailable",
    "an equal same-file node does not own the checked RHS");
});

test("synchronous iteration cuts keep the original stop and never reopen the checked RHS", () => {
  function checkedLoop() {
    const { program, index } = createProgram(`
      declare const values: readonly boolean[];
      for (const value of values) { value; }
    `, { noLib: false });
    assertCleanSemanticDiagnostics(program, index);
    const statement = findNodesByKind(index, KindForOfStatement)[0]!;
    return { program, index, statement, queries: createTypeCheckerQueries(program, { sourceFile: index }) };
  }
  const { program, index, statement, queries } = checkedLoop();
  const expression = Node_Expression(statement);
  const data = AsForInOrOfStatement(statement)!;
  const original = Object.getOwnPropertyDescriptor(data, "Expression")!;
  const stop = { original: true };
  let reads = 0;
  let kindReads = 0;
  let parentReads = 0;
  const originalKind = Object.getOwnPropertyDescriptor(statement, "Kind")!;
  const originalParent = Object.getOwnPropertyDescriptor(statement, "Parent")!;
  const parent = statement.Parent;
  Object.defineProperty(data, "Expression", {
    configurable: true,
    get() {
      reads += 1;
      return expression;
    },
  });
  Object.defineProperty(statement, "Kind", {
    configurable: true,
    get() {
      kindReads += 1;
      return KindForOfStatement;
    },
  });
  Object.defineProperty(statement, "Parent", {
    configurable: true,
    get() {
      parentReads += 1;
      return parent;
    },
  });
  try {
    const first = queries.acquireResolvedIteration(statement, () => stop);
    assert.equal(first.kind === "refused" && first.stop === stop, true);
    assert.deepEqual([kindReads, parentReads], [0, 0]);
    let workLeft = 1;
    const beforeParent = queries.acquireResolvedIteration(statement, (_cost, units) => {
      workLeft -= units;
      return workLeft < 0 ? stop : null;
    });
    assert.equal(beforeParent.kind === "refused" && beforeParent.stop === stop, true);
    assert.deepEqual([kindReads, parentReads], [1, 0]);
    const measured = { work: 0, retained: 0 };
    const complete = queries.acquireResolvedIteration(statement, (cost, units) => {
      measured[cost] += units;
      return null;
    });
    assert.equal(complete.kind, "complete");
    assert.equal(complete.value.iterationKind, "for-of");
    assert.equal(complete.value.subject.expression === expression, true);
    assert.equal(complete.value.mechanism.kind, "synchronous-iterator-protocol");
    assert.equal(complete.value.mechanism.execution.kind, "selected");
    assert.equal(complete.value.mechanism.execution.close.kind, "optional", "the declared array iterator's return is optional");
    const { acquire, next, close } = complete.value.mechanism.execution;
    assert.equal(acquire.declaringApplication === acquire.receiverType, true);
    for (const inherited of [next, close.call]) {
      const lexical = inherited.declaringApplication;
      assert.ok(lexical !== null);
      assert.equal(lexical === inherited.receiverType, false);
      assert.ok(inherited.declaration.Parent !== undefined);
      const target = Type_Target(lexical) ?? lexical;
      assert.equal(target.symbol?.Declarations?.includes(inherited.declaration.Parent), true);
    }
    assert.ok(measured.work > 2 && measured.retained > 1);
    const freshView = createTypeCheckerQueries(program, { sourceFile: index });
    let warmWork = 0;
    const warmReceipt = freshView.acquireResolvedIteration(statement, (cost, units) => {
      assert.equal(cost, "work");
      warmWork += units;
      return null;
    });
    assert.equal(warmReceipt.kind === "complete" && warmReceipt.value === complete.value, true);
    assert.ok(warmWork > 1 && warmWork < measured.work);
    for (let limit = 0; limit <= warmWork; limit += 1) {
      let remaining = limit;
      const warm = freshView.acquireResolvedIteration(statement, (cost, units) => {
        assert.equal(cost, "work", "the warm selection does not allocate");
        remaining -= units;
        return remaining < 0 ? stop : null;
      });
      if (limit < warmWork) assert.equal(warm.kind === "refused" && warm.stop === stop, true, String(limit));
      else assert.equal(warm.kind === "complete" && warm.value === complete.value, true);
    }
    const unopened = checkedLoop();
    const retained = unopened.queries.acquireResolvedIteration(unopened.statement, cost => cost === "retained" ? stop : null);
    assert.equal(retained.kind === "refused" && retained.stop === stop, true);
    const afterStop = unopened.queries.acquireResolvedIteration(unopened.statement, () => null);
    assert.equal(afterStop.kind, "complete");
    assert.equal(afterStop.value.subject.node === unopened.statement, true);
    const cold = { work: 0, retained: 0 };
    const unmeasured = checkedLoop();
    const coldResult = unmeasured.queries.acquireResolvedIteration(unmeasured.statement, (cost, units) => {
      cold[cost] += units;
      return null;
    });
    assert.equal(coldResult.kind, "complete");
    for (const cost of ["work", "retained"] as const) {
      const borrower = checkedLoop();
      let remaining = cold[cost] - 1;
      const refused = borrower.queries.acquireResolvedIteration(borrower.statement, (requested, units) => {
        if (cost === requested) remaining -= units;
        return remaining < 0 ? stop : null;
      });
      assert.equal(refused.kind === "refused" && refused.stop === stop, true, cost);
      const independent = checkedLoop();
      const exact = { ...cold };
      const succeeded = independent.queries.acquireResolvedIteration(independent.statement, (requested, units) => {
        exact[requested] -= units;
        return exact[requested] < 0 ? stop : null;
      });
      assert.equal(succeeded.kind, "complete", cost);
      assert.deepEqual(exact, { work: 0, retained: 0 }, "a fresh owner completes at the exact cold bound");
    }
    assert.equal(reads, 0);
  } finally {
    Object.defineProperty(data, "Expression", original);
    Object.defineProperty(statement, "Kind", originalKind);
    Object.defineProperty(statement, "Parent", originalParent);
  }
});

test("generator queries retain exact sync protocol and yield evidence", () => {
  const { program, index } = createProgram(`
    function* values(): Generator<number, string, boolean> {
      const accepted: boolean = yield 1;
      return accepted ? "yes" : "no";
    }
  `, { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const declaration = findNodesByKind(index, KindFunctionDeclaration)[0];
  const yieldExpression = findNodesByKind(index, KindYieldExpression)[0];

  const generator = completed(queries.acquireResolvedGenerator(declaration, () => null));
  assert.equal(generator?.generatorKind, "sync");
  assert.ok(generator?.declaration === declaration);
  assert.equal(generator.signature === queries.getSignatureFromDeclaration(declaration), true);
  assert.equal(generator.resultDeclaration === queries.getPrimarySymbolDeclaration(queries.getTypeSymbol(generator.sourceReturnType)), true);
  assert.equal(
    generator?.iterationTypes.yieldType.flags & TypeFlagsNumberLike,
    generator?.iterationTypes.yieldType.flags,
  );
  assert.equal(generator?.iterationTypes.returnType.flags & TypeFlagsString, TypeFlagsString);
  assert.equal(generator?.iterationTypes.nextType.flags & TypeFlagsBoolean, TypeFlagsBoolean);

  const syntax = AsYieldExpression(yieldExpression);
  assert.ok(syntax !== undefined);
  const operand = syntax.Expression;
  assert.ok(operand !== undefined);
  const original = Object.getOwnPropertyDescriptor(syntax, "Expression");
  assert.ok(original !== undefined);
  Object.defineProperty(syntax, "Expression", { configurable: true, get() {
    throw new Error("Reporting a completed yield must not check its authored operand again.");
  } });
  try {
    const yielded = completed(queries.acquireResolvedYield(yieldExpression, () => null));
    assert.equal(yielded?.yieldKind, "value");
    assert.ok(yielded?.generator === generator);
    assert.equal(yielded?.sourceYieldType.flags & TypeFlagsNumberLike, yielded?.sourceYieldType.flags);
    assert.equal(yielded?.sourceResumeType.flags & TypeFlagsBoolean, TypeFlagsBoolean);
    assert.ok(yielded?.operand?.expression === operand);
    assert.ok(completed(queries.acquireResolvedYield(yieldExpression, () => null)) === yielded);
  } finally {
    Object.defineProperty(syntax, "Expression", original);
  }
});

test("async callable completion borrows the checked handle and its underlying value without inspecting an await site", () => {
  const { program, index } = createProgram(`
    type Handle<Value> = Promise<Value>;
    export async function first(value:boolean):Handle<boolean> { return value; }
    export async function nested(value:string):Promise<Promise<string>> { return value; }
    export function ordinary(value:Promise<boolean>):Promise<boolean> { return value; }
    export async function* stream() { yield true; }
    export async function inferred(value:boolean) { return value; }
    export async function dynamic(value:any):Promise<any> { return value; }
    export async function generic<T>(value:Awaited<T>):Promise<Awaited<T>> { return value; }
  `, { noLib: false });
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const [first, nested, ordinary, stream, inferred, dynamic, generic] = findNodesByKind(index, KindFunctionDeclaration);
  assert.ok(first && nested && ordinary && stream && inferred && dynamic && generic);
  assert.equal(queries.acquireResolvedAsyncFunction(first, () => null).kind, "unavailable");
  assertCleanSemanticDiagnostics(program, index);
  const direct = completed(queries.acquireResolvedAsyncFunction(first, () => null));
  const layered = completed(queries.acquireResolvedAsyncFunction(nested, () => null));
  const solved = completed(queries.acquireResolvedAsyncFunction(inferred, () => null));
  for (const [node, receipt] of [[first, direct], [nested, layered], [inferred, solved]] as const) {
    assert.equal(receipt.declaration === node && receipt.signature === queries.getSignatureFromDeclaration(node), true);
    assert.equal(receipt.handle === queries.getInvocationReturnTypeOfSignature(receipt.signature), true);
    assert.equal(receipt.completion === queries.getAwaitedType(receipt.handle), true);
    assert.equal(receipt.completion !== receipt.handle, true);
  }
  assert.equal(direct.completion === direct.argument && (direct.completion.flags & TypeFlagsBoolean) !== 0, true);
  assert.equal(layered.completion !== layered.argument && (layered.completion.flags & TypeFlagsString) !== 0, true);
  assert.equal(direct.parameter === layered.parameter, true);
  assert.equal(solved.completion === direct.completion && solved.signature !== direct.signature, true);
  assert.ok(queries.getSymbolDeclarations(queries.getTypeSymbol(direct.parameter)).length > 1);
  for (const identity of [dynamic, generic]) {
    const original = completed(queries.acquireResolvedAsyncFunction(identity, () => null));
    assert.equal(original.completion === original.argument && original.handle !== original.completion, true);
  }
  for (const notOriginal of [ordinary, stream, { ...first }])
    assert.equal(queries.acquireResolvedAsyncFunction(notOriginal, () => null).kind, "unavailable");
  const stop = { reason: "first limit" };
  const refused = queries.acquireResolvedAsyncFunction({ ...first, get Kind(): never { throw new Error("unadmitted node"); } }, () => stop);
  assert.equal(refused.kind === "refused" && refused.stop === stop, true);
  const needed = { work: 0, retained: 0 };
  completed(queries.acquireResolvedAsyncFunction(first, (axis, units) => { needed[axis] += units; return null; }));
  for (const axis of ["work", "retained"] as const) {
    assert.ok(needed[axis] > 0);
    for (let cap = 0; cap < needed[axis]; cap++) {
      let used = 0;
      const cut: NativeCheckerResult<typeof direct, typeof stop> = queries.acquireResolvedAsyncFunction(first, (dimension, units) => {
        if (dimension !== axis) return null;
        used += units;
        return used > cap ? stop : null;
      });
      assert.equal(cut.kind === "refused" && cut.stop === stop, true, axis + ":" + cap);
    }
  }
});

test("generator and yield acquisitions borrow only completed original occurrences and keep their first stop", () => {
  const { program, index } = createProgram(`
    function* inferred() { yield; return true; }
    function* values(): Generator<number, string, boolean> { yield 3; return "done"; }
  `, { noLib: false });
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const [inferred, values] = findNodesByKind(index, KindFunctionDeclaration);
  const [bare, valued] = findNodesByKind(index, KindYieldExpression);
  assert.ok(inferred && values && bare && valued);
  assert.equal(queries.acquireResolvedYield(valued, () => null).kind, "unavailable");
  assert.equal(queries.acquireResolvedGenerator(values, () => null).kind, "unavailable");
  assertCleanSemanticDiagnostics(program, index);
  const inferredGenerator = completed(queries.acquireResolvedGenerator(inferred, () => null));
  const bareYield = completed(queries.acquireResolvedYield(bare, () => null));
  assert.equal(bareYield.generator === inferredGenerator && bareYield.operand === undefined, true);
  assert.equal(queries.acquireResolvedYield({ ...valued }, () => null).kind, "unavailable");
  assert.equal(queries.acquireResolvedGenerator({ ...values }, () => null).kind, "unavailable");
  const stop = { reason: "test admission" };
  const unopened = { ...valued, get Kind(): never { throw new Error("Unadmitted yield kind"); } };
  const first = queries.acquireResolvedYield(unopened, () => stop);
  assert.equal(first.kind === "refused" && first.stop === stop, true);
  const required = { work: 0, retained: 0 };
  const offered = completed(queries.acquireResolvedYield(valued, (axis, units) => {
    required[axis] += units;
    return null;
  }));
  assert.equal(offered.yieldExpression === valued && offered.generator.declaration === values, true);
  assert.ok(required.retained > 0 && required.work > 0);
  let warmWork = 0;
  const warm = completed(queries.acquireResolvedYield(valued, (axis, units) => {
    assert.equal(axis, "work");
    warmWork += units;
    return null;
  }));
  assert.equal(warm === offered, true);
  for (let cap = 0; cap < warmWork; cap++) {
    let spent = 0;
    const cut: NativeCheckerResult<typeof offered, typeof stop> = queries.acquireResolvedYield(valued, (axis, units) => {
      assert.equal(axis, "work");
      spent += units;
      return spent > cap ? stop : null;
    });
    assert.equal(cut.kind === "refused" && cut.stop === stop && spent === cap + 1, true);
  }
  const independent = createTypeCheckerQueries(program, { sourceFile: index });
  const retainedCut = independent.acquireResolvedYield(valued, axis => axis === "retained" ? stop : null);
  assert.equal(retainedCut.kind === "refused" && retainedCut.stop === stop, true);
});

test("generator queries retain exact sync and async yield-star mechanisms", () => {
  const { program, index } = createProgram(`
    declare const syncValues: Generator<number, string, boolean>;
    declare const asyncValues: AsyncGenerator<number, string, boolean>;

    function* syncOuter(): Generator<number, string, boolean> {
      return yield* syncValues;
    }

    async function* asyncOuter(): AsyncGenerator<number, string, boolean> {
      return yield* asyncValues;
    }
  `, { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const yields = findNodesByKind(index, KindYieldExpression);
  assert.equal(yields.length, 2);

  const sync = completed(queries.acquireResolvedYield(yields[0], () => null));
  assert.equal(sync?.yieldKind, "delegate");
  assert.equal(sync?.delegation?.kind, "synchronous-iterator-protocol");
  assert.equal(
    sync?.delegation?.iterationTypes.yieldType.flags & TypeFlagsNumberLike,
    sync?.delegation?.iterationTypes.yieldType.flags,
  );
  assert.equal(sync?.delegation?.iterationTypes.returnType.flags & TypeFlagsString, TypeFlagsString);
  assert.equal(sync?.delegation?.iterationTypes.nextType.flags & TypeFlagsBoolean, TypeFlagsBoolean);

  const async = completed(queries.acquireResolvedYield(yields[1], () => null));
  assert.equal(async?.yieldKind, "delegate");
  assert.equal(async?.generator.generatorKind, "async");
  assert.equal(async?.delegation?.kind, "asynchronous-iterator-protocol");
  assert.equal(async?.delegation?.iterationTypes.returnType.flags & TypeFlagsString, TypeFlagsString);
});

test("generator return bindings retain the original role when instantiated numeric arguments are identical", () => {
  const { program, index } = createProgram(`
    type Left = number;
    type Right = number;
    type Aliased = Generator<Left, Right, unknown>;
    interface Reordered<Result, Yield> extends Generator<Yield, Result, unknown> {}
    interface Permuted<Incoming, Result, Yield> extends Generator<Yield, Result, Incoming> {}
    interface Inherited extends Generator<Left, Right, unknown> {}
    interface NonForwarding<Unused> extends Generator<Left, Right, unknown> {}
    function* direct(): Generator<Left, Right, unknown> { yield 1; return 2; }
    function* aliased(): Aliased { yield 1; return 2; }
    function* inherited(): Reordered<Right, Left> { yield 1; return 2; }
    function* allRoles(): Permuted<number,Right,Left> { const sent = yield 1; return sent; }
    function* closedInherited(): Inherited { yield 1; return 2; }
    function* unforwarded(): NonForwarding<Right> { yield 1; return 2; }
    async function* asynchronous(): AsyncGenerator<Left, Right, unknown> { yield 1; return 2; }
    function ordinary(): number { return 2; }
  `, { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const ast = createAstReader();
  const reordered = findNodesByKind(index, KindInterfaceDeclaration).find(node => ast.text(ast.name(node)) === "Reordered");
  assert.ok(reordered !== undefined);
  const [resultFormal, yieldFormal] = ast.typeParameters(reordered);
  assert.ok(resultFormal !== undefined && yieldFormal !== undefined && resultFormal !== yieldFormal);
  const permuted = findNodesByKind(index, KindInterfaceDeclaration).find(node => ast.text(ast.name(node)) === "Permuted");
  assert.ok(permuted !== undefined);
  const [incoming, completion, yielded] = ast.typeParameters(permuted);
  assert.ok(incoming !== undefined && completion !== undefined && yielded !== undefined);
  for (const declaration of findNodesByKind(index, KindFunctionDeclaration)) {
    const name = ast.name(declaration);
    const label = name === undefined ? "anonymous" : ast.text(name);
    const result = queries.acquireResolvedGenerator(declaration, () => null);
    if (label === "ordinary") {
      assert.equal(result.kind, "unavailable", "ordinary return annotations have no generator role");
      continue;
    }
    const generator = completed(result);
    const binding = generator?.returnTypeBinding;
    assert.equal(generator !== undefined && generator.iterationTypes.yieldType === generator.iterationTypes.returnType, true,
      label + ": checked number identity cannot distinguish yield and return");
    assert.equal(binding !== undefined, true, label + ": the original protocol supplies the exact return-role binding");
    if (binding === undefined || generator === undefined) throw new Error(label + ": generator binding is required.");
    const parameterName = ast.name(binding.declaration);
    assert.equal(parameterName !== undefined && ast.text(parameterName) === "TReturn", true,
      label + ": selection retains the actual formal declaration, including reordered inheritance");
    assert.equal(binding.argumentType === generator.iterationTypes.returnType && binding.parameterType !== binding.argumentType, true,
      label + ": formal and instantiated return types remain separate original identities");
    const expectedFormal: typeof binding.resultParameter = label === "inherited" ? resultFormal : label === "allRoles" ? completion :
      label === "closedInherited" || label === "unforwarded" ? undefined : binding.declaration;
    assert.equal(binding.resultParameter === expectedFormal, true, label + ": only the directly forwarded source parameter is a result slot");
    const outgoing = generator.yieldTypeBinding;
    const sent = generator.nextTypeBinding;
    assert.ok(outgoing !== undefined && sent !== undefined);
    assert.equal(outgoing.declaration !== binding.declaration && sent.declaration !== binding.declaration &&
      outgoing.declaration !== sent.declaration, true, label + ": the three protocol declarations are distinct");
    assert.equal(outgoing.argumentType === generator.iterationTypes.yieldType && sent.argumentType === generator.iterationTypes.nextType, true);
    const canonical = label === "direct" || label === "aliased" || label === "asynchronous";
    assert.equal(outgoing.resultParameter === (canonical ? outgoing.declaration : label === "inherited" ? yieldFormal :
      label === "allRoles" ? yielded : undefined), true, label + ": yielded source parameter");
    assert.equal(sent.resultParameter === (canonical ? sent.declaration : label === "allRoles" ? incoming : undefined), true,
      label + ": sent source parameter");
    assert.equal(completed(queries.acquireResolvedGenerator(declaration, () => null)) === generator, true, label + ": the original generator query is cached");
  }
});

test("well-known-symbol queries distinguish exact global symbols from shadows", () => {
  const { program, index } = createProgram(`
    ${disposalGlobals}
    interface SymbolConstructor {
      readonly match: unique symbol;
      readonly replace: unique symbol;
    }
    class Resource {
      [Symbol.dispose](): void {}
    }

    class Matcher {
      [Symbol.match](_value: string): null { return null; }
      [Symbol.replace](_value: string, _replacement: string): string { return ""; }
    }

    declare const localDispose: unique symbol;
    class Other {
      [localDispose](): void {}
    }

    declare const alias: typeof Symbol;
    declare function chooseSymbol(): typeof Symbol;
    class Alias {
      [alias.dispose](): void {}
    }
    class Effectful {
      [chooseSymbol().dispose](): void {}
    }
  `, { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const computedNames = findNodesByKind(index, KindComputedPropertyName).slice(-6);
  assert.equal(computedNames.length, 6);

  const global = queries.getResolvedWellKnownSymbolInfo(computedNames[0]);
  assert.equal(global?.kind, "dispose");
  assert.equal(global?.directGlobalReference, true);
  assert.ok(global?.wellKnownDeclaration !== undefined);
  assert.equal(
    queries.getResolvedWellKnownSymbolInfo(computedNames[1])?.kind,
    "match",
  );
  assert.equal(
    queries.getResolvedWellKnownSymbolInfo(computedNames[2])?.kind,
    "replace",
  );
  assert.equal(queries.getResolvedWellKnownSymbolInfo(computedNames[3]), undefined);
  for (const position of [4, 5]) {
    const sameNominalKey = queries.getResolvedWellKnownSymbolInfo(computedNames[position]);
    assert.equal(sameNominalKey?.kind, "dispose");
    assert.ok(sameNominalKey?.wellKnownSymbol === global?.wellKnownSymbol);
    assert.equal(sameNominalKey?.directGlobalReference, false);
  }
  assert.ok(queries.getResolvedWellKnownSymbolInfo(computedNames[0]) === global);
});

test("resource queries retain exact sync and async disposer declarations", () => {
  const { program, index } = createProgram(`
    ${disposalGlobals}
    class SyncResource {
      [Symbol.dispose](): void {}
    }
    declare class AsyncResource {
      [Symbol.asyncDispose](): PromiseLike<void>;
    }

    function sync(resource: SyncResource | undefined): void {
      using active = resource;
    }
    async function asyncResource(resource: AsyncResource): Promise<void> {
      await using active = resource;
    }
    async function asyncFallback(resource: SyncResource): Promise<void> {
      await using active = resource;
    }
  `, { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const ast = createAstReader();
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const declarations = findNodesByKind(index, KindVariableDeclaration)
    .filter((node) => {
      const kind = ast.variableDeclarationKind(node);
      return kind === "using" || kind === "await using";
    });
  assert.equal(declarations.length, 3);

  const sync = queries.getResolvedResourceManagementInfo(declarations[0]);
  assert.equal(sync?.declarationKind, "using");
  assert.equal(sync?.acquisition.kind, "initializer");
  assert.equal(sync?.acceptsNullish, true);
  assert.equal(sync?.disposal.kind, "selected");
  assert.equal(sync?.disposal.alternatives.length, 1);
  assert.equal(sync?.disposal.alternatives[0]?.kind, "sync");
  assert.equal(sync?.disposal.alternatives[0]?.selectedDeclaration?.Kind, KindMethodDeclaration);

  const async = queries.getResolvedResourceManagementInfo(declarations[1]);
  assert.equal(async?.declarationKind, "await using");
  assert.equal(async?.disposal.kind, "selected");
  assert.equal(async?.disposal.alternatives[0]?.kind, "async");

  const fallback = queries.getResolvedResourceManagementInfo(declarations[2]);
  assert.equal(fallback?.declarationKind, "await using");
  assert.equal(fallback?.disposal.kind, "selected");
  assert.equal(fallback?.disposal.alternatives[0]?.kind, "sync");
  assert.ok(queries.getResolvedResourceManagementInfo(declarations[2]) === fallback);
});

test("resource queries retain exact for-of acquisition and disposal evidence", () => {
  const { program, index } = createProgram(`
    ${disposalGlobals}
    class Resource {
      [Symbol.dispose](): void {}
    }
    declare const resources: Resource[];
    for (using resource of resources) {}
  `, { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const ast = createAstReader();
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const declaration = findNodesByKind(index, KindVariableDeclaration)
    .find((node) => ast.variableDeclarationKind(node) === "using");
  const selected = queries.getResolvedResourceManagementInfo(declaration);

  assert.equal(selected?.acquisition.kind, "iteration");
  assert.equal(selected?.disposal.kind, "selected");
  assert.equal(selected?.disposal.alternatives.length, 1);
  assert.equal(selected?.disposal.alternatives[0]?.kind, "sync");
});

test("resource queries preserve union alternatives without inventing one disposer", () => {
  const { program, index } = createProgram(`
    ${disposalGlobals}
    class First {
      [Symbol.dispose](): void {}
    }
    class Second {
      [Symbol.dispose](): void {}
    }
    declare const resource: First | Second;
    using active = resource;
  `, { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const ast = createAstReader();
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const declaration = findNodesByKind(index, KindVariableDeclaration)
    .find((node) => ast.variableDeclarationKind(node) === "using");
  const selected = queries.getResolvedResourceManagementInfo(declaration);

  assert.equal(selected?.disposal.kind, "selected");
  assert.equal(selected?.disposal.alternatives.length, 2);
  const declarations = selected?.disposal.kind === "selected"
    ? selected.disposal.alternatives.map((alternative) => alternative.selectedDeclaration)
    : [];
  assert.equal(new Set(declarations).size, 2);
});

test("control-flow evidence queries reject unrelated syntax", () => {
  const { program, index } = createProgram("const value = 1;", { noLib: false });
  assertCleanSemanticDiagnostics(program, index);
  const queries = createTypeCheckerQueries(program, { sourceFile: index });
  const declaration = findNodesByKind(index, KindVariableDeclaration)[0];

  assert.equal(queries.acquireResolvedGenerator(declaration, () => null).kind, "unavailable");
  assert.equal(queries.acquireResolvedYield(declaration, () => null).kind, "unavailable");
  assert.equal(queries.getResolvedResourceManagementInfo(declaration), undefined);
  assert.equal(queries.getResolvedWellKnownSymbolInfo(declaration), undefined);
});
