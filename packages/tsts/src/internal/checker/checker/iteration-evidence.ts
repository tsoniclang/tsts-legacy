import type { GoPtr } from "../../../go/compat.js";
import type { Node } from "../../ast/spine.js";
import type { Symbol } from "../../ast/symbol.js";
import { admitNativeChecker } from "../resource-admission.js";
import type { Signature, Type } from "../types.js";
import { Type_Target, TypeFlagsNever } from "../types.js";
import type { Checker, IterationTypes } from "./state.js";

export const sourceIterationEvidenceLimits = Object.freeze({
  maxUnionAlternatives: 4_096,
  maxUnionDepth: 64,
});

export interface ExtensionSelectedIterationTypes {
  readonly yieldType: GoPtr<Type>;
  readonly returnType: GoPtr<Type>;
  readonly nextType: GoPtr<Type>;
}

interface ExtensionSelectedIterationProtocolBase {
  readonly sourceIterableType: Type;
  readonly iterationTypes: ExtensionSelectedIterationTypes;
}

export type ExtensionSelectedIterationProtocol =
  | ExtensionSelectedIterationProtocolBase & {
      readonly resolutionKind: "known-iterable-instantiation";
      readonly iterableTargetType: Type;
      readonly iterableSymbol: GoPtr<Symbol>;
      readonly iterableValueDeclaration: GoPtr<Node>;
      readonly iterableDeclarations: readonly GoPtr<Node>[];
      readonly iteratorMethodSymbol?: never;
      readonly iteratorMethodValueDeclaration?: never;
      readonly iteratorMethodDeclarations?: never;
      readonly iteratorMethodType?: never;
      readonly iteratorType?: never;
    }
  | ExtensionSelectedIterationProtocolBase & {
      readonly resolutionKind: "selected-iterator-member";
      readonly iteratorMethodSymbol: Symbol;
      readonly iteratorMethodValueDeclaration: GoPtr<Node>;
      readonly iteratorMethodDeclarations: readonly GoPtr<Node>[];
      readonly iteratorMethodType: Type;
      readonly iteratorType: Type;
      readonly iterableTargetType?: never;
      readonly iterableSymbol?: never;
      readonly iterableValueDeclaration?: never;
      readonly iterableDeclarations?: never;
    };

export interface CheckedIteratorCall {
  readonly receiverType: Type;
  readonly declaringApplication: Type | null;
  readonly symbol: Symbol;
  readonly memberDeclaration: Node;
  readonly declaration: Node;
  readonly signature: Signature;
  readonly resultType: Type;
}

export interface CheckedIteratorRead {
  readonly symbol: Symbol;
  readonly declaration: Node;
  readonly type: Type;
}

export interface CheckedIteratorResultArm {
  readonly type: Type;
  readonly done: { readonly kind: "absent" }
    | { readonly kind: "read"; readonly member: CheckedIteratorRead; readonly optional: boolean };
  readonly mayComplete: boolean;
  readonly value: CheckedIteratorRead | null;
}

export type CheckedIteratorClose =
  | { readonly kind: "none" }
  | { readonly kind: "required" | "optional"; readonly call: CheckedIteratorCall };

export type CheckedSynchronousIteratorExecution =
  | { readonly kind: "type-only" }
  | { readonly kind: "unavailable"; readonly role: "acquire" | "next" | "result" | "close" }
  | {
      readonly kind: "selected";
      readonly acquire: CheckedIteratorCall;
      readonly next: CheckedIteratorCall;
      readonly resultArms: readonly [CheckedIteratorResultArm, ...CheckedIteratorResultArm[]];
      readonly close: CheckedIteratorClose;
    };

export type ExtensionForOfAtomicIterationMechanism =
  | {
      readonly kind: "synchronous-iterator-protocol";
      readonly sourceIterableType: Type;
      readonly protocol: ExtensionSelectedIterationProtocol;
      readonly execution: CheckedSynchronousIteratorExecution;
    }
  | {
      readonly kind: "array-like-index";
      readonly sourceIterableType: Type;
      readonly selectedIndexType: Type;
    }
  | {
      readonly kind: "string-code-unit-index";
      readonly sourceIterableType: Type;
    }
  | {
      readonly kind: "untyped-dynamic-iteration";
      readonly sourceIterableType: Type;
    };

