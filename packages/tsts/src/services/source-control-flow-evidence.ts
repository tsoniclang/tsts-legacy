import type { bool } from "../go/scalars.js";
import type { GoPtr } from "../go/compat.js";
import type { SourceFile } from "../internal/ast/ast.js";
import {
  Node_Body,
  Node_Expression,
  Node_Initializer,
  Node_QuestionDotToken,
} from "../internal/ast/ast.js";
import {
  FunctionFlagsAsync,
  FunctionFlagsGenerator,
  GetFunctionFlags,
} from "../internal/ast/functionflags.js";
import {
  NodeFlagsAwaitUsing,
  NodeFlagsBlockScoped,
  NodeFlagsUsing,
} from "../internal/ast/generated/flags.js";
import {
  IsClassDeclaration,
  IsComputedPropertyName,
  IsForOfStatement,
  IsIdentifier,
  IsInterfaceDeclaration,
  IsPropertyAccessExpression,
  IsTypeParameterDeclaration,
  IsVariableDeclaration,
  IsVariableDeclarationList,
} from "../internal/ast/generated/predicates.js";
import type { Node } from "../internal/ast/spine.js";
import type { Symbol } from "../internal/ast/symbol.js";
import {
  GetSourceFileOfNode,
  IsFunctionLikeDeclaration,
} from "../internal/ast/utilities.js";
import { LinkStore_TryGet } from "../internal/core/linkstore.js";
import { completedTypeArgument } from "./type-shape.js";
import { admitNativeChecker } from "../internal/checker/resource-admission.js";
import {
  Checker_getIterationTypesOfGeneratorFunctionReturnType,
  Checker_getSignaturesOfType,
} from "../internal/checker/checker/signatures.js";
import type { Checker, IterationTypesResolver } from "../internal/checker/checker/state.js";
import {
  Checker_checkExpressionCached,
  Checker_getCombinedNodeFlagsCached,
  Checker_getCompletedForOfSource,
  Checker_getCompletedYieldSource,
} from "../internal/checker/checker/syntax-checking.js";
import {
  Checker_checkYieldStarWithExtensionSelection,
  Checker_GetTypeAtLocation,
  Checker_getTypeWithFacts,
  getKnownIteratorMethodTypeParameterBindings,
} from "../internal/checker/checker/types.js";
import {
  Checker_getCompletedAwaitedTypeNoAlias,
  Checker_getPropertyOfType,
  Checker_getResolvedSymbolOrNil,
  Checker_getTypeOfSymbol,
  Checker_widenTypeForVariableLikeDeclaration,
} from "../internal/checker/checker/symbols.js";
import type {
  ExtensionForAwaitOfIterationMechanism,
  ExtensionForOfIterationMechanism,
} from "../internal/checker/checker/iteration-evidence.js";
import {
  ObjectFlagsClassOrInterface,
  ObjectFlagsReference,
  SignatureKindCall,
  TypeFlagsAny,
  TypeFlagsNever,
  TypeFlagsNull,
  TypeFlagsObject,
  TypeFlagsUndefined,
  TypeFlagsUnion,
  TypeFlagsTypeParameter,
  Type_AsInterfaceType,
  Type_Target,
  Type_Types,
} from "../internal/checker/types.js";
import type { Signature, Type } from "../internal/checker/types.js";
import { getPropertyNameFromType } from "../internal/checker/utilities.js";
import { TypeFactsNEUndefinedOrNull } from "../internal/checker/checker/state.js";
import { TypeMapper_Map } from "../internal/checker/mapper.js";

export function completedSourceCallableEnd(checker: Checker, file: SourceFile, declaration: Node, body: GoPtr<Node>): boolean | undefined {
  admitNativeChecker(checker, "work", 2);
  if (LinkStore_TryGet(checker.sourceFileLinks, file)?.typeChecked !== true || !IsFunctionLikeDeclaration(declaration)) return undefined;
  admitNativeChecker(checker, "work", 2);
  if (body === undefined || Node_Body(declaration) !== body || body.Parent !== declaration) return undefined;
  admitNativeChecker(checker, "work");
  return LinkStore_TryGet(checker.nodeLinks, body)?.completedCallableEnd;
}

