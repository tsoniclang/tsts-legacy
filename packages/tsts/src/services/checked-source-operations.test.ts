import { propertyRows } from "./type-checker-test-support.js";
import { requireApplicableCallInfo } from "./type-checker-test-support.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { IndexFlagsNone, Type_AsConditionalType } from "../internal/checker/types.js";
import {
  createCompilerSessionFromFiles,
  type ResolvedCallInterfaceApplication,
  type SourceFileQueries,
} from "../index.js";
import {
  findNodes,
  testCoreDeclarations,
  testNoLibCompilerOptions,
} from "../extensions/source-provider-test-support.js";

test("checked source exposes exact constructor selection through the direct call query", () => {
  const source = checkedQueries(`
    class Box {
      constructor(readonly value: number) {}
    }

    export const box = new Box(1);
  `);
  const constructions = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsNewExpression,
  );
  assert.equal(constructions.length, 1);
  const construction = constructions[0];
  const syntax = source.ast.as.AsNewExpression(construction);
  const selected = requireApplicableCallInfo(source.checker.getResolvedCallInfo(construction));

  assert.equal(selected?.kind, "applicable");
  assert.equal(selected?.kind, "applicable");
  assert.ok(
    selected?.selection.callee.expression === syntax?.Expression,
    "Constructor evidence must retain the exact authored callee expression.",
  );
  assert.equal(selected?.selection.parameters.length, 1);
  assert.equal(selected?.selection.parameters[0]?.parameterName, "value");
  assert.equal(
    source.checker.typeToString(selected?.selection.parameters[0]?.selectedType),
    "number",
  );
  assert.equal(selected?.selection.argumentValues.length, 1);
  assert.equal(source.checker.typeToString(selected?.resultType), "Box");
  assert.equal(selected?.selection.application.receiver === undefined, true);
  const repeated = requireApplicableCallInfo(source.checker.getResolvedCallInfo(construction));
  assert.ok(
    repeated === selected,
    "Repeated constructor queries must retain the exact resolved call result.",
  );
  assert.ok(
    repeated?.selection.application.instantiatedSignature === selected?.selection.application.instantiatedSignature,
    "Repeated constructor queries must retain the exact selected signature.",
  );
  assert.ok(
    repeated?.resultType === selected?.resultType,
    "Repeated constructor queries must retain the exact result type.",
  );
});

test("inherited calls retain the declaring class application separately from the concrete receiver", () => {
  const source = checkedQueries(`
    class Base<Slot> { use(argument: Slot): Slot { return argument; } }
    class Flags extends Base<boolean> {}
    class Numbers extends Base<number> {}
    export function run(flags: Flags, numbers: Numbers, flag: boolean, value: number) {
      flags.use(flag);
      numbers.use(value);
    }
  `);
  const calls = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  assert.equal(calls.length, 2);
  const applications = calls.map(call => {
    const result = source.checker.acquireResolvedCall(call, () => null);
    assert.ok(result.kind === "complete");
    return requireApplicableCallInfo(result.value).selection.application;
  });
  const [flags, numbers] = applications;
  assert.ok(flags?.receiver && flags.class && numbers?.receiver && numbers.class);
  assert.equal(flags.class.declaration === numbers.class.declaration, true);
  assert.equal(flags.class.owner === numbers.class.owner, true);
  assert.equal(flags.class.application === flags.receiver.type || flags.class.application === numbers.class.application, false);
  assert.equal(source.checker.typeToString(flags.receiver.type), "Flags");
  assert.equal(source.checker.typeToString(numbers.receiver.type), "Numbers");
  assert.equal(source.checker.typeToString(flags.class.application), "Base<boolean>");
  assert.equal(source.checker.typeToString(numbers.class.application), "Base<number>");
  assert.equal(flags.class.typeArguments.length, 1);
  assert.equal(numbers.class.typeArguments.length, 1);
  assert.equal(flags.class.typeArguments[0]?.declaration === numbers.class.typeArguments[0]?.declaration, true);
  assert.equal(source.checker.typeToString(flags.class.typeArguments[0]?.checkedArgument), "boolean");
  assert.equal(source.checker.typeToString(numbers.class.typeArguments[0]?.checkedArgument), "number");
});

test("a bounded call borrows only the actual completed invocation and original cutoff", () => {
  const open = () => {
    const source = checkedQueries("declare function selected(value: boolean): boolean; export const result = selected(true);");
    const [node] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
    assert.ok(node);
    return { source, node };
  };
  const actual = open();
  const trace: unknown[] = [];
  const result = actual.source.checker.acquireResolvedCall(actual.node, (cost, units) => {
    trace.push([cost, units]);
    return null;
  });
  if (result.kind !== "complete" || result.value.kind !== "applicable")
    assert.fail("The native check completes the exact applicable call before observation.");
  assert.deepEqual(trace, [["work", 1], ["work", 1], ["retained", 1]]);
  assert.equal(result.value.call === actual.node && result.value.selection.application.invocation === actual.node, true);
  assert.equal(result.value.resultType === result.value.selection.application.instantiatedSignature.resolvedReturnType, true);
  assert.equal(actual.source.checker.getResolvedCallInfo(actual.node) === result.value, true);
  const original = { resource: "call acquisition" };
  for (let cap = 0; cap < trace.length; cap += 1) {
    const trial = open();
    let reached = 0;
    const stopped = trial.source.checker.acquireResolvedCall<typeof original>(trial.node, (cost, units): typeof original | null => {
      assert.deepEqual([cost, units], trace[reached]);
      return reached++ === cap ? original : null;
    });
    assert.equal(reached, cap + 1);
    assert.equal(stopped.kind === "refused" && stopped.stop === original, true);
  }
  assert.equal(open().source.checker.acquireResolvedCall(actual.node,
    () => assert.fail("a foreign checked call cannot consume the owner account")).kind, "unavailable");
});

test("applicable interface calls retain the exact authored occurrence through native selection", () => {
  const source = checkedQueries(`
    interface Merged<T> { (tag: true, value: T): boolean; }
    interface Merged<T> { (tag: false, value: T): boolean; }
    interface Plain { (value: boolean): boolean; }
    interface Inherited extends Plain {}
    interface AlsoPlain extends Plain {}
    interface Diamond extends Inherited, AlsoPlain {}
    interface Extra { (value: number): number; }
    type Pair = Plain & Extra;
    interface Composite extends Pair {}
    interface Family<T> { (value: T): this; }
    interface Middle<T> extends Family<T> {}
    interface Leaf extends Middle<true> {}
    interface Peer extends Middle<false> {}
    interface Explicit { (this: void, value: boolean): boolean; }
    declare const merged: Merged<number>;
    declare const optional: Merged<number> | undefined;
    declare const plain: Plain;
    declare const inherited: Inherited;
    declare const diamond: Diamond;
    declare const composite: Composite;
    declare const leaf: Leaf;
    declare const peer: Peer;
    declare const holder: { invoke: Merged<number>; method(value: boolean): boolean };
    declare const explicit: Explicit;
    declare function local(value: boolean): boolean;
    export const result = [
      merged(true, 0), merged(false, 0), optional?.(false, 0),
      plain(true), inherited(true), leaf(true), peer(false),
      holder.invoke(true, 0), holder.method(true), explicit(true), local(true),
      diamond(true), composite(true), composite(3),
    ];
  `, true);
  const calls = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  assert.equal(calls.length, 14);
  const answers = calls.map(node => {
    const answer = source.checker.acquireResolvedCall(node, () => null);
    assert.ok(answer.kind === "complete" && answer.value.kind === "applicable");
    assert.equal(answer.value.call === node && answer.value.selection.application.invocation === node, true);
    return answer.value;
  });
  const occurrence = (index: number) => {
    const selection = answers[index]!.selection;
    const proof: ResolvedCallInterfaceApplication = selection.interfaceApplication;
    assert.equal(proof.kind, "selected-interface", `call ${index}`);
    assert.equal(proof.declarationSignature.declaration?.Parent === proof.fragment, true);
    assert.equal(source.checker.getSignatureFromDeclaration(proof.declarationSignature.declaration) === proof.declarationSignature, true);
    assert.equal(selection.application.instantiatedSignature.declaration === proof.declarationSignature.declaration, true);
    return proof;
  };
  const first = occurrence(0);
  const second = occurrence(1);
  assert.equal(first.fragment !== second.fragment && first.declarationSignature !== second.declarationSignature, true);
  assert.equal(first.application === second.application && first.application === answers[0]!.selection.callee.type, true);
  assert.equal(first.target === second.target && first.self === first.application && second.self === first.self, true);
  assert.equal(first.typeArguments.length, 1);
  assert.equal(second.typeArguments.length, 1);
  assert.equal(first.typeArguments[0]!.scope, "local");
  assert.equal(second.typeArguments[0]!.scope, "local");
  assert.equal(first.typeArguments[0]!.declaration.Parent === first.fragment, true);
  assert.equal(second.typeArguments[0]!.declaration.Parent === second.fragment, true);
  assert.equal(first.typeArguments[0]!.declaration !== second.typeArguments[0]!.declaration, true);
  assert.equal(first.typeArguments[0]!.argument === second.typeArguments[0]!.argument, true);
  assert.equal(source.typeShape.isNumberLike(first.typeArguments[0]!.argument), true);
  assert.equal(occurrence(2) === second && answers[2]!.optionalChain, true);
  assert.equal(answers[2]!.selection.application.signature !== second.memberSignature, true,
    "the optional wrapper is not the unwrapped native member");
  const plain = occurrence(3);
  assert.equal(occurrence(4) === plain && plain.memberSignature === plain.declarationSignature, true,
    "inherited uninstantiated signatures keep the same occurrence, not just the same pointer to a signature");
  assert.equal(plain.application !== answers[4]!.selection.callee.type && plain.self === plain.application, true);
  for (const [index, literal] of [[5, "true"], [6, "false"]] as const) {
    const proof = occurrence(index);
    const answer = answers[index]!;
    const leaf = answer.selection.callee.type;
    const middle = source.typeShape.getInstantiatedBaseTypes(leaf)?.[0];
    const family = source.typeShape.getInstantiatedBaseTypes(middle)?.[0];
    assert.equal(family !== undefined && proof.application === family, true);
    assert.equal(proof.self === leaf && proof.self === answer.resultType && proof.self !== proof.application, true);
    assert.equal(proof.typeArguments.length, 1);
    assert.equal(source.checker.typeToString(proof.typeArguments[0]!.argument), literal);
    assert.equal(proof.memberSignature !== proof.declarationSignature, true);
    assert.equal(answer.selection.application.receiver === undefined, true);
  }
  assert.equal(occurrence(5).declarationSignature === occurrence(6).declarationSignature, true);
  assert.equal(occurrence(5).application !== occurrence(6).application && occurrence(5).self !== occurrence(6).self, true);
  assert.equal(occurrence(7) === first, true);
  for (const index of [7, 8]) {
    const callee = source.ast.as.AsCallExpression(calls[index])?.Expression;
    const receiver = source.ast.as.AsPropertyAccessExpression(callee)?.Expression;
    assert.equal(receiver !== undefined && answers[index]!.selection.application.receiver?.expression === receiver, true);
  }
  assert.equal(answers[8]!.selection.interfaceApplication.kind, "not-interface");
  assert.equal(occurrence(9).self === undefined && answers[9]!.selection.application.receiver === undefined, true);
  assert.equal(answers[10]!.selection.interfaceApplication.kind, "not-interface");
  assert.equal(answers[10]!.selection.application.receiver === undefined, true);
  assert.equal(occurrence(11) === plain && occurrence(12) === plain, true);
  const extra = occurrence(13);
  assert.equal(extra.fragment !== plain.fragment && source.checker.getTypeSymbol(extra.target)?.Name === "Extra", true);
});

