// ===== IR de tipos =====

export type TypeIR =
  | PrimitiveIR
  | LiteralIR
  | ArrayIR
  | TupleIR
  | ObjectIR
  | UnionIR
  | IntersectionIR
  | EnumIR
  | ReferenceIR
  | FunctionIR
  | GenericParamIR
  | UnsupportedIR;

export interface PrimitiveIR {
  kind: 'primitive';
  name: 'string' | 'number' | 'boolean' | 'bigint' | 'symbol'
      | 'null' | 'undefined' | 'any' | 'unknown' | 'void' | 'never' | 'object' | 'date';
}

export interface LiteralIR {
  kind: 'literal';
  literalType: 'string' | 'number' | 'boolean';
  value: string | number | boolean;
}

export interface ArrayIR {
  kind: 'array';
  element: TypeIR;
}

export interface TupleIR {
  kind: 'tuple';
  elements: TypeIR[];
  restElement?: TypeIR; // soporte para [string, ...number[]]
}

export interface PropertyIR {
  name: string;
  type: TypeIR;
  optional: boolean;
  readonly: boolean;
}

export interface IndexSignatureIR {
  keyType: 'string' | 'number';
  valueType: TypeIR;
}

export interface ObjectIR {
  kind: 'object';
  // si tiene nombre, se guarda también en `definitions` y aquí se podría
  // dejar solo como referencia (ver ReferenceIR). Lo dejamos inline para
  // tipos anónimos (literal object types).
  properties: PropertyIR[];
  indexSignatures?: IndexSignatureIR[];
  additionalProperties?: boolean; // útil luego para ajv (false si no hay index signature)
}

export interface UnionIR {
  kind: 'union';
  types: TypeIR[];
}

export interface IntersectionIR {
  kind: 'intersection';
  types: TypeIR[];
}

export interface EnumIR {
  kind: 'enum';
  name: string;
  members: { name: string; value: string | number }[];
}

// Referencia a algo ya resuelto/registrado en `definitions`
// (interfaces, type alias con nombre, clases, enums, o un tipo todavía
// en proceso de resolución -> rompe la recursión infinita)
export interface ReferenceIR {
  kind: 'reference';
  name: string;
  typeArguments?: TypeIR[]; // p.ej. Box<T> -> typeArguments: [T resuelto]
}

export interface ParameterIR {
  name: string;
  type: TypeIR;
  optional: boolean;
}

export interface FunctionIR {
  kind: 'function';
  parameters: ParameterIR[];
  returnType: TypeIR;
}

// Para cuando el tipo es un parámetro genérico no resuelto (T, K, etc.)
export interface GenericParamIR {
  kind: 'genericParam';
  name: string;
  constraint?: TypeIR;
}

export interface UnsupportedIR {
  kind: 'unsupported';
  raw: string; // texto del tipo tal cual lo devuelve ts-morph, para debug
}

// ===== Contenedor raíz =====

export interface ClasspathModel {
  entryPoint: TypeIR;
  // Todas las entidades nombradas (interfaces, type alias, enums, clases)
  // resueltas una sola vez. Esto es clave para Omit/Pick/&/| recursivos
  // y para que luego la generación de AJV use $ref / definitions.
  definitions: Record<string, TypeIR>;
}