interface GeneratorChannelBinding {
  readonly declaration: Node;
  readonly resultParameter: GoPtr<Node>;
  readonly parameterType: Type;
  readonly argumentType: Type;
}

export interface ResolvedSourceAsyncFunctionInfo {
  readonly declaration: Node;
  readonly signature: Signature;
  readonly handle: Type;
  readonly parameter: Type;
  readonly argument: Type;
  readonly completion: Type;
}

export function resolveSourceAsyncFunctionInfo(checker: Checker, sourceFile: SourceFile, declaration: Node):
  GoPtr<ResolvedSourceAsyncFunctionInfo> {
  admitNativeChecker(checker, "work");
  if (LinkStore_TryGet(checker.sourceFileLinks, sourceFile)?.typeChecked !== true || !IsFunctionLikeDeclaration(declaration)) return undefined;
  admitNativeChecker(checker, "work");
  const signature = LinkStore_TryGet(checker.signatureLinks, declaration)?.resolvedSignature;
  if (signature === undefined || signature.declaration !== declaration) return undefined;
  admitNativeChecker(checker, "work", 2);
  if ((GetFunctionFlags(declaration) & (FunctionFlagsAsync | FunctionFlagsGenerator)) !== FunctionFlagsAsync ||
    Node_Body(declaration) === undefined) return undefined;
  admitNativeChecker(checker, "work");
  const handle = signature.resolvedReturnType;
  if (handle === undefined) return undefined;
  return readPromiseCompletion(checker, handle, (_target, parameter, argument, completion) => {
    admitNativeChecker(checker, "retained");
    return Object.freeze({ declaration, signature, handle, parameter, argument, completion });
  });
}

function readPromiseCompletion<Value>(checker: Checker, handle: Type,
  read: (target: Type, parameter: Type, argument: Type, completion: Type) => GoPtr<Value>): GoPtr<Value> {
  const target = callableResultTarget(checker, handle);
  if (target === undefined) return undefined;
  admitNativeChecker(checker, "work", 2);
  if (target !== checker.getGlobalPromiseType()) return undefined;
  const definition = Type_AsInterfaceType(target);
  if (definition === undefined || definition.outerTypeParameterCount !== 0 || definition.allTypeParameters.length !== 2) return undefined;
  admitNativeChecker(checker, "work");
  const parameter = definition.allTypeParameters[0];
  if (parameter === undefined) return undefined;
  const argument = completedTypeArgument(checker, handle, parameter);
  if (argument === undefined) return undefined;
  const completion = Checker_getCompletedAwaitedTypeNoAlias(checker, argument);
  if (completion === undefined || completion === checker.errorType) return undefined;
  return read(target, parameter, argument, completion);
}

interface SourceAwaitOccurrence {
  readonly occurrence: Node;
  readonly expression: Node;
  readonly operandType: Type;
  readonly completion: Type;
}

export type ResolvedSourceAwaitInfo =
  | (SourceAwaitOccurrence & { readonly kind: "immediate" })
  | (SourceAwaitOccurrence & { readonly kind: "native-promise"; readonly target: Type; readonly parameter: Type; readonly argument: Type })
  | (SourceAwaitOccurrence & { readonly kind: "thenable"; readonly member: Symbol; readonly method: Signature;
    readonly callbackType: Type; readonly callback: Signature; readonly argument: Type });

export function resolveSourceAwaitInfo(checker: Checker, sourceFile: SourceFile, occurrence: Node): GoPtr<ResolvedSourceAwaitInfo> {
  admitNativeChecker(checker, "work");
  if (LinkStore_TryGet(checker.sourceFileLinks, sourceFile)?.typeChecked !== true) return undefined;
  admitNativeChecker(checker, "work");
  const selected = LinkStore_TryGet(checker.nodeLinks, occurrence)?.completedAwait;
  if (selected === undefined) return undefined;
  admitNativeChecker(checker, "work", 4);
  const { expression, operandType, completion, route: promised } = selected;
  if (promised === "immediate") {
    admitNativeChecker(checker, "retained");
    return Object.freeze({ kind: "immediate", occurrence, expression, operandType, completion });
  }
  admitNativeChecker(checker, "work");
  if (promised.kind === "thenable") {
    admitNativeChecker(checker, "work");
    const argument = promised.argument;
    if (Checker_getCompletedAwaitedTypeNoAlias(checker, argument) !== completion) return undefined;
    admitNativeChecker(checker, "work", 4);
    admitNativeChecker(checker, "retained");
    return Object.freeze({ kind: "thenable", occurrence, expression, operandType, completion, argument,
      member: promised.member, method: promised.method, callbackType: promised.callbackType, callback: promised.callback });
  }
  return readPromiseCompletion(checker, operandType, (target, parameter, argument, result) => {
    if (promised.argument !== argument || result !== completion) return undefined;
    admitNativeChecker(checker, "retained");
    return Object.freeze({ kind: "native-promise", occurrence, expression, operandType, completion, target, parameter, argument });
  });
}