test("a named interface call keeps the winning fragment, application and receiver independently", () => {
  const source = checkedQueries(`
    interface Maker<First, Result> { produce(tag: boolean, value: First): Result[]; }
    interface Maker<First, Result> { produce(tag: true, value: First): Result[]; own<Value>(this: unknown, value: Value): this; }
    interface Middle<T> extends Maker<T, readonly [T, T]> {}
    interface Leaf<T> extends Middle<T> {}
    interface Shadow<T> extends Middle<T> { produce(tag: boolean, value: T): (readonly [T, T])[]; }
    interface Call<T> { (value: T): boolean; }
    interface Holder<T> { invoke: Call<T>; }
    declare const direct: Maker<number, string>;
    declare const leaf: Leaf<number>;
    declare const twin: Leaf<number>;
    declare const maybe: Leaf<number> | undefined;
    declare const shadow: Shadow<number>;
    declare const holder: Holder<number>;
    const detached = leaf.produce;
    export const results = [
      direct.produce(true, 0), direct.produce(false, 0),
      leaf.produce(true, 0), twin["produce"](true, 0), maybe?.produce(false, 0),
      leaf.own<string>("proof"), shadow.produce(true, 0), holder.invoke(0), detached(true, 0),
    ];
  `, true);
  const calls = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  assert.equal(calls.length, 9);
  const answers = calls.map(call => {
    const answer = source.checker.acquireResolvedCall(call, () => null);
    assert.ok(answer.kind === "complete" && answer.value.kind === "applicable");
    assert.equal(answer.value.selection.application.invocation === call, true);
    return answer.value;
  });
  const named = (index: number) => {
    const answer = answers[index]!;
    const { application, calleeAccess, interfaceApplication: proof } = answer.selection;
    assert.equal(proof.kind, "selected-interface", `named call ${index}`);
    if (calleeAccess === undefined) assert.fail("Named selection must keep its original checked access.");
    assert.equal(calleeAccess.receiver === application.receiver, true);
    const declaration = proof.declarationSignature.declaration;
    assert.equal(source.ast.kindName(declaration) === "KindMethodSignature" && declaration?.Parent === proof.fragment, true);
    assert.equal(source.checker.getSignatureFromDeclaration(declaration) === proof.declarationSignature, true);
    assert.equal(application.instantiatedSignature.declaration === declaration, true);
    assert.equal(proof.typeArguments.every(row => row.scope === "local" && row.declaration.Parent === proof.fragment), true);
    return { answer, proof, receiver: calleeAccess.receiver };
  };
  const first = named(0);
  const second = named(1);
  assert.equal(first.proof.fragment !== second.proof.fragment && first.proof.target === second.proof.target, true);
  assert.equal(first.proof.application === second.proof.application && first.proof.application === first.receiver.type, true);
  assert.equal(first.proof.self === first.proof.application, true);
  assert.deepEqual(first.proof.typeArguments.map(row => source.checker.typeToString(row.argument)), ["number", "string"]);
  if (first.answer.declarationOrder.kind !== "available" || second.answer.declarationOrder.kind !== "available")
    assert.fail("Both authored overloads are retained in original order.");
  assert.equal(first.answer.declarationOrder.signatures[1] === first.proof.memberSignature &&
    second.answer.declarationOrder.signatures[0] === second.proof.memberSignature, true);
  const inherited = named(2);
  const equivalent = named(3);
  assert.equal(equivalent.answer.selection.calleeAccess?.kind, "element");
  assert.equal(inherited.answer.resultType === equivalent.answer.resultType &&
    inherited.proof.memberSignature === equivalent.proof.memberSignature &&
    inherited.receiver.expression !== equivalent.receiver.expression, true);
  assert.equal(inherited.proof.fragment === first.proof.fragment, true);
  const middle = source.typeShape.getInstantiatedBaseTypes(inherited.receiver.type)?.[0];
  const maker = source.typeShape.getInstantiatedBaseTypes(middle)?.[0];
  assert.equal(maker !== undefined && maker === inherited.proof.application && inherited.proof.self === inherited.receiver.type, true);
  assert.equal(inherited.proof.self !== inherited.proof.application, true);
  assert.deepEqual(inherited.proof.typeArguments.map(row => source.checker.typeToString(row.argument)),
    ["number", "readonly [number, number]"]);
  const optional = named(4);
  assert.equal(optional.answer.optionalChain && optional.proof.fragment === second.proof.fragment &&
    optional.answer.selection.application.signature !== optional.proof.memberSignature, true);
  const explicit = named(5);
  assert.equal(explicit.proof.application === maker && explicit.proof.self === explicit.answer.resultType &&
    explicit.proof.self === explicit.receiver.type &&
    explicit.answer.selection.application.signatureShape.receiver?.declaration?.Parent === explicit.proof.declarationSignature.declaration, true);
  const generic = explicit.answer.selection.application.signatureTypeArguments;
  assert.equal(generic.length, 1);
  assert.equal(explicit.proof.typeArguments.every(row => row.typeParameter !== generic[0]!.typeParameter), true);
  assert.equal(source.checker.typeToString(generic[0]?.checkedArgument), "string");
  const shadow = named(6);
  assert.equal(shadow.proof.target !== inherited.proof.target && shadow.proof.application === shadow.receiver.type &&
    shadow.answer.resultType === inherited.answer.resultType, true);
  const property = answers[7]!.selection.interfaceApplication;
  assert.equal(property.kind, "selected-interface");
  assert.equal(source.ast.kindName(property.declarationSignature.declaration), "KindCallSignature");
  assert.equal(property.application === answers[7]!.selection.callee.type &&
    property.application !== answers[7]!.selection.application.receiver?.type, true);
  assert.equal(answers[8]!.selection.interfaceApplication.kind, "unavailable");
});

test("reused named signatures keep the actual first inherited member owner", () => {
  const source = checkedQueries(`
    interface Family<Tag> { ping(): boolean; }
    interface Left extends Family<true> {}
    interface Right extends Family<false> {}
    interface LeftFirst extends Left, Right {}
    interface RightFirst extends Right, Left {}
    declare const family: Family<boolean>;
    declare const left: LeftFirst;
    declare const right: RightFirst;
    export const result = [family.ping(), left.ping(), right.ping()];
  `, true);
  const calls = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  const proofs = calls.map((call, index) => {
    const answer = source.checker.acquireResolvedCall(call, () => null);
    assert.ok(answer.kind === "complete" && answer.value.kind === "applicable");
    const proof = answer.value.selection.interfaceApplication;
    assert.equal(proof.kind, "selected-interface", `inherited call ${index}`);
    const receiver = answer.value.selection.application.receiver?.type;
    assert.ok(receiver);
    const base = source.typeShape.getInstantiatedBaseTypes(receiver)?.[0];
    assert.equal(proof.application === (index === 0 ? receiver : source.typeShape.getInstantiatedBaseTypes(base)?.[0]), true);
    assert.equal(source.checker.typeToString(proof.typeArguments[0]?.argument), ["boolean", "true", "false"][index]);
    return proof;
  });
  assert.equal(proofs[1]?.declarationSignature === proofs[2]?.declarationSignature &&
    proofs[1]?.application !== proofs[2]?.application, true);
});

test("optional method accesses borrow their own accepted declaration, not an equal callable", () => {
  const source = checkedQueries(`
    interface Maker<Tag> { ping?(): boolean; }
    interface Left extends Maker<true> {}
    interface Right extends Maker<false> {}
    class Native { ping(): boolean { return true; } }
    interface Mixed extends Native { flag: boolean; }
    declare const left: Left;
    declare const maybe: Right | undefined;
    declare const mixed: Mixed;
    declare const unsettled: Left | Right;
    const detached = left.ping;
    export const result = [(left.ping)?.(), maybe?.["ping"]?.(), mixed.ping(), unsettled.ping?.(), detached?.()];
  `, true);
  const calls = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  assert.equal(calls.length, 5);
  const kinds = ["selected-interface", "selected-interface", "not-interface", "unavailable", "unavailable"];
  for (const [index, call] of calls.entries()) {
    const answer = source.checker.acquireResolvedCall(call, () => null);
    assert.ok(answer.kind === "complete" && answer.value.kind === "applicable", String(index));
    const { application, calleeAccess, interfaceApplication } = answer.value.selection;
    assert.equal(interfaceApplication.kind, kinds[index], String(index));
    if (interfaceApplication.kind !== "selected-interface") continue;
    const runtimeReceiver = application.receiver;
    assert.ok(runtimeReceiver && runtimeReceiver === calleeAccess?.receiver);
    assert.equal(interfaceApplication.application === source.typeShape.getInstantiatedBaseTypes(runtimeReceiver.type)?.[0], true);
    assert.equal(interfaceApplication.self === runtimeReceiver.type, true);
    assert.equal(source.checker.typeToString(interfaceApplication.typeArguments[0]?.argument), index === 0 ? "true" : "false");
    assert.equal(application.signature === interfaceApplication.memberSignature, false);
  }
});