export type ExtensionForAwaitOfAtomicIterationMechanism =
  | {
      readonly kind: "asynchronous-iterator-protocol";
      readonly sourceIterableType: Type;
      readonly protocol: ExtensionSelectedIterationProtocol;
    }
  | {
      readonly kind: "synchronous-iterator-adapted-to-async";
      readonly sourceIterableType: Type;
      readonly protocol: ExtensionSelectedIterationProtocol;
    }
  | {
      readonly kind: "array-like-index-adapted-to-async";
      readonly sourceIterableType: Type;
      readonly selectedIndexType: Type;
    }
  | {
      readonly kind: "string-code-unit-index-adapted-to-async";
      readonly sourceIterableType: Type;
    }
  | {
      readonly kind: "untyped-dynamic-iteration";
      readonly sourceIterableType: Type;
    };

export type ExtensionForOfIterationMechanism =
  | ExtensionForOfAtomicIterationMechanism
  | {
      readonly kind: "union";
      readonly alternatives: readonly [ExtensionForOfAtomicIterationMechanism, ...ExtensionForOfAtomicIterationMechanism[]];
    };

export type ExtensionForAwaitOfIterationMechanism =
  | ExtensionForAwaitOfAtomicIterationMechanism
  | {
      readonly kind: "union";
      readonly alternatives: readonly [ExtensionForAwaitOfAtomicIterationMechanism, ...ExtensionForAwaitOfAtomicIterationMechanism[]];
    };

export type ExtensionCheckedIterationSelection =
  | {
      readonly subject: { readonly kind: "for-in"; readonly node: Node };
      readonly iterationKind: "for-in";
      readonly sourceIterableType: Type;
      readonly sourceElementType: Type;
      readonly mechanism: {
        readonly kind: "property-key-enumeration";
      };
    }
  | {
      readonly subject: { readonly kind: "for-of"; readonly node: Node; readonly expression: Node };
      readonly iterationKind: "for-of";
      readonly sourceIterableType: Type;
      readonly sourceElementType: Type;
      readonly mechanism: ExtensionForOfIterationMechanism;
    }
  | {
      readonly subject: { readonly kind: "for-of"; readonly node: Node; readonly expression: Node };
      readonly iterationKind: "for-await-of";
      readonly sourceIterableType: Type;
      readonly sourceElementType: Type;
      readonly mechanism: ExtensionForAwaitOfIterationMechanism;
    }
  | {
      readonly subject: { readonly kind: "spread"; readonly node: Node };
      readonly sourceIterableType: Type;
      readonly sourceElementType: Type;
      readonly iterationKind?: never;
      readonly mechanism?: never;
    };

export interface ExtensionCheckedIterationResult {
  readonly elementType: Type;
  readonly selection: ExtensionCheckedIterationSelection | undefined;
}

export interface CompletedForOfSource {
  readonly expression: Node;
  readonly iterationKind: "for-of" | "for-await-of";
  readonly sourceIterableType: Type;
  readonly sourceElementType: Type;
  selection?: ExtensionCheckedIterationSelection;
}

export type PromiseResolution =
  | { readonly kind: "native-promise"; readonly argument: Type }
  | { readonly kind: "thenable"; readonly argument: Type; readonly member: Symbol; readonly method: Signature;
    readonly callbackType: Type; readonly callback: Signature }
  | { readonly kind: "unselected"; readonly argument: Type };

export interface CompletedAwaitSource {
  readonly expression: Node;
  readonly operandType: Type;
  readonly completion: Type;
  readonly route: "immediate" | Exclude<PromiseResolution, { readonly kind: "unselected" }>;
}

export interface CompletedYieldSource {
  readonly declaration: Node;
  readonly expression: GoPtr<Node>;
  readonly delegatedWith: Type | null;
  readonly operandType: Type;
  readonly sourceYieldType: Type;
  readonly sourceResumeType: Type;
}

export interface ExtensionCheckedYieldStarResult {
  readonly sourceIterableType: Type;
  readonly iterationTypes: ExtensionSelectedIterationTypes;
  readonly mechanism:
    | ExtensionForOfIterationMechanism
    | ExtensionForAwaitOfIterationMechanism;
}