export interface ResolvedSourceGeneratorInfo {
  readonly declaration: Node;
  readonly signature: Signature;
  readonly resultDeclaration: GoPtr<Node>;
  readonly generatorKind: "sync" | "async";
  readonly sourceReturnType: Type;
  readonly iterationTypes: ResolvedSourceIterationTypes;
  readonly yieldTypeBinding: GoPtr<GeneratorChannelBinding>;
  readonly returnTypeBinding: GoPtr<GeneratorChannelBinding>;
  readonly nextTypeBinding: GoPtr<GeneratorChannelBinding>;
}

export interface ResolvedSourceIterationTypes {
  readonly yieldType: Type;
  readonly returnType: Type;
  readonly nextType: Type;
}

export interface ResolvedSourceYieldInfo {
  readonly yieldExpression: Node;
  readonly generator: ResolvedSourceGeneratorInfo;
  readonly yieldKind: "value" | "delegate";
  readonly operand?: {
    readonly expression: Node;
    readonly type: Type;
  };
  readonly sourceYieldType: Type;
  readonly sourceResumeType: Type;
  readonly delegation?: {
    readonly kind:
      | ExtensionForOfIterationMechanism["kind"]
      | ExtensionForAwaitOfIterationMechanism["kind"];
    readonly sourceIterableType: Type;
    readonly iterationTypes: ResolvedSourceIterationTypes;
    readonly mechanism:
      | ExtensionForOfIterationMechanism
      | ExtensionForAwaitOfIterationMechanism;
  };
}

export type ResolvedWellKnownSymbolKind =
  | "has-instance"
  | "is-concat-spreadable"
  | "iterator"
  | "async-iterator"
  | "match"
  | "match-all"
  | "replace"
  | "search"
  | "species"
  | "split"
  | "to-primitive"
  | "to-string-tag"
  | "unscopables"
  | "dispose"
  | "async-dispose";

export interface ResolvedSourceWellKnownSymbolInfo {
  readonly kind: ResolvedWellKnownSymbolKind;
  readonly expression: Node;
  readonly sourceSymbol?: Symbol;
  readonly directGlobalReference: boolean;
  readonly sourceDeclaration?: Node;
  readonly wellKnownSymbol: Symbol;
  readonly wellKnownDeclaration?: Node;
  readonly type: Type;
}

export interface ResolvedSourceDisposalAlternative {
  readonly sourceType: Type;
  readonly kind: "sync" | "async";
  readonly selectedSymbol: Symbol;
  readonly selectedDeclaration?: Node;
  readonly selectedType: Type;
}

export interface ResolvedSourceResourceManagementInfo {
  readonly declaration: Node;
  readonly declarationKind: "using" | "await using";
  readonly acquisition:
    | {
        readonly kind: "initializer";
        readonly expression: Node;
        readonly sourceType: Type;
      }
    | {
        readonly kind: "iteration";
        readonly statement: Node;
        readonly sourceType: Type;
      };
  readonly sourceResourceType: Type;
  readonly acceptsNullish: true;
  readonly disposal:
    | {
        readonly kind: "selected";
        readonly alternatives: readonly ResolvedSourceDisposalAlternative[];
      }
    | {
        readonly kind: "untyped-dynamic";
        readonly sourceType: Type;
      };
}

