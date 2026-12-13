import { createRxDatabase, type RxConflictHandler, type RxJsonSchema } from 'rxdb'
import { getRxStorageDexie } from 'rxdb/plugins/storage-dexie'
import { esquemaConflictos, guardarConflicto, mismosDatos } from './conflictos'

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

function crearResolvedor(conservar: (local: Registro, remoto: Registro) => Promise<unknown>, pendiente: (id: string) => Promise<boolean>): RxConflictHandler<Registro> { return {
  isEqual: (a, b) => a.revision === b.revision && a._deleted === b._deleted
    && a.creado_por === b.creado_por && a.contenido === b.contenido,
  resolve: async ({ newDocumentState: local, realMasterState: remoto, assumedMasterState: base }) => {
    const estadoRemoto = JSON.parse(remoto.contenido)
    const estadoLocal = JSON.parse(local.contenido)
    const separado = await pendiente(local.id)
    if ((separado || estadoRemoto.archivado || estadoRemoto.bajaDefinitiva || remoto._deleted)
      && !estadoLocal.bajaDefinitiva && local.revision !== remoto.revision
      && (!base || !mismosDatos(local, base)) && !mismosDatos(local, remoto)) {
      await conservar(local, remoto)
    }
    if (estadoRemoto.bajaDefinitiva || remoto._deleted) return remoto
    if (estadoLocal.bajaDefinitiva) return { ...local, creado_por: remoto.creado_por }
    if (separado) return remoto
    if (estadoRemoto.archivado) return remoto
    // El servidor puede canonizar una referencia tardía manteniendo la revisión enviada.
    if (local.revision === remoto.revision) return remoto
    const gana = local.editado > remoto.editado
      || (local.editado === remoto.editado && local.revision > remoto.revision)
    const elegido = gana ? { ...local, creado_por: remoto.creado_por } : remoto
    if (estadoRemoto.archivado || estadoLocal.archivado) {
      const dato = JSON.parse(elegido.contenido)
      return { ...elegido, contenido: JSON.stringify({ ...dato, archivado: true,
        ...((local.id.startsWith('marca:') || local.id.startsWith('categoria:')) ? { activa: false } : {}) }) }
    }
    return elegido
  },
} }

export function version(usuario: string, anterior = 0) {
  return { editado: Math.max(Date.now(), anterior + 1), revision: crypto.randomUUID(), editado_por: usuario }
}

export async function abrirBase(nombre: string, multiInstance = true) {
  const db = await createRxDatabase({ name: nombre, storage: getRxStorageDexie(), multiInstance })
  const locales = await db.addCollections({
    fotos: { schema: fotos },
    conflictos: { schema: esquemaConflictos },
  })
  const colecciones = await db.addCollections({
    registros: { schema: registros, conflictHandler: crearResolvedor(
      (local, remoto) => guardarConflicto(locales.conflictos, local, remoto, 'archivoOEliminacionRemota'),
      async id => (await locales.conflictos.find({ selector: { registroId: id, estado: 'pendiente' } }).exec()).length > 0,
    ) },
  })
  return { db, ...locales, ...colecciones }
}

export type Base = Awaited<ReturnType<typeof abrirBase>>