export function freezeExtensionCheckedIterationSelection(
  checker: GoPtr<Checker>,
  selection: ExtensionCheckedIterationSelection,
): ExtensionCheckedIterationSelection {
  switch (selection.iterationKind) {
    case undefined:
      break;
    case "for-in":
      Object.freeze(selection.mechanism);
      break;
    case "for-of":
      freezeForOfIterationMechanism(checker, selection.mechanism);
      break;
    case "for-await-of":
      freezeForAwaitOfIterationMechanism(checker, selection.mechanism);
      break;
  }
  Object.freeze(selection.subject);
  return Object.freeze(selection);
}

export function freezeExtensionCheckedYieldStarResult(
  checker: GoPtr<Checker>,
  result: ExtensionCheckedYieldStarResult,
  asynchronous: boolean,
): ExtensionCheckedYieldStarResult {
  if (asynchronous) freezeForAwaitOfIterationMechanism(checker, result.mechanism as ExtensionForAwaitOfIterationMechanism);
  else freezeForOfIterationMechanism(checker, result.mechanism as ExtensionForOfIterationMechanism);
  Object.freeze(result.iterationTypes);
  return Object.freeze(result);
}

export interface ExtensionIterationSelectionBudget {
  remainingUnionAlternatives: number;
  exhausted: boolean;
}

export interface ExtensionIterationProtocolSelectionCapture {
  readonly checker: GoPtr<Checker>;
  readonly executable: boolean;
  readonly budget: ExtensionIterationSelectionBudget;
  mechanism: ExtensionForOfIterationMechanism | ExtensionForAwaitOfIterationMechanism | undefined;
}

type ExtensionIterationAtomicMechanism =
  | ExtensionForOfAtomicIterationMechanism
  | ExtensionForAwaitOfAtomicIterationMechanism;

function hasIterationTypes(iterationTypes: IterationTypes): boolean {
  return iterationTypes.yieldType !== undefined
    || iterationTypes.returnType !== undefined
    || iterationTypes.nextType !== undefined;
}

function snapshotIterationTypes(iterationTypes: IterationTypes): ExtensionSelectedIterationTypes {
  return {
    yieldType: iterationTypes.yieldType,
    returnType: iterationTypes.returnType,
    nextType: iterationTypes.nextType,
  };
}

export function extensionIterationTypesMatch(left: IterationTypes, right: IterationTypes): boolean {
  return left.yieldType === right.yieldType
    && left.returnType === right.returnType
    && left.nextType === right.nextType;
}

export function captureKnownIterableInstantiation(
  capture: ExtensionIterationProtocolSelectionCapture,
  sourceIterableType: GoPtr<Type>,
  iterationTypes: IterationTypes,
  execution: CheckedSynchronousIteratorExecution,
): void {
  if (sourceIterableType === undefined || !hasIterationTypes(iterationTypes)) {
    return;
  }
  const iterableTargetType = Type_Target(sourceIterableType);
  if (iterableTargetType === undefined) {
    return;
  }
  admitNativeChecker(capture.checker, "work");
  const iterableSymbol = iterableTargetType.symbol;
  const declarations = captureIterationDeclarations(capture.checker, iterableSymbol);
  admitNativeChecker(capture.checker, "work");
  const valueDeclaration = iterableSymbol?.ValueDeclaration;
  admitNativeChecker(capture.checker, "retained", 3);
  const protocol: ExtensionSelectedIterationProtocol = {
    resolutionKind: "known-iterable-instantiation",
    sourceIterableType,
    iterationTypes: snapshotIterationTypes(iterationTypes),
    iterableTargetType,
    iterableSymbol,
    iterableValueDeclaration: valueDeclaration,
    iterableDeclarations: declarations,
  };
  capture.mechanism = {
    kind: "synchronous-iterator-protocol",
    sourceIterableType,
    protocol,
    execution,
  };
}

