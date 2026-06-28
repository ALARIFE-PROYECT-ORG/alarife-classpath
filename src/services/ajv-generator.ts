import Ajv, { ValidateFunction, AnySchema } from 'ajv';
import addFormats from 'ajv-formats';
import { ClasspathModel, TypeIR } from './model'; // tu IR del paso anterior

// ===== Tipos de salida (JSON Schema "plano", draft-07 style) =====

export type JSONSchema = Record<string, any>;

interface GenContext {
  model: ClasspathModel;
  // definiciones JSON Schema ya generadas/en proceso, indexadas por nombre de tipo IR
  definitions: Map<string, JSONSchema>;
  // nombres cuya generación está en curso -> evita recursión infinita (self-reference)
  inProgress: Set<string>;
}

// ===== Conversión TypeIR -> JSONSchema =====

function typeToSchema(type: TypeIR, ctx: GenContext): JSONSchema {
  switch (type.kind) {
    case 'primitive':
      return primitiveToSchema(type.name);

    case 'literal':
      return { const: type.value };

    case 'array':
      return { type: 'array', items: typeToSchema(type.element, ctx) };

    case 'tuple': {
      const items = type.elements.map(t => typeToSchema(t, ctx));
      const schema: JSONSchema = {
        type: 'array',
        items,
        minItems: items.length,
      };
      if (type.restElement) {
        schema.additionalItems = typeToSchema(type.restElement, ctx);
      } else {
        schema.additionalItems = false;
      }
      return schema;
    }

    case 'union':
      return { anyOf: type.types.map(t => typeToSchema(t, ctx)) };

    case 'intersection':
      // Nota: allOf + additionalProperties:false en sub-objetos da problemas
      // conocidos en AJV. Si todos los miembros son objetos "planos", los
      // fusionamos directamente en vez de usar allOf puro.
      return mergeIntersection(type.types, ctx);

    case 'enum':
      return {
        enum: type.members.map(m => m.value),
      };

    case 'function':
      // AJV no valida funciones; lo dejamos pasar como "cualquier valor"
      // (o podrías excluir esta propiedad en la fase de objeto si lo prefieres)
      return {};

    case 'genericParam':
      return type.constraint ? typeToSchema(type.constraint, ctx) : {};

    case 'unsupported':
      return {}; // acepta cualquier cosa; podrías loguear type.raw para detectarlo

    case 'reference':
      return resolveReference(type.name, ctx);

    case 'object':
      return objectToSchema(type, ctx);

    default:
      return {};
  }
}

function primitiveToSchema(name: string): JSONSchema {
  switch (name) {
    case 'string': return { type: 'string' };
    case 'number': return { type: 'number' };
    case 'boolean': return { type: 'boolean' };
    case 'bigint': return { type: 'integer' }; // aproximación
    case 'null': return { type: 'null' };
    case 'undefined': return {}; // ajv no tiene "undefined"; se maneja vía optional/required
    case 'any':
    case 'unknown':
      return {};
    case 'void':
    case 'never':
      return { not: {} }; // never no debería validar nunca
    case 'date':
      return { type: 'string', format: 'date-time' };
    case 'object':
      return { type: 'object' };
    default:
      return {};
  }
}

function objectToSchema(obj: import('./model').ObjectIR, ctx: GenContext): JSONSchema {
  const properties: Record<string, JSONSchema> = {};
  const required: string[] = [];

  for (const prop of obj.properties) {
    properties[prop.name] = typeToSchema(prop.type, ctx);
    if (!prop.optional) required.push(prop.name);
  }

  const schema: JSONSchema = {
    type: 'object',
    properties,
    additionalProperties: obj.additionalProperties ?? false,
  };

  if (required.length) schema.required = required;

  if (obj.indexSignatures?.length) {
    // string index signature -> patternProperties; number index -> ya cubierto
    // por additionalProperties al no haber forma directa de "claves numéricas" en JSON
    const stringIndex = obj.indexSignatures.find(i => i.keyType === 'string');
    if (stringIndex) {
      schema.patternProperties = { '^.*$': typeToSchema(stringIndex.valueType, ctx) };
      schema.additionalProperties = typeToSchema(stringIndex.valueType, ctx);
    }
  }

  return schema;
}

function mergeIntersection(types: TypeIR[], ctx: GenContext): JSONSchema {
  const resolved = types.map(t => typeToSchema(t, ctx));
  const allObjects = resolved.every(s => s.type === 'object' || s.$ref);

  // Si hay $ref de por medio no podemos "mirar dentro" sin resolverlo;
  // en ese caso recurrimos a allOf clásico (más seguro, menos elegante).
  const hasRef = resolved.some(s => '$ref' in s);
  if (!allObjects || hasRef) {
    return { allOf: resolved };
  }

  const merged: JSONSchema = {
    type: 'object',
    properties: {},
    required: [] as string[],
    additionalProperties: false,
  };

  for (const s of resolved) {
    Object.assign(merged.properties, s.properties ?? {});
    merged.required.push(...(s.required ?? []));
    if (s.additionalProperties === true) merged.additionalProperties = true;
  }
  merged.required = [...new Set(merged.required)];
  if (!merged.required.length) delete merged.required;

  return merged;
}

function resolveReference(name: string, ctx: GenContext): JSONSchema {
  // Ya generado o en proceso de generación -> solo devolvemos el $ref,
  // evitando así tanto la duplicación como la recursión infinita.
  if (!ctx.definitions.has(name) && !ctx.inProgress.has(name)) {
    const irType = ctx.model.definitions[name];
    if (!irType) {
      throw new Error(`No se encontró la definición "${name}" en el modelo`);
    }

    ctx.inProgress.add(name);
    const schema = typeToSchema(irType, ctx);
    ctx.inProgress.delete(name);

    ctx.definitions.set(name, schema);
  }

  return { $ref: `#/definitions/${name}` };
}

// ===== Generación del esquema "raíz" para un nombre concreto =====

export function generateSchemaForName(model: ClasspathModel, name: string): JSONSchema {
  const irType = model.definitions[name];
  if (!irType) {
    throw new Error(`No se encontró la definición "${name}" en el modelo`);
  }

  const ctx: GenContext = {
    model,
    definitions: new Map(),
    inProgress: new Set([name]), // marcamos como "en proceso" el propio root, por si se autoreferencia
  };

  const rootSchema = typeToSchema(irType, ctx);

  const schema: JSONSchema = {
    $id: name,
    ...rootSchema,
  };

  if (ctx.definitions.size > 0) {
    schema.definitions = Object.fromEntries(ctx.definitions);
  }

  return schema;
}