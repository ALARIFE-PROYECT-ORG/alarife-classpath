import { Type, Symbol as TsSymbol, ts } from 'ts-morph';

interface IngestContext {
  definitions: Record<string, TypeIR>;
  visiting: Set<string>; // nombres en proceso, para cortar recursión
}

export function createContext(): IngestContext {
  return { definitions: {}, visiting: new Set() };
}

export function ingestEntryType(type: Type, ctx: IngestContext = createContext()): ClasspathModel {
  const entryPoint = ingestType(type, ctx);
  return { entryPoint, definitions: ctx.definitions };
}

export function ingestType(type: Type, ctx: IngestContext): TypeIR {
  // --- Literales ---
  if (type.isStringLiteral()) {
    return { kind: 'literal', literalType: 'string', value: type.getLiteralValueOrThrow() as string };
  }
  if (type.isNumberLiteral()) {
    return { kind: 'literal', literalType: 'number', value: type.getLiteralValueOrThrow() as number };
  }
  if (type.isBooleanLiteral()) {
    return { kind: 'literal', literalType: 'boolean', value: type.getText() === 'true' };
  }

  // --- Primitivos ---
  if (type.isString()) return { kind: 'primitive', name: 'string' };
  if (type.isNumber()) return { kind: 'primitive', name: 'number' };
  if (type.isBoolean()) return { kind: 'primitive', name: 'boolean' };
  if (type.isBigInt()) return { kind: 'primitive', name: 'bigint' };
  if (type.isNull()) return { kind: 'primitive', name: 'null' };
  if (type.isUndefined()) return { kind: 'primitive', name: 'undefined' };
  if (type.isAny()) return { kind: 'primitive', name: 'any' };
  if (type.isUnknown()) return { kind: 'primitive', name: 'unknown' };
  if (type.isVoid()) return { kind: 'primitive', name: 'void' };
  if (type.isNever()) return { kind: 'primitive', name: 'never' };
  if (type.getText() === 'Date') return { kind: 'primitive', name: 'date' };

  // --- Enum ---
  const symbol = type.getSymbol() ?? type.getAliasSymbol();
  if (type.isEnum()) {
    const name = symbol?.getName() ?? type.getText();
    return withDefinition(ctx, name, () => ({
      kind: 'enum',
      name,
      members: type.getUnionTypes().map(m => ({
        name: m.getSymbol()?.getName() ?? '',
        value: (m.getLiteralValue() as string | number) ?? '',
      })),
    }));
  }

  // --- Array / Tuple ---
  if (type.isArray()) {
    return { kind: 'array', element: ingestType(type.getArrayElementTypeOrThrow(), ctx) };
  }
  if (type.isTuple()) {
    const elements = type.getTupleElements().map(t => ingestType(t, ctx));
    return { kind: 'tuple', elements };
  }

  // --- Union / Intersection ---
  if (type.isUnion()) {
    return { kind: 'union', types: type.getUnionTypes().map(t => ingestType(t, ctx)) };
  }
  if (type.isIntersection()) {
    return { kind: 'intersection', types: type.getIntersectionTypes().map(t => ingestType(t, ctx)) };
  }

  // --- Funciones ---
  const callSignatures = type.getCallSignatures();
  if (callSignatures.length > 0) {
    const sig = callSignatures[0]; // simplificación: una sola firma
    return {
      kind: 'function',
      parameters: sig.getParameters().map(p => {
        const declType = p.getTypeAtLocation(p.getValueDeclarationOrThrow());
        return {
          name: p.getName(),
          type: ingestType(declType, ctx),
          optional: p.isOptional(),
        };
      }),
      returnType: ingestType(sig.getReturnType(), ctx),
    };
  }

  // --- Parámetro genérico no resuelto (T, K...) ---
  if (type.isTypeParameter()) {
    const constraint = type.getConstraint();
    return {
      kind: 'genericParam',
      name: type.getText(),
      constraint: constraint ? ingestType(constraint, ctx) : undefined,
    };
  }

  // --- Objetos con nombre (interface, class, type alias con nombre) ---
  // Esto cubre TAMBIÉN Omit/Pick/Partial/Required ya resueltos por el checker.
  if (type.isObject()) {
    const name = symbol?.getName();
    const hasMeaningfulName = name && name !== '__type' && name !== '__object';

    const build = (): ObjectIR => {
      const properties: PropertyIR[] = type.getProperties().map(prop => {
        const decl = prop.getValueDeclaration() ?? prop.getDeclarations()[0];
        const propType = decl ? prop.getTypeAtLocation(decl) : prop.getDeclaredType();
        return {
          name: prop.getName(),
          type: ingestType(propType, ctx),
          optional: prop.isOptional(),
          readonly: prop.isReadonly?.() ?? false,
        };
      });

      const indexSignatures: IndexSignatureIR[] = type.getStringIndexType()
        ? [{ keyType: 'string', valueType: ingestType(type.getStringIndexType()!, ctx) }]
        : type.getNumberIndexType()
        ? [{ keyType: 'number', valueType: ingestType(type.getNumberIndexType()!, ctx) }]
        : [];

      return {
        kind: 'object',
        properties,
        indexSignatures: indexSignatures.length ? indexSignatures : undefined,
        additionalProperties: indexSignatures.length > 0,
      };
    };

    if (hasMeaningfulName) {
      return withDefinition(ctx, name!, build, type);
    }
    return build(); // objeto anónimo -> inline
  }

  // --- Fallback ---
  return { kind: 'unsupported', raw: type.getText() };
}

// Registra una definición nombrada y corta la recursión infinita.
// Si el nombre ya está "en proceso" (visiting), devolvemos directamente
// la referencia sin volver a entrar (evita stack overflow en tipos recursivos).
function withDefinition<T extends TypeIR>(
  ctx: IngestContext,
  name: string,
  build: () => T,
  type?: Type,
): ReferenceIR {
  const typeArguments = type?.getTypeArguments?.()?.map(t => ingestType(t, ctx));

  if (ctx.definitions[name] || ctx.visiting.has(name)) {
    return { kind: 'reference', name, typeArguments };
  }

  ctx.visiting.add(name);
  const resolved = build();
  ctx.visiting.delete(name);
  ctx.definitions[name] = resolved;

  return { kind: 'reference', name, typeArguments };
}