export function captureSelectedIteratorMember(
  capture: ExtensionIterationProtocolSelectionCapture,
  sourceIterableType: GoPtr<Type>,
  iteratorMethodSymbol: GoPtr<Symbol>,
  iteratorMethodType: GoPtr<Type>,
  iteratorType: GoPtr<Type>,
  iterationTypes: IterationTypes,
  execution: CheckedSynchronousIteratorExecution,
): void {
  if (sourceIterableType === undefined
    || iteratorMethodSymbol === undefined
    || iteratorMethodType === undefined
    || iteratorType === undefined
    || !hasIterationTypes(iterationTypes)) {
    return;
  }
  const declarations = captureIterationDeclarations(capture.checker, iteratorMethodSymbol);
  admitNativeChecker(capture.checker, "work");
  const valueDeclaration = iteratorMethodSymbol.ValueDeclaration;
  admitNativeChecker(capture.checker, "retained", 3);
  const protocol: ExtensionSelectedIterationProtocol = {
    resolutionKind: "selected-iterator-member",
    sourceIterableType,
    iterationTypes: snapshotIterationTypes(iterationTypes),
    iteratorMethodSymbol,
    iteratorMethodValueDeclaration: valueDeclaration,
    iteratorMethodDeclarations: declarations,
    iteratorMethodType,
    iteratorType,
  };
  capture.mechanism = {
    kind: "synchronous-iterator-protocol",
    sourceIterableType,
    protocol,
    execution,
  };
}

function captureIterationDeclarations(checker: GoPtr<Checker>, symbol: GoPtr<Symbol>): readonly GoPtr<Node>[] {
  admitNativeChecker(checker, "work");
  const declarations = symbol?.Declarations;
  admitNativeChecker(checker, "retained");
  const complete: GoPtr<Node>[] = [];
  const count = declarations?.length ?? 0;
  for (let position = 0; position < count; position += 1) {
    admitNativeChecker(checker, "work");
    admitNativeChecker(checker, "retained");
    complete.push(declarations![position]);
  }
  return Object.freeze(complete);
}

function withFinalIterationTypes(
  protocol: ExtensionSelectedIterationProtocol,
  iterationTypes: IterationTypes,
): ExtensionSelectedIterationProtocol {
  if (protocol.resolutionKind === "known-iterable-instantiation") {
    return {
      resolutionKind: protocol.resolutionKind,
      sourceIterableType: protocol.sourceIterableType,
      iterationTypes: snapshotIterationTypes(iterationTypes),
      iterableTargetType: protocol.iterableTargetType,
      iterableSymbol: protocol.iterableSymbol,
      iterableValueDeclaration: protocol.iterableValueDeclaration,
      iterableDeclarations: protocol.iterableDeclarations,
    };
  }
  return {
    resolutionKind: protocol.resolutionKind,
    sourceIterableType: protocol.sourceIterableType,
    iterationTypes: snapshotIterationTypes(iterationTypes),
    iteratorMethodSymbol: protocol.iteratorMethodSymbol,
    iteratorMethodValueDeclaration: protocol.iteratorMethodValueDeclaration,
    iteratorMethodDeclarations: protocol.iteratorMethodDeclarations,
    iteratorMethodType: protocol.iteratorMethodType,
    iteratorType: protocol.iteratorType,
  };
}

export function setExtensionProtocolMechanismKind(
  capture: ExtensionIterationProtocolSelectionCapture,
  kind: "synchronous-iterator-protocol" | "asynchronous-iterator-protocol" | "synchronous-iterator-adapted-to-async",
  iterationTypes: IterationTypes,
): void {
  const mechanism = capture.mechanism;
  if (mechanism === undefined || mechanism.kind === "union") {
    return;
  }
  if (mechanism.kind !== "synchronous-iterator-protocol") {
    capture.mechanism = undefined;
    return;
  }
  if (kind === "synchronous-iterator-protocol") return;
  admitNativeChecker(capture.checker, "retained", 3);
  const protocol = withFinalIterationTypes(mechanism.protocol, iterationTypes);
  if (kind === "asynchronous-iterator-protocol") {
    capture.mechanism = { kind, sourceIterableType: mechanism.sourceIterableType, protocol };
    return;
  }
  capture.mechanism = { kind, sourceIterableType: mechanism.sourceIterableType, protocol };
}