test("composite named calls keep only the actual congruent declaring application", () => {
  const source = checkedQueries(`
    interface Actual<First, Result> {
      produce(value: First): Result;
      ping(): boolean;
      own(): this;
    }
    interface Extra { extra: boolean; }
    interface Other { other: boolean; }
    interface Uniform { ping(): boolean; }
    type Joined = Actual<number, string> & Extra;
    interface JoinedDerived extends Joined {}
    type UniformJoined = Uniform & Extra;
    type Congruent = UniformJoined | (Uniform & Other);
    type Ambiguous = Joined | (Actual<string, number> & Other);
    type DifferentSelf = Joined | (Actual<number, string> & Other);
    type Crossed = Actual<string, number> & Extra;
    declare const joined: Joined;
    declare const derived: JoinedDerived;
    declare const uniform: UniformJoined;
    declare const congruent: Congruent;
    declare const ambiguous: Ambiguous;
    declare const crossed: Crossed;
    declare const differentSelf: DifferentSelf;
    export const results = [
      joined.produce(1), derived["produce"](1), derived.own(), joined.ping(),
      uniform.ping(), congruent.ping(), ambiguous.ping(), crossed.ping(), differentSelf.ping(),
    ];
  `, true);
  const calls = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  assert.equal(calls.length, 9);
  const answers = calls.map((call, index) => {
    const result = source.checker.acquireResolvedCall(call, () => null);
    assert.ok(result.kind === "complete" && result.value.kind === "applicable", String(index));
    assert.equal(result.value.selection.application.invocation === call, true, String(index));
    return result.value;
  });
  assert.deepEqual(answers.map(answer => answer.selection.interfaceApplication.kind), [
    "selected-interface", "selected-interface", "selected-interface", "selected-interface",
    "selected-interface", "selected-interface", "unavailable", "selected-interface", "unavailable",
  ]);
  const selected = (index: number) => {
    const { interfaceApplication: proof, application, calleeAccess } = answers[index]!.selection;
    assert.equal(proof.kind, "selected-interface", String(index));
    const receiver = application.receiver;
    assert.ok(receiver !== undefined && receiver === calleeAccess?.receiver, String(index));
    const declaration = proof.declarationSignature.declaration;
    assert.equal(proof.fragment === declaration?.Parent &&
      source.checker.getSignatureFromDeclaration(declaration) === proof.declarationSignature &&
      proof.memberSignature.declaration === declaration, true, String(index));
    assert.equal(proof.typeArguments.every(binding => binding.scope === "local" &&
      binding.declaration.Parent === proof.fragment), true, String(index));
    return { proof, receiver };
  };
  const direct = selected(0);
  const directOwner = source.typeShape.getUnionOrIntersectionTypes(source.typeShape.getApparentType(direct.receiver.type))
    .find(type => source.typeShape.getTypeReferenceTarget(type) === direct.proof.target);
  assert.equal(directOwner !== undefined, true, "the apparent intersection retains the actual declared target");
  assert.equal(direct.proof.application === directOwner, true, "direct application is the exact apparent constituent");
  assert.equal(direct.proof.application !== direct.receiver.type, true, "lexical application is not the runtime receiver");
  const directArguments = source.typeShape.getTypeArguments(directOwner);
  const directSelf = directArguments.length === 3 ? directArguments[2] : directOwner;
  assert.equal(directSelf !== undefined && direct.proof.self === directSelf, true, "direct Self is the exact native mapping");
  const inherited = selected(1);
  const retainedBase = source.typeShape.getInstantiatedBaseTypes(inherited.receiver.type)?.[0];
  const inheritedOwner = source.typeShape.getUnionOrIntersectionTypes(retainedBase)
    .find(type => source.typeShape.getTypeReferenceTarget(type) === inherited.proof.target);
  assert.equal(inheritedOwner !== undefined && inherited.proof.application === inheritedOwner, true, "the inherited application is the exact base constituent");
  assert.equal(inherited.proof.application !== direct.proof.application && inherited.proof.self === inherited.receiver.type, true, "the inherited application has independently mapped Self");
  assert.equal(answers[1]!.selection.calleeAccess?.kind, "element");
  const own = selected(2);
  assert.equal(own.proof.application === inheritedOwner && own.proof.self === answers[2]!.resultType &&
    own.proof.self === own.receiver.type && own.proof.self !== own.proof.application, true);
  assert.equal(direct.proof.declarationSignature === inherited.proof.declarationSignature &&
    answers[0]!.resultType === answers[1]!.resultType, true);
  assert.deepEqual(inherited.proof.typeArguments.map(binding => source.checker.typeToString(binding.argument)), ["number", "string"]);
  const joined = selected(3);
  const uniform = selected(4);
  const congruent = selected(5);
  const crossed = selected(7);
  assert.equal(congruent.proof.application === uniform.proof.application && congruent.proof.self === uniform.proof.self &&
    congruent.proof.declarationSignature === uniform.proof.declarationSignature, true);
  assert.equal(crossed.proof.declarationSignature === joined.proof.declarationSignature &&
    crossed.proof.application !== joined.proof.application && crossed.receiver.expression !== joined.receiver.expression, true);
  assert.deepEqual(crossed.proof.typeArguments.map(binding => source.checker.typeToString(binding.argument)), ["string", "number"]);
  assert.equal([4, 5, 6, 7, 8].every(index => answers[index]!.resultType === answers[3]!.resultType), true);
});

test("the actual ES5 Boolean call owns lexical Self without a runtime receiver", () => {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/index.ts"],
    files: { "/src/index.ts": "export const called = [Boolean(true), Boolean<boolean>(true), Boolean()];" },
    compilerOptions: { lib: ["es5"], strict: true },
  });
  const checked = session.checkSource();
  assert.deepEqual(checked.diagnostics.map(diagnostic => diagnostic?.code), []);
  const file = checked.getSourceFile("/src/index.ts");
  assert.ok(file);
  const source = checked.getSourceFileQueries(file);
  const calls = findNodes(file, source.ast.children, source.ast.is.IsCallExpression);
  assert.equal(calls.length, 3);
  const proofs = calls.map(call => {
    const result = source.checker.acquireResolvedCall(call, () => null);
    assert.ok(result.kind === "complete" && result.value.kind === "applicable");
    const { application, interfaceApplication } = result.value.selection;
    assert.equal(interfaceApplication.kind, "selected-interface");
    assert.equal(application.invocation === call && application.receiver === undefined && application.class === undefined, true);
    assert.equal(interfaceApplication.self === application.callee.type && interfaceApplication.application === application.callee.type, true);
    assert.equal(interfaceApplication.declarationSignature.declaration?.Parent === interfaceApplication.fragment, true);
    assert.equal(source.checker.getTypeSymbol(interfaceApplication.target)?.Name, "BooleanConstructor");
    assert.equal(interfaceApplication.typeArguments.length, 0);
    return interfaceApplication;
  });
  assert.equal(proofs[0] === proofs[1] && proofs[0] === proofs[2], true);
});

test("explicit receiver evidence does not erase the enclosing interface's independently mapped Self", () => {
  const source = checkedQueries(`
    interface Family<Tag> { <Value>(this: void, tag: Tag, value: Value): this; }
    interface Leaf extends Family<true> {}
    declare const selected: Leaf;
    const specialized = selected<string>;
    export const direct = selected<string>(true, "direct");
    export const transformed = specialized(true, "transformed");
  `, true);
  const [direct, transformed] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  assert.ok(direct && transformed);
  const original = source.checker.acquireResolvedCall(direct, () => null);
  assert.ok(original.kind === "complete" && original.value.kind === "applicable");
  const { application, interfaceApplication } = original.value.selection;
  assert.equal(interfaceApplication.kind, "selected-interface");
  assert.equal(application.receiver === undefined, true);
  assert.equal(application.signatureShape.receiver?.declaration?.Parent === interfaceApplication.declarationSignature.declaration, true);
  assert.equal(source.typeShape.getInstantiatedBaseTypes(application.callee.type)?.[0] === interfaceApplication.application, true);
  assert.equal(interfaceApplication.self === application.callee.type && interfaceApplication.self === original.value.resultType &&
    interfaceApplication.self !== interfaceApplication.application, true);
  const specialization = source.checker.acquireResolvedCall(transformed, () => null);
  assert.ok(specialization.kind === "complete" && specialization.value.kind === "applicable");
  assert.equal(specialization.value.selection.interfaceApplication.kind, "unavailable");
  assert.equal(specialization.value.resultType === original.value.resultType, true);
});

test("a nested callable interface keeps captured and fragment binders in native order", () => {
  const source = checkedQueries(`
    export function enclosing<Outer>(value: Outer) {
      interface Nested<Local> { (outer: Outer, local: Local): Outer; }
      return function use(select: Nested<true>) { return select(value, true); };
    }
  `);
  const [call] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  const answer = source.checker.acquireResolvedCall(call, () => null);
  assert.ok(answer.kind === "complete" && answer.value.kind === "applicable");
  const proof = answer.value.selection.interfaceApplication;
  assert.equal(proof.kind, "selected-interface");
  assert.deepEqual(proof.typeArguments.map(row => row.scope), ["outer", "local"]);
  const [outer, local] = proof.typeArguments;
  assert.equal(outer?.declaration.Parent === proof.fragment.Parent?.Parent, true);
  assert.equal(outer?.argument === answer.value.resultType, true);
  assert.equal(local?.declaration.Parent === proof.fragment, true);
  assert.equal(source.checker.typeToString(local?.argument), "true");
});

test("bounded selected interface evidence borrows one original receipt and preserves all cuts", () => {
  const open = () => {
    const source = checkedQueries(`
      interface Family<T> { <Method>(value: T, evidence: Method): Method; }
      interface Owner extends Family<true> {}
      declare const selected: Owner;
      export const result = selected<string>(true, "answer");
    `, true);
    const [call] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
    assert.ok(call);
    return { source, call };
  };
  const { source, call } = open();
  const trace: [string, number][] = [];
  const first = source.checker.acquireResolvedCall(call, (axis, units) => { trace.push([axis, units]); return null; });
  assert.ok(first.kind === "complete" && first.value.kind === "applicable");
  assert.deepEqual(trace, [["work", 1], ["work", 1], ["retained", 1]]);
  const { interfaceApplication, application } = first.value.selection;
  assert.equal(interfaceApplication.kind, "selected-interface");
  assert.equal(interfaceApplication.memberSignature === application.signature, true);
  assert.equal(interfaceApplication.declarationSignature !== interfaceApplication.memberSignature &&
    interfaceApplication.memberSignature !== application.instantiatedSignature, true);
  assert.equal(interfaceApplication.typeArguments.length, 1);
  assert.equal(application.signatureTypeArguments.length, 1);
  assert.equal(application.signatureTypeArguments[0]?.typeParameter !== interfaceApplication.typeArguments[0]?.typeParameter, true);
  const warmTrace: [string, number][] = [];
  const warm = source.checker.acquireResolvedCall(call, (axis, units) => { warmTrace.push([axis, units]); return null; });
  assert.equal(warm.kind === "complete" && warm.value === first.value, true);
  assert.deepEqual(warmTrace, [["work", 1]]);
  const original = { reason: "interface receipt" };
  for (let cut = 0; cut < trace.length; cut++) {
    const trial = open();
    let reached = 0;
    const stopped = trial.source.checker.acquireResolvedCall<typeof original>(trial.call, (axis, units) => {
      assert.deepEqual([axis, units], trace[reached]);
      return reached++ === cut ? original : null;
    });
    assert.equal(stopped.kind === "refused" && stopped.stop === original, true);
    assert.equal(reached, cut + 1);
  }
  assert.equal(open().source.checker.acquireResolvedCall(call, () =>
    assert.fail("a foreign call must be rejected before its receipt can be read")).kind, "unavailable");
});