export function resolveSourceGeneratorInfo(
  checker: Checker,
  sourceFile: SourceFile,
  declaration: Node,
): GoPtr<ResolvedSourceGeneratorInfo> {
  admitNativeChecker(checker, "work");
  if (LinkStore_TryGet(checker.sourceFileLinks, sourceFile)?.typeChecked !== true) return undefined;
  admitNativeChecker(checker, "work");
  const signature = LinkStore_TryGet(checker.signatureLinks, declaration)?.resolvedSignature;
  if (signature === undefined || signature.declaration !== declaration) return undefined;
  admitNativeChecker(checker, "work");
  const functionFlags = GetFunctionFlags(declaration);
  if ((functionFlags & FunctionFlagsGenerator) === 0) {
    return undefined;
  }
  const sourceReturnType = signature.resolvedReturnType;
  if (sourceReturnType === undefined) {
    return undefined;
  }
  const asynchronous = (functionFlags & FunctionFlagsAsync) !== 0;
  const iterationTypes = Checker_getIterationTypesOfGeneratorFunctionReturnType(
    checker,
    sourceReturnType,
    asynchronous,
  );
  const yieldType = iterationTypes.yieldType;
  const returnType = iterationTypes.returnType;
  const nextType = iterationTypes.nextType;
  if (
    yieldType === undefined
    || returnType === undefined
    || nextType === undefined
  ) {
    return undefined;
  }
  const resolver = asynchronous ? checker.asyncIterationTypesResolver : checker.syncIterationTypesResolver;
  const target = callableResultTarget(checker, sourceReturnType);
  const returned = generatorMethod(checker, sourceReturnType, resolver, "return");
  const originalReturn = returned === undefined ? undefined : generatorMethod(checker, target, resolver, "return");
  const returnTypeBinding = generatorChannelBinding(checker, sourceReturnType, returned, originalReturn, "returnParameter", returnType, resolver);
  const next = generatorMethod(checker, sourceReturnType, resolver, "next");
  const originalNext = next === undefined ? undefined : generatorMethod(checker, target, resolver, "next");
  const yieldTypeBinding = generatorChannelBinding(checker, sourceReturnType, next, originalNext, "yieldParameter", yieldType, resolver);
  const nextTypeBinding = generatorChannelBinding(checker, sourceReturnType, next, originalNext, "nextParameter", nextType, resolver);
  admitNativeChecker(checker, "work");
  const primary = primaryDeclaration(checker, sourceReturnType.symbol);
  admitNativeChecker(checker, "retained", 2);
  return Object.freeze({
    declaration,
    signature,
    resultDeclaration: primary !== undefined && (IsInterfaceDeclaration(primary) || IsClassDeclaration(primary)) ? primary : undefined,
    generatorKind: asynchronous ? "async" : "sync",
    sourceReturnType,
    iterationTypes: Object.freeze({ yieldType, returnType, nextType }),
    yieldTypeBinding, returnTypeBinding, nextTypeBinding,
  });
}

type KnownMethod = ReturnType<typeof getKnownIteratorMethodTypeParameterBindings>;
type ChannelParameter = "returnParameter" | "yieldParameter" | "nextParameter";

function generatorChannelBinding(checker: Checker, receiver: Type, bindings: KnownMethod, original: KnownMethod,
  role: ChannelParameter, channel: Type, resolver: GoPtr<IterationTypesResolver>): GoPtr<GeneratorChannelBinding> {
  const parameterType = bindings?.[role];
  if (parameterType === undefined || (parameterType.flags & TypeFlagsTypeParameter) === 0) return undefined;
  const argumentType = bindings?.mapper === undefined ? parameterType : TypeMapper_Map(bindings.mapper, parameterType);
  if (argumentType === undefined || resolver === undefined) return undefined;
  const selected = role === "nextParameter" ? argumentType : resolver.resolveIterationType(argumentType, undefined);
  if (selected !== channel) return undefined;
  const declaration = singleParameterDeclaration(checker, parameterType);
  if (declaration === undefined) return undefined;
  const forwarded = original?.[role] !== parameterType ? undefined :
    original.mapper === undefined ? parameterType : TypeMapper_Map(original.mapper, parameterType);
  const resultParameter = forwarded === undefined || (forwarded.flags & TypeFlagsTypeParameter) === 0 ||
    completedTypeArgument(checker, receiver, forwarded) !== argumentType ? undefined :
    forwarded === parameterType ? declaration : singleParameterDeclaration(checker, forwarded);
  admitNativeChecker(checker, "retained");
  return Object.freeze({ declaration, resultParameter, parameterType, argumentType });
}