function isForOfAtomicIterationMechanism(
  mechanism: ExtensionIterationAtomicMechanism,
): mechanism is ExtensionForOfAtomicIterationMechanism {
  return mechanism.kind === "synchronous-iterator-protocol"
    || mechanism.kind === "array-like-index"
    || mechanism.kind === "string-code-unit-index"
    || mechanism.kind === "untyped-dynamic-iteration";
}

function isForAwaitOfAtomicIterationMechanism(
  mechanism: ExtensionIterationAtomicMechanism,
): mechanism is ExtensionForAwaitOfAtomicIterationMechanism {
  return mechanism.kind === "asynchronous-iterator-protocol"
    || mechanism.kind === "synchronous-iterator-adapted-to-async"
    || mechanism.kind === "array-like-index-adapted-to-async"
    || mechanism.kind === "string-code-unit-index-adapted-to-async"
    || mechanism.kind === "untyped-dynamic-iteration";
}

export function isForOfIterationMechanism(
  mechanism: ExtensionForOfIterationMechanism | ExtensionForAwaitOfIterationMechanism,
  checker: GoPtr<Checker>,
): mechanism is ExtensionForOfIterationMechanism {
  return mechanism.kind !== "union" ? isForOfAtomicIterationMechanism(mechanism)
    : everyIterationAlternative(checker, mechanism.alternatives, isForOfAtomicIterationMechanism);
}

export function isForAwaitOfIterationMechanism(
  mechanism: ExtensionForOfIterationMechanism | ExtensionForAwaitOfIterationMechanism,
  checker: GoPtr<Checker>,
): mechanism is ExtensionForAwaitOfIterationMechanism {
  return mechanism.kind !== "union" ? isForAwaitOfAtomicIterationMechanism(mechanism)
    : everyIterationAlternative(checker, mechanism.alternatives, isForAwaitOfAtomicIterationMechanism);
}

function everyIterationAlternative(
  checker: GoPtr<Checker>,
  alternatives: readonly ExtensionIterationAtomicMechanism[],
  accepts: (alternative: ExtensionIterationAtomicMechanism) => boolean,
): boolean {
  for (let position = 0; position < alternatives.length; position += 1) {
    admitNativeChecker(checker, "work");
    if (!accepts(alternatives[position]!)) return false;
  }
  return true;
}

function appendForOfAlternatives(
  checker: GoPtr<Checker>,
  destination: ExtensionForOfAtomicIterationMechanism[],
  mechanism: ExtensionForOfIterationMechanism | ExtensionForAwaitOfIterationMechanism,
): boolean {
  if (mechanism.kind !== "union") {
    if (!isForOfAtomicIterationMechanism(mechanism)) return false;
    admitNativeChecker(checker, "retained");
    destination.push(mechanism);
    return true;
  }
  const alternatives = mechanism.alternatives;
  for (let position = 0; position < alternatives.length; position += 1) {
    admitNativeChecker(checker, "work");
    const alternative = alternatives[position]!;
    if (!isForOfAtomicIterationMechanism(alternative)) {
      return false;
    }
    admitNativeChecker(checker, "retained");
    destination.push(alternative);
  }
  return true;
}

function appendForAwaitOfAlternatives(
  checker: GoPtr<Checker>,
  destination: ExtensionForAwaitOfAtomicIterationMechanism[],
  mechanism: ExtensionForOfIterationMechanism | ExtensionForAwaitOfIterationMechanism,
): boolean {
  if (mechanism.kind !== "union") {
    if (!isForAwaitOfAtomicIterationMechanism(mechanism)) return false;
    admitNativeChecker(checker, "retained");
    destination.push(mechanism);
    return true;
  }
  const alternatives = mechanism.alternatives;
  for (let position = 0; position < alternatives.length; position += 1) {
    admitNativeChecker(checker, "work");
    const alternative = alternatives[position]!;
    if (!isForAwaitOfAtomicIterationMechanism(alternative)) {
      return false;
    }
    admitNativeChecker(checker, "retained");
    destination.push(alternative);
  }
  return true;
}

