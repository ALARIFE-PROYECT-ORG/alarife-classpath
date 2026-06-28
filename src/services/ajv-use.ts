const store = new SchemaStore();

// model viene de ingestEntryType(...) del paso anterior
const schema = store.getSchema(model, 'Usuario');
console.log(JSON.stringify(schema, null, 2));

const { valid, errors } = store.validate(model, 'Usuario', { nombre: 'Pepe' });
if (!valid) console.log(errors);