function generatorMethod(checker: Checker, receiver: GoPtr<Type>, resolver: GoPtr<IterationTypesResolver>, name: "return" | "next"): KnownMethod {
  if (receiver === undefined || resolver === undefined) return undefined;
  admitNativeChecker(checker, "work");
  const method = Checker_getPropertyOfType(checker, receiver, name);
  if (method === undefined) return undefined;
  const methodType = Checker_getTypeWithFacts(checker, Checker_getTypeOfSymbol(checker, method), TypeFactsNEUndefinedOrNull);
  if (methodType === undefined) return undefined;
  return getKnownIteratorMethodTypeParameterBindings(methodType, resolver, name,
    Checker_getSignaturesOfType(checker, methodType, SignatureKindCall));
}

function callableResultTarget(checker: Checker, receiver: Type): GoPtr<Type> {
  admitNativeChecker(checker, "work");
  if ((receiver.flags & TypeFlagsObject) === 0 || (receiver.objectFlags & ObjectFlagsReference) === 0) return undefined;
  const target = Type_Target(receiver);
  return target !== undefined && (target.objectFlags & ObjectFlagsClassOrInterface) !== 0 ? target : undefined;
}

function singleParameterDeclaration(checker: Checker, parameterType: Type): GoPtr<Node> {
  const declarations = parameterType.symbol?.Declarations;
  if (declarations === undefined) return undefined;
  let declaration: GoPtr<Node>;
  for (let index = 0; index < declarations.length; index++) {
    admitNativeChecker(checker, "work");
    const candidate = declarations[index];
    if (!IsTypeParameterDeclaration(candidate)) continue;
    if (declaration !== undefined) return undefined;
    declaration = candidate;
  }
  return declaration;
}

export function resolveSourceYieldInfo(
  checker: Checker,
  sourceFile: SourceFile,
  yieldExpression: Node,
  generatorOf: (declaration: Node) => GoPtr<ResolvedSourceGeneratorInfo>,
): GoPtr<ResolvedSourceYieldInfo> {
  const completed = Checker_getCompletedYieldSource(checker, sourceFile, yieldExpression);
  if (completed === undefined) return undefined;
  const generator = generatorOf(completed.declaration);
  if (generator === undefined || generator.declaration !== completed.declaration) return undefined;
  const { expression, operandType, sourceYieldType, sourceResumeType, delegatedWith } = completed;
  const asynchronous = generator.generatorKind === "async";
  if (delegatedWith === null) {
    admitNativeChecker(checker, "retained", expression === undefined ? 1 : 2);
    return Object.freeze({
      yieldExpression,
      generator,
      yieldKind: "value",
      ...(expression === undefined
        ? {}
        : { operand: Object.freeze({ expression, type: operandType }) }),
      sourceYieldType,
      sourceResumeType,
    });
  }
  const delegation = Checker_checkYieldStarWithExtensionSelection(
    checker,
    operandType,
    delegatedWith,
    asynchronous as bool,
  );
  if (delegation === undefined || expression === undefined) {
    return undefined;
  }
  const delegatedYieldType = delegation.iterationTypes.yieldType;
  const delegatedReturnType = delegation.iterationTypes.returnType;
  const delegatedNextType = delegation.iterationTypes.nextType;
  if (
    delegatedYieldType === undefined
    || delegatedReturnType === undefined
    || delegatedNextType === undefined
  ) {
    return undefined;
  }
  admitNativeChecker(checker, "retained", 4);
  return Object.freeze({
    yieldExpression,
    generator,
    yieldKind: "delegate",
    operand: Object.freeze({ expression, type: operandType }),
    sourceYieldType,
    sourceResumeType,
    delegation: Object.freeze({
      kind: delegation.mechanism.kind,
      sourceIterableType: delegation.sourceIterableType,
      iterationTypes: Object.freeze({
        yieldType: delegatedYieldType,
        returnType: delegatedReturnType,
        nextType: delegatedNextType,
      }),
      mechanism: delegation.mechanism,
    }),
  });
}

