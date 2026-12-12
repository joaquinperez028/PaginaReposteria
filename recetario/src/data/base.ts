import { createRxDatabase, type RxConflictHandler, type RxJsonSchema } from 'rxdb'
import { getRxStorageDexie } from 'rxdb/plugins/storage-dexie'

export interface Registro {
  id: string
  contenido: string
  editado: number
  revision: string
  creado_por: string
  editado_por: string
}

interface Foto {
  id: string
  datos: string
  subida: boolean
}

const registros: RxJsonSchema<Registro> = {
  version: 0, primaryKey: 'id', type: 'object',
  properties: {
    id: { type: 'string', maxLength: 100 },
    contenido: { type: 'string' },
    editado: { type: 'number' },
    revision: { type: 'string' },
    creado_por: { type: 'string' },
    editado_por: { type: 'string' },
  },
  required: ['id', 'contenido', 'editado', 'revision', 'creado_por', 'editado_por'],
}

const fotos: RxJsonSchema<Foto> = {
  version: 0, primaryKey: 'id', type: 'object',
  properties: {
    id: { type: 'string', maxLength: 36 }, datos: { type: 'string' }, subida: { type: 'boolean' },
  },
  required: ['id', 'datos', 'subida'],
}

const conflicto: RxConflictHandler<Registro> = {
  isEqual: (a, b) => a.revision === b.revision && a._deleted === b._deleted
    && a.creado_por === b.creado_por,
  resolve: async ({ newDocumentState: local, realMasterState: remoto }) => {
    const gana = local.editado > remoto.editado
      || (local.editado === remoto.editado && local.revision > remoto.revision)
    return gana ? { ...local, creado_por: remoto.creado_por } : remoto
  },
}

export function version(usuario: string, anterior = 0) {
  return { editado: Math.max(Date.now(), anterior + 1), revision: crypto.randomUUID(), editado_por: usuario }
}

export async function abrirBase(nombre: string, multiInstance = true) {
  const db = await createRxDatabase({ name: nombre, storage: getRxStorageDexie(), multiInstance })
  const colecciones = await db.addCollections({
    registros: { schema: registros, conflictHandler: conflicto },
    fotos: { schema: fotos },
  })
  return { db, ...colecciones }
}

export type Base = Awaited<ReturnType<typeof abrirBase>>