export function combineExtensionProtocolMechanisms(
  capture: ExtensionIterationProtocolSelectionCapture,
  children: readonly ExtensionIterationProtocolSelectionCapture[],
  forAwaitOf: boolean,
): void {
  if (capture.budget.exhausted) {
    capture.mechanism = undefined;
    return;
  }
  if (forAwaitOf) {
    admitNativeChecker(capture.checker, "retained");
    const alternatives: ExtensionForAwaitOfAtomicIterationMechanism[] = [];
    for (let position = 0; position < children.length; position += 1) {
      admitNativeChecker(capture.checker, "work");
      const mechanism = children[position]!.mechanism;
      if (mechanism === undefined || !appendForAwaitOfAlternatives(capture.checker, alternatives, mechanism)) {
        capture.mechanism = undefined;
        return;
      }
    }
    capture.mechanism = combinedMechanism(capture.checker, alternatives);
    return;
  }
  admitNativeChecker(capture.checker, "retained");
  const alternatives: ExtensionForOfAtomicIterationMechanism[] = [];
  for (let position = 0; position < children.length; position += 1) {
    admitNativeChecker(capture.checker, "work");
    const mechanism = children[position]!.mechanism;
    if (mechanism === undefined || !appendForOfAlternatives(capture.checker, alternatives, mechanism)) {
      capture.mechanism = undefined;
      return;
    }
  }
  capture.mechanism = combinedMechanism(capture.checker, alternatives);
}

function nonempty<Value>(values: Value[]): values is [Value, ...Value[]] {
  return values.length !== 0;
}

function combinedMechanism<Value extends ExtensionIterationAtomicMechanism>(
  checker: GoPtr<Checker>,
  alternatives: Value[],
): Value | { readonly kind: "union"; readonly alternatives: readonly [Value, ...Value[]] } | undefined {
  if (!nonempty(alternatives)) return undefined;
  if (alternatives.length === 1) {
    admitNativeChecker(checker, "work");
    return alternatives[0];
  }
  admitNativeChecker(checker, "retained");
  return { kind: "union", alternatives };
}

export function createChildExtensionIterationCapture(
  capture: ExtensionIterationProtocolSelectionCapture,
): ExtensionIterationProtocolSelectionCapture {
  admitNativeChecker(capture.checker, "retained");
  return { checker: capture.checker, executable: capture.executable, budget: capture.budget, mechanism: undefined };
}

function setFallbackMechanism(
  capture: ExtensionIterationProtocolSelectionCapture,
  alternatives: readonly ExtensionIterationAtomicMechanism[],
  forAwaitOf: boolean,
): void {
  if (capture.budget.exhausted || alternatives.length === 0) {
    capture.mechanism = undefined;
    return;
  }
  if (forAwaitOf) {
    admitNativeChecker(capture.checker, "retained");
    const typed: ExtensionForAwaitOfAtomicIterationMechanism[] = [];
    for (const alternative of alternatives) {
      if (!isForAwaitOfAtomicIterationMechanism(alternative)) {
        capture.mechanism = undefined;
        return;
      }
      admitNativeChecker(capture.checker, "retained");
      typed.push(alternative);
    }
    capture.mechanism = combinedMechanism(capture.checker, typed);
    return;
  }
  admitNativeChecker(capture.checker, "retained");
  const typed: ExtensionForOfAtomicIterationMechanism[] = [];
  for (const alternative of alternatives) {
    if (!isForOfAtomicIterationMechanism(alternative)) {
      capture.mechanism = undefined;
      return;
    }
    admitNativeChecker(capture.checker, "retained");
    typed.push(alternative);
  }
  capture.mechanism = combinedMechanism(capture.checker, typed);
}

export function captureExtensionArrayOrStringIteration(
  capture: ExtensionIterationProtocolSelectionCapture,
  forAwaitOf: boolean,
  arrayType: GoPtr<Type>,
  selectedIndexType: GoPtr<Type>,
  stringType: GoPtr<Type>,
): void {
  admitNativeChecker(capture.checker, "retained");
  const alternatives: ExtensionIterationAtomicMechanism[] = [];
  if (stringType !== undefined) {
    admitNativeChecker(capture.checker, "retained", 2);
    alternatives.push(forAwaitOf
      ? { kind: "string-code-unit-index-adapted-to-async", sourceIterableType: stringType }
      : { kind: "string-code-unit-index", sourceIterableType: stringType });
  }
  if (arrayType !== undefined && selectedIndexType !== undefined && (arrayType.flags & TypeFlagsNever) === 0) {
    admitNativeChecker(capture.checker, "retained", 2);
    alternatives.push(forAwaitOf
      ? { kind: "array-like-index-adapted-to-async", sourceIterableType: arrayType, selectedIndexType }
      : { kind: "array-like-index", sourceIterableType: arrayType, selectedIndexType });
  }
  setFallbackMechanism(capture, alternatives, forAwaitOf);
}