test("bounded call acquisition borrows the originally completed contextual inner call", () => {
  const open = () => {
    const source = checkedQueries(`
      export function wanted(flag: boolean): boolean { return selected(helper(flag)); }
      const selected = hidden;
      export declare function hidden(value: boolean): boolean;
      function helper(flag: boolean): boolean { return flag; }
    `);
    const [outer, inner] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
    assert.ok(outer && inner && source.ast.as.AsCallExpression(outer)?.Arguments?.Nodes[0] === inner);
    return { source, outer, inner };
  };
  const { source, outer, inner } = open();
  const trace: unknown[] = [];
  const resolved = source.checker.acquireResolvedCall(inner, (axis, units) => { trace.push([axis, units]); return null; });
  assert.ok(resolved.kind === "complete" && resolved.value.kind === "applicable", "only originally completed native evidence can be borrowed");
  assert.equal(resolved.value.call === inner && resolved.value.selection.application.invocation === inner, true);
  assert.equal(resolved.value.resultType === resolved.value.selection.application.instantiatedSignature.resolvedReturnType, true);
  assert.deepEqual(trace, [["work", 1], ["work", 1], ["retained", 1]]);
  const parent = source.checker.acquireResolvedCall(outer, () => null);
  assert.ok(parent.kind === "complete" && parent.value.kind === "applicable");
  assert.equal(parent.value.selection.argumentValues[0]?.expression === inner, true);
  const original = { resource: "nested call acquisition" };
  for (let cutoff = 0; cutoff < trace.length; cutoff += 1) {
    const fixture = open();
    let reached = 0;
    const stopped = fixture.source.checker.acquireResolvedCall(fixture.inner, (axis, units): typeof original | null => {
      assert.deepEqual([axis, units], trace[reached]);
      return reached++ === cutoff ? original : null;
    });
    assert.equal(reached, cutoff + 1);
    assert.equal(stopped.kind === "refused" && stopped.stop === original, true);
  }
});

test("bounded calls complete the originally selected circular return without rechecking the expression", () => {
  const first = "export function first() { return second(); }";
  const second = "export function second() { return first(); }";
  for (const text of [first + "\n" + second, second + "\n" + first]) {
    const open = () => {
      const session = createCompilerSessionFromFiles({
        currentDirectory: "/src",
        rootFiles: ["/src/core.d.ts", "/src/index.ts"],
        files: { "/src/core.d.ts": testCoreDeclarations, "/src/index.ts": text },
        compilerOptions: { ...testNoLibCompilerOptions, strict: true },
      });
      const checked = session.checkSource();
      assert.deepEqual(checked.diagnostics.map(diagnostic => diagnostic?.code), [7023, 7023]);
      const file = checked.getSourceFile("/src/index.ts");
      assert.ok(file);
      const source = checked.getSourceFileQueries(file);
      const [outer, inner] = findNodes(file, source.ast.children, source.ast.is.IsCallExpression);
      assert.ok(outer && inner);
      return { source, outer, inner };
    };
    const { source, outer, inner } = open();
    const trace: unknown[] = [];
    const selected = source.checker.acquireResolvedCall(inner, (axis, units) => { trace.push([axis, units]); return null; });
    assert.ok(selected.kind === "complete" && selected.value.kind === "applicable");
    assert.equal(selected.value.call === inner, true);
    assert.equal(selected.value.resultType === selected.value.selection.application.instantiatedSignature.resolvedReturnType, true);
    assert.equal(source.checker.typeToString(selected.value.resultType), "any");
    assert.deepEqual(trace, [["work", 1], ["work", 1], ["work", 1], ["retained", 1], ["retained", 1]]);
    assert.equal(source.checker.getResolvedCallInfo(inner) === selected.value, true);
    const other = source.checker.acquireResolvedCall(outer, () => null);
    assert.ok(other.kind === "complete" && other.value.kind === "applicable");
    assert.equal(other.value.call === outer && other.value.selection.application.instantiatedSignature !==
      selected.value.selection.application.instantiatedSignature, true);
    const original = { resource: "circular call acquisition" };
    for (let cut = 0; cut < trace.length; cut += 1) {
      const trial = open();
      let reached = 0;
      const stopped = trial.source.checker.acquireResolvedCall(trial.inner, (axis, units): typeof original | null => {
        assert.deepEqual([axis, units], trace[reached]);
        return reached++ === cut ? original : null;
      });
      assert.equal(reached, cut + 1);
      assert.equal(stopped.kind === "refused" && stopped.stop === original, true);
    }
  }
});

test("a rejected preliminary overload cannot own the completed contextual result", () => {
  const source = checkedQueries(`
    declare function overloaded(value: boolean, tag: "discard"): "discard";
    declare function overloaded(value: boolean, tag: "keep"): "keep";
    function helper(value: boolean): boolean { return value; }
    export const result = overloaded(helper(true), "keep");
  `);
  const [outer, inner] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsCallExpression);
  const chosen = source.checker.acquireResolvedCall(outer, () => null);
  assert.ok(chosen.kind === "complete" && chosen.value.kind === "applicable");
  assert.equal(source.checker.typeToString(chosen.value.resultType), '"keep"');
  const nested = source.checker.acquireResolvedCall(inner, () => null);
  assert.ok(nested.kind === "complete" && nested.value.kind === "applicable");
  const argument = chosen.value.selection.argumentValues[0];
  assert.equal(argument?.expression === nested.value.call && argument.type === nested.value.resultType, true);
});

test("bounded property acquisition retains the actual named receiver and member under one native lease", () => {
  const open = () => {
    const source = checkedQueries("interface Header { tag: boolean; payload: number } declare const value: Header; export const selected = value.payload;");
    const [node] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsPropertyAccessExpression);
    assert.ok(node);
    return { source, node };
  };
  const actual = open();
  const trace: unknown[] = [];
  const completed = actual.source.checker.acquireResolvedPropertyAccess(actual.node, (axis, units) => {
    trace.push([axis, units]);
    return null;
  });
  assert.ok(completed.kind === "complete" && completed.value.kind === "member");
  const { value } = completed;
  assert.equal(value.expression === actual.node && value.property?.symbol === value.sourceSymbol, true);
  assert.equal(value.property?.name, "payload");
  assert.equal(value.property?.rootSymbols.some(symbol =>
    actual.source.checker.getSymbolDeclarations(symbol).some(declaration => declaration === value.selectedDeclaration)), true);
  const warmTrace: unknown[] = [];
  const warm = actual.source.checker.acquireResolvedPropertyAccess(actual.node, (axis, units) => {
    warmTrace.push([axis, units]);
    return null;
  });
  assert.deepEqual(warmTrace, [["work", 1]]);
  assert.equal(warm.kind === "complete" && warm.value === value, true);
  const original = { resource: "property acquisition" };
  for (let cap = 0; cap < trace.length; cap += 1) {
    const trial = open();
    let reached = 0;
    const stopped = trial.source.checker.acquireResolvedPropertyAccess<typeof original>(trial.node, (axis, units): typeof original | null => {
      assert.deepEqual([axis, units], trace[reached]);
      return reached++ === cap ? original : null;
    });
    assert.equal(reached, cap + 1);
    assert.equal(stopped.kind === "refused" && stopped.stop === original, true);
  }
  assert.equal(open().source.checker.acquireResolvedPropertyAccess(actual.node,
    () => assert.fail("foreign property access cannot consume the owner account")).kind, "unavailable");
});

test("bounded element acquisition retains the original checked write and exact indexed operands", () => {
  const open = () => {
    const source = checkedQueries(
      "interface Flags { [index: number]: boolean } export function set(values: Flags, index: number, flag: boolean) { values[index] = flag; }",
    );
    const [node] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsElementAccessExpression);
    assert.ok(node);
    return { source, node };
  };
  const actual = open();
  const trace: unknown[] = [];
  const complete = actual.source.checker.acquireResolvedElementAccess(actual.node, (axis, units) => {
    trace.push([axis, units]);
    return null;
  });
  assert.ok(complete.kind === "complete");
  const syntax = actual.source.ast.as.AsElementAccessExpression(actual.node);
  const { value } = complete;
  assert.equal(value.expression === actual.node &&
    value.receiver.expression === syntax?.Expression && value.argument.expression === syntax.ArgumentExpression, true);
  assert.equal(value.accessMode, "write");
  assert.equal(value.sourceReadType, undefined);
  assert.equal(value.writable, true);
  assert.equal(actual.source.ast.is.IsIndexSignatureDeclaration(value.selectedDeclaration), true);
  assert.equal(actual.source.checker.typeToString(value.sourceWriteType), "boolean");
  const warmTrace: unknown[] = [];
  const warm = actual.source.checker.acquireResolvedElementAccess(actual.node, (axis, units) => {
    warmTrace.push([axis, units]);
    return null;
  });
  assert.deepEqual(warmTrace, [["work", 1]]);
  assert.equal(warm.kind === "complete" && warm.value === value, true);
  const original = { resource: "element selection" };
  for (let maximum = 0; maximum < trace.length; maximum += 1) {
    const trial = open();
    let reached = 0;
    const result = trial.source.checker.acquireResolvedElementAccess(trial.node, (axis, units) => {
      assert.deepEqual([axis, units], trace[reached]);
      return reached++ === maximum ? original : null;
    });
    assert.equal(reached, maximum + 1);
    assert.equal(result.kind === "refused" && result.stop === original, true);
  }
  assert.equal(open().source.checker.acquireResolvedElementAccess(actual.node,
    () => assert.fail("a foreign element cannot spend the local checker lease")).kind, "unavailable");
});