export function resolveSourceWellKnownSymbolInfo(
  checker: GoPtr<Checker>,
  node: GoPtr<Node>,
): GoPtr<ResolvedSourceWellKnownSymbolInfo> {
  if (checker === undefined || node === undefined) {
    return undefined;
  }
  const expression = IsComputedPropertyName(node) ? Node_Expression(node) : node;
  if (expression === undefined) {
    return undefined;
  }
  const sourceType = Checker_GetTypeAtLocation(checker, expression);
  if (sourceType === undefined) {
    return undefined;
  }
  for (const [kind, propertyName] of wellKnownSymbolProperties) {
    const selected = resolveGlobalWellKnownSymbol(checker, propertyName);
    if (selected !== undefined && selected.type === sourceType) {
      const sourceSymbol = Checker_getResolvedSymbolOrNil(checker, expression);
      const receiver = sourceSymbol === selected.symbol && IsPropertyAccessExpression(expression)
        && Node_QuestionDotToken(expression) === undefined ? Node_Expression(expression) : undefined;
      const directGlobalReference = receiver !== undefined && IsIdentifier(receiver)
        && Checker_getResolvedSymbolOrNil(checker, receiver) === selected.globalReceiver;
      const sourceDeclaration = primaryDeclaration(checker, sourceSymbol);
      const wellKnownDeclaration = primaryDeclaration(checker, selected.symbol);
      return Object.freeze({
        kind,
        expression,
        directGlobalReference,
        ...(sourceSymbol === undefined ? {} : { sourceSymbol }),
        ...(sourceDeclaration === undefined ? {} : { sourceDeclaration }),
        wellKnownSymbol: selected.symbol,
        ...(wellKnownDeclaration === undefined ? {} : { wellKnownDeclaration }),
        type: sourceType,
      });
    }
  }
  return undefined;
}

export function resolveSourceResourceManagementInfo(
  checker: GoPtr<Checker>,
  declaration: GoPtr<Node>,
): GoPtr<ResolvedSourceResourceManagementInfo> {
  if (
    checker === undefined
    || declaration === undefined
    || !IsVariableDeclaration(declaration)
  ) {
    return undefined;
  }
  const flags = Checker_getCombinedNodeFlagsCached(checker, declaration)
    & NodeFlagsBlockScoped;
  const declarationKind = flags === NodeFlagsAwaitUsing
    ? "await using"
    : flags === NodeFlagsUsing
      ? "using"
      : undefined;
  if (declarationKind === undefined) {
    return undefined;
  }
  const acquisition = resolveResourceAcquisition(checker, declaration);
  if (acquisition === undefined) {
    return undefined;
  }
  const sourceResourceType = acquisition.sourceResourceType;
  if ((sourceResourceType.flags & TypeFlagsAny) !== 0) {
    return Object.freeze({
      declaration,
      declarationKind,
      acquisition: acquisition.evidence,
      sourceResourceType,
      acceptsNullish: true,
      disposal: Object.freeze({
        kind: "untyped-dynamic",
        sourceType: sourceResourceType,
      }),
    });
  }
  const alternatives: ResolvedSourceDisposalAlternative[] = [];
  for (const sourceType of nonNullishAlternatives(sourceResourceType)) {
    const selected = declarationKind === "await using"
      ? resolveDisposer(checker, sourceType, "async")
        ?? resolveDisposer(checker, sourceType, "sync")
      : resolveDisposer(checker, sourceType, "sync");
    if (selected === undefined) {
      return undefined;
    }
    alternatives.push(selected);
  }
  if (alternatives.length === 0) {
    return undefined;
  }
  return Object.freeze({
    declaration,
    declarationKind,
    acquisition: acquisition.evidence,
    sourceResourceType,
    acceptsNullish: true,
    disposal: Object.freeze({
      kind: "selected",
      alternatives: Object.freeze(alternatives),
    }),
  });
}