export function createExtensionIterationProtocolSelectionCapture(
  checker: GoPtr<Checker>,
  executable: boolean,
): ExtensionIterationProtocolSelectionCapture {
  admitNativeChecker(checker, "retained", 2);
  return {
    checker,
    executable,
    budget: {
      remainingUnionAlternatives: sourceIterationEvidenceLimits.maxUnionAlternatives,
      exhausted: false,
    },
    mechanism: undefined,
  };
}

export function createExtensionForInIterationSelection(
  checker: GoPtr<Checker>,
  statement: Node,
  sourceIterableType: Type,
  sourceElementType: Type,
): ExtensionCheckedIterationSelection {
  admitNativeChecker(checker, "retained", 3);
  return Object.freeze({
    subject: Object.freeze({ kind: "for-in" as const, node: statement }),
    iterationKind: "for-in",
    sourceIterableType,
    sourceElementType,
    mechanism: Object.freeze({ kind: "property-key-enumeration" }),
  });
}

function freezeForOfIterationMechanism(
  checker: GoPtr<Checker>,
  mechanism: ExtensionForOfIterationMechanism,
): ExtensionForOfIterationMechanism {
  if (mechanism.kind === "union") {
    const alternatives = mechanism.alternatives;
    for (let position = 0; position < alternatives.length; position += 1) {
      admitNativeChecker(checker, "work");
      freezeForOfAtomicIterationMechanism(alternatives[position]!);
    }
    Object.freeze(alternatives);
    return Object.freeze(mechanism);
  }
  return freezeForOfAtomicIterationMechanism(mechanism);
}

function freezeForAwaitOfIterationMechanism(
  checker: GoPtr<Checker>,
  mechanism: ExtensionForAwaitOfIterationMechanism,
): ExtensionForAwaitOfIterationMechanism {
  if (mechanism.kind === "union") {
    const alternatives = mechanism.alternatives;
    for (let position = 0; position < alternatives.length; position += 1) {
      admitNativeChecker(checker, "work");
      freezeForAwaitOfAtomicIterationMechanism(alternatives[position]!);
    }
    Object.freeze(alternatives);
    return Object.freeze(mechanism);
  }
  return freezeForAwaitOfAtomicIterationMechanism(mechanism);
}

function freezeForOfAtomicIterationMechanism(
  mechanism: ExtensionForOfAtomicIterationMechanism,
): ExtensionForOfAtomicIterationMechanism {
  switch (mechanism.kind) {
    case "synchronous-iterator-protocol":
      freezeSelectedIterationProtocol(mechanism.protocol);
      return Object.freeze(mechanism);
    case "array-like-index":
      return Object.freeze(mechanism);
    case "string-code-unit-index":
      return Object.freeze(mechanism);
    case "untyped-dynamic-iteration":
      return Object.freeze(mechanism);
  }
}

function freezeForAwaitOfAtomicIterationMechanism(
  mechanism: ExtensionForAwaitOfAtomicIterationMechanism,
): ExtensionForAwaitOfAtomicIterationMechanism {
  switch (mechanism.kind) {
    case "asynchronous-iterator-protocol":
    case "synchronous-iterator-adapted-to-async":
      freezeSelectedIterationProtocol(mechanism.protocol);
      return Object.freeze(mechanism);
    case "array-like-index-adapted-to-async":
      return Object.freeze(mechanism);
    case "string-code-unit-index-adapted-to-async":
      return Object.freeze(mechanism);
    case "untyped-dynamic-iteration":
      return Object.freeze(mechanism);
  }
}

function freezeSelectedIterationProtocol(
  protocol: ExtensionSelectedIterationProtocol,
): ExtensionSelectedIterationProtocol {
  Object.freeze(protocol.iterationTypes);
  return Object.freeze(protocol);
}