test("a computed selection retains the same authored getter and setter roles as a named selection", () => {
  const open = () => {
    const source = checkedQueries(`
      class Cell {
        get value(): boolean { return false; }
        set value(argument: boolean) {}
      }
      function key(): "value" { return "value"; }
      export function select(cell: Cell, flag: boolean) {
        cell[key()]; cell[key()] = flag; cell[key()] ||= flag;
        cell.value; cell.value = flag; cell.value ||= flag;
      }
    `);
    const elements = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsElementAccessExpression);
    const properties = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsPropertyAccessExpression);
    assert.equal(elements.length, 3);
    assert.equal(properties.length, 3);
    return { source, elements, properties };
  };
  const { source, elements, properties } = open();
  for (const [position, mode] of (["read", "write", "read-write"] as const).entries()) {
    const bracket = elements[position];
    const dot = properties[position];
    assert.ok(bracket && dot);
    const computed = source.checker.acquireResolvedElementAccess(bracket, () => null);
    const named = source.checker.acquireResolvedPropertyAccess(dot, () => null);
    assert.ok(computed.kind === "complete" && named.kind === "complete" && named.value.kind === "member");
    assert.equal(computed.value.accessMode, mode);
    assert.equal(computed.value.argument.expression === source.ast.as.AsElementAccessExpression(bracket)?.ArgumentExpression, true);
    assert.equal(computed.value.property?.symbol === named.value.property?.symbol, true);
    assert.equal(computed.value.property?.name, "value");
    const { selectedReadDeclaration: getter, selectedWriteDeclaration: setter } = computed.value;
    assert.equal(getter === named.value.selectedReadDeclaration && setter === named.value.selectedWriteDeclaration, true);
    if (mode === "write") assert.equal(getter, undefined);
    else assert.equal(getter === undefined ? undefined : source.ast.kindName(getter), "KindGetAccessor");
    if (mode === "read") assert.equal(setter, undefined);
    else assert.equal(setter === undefined ? undefined : source.ast.kindName(setter), "KindSetAccessor");
  }
  const original = { resource: "computed member acquisition" };
  const fresh = open();
  const update = fresh.elements[2];
  assert.ok(update);
  const coldTrace: unknown[] = [];
  assert.equal(fresh.source.checker.acquireResolvedElementAccess(update, (axis, units) => {
    coldTrace.push([axis, units]);
    return null;
  }).kind, "complete");
  assert.ok(coldTrace.length > 0);
  for (let cap = 0; cap < coldTrace.length; cap += 1) {
    const trial = open();
    const operand = trial.elements[2];
    assert.ok(operand);
    let reached = 0;
    const refused = trial.source.checker.acquireResolvedElementAccess(operand, (axis, units): typeof original | null => {
      assert.deepEqual([axis, units], coldTrace[reached]);
      return reached++ === cap ? original : null;
    });
    assert.equal(reached, cap + 1);
    assert.equal(refused.kind === "refused" && refused.stop === original, true);
  }
});

test("a mutable array stays mutable without a ReadonlyArray declaration", () => {
  const source = checkedQueries(`
    export function exchange(target: boolean[], word: boolean) {
      target[0] = word;
      return target[0];
    }
  `);
  const accesses = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsElementAccessExpression);
  assert.equal(accesses.length, 2);
  for (const node of accesses) {
    const access = source.checker.acquireResolvedElementAccess(node, () => null);
    assert.ok(access.kind === "complete" && access.value !== undefined);
    const carrier = source.typeShape.acquireNativeArrayType(access.value.receiver.type, () => null);
    assert.ok(carrier.kind === "complete");
    assert.equal(carrier.value.readonly, false);
    assert.equal(access.value.nativeArray?.readonly, false);
    assert.equal(access.value.nativeArray?.element === carrier.value.element, true);
  }
});

test("a denied index write retains its own original diagnostic apart from its read", () => {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations + "\ninterface ReadonlyArray<T> { readonly [index: number]: T; }",
      "/src/index.ts": `export function update(a: readonly number[], value: number) {
        a[0] = value;
        a[1] += value;
        return a[2];
      }`,
    },
    compilerOptions: testNoLibCompilerOptions,
  });
  const checked = session.checkSource();
  assert.equal(checked.diagnostics.length, 2);
  const file = checked.getSourceFile("/src/index.ts");
  assert.ok(file !== undefined);
  const source = checked.getSourceFileQueries(file);
  const [write, compound, read] = findNodes(file, source.ast.children, source.ast.is.IsElementAccessExpression);
  const stop = { kind: "original acquisition cutoff" };
  for (const [node, position] of [[write, 0], [compound, 1]] as const) {
    const refused = source.checker.acquireResolvedElementAccess(node, () => stop);
    assert.equal(refused.kind === "refused" && refused.stop === stop, true);
    const selection = source.checker.acquireResolvedElementAccess(node, () => null);
    assert.ok(selection.kind === "complete" && selection.value !== undefined);
    assert.equal(selection.value.writable, false);
    assert.equal(selection.value.writeFailure === checked.diagnostics[position], true);
    assert.equal(selection.value.sourceWriteType !== undefined, true);
    assert.equal(selection.value.sourceReadType !== undefined, position === 1);
  }
  const selection = source.checker.acquireResolvedElementAccess(read, () => null);
  assert.ok(selection.kind === "complete" && selection.value !== undefined);
  assert.equal(selection.value.writeFailure, undefined);
});

test("only the actual checker array index carries the native element slot", () => {
  const open = () => {
    const source = checkedQueries(`
      declare global { interface ReadonlyArray<T> { readonly length: number; readonly [index: number]: T } }
      interface Indexable { [index: number]: boolean }
      export function store(target: boolean[], word: boolean) { target[0] = word; }
      export function read(target: readonly boolean[]) { return target[0]; }
      export function foreign(target: Indexable) { return target[0]; }
      export function named(target: boolean[]) { return target["length"]; }
    `);
    return { source, accesses: findNodes(source.sourceFile, source.ast.children, source.ast.is.IsElementAccessExpression) };
  };
  const actual = open();
  assert.equal(actual.accesses.length, 4);
  const trace: unknown[] = [];
  const selections = actual.accesses.map((node, position) => actual.source.checker.acquireResolvedElementAccess(node, (axis, units) => {
    if (position === 0) trace.push([axis, units]);
    return null;
  }));
  const [store, read, foreign, named] = selections;
  assert.ok(store?.kind === "complete" && read?.kind === "complete" && foreign?.kind === "complete" && named?.kind === "complete");
  assert.equal(store.value.nativeArray?.element === store.value.sourceWriteType, true);
  assert.equal(store.value.sourceReadType, undefined);
  assert.equal(store.value.nativeArray?.readonly, false);
  assert.equal(read.value.nativeArray?.element === read.value.sourceReadType, true);
  assert.equal(read.value.sourceWriteType, undefined);
  assert.equal(read.value.nativeArray?.readonly, true);
  assert.equal(foreign.value.nativeArray, null);
  assert.equal(named.value.nativeArray, null);
  for (const matching of [store, read]) {
    const offered = actual.source.typeShape.acquireNativeArrayType(matching.value.receiver.type, () => null);
    assert.ok(offered.kind === "complete");
    assert.equal(offered.value.element === matching.value.nativeArray?.element, true);
    assert.equal(offered.value.readonly, matching.value.nativeArray?.readonly);
  }
  assert.equal(actual.source.typeShape.acquireNativeArrayType(foreign.value.receiver.type, () => null).kind, "unavailable");
  assert.equal(open().source.typeShape.acquireNativeArrayType(store.value.receiver.type,
    () => assert.fail("a foreign array type cannot spend the local lease")).kind, "unavailable");
  const original = { resource: "native index identity" };
  for (let cut = 0; cut < trace.length; cut += 1) {
    const trial = open();
    let visited = 0;
    const stopped = trial.source.checker.acquireResolvedElementAccess(trial.accesses[0], (axis, units) => {
      assert.deepEqual([axis, units], trace[visited]);
      return visited++ === cut ? original : null;
    });
    assert.equal(visited, cut + 1);
    assert.equal(stopped.kind === "refused" && stopped.stop === original, true);
  }
  const replay = actual.source.checker.acquireResolvedElementAccess(actual.accesses[0], () => null);
  assert.equal(replay.kind === "complete" && replay.value === store.value, true);
});

test("checked source exposes operator syntax and checker-owned operand and result types directly", () => {
  const source = checkedQueries(`
    declare let count: number;
    declare const flag: boolean;

    export const sum = count + 1;
    export const inverted = !flag;
    count++;
  `);
  const binaries = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsBinaryExpression,
  );
  const prefixes = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsPrefixUnaryExpression,
  );
  const postfixes = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsPostfixUnaryExpression,
  );
  assert.equal(binaries.length, 1);
  assert.equal(prefixes.length, 1);
  assert.equal(postfixes.length, 1);

  const binary = source.ast.as.AsBinaryExpression(binaries[0]);
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(binary?.Left)?.type), "number");
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(binary?.Right)?.type), "1");
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(binaries[0])?.type), "number");

  const prefix = source.ast.as.AsPrefixUnaryExpression(prefixes[0]);
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(prefix?.Operand)?.type), "boolean");
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(prefixes[0])?.type), "boolean");

  const postfix = source.ast.as.AsPostfixUnaryExpression(postfixes[0]);
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(postfix?.Operand)?.type), "number");
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(postfixes[0])?.type), "number");
});

test("checked source exposes authored assertion syntax and semantic source and target types", () => {
  const source = checkedQueries(`
    class Animal {}
    class Dog extends Animal {
      bark(): void {}
    }

    declare const animal: Animal;
    export const dog = animal as Dog;
  `);
  const assertions = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsAsExpression,
  );
  assert.equal(assertions.length, 1);
  const assertion = source.ast.as.AsAsExpression(assertions[0]);

  assert.equal(
    source.checker.typeToString(source.checker.getTypeAtLocation(assertion?.Expression)?.type),
    "Animal",
  );
  assert.equal(
    source.checker.typeToString(source.checker.getTypeFromTypeNode(assertion?.Type)?.type),
    "Dog",
  );
  assert.equal(source.checker.typeToString(source.checker.getTypeAtLocation(assertions[0])?.type), "Dog");
  assert.ok(
    source.checker.getTypeFromTypeNode(assertion?.Type)?.type
      === source.checker.getTypeAtLocation(assertions[0])?.type,
    "Assertion target syntax and checked result must retain the same target type.",
  );
});

test("invalid assertions remain ordinary source diagnostics and create no extension recovery path", () => {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/index.ts": "export const invalid = 1 as string;",
    },
    compilerOptions: testNoLibCompilerOptions,
  });
  const checked = session.checkSource();

  assert.equal(checked.extensionDiagnostics.length, 0);
  assert.deepEqual(
    checked.diagnostics.map((diagnostic) => diagnostic?.code),
    [2352],
  );
  assert.deepEqual(checked.sourceFacts.getFacts(checked.getSourceFile("/src/index.ts")), []);
});