function resolveResourceAcquisition(
  checker: Checker,
  declaration: Node,
): {
  readonly evidence: ResolvedSourceResourceManagementInfo["acquisition"];
  readonly sourceResourceType: Type;
} | undefined {
  const initializer = Node_Initializer(declaration);
  if (initializer !== undefined) {
    const sourceType = Checker_checkExpressionCached(checker, initializer);
    const sourceResourceType = Checker_widenTypeForVariableLikeDeclaration(
      checker,
      sourceType,
      declaration,
      false,
    );
    return sourceType === undefined || sourceResourceType === undefined
      ? undefined
      : {
          evidence: Object.freeze({
            kind: "initializer",
            expression: initializer,
            sourceType,
          }),
          sourceResourceType,
        };
  }
  const declarationList = declaration.Parent;
  const statement = declarationList?.Parent;
  if (
    declarationList === undefined
    || statement === undefined
    || !IsVariableDeclarationList(declarationList)
    || !IsForOfStatement(statement)
  ) {
    return undefined;
  }
  const iteration = Checker_getCompletedForOfSource(checker, GetSourceFileOfNode(statement), statement);
  if (iteration === undefined) {
    return undefined;
  }
  return {
    evidence: Object.freeze({
      kind: "iteration",
      statement,
      sourceType: iteration.sourceElementType,
    }),
    sourceResourceType: iteration.sourceElementType,
  };
}

const wellKnownSymbolProperties: readonly (readonly [
  ResolvedWellKnownSymbolKind,
  string,
])[] = Object.freeze([
  ["has-instance", "hasInstance"],
  ["is-concat-spreadable", "isConcatSpreadable"],
  ["iterator", "iterator"],
  ["async-iterator", "asyncIterator"],
  ["match", "match"],
  ["match-all", "matchAll"],
  ["replace", "replace"],
  ["search", "search"],
  ["species", "species"],
  ["split", "split"],
  ["to-primitive", "toPrimitive"],
  ["to-string-tag", "toStringTag"],
  ["unscopables", "unscopables"],
  ["dispose", "dispose"],
  ["async-dispose", "asyncDispose"],
]);

function resolveGlobalWellKnownSymbol(
  checker: Checker,
  propertyName: string,
): { readonly symbol: Symbol; readonly type: Type; readonly globalReceiver: Symbol } | undefined {
  const symbolConstructor = checker.getGlobalESSymbolConstructorSymbolOrNil();
  if (symbolConstructor === undefined) {
    return undefined;
  }
  const constructorType = Checker_getTypeOfSymbol(checker, symbolConstructor);
  if (constructorType === undefined) {
    return undefined;
  }
  const symbol = Checker_getPropertyOfType(checker, constructorType, propertyName);
  if (symbol === undefined) {
    return undefined;
  }
  const type = Checker_getTypeOfSymbol(checker, symbol);
  return type === undefined
    ? undefined
    : { symbol, type, globalReceiver: symbolConstructor };
}

function resolveDisposer(
  checker: Checker,
  sourceType: Type,
  kind: "sync" | "async",
): ResolvedSourceDisposalAlternative | undefined {
  const global = resolveGlobalWellKnownSymbol(
    checker,
    kind === "async" ? "asyncDispose" : "dispose",
  );
  if (global === undefined) {
    return undefined;
  }
  const propertyKey = getPropertyNameFromType(global.type);
  const selectedSymbol = Checker_getPropertyOfType(checker, sourceType, propertyKey);
  if (selectedSymbol === undefined) {
    return undefined;
  }
  const selectedType = Checker_getTypeOfSymbol(checker, selectedSymbol);
  if (selectedType === undefined) {
    return undefined;
  }
  const selectedDeclaration = primaryDeclaration(checker, selectedSymbol);
  return Object.freeze({
    sourceType,
    kind,
    selectedSymbol,
    ...(selectedDeclaration === undefined ? {} : { selectedDeclaration }),
    selectedType,
  });
}

function nonNullishAlternatives(type: Type): readonly Type[] {
  const alternatives = (type.flags & TypeFlagsUnion) !== 0
    ? Type_Types(type)
    : [type];
  return alternatives.filter((alternative): alternative is Type =>
    alternative !== undefined
    && (alternative.flags & (TypeFlagsNull | TypeFlagsUndefined | TypeFlagsNever)) === 0);
}

function primaryDeclaration(checker: Checker, symbol: GoPtr<Symbol>): GoPtr<Node> {
  if (symbol === undefined) return undefined;
  const value = symbol.ValueDeclaration;
  if (value !== undefined) return value;
  const declarations = symbol.Declarations;
  if (declarations === undefined) return undefined;
  for (let index = 0; index < declarations.length; index++) {
    admitNativeChecker(checker, "work");
    const declaration = declarations[index];
    if (declaration !== undefined) return declaration;
  }
  return undefined;
}
