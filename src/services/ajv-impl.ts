export class SchemaStore {
  private ajv: Ajv;
  // esquemas JSON generados, cacheados por nombre de modelo/interfaz
  private schemaCache = new Map<string, JSONSchema>();
  // validadores compilados, cacheados por nombre
  private validatorCache = new Map<string, ValidateFunction>();

  constructor(ajvOptions?: Ajv['opts']) {
    this.ajv = new Ajv({ allErrors: true, ...ajvOptions });
    addFormats(this.ajv);
  }

  /** Genera (o reutiliza) el JSON Schema para un nombre de modelo dado. */
  getSchema(model: ClasspathModel, name: string): JSONSchema {
    const cached = this.schemaCache.get(name);
    if (cached) return cached;

    const schema = generateSchemaForName(model, name);
    this.schemaCache.set(name, schema);
    return schema;
  }

  /** Devuelve (compilando si es necesario) el validador de AJV para ese nombre. */
  getValidator(model: ClasspathModel, name: string): ValidateFunction {
    const cached = this.validatorCache.get(name);
    if (cached) return cached;

    const schema = this.getSchema(model, name);

    // Si ya existe un schema con ese $id registrado (de una build anterior), lo quitamos
    if (this.ajv.getSchema(name)) {
      this.ajv.removeSchema(name);
    }

    const validate = this.ajv.compile(schema as AnySchema);
    this.validatorCache.set(name, validate);
    return validate;
  }

  /** Valida un objeto directamente contra el modelo+nombre dado. */
  validate(model: ClasspathModel, name: string, data: unknown): { valid: boolean; errors: typeof this.ajv.errors } {
    const validate = this.getValidator(model, name);
    const valid = validate(data);
    return { valid, errors: valid ? null : validate.errors };
  }

  /** Útil para debug/exportar el JSON Schema generado. */
  exportSchema(model: ClasspathModel, name: string): JSONSchema {
    return this.getSchema(model, name);
  }

  clearCache(name?: string): void {
    if (name) {
      this.schemaCache.delete(name);
      this.validatorCache.delete(name);
      if (this.ajv.getSchema(name)) this.ajv.removeSchema(name);
    } else {
      this.schemaCache.clear();
      this.validatorCache.clear();
      // recreamos ajv para limpiar todos los schemas internos
      this.ajv = new Ajv({ allErrors: true });
      addFormats(this.ajv);
    }
  }
}