test("the single type-shape tuple query separates absent, empty, readonly and mutable tuples", () => {
  const source = checkedQueries(`
    export const primitive = 1;
    export const tuple = [1, "one"] as const;
    export const empty = [] as const;
    export const mutable: [number, string] = [1, "one"];
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const primitive = identifiers.find((node) => source.ast.text(node) === "primitive");
  const tuple = identifiers.find((node) => source.ast.text(node) === "tuple");
  assert.ok(primitive !== undefined);
  assert.ok(tuple !== undefined);

  const primitiveType = source.checker.getTypeAtLocation(primitive)?.type;
  const tupleType = source.checker.getTypeAtLocation(tuple)?.type;
  assert.equal(source.typeShape.isTuple(primitiveType), false);
  assert.equal(source.typeShape.getTupleInfo(primitiveType), undefined);
  assert.equal(source.typeShape.isTuple(tupleType), true);
  assert.equal(source.typeShape.getTupleInfo(tupleType)?.readonly, true);
  assert.deepEqual(
    source.typeShape.getTupleInfo(tupleType)?.elements.map(element => source.checker.typeToString(element.type)),
    ["1", "\"one\""],
  );
  const values = (name: string) => source.typeShape.getTupleInfo(source.checker.getTypeAtLocation(
    identifiers.find(node => source.ast.text(node) === name))?.type);
  assert.deepEqual(values("empty"), { readonly: true, elements: [] });
  assert.equal(values("mutable")?.readonly, false);
  const foreign = checkedQueries("export const tuple = [1, \"one\"] as const;");
  assert.equal(foreign.typeShape.getTupleInfo(tupleType), undefined);
  assert.equal(Object.hasOwn(source.typeShape, "getTupleElementInfos") || Object.hasOwn(source.typeShape, "getTupleElementTypes"), false);
});

for (const checkers of [1, 4]) test(`inferred destructuring tuple questions retain their own slots with ${checkers} checkers`, () => {
  const files = { "/src/core.d.ts": testCoreDeclarations,
    "/src/index.ts": "declare const a:number; declare const c:number; export const [e, { f: selected }] = [a + 1, { f: c }];",
    "/src/other.ts": "export const other=true;", "/src/third.ts": "export const third=false;" };
  const session = createCompilerSessionFromFiles({ currentDirectory: "/src", files, rootFiles: Object.keys(files),
    compilerOptions: { ...testNoLibCompilerOptions, checkers } });
  assert.equal(session.program?.compilerCheckerPool?.checkers.length, checkers);
  const checked = session.checkSource();
  const file = checked.getSourceFile("/src/index.ts");
  assert.ok(file);
  const { ast, checker, typeShape } = checked.getSourceFileQueries(file);
  const [initializer] = findNodes(file, ast.children, ast.is.IsArrayLiteralExpression);
  assert.ok(initializer);
  const read = checker.getTypeAtLocation(initializer)?.type;
  const context = checker.getContextualType(initializer)?.type;
  const actual = typeShape.getTupleInfo(read);
  const contextual = typeShape.getTupleInfo(context);
  assert.equal(read !== undefined && context !== undefined && read !== context
    && typeShape.getTypeReferenceTarget(read) === typeShape.getTypeReferenceTarget(context), true);
  assert.equal(actual?.readonly, false);
  assert.equal(contextual?.readonly, false);
  assert.deepEqual(actual?.elements.map(slot => [slot.elementKind, checker.typeToString(slot.type), slot.declaration === undefined]),
    [["required", "number", true], ["required", "{ f: number; }", true]]);
  assert.deepEqual(contextual?.elements.map(slot => [slot.elementKind, checker.typeToString(slot.type), slot.declaration === undefined]),
    [["required", "any", true], ["required", "{ f: any; }", true]]);
  const [pattern] = findNodes(file, ast.children, ast.is.IsObjectBindingPattern);
  assert.ok(pattern);
  const [element] = ast.children(pattern);
  assert.ok(ast.is.IsBindingElement(element));
  const [synthetic] = propertyRows(typeShape, contextual?.elements[1]?.type);
  assert.ok(synthetic);
  assert.equal(checker.getSymbolValueDeclaration(synthetic.symbol), undefined);
  assert.equal(synthetic.rootSymbols.length, 1);
  assert.equal(synthetic.rootSymbols[0] === synthetic.symbol, true);
  assert.deepEqual(checker.getSymbolDeclarations(synthetic.symbol), []);
  assert.equal(synthetic.bindingPattern?.element === element, true);
  assert.equal(typeShape.getStringLiteralTypeValue(synthetic.bindingPattern?.keyType), "f");
  assert.equal(propertyRows(typeShape, contextual?.elements[1]?.type)[0]?.bindingPattern === synthetic.bindingPattern, true);
  const [authored] = propertyRows(typeShape, actual?.elements[1]?.type);
  assert.ok(authored);
  assert.equal(ast.is.IsPropertyAssignment(checker.getSymbolValueDeclaration(authored.symbol)), true);
  assert.equal(authored.bindingPattern, undefined);
});

for (const checkers of [1, 4]) test(`the conditional query reads only owned native operands and branches with ${checkers} checkers`, () => {
  const files = { "/src/core.d.ts": testCoreDeclarations,
    "/src/index.ts": 'export type Choose<T> = T extends false ? "done" : "next";'
      + "export type Unwrap<T> = T extends readonly (infer Item)[] ? Item : never;"
      + "export type Closed = true extends true ? true : false;"
      + 'export type Indexed<Depth extends number> = { done: false; recur: true }[Depth extends -1 ? "done" : "recur"];',
    "/src/one.ts": "export const other=true;", "/src/two.ts": "export const other=false;" };
  const session = createCompilerSessionFromFiles({ currentDirectory: "/src", files, rootFiles: Object.keys(files),
    compilerOptions: { ...testNoLibCompilerOptions, checkers } });
  assert.equal(session.program?.compilerCheckerPool?.checkers.length, checkers);
  const checked = session.checkSource();
  const file = checked.getSourceFile("/src/index.ts");
  assert.ok(file);
  const { ast, checker, typeShape } = checked.getSourceFileQueries(file);
  const [choose, unwrap, closed, indexed] = findNodes(file, ast.children, ast.is.IsConditionalTypeNode);
  assert.ok(choose && unwrap && closed && indexed);
  const syntax = ast.as.AsConditionalTypeNode(choose);
  assert.ok(syntax);
  const chosen = checker.getTypeFromTypeNode(choose)?.type;
  assert.ok(chosen);
  const native = Type_AsConditionalType(chosen);
  assert.ok(native);
  assert.equal(native.resolvedTrueType, undefined);
  assert.equal(native.resolvedFalseType, undefined);
  const authoredTrue = checker.getTypeFromTypeNode(syntax.TrueType)?.type;
  const authoredFalse = checker.getTypeFromTypeNode(syntax.FalseType)?.type;
  assert.ok(authoredTrue && authoredFalse);
  const answer = typeShape.getConditionalComponents(chosen);
  assert.ok(answer);
  assert.equal(answer.declaration === choose, true);
  assert.equal(answer.checkType === checker.getTypeFromTypeNode(syntax.CheckType)?.type, true);
  assert.equal(answer.extendsType === checker.getTypeFromTypeNode(syntax.ExtendsType)?.type, true);
  assert.equal(answer.distributive, true);
  assert.equal(answer.inferParameters.length, 0);
  assert.equal(answer.application, null);
  assert.equal(answer.trueBranch?.kind, "invariant-atom");
  assert.equal(answer.falseBranch?.kind, "invariant-atom");
  assert.equal(answer.trueBranch?.type === authoredTrue, true);
  assert.equal(answer.falseBranch?.type === authoredFalse, true);
  assert.equal(typeShape.getConditionalComponents({ ...chosen }) === undefined, true);
  assert.equal(native.resolvedTrueType, undefined);
  assert.equal(native.resolvedFalseType, undefined);

  const indexedType = checker.getTypeFromTypeNode(ast.parent(indexed))?.type;
  const installed = typeShape.getIndexedAccessComponents(indexedType);
  assert.ok(installed);
  assert.equal(typeShape.getTypeReferenceTarget(indexedType), undefined);
  assert.equal(typeShape.getTypeReferenceTarget(chosen), undefined);
  const ready = typeShape.getConditionalComponents(installed?.indexType);
  assert.ok(ready);
  assert.equal(ready.declaration === indexed, true);
  assert.equal(ready.trueBranch?.kind, "completed");
  assert.equal(ready.falseBranch?.kind, "completed");
  assert.equal(typeShape.getStringLiteralTypeValue(ready.trueBranch?.type), "done");
  assert.equal(typeShape.getStringLiteralTypeValue(ready.falseBranch?.type), "recur");

  const unwrapped = typeShape.getConditionalComponents(checker.getTypeFromTypeNode(unwrap)?.type);
  assert.ok(unwrapped);
  assert.equal(unwrapped.declaration === unwrap, true);
  assert.notEqual(unwrapped.trueBranch?.kind, "invariant-atom");
  const [inference] = findNodes(unwrap, ast.children, ast.is.IsInferTypeNode);
  const parameter = ast.as.AsInferTypeNode(inference)?.TypeParameter;
  assert.ok(parameter);
  const [binder] = unwrapped.inferParameters;
  assert.equal(unwrapped.inferParameters.length, 1);
  assert.equal(checker.getSymbolDeclarations(checker.getTypeSymbol(binder))[0] === parameter, true);
  assert.equal(typeShape.getConditionalComponents(checker.getTypeFromTypeNode(closed)?.type), undefined);
  assert.equal(checkedQueries("export const ready = 1;").typeShape.getConditionalComponents(chosen), undefined);
});

for (const checkers of [1, 4]) test(`selected conditional components retain the original outer arguments with ${checkers} checkers`, () => {
  const files = { "/src/core.d.ts": testCoreDeclarations,
    "/src/index.ts": `type Select<Item, Depth> = {
      done: Item;
      recur: Item extends readonly (infer Inner)[] ? Inner : Depth;
    }[Depth extends false ? "done" : "recur"];
    export type Chosen<Actual, Count> = Select<Actual, Count>;`,
    "/src/one.ts": "export const other=true;", "/src/two.ts": "export const other=false;" };
  const session = createCompilerSessionFromFiles({ currentDirectory: "/src", files, rootFiles: Object.keys(files),
    compilerOptions: { ...testNoLibCompilerOptions, checkers } });
  assert.equal(session.program?.compilerCheckerPool?.checkers.length, checkers);
  const checked = session.checkSource();
  const file = checked.getSourceFile("/src/index.ts");
  assert.ok(file);
  const { ast, checker, typeShape } = checked.getSourceFileQueries(file);
  const [select, chosen] = findNodes(file, ast.children, ast.is.IsTypeAliasDeclaration);
  const source = checker.getTypeFromTypeNode(ast.typeNode(select))?.type;
  const applied = checker.getTypeFromTypeNode(ast.typeNode(chosen))?.type;
  const indexed = typeShape.getIndexedAccessComponents(applied);
  assert.ok(indexed);
  const selected = propertyRows(typeShape, indexed.objectType).find(property => property.name === "recur")?.type;
  const data = Type_AsConditionalType(selected);
  const original = propertyRows(typeShape, typeShape.getIndexedAccessComponents(source)?.objectType)
    .find(property => property.name === "recur")?.type;
  assert.ok(selected && data && original);
  assert.equal(selected === original, false);
  const trueType = data.resolvedTrueType;
  const falseType = data.resolvedFalseType;
  const answer = typeShape.getConditionalComponents(selected);
  const binding = answer?.application;
  assert.ok(binding);
  const [actual, count] = binding;
  assert.ok(actual && count);
  assert.equal(binding.length, 2);
  assert.equal(actual.argument === answer.checkType, true);
  assert.deepEqual(binding.map(row => [ast.text(ast.name(row.declaration)), checker.typeToString(row.argument)]),
    [["Item", "Actual"], ["Depth", "Count"]]);
  assert.equal(binding.some(row => row.parameter === answer.inferParameters[0]), false);
  assert.equal(typeShape.getConditionalComponents(original)?.application, null);
  assert.equal(typeShape.getConditionalComponents({ ...selected }) === undefined, true);
  assert.equal(data.resolvedTrueType === trueType && data.resolvedFalseType === falseType, true);
});

test("type-shape symbol query distinguishes exact symbol-like source types", () => {
  const source = checkedQueries(`
    declare const ordinary: symbol;
    declare const unique: unique symbol;
    declare const text: string;
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const typeOf = (name: string) => {
    const identifier = identifiers.find((node) => source.ast.text(node) === name);
    assert.ok(identifier !== undefined);
    return source.checker.getTypeAtLocation(identifier)?.type;
  };

  assert.equal(source.typeShape.isSymbolLike(typeOf("ordinary")), true);
  assert.equal(source.typeShape.isSymbolLike(typeOf("unique")), true);
  assert.equal(source.typeShape.isSymbolLike(typeOf("text")), false);
});

test("type-shape tuple evidence retains exact authored parameter declarations", () => {
  const source = checkedQueries(`
    type ArgumentTuple<T> = T extends (...args: infer P) => unknown ? P : never;
    function format(value: number, suffix?: string): string { return suffix ?? ""; }
    declare const arguments_: ArgumentTuple<typeof format>;
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const arguments_ = identifiers.find((node) =>
    source.ast.text(node) === "arguments_"
  );
  assert.ok(arguments_ !== undefined);

  const tuple = source.typeShape.getTupleInfo(
    source.checker.getTypeAtLocation(arguments_)?.type,
  );
  assert.deepEqual(
    tuple?.elements.map((element) => ({
      type: source.checker.typeToString(element.type),
      elementKind: element.elementKind,
      declarationKind: source.ast.kindName(element.declaration),
      declarationName: source.ast.text(source.ast.name(element.declaration)),
    })),
    [
      {
        type: "number",
        elementKind: "required",
        declarationKind: "KindParameter",
        declarationName: "value",
      },
      {
        type: "string | undefined",
        elementKind: "optional",
        declarationKind: "KindParameter",
        declarationName: "suffix",
      },
    ],
  );
});

test("the inference barrier exposes its base and original operand, not a branch constraint", () => {
  const source = checkedQueries(`
    type NoInfer<T> = intrinsic;
    function choose<T>(value: T, fallback: NoInfer<T>): T { return value; }
    function plain(value: NoInfer<number>): number { return value; }
    namespace Local { type NoInfer<T> = T; export let shadow: NoInfer<number>; }
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const fallback = identifiers.find((node) => source.ast.text(node) === "fallback");
  assert.ok(fallback !== undefined);

  const substitution = source.checker.getTypeAtLocation(fallback)?.type;
  assert.ok(substitution !== undefined);
  const components = source.typeShape.getSubstitutionComponents(substitution);
  assert.ok(components?.kind === "no-infer");
  assert.equal(source.typeShape.typeToString(components.base), "T");
  assert.equal("constraint" in components, false);
  assert.equal(source.typeShape.getSubstitutionComponents({ ...substitution }), undefined);
  assert.equal(source.typeShape.getSubstitutionComponents(components.base), undefined);
  const references = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsTypeReferenceNode)
    .filter(node => source.ast.text(source.ast.as.AsTypeReferenceNode(node)?.TypeName) === "NoInfer");
  assert.equal(references.length, 3);
  for (const [index, reference] of references.entries()) {
    assert.ok(reference !== undefined);
    const actual = source.typeShape.getTypeFromTypeNode(reference)?.type;
    assert.ok(actual !== undefined);
    assert.equal(source.typeShape.isNoInferApplication(reference, actual), index < 2);
    assert.equal(source.typeShape.isNoInferApplication(reference, { ...actual }), false);
    assert.equal(source.typeShape.isNoInferApplication({ ...reference }, actual), false);
  }
});

test("type-shape separates the real keyof target from the substituted branch parameter", () => {
  const text = "type Selected<T, P> = P extends keyof T ? T[P] : never;";
  const { checker, typeShape, ast, sourceFile } = checkedQueries(text);
  const [key] = findNodes(sourceFile, ast.children, ast.is.IsTypeOperatorNode);
  const [access] = findNodes(sourceFile, ast.children, ast.is.IsIndexedAccessTypeNode);
  const keys = typeShape.getTypeFromTypeNode(key)?.type;
  const indexed = typeShape.getIndexedAccessComponents(typeShape.getTypeFromTypeNode(access)?.type);
  assert.ok(keys !== undefined && indexed !== undefined);
  const target = typeShape.getKeyOfComponents(keys);
  const narrowed = typeShape.getSubstitutionComponents(indexed.indexType);
  assert.ok(target !== undefined && narrowed?.kind === "constrained");
  assert.equal(target.target === indexed.objectType, true);
  assert.equal(target.indexFlags, IndexFlagsNone);
  assert.equal(narrowed.constraint === keys, true);
  assert.equal(typeShape.typeToString(narrowed.base), "P");
  assert.equal(typeShape.getKeyOfComponents(narrowed.base), undefined);
  assert.equal(typeShape.getSubstitutionComponents(keys), undefined);
  assert.equal(typeShape.getKeyOfComponents({ ...keys }), undefined);
  assert.equal(typeShape.getSubstitutionComponents({ ...indexed.indexType }), undefined);
  const foreign = checkedQueries(text).typeShape;
  assert.equal(foreign.getKeyOfComponents(keys), undefined);
  assert.equal(foreign.getSubstitutionComponents(indexed.indexType), undefined);
  assert.equal(checker.getTypeAtLocation(key)?.type === keys, true);
});

test("type-shape retains the owned template-literal constraint of a mapped tuple key", () => {
  const text = "type Resolved<T extends readonly unknown[]> = { [P in keyof T]: T[P] };";
  const { typeShape, ast, sourceFile } = checkedQueries(text);
  const [access] = findNodes(sourceFile, ast.children, ast.is.IsIndexedAccessTypeNode);
  const indexed = typeShape.getIndexedAccessComponents(typeShape.getTypeFromTypeNode(access)?.type);
  assert.ok(indexed !== undefined);
  const selected = typeShape.getSubstitutionComponents(indexed.indexType);
  assert.ok(selected?.kind === "constrained");
  const operands = typeShape.getUnionOrIntersectionTypes(selected.constraint);
  const [number, numericText] = operands;
  assert.equal(operands.length, 2);
  assert.equal(typeShape.isNumberLike(number), true);
  const pattern = typeShape.getTemplateLiteralComponents(numericText);
  assert.ok(pattern !== undefined);
  assert.deepEqual(pattern.texts, ["", ""]);
  assert.equal(pattern.types.length, 1);
  assert.equal(pattern.types[0] === number, true);
  assert.equal(typeShape.getTemplateLiteralComponents(number), undefined);
  assert.ok(numericText !== undefined);
  assert.equal(typeShape.getTemplateLiteralComponents({ ...numericText }), undefined);
  assert.equal(checkedQueries(text).typeShape.getTemplateLiteralComponents(numericText), undefined);
});

test("type-shape signature evidence expands inferred tuple-rest parameters exactly", () => {
  const source = checkedQueries(`
    type ThisParameterType<T> = T extends (this: infer U, ...args: never) => any ? U : unknown;
    type OmitThisParameter<T> = unknown extends ThisParameterType<T>
      ? T
      : T extends (...args: infer A) => infer R
        ? (...args: A) => R
        : T;
    interface Receiver { value: number }
    type Bound = (this: Receiver, delta: number) => number;
    declare const detached: OmitThisParameter<Bound>;
    type Generic<T> = (this: Receiver, value: T) => T;
    declare const applied: OmitThisParameter<Generic<string>>;
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const detached = identifiers.find((node) => source.ast.text(node) === "detached");
  assert.ok(detached !== undefined);
  const signatures = source.typeShape.getCallSignatures(
    source.checker.getTypeAtLocation(detached)?.type,
  );
  assert.equal(signatures.length, 1);
  const parameters = source.typeShape.getSignatureParameterInfos(signatures[0]);
  assert.deepEqual(parameters.map((parameter) => ({
    sourceName: source.checker.getSymbolName(parameter.sourceSymbol),
    type: source.typeShape.typeToString(parameter.type),
    parameterKind: parameter.parameterKind,
    declarationName: source.ast.text(source.ast.name(parameter.declaration)),
    originalTypeSource: parameter.typeSource !== undefined && parameter.typeSource === source.ast.typeNode(parameter.declaration),
  })), [{
    sourceName: "args",
    type: "number",
    parameterKind: "required",
    declarationName: "delta",
    originalTypeSource: true,
  }]);
  const applied = identifiers.find((node) => source.ast.text(node) === "applied");
  assert.ok(applied !== undefined);
  const [signature] = source.typeShape.getCallSignatures(source.checker.getTypeAtLocation(applied)?.type);
  const [slot] = source.typeShape.getSignatureParameterInfos(signature);
  assert.ok(slot !== undefined);
  assert.equal(source.typeShape.typeToString(slot.type), "string");
  assert.equal(source.ast.text(source.ast.name(slot.declaration)), "value");
  assert.equal(slot.typeSource, undefined);
});

test("type-shape signature evidence preserves unexpanded array-rest ownership", () => {
  const source = checkedQueries(`
    type Rest = (prefix: string, ...flags: boolean[]) => boolean;
    declare const rest: Rest;
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const rest = identifiers.find((node) => source.ast.text(node) === "rest");
  assert.ok(rest !== undefined);
  const signatures = source.typeShape.getCallSignatures(
    source.checker.getTypeAtLocation(rest)?.type,
  );
  assert.equal(signatures.length, 1);
  const parameters = source.typeShape.getSignatureParameterInfos(signatures[0]);
  assert.deepEqual(parameters.map((parameter) => ({
    sourceName: source.checker.getSymbolName(parameter.sourceSymbol),
    type: source.typeShape.typeToString(parameter.type),
    parameterKind: parameter.parameterKind,
    declarationName: source.ast.text(source.ast.name(parameter.declaration)),
  })), [{
    sourceName: "prefix",
    type: "string",
    parameterKind: "required",
    declarationName: "prefix",
  }, {
    sourceName: "flags",
    type: "boolean[]",
    parameterKind: "rest",
    declarationName: "flags",
  }]);
});

test("open rest tuples retain one actual formal with every sequence segment", () => {
  const source = checkedQueries(`
    declare function both<Left extends readonly unknown[], Right extends readonly unknown[]>(...args: [...Left, ...Right]): void;
    declare function anchored<Middle extends readonly unknown[]>(...args: [start: string, ...Middle, end: boolean]): void;
  `);
  const declarations = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsFunctionDeclaration);
  assert.equal(declarations.length, 2);
  for (const [position, declaration] of declarations.entries()) {
    const signature = source.checker.getSignatureFromDeclaration(declaration);
    assert.ok(signature);
    const result = source.typeShape.acquireSignatureParameters(signature, () => null);
    assert.ok(result.kind === "complete");
    assert.equal(result.value.length, 1);
    const [formal] = result.value;
    assert.ok(formal);
    assert.equal(formal.parameterKind, "rest");
    assert.equal(formal.sourceSymbol === signature.parameters[0], true);
    assert.equal(formal.declaration !== undefined && source.ast.parent(formal.declaration) === declaration, true);
    const tuple = source.typeShape.getTupleInfo(formal.type);
    assert.deepEqual(tuple?.elements.map(slot => slot.elementKind),
      position === 0 ? ["variadic", "variadic"] : ["required", "variadic", "required"]);
  }
});

test("bounded signature acquisition owns every actual expanded formal and the original refusal", () => {
  const text = "declare function read(prefix: string, ...rest: [value: boolean, count?: number]): boolean;";
  const open = () => {
    const source = checkedQueries(text);
    const [declaration] = findNodes(source.sourceFile, source.ast.children, source.ast.is.IsFunctionDeclaration);
    const signature = source.checker.getSignatureFromDeclaration(declaration);
    assert.ok(signature);
    return { source, signature };
  };
  const actual = open();
  const charges: [cost: "work" | "retained", units: number][] = [];
  const result = actual.source.typeShape.acquireSignatureParameters(actual.signature, (cost, units) => {
    charges.push([cost, units]);
    return null;
  });
  assert.equal(result.kind, "complete");
  if (result.kind !== "complete") assert.fail("The exact effective inventory was not acquired.");
  assert.equal(Object.isFrozen(result.value), true);
  assert.deepEqual(result.value.map(row => [actual.source.ast.text(actual.source.ast.name(row.declaration)),
    row.parameterKind, row.acceptsOmission]), [
    ["prefix", "required", false], ["value", "required", false], ["count", "optional", true],
  ]);
  assert.equal(result.value[0]?.sourceSymbol === actual.signature.parameters[0], true);
  assert.equal(result.value[1]?.sourceSymbol === actual.signature.parameters[1], true);
  assert.equal(result.value[2]?.sourceSymbol === actual.signature.parameters[1], true);
  const original = { reason: "original acquisition refusal" };
  for (const [cut, expected] of charges.entries()) {
    const trial = open();
    let reached = 0;
    const refused = trial.source.typeShape.acquireSignatureParameters(trial.signature, (cost, units) => {
      if (reached++ !== cut) return null;
      assert.deepEqual([cost, units], expected, `cut ${cut}`);
      return original;
    });
    assert.equal(reached, cut + 1);
    assert.equal(refused.kind === "refused" && refused.stop === original, true);
  }
  const foreign = open();
  assert.equal(foreign.source.typeShape.acquireSignatureParameters(actual.signature,
    () => assert.fail("a foreign signature cannot reach native admission")).kind, "unavailable");
});

test("type-shape signature evidence preserves checker-selected optionality", () => {
  const source = checkedQueries(`
    type Optional = (required: number, optional?: string) => void;
    declare const optionalCallable: Optional;
    function defaultedCallable(required: number, initialized = "value"): void {}
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const callableNames = ["optionalCallable", "defaultedCallable"] as const;
  const parameterKinds = callableNames.map((name) => {
    const callable = identifiers.find((node) => source.ast.text(node) === name);
    assert.ok(callable !== undefined);
    const signatures = source.typeShape.getCallSignatures(
      source.checker.getTypeAtLocation(callable)?.type,
    );
    assert.equal(signatures.length, 1);
    return source.typeShape.getSignatureParameterInfos(signatures[0]).map(
      (parameter) => parameter.parameterKind,
    );
  });
  assert.deepEqual(parameterKinds, [
    ["required", "optional"],
    ["required", "optional"],
  ]);
});

test("type-shape property information preserves effective mapped modifiers", () => {
  const source = checkedQueries(`
    type Source = { readonly id?: number; name: string };
    type Normalized<T> = { -readonly [K in keyof T]-?: T[K] };
    declare function acceptOpen<T>(openValue: Normalized<T>): void;
    declare const sourceValue: Source;
    declare const normalizedValue: Normalized<Source>;
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const sourceValue = identifiers.find((node) => source.ast.text(node) === "sourceValue");
  const openValue = identifiers.find((node) => source.ast.text(node) === "openValue");
  const normalizedValue = identifiers.find((node) => source.ast.text(node) === "normalizedValue");
  assert.ok(sourceValue !== undefined);
  assert.ok(openValue !== undefined);
  assert.ok(normalizedValue !== undefined);

  const sourceProperties = propertyRows(source.typeShape,
    source.checker.getTypeAtLocation(sourceValue)?.type,
  );
  const normalizedProperties = propertyRows(source.typeShape,
    source.checker.getTypeAtLocation(normalizedValue)?.type,
  );
  assert.equal(
    source.typeShape.couldContainTypeVariables(
      source.checker.getTypeAtLocation(openValue)?.type,
    ),
    true,
  );
  assert.deepEqual(
    normalizedProperties.map((property) =>
      property.rootSymbols.map((symbol) => source.checker.getSymbolName(symbol))
    ),
    [["id"], ["name"]],
  );
  assert.equal(
    source.typeShape.couldContainTypeVariables(
      source.checker.getTypeAtLocation(normalizedValue)?.type,
    ),
    false,
  );
  assert.deepEqual(
    sourceProperties.map(({ name, optional, readonly, type }) => ({
      name,
      optional,
      readonly,
      type: source.checker.typeToString(type),
    })),
    [
      { name: "id", optional: true, readonly: true, type: "number | undefined" },
      { name: "name", optional: false, readonly: false, type: "string" },
    ],
  );
  assert.deepEqual(
    normalizedProperties.map(({ name, optional, readonly, type }) => ({
      name,
      optional,
      readonly,
      type: source.checker.typeToString(type),
    })),
    [
      { name: "id", optional: false, readonly: false, type: "number" },
      { name: "name", optional: false, readonly: false, type: "string" },
    ],
  );
});

test("type-shape property information preserves private display names and instantiated types", () => {
  const source = checkedQueries(`
    class Box<T> {
      #value!: T;
      value!: T;
    }
    declare const box: Box<string>;
  `);
  const identifiers = findNodes(
    source.sourceFile,
    source.ast.children,
    source.ast.is.IsIdentifier,
  );
  const box = identifiers.find((node) => source.ast.text(node) === "box");
  assert.ok(box !== undefined);

  const properties = propertyRows(source.typeShape,
    source.checker.getTypeAtLocation(box)?.type,
  );
  assert.deepEqual(
    properties.map(({ name, type }) => ({
      name,
      type: source.checker.typeToString(type),
    })),
    [
      { name: "#value", type: "string" },
      { name: "value", type: "string" },
    ],
  );
});

test("a synthetic class prototype retains its actual class, never an authored property of the same spelling", () => {
  const { sourceFile, ast, checker, typeShape } = checkedQueries(`
    interface Box { field: boolean; }
    class Box { field = true; }
    const constructorValue = Box;
    const objectValue = { prototype: false };
  `);
  const [declaration] = findNodes(sourceFile, ast.children, ast.is.IsClassDeclaration);
  assert.ok(declaration);
  const nodes = findNodes(sourceFile, ast.children, ast.is.IsIdentifier);
  const prototypeOf = (name: string) => {
    const use = nodes.find(node => ast.text(node) === name);
    assert.ok(use);
    const type = checker.getTypeAtLocation(use)?.type;
    assert.ok(type);
    return propertyRows(typeShape, type).find(row => row.name === "prototype");
  };
  const synthetic = prototypeOf("constructorValue");
  assert.ok(synthetic);
  assert.equal(synthetic.classPrototype === declaration, true);
  assert.equal(checker.getSymbolValueDeclaration(synthetic.symbol), undefined);
  const authored = prototypeOf("objectValue");
  assert.ok(authored);
  assert.equal(authored.classPrototype, undefined);
  assert.equal(ast.is.IsPropertyAssignment(checker.getSymbolValueDeclaration(authored.symbol)), true);
});

function checkedQueries(sourceText: string, strictNullChecks?: true): SourceFileQueries {
  const session = createCompilerSessionFromFiles({
    currentDirectory: "/src",
    rootFiles: ["/src/core.d.ts", "/src/index.ts"],
    files: {
      "/src/core.d.ts": testCoreDeclarations,
      "/src/index.ts": sourceText,
    },
    compilerOptions: strictNullChecks === undefined ? testNoLibCompilerOptions : { ...testNoLibCompilerOptions, strictNullChecks },
  });
  const checked = session.checkSource();
  assert.equal(checked.diagnostics.length, 0);
  assert.equal(checked.extensionDiagnostics.length, 0);
  const sourceFile = checked.getSourceFile("/src/index.ts");
  assert.ok(sourceFile !== undefined, "Expected checked source file /src/index.ts.");
  return checked.getSourceFileQueries(sourceFile);
}
